// DB 재설계 6단계 테스트: 공용 장부 lg_*, 워커의 rc_todo 부분 갱신, v_agenda 알람 조회, 큰 칸 가드.
// Java 쪽 SQL은 소스의 SQL_* 상수를 그대로 꺼내 같은 DB 파일(node:sqlite)에서 TS 레포와 번갈아 실행한다 → 두 구현이 어긋나면 실패.
// 네트워크 접속 없음. 실행: npx tsx tests/test_ledger.mjs
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createNodeLocalDb } from '../src/db/nodeDriver.ts';
import { accountScopeFor, GUEST_SCOPE } from '../src/db/types.ts';
import { runSync } from '../src/db/cacheTx.ts';
import * as L from '../src/db/repos/ledger.ts';
import { claimNewItems, loadSeen, prepareLedger, recordSeen } from '../src/services/ledgerStore.ts';
import { COURSE_NOTICE_LIST_SQL, LMS_SOURCES, readLmsSnapshot, writeLmsTodo } from '../src/db/repos/remoteCache.ts';
import { academicWriteInput } from '../src/db/repos/academic.ts';
import { guardHtmlCell, jsonCellFits, MAX_ATTACHMENTS_BYTES, MAX_CELL_BYTES, truncateUtf8, utf8ByteLength } from '../src/db/sizeGuard.ts';
import { seedLmsFromState, shadowDeleteAccountOnLogout, shadowWriteLmsSync } from '../src/sync/lmsShadow.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = path.join(ROOT, 'src/db/migrations');
const JAVA_DIR = path.join(ROOT, 'android/app/src/main/java/kr/ac/hs/lmsnotifier');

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

/** Java 소스의 `static final String NAME = "…" + "…";` 상수들 → { NAME: 값 } */
function javaConstants(file) {
  const src = fs.readFileSync(path.join(JAVA_DIR, file), 'utf8');
  const out = {};
  for (const m of src.matchAll(/static final String (\w+)\s*=\s*((?:"(?:[^"\\]|\\.)*"\s*\+?\s*)+);/g)) {
    out[m[1]] = [...m[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(x => JSON.parse(`"${x[1]}"`)).join('');
  }
  return out;
}
const J = javaConstants('LedgerDb.java');
const W = javaConstants('WorkerTodoSql.java');
const R = javaConstants('DeadlineReminders.java');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-ledger-'));
let dirCount = 0;
const opened = [];
const freshDb = () => {
  const dir = path.join(tmpRoot, `d${++dirCount}`);
  const db = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
  db.dir = dir;
  opened.push(db);
  return db;
};
const dbFiles = db => (fs.existsSync(db.dir) ? fs.readdirSync(db.dir).filter(f => f.endsWith('.db')) : []);

const USER = 'tester06';
const NOW = 1_900_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = ms => new Date(ms).toISOString();

const assignment = (id, title, deadline, submitted = false) => ({
  id, courseId: 'C1', courseNm: '과목1', title, deadlineStr: deadline || '', deadlineDate: deadline, statusInfo: submitted ? '제출완료' : '미제출',
  isSubmitted: submitted, ddayBadgeText: 'D-1', badgeType: 'normal', timeLeftText: '', scoreText: '배점 미공개', description: '',
});
const lmsInput = assignments => ({
  courses: [{ course_id: 'C1', class_no: '01', course_nm: '과목1', prof_nm: '교수' }], coursesOk: true,
  portalNotices: [], portalOk: true, assignments, lectures: [], todoNotices: [], materials: [], todoOk: true,
});

const one = async (db, acc, sql, params = []) => (await db.query(acc, sql, params))[0];
const exec = async (db, acc, sql, params) => (await db.batch(acc, [{ sql, params }])).changes;
const todo = (db, acc, id) => one(db, acc, 'SELECT * FROM rc_todo WHERE item_id = ?', [id]);
const gen = async (db, acc) => (await one(db, acc, "SELECT sync_gen FROM sync_state WHERE source = 'lms_todo'"))?.sync_gen;

/** WorkerTodoSql.statements와 같은 매개변수 순서 (JUnit LedgerDbTest가 Java 쪽 순서를 확인) */
const workerRow = (it, at) => [
  { sql: W.SQL_INSERT, params: [it.id, it.courseId ?? null, it.courseId ?? null, it.courseNm ?? '', it.kind ?? 'assignment', it.title, it.due ?? null, it.progress ?? null, at] },
  { sql: W.SQL_UPDATE, params: [it.courseId ?? null, it.courseNm ?? '', it.title, it.due ?? null, it.progress ?? null, at, it.id, at] },
];
const workerComplete = (id, at) => ({ sql: W.SQL_COMPLETE, params: [at, id, at] });

try {
  console.log('공용 장부(6단계) 테스트');
  const ACC = await accountScopeFor(USER);
  const target = (db, over = {}) => ({ scope: Promise.resolve(ACC), isCurrent: () => true, db, now: () => NOW, ...over });

  // ---- 1. Java ↔ TS 같은 규칙 ----
  await test('Java 상수: SQL을 모두 꺼냈고 kind·meta 이름이 TS와 같음', () => {
    for (const k of ['SQL_SEEN_INSERT', 'SQL_SEEN_TOUCH', 'SQL_SEEN_KEYS', 'SQL_SEEN_ONE', 'SQL_CLAIM_REMINDER', 'SQL_CLAIM_NOTIFICATION', 'SQL_META_GET',
      'SQL_META_PUT', 'SQL_META_DELETE', 'SQL_SCHOOL_READ', 'SQL_SCHOOL_INSERT', 'SQL_SCHOOL_RAISE', 'SQL_TODO_LAST_OK']) assert.ok(J[k], `LedgerDb.${k}`);
    for (const k of ['SQL_INSERT', 'SQL_UPDATE', 'SQL_COMPLETE']) assert.ok(W[k], `WorkerTodoSql.${k}`);
    assert.ok(R.SQL_AGENDA);
    assert.strictEqual(J.KIND_TODO, L.SEEN_KINDS.todo);
    assert.strictEqual(J.KIND_NOTICE, L.SEEN_KINDS.notice);
    assert.strictEqual(J.KIND_LECTURE, L.SEEN_KINDS.lecture);
    assert.strictEqual(J.META_SEEDED_PREFIX + J.KIND_TODO, L.seededMetaKey(L.SEEN_KINDS.todo));
    assert.strictEqual(J.META_WORKER_SEEN_IMPORT, 'lg_worker_seen_import_v1');
    assert.strictEqual(L.LEDGER_IMPORT_META_KEY, 'lg_legacy_import_v1');
    assert.strictEqual(J.SENT_BY_WORKER, 'worker');
  });

  await test('키 모양 (LedgerDbTest.java와 같은 기대값)', () => {
    assert.strictEqual(L.reminderKey('todo', 'C1_assignment_1', 'd1', 1900000000000), 'todo:C1_assignment_1:d1:1900000000000');
    assert.strictEqual(L.newItemNotifKey('lms_todo', 'C1_assignment_1'), 'new:lms_todo:C1_assignment_1');
    assert.strictEqual(L.seenKindOfLegacyId('C1_assignment_1'), 'lms_todo');
    assert.strictEqual(L.seenKindOfLegacyId('C1_lecture_1'), 'lms_todo');
    assert.strictEqual(L.seenKindOfLegacyId('C1_quiz_1'), 'lms_todo');
    assert.strictEqual(L.seenKindOfLegacyId('C1_notice_1'), 'lms_notice');
    assert.strictEqual(L.seenKindOfLegacyId('12345'), 'lms_notice');
  });

  // ---- 2. lg_seen ----
  await test('lg_seen: 기록·조회·종류 구분, 처음 본 시각 유지, seeded 표시', async () => {
    const db = freshDb();
    await L.markSeen(db, ACC, 'lms_todo', ['a', 'b', 'a', '', null], NOW);
    assert.deepStrictEqual([...(await L.getSeenKeys(db, ACC, 'lms_todo'))].sort(), ['a', 'b']);
    assert.strictEqual(await L.hasSeen(db, ACC, 'lms_todo', 'a'), true);
    assert.strictEqual(await L.hasSeen(db, ACC, 'lms_notice', 'a'), false);
    assert.strictEqual(await L.isSeeded(db, ACC, 'lms_todo'), false);
    await L.markSeen(db, ACC, 'lms_todo', ['a'], NOW + 5, true);
    const row = await one(db, ACC, "SELECT * FROM lg_seen WHERE item_key = 'a'");
    assert.deepStrictEqual([row.first_seen_at, row.last_seen_at], [NOW, NOW + 5]);
    assert.strictEqual(await L.isSeeded(db, ACC, 'lms_todo'), true);
    // 워커가 같은 내용을 읽고 쓴다
    assert.strictEqual((await db.query(ACC, J.SQL_SEEN_ONE, ['lms_todo', 'b'])).length, 1);
    assert.strictEqual((await db.query(ACC, J.SQL_META_GET, [J.META_SEEDED_PREFIX + 'lms_todo'])).length, 1);
    await db.batch(ACC, [{ sql: J.SQL_SEEN_INSERT, params: ['lms_todo', 'w', NOW, NOW] }, { sql: J.SQL_SEEN_TOUCH, params: [NOW + 9, 'lms_todo', 'w'] }]);
    assert.strictEqual(await L.hasSeen(db, ACC, 'lms_todo', 'w'), true);
    await exec(db, ACC, J.SQL_META_DELETE, [J.META_SEEDED_PREFIX + 'lms_todo']);
    assert.strictEqual(await L.isSeeded(db, ACC, 'lms_todo'), false);
  });

  // ---- 3. 발송 선점 ----
  await test('lg_sent_reminder: 같은 마감은 한 번, 연장되면 다시', async () => {
    const db = freshDb();
    const due = NOW + DAY;
    const k1 = L.reminderKey('todo', 'x', 'd1', due);
    assert.strictEqual(await L.claimSentReminder(db, ACC, k1, 'todo:x', due, NOW), true);
    assert.strictEqual(await L.claimSentReminder(db, ACC, k1, 'todo:x', due, NOW + 1), false);
    assert.strictEqual(await exec(db, ACC, J.SQL_CLAIM_REMINDER, [k1, 'todo:x', due, NOW]), 0, '워커도 막힘');
    const k2 = L.reminderKey('todo', 'x', 'd1', due + DAY);
    assert.strictEqual(await exec(db, ACC, J.SQL_CLAIM_REMINDER, [k2, 'todo:x', due + DAY, NOW]), 1, '마감 연장 → 다시 알림');
    assert.strictEqual(await L.claimSentReminder(db, ACC, L.reminderKey('todo', 'x', 'h3', due), 'todo:x', due, NOW), true, '시점이 다르면 별개');
  });

  await test('lg_notification_log: 앱과 워커 중 먼저 선점한 쪽만', async () => {
    const db = freshDb();
    const worker = key => exec(db, ACC, J.SQL_CLAIM_NOTIFICATION, [key, 'lms_todo', 'ch', NOW, J.SENT_BY_WORKER]);
    assert.strictEqual(await worker('new:lms_todo:a'), 1);
    assert.strictEqual(await L.claimNotification(db, ACC, 'new:lms_todo:a', 'lms_todo', 'app', NOW), false);
    assert.strictEqual(await L.claimNotification(db, ACC, 'new:lms_todo:b', 'lms_todo', 'app', NOW), true);
    assert.strictEqual(await worker('new:lms_todo:b'), 0);
    assert.deepStrictEqual((await db.query(ACC, 'SELECT notif_key, sent_by FROM lg_notification_log ORDER BY notif_key')).map(r => r.sent_by), ['worker', 'app']);
    // 동시에 여러 번 선점해도 정확히 하나
    const wins = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      i % 2 ? worker('race').then(n => n === 1) : L.claimNotification(db, ACC, 'race', 'lms_todo', 'app', NOW)));
    assert.strictEqual(wins.filter(Boolean).length, 1);
  });

  await test('두 연결(앱·워커 프로세스)이 같은 파일에 선점해도 하나만 성공', async () => {
    const a = freshDb();
    await L.markSeen(a, ACC, 'lms_todo', ['x'], NOW);
    const b = createNodeLocalDb({ dir: a.dir, migrationsDir: MIGRATIONS });
    opened.push(b);
    assert.strictEqual(await L.claimNotification(a, ACC, 'k', 'lms_todo', 'app', NOW), true);
    assert.strictEqual(await exec(b, ACC, J.SQL_CLAIM_NOTIFICATION, ['k', 'lms_todo', 'ch', NOW, 'worker']), 0);
  });

  await test('pruneLedger: 60일 지난 발송 기록·180일 못 본 항목만, 마감이 남은 기록은 유지', async () => {
    const db = freshDb();
    const old = NOW - L.LOG_TTL_MS - 1;
    await L.claimNotification(db, ACC, 'old', 'e', 'app', old);
    await L.claimNotification(db, ACC, 'new', 'e', 'app', NOW - L.LOG_TTL_MS);
    await L.claimSentReminder(db, ACC, 'old-past', 'i', NOW - 1, old);
    await L.claimSentReminder(db, ACC, 'old-future', 'i', NOW + DAY, old);
    await L.claimSentReminder(db, ACC, 'old-null', 'i', null, old);
    await L.markSeen(db, ACC, 'lms_todo', ['gone'], NOW - L.SEEN_TTL_MS - 1);
    await L.markSeen(db, ACC, 'lms_todo', ['kept'], NOW - L.SEEN_TTL_MS);
    assert.strictEqual(await L.pruneLedger(db, ACC, NOW), 4);
    assert.deepStrictEqual((await db.query(ACC, 'SELECT notif_key FROM lg_notification_log')).map(r => r.notif_key), ['new']);
    assert.deepStrictEqual((await db.query(ACC, 'SELECT reminder_key FROM lg_sent_reminder')).map(r => r.reminder_key), ['old-future']);
    assert.deepStrictEqual([...(await L.getSeenKeys(db, ACC, 'lms_todo'))], ['kept']);
  });

  // ---- 4. 옛 기록 이전 ----
  await test('레거시 이전: 종류별로 한 번만, 기존 행 보존, 중간 실패 시 표시도 남지 않음', async () => {
    const db = freshDb();
    const legacy = {
      seenItemKeys: ['C1_assignment_1', 'C1_notice_2', 'C1_assignment_1'],
      seenProgramIds: ['P1'],
      notifiedPeriodIds: ['reg_1'],
      sentReminders: { C1_assignment_1: ['d1', 'h3'] },
    };
    await L.markSeen(db, ACC, 'lms_todo', ['C1_assignment_1'], NOW - 100);
    const failing = { ...db, query: db.query.bind(db), batch: (a, st) => db.batch(a, [...st, { sql: 'INSERT INTO no_such_table VALUES (1)', params: [] }]) };
    await assert.rejects(L.importLegacyLedger(failing, ACC, legacy, NOW));
    assert.strictEqual((await db.query(ACC, 'SELECT * FROM meta WHERE key = ?', [L.LEDGER_IMPORT_META_KEY])).length, 0);

    assert.deepStrictEqual(await L.importLegacyLedger(db, ACC, legacy, NOW), { imported: true, rows: 6 });
    assert.deepStrictEqual(await L.importLegacyLedger(db, ACC, { seenItemKeys: ['C1_quiz_9'] }, NOW), { imported: false, rows: 0 });
    assert.deepStrictEqual([...(await L.getSeenKeys(db, ACC, 'lms_todo'))], ['C1_assignment_1']);
    assert.strictEqual((await one(db, ACC, "SELECT first_seen_at FROM lg_seen WHERE item_key = 'C1_assignment_1'")).first_seen_at, NOW - 100);
    assert.strictEqual(await L.hasSeen(db, ACC, 'lms_notice', 'C1_notice_2'), true);
    assert.strictEqual(await L.hasSeen(db, ACC, 'eroom_program', 'P1'), true);
    assert.strictEqual(await L.hasSeen(db, ACC, 'hs_period', 'reg_1'), true);
    assert.deepStrictEqual((await db.query(ACC, 'SELECT reminder_key FROM lg_sent_reminder ORDER BY 1')).map(r => r.reminder_key), ['legacy:C1_assignment_1:d1', 'legacy:C1_assignment_1:h3']);
    assert.strictEqual(await L.isSeeded(db, ACC, 'lms_todo'), true);
    assert.strictEqual(await L.isSeeded(db, ACC, 'lms_notice'), true);
  });

  await test('레거시 이전: 비었거나 모양이 깨진 기록이어도 안전, 기준 목록 표시는 하지 않음', async () => {
    const db = freshDb();
    assert.deepStrictEqual(await L.importLegacyLedger(db, ACC, { seenItemKeys: null, seenProgramIds: [1, ''], sentReminders: { a: 'x' } }, NOW), { imported: true, rows: 0 });
    assert.strictEqual(await L.isSeeded(db, ACC, 'lms_todo'), false);
  });

  // ---- 5. 워커의 rc_todo 부분 갱신 ----
  await test('워커 갱신: sync_gen·다른 행은 그대로, 마감 변경·새 항목·완료 반영', async () => {
    const db = freshDb();
    const due = NOW + 5 * DAY;
    await shadowWriteLmsSync(USER, lmsInput([assignment('A', '과제 A', iso(due)), assignment('B', '과제 B', iso(due)), assignment('D', '과제 D', iso(due))]), { db, now: () => NOW });
    const g = await gen(db, ACC);
    const at = NOW + HOUR;
    await db.batch(ACC, [
      ...workerRow({ id: 'A', courseId: 'C1', courseNm: '할일 목록의 이름', title: '과제 A (수정)', due: due + DAY }, at),
      ...workerRow({ id: 'N', courseId: 'C9', courseNm: '새 과목', title: '새 과제', due }, at),
      workerComplete('B', at),
    ]);
    const a = await todo(db, ACC, 'A');
    assert.deepStrictEqual([a.title, a.due_at, a.fetched_at, a.sync_gen, a.course_name], ['과제 A (수정)', due + DAY, at, g, '과목1']);
    const n = await todo(db, ACC, 'N');
    assert.deepStrictEqual([n.course_name, n.due_at, n.submitted, n.scope, n.sync_gen, n.raw_json, n.kind], ['새 과목', due, 0, 'lms_todo', g, null, 'assignment']);
    assert.deepStrictEqual([(await todo(db, ACC, 'B')).submitted, (await todo(db, ACC, 'B')).fetched_at], [1, at]);
    const d = await todo(db, ACC, 'D');
    assert.deepStrictEqual([d.gone_at, d.fetched_at], [null, NOW], '워커 목록에 없는 항목은 건드리지 않음');
    assert.strictEqual(await gen(db, ACC), g);
    await readLmsSnapshot(db, ACC); // raw_json이 NULL인 행이 있어도 읽기가 깨지지 않음
  });

  await test('경합: 앱이 워커 요청 뒤에 쓴 행은 늦게 도착한 워커 결과가 덮지 않음', async () => {
    const db = freshDb();
    const due = NOW + 5 * DAY;
    await shadowWriteLmsSync(USER, lmsInput([assignment('A', '새 제목', iso(due), true), assignment('B', '과제 B', iso(due))]), { db, now: () => NOW });
    const g = await gen(db, ACC);
    await db.batch(ACC, [...workerRow({ id: 'A', courseId: 'C1', title: '옛 제목', due: due - DAY }, NOW - 1), workerComplete('B', NOW - 1)]);
    const a = await todo(db, ACC, 'A');
    assert.deepStrictEqual([a.title, a.due_at, a.submitted, a.fetched_at], ['새 제목', due, 1, NOW]);
    assert.strictEqual((await todo(db, ACC, 'B')).submitted, 0);
    assert.strictEqual(await gen(db, ACC), g);
  });

  await test('경합: 워커가 넣은 행은 다음 앱 동기화가 갱신하거나 사라진 것으로 표시', async () => {
    const db = freshDb();
    const due = NOW + 5 * DAY;
    await db.batch(ACC, [...workerRow({ id: 'A', courseId: 'C1', courseNm: 'x', title: '워커 A', due }, NOW), ...workerRow({ id: 'Z', title: '워커 Z', due }, NOW)]);
    assert.strictEqual((await todo(db, ACC, 'A')).sync_gen, 0, '동기화 기록이 없으면 0');
    await Promise.all([
      shadowWriteLmsSync(USER, lmsInput([assignment('A', '앱 A', iso(due))]), { db, now: () => NOW + HOUR }),
      db.batch(ACC, workerRow({ id: 'A', courseId: 'C1', title: '워커 A2', due }, NOW + 1)),
    ]);
    const a = await todo(db, ACC, 'A');
    assert.deepStrictEqual([a.title, a.fetched_at, a.sync_gen, a.gone_at], ['앱 A', NOW + HOUR, await gen(db, ACC), null]);
    assert.ok((await todo(db, ACC, 'Z')).gone_at, '앱 목록에 없으면 사라진 항목');
    // 사라졌다가 워커 목록에 다시 나타나면 되살아남
    await db.batch(ACC, workerRow({ id: 'Z', title: '워커 Z', due }, NOW + 2 * HOUR));
    assert.strictEqual((await todo(db, ACC, 'Z')).gone_at, null);
  });

  await test('워커가 날짜·진도를 못 읽으면(NULL) 이전 값을 남김', async () => {
    const db = freshDb();
    await db.batch(ACC, workerRow({ id: 'L', kind: 'lecture', courseNm: '과목', title: '1주차', due: NOW + DAY, progress: 40 }, NOW));
    await db.batch(ACC, workerRow({ id: 'L', kind: 'lecture', title: '1주차', due: null, progress: null }, NOW + 1));
    const l = await todo(db, ACC, 'L');
    assert.deepStrictEqual([l.due_at, l.progress, l.course_name], [NOW + DAY, 40, '과목']);
  });

  // ---- 6. 알람·위젯 조회 ----
  await test('SQL_AGENDA: 지난 마감·완료·숨김·꺼짐은 빠지고 마감 순', async () => {
    const db = freshDb();
    const ids = ['late', 'done', 'hidden', 'off', 'past', 'sub', 'soon'];
    await db.batch(ACC, [
      ...ids.flatMap(id => workerRow({ id, title: id, due: id === 'past' ? NOW : id === 'soon' ? NOW + HOUR : NOW + DAY }, NOW)),
      workerComplete('sub', NOW),
      { sql: "INSERT INTO us_item_flag (kind, item_key, flag) VALUES ('todo', 'done', 'done')", params: [] },
      { sql: "INSERT INTO us_item_flag (kind, item_key, flag) VALUES ('todo', 'hidden', 'hidden')", params: [] },
      { sql: "INSERT INTO us_alert_override (src_kind, src_id, alert_on) VALUES ('todo', 'off', 0)", params: [] },
      { sql: "INSERT INTO us_alert_override (src_kind, src_id, alert_on) VALUES ('hs_period', 'p_on', 1)", params: [] },
      { sql: "INSERT INTO rc_event (src_kind, src_id, title, due_at, alert_on) VALUES ('hs_period', 'p_on', '수강신청', ?, 0)", params: [NOW + 2 * HOUR] },
      { sql: "INSERT INTO rc_event (src_kind, src_id, title, due_at, alert_on) VALUES ('eroom', 'e_off', '비교과', ?, 0)", params: [NOW + 2 * HOUR] },
    ]);
    const rows = await db.query(ACC, R.SQL_AGENDA, [NOW]);
    assert.deepStrictEqual(rows.map(r => r.src_id), ['soon', 'p_on', 'late']);
    assert.deepStrictEqual(Object.keys(rows[0]).sort(), ['course_name', 'due_at', 'entry_kind', 'src_id', 'src_kind', 'sub_kind', 'title']);
    assert.deepStrictEqual(rows.map(r => r.entry_kind), ['todo', 'event', 'todo']);
  });

  await test('SQL_TODO_LAST_OK: 앱 동기화 성공 시각을 위젯이 읽음', async () => {
    const db = freshDb();
    await shadowWriteLmsSync(USER, lmsInput([]), { db, now: () => NOW });
    assert.strictEqual((await one(db, ACC, J.SQL_TODO_LAST_OK)).last_ok_at, NOW);
  });

  // ---- 7. 학교 공지 워커 열 ----
  await test('lg_school_baseline: 워커 번호는 커질 때만, 앱 열은 그대로 (TS·Java 같은 행)', async () => {
    const db = freshDb();
    assert.strictEqual(await L.readWorkerNotifiedNo(db, ACC, 's1'), null);
    await exec(db, ACC, 'INSERT INTO lg_school_baseline (source_id, baseline_no, last_seen_no) VALUES (?, ?, ?)', ['s1', 10, 20]);
    await L.writeWorkerNotifiedNo(db, ACC, 's1', 15, NOW);
    await L.writeWorkerNotifiedNo(db, ACC, 's1', 12, NOW);
    assert.strictEqual(await L.readWorkerNotifiedNo(db, ACC, 's1'), 15);
    await db.batch(ACC, [{ sql: J.SQL_SCHOOL_INSERT, params: ['s1', 18, NOW] }, { sql: J.SQL_SCHOOL_RAISE, params: [18, NOW, 's1', 18] }]);
    await db.batch(ACC, [{ sql: J.SQL_SCHOOL_INSERT, params: ['s2', 3, NOW] }, { sql: J.SQL_SCHOOL_RAISE, params: [3, NOW, 's2', 3] }]);
    assert.strictEqual(await L.readWorkerNotifiedNo(db, ACC, 's1'), 18);
    const r = await one(db, ACC, "SELECT * FROM lg_school_baseline WHERE source_id = 's1'");
    assert.deepStrictEqual([r.baseline_no, r.last_seen_no], [10, 20]);
    assert.deepStrictEqual((await db.query(ACC, J.SQL_SCHOOL_READ)).map(x => [x.source_id, x.worker_notified_no]).sort(), [['s1', 18], ['s2', 3]]);
  });

  // ---- 8. 앱 연결부 (ledgerStore) ----
  await test('claimNewItems: 워커가 먼저 알린 것은 빠지고, 로그아웃 뒤엔 빈 목록, DB를 못 쓰면 모두', async () => {
    const db = freshDb();
    const items = [{ id: 'a' }, { id: 'b' }];
    await exec(db, ACC, J.SQL_CLAIM_NOTIFICATION, ['new:lms_todo:a', 'lms_todo', 'ch', NOW, 'worker']);
    assert.deepStrictEqual(await claimNewItems(target(db), 'lms_todo', items, i => i.id, 'app'), [{ id: 'b' }]);
    assert.deepStrictEqual(await claimNewItems(target(db), 'lms_todo', items, i => i.id, 'app'), []);
    assert.deepStrictEqual(await claimNewItems(target(db, { isCurrent: () => false }), 'lms_todo', [{ id: 'c' }], i => i.id, 'app'), []);
    const broken = { query: async () => { throw new Error('no db'); }, batch: async () => { throw new Error('no db'); } };
    assert.deepStrictEqual(await claimNewItems(target(broken), 'lms_todo', items, i => i.id, 'app'), items);
    assert.deepStrictEqual([...(await loadSeen(target(broken), ['lms_todo']))], []);
    assert.strictEqual(await recordSeen(target(broken), 'lms_todo', ['a']), false);
  });

  await test('ledgerStore: 게스트·로그아웃 뒤에는 DB 파일을 만들지 않음', async () => {
    const db = freshDb();
    assert.strictEqual(await prepareLedger(target(db, { scope: Promise.resolve(GUEST_SCOPE) }), { seenItemKeys: ['a'] }), false);
    assert.strictEqual(await recordSeen(target(db, { isCurrent: () => false }), 'lms_todo', ['a']), false);
    assert.deepStrictEqual(dbFiles(db), []);
    // 줄을 기다리는 사이 로그아웃
    let current = true;
    const t = target(db, { isCurrent: () => current });
    const p = recordSeen(t, 'lms_todo', ['a']);
    current = false;
    assert.strictEqual(await p, false);
    assert.deepStrictEqual(dbFiles(db), []);
    assert.strictEqual(await prepareLedger(target(db), { seenItemKeys: ['C1_quiz_1'] }), true);
    assert.deepStrictEqual([...(await loadSeen(target(db), ['lms_todo', 'lms_notice']))], ['C1_quiz_1']);
  });

  // ---- 9. 업데이트 직후 채우기·로그아웃 순서 ----
  await test('seedLmsFromState: 동기화한 적 없을 때만 채우고, 실제 동기화가 이어서 덮음', async () => {
    const db = freshDb();
    const due = NOW + DAY;
    const st = { assignments: [assignment('A', '저장된 A', iso(due))], lectures: [], fetchedAt: NOW - HOUR };
    assert.deepStrictEqual(await seedLmsFromState('', st, { db }), [], '게스트에는 넣지 않음');
    assert.deepStrictEqual(dbFiles(db), []);
    await assert.rejects(seedLmsFromState(USER, st, { db, isCurrent: () => false }), e => e.name === 'SyncAbortedError');
    assert.deepStrictEqual(dbFiles(db), []);
    assert.deepStrictEqual(await seedLmsFromState(USER, st, { db }), ['lms_todo']);
    assert.deepStrictEqual((await db.query(ACC, R.SQL_AGENDA, [NOW])).map(r => r.title), ['저장된 A']);
    assert.strictEqual((await todo(db, ACC, 'A')).fetched_at, NOW - HOUR, '받은 시각 그대로라 더 최근 결과가 덮을 수 있음');
    await shadowWriteLmsSync(USER, lmsInput([assignment('A', '새 A', iso(due))]), { db, now: () => NOW });
    assert.deepStrictEqual(await seedLmsFromState(USER, st, { db }), []);
    assert.strictEqual((await todo(db, ACC, 'A')).title, '새 A');
  });

  await test('로그아웃: 활성 계정 해제(beforeDelete)가 끝난 뒤 파일을 지움, 해제가 실패해도 지움', async () => {
    const db = freshDb();
    await L.markSeen(db, ACC, 'lms_todo', ['a'], NOW);
    const order = [];
    const spy = { ...db, query: db.query.bind(db), batch: db.batch.bind(db), deleteAccount: a => (order.push('delete'), db.deleteAccount(a)) };
    const release = async () => {
      await new Promise(r => setTimeout(r, 20));
      assert.strictEqual(dbFiles(db).length, 1, '해제하는 동안 파일이 남아 있음');
      order.push('released');
    };
    assert.strictEqual(await shadowDeleteAccountOnLogout(USER, { db: spy, beforeDelete: release }), true);
    assert.deepStrictEqual(order, ['released', 'delete']);
    assert.deepStrictEqual(dbFiles(db), []);
    await L.markSeen(db, ACC, 'lms_todo', ['a'], NOW);
    assert.strictEqual(await shadowDeleteAccountOnLogout(USER, { db, beforeDelete: () => Promise.reject(new Error('x')) }), true);
    assert.deepStrictEqual(dbFiles(db), []);
  });

  // ---- 10. 큰 칸 가드 ----
  await test('1.5MB 가드: 바이트 기준, 글자·태그 중간에서 자르지 않음', () => {
    assert.strictEqual(MAX_CELL_BYTES, 1572864);
    assert.strictEqual(utf8ByteLength('한a😀'), 8);
    assert.strictEqual(truncateUtf8('한글', 5), '한');
    assert.strictEqual(truncateUtf8('a😀', 4), 'a');
    const fit = 'a'.repeat(MAX_CELL_BYTES);
    assert.strictEqual(guardHtmlCell(fit, 't'), fit);
    const han = `<p>${'가'.repeat(MAX_CELL_BYTES / 3)}</p>`; // 글자 수는 상한보다 작지만 바이트는 넘음
    const cut = guardHtmlCell(han, 't');
    assert.ok(utf8ByteLength(cut) <= MAX_CELL_BYTES && utf8ByteLength(cut) > MAX_CELL_BYTES - 4);
    assert.ok(!cut.includes('\ufffd'));
    const tag = `${'a'.repeat(MAX_CELL_BYTES - 5)}<img src="x">b`;
    assert.ok(guardHtmlCell(tag, 't').endsWith('a'), '잘린 태그는 통째로 뺌');
    assert.strictEqual(jsonCellFits(fit, 't'), true);
    assert.strictEqual(jsonCellFits(`${fit}a`, 't'), false);
  });

  await test('1.5MB 가드: 공지 본문은 잘라 저장, 학사 묶음은 그 묶음만 건너뜀, 목록 SQL에 본문 열 없음', async () => {
    const db = freshDb();
    const notice = {
      id: 'N1', courseId: 'C1', courseNm: '과목1', boardNo: '7', boardItemNo: 'N1', title: '큰 공지', author: '', dateStr: '2099.03.02',
      summaryLines: ['큰 공지'], fullBody: `<p>${'가'.repeat(800_000)}</p>`, attachments: [],
    };
    await shadowWriteLmsSync(USER, { ...lmsInput([]), todoNotices: [notice] }, { db, now: () => NOW });
    const row = await one(db, ACC, 'SELECT LENGTH(CAST(body_html AS BLOB)) AS n FROM rc_course_notice_body');
    assert.ok(row && row.n > 1_000_000 && row.n <= MAX_CELL_BYTES, `저장된 크기: ${row?.n}`);
    assert.ok(!/body_html|\*/.test(COURSE_NOTICE_LIST_SQL));
    const input = academicWriteInput({ grades: ['x'.repeat(MAX_CELL_BYTES)], timetable: [1] }, null);
    assert.deepStrictEqual(input.datasets.map(d => d.dataset), ['timetable']);
  });

  await test('runSync: writeLmsTodo와 함께 쓰는 gen은 1씩 증가 (워커는 올리지 않음)', async () => {
    const db = freshDb();
    for (let i = 1; i <= 2; i++) {
      await runSync(db, ACC, LMS_SOURCES.todo, tx => writeLmsTodo(tx, [assignment('A', 'A', iso(NOW + DAY))], []), { now: () => NOW + i });
      await db.batch(ACC, workerRow({ id: 'A', title: 'A', due: NOW + DAY }, NOW + i));
      assert.strictEqual(await gen(db, ACC), i);
    }
  });

  // ---- 11. 교차 리뷰 회귀 검증 (H2 · H3 · L1) ----
  await test('H2: 앱 느린 응답(todoFetchedAt)이 워커 최신 submitted·신규 항목을 덮거나 gone_at 찍지 않음', async () => {
    const db = freshDb();
    const due = NOW + DAY;
    // T=1000: 초기 동기화 (A 미제출)
    await shadowWriteLmsSync(USER, { ...lmsInput([assignment('A', '과제 A', iso(due))]), todoFetchedAt: NOW }, { db, now: () => NOW });
    // T=1500: 워커가 A 제출 완료 + 신규 B 삽입
    await db.batch(ACC, [
      ...workerRow({ id: 'B', title: '새 과제 B', due }, NOW + 500),
      workerComplete('A', NOW + 500),
    ]);
    // T=4000에 커밋되지만 요청 시각(todoFetchedAt)은 T=1200이었던 느린 앱 동기화 (A 미제출, B 없음)
    await shadowWriteLmsSync(USER, { ...lmsInput([assignment('A', '과제 A', iso(due))]), todoFetchedAt: NOW + 200 }, { db, now: () => NOW + 3000 });
    assert.strictEqual((await todo(db, ACC, 'A')).submitted, 1, '워커가 확인한 제출 완료 유지');
    assert.strictEqual((await todo(db, ACC, 'B')).gone_at, null, '워커가 넣은 최신 항목을 gone 처리하면 안 됨');
    // T=5000에 다시 앱 동기화가 와도 complete 부분 실패로 submitted=0을 보내면 submitted=1 보존
    await shadowWriteLmsSync(USER, { ...lmsInput([assignment('A', '과제 A', iso(due))]), todoFetchedAt: NOW + 4000 }, { db, now: () => NOW + 4000 });
    assert.strictEqual((await todo(db, ACC, 'A')).submitted, 1, '이미 확인된 submitted=1은 0으로 되돌아가지 않음');
  });

  await test('H2: 워커가 먼저 rc_todo를 채웠으면 seedLmsFromState가 덮어쓰지 않음', async () => {
    const db = freshDb();
    const due = NOW + DAY;
    await db.batch(ACC, workerRow({ id: 'W1', title: '워커 최신', due }, NOW));
    const seeded = await seedLmsFromState(
      USER,
      { assignments: [assignment('OLD', '옛 캐시', iso(due))], lectures: [], fetchedAt: NOW - HOUR },
      { db }
    );
    assert.deepStrictEqual(seeded, []);
    assert.strictEqual((await todo(db, ACC, 'W1')).gone_at, null);
    assert.strictEqual(await todo(db, ACC, 'OLD'), undefined);
  });

  await test('H3: importLegacyLedger는 온라인 강의(todoIds)를 포함하고, 포털 공지만 있거나 allowSeed=false면 과잉 시딩 금지', async () => {
    const db1 = freshDb();
    await L.importLegacyLedger(db1, ACC, { seenItemKeys: ['PORTAL_LMS_1'] }, NOW);
    assert.strictEqual(await L.isSeeded(db1, ACC, 'lms_todo'), false, '포털 공지만으로는 todo 시딩 금지');
    assert.strictEqual(await L.isSeeded(db1, ACC, 'lms_notice'), false, '포털 공지만으로는 과목 공지 시딩 금지');

    const db2 = freshDb();
    await L.importLegacyLedger(db2, ACC, { seenItemKeys: ['C1_assignment_1'], todoIds: ['C1_lecture_1'], allowSeed: false }, NOW);
    assert.ok(await L.hasSeen(db2, ACC, 'lms_todo', 'C1_lecture_1'), '온라인 강의 ID 이관됨');
    assert.strictEqual(await L.isSeeded(db2, ACC, 'lms_todo'), false, 'allowSeed=false면 시딩 표식 미기록');
    assert.strictEqual(await L.isSeeded(db2, ACC, 'lms_notice'), false);

    const db3 = freshDb();
    await L.importLegacyLedger(db3, ACC, { seenItemKeys: ['C1_assignment_1'], todoIds: ['C1_lecture_1'], allowSeed: true }, NOW);
    assert.ok(await L.hasSeen(db3, ACC, 'lms_todo', 'C1_lecture_1'));
    assert.strictEqual(await L.isSeeded(db3, ACC, 'lms_todo'), true);
    assert.strictEqual(await L.isSeeded(db3, ACC, 'lms_notice'), true);
  });

  await test('L1: guardHtmlCell은 평문 부등호(<)를 태그로 오절단하지 않고, 첨부 상한은 256KB', () => {
    assert.strictEqual(MAX_ATTACHMENTS_BYTES, 256 * 1024);
    const plain = `점수 < 60 기준 안내: ${'가'.repeat(600_000)}`;
    const cut = guardHtmlCell(plain, 'plain');
    assert.ok(utf8ByteLength(cut) > 1_000_000 && utf8ByteLength(cut) <= MAX_CELL_BYTES, '평문 < 앞부분만 남기고 날리면 안 됨');
    assert.strictEqual(jsonCellFits('a'.repeat(MAX_ATTACHMENTS_BYTES), 'att', MAX_ATTACHMENTS_BYTES), true);
    assert.strictEqual(jsonCellFits('a'.repeat(MAX_ATTACHMENTS_BYTES + 1), 'att', MAX_ATTACHMENTS_BYTES), false);
  });

  console.log(`  -> ledger PASSED (${passed} tests)`);
} finally {
  for (const db of opened) {
    try {
      db.close();
    } catch {}
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
