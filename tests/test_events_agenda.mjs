// DB 재설계 4단계 테스트: 학교 일정 물질화(rc_event) + v_agenda.
//  - 물질화 패리티: rc_event 행에서 복원한 화면 결과(일정 목록·오늘 화면 학교 마감·다가오는 일정·알림 후보)가
//    지금 메모리 계산(buildScheduleItems·buildScheduleAlertReminders·upcomingForHome·scheduleAlertCandidateIds)과 같음
//  - v_agenda: rc_todo + rc_event + us_alert_override + us_item_flag(hidden·done) 조인, 카테고리 변경 뒤 alert_on 재계산,
//    CacheTx의 us_* 거부, 쓸어내기, 같은 결과 다시 쓰지 않기, 로그아웃 삭제 세대·게스트 DB
// Node 내장 node:sqlite(nodeDriver)로 임시 폴더에서 돌리고 끝나면 지운다. 네트워크 접속 없음.
// 실행: npx tsx tests/test_events_agenda.mjs
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createNodeLocalDb } from '../src/db/nodeDriver.ts';
import { accountFileName, accountScopeFor, GUEST_SCOPE } from '../src/db/types.ts';
import { CacheTx, runSync } from '../src/db/cacheTx.ts';
import * as ev from '../src/db/repos/events.ts';
import * as us from '../src/db/repos/userState.ts';
import * as ak from '../src/utils/alertKey.ts';
import { resetEventShadowMemo, shadowUpdateEventAlerts, shadowWriteEvents } from '../src/sync/eventShadow.ts';
import { shadowDeleteAccountOnLogout } from '../src/sync/lmsShadow.ts';
import {
  buildScheduleAlertReminders,
  buildScheduleItems,
  categorizeSchedule,
  isScheduleAlertOn,
  scheduleAlertCandidateIds,
  SCHEDULE_CATEGORIES,
  upcomingForHome,
} from '../src/utils/schedule.ts';
import { periodDeadlineMs } from '../src/utils/applicationPeriods.ts';
import { myOpenPrograms, programTimeMs } from '../src/utils/nonsubject.ts';
import { scheduleDeadlineMs } from '../src/services/homepageScraper.ts';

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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-events-'));
let dirCount = 0;
const opened = [];
const freshDb = () => {
  const dir = path.join(tmpRoot, `d${++dirCount}`);
  const db = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
  db.dir = dir;
  opened.push(db);
  return db;
};

const USER = 'tester01';
const NOW = new Date(2026, 11, 18, 12, 0).getTime(); // 2026-12-18 12:00 현지
const DAY = 24 * 60 * 60 * 1000;

// ---- 입력: 학사일정·신청 기간·비교과 (실제 모양을 본뜬 합성 데이터) ----
const ev_ = (id, title, startDate, endDate, rawDate = `${startDate.slice(5)} ~ ${endDate.slice(5)}`) => ({ id, title, startDate, endDate, rawDate });
const homepage = {
  schedules: {
    2026: [
      ev_('e1', '휴학 신청', '2026-12-15', '2026-12-22'),
      ev_('e2', '기말고사', '2026-12-16', '2026-12-22'),
      ev_('e3', '수강신청 정정', '2026-12-28', '2026-12-30'),
      ev_('e4', '동계방학', '2026-12-23', '2027-02-28'),
      ev_('e5', '등록금 납부', '2026-11-01', '2026-11-05'),
      ev_('e6', '날짜 없는 일정', '', ''),
      ev_('e7', '성적조회·이의신청 및 정정기간', '2026-12-24', '2026-12-26'),
      ev_('e8', '종강', '2026-12-19', '2026-12-19'),
    ],
    // 해가 걸친 일정은 두 해 목록에 같은 내용으로 다시 나온다 (같은 id·다른 내용은 실제 응답에 없음, docs 7절 참고)
    2027: [ev_('e1', '휴학 신청', '2026-12-15', '2026-12-22'), ev_('e9', '생활관비 납부', '2027-01-20', '2027-01-22')],
  },
  notices: {},
  lastSeenArtclNo: {},
};
const period = (id, name, startDate, endDate, extra = {}) => ({
  id, code: id, name, group: '학부생서비스', target: 'IS', year: '2026', semester: '2', startDate, endDate, menuCd: '', always: false, endDateFixed: false, ...extra,
});
const periods = [
  period('p1', '성적이의신청(학부)', '2026-12-24', '2026-12-26'), // e7과 겹침 → 목록에서 빠짐
  period('p2', '복수전공 신청', '2026-12-20', '2026-12-29'),
  period('p3', '생활관 입사 신청', '2027-01-05', '2027-01-10'),
  period('p4', '수강신청 결과조회', '2026-12-01', '2027-02-28'), // 60일 넘음 → long
  period('p5', '대학원 장학 신청', '2026-12-10', '2026-12-31', { target: 'IG' }), // 학부생 아님: 목록엔 보이지만 알림 후보 아님
  period('p6', '자퇴 신청', '2026-03-01', '2202-12-31', { always: true }),
  period('p2', '복수전공 신청(같은 id)', '2026-12-20', '2026-12-29'),
  period('p8', '복수전공 신청', '2026-12-21', '2026-12-29'), // 같은 이름·종료일: 목록엔 있고 알림 후보는 p2만
  period('p9', '날짜 이상', '2026-1-1', '2026-12-31'),
  period('p10', '장학금 신청', '2026-12-17', '2026-12-18'), // 오늘 18:00 마감
];
const program = (id, title, applyStart, applyEnd, target = '한신대학교') => ({
  id, title, org: '교수학습센터', kinds: [], applyStart, applyEnd, eduStart: '', eduEnd: '', target, mileage: null, applicants: null, capacity: null,
});
const programs = [
  program('pr1', '글쓰기 특강', '2026-12-10 09:00', '2026-12-21 00:00'),
  program('pr2', '철학 세미나', '2026-12-10 09:00', '2026-12-24 18:00', '철학 철학과'),
  program('pr3', '지난 비교과', '2026-11-01 09:00', '2026-12-01 00:00', '학부'),
  program('pr4', '시각 없는 비교과', '2026-12-10', '2026-12-30'),
  program('pr5', '컴퓨터공학과 캠프', '2026-12-18 09:00', '2027-01-03 17:00', '컴퓨터공학 컴퓨터공학과'),
];
const myNames = ['컴퓨터공학과', undefined, '컴퓨터공학과'];
const ALL = SCHEDULE_CATEGORIES.map(c => c.id);

/** 지금 App이 메모리로 계산하던 값 (4단계 전 구현 그대로) */
function memoryScreen(prefs, nowMs, pushOn = true) {
  const myPrograms = myOpenPrograms(programs, myNames, nowMs);
  const scheduleItems = buildScheduleItems(homepage, periods, myPrograms);
  let schoolDeadlines = [];
  if (pushOn) {
    const on = new Set(buildScheduleAlertReminders(homepage, periods, prefs, nowMs, myPrograms).map(r => r.id));
    schoolDeadlines = scheduleItems.filter(i => on.has(i.id));
  }
  const mixed = new Set(schoolDeadlines.map(i => i.id));
  const upcomingSchedule = upcomingForHome(scheduleItems.filter(i => !mixed.has(i.id)), nowMs);
  return { scheduleItems, schoolDeadlines, upcomingSchedule, candidates: scheduleAlertCandidateIds(homepage, periods, nowMs, myPrograms) };
}

/** DB에서 읽어 같은 값을 만든다 (App의 DB 경로와 같은 함수) */
async function dbScreen(db, acc, nowMs, pushOn = true) {
  const rows = await db.query(acc, ev.SCHEDULE_EVENTS_SQL);
  const agenda = await db.query(acc, ev.AGENDA_EVENTS_SQL);
  const scheduleItems = ev.scheduleItemsFromEventRows(rows, nowMs);
  const lists = ev.todaySchoolLists(scheduleItems, pushOn ? ev.alertOnScheduleIds(agenda, nowMs) : null, nowMs);
  // 알림 후보(일정 상세 토글): 마감 알림 후보이고 마감 전 + 열림 알림 후보
  const all = await db.query(acc, 'SELECT src_kind, src_id, due_at, meta_json FROM rc_event');
  const candidates = new Set();
  for (const r of all) {
    const m = ev.parseEventMeta(r.meta_json);
    if ((m?.candidate && Number(r.due_at) > nowMs) || m?.openCandidate) candidates.add(ak.scheduleIdFromAlertKey(r.src_kind, r.src_id));
  }
  return { scheduleItems, ...lists, candidates };
}

const input = cats => ({ homepage, periods, programs, myNames, scheduleAlertCategories: cats, nowMs: NOW });
const byKey = rows => Object.fromEntries(rows.map(r => [`${r.src_kind}:${r.src_id}`, r]));

try {
  await test('키 함수: utils/alertKey와 userState 재내보내기가 같고 rc_event 키는 scheduleAlertKey(ScheduleItem.id)', async () => {
    assert.strictEqual(us.scheduleAlertKey, ak.scheduleAlertKey);
    assert.strictEqual(us.scheduleIdFromAlertKey, ak.scheduleIdFromAlertKey);
    const rows = ev.materializeEvents(input([]));
    const items = buildScheduleItems(homepage, periods, myOpenPrograms(programs, myNames, -Infinity));
    const k = byKey(rows);
    for (const i of items) {
      const key = ak.scheduleAlertKey(i.id);
      assert.ok(k[`${key.srcKind}:${key.srcId}`], `행 있음 ${i.id}`);
      assert.strictEqual(ak.scheduleIdFromAlertKey(key.srcKind, key.srcId), i.id);
    }
    assert.ok(k['hp_schedule:e1'] && k['hs_period:p2'] && k['eroom:pr1']);
    assert.strictEqual(new Set(rows.map(r => `${r.src_kind}:${r.src_id}`)).size, rows.length, '기본키 중복 없음');
  });

  await test('물질화 열: category·starts_at·due_at·eligible·dedup_key·alert_on이 기존 함수와 같음', async () => {
    const rows = ev.materializeEvents(input(['record', 'major', 'nonsubject']));
    const k = byKey(rows);
    const evs = Object.values(homepage.schedules).flat();
    // 홈페이지 학사일정
    for (const e of evs.filter(e => e.id !== 'e6')) {
      const r = k[`hp_schedule:${e.id}`];
      assert.strictEqual(r.category, categorizeSchedule(e.title), e.id);
      assert.strictEqual(r.due_at, scheduleDeadlineMs(e), `${e.id} due_at = 종료일 18:00`);
      assert.strictEqual(r.starts_at, new Date(...e.startDate.split('-').map((v, i) => (i === 1 ? +v - 1 : +v))).getTime());
      assert.strictEqual(r.eligible, 1);
      assert.strictEqual(r.dedup_key, `hp_schedule_${e.id}`);
    }
    assert.deepStrictEqual([k['hp_schedule:e6'].eligible, k['hp_schedule:e6'].due_at, k['hp_schedule:e6'].starts_at], [0, null, null], '날짜 없는 일정');
    // 신청 기간
    for (const p of periods.filter(p => !['p1', 'p9'].includes(p.id) && p.name !== '복수전공 신청(같은 id)')) {
      const r = k[`hs_period:${p.id}`];
      assert.strictEqual(r.due_at, periodDeadlineMs(p), p.id);
      assert.strictEqual(r.category, categorizeSchedule(p.name));
      assert.strictEqual(r.eligible, 1, p.id);
    }
    assert.deepStrictEqual([k['hs_period:p1'].eligible, k['hs_period:p1'].dedup_key], [0, 'hp_schedule_e7'], '홈페이지 일정과 겹친 신청 기간');
    assert.strictEqual(ev.parseEventMeta(k['hs_period:p1'].meta_json).reason, 'dup_homepage');
    assert.strictEqual(k['hs_period:p9'].eligible, 0, '날짜 형식 이상');
    assert.strictEqual(k['hs_period:p2'].title, '복수전공 신청', '같은 id는 처음 것');
    // 비교과
    assert.strictEqual(k['eroom:pr1'].due_at, programTimeMs('2026-12-21 00:00'));
    assert.strictEqual(k['eroom:pr1'].starts_at, programTimeMs('2026-12-10 09:00'));
    assert.strictEqual(k['eroom:pr1'].category, 'nonsubject');
    assert.deepStrictEqual([k['eroom:pr2'].eligible, ev.parseEventMeta(k['eroom:pr2'].meta_json).reason], [0, 'not_for_me']);
    assert.deepStrictEqual([k['eroom:pr4'].eligible, k['eroom:pr4'].due_at], [0, null], '마감 시각을 못 읽는 비교과');
    assert.strictEqual(k['eroom:pr3'].eligible, 1, '마감 지난 비교과도 대표 행 (읽을 때 due_at으로 거름)');
    // alert_on = 마감 알림 후보 && 켠 카테고리 (isScheduleAlertOn과 같음)
    const candidates = new Set(buildScheduleAlertReminders(homepage, periods, { scheduleAlertCategories: ALL }, -Infinity, myOpenPrograms(programs, myNames, -Infinity)).map(r => r.id));
    for (const r of rows.filter(r => r.eligible)) {
      const id = ak.scheduleIdFromAlertKey(r.src_kind, r.src_id);
      const want = isScheduleAlertOn({ id, title: r.title, category: r.category }, { scheduleAlertCategories: ['record', 'major', 'nonsubject'] }, candidates.has(id));
      assert.strictEqual(r.alert_on, want ? 1 : 0, id);
    }
    assert.strictEqual(k['hs_period:p2'].alert_on, 1);
    assert.strictEqual(k['hs_period:p8'].alert_on, 0, '같은 이름·종료일 두 번째는 알림 후보 아님');
    assert.strictEqual(k['hp_schedule:e2'].alert_on, 0, '시험은 후보 아님');
    assert.deepStrictEqual(ev.materializeEvents(input(['record', 'major', 'nonsubject'])), rows, '결정적');
  });

  await test('화면 패리티: 일정 목록·학교 마감·다가오는 일정·알림 후보가 메모리 계산과 같음 (카테고리·개별 설정·시각 조합)', async () => {
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    const catSets = [[], ['record'], ['class', 'major', 'dorm'], ['nonsubject', 'tuition'], ['scholarship'], ALL];
    const overrideSets = [{}, { hp_schedule_e2: true }, { hp_schedule_e1: false }, { hs_period_p2: false, er_pr1: true, hs_period_p4: true }, { hp_schedule_e5: true, hp_schedule_gone: true }];
    const times = [NOW, NOW - 3 * DAY, NOW + 4 * DAY, new Date(2026, 11, 18, 18, 0).getTime(), new Date(2026, 11, 22, 18, 0).getTime() + 1, NOW + 40 * DAY];
    await shadowWriteEvents(USER, input([]), { db });
    let n = 0;
    for (const cats of catSets) {
      await shadowUpdateEventAlerts(USER, cats, { db });
      for (const overrides of overrideSets) {
        await db.batch(acc, [{ sql: 'DELETE FROM us_alert_override' }]);
        for (const [id, on] of Object.entries(overrides)) await us.setScheduleAlertOverride(db, acc, id, on, NOW);
        for (const t of times) {
          for (const pushOn of [true, false]) {
            const mem = memoryScreen({ scheduleAlertCategories: cats, scheduleAlertOverrides: overrides }, t, pushOn);
            const got = await dbScreen(db, acc, t, pushOn);
            const label = JSON.stringify({ cats, overrides, t: new Date(t).toISOString(), pushOn });
            assert.deepStrictEqual(got.scheduleItems, mem.scheduleItems, `일정 목록 ${label}`);
            assert.deepStrictEqual(got.schoolDeadlines, mem.schoolDeadlines, `학교 마감 ${label}`);
            assert.deepStrictEqual(got.upcomingSchedule, mem.upcomingSchedule, `다가오는 일정 ${label}`);
            assert.deepStrictEqual([...got.candidates].sort(), [...mem.candidates].sort(), `알림 후보 ${label}`);
            n++;
          }
        }
      }
    }
    assert.ok(n >= 300);
    // 의미 있는 경우가 실제로 섞였는지 (빈 목록끼리 비교만 한 것이 아님)
    const sample = memoryScreen({ scheduleAlertCategories: ALL }, NOW);
    assert.ok(sample.schoolDeadlines.length >= 4 && sample.upcomingSchedule.length >= 1 && sample.scheduleItems.length >= 15);
  });

  await test('카테고리 변경: rc_event.alert_on만 재계산, 변화 없으면 쓰지 않음', async () => {
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    await shadowWriteEvents(USER, input([]), { db });
    const before = await db.query(acc, 'SELECT src_kind, src_id, title, category, dedup_key, starts_at, due_at, eligible, meta_json, sync_gen FROM rc_event ORDER BY src_kind, src_id');
    assert.ok((await db.query(acc, 'SELECT 1 FROM rc_event WHERE alert_on = 1')).length === 0);
    const r1 = await shadowUpdateEventAlerts(USER, ['record', 'dorm'], { db });
    assert.ok(r1.written && r1.rows > 0);
    const on = (await db.query(acc, 'SELECT src_kind, src_id FROM rc_event WHERE alert_on = 1 ORDER BY src_kind, src_id')).map(r => `${r.src_kind}:${r.src_id}`);
    const expected = ev.materializeEvents(input(['record', 'dorm'])).filter(r => r.alert_on).map(r => `${r.src_kind}:${r.src_id}`).sort();
    assert.deepStrictEqual(on, expected);
    assert.ok(on.includes('hp_schedule:e1') && on.includes('hs_period:p3'));
    const after = await db.query(acc, 'SELECT src_kind, src_id, title, category, dedup_key, starts_at, due_at, eligible, meta_json, sync_gen FROM rc_event ORDER BY src_kind, src_id');
    assert.deepStrictEqual(after, before, 'alert_on 밖의 열은 그대로');
    const r2 = await shadowUpdateEventAlerts(USER, ['dorm', 'record'], { db });
    assert.deepStrictEqual(r2, { written: false, skipped: 'unchanged', rows: 0 });
    // 같은 결과를 물질화로 다시 쓰면 rc_event가 그대로 (카테고리 갱신 뒤에는 gen이 달라 한 번 다시 씀)
    const w1 = await shadowWriteEvents(USER, input(['record', 'dorm']), { db });
    assert.strictEqual(w1.written, true);
    const w2 = await shadowWriteEvents(USER, input(['record', 'dorm']), { db });
    assert.deepStrictEqual(w2, { written: false, skipped: 'unchanged' });
    // batch 실패 시 직전 성공 메모를 오염시키지 않음 → 같은 새 입력으로 재시도 시 정상 기록
    let failOnce = true;
    const flakyDb = {
      ...db,
      query: db.query.bind(db),
      batch: (a, st) => (failOnce ? ((failOnce = false), Promise.reject(new Error('disk full'))) : db.batch(a, st)),
    };
    await assert.rejects(shadowWriteEvents(USER, input(['class']), { db: flakyDb }), /disk full/);
    const w3 = await shadowWriteEvents(USER, input(['class']), { db: flakyDb });
    assert.strictEqual(w3.written, true, '직전 batch 실패로 메모되지 않아 재시도 시 정상 기록');
  });

  await test('v_agenda: rc_todo + rc_event + us_alert_override + us_item_flag(hidden·done) 조인', async () => {
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    await shadowWriteEvents(USER, input(['record']), { db });
    await runSync(db, acc, 'lms_todo', tx => {
      tx.upsert('rc_todo', ['item_id'], { item_id: 'T1', course_id: 'C1', course_name: '과목1', kind: 'assignment', title: '과제1', due_at: NOW + DAY, submitted: 0, scope: 'lms_todo', sync_gen: tx.gen, fetched_at: NOW });
      tx.upsert('rc_todo', ['item_id'], { item_id: 'T2', course_id: 'C1', course_name: '과목1', kind: 'lecture', title: '강의1', due_at: NOW + 2 * DAY, submitted: 0, scope: 'lms_todo', sync_gen: tx.gen, fetched_at: NOW });
      tx.upsert('rc_todo', ['item_id'], { item_id: 'T3', course_id: 'C1', course_name: '과목1', kind: 'quiz', title: '제출함', due_at: NOW + DAY, submitted: 1, scope: 'lms_todo', sync_gen: tx.gen, fetched_at: NOW });
    });
    // 사용자 상태는 CacheTx가 아니라 사용자 상태 경로(db.batch)로만 쓴다
    await db.batch(acc, [
      { sql: 'INSERT INTO us_item_flag (kind, item_key, flag, set_at) VALUES (?, ?, ?, ?)', params: ['hp_schedule', 'e3', 'hidden', NOW] },
      { sql: 'INSERT INTO us_item_flag (kind, item_key, flag, set_at) VALUES (?, ?, ?, ?)', params: ['hs_period', 'p2', 'done', NOW] },
      { sql: 'INSERT INTO us_item_flag (kind, item_key, flag, set_at) VALUES (?, ?, ?, ?)', params: ['todo', 'T2', 'done', NOW] },
    ]);
    await us.setScheduleAlertOverride(db, acc, 'hp_schedule_e1', false, NOW);
    await us.setScheduleAlertOverride(db, acc, 'hs_period_p2', true, NOW);
    await us.setAlertOverride(db, acc, { srcKind: 'todo', srcId: 'T1' }, false, NOW);

    const rows = await ev.readAgendaRows(db, acc);
    const k = Object.fromEntries(rows.map(r => [`${r.src_kind}:${r.src_id}`, r]));
    assert.ok(!k['hp_schedule:e3'], 'hidden은 빠짐');
    assert.ok(!k['todo:T3'], '제출한 할 일은 빠짐');
    assert.ok(!k['hs_period:p1'] && !k['eroom:pr2'] && !k['hp_schedule:e6'], 'eligible 0·마감 없는 행은 빠짐');
    assert.strictEqual(k['hs_period:p2'].user_done, 1);
    assert.strictEqual(k['todo:T2'].user_done, 1);
    assert.strictEqual(k['hp_schedule:e2'].user_done, 0);
    assert.strictEqual(k['hp_schedule:e1'].alert_on, 0, '개별로 끈 값이 카테고리보다 우선');
    assert.strictEqual(k['hs_period:p2'].alert_on, 1, '개별로 켠 값');
    assert.strictEqual(k['hp_schedule:e5'].alert_on, 0, '카테고리 기본값(후보지만 record 아님)');
    assert.strictEqual(k['todo:T1'].alert_on, 0);
    assert.strictEqual(k['todo:T2'].alert_on, 1, '할 일 기본값 1');
    assert.strictEqual(k['todo:T1'].entry_kind, 'todo');
    assert.strictEqual(k['eroom:pr1'].category, 'nonsubject');
    const dues = rows.map(r => r.due_at);
    assert.deepStrictEqual(dues, [...dues].sort((a, b) => a - b), '마감 순');
    // 기간 조건
    const week = await ev.readAgendaRows(db, acc, { from: NOW, to: NOW + 7 * DAY });
    assert.ok(week.every(r => r.due_at >= NOW && r.due_at <= NOW + 7 * DAY) && week.length > 0);
    // alertOnScheduleIds는 할 일 행을 섞지 않음
    const ids = ev.alertOnScheduleIds(rows, NOW);
    assert.ok(ids.has('hs_period_p2') && !ids.has('hp_schedule_e1') && ![...ids].some(i => i.startsWith('T')));
  });

  await test('CacheTx·runSync는 us_* 쓰기를 거부하고 물질화는 us_*를 건드리지 않음', async () => {
    const tx = new CacheTx('school_events', 1, NOW);
    assert.throws(() => tx.exec('UPDATE us_alert_override SET alert_on = 1'), /rc_·lg_·sync_/);
    assert.throws(() => tx.exec("INSERT OR IGNORE INTO us_item_flag (kind, item_key, flag) VALUES ('hp_schedule', 'e1', 'hidden')"), /rc_·lg_·sync_/);
    assert.throws(() => tx.upsert('us_alert_override', ['src_kind', 'src_id'], { src_kind: 'hp_schedule', src_id: 'e1', alert_on: 1 }), /rc_·lg_·sync_/);
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    await us.setScheduleAlertOverride(db, acc, 'hp_schedule_e1', true, NOW);
    await assert.rejects(runSync(db, acc, ev.EVENT_SOURCE, t => t.exec('DELETE FROM us_alert_override')), /rc_·lg_·sync_/);
    await shadowWriteEvents(USER, input(ALL), { db });
    await shadowWriteEvents(USER, { ...input(ALL), homepage: undefined, periods: [], programs: [] }, { db });
    await shadowUpdateEventAlerts(USER, [], { db });
    assert.deepStrictEqual(await db.query(acc, 'SELECT src_kind, src_id, alert_on FROM us_alert_override'), [{ src_kind: 'hp_schedule', src_id: 'e1', alert_on: 1 }]);
  });

  await test('쓸어내기: 입력에서 사라진 일정 행은 지움, sync_state 기록', async () => {
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    await shadowWriteEvents(USER, input([]), { db, now: () => NOW });
    const n1 = (await db.query(acc, 'SELECT COUNT(*) AS n FROM rc_event'))[0].n;
    assert.ok(n1 > 15);
    const small = { schedules: { 2026: [homepage.schedules[2026][0]] }, notices: {}, lastSeenArtclNo: {} };
    await shadowWriteEvents(USER, { ...input([]), homepage: small, periods: [], programs: [] }, { db, now: () => NOW + 1 });
    const left = await db.query(acc, 'SELECT src_kind, src_id, scope, fetched_at FROM rc_event');
    assert.deepStrictEqual(left, [{ src_kind: 'hp_schedule', src_id: 'e1', scope: ev.EVENT_SCOPE, fetched_at: NOW + 1 }], 'fetched_at은 쓴 시각(runSync 시계)');
    const st = await db.query(acc, 'SELECT source, sync_gen, error_code FROM sync_state WHERE source = ?', [ev.EVENT_SOURCE]);
    assert.deepStrictEqual(st, [{ source: ev.EVENT_SOURCE, sync_gen: 2, error_code: null }]);
  });

  await test('게스트·계정 대상, 세대 가드, 로그아웃 삭제 뒤 파일을 다시 만들지 않음, 삭제 뒤 다시 씀', async () => {
    resetEventShadowMemo();
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    // 게스트 (로그아웃·로그인 전)
    const g = await shadowWriteEvents(null, { homepage, nowMs: NOW }, { db });
    assert.strictEqual(g.written, true);
    assert.ok((await db.query(GUEST_SCOPE, 'SELECT COUNT(*) AS n FROM rc_event'))[0].n > 0);
    // isCurrent false면 쓰지 않음 (파일도 만들지 않음)
    const nc = await shadowWriteEvents(USER, input([]), { db, isCurrent: () => false });
    assert.deepStrictEqual(nc, { written: false, skipped: 'not_current' });
    assert.ok(!fs.existsSync(path.join(db.dir, accountFileName(acc))), '계정 파일 없음');
    // 계정에 쓰고, 로그아웃 삭제가 시작된 뒤 도착한 쓰기는 버려짐
    await shadowWriteEvents(USER, input([]), { db });
    assert.ok(fs.existsSync(path.join(db.dir, accountFileName(acc))));
    const late = shadowWriteEvents(USER, input(ALL), { db }); // 삭제 세대를 먼저 잡음
    const lateAlerts = shadowUpdateEventAlerts(USER, ALL, { db });
    const del = shadowDeleteAccountOnLogout(USER, { db });
    const [lr, la, deleted] = await Promise.all([late, lateAlerts, del]);
    assert.strictEqual(deleted, true);
    assert.strictEqual(lr.written, false);
    assert.strictEqual(la.written, false);
    assert.ok(!fs.existsSync(path.join(db.dir, accountFileName(acc))), '지운 계정 파일이 다시 생기지 않음');
    // 다시 로그인: 같은 입력이어도 기억해 둔 결과(memo)에 속지 않고 다시 씀
    const again = await shadowWriteEvents(USER, input([]), { db });
    assert.strictEqual(again.written, true);
    assert.ok((await db.query(acc, 'SELECT COUNT(*) AS n FROM rc_event'))[0].n > 15);
    // 게스트 DB는 그대로
    assert.ok((await db.query(GUEST_SCOPE, 'SELECT COUNT(*) AS n FROM rc_event'))[0].n > 0);
  });

  await test('DB를 쓸 수 없는 환경: 실패를 호출하는 쪽에 알림(앱은 메모리 계산으로 fallback)', async () => {
    const broken = {
      query: () => Promise.reject(new Error('이 환경에는 LocalDb가 없습니다')),
      batch: () => Promise.reject(new Error('이 환경에는 LocalDb가 없습니다')),
      changes: () => Promise.reject(new Error('x')),
      deleteAccount: () => Promise.reject(new Error('x')),
      onChange: () => () => undefined,
    };
    await assert.rejects(shadowWriteEvents('nodb-user', input([]), { db: broken }));
    // 복원 함수는 빈 입력에 빈 결과
    assert.deepStrictEqual(ev.scheduleItemsFromEventRows(undefined, NOW), []);
    assert.deepStrictEqual(ev.todaySchoolLists([], null, NOW), { schoolDeadlines: [], upcomingSchedule: [] });
  });

  console.log(`  -> events/agenda PASSED (${passed} tests)`);
} finally {
  for (const db of opened) {
    try {
      db.close();
    } catch {}
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
