// CacheTx: 동기화 한 번의 쓰기를 모았다가 LocalDb.batch 한 번으로 기록한다 (docs/db-redesign.md 1.7)
// - 쓸 수 있는 테이블은 원격 캐시 rc_*, 공용 장부 lg_*, 동기화 메타 sync_* 뿐이다.
//   사용자 상태 us_*, meta, 바뀐 테이블을 알 수 없는 문장('*')은 실행 전에 예외를 낸다.
// - runSync: 같은 (계정, 출처) 호출을 앱 안에서 줄 세워 sync_gen이 겹치지 않게 하고,
//   성공하면 같은 batch 끝에 sync_state를 갱신한다. 실패하면 아무것도 쓰지 않고 sync_state에 실패만 남긴다.
import { batchStatementError, extractMutatedTables, splitStatements, tokenize } from './sqlUtils';
import { sanitizeSqlParams, type AccountScope, type LocalDbClient, type SqlStatement, type SqlValue } from './types';

/** CacheTx가 쓸 수 있는 테이블 이름 앞머리 */
const WRITABLE_PREFIX = /^(?:rc_|lg_|sync_)/;
const IDENT = /^[a-z_][a-z0-9_]*$/;
const DML = new Set(['INSERT', 'UPDATE', 'DELETE']);

function ident(name: string, what: string): string {
  if (typeof name !== 'string' || !IDENT.test(name)) throw new Error(`CacheTx: 쓸 수 없는 ${what} 이름: ${String(name)}`);
  return name;
}

/** 문장 하나가 CacheTx 규칙에 맞는지 확인하고 정규화한 값을 돌려준다 (어기면 예외) */
export function checkCacheStatement(sql: string, params?: SqlValue[]): SqlStatement {
  const err = batchStatementError(sql);
  if (err) throw new Error(`CacheTx: ${err}`);
  const stmts = splitStatements(sql);
  const tokens = tokenize(stmts[0] ?? '');
  const first = tokens[0]?.upper ?? '';
  if (!DML.has(first)) throw new Error(`CacheTx: INSERT·UPDATE·DELETE만 쓸 수 있습니다: ${first}`);
  if ((first === 'INSERT' || first === 'UPDATE') && tokens[1]?.upper === 'OR' && tokens[2]?.upper === 'REPLACE') {
    throw new Error('CacheTx: OR REPLACE는 쓸 수 없습니다 (INSERT OR IGNORE + UPDATE를 사용하세요)');
  }
  const tables = extractMutatedTables([sql]);
  if (tables.length === 0 || tables.some(t => !WRITABLE_PREFIX.test(t))) {
    throw new Error(`CacheTx: rc_·lg_·sync_ 테이블에만 쓸 수 있습니다 (받은 대상: ${tables.join(', ') || '없음'})`);
  }
  return { sql, params: sanitizeSqlParams(params ?? []) };
}

export class CacheTx {
  private readonly stmts: SqlStatement[] = [];

  /**
   * @param source sync_state.source (예: 'lms_todo')
   * @param gen 이번 동기화 번호 (rc_*.sync_gen에 쓴다)
   * @param now 이번 동기화 시각 (fetched_at·gone_at 등)
   */
  constructor(readonly source: string, readonly gen: number, readonly now: number) {}

  /** 모은 문장 (복사본) */
  get statements(): SqlStatement[] {
    return this.stmts.slice();
  }

  get size(): number {
    return this.stmts.length;
  }

  exec(sql: string, params?: SqlValue[]): this {
    this.stmts.push(checkCacheStatement(sql, params));
    return this;
  }

  /** SQLite 3.8.x upsert: INSERT OR IGNORE 뒤 UPDATE (키 밖 열이 없으면 INSERT OR IGNORE만) */
  upsert(table: string, pkCols: string[], row: Record<string, SqlValue>): this {
    const t = ident(table, '테이블');
    const cols = Object.keys(row).map(c => ident(c, '열'));
    if (!pkCols.length) throw new Error('CacheTx.upsert: 키 열이 없습니다');
    for (const pk of pkCols) {
      ident(pk, '키 열');
      if (!cols.includes(pk)) throw new Error(`CacheTx.upsert: 키 열 ${pk} 값이 없습니다`);
    }
    const values = cols.map(c => row[c]);
    this.exec(`INSERT OR IGNORE INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, values);
    const rest = cols.filter(c => !pkCols.includes(c));
    if (rest.length) {
      this.exec(
        `UPDATE ${t} SET ${rest.map(c => `${c} = ?`).join(', ')} WHERE ${pkCols.map(c => `${c} = ?`).join(' AND ')}`,
        [...rest.map(c => row[c]), ...pkCols.map(c => row[c])]
      );
    }
    return this;
  }

  /** 이번 동기화에서 다시 쓰지 않은 행을 지운다 (표시하고 쓸어내기) */
  sweepScope(table: string, scope: string): this {
    return this.exec(`DELETE FROM ${ident(table, '테이블')} WHERE scope = ? AND sync_gen <> ?`, [scope, this.gen]);
  }

  /** 이번 동기화에서 다시 쓰지 않은 행에 사라진 시각(gone_at)을 남긴다. 이미 남긴 행은 처음 시각을 유지하고, 더 늦게 받은 행(워커 갱신 등)은 건드리지 않음 */
  markGoneOutsideScope(table: string, scope: string): this {
    return this.exec(
      `UPDATE ${ident(table, '테이블')} SET gone_at = COALESCE(gone_at, ?) WHERE scope = ? AND sync_gen <> ? AND gone_at IS NULL AND fetched_at <= ?`,
      [this.now, scope, this.gen, this.now]
    );
  }

  /** lg_seen: 처음 본 시각은 보존하고 마지막 본 시각만 갱신 */
  markSeen(kind: string, keys: string[]): this {
    for (const key of keys) {
      this.exec('INSERT OR IGNORE INTO lg_seen (kind, item_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)', [kind, key, this.now, this.now]);
      this.exec('UPDATE lg_seen SET last_seen_at = ? WHERE kind = ? AND item_key = ?', [this.now, kind, key]);
    }
    return this;
  }
}

export interface RunSyncOptions {
  /** 시각 (테스트용) */
  now?: () => number;
  /** batch 직전에 확인. false면 쓰지 않고 SyncAbortedError (로그아웃·계정 전환 뒤 늦게 끝난 동기화) */
  shouldCommit?: () => boolean;
  /**
   * sync_state.last_ok_at에 남길 시각(학교 서버에서 실제로 받은 시각). 생략하면 now.
   * null이면 last_ok_at을 건드리지 않는다: 받은 시각을 모르는 값을 기록해 다음 조회가 미뤄지지 않게.
   * 함수면 fn(tx)이 끝난 뒤 한 번 부른다 (fn 안에서 알게 된 시각).
   */
  okAt?: number | null | (() => number | null);
}

/** shouldCommit이 false라 기록하지 않았음 (실패 기록도 남기지 않는다) */
export class SyncAbortedError extends Error {
  constructor() {
    super('동기화 결과를 기록하지 않았습니다 (계정이 바뀌었거나 로그아웃함)');
    this.name = 'SyncAbortedError';
  }
}

/** 오류 → sync_state.error_code. 메시지에는 학번 등이 섞일 수 있어 code·name만 짧게 쓴다 */
export function syncErrorCode(e: unknown): string {
  if (typeof e === 'string') return e.slice(0, 64);
  const code = (e as any)?.code;
  if (typeof code === 'string' && code) return code.slice(0, 64);
  const name = (e as any)?.name;
  return typeof name === 'string' && name ? name.slice(0, 64) : 'error';
}

/** 같은 (계정, 출처) runSync 줄 */
const chains = new Map<string, Promise<unknown>>();

function enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const run = prev.then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined
  );
  chains.set(key, tail);
  tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return run;
}

/**
 * 계정별 작업 줄에 다른 일(사용자 상태 읽기·쓰기 등)을 세운다. lane은 runSync 출처 이름과 겹치지 않게 '#'로 시작한다.
 * 같은 계정 접두사를 쓰므로 로그아웃 삭제(waitForPendingSyncs)가 이 작업들도 기다린다.
 */
export function enqueueAccountTask<T>(account: AccountScope, lane: string, task: () => Promise<T>): Promise<T> {
  if (!lane.startsWith('#')) throw new Error('lane은 #으로 시작해야 합니다');
  return enqueue(`${account}\u0000${lane}`, task);
}

/** 지금 줄 서 있는 runSync가 모두 끝날 때까지 (계정 삭제 전에 기다림) */
export async function waitForPendingSyncs(account: AccountScope): Promise<void> {
  const prefix = `${account}\u0000`;
  const waited = new Set<Promise<unknown>>();
  while (true) {
    const pending: Promise<unknown>[] = [];
    for (const [k, p] of chains.entries()) {
      if (k.startsWith(prefix) && !waited.has(p)) {
        waited.add(p);
        pending.push(p);
      }
    }
    if (pending.length === 0) break;
    await Promise.all(pending);
  }
}

/** sync_state.last_ok_at을 뒤로만 옮긴다 (행이 있어야 함). 읽을 수 없는 시각이면 아무것도 안 함 */
export function raiseLastOkAt(tx: CacheTx, source: string, okAt: number | null | undefined): void {
  if (typeof okAt !== 'number' || !Number.isFinite(okAt) || okAt <= 0) return;
  tx.exec('UPDATE sync_state SET last_ok_at = ? WHERE source = ? AND (last_ok_at IS NULL OR last_ok_at < ?)', [okAt, source, okAt]);
}

async function writeSyncFailure(db: LocalDbClient, account: AccountScope, source: string, error: unknown, now: number): Promise<void> {
  const tx = new CacheTx(source, 0, now);
  tx.exec('INSERT OR IGNORE INTO sync_state (source, updated_at) VALUES (?, ?)', [source, now]);
  tx.exec('UPDATE sync_state SET last_fail_at = ?, error_code = ?, updated_at = ? WHERE source = ?', [now, syncErrorCode(error), now, source]);
  await db.batch(account, tx.statements);
}

/**
 * 동기화 한 번: fn(tx)이 모은 문장 + sync_state 성공 기록을 batch 하나로.
 * fn이나 batch가 실패하면 rc_* 는 그대로 두고 sync_state에 실패만 남긴 뒤 원래 오류를 다시 던진다.
 */
export function runSync<T>(
  db: LocalDbClient,
  account: AccountScope,
  source: string,
  fn: (tx: CacheTx) => T | Promise<T>,
  opts: RunSyncOptions = {}
): Promise<T> {
  if (source.startsWith('#')) throw new Error('source는 #으로 시작할 수 없습니다');
  const clock = opts.now ?? Date.now;
  return enqueue(`${account}\u0000${source}`, async () => {
    // 읽기만 해도 DB 파일이 열리므로(없으면 새로 만듦) 로그아웃으로 지우는 중인 계정이면 시작 전에 멈춘다
    if (opts.shouldCommit && !opts.shouldCommit()) throw new SyncAbortedError();
    const rows = await db.query<{ sync_gen: number }>(account, 'SELECT sync_gen FROM sync_state WHERE source = ?', [source]);
    const cur = Number(rows[0]?.sync_gen ?? 0);
    const now = clock();
    const tx = new CacheTx(source, (Number.isFinite(cur) ? cur : 0) + 1, now);
    try {
      const result = await fn(tx);
      tx.exec('INSERT OR IGNORE INTO sync_state (source, sync_gen, updated_at) VALUES (?, ?, ?)', [source, cur, now]);
      const okAt = opts.okAt === undefined ? now : typeof opts.okAt === 'function' ? opts.okAt() : opts.okAt;
      tx.exec('UPDATE sync_state SET sync_gen = ?, error_code = NULL, updated_at = CASE WHEN updated_at < ? THEN ? ELSE updated_at END WHERE source = ?', [
        tx.gen,
        now,
        now,
        source,
      ]);
      raiseLastOkAt(tx, source, okAt);
      if (opts.shouldCommit && !opts.shouldCommit()) throw new SyncAbortedError();
      await db.batch(account, tx.statements);
      return result;
    } catch (e) {
      if (!(e instanceof SyncAbortedError) && (!opts.shouldCommit || opts.shouldCommit())) {
        await writeSyncFailure(db, account, source, e, now).catch(() => undefined);
      }
      throw e;
    }
  });
}

/** sync_state에 실패 시각·오류 코드만 남긴다 (sync_gen·last_ok_at·rc_* 는 그대로) */
export function recordSyncFailure(
  db: LocalDbClient,
  account: AccountScope,
  source: string,
  error: unknown,
  now: number = Date.now(),
  opts: Pick<RunSyncOptions, 'shouldCommit'> = {}
): Promise<void> {
  if (source.startsWith('#')) throw new Error('source는 #으로 시작할 수 없습니다');
  return enqueue(`${account}\u0000${source}`, async () => {
    if (opts.shouldCommit && !opts.shouldCommit()) throw new SyncAbortedError();
    await writeSyncFailure(db, account, source, error, now);
  });
}
