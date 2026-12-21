// 안전망 검사기 자기 검증: 위반 샘플은 잡고, 정상 샘플은 통과시키는지. 네트워크 접속 없음.
// 실행: node tests/test_safety_checks.mjs
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { findSqlViolations, checkDirs, extractTsStrings, extractJavaStrings } from './check_sql_dialect.mjs';
import { findImportViolations, resolveToSrc } from './check_import_boundaries.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const rules = (text, kind) => findSqlViolations(text, kind).map(v => v.rule);

console.log('Safety 1: SQL dialect checker...');
{
  // 위반 샘플: 각각 정확히 그 규칙 하나로 잡혀야 함
  const bad = {
    'UPSERT': 'INSERT INTO t(a,b) VALUES(1,2) ON CONFLICT(a) DO UPDATE SET b = excluded.b;',
    'UPSERT nothing': 'INSERT INTO t(a) VALUES(1)\n  ON CONFLICT DO NOTHING;',
    'INSERT OR REPLACE': 'insert or replace into t(a) values (1);',
    'REPLACE INTO': 'REPLACE INTO t(a) VALUES (1);',
    'RETURNING': 'DELETE FROM t WHERE a = 1 RETURNING a;',
    'STRICT': 'CREATE TABLE t (a INTEGER) STRICT;',
    'WITHOUT ROWID, STRICT': 'CREATE TABLE t (a INTEGER PRIMARY KEY) WITHOUT ROWID, STRICT;',
    'GENERATED': 'CREATE TABLE t (a INT, b INT GENERATED ALWAYS AS (a * 2) VIRTUAL);',
    'json_extract': "SELECT json_extract(payload, '$.id') FROM t;",
    'json_object': 'SELECT json_object(\'a\', 1);',
    'json_array': 'SELECT JSON_ARRAY(1, 2);',
    'json()': "SELECT json('{}');",
    '->>': "SELECT payload ->> '$.id' FROM t;",
    'OVER (': 'SELECT row_number() OVER (ORDER BY a) FROM t;',
    'WINDOW': 'SELECT sum(a) OVER w FROM t WINDOW w AS (ORDER BY a);',
    'FILTER': 'SELECT count(*) FILTER (WHERE a > 1) FROM t;',
    'NULLS LAST': 'SELECT a FROM t ORDER BY a NULLS LAST;',
    'IIF': 'SELECT iif(a > 1, 1, 0) FROM t;',
    'RENAME COLUMN': 'ALTER TABLE t RENAME COLUMN a TO b;',
    'DROP COLUMN': 'ALTER TABLE t DROP COLUMN a;',
    'format': "SELECT format('%d', a) FROM t;",
  };
  for (const [name, sql] of Object.entries(bad)) {
    assert.ok(rules(sql, 'sql').length >= 1, `SQL 위반을 못 잡음: ${name}`);
  }
  // WINDOW 샘플은 OVER w 가 아니라 WINDOW 절로 잡힘
  assert.ok(rules(bad.WINDOW, 'sql').some(r => r.startsWith('WINDOW')), 'WINDOW 절');

  // 정상 샘플: 허용 문법은 하나도 걸리면 안 됨
  const good = [
    // 권장 패턴: INSERT OR IGNORE + UPDATE
    "INSERT OR IGNORE INTO remote_item(source, item_id, title) VALUES (?, ?, ?);\nUPDATE remote_item SET title = ? WHERE source = ? AND item_id = ?;",
    // 예전부터 되는 ON CONFLICT 제약 절 (UPSERT 아님)
    'CREATE TABLE t (a TEXT NOT NULL, UNIQUE(a) ON CONFLICT IGNORE);',
    'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;',
    'CREATE INDEX IF NOT EXISTS ix_due ON item(due_at) WHERE done = 0;',
    'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 3) SELECT x FROM n;',
    "CREATE VIEW v_agenda AS SELECT id, due_at FROM agenda_row ORDER BY (due_at IS NULL), due_at;",
    "SELECT printf('%d', a), CASE WHEN a > 1 THEN 1 ELSE 0 END FROM t;",
    // 주석과 문자열(이스케이프 따옴표 '' 포함) 안의 금지어는 무시
    "-- INSERT OR REPLACE 는 쓰지 않는다, RETURNING 도 금지\n/* json_extract(x) OVER ( */ SELECT 'ON CONFLICT DO UPDATE 문구' AS note;",
    "SELECT 'it''s ON CONFLICT DO UPDATE' FROM t;",
    'ALTER TABLE t ADD COLUMN c TEXT;',
  ];
  for (const sql of good) assert.deepStrictEqual(rules(sql, 'sql'), [], `정상 SQL이 걸림: ${sql.slice(0, 60)}`);
  assert.ok(rules("SELECT 'it''s ok' FROM t; DELETE FROM t RETURNING a;", 'sql').some(r => r.startsWith('RETURNING')), '이스케이프 따옴표 뒤 RETURNING 검출');

  // TS: SQL처럼 보이는 문자열 안의 SQL만 검사, 주석·비-SQL 로그·식별자는 무시
  const tsBad = 'const q = `INSERT INTO t(a) VALUES (${x}) ON CONFLICT(a) DO UPDATE SET a = excluded.a`;';
  assert.ok(rules(tsBad, 'ts').length >= 1, 'TS 템플릿 문자열 안 UPSERT');
  assert.ok(rules("db.query('SELECT a FROM t RETURNING a')", 'ts').length >= 1, 'TS 문자열 안 RETURNING');
  assert.ok(rules('db.query("SELECT payload -> \'$.a\' FROM t")', 'ts').length >= 1, 'TS SQL 내 -> 연산자 검출');
  const tsGood = [
    '// INSERT OR REPLACE 는 금지: 대신 INSERT OR IGNORE + UPDATE\nconst returning = 1; const s = "INSERT OR IGNORE INTO t(a) VALUES (?)";',
    "/** json_extract 금지 */ const x = JSON.parse(text); const strict = true;",
    "const label = 'Over the limit'; const y = s.replace(/a/g, 'b');",
    "throw new Error('migration 1 -> 2 failed while returning format(x)');",
  ];
  for (const code of tsGood) assert.deepStrictEqual(rules(code, 'ts'), [], `정상 TS가 걸림: ${code.slice(0, 60)}`);
  assert.deepStrictEqual(extractTsStrings("a('x'); b(`y${z}w`); // 'c'"), ['x', 'y ? w']);

  // Java: + 로 이어진 문자열 SQL 검사, char 리터럴·주석·비-SQL 문자열 무시
  const javaBad = `
    String q = "INSERT INTO t(a) VALUES(?) " + // 이어진 줄
      "ON CONFLICT(a) DO UPDATE SET a = 1";
  `;
  assert.ok(rules(javaBad, 'java').length >= 1, 'Java 이어진 문자열 안 UPSERT');
  assert.ok(rules('String q = "SELECT a\\nRETURNING a";', 'java').length >= 1, 'Java \\n 뒤 RETURNING');
  const javaGood = [
    '// INSERT OR REPLACE 금지\nchar q = \'"\'; String s = "INSERT OR IGNORE INTO t(a) VALUES (?)";',
    'String msg = "migration 1 -> 2 returning format(x)";',
  ];
  for (const code of javaGood) assert.deepStrictEqual(rules(code, 'java'), [], `정상 Java가 걸림: ${code.slice(0, 60)}`);
  assert.deepStrictEqual(extractJavaStrings('char q = \'"\'; String s = "SELECT 1 " + /* c */ "FROM t";'), ['SELECT 1 FROM t']);

  // 폴더 검사 + CLI 종료 코드 (임시 폴더)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sql-dialect-'));
  try {
    fs.mkdirSync(path.join(tmp, 'migrations'));
    fs.writeFileSync(path.join(tmp, 'migrations', '001_init.sql'), good[0]);
    fs.writeFileSync(path.join(tmp, 'repo.ts'), tsGood[0]);
    fs.writeFileSync(path.join(tmp, 'Worker.java'), javaGood[0]);
    assert.deepStrictEqual(checkDirs([tmp]).problems, []);
    execFileSync('node', [path.join(here, 'check_sql_dialect.mjs'), tmp], { stdio: 'ignore' });

    fs.writeFileSync(path.join(tmp, 'migrations', '002_bad.sql'), bad['INSERT OR REPLACE']);
    assert.strictEqual(checkDirs([tmp]).problems.length, 1);
    assert.throws(() => execFileSync('node', [path.join(here, 'check_sql_dialect.mjs'), tmp], { stdio: 'ignore' }), 'CLI가 위반에서 실패해야 함');

    fs.unlinkSync(path.join(tmp, 'migrations', '002_bad.sql'));
    fs.writeFileSync(path.join(tmp, 'BadWorker.java'), javaBad);
    assert.strictEqual(checkDirs([tmp]).problems.length, 1, '.java 파일 위반도 checkDirs가 잡아야 함');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('  -> SQL dialect checker self-test PASSED');
}

console.log('Safety 2: import boundary checker...');
{
  assert.strictEqual(resolveToSrc('sync/lms.ts', '../db/repos/userState'), 'db/repos/userState');
  assert.strictEqual(resolveToSrc('sync/lms.ts', '../db/repos/userState/index.ts'), 'db/repos/userState');
  assert.strictEqual(resolveToSrc('sync/lms.ts', 'react'), null);
  assert.strictEqual(resolveToSrc('features/today/x.tsx', '../../sources/lms'), 'sources/lms');

  const v = files => findImportViolations(files).map(x => `${x.file} <- ${x.spec}`);
  const bad = [
    { rel: 'sync/lms.ts', text: "import { setRead } from '../db/repos/userState';" },
    { rel: 'sync/deep/k2web.ts', text: "import * as us from '../../db/repos/userState/index';" },
    { rel: 'sources/lms/todo.ts', text: "export { x } from '../../db/repos/userState.ts';" },
    { rel: 'sources/k2web.ts', text: "const m = await import('../db/repos/userState');" },
    { rel: 'sync/lms.ts', text: "import { loadUserState } from '../services/userStateStore';" },
    { rel: 'sources/lms.ts', text: "import { persistReadChanges } from '../services/userStateStore.ts';" },
    { rel: 'features/today/TodayView.tsx', text: "import { parseTodo } from '../../sources/lms/todo';" },
    { rel: 'features/news.tsx', text: "import type { Notice } from '../sources';" },
    { rel: 'features/x.ts', text: "import 'src/sources/k2web';" },
  ];
  assert.strictEqual(v(bad).length, bad.length, `위반을 모두 잡아야 함: ${JSON.stringify(v(bad))}`);

  const good = [
    // sync/sources 는 원격 캐시 repo·CacheTx 는 써도 됨
    { rel: 'sync/lms.ts', text: "import { CacheTx } from '../db/cacheTx';\nimport { upsertTodo } from '../db/repos/remoteCache';" },
    // userStateX 처럼 이름만 비슷한 것은 위반 아님
    { rel: 'sync/lms.ts', text: "import { a } from '../db/repos/userStateHelpers';" },
    // 주석 안 import 는 무시
    { rel: 'sources/lms.ts', text: "// import { x } from '../db/repos/userState';\n/* import '../db/repos/userState' */" },
    // features 는 db·repos·hooks 를 거쳐 읽음
    { rel: 'features/today/TodayView.tsx', text: "import { useLive } from '../../db/useLive';\nimport { readAgenda } from '../../db/repos/agenda';" },
    // 다른 폴더(서비스·컴포넌트)는 규칙 대상 아님
    { rel: 'services/legacy.ts', text: "import { x } from '../db/repos/userState';\nimport { y } from '../sources/lms';" },
    // features 안에서 이름에 sources 가 들어간 다른 모듈
    { rel: 'features/settings/x.ts', text: "import { s } from '../../data/schoolSources';" },
  ];
  assert.deepStrictEqual(v(good), [], '정상 import가 걸림');

  // L3: sync·sources에서 db.batch나 us_* SQL로 사용자 상태에 우회해 쓰는 코드
  const badCode = [
    { rel: 'sync/lms.ts', text: "await db.batch(account, [{ sql: 'DELETE FROM rc_todo' }]);" },
    { rel: 'sync/lms.ts', text: 'await getLocalDb()\n  .batch(account, stmts);' },
    { rel: 'sources/a/b.ts', text: "await db?.['batch'](account, stmts);" },
    { rel: 'sync/lms.ts', text: "tx.exec('INSERT OR IGNORE INTO us_read (kind, item_key) VALUES (?, ?)');" },
    { rel: 'sync/lms.ts', text: "tx.exec('insert into us_read_from (source) values (?)');" },
    { rel: 'sync/lms.ts', text: 'const q = `UPDATE\n  us_item_flag SET flag = ?`;' },
    { rel: 'sources/lms.ts', text: "const q = 'DELETE FROM us_alert_override WHERE src_id = ?';" },
    { rel: 'sources/lms.ts', text: "const q = 'REPLACE INTO us_course_link (a) VALUES (?)';" },
    { rel: 'sync/lms.ts', text: "const q = 'INSERT OR REPLACE INTO \"us_read\" (a) VALUES (?)';" },
    { rel: 'sync/lms.ts', text: 'const { batch } = db; batch(account, stmts);' },
    { rel: 'sync/lms.ts', text: 'const { batch: runBatch } = getLocalDb();' },
    { rel: 'sync/lms.ts', text: 'const m = await import(`../db/repos/userState`);' },
    { rel: 'sources/lms.ts', text: "const q = 'DROP TABLE IF EXISTS us_read';" },
    { rel: 'sources/lms.ts', text: "const q = 'ALTER TABLE us_item_flag ADD COLUMN x TEXT';" },
    { rel: 'sync/lms.ts', text: 'const re = /^\\/\\/.*/; await db.batch(account, stmts);' },
  ];
  for (const f of badCode) assert.strictEqual(v([f]).length, 1, `L3 위반을 잡아야 함: ${f.text}`);
  const goodCode = [
    { rel: 'sync/lms.ts', text: "// db.batch(account, stmts) 는 쓰지 않는다\n/* DELETE FROM us_read */\nawait runSync(db, account, 'x', tx => tx.exec('UPDATE rc_todo SET submitted = 1'));" },
    // 읽기는 괜찮음
    { rel: 'sync/lms.ts', text: "await db.query(account, 'SELECT item_key FROM us_read');" },
    // 문자열 안 '/*' 는 블록 주석으로 오인하지 않음 (L4)
    { rel: 'sources/lms.ts', text: "const s = 'http://a/*b'; const ok = true;" },
    // 이름만 비슷한 것
    { rel: 'sync/lms.ts', text: "batchStatements(x); const batch = (a) => a; batch(1); tx.exec('UPDATE us_reader SET a = 1');" },
    // 다른 폴더는 규칙 대상 아님
    { rel: 'db/repos/userState.ts', text: "await db.batch(account, [{ sql: 'DELETE FROM us_read' }]);" },
    { rel: 'services/userStateStore.ts', text: 'db.batch(account, stmts);' },
  ];
  assert.deepStrictEqual(v(goodCode), [], 'L3 정상 코드가 걸림');
  console.log('  -> import boundary checker self-test PASSED');
}
