// LocalDb 1단계 테스트 (docs/db-redesign.md 1.1~1.6): Node 내장 node:sqlite 로 nodeDriver를 돌린다.
// 네트워크 접속 없음. 임시 폴더에 DB 파일을 만들고 끝나면 지운다. 실행: npx tsx tests/test_local_db.mjs
import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { DatabaseSync } from 'node:sqlite';
import { createNodeLocalDb, loadMigrations } from '../src/db/nodeDriver.ts';
import { applyMigrations, sortMigrationNames } from '../src/db/migrations.ts';
import { splitStatements, isReadOnlySql, extractMutatedTables, batchStatementError } from '../src/db/sqlUtils.ts';
import { accountFileName, computeAccountHash, isValidAccountScope, accountTag, sanitizeSqlParams, sanitizeStatements } from '../src/db/types.ts';
import { createWebLocalDb } from '../src/db/webDriver.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = path.join(ROOT, 'src/db/migrations');
const CASES = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/local_db/sql_cases.json'), 'utf8'));

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}`);
    throw e;
  }
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-localdb-'));
let dirCount = 0;
const freshDir = () => path.join(tmpRoot, `d${++dirCount}`);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const A = sha('account-a');
const B = sha('account-b');

const EXPECTED_TABLES = [
  'rc_course', 'rc_todo', 'rc_course_notice', 'rc_course_notice_body', 'rc_material', 'rc_school_notice', 'rc_event',
  'rc_academic', 'rc_profile', 'us_read', 'us_read_from', 'us_item_flag', 'us_alert_override', 'us_course_link',
  'lg_seen', 'lg_sent_reminder', 'lg_notification_log', 'lg_school_baseline', 'sync_state', 'meta',
].sort();

async function rejects(p, re) {
  await assert.rejects(p, re);
}

try {
  console.log('LocalDb 테스트');

  // ---- 공용 사례 (Java LocalDbUtilsTest와 같은 파일) ----
  await test('공용 사례: 문장 분할', () => {
    for (const c of CASES.split) assert.deepStrictEqual(splitStatements(c.sql), c.expected, c.sql);
  });
  await test('공용 사례: 읽기 전용 가드', () => {
    for (const c of CASES.readOnly) assert.strictEqual(isReadOnlySql(c.sql), c.expected, c.sql);
  });
  await test('공용 사례: 바뀐 테이블 추출', () => {
    for (const c of CASES.mutated) assert.deepStrictEqual(extractMutatedTables(c.statements), c.expected, JSON.stringify(c.statements));
  });
  await test('공용 사례: batch 문장 허용', () => {
    for (const c of CASES.batchOk) assert.strictEqual(batchStatementError(c.sql) === null, c.ok, c.sql);
  });
  await test('공용 사례: 마이그레이션 정렬', () => {
    for (const c of CASES.migrationSort) {
      if (c.error) assert.throws(() => sortMigrationNames(c.names), /이어지지/, JSON.stringify(c.names));
      else assert.deepStrictEqual(sortMigrationNames(c.names), c.expected);
    }
  });
  await test('공용 사례: 계정 파일 이름·해시·검증', async () => {
    for (const c of CASES.accountFile) assert.strictEqual(accountFileName(c.account, c.index), c.expected);
    for (const c of CASES.accountHash) assert.strictEqual(await computeAccountHash(c.userId), c.expected);
    for (const c of CASES.validAccount) assert.strictEqual(isValidAccountScope(c.account), c.expected, c.account);
    assert.strictEqual(accountTag(A), A.slice(0, 8));
    await assert.rejects(computeAccountHash('   '), /비어/);
  });

  // ---- 마이그레이션 ----
  await test('001_init 마이그레이션 0→1, 다시 열어도 변화 없음', async () => {
    const dir = freshDir();
    const db = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
    const v = await db.query(A, 'PRAGMA user_version');
    assert.strictEqual(v[0].user_version, 1);
    const tables = (await db.query(A, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")).map(r => r.name);
    assert.deepStrictEqual(tables, EXPECTED_TABLES);
    const views = (await db.query(A, "SELECT name FROM sqlite_master WHERE type = 'view'")).map(r => r.name);
    assert.deepStrictEqual(views, ['v_agenda']);
    const meta = await db.query(A, "SELECT value FROM meta WHERE key = 'account_hash'");
    assert.strictEqual(meta[0].value, A);
    assert.strictEqual((await db.query(A, 'PRAGMA journal_mode'))[0].journal_mode, 'wal');
    await db.batch(A, [{ sql: 'INSERT INTO rc_course(course_id, title) VALUES (?, ?)', params: ['C1', '과목'] }]);
    const schemaBefore = await db.query(A, 'SELECT type, name, sql FROM sqlite_master ORDER BY name');
    db.close();

    // 같은 파일을 다시 열기 = 마이그레이션 재실행 → 아무것도 바뀌지 않음
    const db2 = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
    assert.deepStrictEqual(await db2.query(A, 'SELECT type, name, sql FROM sqlite_master ORDER BY name'), schemaBefore);
    assert.strictEqual((await db2.query(A, 'SELECT COUNT(*) AS n FROM rc_course'))[0].n, 1);
    assert.strictEqual((await db2.query(A, 'PRAGMA user_version'))[0].user_version, 1);
    db2.close();

    // 엔진에 직접: 이미 1이면 [1, 1] 이고 아무 문장도 실행하지 않음
    const raw = new DatabaseSync(path.join(dir, accountFileName(A)));
    let execs = 0;
    const engine = {
      exec: sql => { execs++; raw.exec(sql); },
      userVersion: () => raw.prepare('PRAGMA user_version').get().user_version,
      begin: () => raw.exec('BEGIN'),
      commit: () => raw.exec('COMMIT'),
      rollback: () => raw.exec('ROLLBACK'),
    };
    assert.deepStrictEqual(applyMigrations(engine, loadMigrations(MIGRATIONS)), [1, 1]);
    assert.strictEqual(execs, 0);
    raw.close();
  });

  await test('마이그레이션 중간 실패 → 전체 롤백, user_version 0 유지', () => {
    const raw = new DatabaseSync(':memory:');
    const engine = {
      exec: sql => raw.exec(sql),
      userVersion: () => raw.prepare('PRAGMA user_version').get().user_version,
      begin: () => raw.exec('BEGIN'),
      commit: () => raw.exec('COMMIT'),
      rollback: () => raw.exec('ROLLBACK'),
    };
    const bad = [
      { version: 1, name: '001_a.sql', sql: 'CREATE TABLE a (x); CREATE TABLE b (y);' },
      { version: 2, name: '002_b.sql', sql: 'CREATE TABLE c (z); INSERT INTO nope VALUES (1);' },
    ];
    assert.throws(() => applyMigrations(engine, bad), /nope/);
    assert.strictEqual(engine.userVersion(), 0);
    assert.strictEqual(raw.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get().n, 0);
    // DB가 앱보다 새 버전이면 거부
    raw.exec('PRAGMA user_version = 5');
    assert.throws(() => applyMigrations(engine, bad), /높습니다/);
    raw.close();
  });

  // ---- query 가드 ----
  await test('query는 쓰기·여러 문장을 거부', async () => {
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS });
    await rejects(db.query(A, 'DELETE FROM rc_todo'), /읽기 전용/);
    await rejects(db.query(A, "INSERT INTO meta(key, value) VALUES ('x', 'y')"), /읽기 전용/);
    await rejects(db.query(A, 'SELECT 1; DROP TABLE rc_todo'), /읽기 전용/);
    await rejects(db.query(A, 'PRAGMA user_version = 9'), /읽기 전용/);
    await rejects(db.query(A, 'WITH x AS (SELECT 1) DELETE FROM rc_todo'), /읽기 전용/);
    assert.strictEqual((await db.query(A, 'PRAGMA user_version'))[0].user_version, 1);
    assert.strictEqual((await db.query(A, 'SELECT COUNT(*) AS n FROM rc_todo'))[0].n, 0);
    // 계정 값 검사: 경로 문자 등
    await rejects(db.query('../x', 'SELECT 1'), /account/);
    db.close();
  });

  // ---- batch ----
  await test('batch 중간 오류 → 전체 롤백, seq 그대로', async () => {
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS });
    const before = (await db.changes(0)).seq;
    await rejects(
      db.batch(A, [
        { sql: 'INSERT INTO rc_todo(item_id, kind, title) VALUES (?, ?, ?)', params: ['T1', 'assignment', '과제'] },
        { sql: 'INSERT INTO lg_seen(kind, item_key) VALUES (?, ?)', params: ['todo', 'T1'] },
        { sql: 'INSERT INTO rc_todo(item_id, kind) VALUES (?, ?)', params: ['T1', 'assignment'] }, // PK 중복
      ]),
      /UNIQUE|constraint/i,
    );
    assert.strictEqual((await db.query(A, 'SELECT COUNT(*) AS n FROM rc_todo'))[0].n, 0);
    assert.strictEqual((await db.query(A, 'SELECT COUNT(*) AS n FROM lg_seen'))[0].n, 0);
    assert.strictEqual((await db.changes(0)).seq, before);
    // 실행 전 검사에 걸리는 문장(여러 문장·SELECT·PRAGMA·트랜잭션 제어)
    await rejects(db.batch(A, [{ sql: 'INSERT INTO meta VALUES (1, 2); DELETE FROM meta' }]), /하나만/);
    await rejects(db.batch(A, [{ sql: 'BEGIN' }]), /실행할 수 없는/);
    await rejects(db.batch(A, [{ sql: 'PRAGMA user_version = 0' }]), /실행할 수 없는/);
    await rejects(db.batch(A, [{ sql: 'INSERT OR ROLLBACK INTO rc_todo(item_id, kind) VALUES (?, ?)', params: ['T2', 'assignment'] }]), /OR ROLLBACK/);
    await rejects(db.batch('../bad', []), /account/);
    // 그 뒤에도 정상 batch는 됨
    const r = await db.batch(A, [{ sql: 'INSERT INTO rc_todo(item_id, kind) VALUES (?, ?)', params: ['T1', 'lecture'] }]);
    assert.deepStrictEqual(r, { changes: 1, seq: before + 1, tables: ['rc_todo'] });
    db.close();
  });

  await test('INSERT OR IGNORE + UPDATE: first_seen_at 보존, 발송 장부 중복 차단', async () => {
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS });
    const seen = (key, now) => [
      { sql: 'INSERT OR IGNORE INTO lg_seen(kind, item_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)', params: ['todo', key, now, now] },
      { sql: 'UPDATE lg_seen SET last_seen_at = ? WHERE kind = ? AND item_key = ?', params: [now, 'todo', key] },
    ];
    const r1 = await db.batch(A, seen('T1', 1734400000000));
    assert.strictEqual(r1.changes, 2);
    const r2 = await db.batch(A, seen('T1', 1734500000000));
    assert.strictEqual(r2.changes, 1, '두 번째는 INSERT가 무시되고 UPDATE만');
    const row = (await db.query(A, 'SELECT first_seen_at, last_seen_at, typeof(first_seen_at) AS t FROM lg_seen'))[0];
    assert.deepStrictEqual(row, { first_seen_at: 1734400000000, last_seen_at: 1734500000000, t: 'integer' });

    const send = by => [{ sql: 'INSERT OR IGNORE INTO lg_notification_log(notif_key, entity, channel, sent_at, sent_by) VALUES (?, ?, ?, ?, ?)', params: ['new:T1', 'todo:T1', 'new_item', 1734400000000, by] }];
    assert.strictEqual((await db.batch(A, send('app'))).changes, 1, '먼저 쓴 쪽만 1');
    assert.strictEqual((await db.batch(A, send('worker'))).changes, 0, '나중 쪽은 0 → 알림 보내지 않음');
    const log = await db.query(A, 'SELECT sent_by FROM lg_notification_log');
    assert.deepStrictEqual(log, [{ sent_by: 'app' }]);

    await db.batch(A, [
      { sql: 'INSERT INTO sync_state(source, sync_gen, next_due_at, content_hash, updated_at) VALUES (?, ?, ?, ?, ?)', params: ['k2:24', 1, 1734407200000, 'sha256:abc', 1734400000000] },
    ]);
    assert.deepStrictEqual(await db.query(A, 'SELECT next_due_at, content_hash FROM sync_state WHERE source = ?', ['k2:24']), [
      { next_due_at: 1734407200000, content_hash: 'sha256:abc' },
    ]);
    db.close();
  });

  await test('값 형식: 큰 정수·실수·null·boolean·문자열', async () => {
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS });
    await db.batch(A, [
      { sql: 'INSERT INTO rc_todo(item_id, kind, title, due_at, submitted, progress, gone_at) VALUES (?, ?, ?, ?, ?, ?, ?)', params: ['T1', 'lecture', "it's ; ok", 4102444799999, true, 37.5, undefined] },
    ]);
    const r = (await db.query(A, 'SELECT title, due_at, typeof(due_at) AS td, submitted, progress, gone_at FROM rc_todo WHERE due_at = ?', [4102444799999]))[0];
    assert.deepStrictEqual(r, { title: "it's ; ok", due_at: 4102444799999, td: 'integer', submitted: 1, progress: 37.5, gone_at: null });
    db.close();
  });

  // ---- changes ----
  await test('changes(since): 바뀐 테이블, 모르면 [*]', async () => {
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS, changeLogSize: 4 });
    const events = [];
    const off = db.onChange(e => events.push(e));
    const s0 = (await db.changes(0)).seq;
    assert.deepStrictEqual(await db.changes(s0), { seq: s0, tables: [] });
    await db.batch(A, [{ sql: 'INSERT INTO rc_todo(item_id, kind) VALUES (?, ?)', params: ['T1', 'assignment'] }]);
    await db.batch(A, [
      { sql: 'INSERT OR IGNORE INTO us_read(kind, item_key) VALUES (?, ?)', params: ['notice', 'N1'] },
      { sql: 'UPDATE rc_todo SET title = ? WHERE item_id = ?', params: ['x', 'T1'] },
    ]);
    assert.deepStrictEqual(await db.changes(s0), { seq: s0 + 2, tables: ['rc_todo', 'us_read'] });
    assert.deepStrictEqual(await db.changes(s0 + 1), { seq: s0 + 2, tables: ['rc_todo', 'us_read'] });
    await db.batch(A, [{ sql: 'CREATE VIEW v_tmp AS SELECT 1 AS a' }]);
    assert.deepStrictEqual(await db.changes(s0), { seq: s0 + 3, tables: ['*'] }, '모르는 문장(CREATE VIEW)');
    assert.deepStrictEqual(await db.changes(s0 + 999), { seq: s0 + 3, tables: ['*'] }, '다른 프로세스의 seq');
    for (let i = 0; i < 5; i++) await db.batch(A, [{ sql: 'DELETE FROM rc_course' }]);
    assert.deepStrictEqual((await db.changes(s0 + 3)).tables, ['*'], '기록이 넘쳐 잘림');
    assert.deepStrictEqual((await db.changes(s0 + 7)).tables, ['rc_course']);
    assert.strictEqual(events.length, 8);
    assert.deepStrictEqual(events[0], { seq: s0 + 1, tables: ['rc_todo'], account: A });
    off();
    await db.batch(A, [{ sql: 'DELETE FROM rc_course' }]);
    assert.strictEqual(events.length, 8, '해제 뒤에는 안 불림');
    db.close();
  });

  // ---- v_agenda ----
  await test('v_agenda: 활성 할 일 + 대표 일정, 숨김 제외, 알림 덮어쓰기·완료 표시', async () => {
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS });
    const D = 1734400000000;
    const todo = (id, due, submitted = 0, gone = null) => ({
      sql: 'INSERT INTO rc_todo(item_id, course_id, course_name, kind, title, due_at, submitted, gone_at, progress) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      params: [id, 'C1', '자료구조', 'assignment', `할 일 ${id}`, due, submitted, gone, 50],
    });
    const ev = (kind, id, due, eligible, alertOn) => ({
      sql: 'INSERT INTO rc_event(src_kind, src_id, title, category, dedup_key, starts_at, due_at, eligible, alert_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      params: [kind, id, `일정 ${id}`, '수강', `k${id}`, D - 86400000, due, eligible, alertOn],
    });
    const flag = (kind, key, f) => ({ sql: 'INSERT INTO us_item_flag(kind, item_key, flag, set_at) VALUES (?, ?, ?, ?)', params: [kind, key, f, D] });
    const ov = (kind, id, on) => ({ sql: 'INSERT INTO us_alert_override(src_kind, src_id, alert_on) VALUES (?, ?, ?)', params: [kind, id, on] });
    await db.batch(A, [
      todo('T_active', D + 1000),
      todo('T_submitted', D + 2000, 1),
      todo('T_gone', D + 3000, 0, D),
      todo('T_nodue', null),
      todo('T_hidden', D + 4000),
      todo('T_done', D + 5000),
      todo('T_muted', D + 6000),
      ev('hp_schedule', 'E_on', D + 1500, 1, 1),
      ev('hp_schedule', 'E_dup', D + 1500, 0, 1),
      ev('hsctis_period', 'E_nodue', null, 1, 1),
      ev('eroom', 'E_off', D + 2500, 1, 0),
      ev('eroom', 'E_forced', D + 3500, 1, 0),
      ev('hp_schedule', 'E_hidden', D + 4500, 1, 1),
      flag('todo', 'T_hidden', 'hidden'),
      flag('todo', 'T_done', 'done'),
      flag('hp_schedule', 'E_hidden', 'hidden'),
      flag('todo', 'E_on', 'hidden'), // 다른 kind의 같은 키는 영향 없음
      ov('todo', 'T_muted', 0),
      ov('eroom', 'E_forced', 1),
    ]);
    const rows = await db.query(A, 'SELECT entry_kind, src_kind, src_id, course_name, due_at, alert_on, user_done FROM v_agenda ORDER BY due_at, src_id');
    assert.deepStrictEqual(rows, [
      { entry_kind: 'todo', src_kind: 'todo', src_id: 'T_active', course_name: '자료구조', due_at: D + 1000, alert_on: 1, user_done: 0 },
      { entry_kind: 'event', src_kind: 'hp_schedule', src_id: 'E_on', course_name: null, due_at: D + 1500, alert_on: 1, user_done: 0 },
      { entry_kind: 'event', src_kind: 'eroom', src_id: 'E_off', course_name: null, due_at: D + 2500, alert_on: 0, user_done: 0 },
      { entry_kind: 'event', src_kind: 'eroom', src_id: 'E_forced', course_name: null, due_at: D + 3500, alert_on: 1, user_done: 0 },
      { entry_kind: 'todo', src_kind: 'todo', src_id: 'T_done', course_name: '자료구조', due_at: D + 5000, alert_on: 1, user_done: 1 },
      { entry_kind: 'todo', src_kind: 'todo', src_id: 'T_muted', course_name: '자료구조', due_at: D + 6000, alert_on: 0, user_done: 0 },
    ]);
    await db.batch(A, [
      { sql: 'INSERT INTO rc_course_notice(notice_id, course_id, title, is_urgent) VALUES (?, ?, ?, ?)', params: ['N_u', 'C1', '휴강 안내', 1] },
    ]);
    assert.deepStrictEqual(await db.query(A, 'SELECT is_urgent FROM rc_course_notice WHERE notice_id = ?', ['N_u']), [{ is_urgent: 1 }]);
    const ranged = await db.query(A, 'SELECT src_id FROM v_agenda WHERE due_at BETWEEN ? AND ? ORDER BY due_at', [D + 1200, D + 3000]);
    assert.deepStrictEqual(ranged.map(r => r.src_id), ['E_on', 'E_off']);
    // 제출하면 바로 빠짐 (사본 없음)
    await db.batch(A, [{ sql: 'UPDATE rc_todo SET submitted = 1 WHERE item_id = ?', params: ['T_active'] }]);
    assert.ok(!(await db.query(A, 'SELECT src_id FROM v_agenda')).some(r => r.src_id === 'T_active'));
    db.close();
  });

  // ---- 계정 파일 ----
  await test('계정 A/B 파일 격리, 게스트 파일', async () => {
    const dir = freshDir();
    const db = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
    await db.batch(A, [{ sql: 'INSERT INTO us_read(kind, item_key) VALUES (?, ?)', params: ['notice', 'A-only'] }]);
    await db.batch(B, [{ sql: 'INSERT INTO us_read(kind, item_key) VALUES (?, ?)', params: ['notice', 'B-only'] }]);
    await db.batch('guest', [{ sql: 'INSERT INTO rc_school_notice(source_id, no, title) VALUES (?, ?, ?)', params: ['24', '100', '공지'] }]);
    assert.deepStrictEqual((await db.query(A, 'SELECT item_key FROM us_read')).map(r => r.item_key), ['A-only']);
    assert.deepStrictEqual((await db.query(B, 'SELECT item_key FROM us_read')).map(r => r.item_key), ['B-only']);
    assert.strictEqual((await db.query('guest', 'SELECT COUNT(*) AS n FROM us_read'))[0].n, 0);
    assert.strictEqual((await db.query('guest', "SELECT value FROM meta WHERE key = 'account_hash'"))[0].value, 'guest');
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.db')).sort();
    assert.deepStrictEqual(files, [`hs_app_${A.slice(0, 8)}.db`, `hs_app_${B.slice(0, 8)}.db`, 'hs_app_guest.db'].sort());
    // 파일 이름에 해시 전체나 아이디가 들어가지 않음
    assert.ok(files.every(f => !f.includes(A) && !f.includes('account-a')));
    db.close();
  });

  await test('앞 8자리 충돌 → _2.db, 로그아웃 시 그 계정 파일만 삭제', async () => {
    const dir = freshDir();
    const db = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
    const X = A.slice(0, 8) + 'f'.repeat(56); // A와 앞 8자리가 같은 다른 계정
    assert.notStrictEqual(X, A);
    await db.batch(A, [{ sql: 'INSERT INTO us_read(kind, item_key) VALUES (?, ?)', params: ['n', 'A'] }]);
    await db.batch(X, [{ sql: 'INSERT INTO us_read(kind, item_key) VALUES (?, ?)', params: ['n', 'X'] }]);
    await db.batch('guest', [{ sql: 'INSERT INTO us_read(kind, item_key) VALUES (?, ?)', params: ['n', 'G'] }]);
    const tag = A.slice(0, 8);
    assert.strictEqual(db.resolvePath(A), path.join(dir, `hs_app_${tag}.db`));
    assert.strictEqual(db.resolvePath(X), path.join(dir, `hs_app_${tag}_2.db`));
    assert.strictEqual((await db.query(X, "SELECT value FROM meta WHERE key = 'account_hash'"))[0].value, X);
    assert.deepStrictEqual((await db.query(X, 'SELECT item_key FROM us_read')).map(r => r.item_key), ['X']);

    // 새 드라이버(앱 재시작)에서도 같은 파일을 찾음
    db.close();
    const db2 = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
    assert.deepStrictEqual((await db2.query(X, 'SELECT item_key FROM us_read')).map(r => r.item_key), ['X']);
    assert.deepStrictEqual((await db2.query(A, 'SELECT item_key FROM us_read')).map(r => r.item_key), ['A']);

    // A 로그아웃: .db·-wal·-shm 모두 삭제
    const base = path.join(dir, `hs_app_${tag}.db`);
    assert.ok(fs.existsSync(base + '-wal') && fs.existsSync(base + '-shm'), 'WAL 파일이 있어야 삭제 확인이 의미 있음');
    const events = [];
    db2.onChange(e => events.push(e));
    assert.deepStrictEqual(await db2.deleteAccount(A), { deleted: true });
    for (const suf of ['', '-wal', '-shm', '-journal']) assert.ok(!fs.existsSync(base + suf), `${suf || '.db'} 남음`);
    assert.deepStrictEqual(events.map(e => e.tables), [['*']]);
    assert.deepStrictEqual(await db2.deleteAccount(A), { deleted: false }, '두 번째는 지울 것 없음');
    assert.strictEqual(events.length, 1, '지운 것이 없으면 변경 이벤트도 없음');
    assert.deepStrictEqual(await db2.deleteAccount('guest'), { deleted: false }, '게스트는 지우지 않음');
    assert.ok(fs.existsSync(path.join(dir, 'hs_app_guest.db')));
    assert.deepStrictEqual((await db2.query('guest', 'SELECT item_key FROM us_read')).map(r => r.item_key), ['G']);

    // 빈 자리(_1)가 생겨도 X는 계속 _2를 씀, A가 다시 로그인하면 빈 새 파일
    db2.close();
    const db3 = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
    assert.strictEqual(db3.resolvePath(X), path.join(dir, `hs_app_${tag}_2.db`));
    assert.deepStrictEqual((await db3.query(X, 'SELECT item_key FROM us_read')).map(r => r.item_key), ['X']);
    assert.strictEqual((await db3.query(A, 'SELECT COUNT(*) AS n FROM us_read'))[0].n, 0);
    assert.strictEqual(db3.resolvePath(A), base);
    db3.close();
  });

  // ---- 1단계 리뷰 보완 (C1·C2·M3·C4·M2·M4·m3) ----
  await test('us_read.is_read: 1 읽음 · 0 명시적 안 읽음, 조인은 is_read = 1만 읽음', async () => {
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS });
    await db.batch(A, [
      { sql: 'INSERT INTO rc_course_notice(notice_id, course_id, title) VALUES (?, ?, ?)', params: ['N1', 'C1', '읽음'] },
      { sql: 'INSERT INTO rc_course_notice(notice_id, course_id, title) VALUES (?, ?, ?)', params: ['N2', 'C1', '안 읽음 표시'] },
      { sql: 'INSERT INTO rc_course_notice(notice_id, course_id, title) VALUES (?, ?, ?)', params: ['N3', 'C1', '기록 없음'] },
      { sql: 'INSERT INTO us_read(kind, item_key, read_at) VALUES (?, ?, ?)', params: ['notice', 'N1', 1] },
      { sql: 'INSERT INTO us_read(kind, item_key, is_read, read_at) VALUES (?, ?, ?, ?)', params: ['notice', 'N2', 0, 2] },
      { sql: 'INSERT INTO us_read(kind, item_key, is_read, read_at) VALUES (?, ?, ?, ?)', params: ['school', '24:100', false, 3] },
    ]);
    assert.deepStrictEqual(await db.query(A, 'SELECT kind, item_key, is_read FROM us_read ORDER BY read_at'), [
      { kind: 'notice', item_key: 'N1', is_read: 1 },
      { kind: 'notice', item_key: 'N2', is_read: 0 },
      { kind: 'school', item_key: '24:100', is_read: 0 },
    ]);
    const rows = await db.query(
      A,
      "SELECT n.notice_id, COALESCE(r.is_read, 0) AS is_read FROM rc_course_notice n LEFT JOIN us_read r ON r.kind = 'notice' AND r.item_key = n.notice_id ORDER BY n.notice_id",
    );
    assert.deepStrictEqual(rows, [
      { notice_id: 'N1', is_read: 1 },
      { notice_id: 'N2', is_read: 0 },
      { notice_id: 'N3', is_read: 0 },
    ]);
    // 안 읽음 → 읽음으로 되돌리기
    await db.batch(A, [{ sql: 'UPDATE us_read SET is_read = 1 WHERE kind = ? AND item_key = ?', params: ['notice', 'N2'] }]);
    assert.strictEqual((await db.query(A, "SELECT COUNT(*) AS n FROM us_read WHERE kind = 'notice' AND is_read = 1"))[0].n, 2);
    db.close();
  });

  await test('lg_school_baseline: baseline_no NULL 허용, last_seen_no·worker_notified_no 라운드트립', async () => {
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS });
    await db.batch(A, [
      { sql: 'INSERT INTO lg_school_baseline(source_id, baseline_no, last_seen_no, worker_notified_no, set_at) VALUES (?, ?, ?, ?, ?)', params: ['24', null, 1200, null, 1] },
      { sql: 'INSERT INTO lg_school_baseline(source_id, baseline_no, last_seen_no, worker_notified_no) VALUES (?, ?, ?, ?)', params: ['31', 500, 510, 505] },
      { sql: 'INSERT INTO lg_school_baseline(source_id) VALUES (?)', params: ['99'] },
    ]);
    // 단조 증가 high-water mark: MAX로만 올림
    await db.batch(A, [
      { sql: 'UPDATE lg_school_baseline SET last_seen_no = MAX(COALESCE(last_seen_no, 0), ?) WHERE source_id = ?', params: [1100, '24'] },
      { sql: 'UPDATE lg_school_baseline SET worker_notified_no = MAX(COALESCE(worker_notified_no, 0), ?) WHERE source_id = ?', params: [1210, '24'] },
    ]);
    assert.deepStrictEqual(await db.query(A, 'SELECT source_id, baseline_no, last_seen_no, worker_notified_no FROM lg_school_baseline ORDER BY source_id'), [
      { source_id: '24', baseline_no: null, last_seen_no: 1200, worker_notified_no: 1210 },
      { source_id: '31', baseline_no: 500, last_seen_no: 510, worker_notified_no: 505 },
      { source_id: '99', baseline_no: null, last_seen_no: null, worker_notified_no: null },
    ]);
    db.close();
  });

  await test('rc_course_notice·rc_material.course_name (기본값 빈 문자열)', async () => {
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS });
    await db.batch(A, [
      { sql: 'INSERT INTO rc_course_notice(notice_id, course_id, course_name, title) VALUES (?, ?, ?, ?)', params: ['N1', null, '이러닝', '공지'] },
      { sql: 'INSERT INTO rc_course_notice(notice_id, course_id, title) VALUES (?, ?, ?)', params: ['N2', 'C1', '공지'] },
      { sql: 'INSERT INTO rc_material(material_id, course_id, course_name, title) VALUES (?, ?, ?, ?)', params: ['M1', null, '교수학습', '자료'] },
      { sql: 'INSERT INTO rc_material(material_id, course_id, title) VALUES (?, ?, ?)', params: ['M2', 'C1', '자료'] },
    ]);
    assert.deepStrictEqual(await db.query(A, 'SELECT notice_id, course_name FROM rc_course_notice ORDER BY notice_id'), [
      { notice_id: 'N1', course_name: '이러닝' },
      { notice_id: 'N2', course_name: '' },
    ]);
    assert.deepStrictEqual(await db.query(A, 'SELECT material_id, course_name FROM rc_material ORDER BY material_id'), [
      { material_id: 'M1', course_name: '교수학습' },
      { material_id: 'M2', course_name: '' },
    ]);
    await rejects(db.batch(A, [{ sql: 'INSERT INTO rc_material(material_id, course_name) VALUES (?, ?)', params: ['M3', null] }]), /NOT NULL/);
    db.close();
  });

  await test('파라미터 검사: NaN·Infinity·-Infinity·객체 등은 직렬화 전에 거부', async () => {
    assert.deepStrictEqual(sanitizeSqlParams([undefined, null, 1, 1.5, 'a', true]), [null, null, 1, 1.5, 'a', true]);
    assert.deepStrictEqual(sanitizeSqlParams(undefined), []);
    const bad = [NaN, Infinity, -Infinity, { a: 1 }, [1], new Date(0), 1n, Symbol('s'), () => 1];
    for (const v of bad) assert.throws(() => sanitizeSqlParams([v]), /넣을 수 없습니다/, String(typeof v));
    assert.throws(() => sanitizeSqlParams('x'), /배열/);
    assert.throws(() => sanitizeStatements([{ sql: 'X', params: [NaN] }]), /0번 문장/);
    assert.throws(() => sanitizeStatements([{ params: [] }]), /sql/);

    // nodeDriver: 실행 전 거부, DB 변화 없음
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS });
    const s0 = (await db.changes(0)).seq;
    for (const v of [NaN, Infinity, -Infinity, { a: 1 }]) {
      await rejects(db.batch(A, [{ sql: 'INSERT INTO rc_todo(item_id, kind, progress) VALUES (?, ?, ?)', params: ['T1', 'lecture', v] }]), /넣을 수 없습니다/);
      await rejects(db.query(A, 'SELECT ? AS v', [v]), /넣을 수 없습니다/);
    }
    assert.strictEqual((await db.query(A, 'SELECT COUNT(*) AS n FROM rc_todo'))[0].n, 0);
    assert.strictEqual((await db.changes(0)).seq, s0);
    db.close();

    // webDriver: fetch(JSON.stringify) 전에 거부
    const realFetch = globalThis.fetch;
    let fetched = 0;
    globalThis.fetch = async () => {
      fetched++;
      throw new Error('호출되면 안 됨');
    };
    try {
      const web = createWebLocalDb();
      for (const v of [NaN, Infinity, -Infinity, { a: 1 }]) {
        await rejects(web.query(A, 'SELECT ?', [v]), /넣을 수 없습니다/);
        await rejects(web.batch(A, [{ sql: 'INSERT INTO meta(key, value) VALUES (?, ?)', params: ['k', v] }]), /넣을 수 없습니다/);
      }
      assert.strictEqual(fetched, 0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  await test('webDriver: 리스너 오류가 batch를 실패시키지 않고 다른 리스너도 불림', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ result: { changes: 1, seq: 7, tables: ['rc_todo'] } }), { status: 200 });
    try {
      const web = createWebLocalDb();
      const got = [];
      web.onChange(() => {
        throw new Error('리스너 오류');
      });
      web.onChange(e => got.push(e));
      const r = await web.batch(A, [{ sql: 'INSERT INTO rc_todo(item_id, kind) VALUES (?, ?)', params: ['T1', 'lecture'] }]);
      assert.deepStrictEqual(r, { changes: 1, seq: 7, tables: ['rc_todo'] });
      assert.deepStrictEqual(got, [{ seq: 7, tables: ['rc_todo'], account: A }]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  await test('BLOB 조회는 base64 문자열 (네이티브와 같음)', async () => {
    const db = createNodeLocalDb({ dir: freshDir(), migrationsDir: MIGRATIONS });
    assert.deepStrictEqual(await db.query(A, "SELECT X'4869' AS b, X'' AS e"), [{ b: 'SGk=', e: '' }]);
    db.close();
  });

  await test('1번 자리의 남의 파일은 건드리지 않고 _2.db, 빈 파일만 재사용', async () => {
    const tag = A.slice(0, 8);
    const slot1 = dir => path.join(dir, `hs_app_${tag}.db`);
    const slot2 = dir => path.join(dir, `hs_app_${tag}_2.db`);
    const check = async (label, prepare, expectReuse) => {
      const dir = freshDir();
      fs.mkdirSync(dir, { recursive: true });
      prepare(slot1(dir));
      const before = fs.existsSync(slot1(dir)) ? fs.readFileSync(slot1(dir)) : null;
      const db = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
      assert.strictEqual(db.resolvePath(A), expectReuse ? slot1(dir) : slot2(dir), label);
      await db.batch(A, [{ sql: 'INSERT INTO us_read(kind, item_key) VALUES (?, ?)', params: ['n', 'A'] }]);
      assert.strictEqual((await db.query(A, "SELECT value FROM meta WHERE key = 'account_hash'"))[0].value, A, label);
      db.close();
      if (!expectReuse) {
        assert.ok(before && fs.readFileSync(slot1(dir)).equals(before), `${label}: 1번 파일이 바뀜`);
        // 다시 열어도 같은 _2
        const db2 = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
        assert.strictEqual(db2.resolvePath(A), slot2(dir), `${label}: 재시작 뒤`);
        db2.close();
      }
    };
    const sqliteFile = (file, setup) => {
      const raw = new DatabaseSync(file);
      raw.exec('PRAGMA journal_mode = DELETE');
      setup(raw);
      raw.close();
    };
    // (a) 테이블이 있는데 meta.account_hash가 없는 외래 DB
    await check('주인 없는 외래 DB', f => sqliteFile(f, raw => {
      raw.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE notes (x TEXT)');
      raw.exec("INSERT INTO notes VALUES ('남의 데이터')");
    }), false);
    // (b) 테이블은 없지만 user_version = 1 (열면 마이그레이션이 안 돌아 영구 실패하던 경우)
    await check('빈 파일 user_version 1', f => sqliteFile(f, raw => raw.exec('PRAGMA user_version = 1')), false);
    // (c) 손상·비-SQLite 파일
    await check('비-SQLite 가비지', f => fs.writeFileSync(f, Buffer.alloc(4096, 'not a sqlite database ')), false);
    // 재사용: 0바이트 파일, 테이블 0·user_version 0인 빈 SQLite 파일
    await check('0바이트 파일', f => fs.writeFileSync(f, ''), true);
    await check('빈 SQLite(user_version 0)', f => sqliteFile(f, raw => raw.exec('CREATE TABLE t (x); DROP TABLE t')), true);
  });

  await test('증분 마이그레이션 1→2: v1 데이터 보존, 002만 실행', async () => {
    const dir = freshDir();
    const db = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
    await db.batch(A, [{ sql: 'INSERT INTO rc_course(course_id, title) VALUES (?, ?)', params: ['C1', '과목'] }]);
    db.close();

    const mig2 = path.join(tmpRoot, 'mig2');
    fs.mkdirSync(mig2, { recursive: true });
    fs.copyFileSync(path.join(MIGRATIONS, '001_init.sql'), path.join(mig2, '001_init.sql'));
    const sql002 = '-- 합성 002\nALTER TABLE rc_course ADD COLUMN color TEXT;\nCREATE TABLE us_test_note (k TEXT PRIMARY KEY NOT NULL, v TEXT);\n';
    fs.writeFileSync(path.join(mig2, '002_test_note.sql'), sql002);

    // 엔진에 직접: 실행 문장 = 002 문장들 + user_version 올리기뿐
    const raw = new DatabaseSync(path.join(dir, accountFileName(A)));
    const executed = [];
    const engine = {
      exec: sql => { executed.push(sql); raw.exec(sql); },
      userVersion: () => raw.prepare('PRAGMA user_version').get().user_version,
      begin: () => raw.exec('BEGIN'),
      commit: () => raw.exec('COMMIT'),
      rollback: () => raw.exec('ROLLBACK'),
    };
    let created = 0;
    assert.deepStrictEqual(applyMigrations(engine, loadMigrations(mig2), () => created++), [1, 2]);
    assert.deepStrictEqual(executed, [...splitStatements(sql002), 'PRAGMA user_version = 2']);
    assert.strictEqual(created, 0, 'onCreate(주인 기록)는 새 파일에서만');
    raw.close();

    // 드라이버로 다시 열기: 데이터·주인 보존, 새 열·테이블 사용 가능
    const db2 = createNodeLocalDb({ dir, migrationsDir: mig2 });
    assert.strictEqual((await db2.query(A, 'PRAGMA user_version'))[0].user_version, 2);
    assert.deepStrictEqual(await db2.query(A, 'SELECT course_id, title, color FROM rc_course'), [{ course_id: 'C1', title: '과목', color: null }]);
    assert.strictEqual((await db2.query(A, "SELECT value FROM meta WHERE key = 'account_hash'"))[0].value, A);
    await db2.batch(A, [{ sql: 'INSERT INTO us_test_note(k, v) VALUES (?, ?)', params: ['a', 'b'] }]);
    db2.close();

    // 처음부터(0→2)도 같은 결과
    const db3 = createNodeLocalDb({ dir: freshDir(), migrationsDir: mig2 });
    assert.strictEqual((await db3.query(B, 'PRAGMA user_version'))[0].user_version, 2);
    assert.strictEqual((await db3.query(B, "SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'us_test_note'"))[0].n, 1);
    db3.close();
  });

  console.log(`\nLocalDb 테스트 ${passed}개 통과`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
