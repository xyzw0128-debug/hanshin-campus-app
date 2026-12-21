// DB 재설계 3단계 테스트: 사용자 영구 상태 us_read·us_read_from·us_alert_override·us_course_link,
// 옛 상태(hs_lms_state·UserConfig) 1회 멱등 import, 동기화 뒤 보존, 계정 A/B·게스트 경계.
// Node 내장 node:sqlite(nodeDriver)로 임시 폴더에서 돌리고 끝나면 지운다. 네트워크 접속 없음.
// 실행: npx tsx tests/test_user_state.mjs
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createNodeLocalDb } from '../src/db/nodeDriver.ts';
import { accountScopeFor, GUEST_SCOPE } from '../src/db/types.ts';
import { CacheTx, runSync, recordSyncFailure } from '../src/db/cacheTx.ts';
import * as us from '../src/db/repos/userState.ts';
import { shadowWriteLmsSync, shadowDeleteAccountOnLogout } from '../src/sync/lmsShadow.ts';
import {
  diffReadState,
  loadUserState,
  persistPublicUserState,
  persistReadChanges,
  persistScheduleAlertOverride,
  sameBoolMap,
} from '../src/services/userStateStore.ts';
import { isSchoolRead, schoolKey } from '../src/utils/schoolRead.ts';
import { isScheduleAlertOn } from '../src/utils/schedule.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = path.join(ROOT, 'src/db/migrations');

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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-userstate-'));
let dirCount = 0;
const opened = [];
const freshDb = () => {
  const db = createNodeLocalDb({ dir: path.join(tmpRoot, `d${++dirCount}`), migrationsDir: MIGRATIONS });
  opened.push(db);
  return db;
};

const USER = 'tester01';
const OTHER = 'tester02';
const T0 = 1_900_000_000_000;
const { READ_KINDS } = us;

/** 사용자 상태 전체(시각 포함)를 비교 가능한 모양으로 */
async function dumpUs(db, acc) {
  return {
    read: await db.query(acc, 'SELECT kind, item_key, is_read, read_at FROM us_read ORDER BY kind, item_key'),
    from: await db.query(acc, 'SELECT kind, from_day, set_at FROM us_read_from ORDER BY kind'),
    alert: await db.query(acc, 'SELECT src_kind, src_id, alert_on, set_at FROM us_alert_override ORDER BY src_kind, src_id'),
    link: await db.query(acc, 'SELECT system, external_id, course_id FROM us_course_link ORDER BY system, external_id'),
    marker: await db.query(acc, 'SELECT value FROM meta WHERE key = ?', [us.LEGACY_IMPORT_META_KEY]),
  };
}

const schoolNotice = (boardId, artclNo, dateStr) => ({ boardId, artclNo: String(artclNo), title: `글 ${artclNo}`, dateStr, url: '' });

// ---- 가짜 LMS 항목 (test_remote_cache.mjs와 같은 모양) ----
const course = (id, nm) => ({ course_id: id, class_no: '01', course_nm: nm, prof_nm: '교수' });
const notice = (id, title) => ({
  id, courseId: 'C1', courseNm: '과목1', boardNo: '7', boardItemNo: id, title, author: '', dateStr: '2099.03.02',
  isUrgent: false, summaryLines: [title], fullBody: title, attachments: [],
});
const lmsInput = notices => ({
  courses: [course('C1', '과목1')], coursesOk: true,
  portalNotices: [], portalOk: true,
  assignments: [], lectures: [], todoNotices: notices, materials: [], todoOk: true,
});

/** 테스트용 대상: 세대 번호를 바꾸면 isCurrent가 false */
function target(db, scopePromise, epochRef = { v: 0 }) {
  const epoch = epochRef.v;
  return { db, scope: scopePromise, isCurrent: () => epochRef.v === epoch, now: () => T0 };
}

try {
  console.log('사용자 상태(3단계) 테스트');
  const ACC = await accountScopeFor(USER);
  const ACC2 = await accountScopeFor(OTHER);

  // ---- 1. 키 규약 ----
  await test('일정 id ↔ (src_kind, src_id) 양방향 매핑', () => {
    const cases = [
      ['hp_schedule_123', 'hp_schedule', '123'],
      ['hs_period_2026_1_A01', 'hs_period', '2026_1_A01'],
      ['er_ABC==', 'eroom', 'ABC=='],
      ['custom-id', 'schedule', 'custom-id'],
      ['hp_schedule_', 'schedule', 'hp_schedule_'], // 접두사만 있으면 알 수 없는 형식으로 보존
    ];
    for (const [id, kind, srcId] of cases) {
      assert.deepStrictEqual(us.scheduleAlertKey(id), { srcKind: kind, srcId }, id);
      assert.strictEqual(us.scheduleIdFromAlertKey(kind, srcId), id, `되돌리기 ${id}`);
    }
    assert.strictEqual(us.scheduleIdFromAlertKey('todo', 'C1_assignment_A'), null, 'todo는 일정 id가 아님');
  });

  // ---- 2. us_read ----
  await test('us_read: is_read 1 읽음 / 0 명시적 안 읽음 / 행 없음 구분', async () => {
    const db = freshDb();
    await us.setRead(db, ACC, READ_KINDS.lmsNotice, ['N1', 'N2', 'N3'], true, T0);
    await us.setRead(db, ACC, READ_KINDS.lmsNotice, ['N2'], false, T0 + 1);
    assert.strictEqual(await us.getRead(db, ACC, READ_KINDS.lmsNotice, 'N1'), true);
    assert.strictEqual(await us.getRead(db, ACC, READ_KINDS.lmsNotice, 'N2'), false);
    assert.strictEqual(await us.getRead(db, ACC, READ_KINDS.lmsNotice, 'N9'), undefined);
    // 읽음 판정은 행 존재가 아니라 is_read = 1
    assert.deepStrictEqual(await us.getReadKeys(db, ACC, READ_KINDS.lmsNotice), ['N1', 'N3']);
    assert.deepStrictEqual(await us.getReadMap(db, ACC, READ_KINDS.lmsNotice), { N1: true, N2: false, N3: true });
    const row = (await db.query(ACC, 'SELECT is_read, read_at FROM us_read WHERE kind = ? AND item_key = ?', [READ_KINDS.lmsNotice, 'N2']))[0];
    assert.deepStrictEqual({ ...row }, { is_read: 0, read_at: T0 + 1 });
    // 같은 키 다시 쓰기는 행을 늘리지 않음 (INSERT OR IGNORE + UPDATE)
    await us.setRead(db, ACC, READ_KINDS.lmsNotice, ['N1', 'N1'], true, T0 + 2);
    assert.strictEqual(Number((await db.query(ACC, 'SELECT COUNT(*) AS n FROM us_read'))[0].n), 3);
    await us.clearRead(db, ACC, READ_KINDS.lmsNotice, ['N3']);
    assert.strictEqual(await us.getRead(db, ACC, READ_KINDS.lmsNotice, 'N3'), undefined);
    // 종류가 다르면 같은 키도 따로
    await us.setRead(db, ACC, READ_KINDS.schoolNotice, ['N1'], false, T0);
    assert.strictEqual(await us.getRead(db, ACC, READ_KINDS.lmsNotice, 'N1'), true);
    await us.clearAllReads(db, ACC, READ_KINDS.schoolNotice);
    assert.deepStrictEqual(await us.getReadMap(db, ACC, READ_KINDS.schoolNotice), {});
    assert.deepStrictEqual(await us.getReadKeys(db, ACC, READ_KINDS.lmsNotice), ['N1']);
  });

  await test('학교 공지 읽음 판정: DB 스냅샷으로 만든 상태가 기존 schoolReads 판정과 같음', async () => {
    const db = freshDb();
    const notices = [
      schoolNotice('b1', 10, '2099.03.01'), // 기준일 이전 → 기본 읽음
      schoolNotice('b1', 11, '2099.03.20'), // 기준일 이후 → 기본 안 읽음
      schoolNotice('b1', 12, '2099.03.21'), // 직접 읽음
      schoolNotice('b1', 13, '2099.03.01'), // 기준일 이전이지만 직접 안 읽음(is_read = 0)
      schoolNotice('b2', 5, ''), // 날짜 없음 + 기준 번호 안 → 읽음
      schoolNotice('b2', 9, ''), // 날짜 없음 + 기준 번호 밖 → 안 읽음
    ];
    const legacy = {
      schoolReadFrom: '20990310',
      schoolReads: { [schoolKey(notices[2])]: true, [schoolKey(notices[3])]: false },
    };
    const homepage = { readBaseline: { b2: 6 } };
    await us.importLegacyUserState(db, GUEST_SCOPE, legacy, T0);
    const snap = await us.readUserStateSnapshot(db, GUEST_SCOPE);
    const fromDb = { schoolReads: snap.schoolReads, schoolReadFrom: snap.schoolReadFrom, homepage };
    const expected = [true, false, true, false, true, false];
    for (const [i, n] of notices.entries()) {
      assert.strictEqual(isSchoolRead(n, { ...legacy, homepage }), expected[i], `레거시 ${schoolKey(n)}`);
      assert.strictEqual(isSchoolRead(n, fromDb), expected[i], `DB ${schoolKey(n)}`);
    }
    assert.deepStrictEqual(snap.schoolReads, legacy.schoolReads);
  });

  // ---- 3. us_read_from ----
  await test('us_read_from: 처음 한 번만 설정, 명시적 변경은 덮어씀, 형식 검사', async () => {
    const db = freshDb();
    assert.strictEqual(await us.getReadFrom(db, ACC, READ_KINDS.schoolNotice), null);
    assert.strictEqual(await us.initReadFrom(db, ACC, READ_KINDS.schoolNotice, '20990301', T0), '20990301');
    assert.strictEqual(await us.initReadFrom(db, ACC, READ_KINDS.schoolNotice, '20990415', T0 + 1), '20990301', '이미 있으면 그대로');
    await us.setReadFrom(db, ACC, READ_KINDS.schoolNotice, '20990501', T0 + 2);
    assert.strictEqual(await us.getReadFrom(db, ACC, READ_KINDS.schoolNotice), '20990501');
    await assert.rejects(us.setReadFrom(db, ACC, READ_KINDS.schoolNotice, '2099-05-01'), /YYYYMMDD/);
    assert.strictEqual(await us.initReadFrom(db, ACC, READ_KINDS.schoolNotice, 'bad', T0), '20990501', '잘못된 형식은 무시');
  });

  // ---- 4. us_alert_override + v_agenda ----
  await test('us_alert_override: 일정 id로 읽기·쓰기·삭제, isScheduleAlertOn과 같은 값', async () => {
    const db = freshDb();
    await us.setScheduleAlertOverride(db, ACC, 'hp_schedule_1', true, T0);
    await us.setScheduleAlertOverride(db, ACC, 'er_P9', false, T0);
    await us.setScheduleAlertOverride(db, ACC, 'hp_schedule_1', false, T0 + 1); // 덮어쓰기
    await us.setAlertOverride(db, ACC, { srcKind: 'todo', srcId: 'C1_assignment_A' }, false, T0);
    const overrides = await us.getScheduleAlertOverrides(db, ACC);
    assert.deepStrictEqual(overrides, { er_P9: false, hp_schedule_1: false }, 'todo는 일정 오버라이드에 섞이지 않음');
    assert.strictEqual(await us.getAlertOverride(db, ACC, us.scheduleAlertKey('hp_schedule_1')), false);
    const item = { id: 'er_P9', title: '비교과', category: 'nonsubject' };
    assert.strictEqual(isScheduleAlertOn(item, { scheduleAlertCategories: ['nonsubject'], scheduleAlertOverrides: overrides }), false, '오버라이드가 카테고리보다 우선');
    await us.deleteScheduleAlertOverride(db, ACC, 'er_P9');
    assert.strictEqual(await us.getAlertOverride(db, ACC, us.scheduleAlertKey('er_P9')), undefined);
    assert.strictEqual(isScheduleAlertOn(item, { scheduleAlertCategories: ['nonsubject'], scheduleAlertOverrides: await us.getScheduleAlertOverrides(db, ACC) }), true);
  });

  await test('v_agenda: us_alert_override(src_kind, src_id)가 rc_event·rc_todo 기본값보다 우선', async () => {
    const db = freshDb();
    const due = T0 + 86_400_000;
    // 4단계 물질화를 흉내: rc_event는 일정 id를 scheduleAlertKey로 나눈 (src_kind, src_id)로 저장
    const ev = id => {
      const k = us.scheduleAlertKey(id);
      return { sql: 'INSERT INTO rc_event (src_kind, src_id, title, due_at, eligible, alert_on) VALUES (?, ?, ?, ?, 1, 0)', params: [k.srcKind, k.srcId, id, due] };
    };
    await db.batch(ACC, [
      ev('hp_schedule_1'),
      ev('hs_period_7'),
      ev('er_P1'),
      { sql: "INSERT INTO rc_todo (item_id, course_id, kind, title, due_at, submitted) VALUES ('C1_assignment_A', 'C1', 'assignment', '과제', ?, 0)", params: [due] },
    ]);
    await us.setScheduleAlertOverride(db, ACC, 'hp_schedule_1', true, T0);
    await us.setScheduleAlertOverride(db, ACC, 'er_P1', true, T0);
    await us.setAlertOverride(db, ACC, { srcKind: us.TODO_ALERT_KIND, srcId: 'C1_assignment_A' }, false, T0);
    const rows = await db.query(ACC, 'SELECT src_kind, src_id, alert_on FROM v_agenda ORDER BY src_kind, src_id');
    const byId = Object.fromEntries(rows.map(r => [us.scheduleIdFromAlertKey(r.src_kind, r.src_id) ?? `todo:${r.src_id}`, Number(r.alert_on)]));
    assert.deepStrictEqual(byId, { er_P1: 1, hp_schedule_1: 1, hs_period_7: 0, 'todo:C1_assignment_A': 0 });
  });

  // ---- 5. us_course_link ----
  await test('us_course_link: 넣기·바꾸기·읽기·지우기, 빈 값 거부', async () => {
    const db = freshDb();
    await us.setCourseLink(db, ACC, 'hsctis', 'SUBJ01', 'C1', T0);
    await us.setCourseLink(db, ACC, 'hsctis', 'SUBJ02', 'C2', T0);
    await us.setCourseLink(db, ACC, 'eroom', 'X', 'C3', T0);
    await us.setCourseLink(db, ACC, 'hsctis', 'SUBJ01', 'C9', T0 + 5);
    assert.strictEqual(await us.getCourseLink(db, ACC, 'hsctis', 'SUBJ01'), 'C9');
    assert.strictEqual(await us.getCourseLink(db, ACC, 'hsctis', 'NONE'), null);
    assert.deepStrictEqual(
      (await us.getCourseLinks(db, ACC, 'hsctis')).map(l => [l.externalId, l.courseId, l.setAt]),
      [['SUBJ01', 'C9', T0 + 5], ['SUBJ02', 'C2', T0]]
    );
    assert.strictEqual((await us.getCourseLinks(db, ACC)).length, 3);
    await us.deleteCourseLink(db, ACC, 'hsctis', 'SUBJ02');
    assert.strictEqual((await us.getCourseLinks(db, ACC)).length, 2);
    await us.deleteCourseLink(db, ACC, '', 'SUBJ01'); // 빈 키는 무시
    assert.strictEqual((await us.getCourseLinks(db, ACC)).length, 2);
    await us.deleteAlertOverride(db, ACC, { srcKind: 'hp_schedule', srcId: '' }); // 빈 키는 무시
    await assert.rejects(us.setCourseLink(db, ACC, 'hsctis', '', 'C1'), /비어/);
  });

  // ---- 6. 레거시 1회 import ----
  const LEGACY = {
    readNoticeIds: ['N1', 'N2', 'N2'],
    schoolReads: { b1_1: true, b1_2: false },
    schoolReadFrom: '20990301',
    scheduleAlertOverrides: { hp_schedule_1: true, hs_period_3: false, er_P: true },
  };

  await test('레거시 import: 두 번 실행해도 결과(시각 포함)가 같음', async () => {
    const db = freshDb();
    const r1 = await us.importLegacyUserState(db, ACC, LEGACY, T0);
    assert.strictEqual(r1.imported, true);
    // 중복 N2가 제거되어 readNoticeIds(2) + schoolReads(2) + schoolReadFrom(1) + overrides(3) = 8문장
    assert.strictEqual(r1.statements, 8);
    const first = await dumpUs(db, ACC);
    const r2 = await us.importLegacyUserState(db, ACC, LEGACY, T0 + 999);
    assert.strictEqual(r2.imported, false, 'meta 표시가 있으면 건너뜀');
    assert.deepStrictEqual(await dumpUs(db, ACC), first);
    const snap = await us.readUserStateSnapshot(db, ACC);
    assert.deepStrictEqual(snap, {
      lmsReadIds: ['N1', 'N2'],
      schoolReads: { b1_1: true, b1_2: false },
      schoolReadFrom: '20990301',
      scheduleAlertOverrides: { er_P: true, hp_schedule_1: true, hs_period_3: false },
    });
  });

  await test('레거시 import: 다시 실행해도 DB에서 바꾼 사용자 값(안 읽음·알림·지운 행)을 덮지 않음', async () => {
    const db = freshDb();
    await us.importLegacyUserState(db, ACC, LEGACY, T0);
    // 사용자가 DB에서 바꿈: 읽음 → 명시적 안 읽음, 알림 켬 → 끔, 학교 공지 기록 하나 지움, 기준일 변경
    await us.setRead(db, ACC, READ_KINDS.lmsNotice, ['N1'], false, T0 + 1);
    await us.setScheduleAlertOverride(db, ACC, 'hp_schedule_1', false, T0 + 1);
    await us.clearRead(db, ACC, READ_KINDS.schoolNotice, ['b1_1']);
    await us.setReadFrom(db, ACC, READ_KINDS.schoolNotice, '20990401', T0 + 1);
    const changed = await dumpUs(db, ACC);
    await us.importLegacyUserState(db, ACC, LEGACY, T0 + 2);
    assert.deepStrictEqual(await dumpUs(db, ACC), changed, 'meta 표시로 건너뜀');
    // 표시가 없어져도(INSERT OR IGNORE) 있는 값은 그대로. 지운 행만 다시 들어옴 → 표시가 필요한 이유
    await db.batch(ACC, [{ sql: 'DELETE FROM meta WHERE key = ?', params: [us.LEGACY_IMPORT_META_KEY] }]);
    await us.importLegacyUserState(db, ACC, LEGACY, T0 + 3);
    const snap = await us.readUserStateSnapshot(db, ACC);
    assert.strictEqual((await us.getReadMap(db, ACC, READ_KINDS.lmsNotice)).N1, false);
    assert.strictEqual(snap.scheduleAlertOverrides.hp_schedule_1, false);
    assert.strictEqual(snap.schoolReadFrom, '20990401');
    assert.strictEqual(snap.schoolReads.b1_1, true);
  });

  await test('레거시 import: 게스트 DB에는 LMS 공지 읽음을 넣지 않고, 실패하면 표시도 남지 않음', async () => {
    const db = freshDb();
    await us.importLegacyUserState(db, GUEST_SCOPE, LEGACY, T0);
    const snap = await us.readUserStateSnapshot(db, GUEST_SCOPE);
    assert.deepStrictEqual(snap.lmsReadIds, []);
    assert.deepStrictEqual(snap.schoolReads, LEGACY.schoolReads);
    assert.strictEqual(snap.schoolReadFrom, '20990301');
    assert.strictEqual(Object.keys(snap.scheduleAlertOverrides).length, 3);

    // batch가 실패하면 표시도 없음 → 다음 실행에서 다시 시도
    const db2 = freshDb();
    const failing = { ...db2, query: db2.query.bind(db2), batch: async () => { throw new Error('disk'); } };
    await assert.rejects(us.importLegacyUserState(failing, ACC, LEGACY, T0), /disk/);
    assert.strictEqual((await dumpUs(db2, ACC)).marker.length, 0);
    assert.strictEqual((await us.importLegacyUserState(db2, ACC, LEGACY, T0)).imported, true);
    // 이상한 값은 건너뜀
    const db3 = freshDb();
    await us.importLegacyUserState(db3, ACC, { readNoticeIds: [null, '', 'ok'], schoolReads: { a: 'yes', b: true }, schoolReadFrom: 'x' }, T0);
    const s3 = await us.readUserStateSnapshot(db3, ACC);
    assert.deepStrictEqual(s3.lmsReadIds, ['ok']);
    assert.deepStrictEqual(s3.schoolReads, { b: true });
    assert.strictEqual(s3.schoolReadFrom, null);
  });

  // ---- 7. 동기화 뒤 보존 ----
  await test('동기화 뒤에도 us_* 유지: 공지가 사라졌다 다시 와도 읽음·오버라이드 그대로, CacheTx는 us_* 거부', async () => {
    const db = freshDb();
    await shadowWriteLmsSync(USER, lmsInput([notice('N1', '공지1'), notice('N2', '공지2')]), { db, now: () => T0 });
    await us.setRead(db, ACC, READ_KINDS.lmsNotice, ['N1'], true, T0);
    await us.setRead(db, ACC, READ_KINDS.lmsNotice, ['N2'], false, T0);
    await us.setScheduleAlertOverride(db, ACC, 'hp_schedule_1', true, T0);
    await us.setCourseLink(db, ACC, 'hsctis', 'S1', 'C1', T0);
    const before = await dumpUs(db, ACC);
    // 공지 N1이 목록에서 빠짐 → rc_course_notice에서 쓸려 나감
    await shadowWriteLmsSync(USER, lmsInput([notice('N2', '공지2')]), { db, now: () => T0 + 10 });
    assert.strictEqual(Number((await db.query(ACC, "SELECT COUNT(*) AS n FROM rc_course_notice WHERE notice_id = 'N1'"))[0].n), 0);
    assert.deepStrictEqual(await dumpUs(db, ACC), before, '원격 항목이 사라져도 us_* 그대로');
    // 다시 나타남
    await shadowWriteLmsSync(USER, lmsInput([notice('N1', '공지1'), notice('N2', '공지2')]), { db, now: () => T0 + 20 });
    assert.deepStrictEqual(await dumpUs(db, ACC), before);
    assert.deepStrictEqual(await us.getReadKeys(db, ACC, READ_KINDS.lmsNotice), ['N1']);
    // 조인으로 읽음 판정 (행 존재가 아니라 is_read = 1)
    const joined = await db.query(
      ACC,
      "SELECT n.notice_id, COALESCE(r.is_read, 0) AS is_read FROM rc_course_notice n LEFT JOIN us_read r ON r.kind = 'lms_notice' AND r.item_key = n.notice_id ORDER BY n.notice_id"
    );
    assert.deepStrictEqual(joined.map(r => [r.notice_id, Number(r.is_read)]), [['N1', 1], ['N2', 0]]);

    // 동기화 경로(CacheTx/runSync)는 us_* 를 쓸 수 없음
    const tx = new CacheTx('t', 1, 0);
    for (const sql of [
      'UPDATE us_read SET is_read = 0',
      'DELETE FROM us_read_from',
      'INSERT INTO us_alert_override (src_kind, src_id, alert_on) VALUES (?, ?, ?)',
      'DELETE FROM us_course_link',
    ]) {
      assert.throws(() => tx.exec(sql, sql.includes('?') ? ['a', 'b', 1] : []), /rc_·lg_·sync_/, sql);
    }
    await assert.rejects(runSync(db, ACC, 'lms_todo', t => t.exec('DELETE FROM us_read')), /rc_·lg_·sync_/);
    assert.deepStrictEqual(await dumpUs(db, ACC), before);
  });

  // ---- 8. 앱 연결(services/userStateStore) ----
  await test('diffReadState: 읽음·안 읽음·되돌리기를 DB 변경으로 (학교 공지 원래 값이 없으면 기록 삭제)', async () => {
    const db = freshDb();
    const before = { readNoticeIds: ['N0'], schoolReads: { b_1: false } };
    const touched = { notices: ['N1', 'N0'], school: ['b_1', 'b_2'] };
    const after = { readNoticeIds: ['N0', 'N1'], schoolReads: { b_1: true, b_2: true } };
    await us.applyReadChanges(db, ACC, diffReadState(after, touched), T0);
    assert.deepStrictEqual(await us.getReadKeys(db, ACC, READ_KINDS.lmsNotice), ['N0', 'N1']);
    assert.deepStrictEqual(await us.getReadMap(db, ACC, READ_KINDS.schoolNotice), { b_1: true, b_2: true });
    // 되돌리기: 이전 화면 상태로
    await us.applyReadChanges(db, ACC, diffReadState(before, touched), T0 + 1);
    assert.deepStrictEqual(await us.getReadKeys(db, ACC, READ_KINDS.lmsNotice), ['N0']);
    assert.deepStrictEqual(await us.getReadMap(db, ACC, READ_KINDS.schoolNotice), { b_1: false }, 'b_2는 기록 없음(기본 규칙)으로');
    // 안 읽음으로: 명시적 0
    await us.applyReadChanges(db, ACC, diffReadState({ readNoticeIds: [], schoolReads: { b_1: false } }, { notices: ['N0'], school: [] }), T0 + 2);
    assert.strictEqual(await us.getRead(db, ACC, READ_KINDS.lmsNotice, 'N0'), false);
    assert.ok(sameBoolMap({ a: true, b: false }, { b: false, a: true }));
    assert.ok(!sameBoolMap({ a: true }, { a: true, b: false }));
    assert.ok(!sameBoolMap({ a: undefined }, { b: true }), 'undefined 값 키가 다른 맵과 같다고 오판되지 않음');
    assert.ok(sameBoolMap(undefined, {}));
  });

  await test('loadUserState: import·넘겨받기·기준일 뒤 스냅샷, 세대가 바뀌면 읽지도 쓰지도 않음', async () => {
    const db = freshDb();
    const epoch = { v: 0 };
    const t = target(db, Promise.resolve(ACC), epoch);
    const snap = await loadUserState(t, {
      legacy: { readNoticeIds: ['N1'], schoolReads: { s_1: true } },
      carry: { schoolReads: { s_1: false, s_2: true }, scheduleAlertOverrides: { hp_schedule_5: true } },
      initialSchoolReadFrom: '20990310',
    });
    assert.deepStrictEqual(snap, {
      lmsReadIds: ['N1'],
      schoolReads: { s_1: false, s_2: true }, // 넘겨받은 화면 값이 이김
      schoolReadFrom: '20990310',
      scheduleAlertOverrides: { hp_schedule_5: true },
    });
    assert.strictEqual(await persistReadChanges(t, [{ kind: READ_KINDS.lmsNotice, key: 'N2', value: true }]), true);
    assert.strictEqual(await persistScheduleAlertOverride(t, 'hs_period_1', false), true);

    // 세대가 바뀐 뒤(로그아웃·계정 전환) 늦게 온 쓰기·읽기는 아무것도 하지 않음 → 다른 계정 파일이 생기지 않음
    epoch.v++;
    const fileB = db.resolvePath(ACC2);
    const stale = target(db, Promise.resolve(ACC2), { v: -1 });
    stale.isCurrent = () => false;
    assert.strictEqual(await persistReadChanges(stale, [{ kind: READ_KINDS.lmsNotice, key: 'X', value: true }]), false);
    assert.strictEqual(await loadUserState(stale, { legacy: { readNoticeIds: ['X'] } }), null);
    assert.strictEqual(fs.existsSync(fileB), false);
    assert.strictEqual(await persistReadChanges(t, [{ kind: READ_KINDS.lmsNotice, key: 'N3', value: true }]), false, '이전 세대 대상');
    assert.deepStrictEqual(await us.getReadKeys(db, ACC, READ_KINDS.lmsNotice), ['N1', 'N2']);

    // DB가 없는 환경: 실패를 삼키고 null/false
    const broken = { query: async () => { throw new Error('no db'); }, batch: async () => { throw new Error('no db'); } };
    const bt = target(broken, Promise.resolve(ACC));
    assert.strictEqual(await loadUserState(bt, { legacy: { readNoticeIds: ['N1'] } }), null);
    assert.strictEqual(await persistReadChanges(bt, [{ kind: READ_KINDS.lmsNotice, key: 'N1', value: true }]), false);
    assert.strictEqual(await persistScheduleAlertOverride(bt, 'hp_schedule_1', true), false);
  });

  await test('계정 A/B 격리 + 로그아웃 뒤 게스트 DB에 학교 공지 읽음·기준일·일정 알림 유지', async () => {
    const db = freshDb();
    const tA = target(db, Promise.resolve(ACC));
    const tB = target(db, Promise.resolve(ACC2));
    await loadUserState(tA, { legacy: { readNoticeIds: ['A1'], schoolReads: { s_1: true }, schoolReadFrom: '20990301' } });
    await loadUserState(tB, { legacy: { readNoticeIds: ['B1'] } });
    await persistReadChanges(tA, [{ kind: READ_KINDS.lmsNotice, key: 'A2', value: true }]);
    assert.deepStrictEqual((await us.readUserStateSnapshot(db, ACC)).lmsReadIds, ['A1', 'A2']);
    assert.deepStrictEqual((await us.readUserStateSnapshot(db, ACC2)).lmsReadIds, ['B1'], 'B는 A의 읽음을 보지 못함');
    assert.deepStrictEqual((await us.readUserStateSnapshot(db, ACC2)).schoolReads, {});

    // 로그인 전 게스트로 학교 공지를 봄
    const tG = target(db, Promise.resolve(GUEST_SCOPE));
    await persistReadChanges(tG, [{ kind: READ_KINDS.schoolNotice, key: 's_9', value: true }]);

    // A 로그아웃: 화면의 공개 상태를 게스트 DB에 맞춘 뒤 A 파일 삭제 (App.tsx handleLogout 순서)
    const pub = { schoolReads: { s_1: true, s_2: false }, schoolReadFrom: '20990301', scheduleAlertOverrides: { hp_schedule_1: true } };
    assert.strictEqual(await persistPublicUserState(tG, pub), true);
    assert.strictEqual(await shadowDeleteAccountOnLogout(USER, { db }), true);
    assert.strictEqual(fs.existsSync(db.resolvePath(ACC)), false);
    const guest = await us.readUserStateSnapshot(db, GUEST_SCOPE);
    assert.deepStrictEqual(guest, {
      lmsReadIds: [],
      schoolReads: { s_1: true, s_2: false, s_9: true },
      schoolReadFrom: '20990301',
      scheduleAlertOverrides: { hp_schedule_1: true },
    });
    assert.deepStrictEqual((await us.readUserStateSnapshot(db, ACC2)).lmsReadIds, ['B1'], '다른 계정 파일은 그대로');

    // 다시 로그인(A): 새 계정 DB가 게스트의 공개 상태를 넘겨받음, LMS 읽음은 없음
    const tA2 = target(db, Promise.resolve(ACC));
    const back = await loadUserState(tA2, { legacy: { readNoticeIds: [] , ...guest }, carry: guest });
    assert.deepStrictEqual(back.schoolReads, guest.schoolReads);
    assert.deepStrictEqual(back.lmsReadIds, []);
    assert.strictEqual(back.schoolReadFrom, '20990301');
  });

  await test('로그아웃 삭제는 줄 서 있는 사용자 상태 쓰기를 기다리고, 대기 중 세대 변경된 쓰기는 NotCurrentError로 차단', async () => {
    const base = freshDb();
    let release;
    const gate = new Promise(r => (release = r));
    let markEntered;
    const entered = new Promise(r => (markEntered = r));
    let batches = 0;
    const slow = {
      ...base,
      query: base.query.bind(base),
      deleteAccount: base.deleteAccount.bind(base),
      batch: async (acc, st) => {
        batches++;
        if (batches === 1) markEntered();
        await gate;
        return base.batch(acc, st);
      },
    };
    const epoch = { v: 0 };
    const t = target(slow, Promise.resolve(ACC), epoch);
    const write = persistReadChanges(t, [{ kind: READ_KINDS.lmsNotice, key: 'N1', value: true }]);
    await entered;
    assert.strictEqual(batches, 1, '첫 쓰기가 batch 안에서 기다리는 중');
    // epoch 증가 전에 두 번째 쓰기를 같은 #user_state 큐에 대기시켜 둔다 (run() 첫 줄을 통과해 enqueueAccountTask 대기 상태)
    const queuedLate = persistReadChanges(t, [{ kind: READ_KINDS.lmsNotice, key: 'N2', value: true }]);
    // t.scope(Promise.resolve) resolve + enqueueAccountTask 등록이 끝나도록 한 틱 양보
    await Promise.resolve();
    await Promise.resolve();
    // App.tsx: 세대를 먼저 올린 뒤 삭제 시작 → 큐에 대기하던 queuedLate는 콜백 진입 시 NotCurrentError로 차단되어야 함
    epoch.v++;
    let deleted = false;
    const del = shadowDeleteAccountOnLogout(USER, { db: slow }).then(r => (deleted = r));
    await Promise.resolve();
    assert.strictEqual(deleted, false, '진행 중인 쓰기가 끝나기 전에는 지우지 않음');
    release();
    assert.strictEqual(await write, true);
    assert.strictEqual(await queuedLate, false, '큐 대기 중 세대 변경된 쓰기는 DB를 열지 않고 차단');
    assert.strictEqual(batches, 1, '차단된 쓰기는 batch를 호출하지 않음');
    await del;
    assert.strictEqual(deleted, true);
    assert.strictEqual(fs.existsSync(base.resolvePath(ACC)), false, '삭제 뒤 파일이 다시 생기지 않음');
  });

  await test('loadUserState 읽기 도중 세대 변경 차단 + A→로그아웃→게스트(is_read=0 포함)→B 전환 격리 + # source 거부', async () => {
    // 1) loadUserState가 query 도중 세대가 바뀌면 null 반환 (결과 적용 안 함)
    const base = freshDb();
    await us.setRead(base, ACC, READ_KINDS.lmsNotice, ['N1'], true, T0);
    let releaseQuery;
    const queryGate = new Promise(r => (releaseQuery = r));
    let markQueryHit;
    const queryHit = new Promise(r => (markQueryHit = r));
    let held = false;
    const slowReadDb = {
      ...base,
      batch: base.batch.bind(base),
      deleteAccount: base.deleteAccount.bind(base),
      query: async (acc, sql, params) => {
        if (!held && sql.includes('us_read')) {
          held = true;
          markQueryHit();
          await queryGate;
        }
        return base.query(acc, sql, params);
      },
    };
    const epoch = { v: 0 };
    const tRead = target(slowReadDb, Promise.resolve(ACC), epoch);
    const loading = loadUserState(tRead);
    await queryHit;
    epoch.v++;
    releaseQuery();
    assert.strictEqual(await loading, null, '읽기 도중 세대가 바뀌면 스냅샷을 버리고 null 반환');

    // 2) 계정 A → 로그아웃 → 게스트에서 명시적 안 읽음(is_read=0) 기록 → 계정 B 로그인 시 공개 상태 전달 & A의 LMS 읽음 비유출
    const db2 = freshDb();
    const tA = target(db2, Promise.resolve(ACC));
    await loadUserState(tA, { legacy: { readNoticeIds: ['A_ONLY'], schoolReads: { b1_1: true }, schoolReadFrom: '20990301' } });
    // A 로그아웃 → 공개 상태 게스트 전달 + A 파일 삭제
    const tG = target(db2, Promise.resolve(GUEST_SCOPE));
    await persistPublicUserState(tG, { schoolReads: { b1_1: true }, schoolReadFrom: '20990301', scheduleAlertOverrides: { hp_schedule_2: true } });
    await shadowDeleteAccountOnLogout(USER, { db: db2 });
    // 게스트 상태에서 학교 공지 b1_2를 명시적 안 읽음(false → is_read=0) 처리
    await persistReadChanges(tG, [{ kind: READ_KINDS.schoolNotice, key: 'b1_2', value: false }]);
    const guestSnap = await us.readUserStateSnapshot(db2, GUEST_SCOPE);
    assert.deepStrictEqual(guestSnap.schoolReads, { b1_1: true, b1_2: false });
    // 계정 B 로그인: 게스트의 공개 상태(is_read=0 포함)를 넘겨받고, A의 LMS 읽음은 유출되지 않음
    const tB = target(db2, Promise.resolve(ACC2));
    const snapB = await loadUserState(tB, {
      legacy: { readNoticeIds: [], schoolReads: guestSnap.schoolReads, schoolReadFrom: guestSnap.schoolReadFrom ?? undefined, scheduleAlertOverrides: guestSnap.scheduleAlertOverrides },
      carry: { schoolReads: guestSnap.schoolReads, schoolReadFrom: guestSnap.schoolReadFrom ?? undefined, scheduleAlertOverrides: guestSnap.scheduleAlertOverrides },
    });
    assert.deepStrictEqual(snapB, {
      lmsReadIds: [],
      schoolReads: { b1_1: true, b1_2: false },
      schoolReadFrom: '20990301',
      scheduleAlertOverrides: { hp_schedule_2: true },
    });

    // 3) runSync / recordSyncFailure는 내부 # 레인 이름 거부
    assert.throws(() => runSync(db2, ACC2, '#user_state', () => undefined), /#/);
    assert.throws(() => recordSyncFailure(db2, ACC2, '#user_state', 'err', T0), /#/);
  });

  console.log(`  -> user state PASSED (${passed} tests)`);
} finally {
  for (const db of opened) {
    try {
      db.close();
    } catch {}
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
