// DB 재설계 8단계 테스트: v1.x 화면 상태(hs_lms_state) → 계정별 SQLite 1회 이관, 앱을 켤 때 DB에서 화면 상태 복원.
// - 무손실·멱등·실패 시 옛 상태 보존·게스트/개인 데이터 경계
// - 워커(WorkerTodoSql.java)가 고친 rc_todo 행을 정규 열 기준으로 복원 (SQL은 Java 소스의 상수를 그대로 꺼냄)
// - 이관 뒤 이미 본 항목이 다시 알려지지 않음
// - 시작할 때 읽는 시간과 DB 파일 크기 실측
// 네트워크 접속 없음. 모든 값은 합성 데이터. 실행: npx tsx tests/test_state_migration.mjs
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';
import { fileURLToPath } from 'url';
import { createNodeLocalDb } from '../src/db/nodeDriver.ts';
import { accountScopeFor, GUEST_SCOPE } from '../src/db/types.ts';
import * as L from '../src/db/repos/ledger.ts';
import { HOMEPAGE_SCHEDULE_SOURCE, readHomepageSchedules } from '../src/db/repos/events.ts';
import { readLmsSnapshot } from '../src/db/repos/remoteCache.ts';
import { hasPrivateState, loadAppStateFromDb, mergeHomepage, migrateLegacyStateIfNeeded } from '../src/services/appStateDb.ts';
import { claimNewItems, loadSeen } from '../src/services/ledgerStore.ts';
import { shadowWriteLmsSync } from '../src/sync/lmsShadow.ts';
import { shadowWriteEvents } from '../src/sync/eventShadow.ts';
import { shadowWriteSchoolNotices } from '../src/sync/schoolShadow.ts';
import { findNewNotices } from '../src/services/homepageScraper.ts';
import { findNewlyOpenedPeriods } from '../src/utils/applicationPeriods.ts';
import { sortAssignments, sortLectures, sortNotices } from '../src/utils/lmsSort.ts';
import { deadlineStatus } from '../src/utils/date.ts';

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

/** Java 소스의 `static final String NAME = "…" + "…";` 상수들 (test_ledger.mjs와 같음) */
function javaConstants(file) {
  const src = fs.readFileSync(path.join(JAVA_DIR, file), 'utf8');
  const out = {};
  for (const m of src.matchAll(/static final String (\w+)\s*=\s*((?:"(?:[^"\\]|\\.)*"\s*\+?\s*)+);/g)) {
    out[m[1]] = [...m[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(x => JSON.parse(`"${x[1]}"`)).join('');
  }
  return out;
}
const W = javaConstants('WorkerTodoSql.java');
const J = javaConstants('LedgerDb.java');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-state-'));
let dirCount = 0;
const opened = [];
const openDb = dir => {
  const db = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
  db.dir = dir;
  opened.push(db);
  return db;
};
const freshDb = () => openDb(path.join(tmpRoot, `d${++dirCount}`));
const dbFiles = db => (fs.existsSync(db.dir) ? fs.readdirSync(db.dir).filter(f => f.endsWith('.db')) : []);

// ---------- 합성 v1.x 상태 ----------

const USER = 'tester08';
const NOW = new Date(2026, 11, 18, 12, 0).getTime(); // 2026-12-18 12:00 현지
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const p2 = n => String(n).padStart(2, '0');
const stamp = ms => {
  const d = new Date(ms);
  return `${d.getFullYear()}.${p2(d.getMonth() + 1)}.${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
};
const ymd = ms => stamp(ms).slice(0, 10).replace(/\./g, '-');
const range = n => Array.from({ length: n }, (_, i) => i);

const COURSES = range(7).map(i => ({ course_id: `202620HS00AS01${i}A`, class_no: `0${(i % 3) + 1}`, course_nm: `합성 과목 ${i + 1}`, prof_nm: `교수${i + 1}`, alarm_count: i }));

function assignment(i, over = {}) {
  const c = COURSES[i % 7];
  const due = NOW + (i - 4) * 9 * HOUR;
  const isQuiz = i % 5 === 4;
  const isSubmitted = i % 4 === 1;
  const s = deadlineStatus(due, isSubmitted, new Date(NOW));
  const statusInfo = isSubmitted ? '제출완료' : isQuiz ? (s.badgeText === '마감 지남' ? '마감됨' : '미응시') : '미제출';
  return {
    id: `${c.course_id}_${isQuiz ? 'quiz' : 'assignment'}_${1000 + i}`,
    courseId: c.course_id,
    courseNm: c.course_nm,
    title: `${isQuiz ? '[퀴즈] ' : ''}합성 할 일 ${i + 1}`,
    deadlineStr: stamp(due),
    deadlineDate: new Date(due).toISOString(),
    statusInfo,
    isSubmitted,
    ddayBadgeText: s.badgeText,
    badgeType: s.badgeType,
    timeLeftText: s.timeLeftText,
    scoreText: '배점 미공개',
    description: isQuiz ? `종료 시한: ${stamp(due)}\n유형: 퀴즈` : `마감 기한: ${stamp(due)}\n제출 상태: ${statusInfo}`,
    ...over,
  };
}
const lecture = i => {
  const c = COURSES[i % 7];
  const progress = [0, 40, 100][i % 3];
  return {
    id: `${c.course_id}_lecture_${2000 + i}`,
    courseId: c.course_id,
    courseNm: c.course_nm,
    title: `${i + 1}주차 온라인 강의`,
    periodStr: `${stamp(NOW - 3 * DAY)} ~ ${stamp(NOW + (i + 1) * DAY)}`,
    statusInfo: progress === 100 ? '출석 완료' : progress ? `진행중 (${progress}%)` : '미수강',
    isAttended: progress === 100,
    timeStr: `${progress}%`,
    progressPercent: progress,
  };
};
const notice = i => {
  const c = COURSES[i % 7];
  const portal = i >= 30;
  return {
    id: portal ? `PORTAL_LMS_${i}` : `${c.course_id}_notice_${3000 + i}`,
    courseId: portal ? 'PORTAL_LMS' : c.course_id,
    courseNm: portal ? 'LMS 공지' : c.course_nm,
    boardNo: '7',
    boardItemNo: String(3000 + i),
    title: `합성 공지 ${i + 1}`,
    author: '교수',
    dateStr: stamp(NOW - i * 7 * HOUR).slice(0, 10),
    isUrgent: i % 9 === 0,
    summaryLines: [`요약 ${i + 1}-1`, `요약 ${i + 1}-2`],
    fullBody: `<p>공지 본문 ${i + 1}</p>${'<p>수업 자료와 다음 시간 준비물을 안내합니다. 꼭 확인해 주세요.</p>'.repeat(12)}`,
    attachments: i % 3 === 0 ? [`자료${i + 1}.pdf`] : [],
  };
};

const BOARDS = ['24', '25', '26', '27', '28', 'lib/notice'];
const boardNotice = (boardId, k, base = 5000) => ({
  boardId,
  artclNo: String(base - k),
  title: `[${boardId}] 학교 공지 ${k + 1}`,
  author: '교무팀',
  dateStr: stamp(NOW - k * DAY).slice(0, 10),
  pinned: k === 0,
  url: `https://www.hs.ac.kr/bbs/kor/${encodeURIComponent(boardId)}/${base - k}/artclView.do`,
  ...(k % 4 === 0 ? { seenDate: stamp(NOW - k * DAY).slice(0, 10) } : {}),
});
const SCHEDULE_NAMES = ['수강신청', '휴학 신청', '등록금 납부', '기말고사', '성적조회', '동계방학', '개교기념일', '종강'];
function schedules() {
  const one = (i, year) => {
    const s = new Date(year, i % 12, 1 + ((i * 5) % 24)).getTime();
    const e = s + (i % 5) * DAY;
    return { id: `ev${year}_${i}`, title: `${SCHEDULE_NAMES[i % 8]} ${i + 1}`, startDate: ymd(s), endDate: ymd(e), rawDate: `${ymd(s).slice(5)} ~ ${ymd(e).slice(5)}` };
  };
  // 해가 걸친 일정은 두 해 목록에 같은 내용으로 나온다
  const cross = { id: 'evX', title: '동계방학', startDate: '2026-12-23', endDate: '2027-02-28', rawDate: '12-23 (수) ~ 02-28 (일)' };
  const undated = { id: 'evU', title: '날짜 없는 일정', startDate: '', endDate: '', rawDate: '추후 공지' };
  return { 2026: [...range(30).map(i => one(i, 2026)), cross, undated], 2027: [cross, ...range(7).map(i => one(i, 2027))] };
}
const HOMEPAGE = () => ({
  schedules: schedules(),
  scheduleFetchedAt: NOW - 5 * HOUR,
  notices: Object.fromEntries(BOARDS.map(b => [b, range(10).map(k => boardNotice(b, k))])),
  noticesFetchedAt: NOW - 3 * HOUR,
  lastSeenArtclNo: Object.fromEntries(BOARDS.map(b => [b, 5000])),
  readBaseline: { 'lib/notice': 4995 },
});

const period = i => ({
  id: `per${i}`, code: `P${i}`, name: `신청 기간 ${i + 1}`, group: '학부생서비스', target: 'IS', year: '2026', semester: '2',
  startDate: ymd(NOW - 2 * DAY), endDate: ymd(NOW + (i + 1) * DAY), menuCd: '', always: false, endDateFixed: false,
});
const program = i => ({
  id: `enc-${i}`, title: `비교과 프로그램 ${i + 1}`, org: '교수학습센터', kinds: ['특강'], applyStart: `${ymd(NOW - DAY)} 09:00`, applyEnd: `${ymd(NOW + (i + 2) * DAY)} 18:00`,
  eduStart: '', eduEnd: '', target: '한신대학교', mileage: 10, applicants: 3, capacity: 30,
});
const ACADEMIC = () => ({
  lastUpdated: '2026-12-18 09:00',
  gradeSummary: {
    totalAppliedCredits: 95, totalAcquiredCredits: 92, totalGpa: 3.8, totalPercentile: 90,
    semesters: range(5).map(s => ({
      year: String(2024 + (s >> 1)), semester: `${2024 + (s >> 1)}-${(s % 2) + 1}학기`, semesterCode: String((s % 2) + 1), appliedCredits: 19, acquiredCredits: 18, semesterGpa: 3.7,
      subjects: range(8).map(k => ({ subjCode: `AS${s}${k}`, subjNm: `이수 과목 ${s}-${k}`, compDiv: '전공선택', credits: 3, grade: 'A0', gpaPoint: 4 })),
    })),
  },
  timetable: range(12).map(i => ({
    id: `t${i}`, dayOfWeek: (i % 5) + 1, dayName: '월화수목금'[i % 5], startTime: '11:00', endTime: '12:15', startMinutes: 660, endMinutes: 735, durationMinutes: 75,
    timeStr: '11:00 - 12:15', subjectNm: COURSES[i % 7].course_nm, profNm: '교수', classroom: `60${i}`, colorIndex: i % 9,
  })),
  graduation: {
    totalRequiredCredits: 130, totalAcquiredCredits: 92, majorRequiredCredits: 60, majorAcquiredCredits: 40, generalRequiredCredits: 30, generalAcquiredCredits: 30,
    otherAcquiredCredits: 22, status: 'in_progress', completionPercent: 71,
  },
  studentRecord: { status: '재학', statusCode: '10', grade: '3', completedSemesters: 5, dept: '컴퓨터공학과', major: '컴퓨터공학', admissionType: '신입', userType: '학부생' },
  scholarships: [], leaveRequests: [], recordChanges: [], majorRequests: [],
  applicationPeriods: range(12).map(period),
  classAttendance: {
    fetchedAt: NOW - HOUR,
    courses: range(7).map(i => ({
      lectureNo: `L${i}`, code: `AS01${i}`, section: 'A', name: COURSES[i].course_nm, year: 2026, term: 2, attend: 14, late: 1, early: 0, absent: 0,
      weeks: range(15).map(w => ({ week: w + 1, cls: 1, date: '20261201', start: '1100', end: '1215', room: '6101', status: 'attend' })),
    })),
  },
  nonsubject: { fetchedAt: NOW - HOUR, programs: range(15).map(program) },
});

/** 과목 7·할 일 30·공지 40·학교 공지 60·학사일정 40·학사 데이터까지 든 v1.x 상태 */
function legacyState() {
  const assignments = sortAssignments(range(20).map(i => assignment(i)), NOW);
  const lectures = sortLectures(range(10).map(lecture), NOW);
  const notices = sortNotices(range(40).map(notice));
  return {
    lastSyncTime: '11:30',
    lastSyncAt: NOW - 30 * MIN,
    courses: COURSES,
    assignments,
    lectures,
    notices,
    materials: range(8).map(i => ({ id: `${COURSES[i % 7].course_id}_material_${i}`, courseId: COURSES[i % 7].course_id, courseNm: COURSES[i % 7].course_nm, title: `자료 ${i + 1}`, dateStr: '(종료시한 : 2027.02.22 17:00:00)' })),
    seenItemKeys: [...assignments, ...lectures, ...notices].map(x => x.id).concat(['OLD_assignment_1']),
    sentReminders: { [assignments[0].id]: ['d1', 'h3'] },
    readNoticeIds: [notices[0].id, notices[5].id, notices[39].id],
    schoolReads: { '24_5000': true, 'lib/notice_4996': false },
    schoolReadFrom: '20261201',
    profile: { name: '홍길동', studentNo: '20260000', dept: '컴퓨터공학과', gradeYear: '3학년' },
    academicData: ACADEMIC(),
    homepage: HOMEPAGE(),
    notifiedPeriodIds: range(12).map(i => `per${i}`),
    seenProgramIds: range(15).map(i => `enc-${i}`),
  };
}
const CONFIG = { scheduleAlertOverrides: { hp_schedule_ev2026_1: true }, scheduleAlertCategories: ['register'], backgroundSyncEnabled: true, pushNotificationsEnabled: true };

/** Preferences의 hs_lms_state 한 칸 흉내 */
function legacyStore(state) {
  const box = { value: state === null ? null : JSON.stringify(state), removed: 0 };
  box.opts = {
    readLegacy: async () => (box.value === null ? null : JSON.parse(box.value)),
    removeLegacy: async () => {
      box.value = null;
      box.removed++;
    },
  };
  return box;
}
const migrate = (db, box, over = {}) => migrateLegacyStateIfNeeded({ userId: USER, loggedIn: true, config: CONFIG, db, now: () => NOW, ...box.opts, ...over });

const sortObj = o => Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => (a < b ? -1 : 1)));
const json = x => JSON.parse(JSON.stringify(x)); // undefined 칸은 저장되지 않으므로 같게

/** 되살린 상태가 옛 상태와 같은지 (seenItemKeys·sentReminders는 장부로 옮겨 화면 상태에는 없음) */
function assertSameState(got, want) {
  for (const k of ['courses', 'assignments', 'lectures', 'notices', 'materials', 'profile', 'academicData', 'lastSyncAt', 'lastSyncTime', 'schoolReadFrom']) {
    assert.deepStrictEqual(json(got[k] ?? null), json(want[k] ?? null), k);
  }
  assert.deepStrictEqual([...got.readNoticeIds].sort(), [...want.readNoticeIds].sort());
  assert.deepStrictEqual(sortObj(got.schoolReads), sortObj(want.schoolReads));
  assert.deepStrictEqual([...(got.seenProgramIds || [])].sort(), [...want.seenProgramIds].sort());
  assert.deepStrictEqual([...(got.notifiedPeriodIds || [])].sort(), [...want.notifiedPeriodIds].sort());
  assert.deepStrictEqual(json(got.homepage), json(want.homepage), 'homepage');
}

const TABLES = ['meta', 'sync_state', 'rc_course', 'rc_todo', 'rc_course_notice', 'rc_course_notice_body', 'rc_material', 'rc_school_notice', 'rc_event', 'rc_academic', 'rc_profile',
  'us_read', 'us_read_from', 'us_alert_override', 'lg_seen', 'lg_sent_reminder', 'lg_school_baseline', 'lg_notification_log'];
const dump = async (db, acc) => {
  const out = {};
  for (const t of TABLES) out[t] = (await db.query(acc, `SELECT * FROM ${t}`)).map(r => JSON.stringify(r)).sort();
  return out;
};
const killed = { removeLegacy: () => Promise.reject(new Error('killed')) };

try {
  console.log('hs_lms_state 이관·복원(8단계) 테스트');
  const ACC = await accountScopeFor(USER);
  const load = (db, scope = ACC, over = {}) => loadAppStateFromDb(scope, { db, now: () => NOW, followedIds: BOARDS, ...over });
  const count = async (db, acc, table) => Number((await db.query(acc, `SELECT COUNT(*) AS n FROM ${table}`))[0].n);

  // ---- 1. 이관 ----
  await test('v1.x 전체 상태를 한 번에 옮기고 옛 상태를 지움, 다시 읽으면 무손실', async () => {
    const db = freshDb();
    const want = legacyState();
    const box = legacyStore(want);
    assert.deepStrictEqual(await migrate(db, box), { migrated: true, removed: true });
    assert.strictEqual(box.value, null);
    assertSameState(await load(db), want);
    assert.strictEqual(await count(db, ACC, 'us_alert_override'), 1, '설정에 있던 일정별 알림도 옮김');
    const agendaEv = await db.query(ACC, "SELECT alert_on FROM v_agenda WHERE src_kind = 'hp_schedule' AND src_id = 'ev2026_1'");
    assert.strictEqual(agendaEv.length, 1, 'hp_schedule_ev2026_1가 v_agenda와 정상 조인됨');
    assert.strictEqual(Number(agendaEv[0].alert_on), 1, '개별 알림 설정이 v_agenda.alert_on = 1로 반영됨');
    // 다음 실행: 옛 상태가 없으면 아무것도 하지 않음
    const before = await dump(db, ACC);
    assert.deepStrictEqual(await migrate(db, box), { migrated: false, removed: false });
    assert.deepStrictEqual(await dump(db, ACC), before);
  });

  await test('멱등: 지우기 직전에 앱이 꺼져 같은 옛 상태로 다시 옮겨도 DB가 그대로', async () => {
    const db = freshDb();
    const box = legacyStore(legacyState());
    const r = await migrate(db, box, killed);
    assert.strictEqual(r.migrated, false);
    assert.ok(r.error && r.legacy && box.value, '못 지웠으면 옛 상태가 남아 다음에 다시 시도');
    const before = await dump(db, ACC);
    assert.deepStrictEqual(await migrate(db, box, { now: () => NOW + HOUR }), { migrated: true, removed: true });
    assert.deepStrictEqual(await dump(db, ACC), before);
  });

  await test('이관이 늦게 다시 돌아도 그 사이의 새 값(동기화·읽음)을 옛 값으로 덮지 않음', async () => {
    const db = freshDb();
    const box = legacyStore(legacyState());
    await migrate(db, box, killed);
    await shadowWriteLmsSync(
      USER,
      { courses: COURSES, coursesOk: true, portalNotices: [], portalOk: false, assignments: [assignment(0, { title: '새 제목' })], lectures: [], todoNotices: [], materials: [], todoOk: true },
      { db, now: () => NOW }
    );
    await db.batch(ACC, [{ sql: "UPDATE us_read SET is_read = 0 WHERE item_key = '24_5000'", params: [] }]);
    assert.strictEqual((await migrate(db, box)).migrated, true);
    const st = await load(db);
    assert.deepStrictEqual(st.assignments.map(a => a.title), ['새 제목']);
    assert.strictEqual(st.schoolReads['24_5000'], false);
    assert.strictEqual(st.lastSyncAt, NOW);
  });

  await test('DB 오류: 몇 번째 쓰기에서 실패해도 옛 상태를 지우지 않고, 다음 시도에서 무손실로 끝남', async () => {
    const want = legacyState();
    let failures = 0;
    for (let failAt = 1; ; failAt++) {
      const db = freshDb();
      const box = legacyStore(want);
      let n = 0;
      const flaky = {
        query: (...a) => db.query(...a),
        batch: (...a) => (++n === failAt ? Promise.reject(new Error('disk I/O error')) : db.batch(...a)),
      };
      const r = await migrate(flaky, box);
      if (n < failAt) {
        assert.strictEqual(r.migrated, true);
        break;
      }
      failures++;
      assert.strictEqual(r.migrated, false, `쓰기 ${failAt}`);
      assert.strictEqual(r.removed, false);
      assert.ok(r.error);
      assert.strictEqual(box.removed, 0);
      assert.deepStrictEqual(r.legacy.assignments, json(want.assignments), '이번 실행 동안 화면에 쓸 옛 상태');
      assert.deepStrictEqual(await migrate(db, box), { migrated: true, removed: true }, `쓰기 ${failAt} 실패 뒤 재시도`);
      assertSameState(await load(db), want);
    }
    assert.ok(failures >= 5, `실패 지점 ${failures}개 확인`);
  });

  await test('DB를 아예 쓸 수 없으면(배포 웹 등) 지우지 않고, 복원은 예외', async () => {
    const box = legacyStore(legacyState());
    const broken = { query: () => Promise.reject(new Error('no db')), batch: () => Promise.reject(new Error('no db')) };
    const r = await migrate(broken, box);
    assert.ok(r.error && r.legacy && !r.removed && box.value);
    await assert.rejects(loadAppStateFromDb(ACC, { db: broken }));
  });

  await test('로그아웃·계정 전환으로 멈추면 파일을 만들지 않고 옛 상태도 남김', async () => {
    const db = freshDb();
    const box = legacyStore(legacyState());
    const r = await migrate(db, box, { isCurrent: () => false });
    assert.ok(r.error && !r.removed && box.value);
    await assert.rejects(load(db, ACC, { isCurrent: () => false }));
    assert.deepStrictEqual(dbFiles(db), []);
  });

  // ---- 2. 게스트와 개인 데이터 ----
  await test('게스트 + 개인 데이터: 공개 값만 게스트 DB로 옮기고 지우지 않음 → 로그인하면 계정으로 이관 후 삭제', async () => {
    const db = freshDb();
    const want = legacyState();
    const box = legacyStore(want);
    assert.ok(hasPrivateState(want));
    assert.deepStrictEqual(await migrate(db, box, { loggedIn: false }), { migrated: true, removed: false, keptPrivate: true });
    assert.ok(box.value);
    for (const t of ['rc_todo', 'rc_course', 'rc_course_notice', 'rc_academic', 'rc_profile', 'lg_seen']) assert.strictEqual(await count(db, GUEST_SCOPE, t), 0, `게스트 DB에 ${t} 없음`);
    const guest = await load(db, GUEST_SCOPE);
    assert.ok(!hasPrivateState(guest));
    assert.deepStrictEqual(json(guest.homepage), json(want.homepage));
    assert.deepStrictEqual(sortObj(guest.schoolReads), sortObj(want.schoolReads));

    assert.deepStrictEqual(await migrate(db, box), { migrated: true, removed: true });
    assertSameState(await load(db), want);
  });

  await test('게스트 + 공개 값만: 게스트 DB로 옮기고 지움', async () => {
    const db = freshDb();
    const { homepage, schoolReads, schoolReadFrom } = legacyState();
    const box = legacyStore({ lastSyncTime: null, courses: [], assignments: [], lectures: [], notices: [], seenItemKeys: [], sentReminders: {}, homepage, schoolReads, schoolReadFrom });
    assert.deepStrictEqual(await migrate(db, box, { loggedIn: false }), { migrated: true, removed: true });
    assert.deepStrictEqual(json((await load(db, GUEST_SCOPE)).homepage), json(homepage));
  });

  await test('다른 계정으로 로그인: 이전 계정의 개인 데이터를 새 계정에 넣지 않고 버림', async () => {
    const db = freshDb();
    const box = legacyStore(legacyState());
    assert.deepStrictEqual(await migrate(db, box, { userId: 'other08', privateOwner: false }), { migrated: false, removed: true });
    assert.ok(!hasPrivateState(await load(db, await accountScopeFor('other08'))));
  });

  // ---- 3. 워커가 고친 행 ----
  /** WorkerTodoSql.statements와 같은 매개변수 순서 (JUnit LedgerDbTest가 Java 쪽 순서를 확인) */
  const workerRow = (it, at) => [
    { sql: W.SQL_INSERT, params: [it.id, it.courseId, it.courseId, it.courseNm, it.kind, it.title, it.due, it.progress ?? (it.kind === 'lecture' ? 0 : null), at] },
    { sql: W.SQL_UPDATE, params: [it.courseId, it.courseNm, it.title, it.due, it.progress ?? null, at, it.id, at] },
  ];

  await test('워커가 넣은 새 행(raw_json NULL)과 고친 행(완료·마감 연장·진도)을 정규 열 기준으로 복원', async () => {
    for (const k of ['SQL_INSERT', 'SQL_UPDATE', 'SQL_COMPLETE']) assert.ok(W[k], k);
    const db = freshDb();
    const want = legacyState();
    await migrate(db, legacyStore(want));
    const at = NOW + 10 * MIN;
    const c = COURSES[2];
    const pending = want.assignments.filter(a => !a.isSubmitted && !a.title.startsWith('[퀴즈]') && new Date(a.deadlineDate).getTime() > NOW);
    const [done, extended, untouched] = pending;
    const lec = want.lectures.find(l => l.progressPercent === 40);
    const lecDone = want.lectures.find(l => l.progressPercent === 40 && l.id !== lec.id);
    const newDue = NOW + 40 * DAY;
    const row = (x, kind, over) => ({ id: x.id, courseId: x.courseId, courseNm: x.courseNm, kind, title: x.title, due: null, ...over });
    const added = (id, kind, title, due) => ({ id, courseId: c.course_id, courseNm: '목록 이름', kind, title, due });
    await db.batch(ACC, [
      ...workerRow(added('W_assignment_1', 'assignment', '워커가 찾은 과제', NOW + 2 * HOUR), at),
      ...workerRow(added('W_quiz_1', 'quiz', '[시험] 기말시험', NOW + 3 * DAY), at),
      ...workerRow(added('W_lecture_1', 'lecture', '새 강의', NOW + 5 * DAY), at),
      ...workerRow({ id: 'W_assignment_nodate', courseId: null, courseNm: '이름만 있는 과목', kind: 'assignment', title: '기한 없는 과제', due: null }, at),
      ...workerRow(row(extended, 'assignment', { due: newDue }), at),
      ...workerRow(row(lec, 'lecture', { progress: 70 }), at),
      { sql: W.SQL_COMPLETE, params: [at, done.id, at] },
      { sql: W.SQL_COMPLETE, params: [at, lecDone.id, at] },
    ]);
    const s = await readLmsSnapshot(db, ACC, NOW);
    const a = id => s.assignments.find(x => x.id === id);
    const l = id => s.lectures.find(x => x.id === id);

    const inserted = a('W_assignment_1');
    const st = deadlineStatus(NOW + 2 * HOUR, false, new Date(NOW));
    assert.strictEqual(inserted.courseNm, c.course_nm, '과목 목록의 이름 우선');
    assert.strictEqual(inserted.courseId, c.course_id);
    assert.strictEqual(new Date(inserted.deadlineDate).getTime(), NOW + 2 * HOUR);
    assert.strictEqual(inserted.deadlineStr, stamp(NOW + 2 * HOUR));
    assert.deepStrictEqual(
      [inserted.isSubmitted, inserted.statusInfo, inserted.ddayBadgeText, inserted.badgeType, inserted.timeLeftText],
      [false, '미제출', st.badgeText, st.badgeType, st.timeLeftText]
    );
    assert.strictEqual(a('W_quiz_1').statusInfo, '미응시');
    assert.ok(a('W_quiz_1').description.includes('시험'));
    assert.strictEqual(a('W_assignment_nodate').deadlineDate, null);
    assert.strictEqual(a('W_assignment_nodate').courseNm, '이름만 있는 과목');
    assert.deepStrictEqual([l('W_lecture_1').progressPercent, l('W_lecture_1').statusInfo, l('W_lecture_1').timeStr], [0, '미수강', '0%']);
    assert.ok(l('W_lecture_1').periodStr.includes(stamp(NOW + 5 * DAY)));

    assert.deepStrictEqual([a(done.id).isSubmitted, a(done.id).statusInfo, a(done.id).badgeType], [true, '제출완료', 'done']);
    assert.strictEqual(new Date(a(extended.id).deadlineDate).getTime(), newDue);
    assert.strictEqual(a(extended.id).deadlineStr, stamp(newDue));
    assert.deepStrictEqual([l(lec.id).progressPercent, l(lec.id).statusInfo], [70, '진행중 (70%)']);
    assert.strictEqual(l(lec.id).periodStr, lec.periodStr, '마감을 못 읽었으면(NULL) 원래 기간 유지');
    assert.deepStrictEqual(
      [l(lecDone.id).isAttended, l(lecDone.id).progressPercent, l(lecDone.id).statusInfo, l(lecDone.id).timeStr],
      [true, 100, '출석 완료', '100%'],
      '워커 SQL_COMPLETE로 완료된 강의는 진도율도 100%로 맞춤'
    );
    assert.deepStrictEqual(a(untouched.id), untouched, '고치지 않은 행은 원본 그대로');
    // 동기화 직후 화면과 같은 정렬이고, 워커의 갱신은 마지막 동기화 시각을 바꾸지 않음
    assert.deepStrictEqual(s.assignments, sortAssignments([...s.assignments], NOW));
    assert.strictEqual((await load(db)).lastSyncAt, want.lastSyncAt);
  });

  // ---- 4. 학사일정·받은 시각 ----
  await test('rc_event에서 학사일정 원본(연도·순서·걸친 일정·날짜 없는 일정)과 받은 시각을 무손실 복원', async () => {
    const db = freshDb();
    const hp = HOMEPAGE();
    const deps = { db, now: () => NOW };
    const input = (homepage, periods) => ({ homepage, periods: range(periods).map(period), programs: range(15).map(program), myNames: ['컴퓨터공학과'], scheduleAlertCategories: [] });
    await shadowWriteEvents(USER, input(hp, 12), deps);
    await shadowWriteSchoolNotices(USER, hp, deps);
    assert.deepStrictEqual(json(await readHomepageSchedules(db, ACC)), json(hp.schedules));
    let st = await load(db);
    assert.deepStrictEqual(json(st.homepage), json(hp));

    // 신청 기간만 바뀐 갱신은 학사일정을 받은 시각을 올리지 않음
    await shadowWriteEvents(USER, input(hp, 5), { db, now: () => NOW + DAY });
    st = await load(db);
    assert.strictEqual(st.homepage.scheduleFetchedAt, hp.scheduleFetchedAt);
    const at = async s => (await db.query(ACC, 'SELECT last_ok_at FROM sync_state WHERE source = ?', [s]))[0]?.last_ok_at;
    assert.strictEqual(await at(HOMEPAGE_SCHEDULE_SOURCE), hp.scheduleFetchedAt);
    assert.strictEqual(await at('school_notices'), hp.noticesFetchedAt);

    // 내용이 같아도 다시 받았으면 받은 시각은 새로
    const again = { ...hp, scheduleFetchedAt: NOW, noticesFetchedAt: NOW };
    await shadowWriteEvents(USER, input(again, 5), deps);
    await shadowWriteSchoolNotices(USER, again, deps);
    st = await load(db);
    assert.deepStrictEqual([st.homepage.scheduleFetchedAt, st.homepage.noticesFetchedAt], [NOW, NOW]);
    assert.strictEqual(st.lastSyncAt, undefined, 'LMS를 받은 적이 없으면 마지막 동기화 시각도 없음');
  });

  await test('끈 출처의 글·기준 번호는 되살리지 않고, 빈 DB는 학교 소식 없음', async () => {
    const db = freshDb();
    await shadowWriteSchoolNotices(USER, HOMEPAGE(), { db, now: () => NOW });
    const st = await load(db, ACC, { followedIds: ['24', '25'] });
    assert.deepStrictEqual(Object.keys(st.homepage.notices).sort(), ['24', '25']);
    assert.deepStrictEqual(Object.keys(st.homepage.lastSeenArtclNo).sort(), ['24', '25']);
    const empty = await load(freshDb());
    assert.strictEqual(empty.homepage, undefined);
    assert.strictEqual(empty.academicData, undefined);
    assert.ok(!hasPrivateState(empty) && empty.seenProgramIds === undefined && empty.notifiedPeriodIds === undefined);
  });

  await test('mergeHomepage: 출처·연도별 병합 + 새 글 번호 최대값 + 계정 readBaseline 우선 보존', () => {
    const nOld = [boardNotice('24', 1)];
    const nNew = [boardNotice('24', 0)];
    const nOnlyA = [boardNotice('sw/notice', 0, 205)];
    const nOnlyB = [boardNotice('25', 0, 7)];
    const a = {
      schedules: { 2026: [{ id: 'e1', title: '수강신청', startDate: '2026-02-01', endDate: '2026-02-02', rawDate: '02-01' }] },
      scheduleFetchedAt: 10,
      notices: { 24: nOld, 'sw/notice': nOnlyA },
      noticesFetchedAt: 10,
      lastSeenArtclNo: { 24: 90, 'sw/notice': 205 },
      readBaseline: { 24: 5, 'sw/notice': 200 },
    };
    const b = {
      schedules: { 2027: [{ id: 'e2', title: '개강', startDate: '2027-03-02', endDate: '2027-03-02', rawDate: '03-02' }] },
      scheduleFetchedAt: 30,
      notices: { 24: nNew, 25: nOnlyB },
      noticesFetchedAt: 20,
      lastSeenArtclNo: { 24: 100, 25: 7 },
      readBaseline: { 24: 99, 25: 3 },
    };
    // b가 더 최근(20 > 10)이어도 a에만 있던 'sw/notice'와 2026년 일정이 떨어지지 않고, a의 readBaseline(5·200)이 게스트 값(99)에 덮이지 않음
    assert.deepStrictEqual(mergeHomepage(a, b), {
      schedules: { 2026: a.schedules[2026], 2027: b.schedules[2027] },
      scheduleFetchedAt: 30,
      notices: { 24: nNew, 'sw/notice': nOnlyA, 25: nOnlyB },
      noticesFetchedAt: 20,
      lastSeenArtclNo: { 24: 100, 'sw/notice': 205, 25: 7 },
      readBaseline: { 24: 5, 'sw/notice': 200, 25: 3 },
    });
    assert.strictEqual(mergeHomepage(undefined, b), b);
    assert.strictEqual(mergeHomepage(a, undefined), a);
  });

  // ---- 5. 중복 알림 ----
  await test('업데이트 뒤 첫 확인: 이미 본 할 일·공지·비교과·신청 기간·학교 새 글 알림 0건, 진짜 새 항목만 알림', async () => {
    const db = freshDb();
    await migrate(db, legacyStore(legacyState()));
    const st = await load(db);
    const target = { scope: Promise.resolve(ACC), isCurrent: () => true, db, now: () => NOW };
    // 앱(useLmsSync): 장부에 없는 것만 알림 후보
    const seen = await loadSeen(target, [L.SEEN_KINDS.todo, L.SEEN_KINDS.notice]);
    const fresh = { id: 'NEW_assignment_1' };
    assert.deepStrictEqual([...st.assignments, ...st.lectures, ...st.notices, fresh].filter(x => !seen.has(x.id)), [fresh]);
    assert.ok(seen.has('OLD_assignment_1'), '목록에서 사라진 항목의 기록도 유지');
    assert.strictEqual((await claimNewItems(target, L.SEEN_KINDS.todo, [fresh], x => x.id, 'app')).length, 1);
    assert.strictEqual((await claimNewItems(target, L.SEEN_KINDS.todo, [fresh], x => x.id, 'app')).length, 0);
    // 워커(claimNew): 기준이 잡혀 있음
    for (const kind of ['lms_todo', 'lms_notice']) assert.strictEqual((await db.query(ACC, J.SQL_META_GET, [`lg_seeded_${kind}`])).length, 1, `${kind} 기준 표시`);
    // 비교과·신청 기간: 기록이 undefined(처음)가 아니라 목록으로 남아 새것만 알림
    assert.deepStrictEqual([...range(15).map(program), program(99)].filter(p => !st.seenProgramIds.includes(p.id)).map(p => p.id), ['enc-99']);
    assert.deepStrictEqual(findNewlyOpenedPeriods([...range(12).map(period), period(20)], st.notifiedPeriodIds, NOW, true).map(p => p.id), ['per20']);
    // 학교 공지: 기준 번호 유지
    for (const b of BOARDS) {
      const { notices, lastSeenArtclNo } = st.homepage;
      assert.deepStrictEqual(findNewNotices(notices[b], lastSeenArtclNo[b]), [], b);
      assert.strictEqual(findNewNotices([boardNotice(b, -1), ...notices[b]], lastSeenArtclNo[b]).length, 1, b);
    }
    assert.strictEqual(await count(db, ACC, 'lg_sent_reminder'), 2);
  });

  await test('본 것이 없던 옛 상태(빈 목록)는 "처음"(기록 없음)과 구분됨', async () => {
    const db = freshDb();
    await migrate(db, legacyStore({ ...legacyState(), seenProgramIds: [], notifiedPeriodIds: undefined }));
    const st = await load(db);
    assert.deepStrictEqual(st.seenProgramIds, [], '확인했지만 본 것이 없음 → 다음 새 프로그램은 알림');
    assert.strictEqual(st.notifiedPeriodIds, undefined, '확인한 적 없음 → 첫 확인은 기록만');
  });

  await test('백그라운드 확인이 꺼져 있던 설치: 워커 기준 표시는 남기지 않음 (켠 뒤 첫 회차는 기록만)', async () => {
    const db = freshDb();
    await migrate(db, legacyStore(legacyState()), { allowSeed: false });
    assert.strictEqual(await L.isSeeded(db, ACC, 'lms_todo'), false);
    assert.ok(await L.hasSeen(db, ACC, 'lms_todo', 'OLD_assignment_1'));
  });

  // ---- 6. 실측 ----
  await test('실측: 이관 시간, 앱을 켤 때 읽는 시간, DB 파일 크기', async () => {
    const want = legacyState();
    const total = o => Object.values(o).reduce((n, l) => n + l.length, 0);
    assert.deepStrictEqual(
      [want.courses.length, want.assignments.length + want.lectures.length, want.notices.length, total(want.homepage.notices), total(want.homepage.schedules)],
      [7, 30, 40, 60, 40]
    );
    const db = freshDb();
    const t0 = performance.now();
    assert.strictEqual((await migrate(db, legacyStore(want))).migrated, true);
    const migrateMs = performance.now() - t0;
    db.close();

    // 새 연결: 파일 열기·스키마 확인 포함(앱을 새로 켤 때), 열린 연결: 로그인·계정 전환 때
    const cold = [];
    const warm = [];
    for (let i = 0; i < 20; i++) {
      const c = openDb(db.dir);
      let t = performance.now();
      const st = await load(c);
      cold.push(performance.now() - t);
      t = performance.now();
      await load(c);
      warm.push(performance.now() - t);
      if (i === 0) assertSameState(st, want);
      c.close();
    }
    const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
    const bytes = dbFiles(db).reduce((n, f) => n + fs.statSync(path.join(db.dir, f)).size, 0);
    const legacyBytes = Buffer.byteLength(JSON.stringify(want));
    console.log(`    [실측] 이관 ${migrateMs.toFixed(1)}ms | 시작 로드(20회 중앙값) 새 연결 ${med(cold).toFixed(1)}ms(최대 ${Math.max(...cold).toFixed(1)}ms), 열린 연결 ${med(warm).toFixed(1)}ms`);
    console.log(`    [실측] DB 파일 ${bytes} bytes (${(bytes / 1024).toFixed(0)} KB), 옛 hs_lms_state JSON ${legacyBytes} bytes (${(legacyBytes / 1024).toFixed(0)} KB)`);
    assert.ok(med(cold) < 500, '시작 로드가 비정상적으로 느림');
    assert.ok(bytes < 5 * 1024 * 1024, 'DB 파일이 비정상적으로 큼');
  });

  console.log(`  -> state migration PASSED (${passed} tests)`);
} finally {
  for (const db of opened) {
    try {
      db.close();
    } catch {}
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
