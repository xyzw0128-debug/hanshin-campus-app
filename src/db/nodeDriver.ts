// Node 내장 node:sqlite(DatabaseSync)로 만든 LocalDbClient. Node 테스트와 개발 서버(vite.config.ts의 /api/localdb)가 쓴다.
// 네이티브 LocalDbHelper.java와 같은 동작: 계정별 파일, 8자리 충돌 시 _2·_3, WAL, 마이그레이션, 읽기 전용 가드,
// batch 트랜잭션 롤백, 바뀐 테이블 기록(changes), 로그아웃 파일 삭제.
// 앱 번들(dist/)에 들어가면 안 된다: src/db/index.ts는 이 파일을 import하지 않는다.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMigrations, sortMigrationNames, migrationVersion, type Migration } from './migrations';
import { batchStatementError, extractMutatedTables, isReadOnlySql, splitStatements, tokenize } from './sqlUtils';
import {
  GUEST_SCOPE,
  MAX_ACCOUNT_FILE_INDEX,
  accountFileName,
  isValidAccountScope,
  sanitizeSqlParams,
  sanitizeStatements,
  type AccountScope,
  type BatchResult,
  type ChangesResult,
  type LocalDbChangeEvent,
  type LocalDbClient,
  type SqlStatement,
  type SqlValue,
} from './types';

export interface NodeLocalDbOptions {
  /** DB 파일을 둘 폴더 (없으면 만든다) */
  dir: string;
  /** NNN_*.sql 폴더 (기본: 이 파일 옆 migrations/) */
  migrationsDir?: string;
  /** 바뀐 테이블 기록을 몇 개까지 둘지 (넘치면 오래된 since는 ['*']) */
  changeLogSize?: number;
}

export interface NodeLocalDb extends LocalDbClient {
  /** 이 계정이 쓰는(또는 새로 만들) 파일 경로 */
  resolvePath(account: AccountScope): string;
  close(): void;
}

const BUSY_TIMEOUT_MS = 5000;
const SIDE_SUFFIXES = ['', '-wal', '-shm', '-journal'];

export function loadMigrations(dir: string): Migration[] {
  const names = sortMigrationNames(fs.readdirSync(dir).filter(n => n.endsWith('.sql')));
  return names.map(name => ({ version: migrationVersion(name), name, sql: fs.readFileSync(path.join(dir, name), 'utf8') }));
}

/** 공용 검사(sanitizeSqlParams) 뒤 boolean만 1/0으로 */
function bindAll(params: unknown): (string | number | null)[] {
  return sanitizeSqlParams(params).map(v => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
}

function plainRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(row)) {
    const v = row[k];
    // BLOB은 네이티브(LocalDbHelper.cellValue)와 같게 base64 문자열로
    out[k] = typeof v === 'bigint' ? Number(v) : v instanceof Uint8Array ? Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64') : v;
  }
  return out;
}

/** DDL은 변경 행 수가 이전 문장 값으로 남으므로 INSERT·UPDATE·DELETE·REPLACE만 센다 (LocalDbHelper.java와 같음) */
function countsChanges(sql: string): boolean {
  const first = tokenize(splitStatements(sql)[0] ?? '')[0];
  return !!first && ['INSERT', 'UPDATE', 'DELETE', 'REPLACE'].includes(first.upper);
}

export function createNodeLocalDb(opts: NodeLocalDbOptions): NodeLocalDb {
  const dir = path.resolve(opts.dir);
  const migrationsDir = opts.migrationsDir ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
  const migrations = loadMigrations(migrationsDir);
  const logSize = opts.changeLogSize ?? 256;
  fs.mkdirSync(dir, { recursive: true });

  const openDbs = new Map<string, DatabaseSync>(); // 경로 → 열린 DB
  const resolved = new Map<AccountScope, string>(); // 계정 → 경로
  const listeners = new Set<(e: LocalDbChangeEvent) => void>();
  let seq = 0;
  let log: { seq: number; tables: string[] }[] = [];

  function checkAccount(account: AccountScope) {
    if (!isValidAccountScope(account)) throw new Error("account는 'guest' 또는 64자리 hex 해시여야 합니다");
  }

  function probeFile<T>(file: string, fallback: T, read: (db: DatabaseSync) => T): T {
    if (!fs.existsSync(file) || fs.statSync(file).size === 0) return fallback;
    const opened = openDbs.get(file);
    if (opened) {
      try {
        return read(opened);
      } catch {
        return fallback;
      }
    }
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      return read(db);
    } catch (e: any) {
      if (db) {
        db.close();
        db = null;
      }
      // WAL 모드 DB에 -shm 이 없으면 읽기 전용 열기가 실패할 수 있어 일반 열기로 1회 확인
      if ((typeof e?.errcode === 'number' && (e.errcode & 0xff) === 14) || String(e?.code || e?.message || '').includes('CANTOPEN')) {
        try {
          db = new DatabaseSync(file);
          return read(db);
        } catch {
          return fallback;
        }
      }
      return fallback;
    } finally {
      if (db) db.close();
    }
  }

  /** 파일 안 meta.account_hash (테이블이 없거나 비었으면 null) */
  function readAccountHash(file: string): string | null {
    return probeFile<string | null>(file, null, db => {
      const row = db.prepare("SELECT value FROM meta WHERE key = 'account_hash'").get() as { value?: string } | undefined;
      return row && typeof row.value === 'string' ? row.value : null;
    });
  }

  /**
   * 새 계정 자리로 재사용해도 되는 파일: 없거나 0바이트, 또는 테이블이 하나도 없고 user_version = 0인 빈 SQLite 파일.
   * 테이블이 있는데 주인 기록이 없는 파일, user_version만 오른 빈 파일, 손상·비-SQLite 파일은 건드리지 않는다 (LocalDbHelper.java와 같음)
   */
  function isReusableEmptyFile(file: string): boolean {
    if (!fs.existsSync(file) || fs.statSync(file).size === 0) return true;
    if (openDbs.has(file)) return false;
    return probeFile(file, false, db => {
      const cnt = db
        .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type IN ('table', 'view') AND name <> 'android_metadata' AND name NOT LIKE 'sqlite_%'")
        .get() as { n: number };
      const uv = db.prepare('PRAGMA user_version').get() as { user_version: number };
      return Number(cnt.n) === 0 && Number(uv.user_version) === 0;
    });
  }

  /** 이미 이 계정 것인 파일 (없으면 null) */
  function findExisting(account: AccountScope): string | null {
    if (account === GUEST_SCOPE) {
      const p = path.join(dir, accountFileName(GUEST_SCOPE));
      return fs.existsSync(p) ? p : null;
    }
    for (let i = 1; i <= MAX_ACCOUNT_FILE_INDEX; i++) {
      const p = path.join(dir, accountFileName(account, i));
      if (fs.existsSync(p) && readAccountHash(p) === account) return p;
    }
    return null;
  }

  function resolvePath(account: AccountScope): string {
    checkAccount(account);
    const cached = resolved.get(account);
    if (cached && (openDbs.has(cached) || fs.existsSync(cached))) return cached;
    if (account === GUEST_SCOPE) return path.join(dir, accountFileName(GUEST_SCOPE));
    const mine = findExisting(account);
    if (mine) return mine;
    // 없으면 비어 있는 첫 자리 (없는 파일, 또는 주인 기록이 없는 빈 SQLite 파일)
    for (let i = 1; i <= MAX_ACCOUNT_FILE_INDEX; i++) {
      const p = path.join(dir, accountFileName(account, i));
      if (isReusableEmptyFile(p)) return p;
    }
    throw new Error('계정 DB 파일 이름 자리가 모자랍니다');
  }

  function open(account: AccountScope): DatabaseSync {
    const file = resolvePath(account);
    const existing = openDbs.get(file);
    if (existing) return existing;
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA journal_mode = WAL');
      db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      db.exec('PRAGMA foreign_keys = OFF');
      const writeHash = () => {
        db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES ('account_hash', ?)").run(account);
        db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES ('created_at', ?)").run(String(Date.now()));
      };
      applyMigrations(
        {
          exec: sql => db.exec(sql),
          userVersion: () => Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version),
          begin: () => db.exec('BEGIN IMMEDIATE'),
          commit: () => db.exec('COMMIT'),
          rollback: () => db.exec('ROLLBACK'),
        },
        migrations,
        writeHash,
      );
      // 주인 기록은 새 파일(user_version 0)일 때 마이그레이션 트랜잭션 안에서만 쓴다. 주인 없는 기존 파일은 인수하지 않음
      const owner = (db.prepare("SELECT value FROM meta WHERE key = 'account_hash'").get() as { value: string } | undefined)?.value;
      if (owner !== account) throw new Error('DB 파일 주인이 다릅니다');
    } catch (e) {
      db.close();
      throw e;
    }
    openDbs.set(file, db);
    resolved.set(account, file);
    return db;
  }

  function record(tables: string[], account: AccountScope, deleted = false): number {
    seq += 1;
    log.push({ seq, tables });
    if (log.length > logSize) log = log.slice(log.length - logSize);
    const event: LocalDbChangeEvent = deleted ? { seq, tables, account, deleted: true } : { seq, tables, account };
    for (const l of listeners) {
      try {
        l(event);
      } catch {
        /* 듣는 쪽 오류는 무시 */
      }
    }
    return seq;
  }

  const client: NodeLocalDb = {
    resolvePath,

    async query<T>(account: AccountScope, sql: string, params?: SqlValue[]): Promise<T[]> {
      if (!isReadOnlySql(sql)) throw new Error('query에는 읽기 전용 SQL 한 문장만 넣을 수 있습니다');
      const db = open(account);
      const rows = db.prepare(sql).all(...bindAll(params)) as Record<string, unknown>[];
      return rows.map(plainRow) as T[];
    },

    async batch(account: AccountScope, statements: SqlStatement[]): Promise<BatchResult> {
      const prepared = sanitizeStatements(statements).map((s, i) => {
        const err = batchStatementError(s.sql);
        if (err) throw new Error(`${i}번 문장: ${err}`);
        return { sql: s.sql, params: bindAll(s.params), counts: countsChanges(s.sql) };
      });
      const db = open(account);
      if (prepared.length === 0) return { changes: 0, seq, tables: [] };
      let changes = 0;
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const s of prepared) {
          const n = Number(db.prepare(s.sql).run(...s.params).changes);
          if (s.counts) changes += n;
        }
        db.exec('COMMIT');
      } catch (e) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw e;
      }
      const tables = extractMutatedTables(prepared.map(s => s.sql));
      return { changes, seq: record(tables, account), tables };
    },

    async changes(since: number): Promise<ChangesResult> {
      const s = Number(since) || 0;
      if (s >= seq) return { seq, tables: s > seq ? ['*'] : [] };
      const oldest = log.length ? log[0].seq : seq + 1;
      if (s < oldest - 1) return { seq, tables: ['*'] };
      const set = new Set<string>();
      for (const e of log) {
        if (e.seq <= s) continue;
        if (e.tables.includes('*')) return { seq, tables: ['*'] };
        e.tables.forEach(t => set.add(t));
      }
      return { seq, tables: Array.from(set).sort() };
    },

    async deleteAccount(account: AccountScope) {
      checkAccount(account);
      if (account === GUEST_SCOPE) return { deleted: false };
      const file = resolved.get(account) ?? findExisting(account);
      resolved.delete(account);
      if (!file) return { deleted: false };
      const db = openDbs.get(file);
      if (db) {
        db.close();
        openDbs.delete(file);
      }
      let deleted = false;
      for (const suf of SIDE_SUFFIXES) {
        if (fs.existsSync(file + suf)) {
          fs.rmSync(file + suf);
          deleted = true;
        }
      }
      if (deleted) record(['*'], account, true);
      return { deleted };
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    close() {
      for (const db of openDbs.values()) db.close();
      openDbs.clear();
      resolved.clear();
    },
  };
  return client;
}
