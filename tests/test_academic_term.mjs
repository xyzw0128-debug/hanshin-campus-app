// 학기 상태·수강신청 기간·자동 조회 시기·공시 성적 카드 (src/utils/academicTerm.ts), 도서관 SSO 마무리
import assert from 'node:assert';
import * as at from '../src/utils/academicTerm.ts';
import { HttpClient } from '../src/services/httpClient.ts';
import { LibraryAuthService } from '../src/services/libraryAuth.ts';
import { filterRegistrationPeriods, filterStudentPeriods } from '../src/utils/applicationPeriods.ts';
import { HsctisScraperService } from '../src/services/hsctisScraper.ts';
import { HsctisAuthService } from '../src/services/hsctisAuth.ts';

let n = 0;
const test = async (name, fn) => {
  await fn();
  n++;
  console.log(`  ok ${name}`);
};
const ms = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const ev = (title, startDate, endDate = startDate) => ({ id: `${title}${startDate}`, title, startDate, endDate, rawDate: '' });
const period = (name, startDate, endDate, target = 'IS', group = '') => ({ id: name + startDate, code: '', name, group, target, year: '', semester: '', startDate, endDate, menuCd: '', always: false, endDateFixed: false });

// 2026~2027 실제 학사일정에서 필요한 것만
const EVENTS = [
  ev('수업시작일', '2026-03-03'),
  ev('3.1절, 1학기 개강일', '2026-03-01', '2026-03-31'),
  ev('수강신청 취소기간', '2026-03-10', '2026-03-11'),
  ev('기말고사기간', '2026-06-09', '2026-06-15'),
  ev('여름계절학기', '2026-06-16', '2026-07-06'),
  ev('예비수강신청기간(재학,복학)', '2026-07-27', '2026-07-29'),
  ev('수강신청기간(재학,복학)', '2026-08-04', '2026-08-07'),
  ev('2학기 개강일, 수업시작일', '2026-09-01'),
  ev('수강신청취소기간', '2026-09-08', '2026-09-09'),
  ev('기말고사기간', '2026-12-08', '2026-12-14'),
  ev('겨울계절학기', '2026-12-15', '2027-01-06'),
  ev('성적조회·이의신청 및 정정기간', '2026-12-24', '2026-12-28'),
  ev('예비수강신청기간(재학,복학)', '2027-01-25', '2027-01-27'),
  ev('수강신청기간(재학,복학)', '2027-02-02', '2027-02-04'),
  ev('등록기간', '2027-02-22', '2027-02-24'),
  ev('신(편)입생 수강신청기간', '2027-02-25', '2027-02-26'),
];
const UL = [
  period('예비수강신청기간', '2027-01-27', '2027-01-29', 'UL', '수업'),
  period('수강신청(3학년)', '2027-02-03', '2027-02-04', 'UL', '수업'),
  period('수강신청(1학년)', '2027-02-24', '2027-02-25', 'UL', '수업'),
  period('수강신청(전체)', '2027-03-03', '2027-03-09', 'UL', '수업'),
  period('수강취소신청', '2027-03-10', '2027-03-11', 'UL', '수업'),
];
const T = (year, semester) => ({ year, semester });
const slot = subjectNm => ({ id: subjectNm, subjectNm, dayOfWeek: 1, startMinutes: 570, endMinutes: 645 });
const base = { lastUpdated: 'x', gradeSummary: null, graduation: null, timetable: [slot('A')], timetableTerm: T('2026', '2') };

await test('학기 상태: 학기 중 · 계절학기 · 방학', () => {
  assert.deepStrictEqual(at.termStatus(EVENTS, ms(2026, 12, 14)).regular, T('2026', '2'), '기말고사 마지막 날까지 학기 중');
  const w = at.termStatus(EVENTS, ms(2027, 1, 1));
  assert.strictEqual(w.phase, 'seasonal');
  assert.deepStrictEqual(w.seasonal.term, T('2026', '4'), '1월에도 겨울 계절학기는 전년도 학기');
  assert.deepStrictEqual(w.next, T('2027', '1'));
  assert.strictEqual(at.termStatus(EVENTS, ms(2027, 1, 7)).phase, 'break');
  assert.deepStrictEqual(at.termStatus(EVENTS, ms(2026, 6, 20)).seasonal.term, T('2026', '3'));
  const aug = at.termStatus(EVENTS, ms(2026, 8, 10));
  assert.deepStrictEqual([aug.phase, aug.next, aug.nextStart], ['break', T('2026', '2'), '2026-09-01']);
});

await test('학사일정이 없으면 달로 판단', () => {
  assert.strictEqual(at.termStatus([], ms(2026, 10, 5)).phase, 'regular');
  assert.strictEqual(at.termStatus([], ms(2027, 1, 20)).phase, 'break');
  assert.strictEqual(at.termStatus([], ms(2026, 12, 25)).phase, 'break');
  assert.deepStrictEqual(at.termByMonth(ms(2027, 1, 20)), T('2026', '2'));
});

await test('수강신청 기간: 홈페이지와 종합정보를 합치고 신입생용은 뺌', () => {
  const w = at.registrationWindows(EVENTS, UL);
  assert.ok(!w.some(x => /신\(편\)|1학년/.test(x.title)));
  assert.strictEqual(at.activeRegistration(w, ms(2027, 1, 20)), null);
  assert.deepStrictEqual([at.activeRegistration(w, ms(2027, 1, 27)).kind, at.activeRegistration(w, ms(2027, 1, 27)).end], ['예비 수강신청', '2027-01-29']);
  assert.strictEqual(at.activeRegistration(w, ms(2027, 2, 3)).kind, '수강신청');
  assert.strictEqual(at.activeRegistration(w, ms(2027, 3, 11)).kind, '수강신청 변경·취소');
  assert.deepStrictEqual(at.upcomingRegistration(w, ms(2027, 1, 1)).map(x => [x.kind, x.start]), [['예비 수강신청', '2027-01-25'], ['수강신청', '2027-02-02']]);
  assert.deepStrictEqual(at.registrationSpans(w).at(-1), { start: '2027-01-25', end: '2027-03-11', title: '수강신청' });
  assert.strictEqual(filterRegistrationPeriods(UL).length, UL.length);
  assert.deepStrictEqual(filterStudentPeriods(UL), [], '일정 목록·알림에는 넣지 않음');
});

await test('시간표를 물을 학기', () => {
  const q = (...d) => at.timetableQueryTerm(EVENTS, UL, ms(...d));
  assert.deepStrictEqual(q(2027, 1, 1), T('2026', '2'));
  assert.deepStrictEqual(q(2027, 1, 26), T('2027', '1'), '예비 수강신청이 시작되면 새 학기');
  assert.deepStrictEqual(q(2027, 3, 11), T('2027', '1'));
  assert.deepStrictEqual(q(2026, 7, 28), T('2026', '2'));
  assert.deepStrictEqual(q(2026, 10, 5), T('2026', '2'));
});

await test('화면에 보일 시간표', () => {
  const mode = (a, ...d) => at.timetableView(a, EVENTS, ms(...d)).mode;
  assert.strictEqual(mode(base, 2026, 11, 2), 'now');
  assert.strictEqual(mode({ ...base, timetableTerm: undefined }, 2026, 11, 2), 'now', '예전 자료(학기 표시 없음)');
  assert.strictEqual(mode({ ...base, timetableTerm: T('2026', '1') }, 2026, 9, 1), 'stale');
  assert.strictEqual(mode(base, 2027, 1, 1), 'vacation', '계절학기를 안 들으면 방학');
  assert.strictEqual(mode({ ...base, seasonalTimetable: { ...T('2026', '4'), items: [] } }, 2027, 1, 1), 'vacation');
  const seasonal = { ...base, seasonalTimetable: { ...T('2026', '4'), items: [slot('계절')] } };
  const v = at.timetableView(seasonal, EVENTS, ms(2027, 1, 1));
  assert.deepStrictEqual([v.mode, v.items[0].subjectNm], ['now', '계절']);
  assert.strictEqual(mode(seasonal, 2027, 1, 7), 'vacation', '계절학기가 끝나면 방학');
  assert.strictEqual(mode({ ...base, timetableTerm: T('2027', '1') }, 2027, 2, 10), 'upcoming');
  assert.strictEqual(mode({ ...base, timetable: [] }, 2026, 11, 2), 'none');
});

await test('기간 조회: 하루 1번, 지나간 기간은 다음에 열 때 1번', () => {
  const w = [{ start: '2026-12-24', end: '2026-12-28', title: '' }];
  assert.strictEqual(at.windowsDue(w, undefined, ms(2026, 12, 23)), false);
  assert.strictEqual(at.windowsDue(w, ms(2026, 12, 24, 9), ms(2026, 12, 24, 20)), false, '같은 날');
  assert.strictEqual(at.windowsDue(w, ms(2026, 12, 24), ms(2026, 12, 25)), true);
  assert.strictEqual(at.windowsDue(w, ms(2026, 12, 25), ms(2027, 1, 10)), true, '닫아 둔 사이 기간이 지남');
  assert.strictEqual(at.windowsDue(w, ms(2027, 1, 10), ms(2027, 1, 11)), false, '한 번 받으면 끝');
});

await test('시간표 확인 기간: 수강신청 날 + 개강부터 취소 기간이 끝나고 1주일', () => {
  const day = (m, d) => `2027-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const wins = at.timetableCheckWindows(EVENTS, UL);
  const open = iso => wins.some(w => w.start <= iso && iso <= w.end);
  const got = [[1, 24], [1, 25], [1, 29], [1, 30], [2, 2], [2, 4], [2, 5], [2, 24], [2, 28], [3, 1], [3, 11], [3, 18], [3, 19], [5, 1]].map(([m, d]) => open(day(m, d)));
  assert.deepStrictEqual(got, [false, true, true, false, true, true, false, false, false, true, true, true, false, false]);
  // 2학기: 개강일(9.1)을 일정에서 알고, 취소 기간(9.9)까지 + 7일
  assert.ok(wins.some(w => w.start === '2026-09-01' && w.end === '2026-09-16'));
  // 취소 기간이 아직 안 올라왔으면 개강 뒤 1주일
  assert.deepStrictEqual(at.timetableCheckWindows([ev('수강신청기간(재학,복학)', '2027-02-02', '2027-02-04')], undefined).slice(-1)[0].end, '2027-03-08');
});

await test('옛 다전공 자료는 한 번 다시 받고, 성적만 못 받으면 계산해 둔 졸업 진단을 유지', () => {
  const now = ms(2026, 11, 2); // 등록·장학 기간 아님
  const due = (majorRequests, tuition = ms(2026, 10, 1)) =>
    at.dueParts({ events: [], academic: { ...base, majorRequests, fetchedTimes: { tuition } }, phonebookAt: now, nowMs: now }).includes('tuition');
  const old = { type: '부전공', dept: '철학', confirmed: true, cancelled: false };
  assert.deepStrictEqual([due([old]), due([old], now), due([{ ...old, code: '3' }]), due([{ ...old, code: '' }]), due([]), due(undefined)], [true, false, false, false, false, false]);

  const done = { totalAcquiredCredits: 60, creditsComputed: true };
  const failed = { totalAcquiredCredits: 0, creditsComputed: false };
  const merged = (prev, graduation) => at.mergeAcademic({ ...base, graduation: prev }, { graduation }, T('2026', '2'), now).graduation;
  assert.deepStrictEqual([merged(done, failed), merged(null, failed), merged(failed, done), merged(done, { ...done, totalAcquiredCredits: 63 }).totalAcquiredCredits], [done, failed, done, 63]);
});

await test('자동 조회 대상', () => {
  const now = ms(2027, 1, 20);
  const fresh = { ...base, applicationPeriods: [], classPeriods: UL, fetchedTimes: { timetable: now, grades: now, tuition: now, periods: now, seasonal: now }, classAttendance: { fetchedAt: ms(2026, 12, 20), courses: [] }, nonsubject: { fetchedAt: now, programs: [] }, libraryLoans: { fetchedAt: now, loans: [] } };
  // 매일 받는 도서관은 따로 확인하고 나머지 비교에서는 뺌
  const all = (a, t, phonebookAt = t) => at.dueParts({ events: EVENTS, academic: a, phonebookAt, nowMs: t });
  const due = (...args) => all(...args).filter(p => p !== 'library');
  assert.deepStrictEqual(all(fresh, now), [], '오늘 받았으면 도서관도 다시 받지 않음');
  assert.deepStrictEqual(all(fresh, ms(2027, 1, 21, 1)), ['library'], '도서관은 하루 1번');
  assert.deepStrictEqual(due(fresh, now), [], '방학에는 아무것도 받지 않음');
  const on = t => ({ ...fresh, fetchedTimes: { ...fresh.fetchedTimes, periods: t, timetable: ms(2027, 1, 30, 1) }, nonsubject: { fetchedAt: t, programs: [] } });
  assert.deepStrictEqual(due({ ...on(ms(2027, 1, 25)), fetchedTimes: { ...fresh.fetchedTimes, periods: ms(2027, 1, 25) } }, ms(2027, 1, 25)), ['timetable'], '예비 수강신청 시작');
  assert.deepStrictEqual(due(on(ms(2027, 2, 1)), ms(2027, 2, 1)), [], '예비와 본 수강신청 사이에는 시간표를 받지 않음');
  assert.deepStrictEqual(due({ ...fresh, fetchedTimes: { ...fresh.fetchedTimes, periods: ms(2027, 2, 23, 1), timetable: ms(2027, 2, 23, 1) }, nonsubject: { fetchedAt: ms(2027, 2, 23, 1), programs: [] } }, ms(2027, 2, 23)), ['tuition'], '등록기간');
  assert.strictEqual(due(fresh, ms(2027, 1, 28)).includes('periods'), true, '신청 기간은 일주일');
  assert.deepStrictEqual([ms(2027, 1, 22), ms(2027, 1, 23)].map(t => due(fresh, t).includes('nonsubject')), [false, true], '이룸은 3일');
  assert.deepStrictEqual(due(undefined, now, 0), ['phonebook'], '학사 자료가 없으면 전화번호부만');
  assert.deepStrictEqual(due(fresh, now, now - 31 * 864e5), ['phonebook']);
  // 계절학기: 들으면 전자출결 매일, 안 들으면 없음
  const jan = ms(2027, 1, 4);
  const winter = items => ({ ...fresh, seasonalTimetable: { ...T('2026', '4'), items }, fetchedTimes: { timetable: jan, grades: jan, tuition: jan, periods: jan, seasonal: ms(2026, 12, 20) }, classAttendance: { fetchedAt: ms(2027, 1, 3), courses: [] }, nonsubject: { fetchedAt: jan, programs: [] } });
  assert.deepStrictEqual(due(winter([slot('계절')]), jan), ['attendance']);
  assert.deepStrictEqual(due(winter([]), jan), []);
  assert.ok(due({ ...winter([]), seasonalTimetable: undefined }, jan).includes('seasonal'), '아직 계절학기를 확인하지 않음');
});

await test('받은 자료 합치기: 실패·미요청은 이전 값, 비어 있는 다음 학기로 지우지 않음', () => {
  const now = ms(2027, 1, 26);
  const a = at.mergeAcademic(base, { timetable: [], failedParts: [] }, T('2027', '1'), now);
  assert.deepStrictEqual([a.timetable.length, a.timetableTerm, a.fetchedTimes.timetable], [1, T('2026', '2'), now]);
  const b = at.mergeAcademic(base, { timetable: [slot('B')] }, T('2027', '1'), now);
  assert.deepStrictEqual([b.timetable[0].subjectNm, b.timetableTerm], ['B', T('2027', '1')]);
  assert.strictEqual(at.mergeAcademic(base, { timetable: [] }, T('2026', '2'), now).timetable.length, 0, '같은 학기면 비운 것도 반영');
  const c = at.mergeAcademic(base, { timetable: undefined, failedParts: ['시간표'] }, T('2026', '2'), now);
  assert.deepStrictEqual([c.timetable.length, c.fetchedTimes.timetable, 'failedParts' in c], [1, undefined, false]);
  assert.strictEqual(c.lastUpdated, 'x');
});

await test('공시 성적 카드', () => {
  const cur = { year: '2026', semester: '2', gpa: 3, appliedCredits: 18, subjects: [{}] };
  const listed = { semesters: [{ year: '2026', semester: '2026-2학기', semesterCode: '2', subjects: [{}] }] };
  const applicationPeriods = [period('성적이의신청(계절학기)', '2027-01-11', '2027-01-12')];
  const g = (a, ...d) => {
    const c = at.gradeNotices({ ...base, applicationPeriods, currentTermGrades: cur, ...a }, EVENTS, ms(...d))[0];
    return { show: !!c, fixPeriod: c?.fixPeriod ?? null };
  };
  assert.strictEqual(g({ gradeSummary: listed }, 2026, 12, 26).show, true);
  assert.ok(g({ gradeSummary: listed }, 2026, 12, 26).fixPeriod);
  assert.deepStrictEqual(g({ gradeSummary: listed }, 2027, 1, 1), { show: false, fixPeriod: null });
  assert.strictEqual(g({}, 2027, 1, 1).show, true, '아직 과목별 성적에 없으면 계속 보임');
  assert.deepStrictEqual(g({ gradeSummary: listed }, 2027, 1, 11), { show: false, fixPeriod: null }, '계절학기 이의신청은 2학기 카드와 관계없음');
  assert.ok(g({ currentTermGrades: { ...cur, semester: '4' } }, 2027, 1, 11).fixPeriod);
  assert.strictEqual(at.gradeNotices(base, EVENTS, ms(2026, 12, 26)).length, 0);
});

await test('계절학기 공시 성적: 들은 사람만, 과목별 성적에 들어올 때까지', () => {
  const winter = T('2026', '4');
  const q = (a, ...d) => at.seasonalGradesTerm({ ...base, applicationPeriods: [period('성적이의신청(계절학기)', '2027-01-11', '2027-01-12')], ...a }, EVENTS, ms(...d));
  const taken = { seasonalTimetable: { ...winter, items: [slot('계절')] } };
  const listed = { gradeSummary: { semesters: [{ year: '2026', semesterCode: '4', subjects: [{}] }] } };
  assert.deepStrictEqual(q(taken, 2027, 1, 11), winter, '계절학기가 끝난 뒤에도 물음');
  assert.deepStrictEqual(q({}, 2027, 1, 11), winter, '들었는지 아직 모르면 물음');
  assert.strictEqual(q({ seasonalTimetable: { ...winter, items: [] } }, 2027, 1, 11), undefined, '듣지 않음');
  assert.deepStrictEqual([q({ ...taken, ...listed }, 2027, 1, 12), q({ ...taken, ...listed }, 2027, 1, 13)], [winter, undefined]);
  assert.strictEqual(q(taken, 2027, 3, 10), undefined, '오래 지나면 묻지 않음');
  const grades = (year, semester) => ({ year, semester, gpa: 4, appliedCredits: 3, subjects: [{}] });
  const a = at.mergeAcademic(base, { seasonalGrades: grades('2026', '4'), currentTermGrades: grades('2026', '2') }, T('2026', '2'), 1);
  assert.deepStrictEqual(at.gradeNotices(a, EVENTS, ms(2027, 1, 11)).map(c => c.grades.semester), ['2', '4'], '정규·계절 카드를 따로');
  assert.strictEqual(at.mergeAcademic(a, { seasonalGrades: { ...grades('2026', '4'), subjects: [] } }, T('2026', '2'), 2).seasonalGrades.subjects.length, 1, '빈 응답으로 지우지 않음');
});

await test('복학 신청: 방학에는 다음 학기도 함께, 하나라도 실패하면 이전 기록 유지', async () => {
  const S = HsctisScraperService;
  const orig = S.getReturnRequests;
  const asked = [];
  const row = (year, semester) => ({ kind: 'return', year, semester, requestDate: '2026-12-20', type: '' });
  try {
    S.getReturnRequests = async (y, s) => (asked.push(`${y}-${s}`), [row('2099', '1')]);
    const both = await S.getReturnRequestsWith(T('2099', '1'));
    assert.deepStrictEqual([asked.length, asked[1], both.length], [2, '2099-1', 1], '겹치는 신청은 한 번만');
    asked.length = 0;
    await S.getReturnRequestsWith(undefined);
    assert.strictEqual(asked.length, 1, '학기 중에는 이번 학기만');
    S.getReturnRequests = async y => { if (y === '2099') throw new Error('x'); return []; };
    await assert.rejects(() => S.getReturnRequestsWith(T('2099', '1')));
  } finally {
    S.getReturnRequests = orig;
  }
});

await test('서버 합계가 없을 때 전체 평점에서 재수강 기록을 뺌', () => {
  const row = (nm, grade, pnt, flag = '') => ({ COURSE_NM: nm, COURSE_CD: nm, SCRE_GRAD_GBCD: grade, PNT: '3', SHYR: '2024', SMST_GBCD: '1', COPL_CNFI_GBCD: flag, GRAD_PNT: pnt });
  const parse = rows => HsctisScraperService.parseGradesData({ datasets: { output3: rows } });
  const all = parse([row('영어', 'D0', '1.0'), row('수학', 'A0', '4.0')]);
  const ex = parse([row('영어', 'D0', '1.0', '재수강'), row('수학', 'A0', '4.0')]);
  assert.strictEqual(all.totalGpa, 2.5);
  assert.strictEqual(ex.semesters[0].subjects.find(s => s.subjNm === '영어').retake, true);
  assert.strictEqual(ex.totalGpa, 4);
});

await test('도서관 SSO: 토큰을 보낸 뒤 넘겨준 주소까지 열어야 로그인이 끝남', async () => {
  const { get, post } = HttpClient;
  const opened = [];
  const login = async location => {
    opened.length = 0;
    HttpClient.get = async o => {
      opened.push(o.url);
      if (o.url.includes('checkSession')) return { status: 200, headers: {}, data: '<form action="https://hslib.hs.ac.kr/sso_portal_goto.mir"><input name="access_token" value="tok"></form>' };
      return { status: 302, headers: { Location: '/lend_lend.mir' }, data: '' };
    };
    HttpClient.post = async () => ({ status: 302, headers: { location }, data: '' });
    await LibraryAuthService.login('u');
    return opened.slice(1);
  };
  try {
    assert.deepStrictEqual(await login('/sso_portal_prss.mir'), ['https://hslib.hs.ac.kr/sso_portal_prss.mir']);
    assert.deepStrictEqual(await login('http://hslib.hs.ac.kr/sso_portal_prss.mir'), ['https://hslib.hs.ac.kr/sso_portal_prss.mir'], 'https로만');
    assert.deepStrictEqual(await login('https://example.com/x'), [], '다른 호스트로는 가지 않음');
  } finally {
    HttpClient.get = get;
    HttpClient.post = post;
    LibraryAuthService.resetSession();
  }
});

await test('지난 학기: 볼 수 있는 학기, 학기가 바뀌면 이전 것을 보관', () => {
  const sem = (year, semesterCode) => ({ year, semester: '', semesterCode, subjects: [] });
  const a = { ...base, gradeSummary: { semesters: [sem('2024', '1'), sem('2025', '3'), sem('2025', '2'), sem('2026', '1'), sem('2026', 'Z')] } };
  assert.deepStrictEqual(at.timetableTerms(a).map(at.termKey), ['2026-2', '2026-1', '2025-2', '2025-3', '2024-1']);
  assert.strictEqual(at.timetableOf(a, T('2026', '2')).length, 1);
  assert.strictEqual(at.timetableOf(a, T('2026', '1')), undefined, '아직 받지 않음');
  assert.deepStrictEqual(at.timetableOf({ ...a, pastTimetables: { '2026-1': { fetchedAt: 1, items: [] } } }, T('2026', '1')), [], '받았지만 비어 있음');
  const next = at.mergeAcademic({ ...a, seasonalTimetable: { ...T('2026', '4'), items: [slot('계절')] } }, { timetable: [slot('B')], seasonalTimetable: { ...T('2027', '3'), items: [] } }, T('2027', '1'), 5);
  assert.deepStrictEqual(Object.keys(next.pastTimetables).sort(), ['2026-2', '2026-4']);
  assert.strictEqual(at.timetableOf(next, T('2026', '2'))[0].subjectNm, 'A');
  assert.strictEqual(at.mergeAcademic(a, { timetable: [slot('C')] }, T('2026', '2'), 5).pastTimetables, undefined, '같은 학기면 보관하지 않음');
});

await test('출결: 계절학기·방학·새 학기와 지난 학기', () => {
  const c = (term, year = 2026, weeks = []) => ({ lectureNo: `${year}${term}`, name: 'A', year, term, attend: 1, late: 0, early: 0, absent: 0, weeks });
  const terms = [{ ...T('2026', '7'), start: '2026-12-15', end: '2027-01-06' }, { ...T('2026', '2'), start: '2026-09-01', end: '2026-12-14' }, { ...T('2026', '1'), start: '2026-03-03', end: '2026-06-30' }];
  const a = { ...base, classAttendance: { fetchedAt: 1, courses: [c(2)] }, attendanceTerms: terms.slice(1) };
  const mode = (x, ...d) => at.attendanceView(x, EVENTS, ms(...d)).mode;
  assert.deepStrictEqual([mode(a, 2026, 11, 2), mode(a, 2027, 1, 1), mode({ ...a, classAttendance: { fetchedAt: 1, courses: [c(1)] } }, 2026, 9, 2), mode(base, 2027, 1, 1)], ['now', 'vacation', 'stale', 'none']);
  const s = at.mergeAttendance(a, [c(7)], terms, 9);
  assert.deepStrictEqual([mode(s, 2027, 1, 4), mode(s, 2027, 1, 7)], ['now', 'vacation'], '계절학기 기간에만 지금 학기');
  assert.deepStrictEqual(at.attendanceTermList(s).map(at.attendanceTermLabel), ['2026년 겨울계절학기', '2026년 2학기', '2026년 1학기']);
  assert.strictEqual(at.attendanceOf(s, T('2026', '2'))[0].term, 2, '2학기 것은 지난 출결로 옮김');
  assert.strictEqual(at.attendanceOf(s, T('2026', '1')), undefined);
  const graded = { ...a, attendanceTerms: undefined, gradeSummary: { semesters: [{ year: '2026', semesterCode: '3', subjects: [] }, { year: '2025', semesterCode: '2', subjects: [] }] } };
  assert.deepStrictEqual(at.attendanceTermList(graded).map(at.termKey), ['2026-2', '2025-2'], '목록을 받기 전에는 성적이 있는 정규학기');
  const e = at.mergeAttendance(a, [], undefined, 9);
  assert.deepStrictEqual([e.classAttendance.courses.length, e.classAttendance.fetchedAt, e.attendanceTerms.length], [1, 9, 2]);
  assert.deepStrictEqual(at.mergeAttendance(a, [c(2, 2026, null)], undefined, 9).classAttendance.courses[0].weeks, [], '주차별만 실패하면 이전 기록');
});
await test('종합정보가 오류 코드·빈 응답·점검 화면을 주면 저장된 성적·시간표를 남기고, 점검 화면에는 다시 로그인하지 않음', async () => {
  const { post } = HttpClient;
  const { login } = HsctisAuthService;
  const warn = console.warn;
  console.warn = () => {};
  const term = T('2026', '2');
  const saved = { ...base, timetable: [slot('A')], timetableTerm: term, gradeSummary: { semesters: [{ year: '2026', semesterCode: '1', subjects: [{}] }] } };
  const ssv = code => `SSV:utf-8\x1eErrorCode=${code}\x1eErrorMsg=\x1e`;
  const forced = [];
  let reply;
  HsctisAuthService.login = async (_id, _pw, force = false) => { if (force) forced.push(1); return true; };
  HttpClient.post = async o => ({ status: 200, headers: {}, url: o.url, ...reply(o) });
  const sync = parts => HsctisScraperService.syncAcademic('202400001', 'pw', { term, parts });
  try {
    for (const bad of [{ data: ssv('-9') }, { status: 502, data: '' }, { data: '' }, { status: 503, data: '<html><body>점검 중</body></html>' }, { status: 403, data: '<html><body>Forbidden</body></html>' }, { status: 429, data: '<!DOCTYPE html><html></html>' }]) {
      reply = () => bad;
      for (const parts of [undefined, ['timetable', 'grades']]) await assert.rejects(sync(parts), /조회할 수 없습니다/);
    }
    assert.strictEqual(forced.length, 0, '다시 로그인하면 PC 세션이 끊김');

    // 성적 하나만 실패: 나머지는 갱신하고 실패한 항목으로 알림
    reply = o => ({ data: ssv(o.url.includes('um72_0272005') ? '-9' : '0') });
    const fetched = await sync(['timetable', 'grades']);
    assert.ok(fetched.failedParts.includes('성적') && !fetched.failedParts.includes('시간표'));
    assert.strictEqual(at.mergeAcademic(saved, fetched, term, 5).gradeSummary, saved.gradeSummary);

    // 정상 코드인데 학기가 하나도 없는 성적도 저장된 성적을 지우지 않음
    reply = () => ({ data: ssv('0') });
    const kept = at.mergeAcademic(saved, await sync(['grades']), term, 5);
    assert.strictEqual(kept.gradeSummary, saved.gradeSummary);
    assert.strictEqual(kept.fetchedTimes.grades, undefined, '못 받은 것으로 보고 나중에 다시 조회');
    assert.strictEqual(at.mergeAcademic(base, await sync(['grades']), term, 5).fetchedTimes.grades, 5, '성적이 원래 없으면 받은 것');

    // 로그인 화면(정상 HTTP의 HTML)은 지금처럼 만료로 보고 한 번만 다시 로그인
    reply = () => ({ data: '<html><script>location.href="/html/main/sso_login.html"</script></html>' });
    await assert.rejects(sync(['grades']), e => HsctisScraperService.isSessionError(e));
    assert.strictEqual(forced.length, 1);
  } finally {
    HttpClient.post = post;
    HsctisAuthService.login = login;
    console.warn = warn;
  }
});

await test('캘린더: 날짜만 있는 일정은 시작일~마지막 날 종일', async () => {
  const { allDayRange } = await import('../src/services/appShell.ts');
  const r = allDayRange('2027-02-02', '2027-02-04');
  assert.deepStrictEqual([new Date(r.beginMs).toISOString(), new Date(r.endMs).toISOString()], ['2027-02-02T00:00:00.000Z', '2027-02-04T12:00:00.000Z']);
});

console.log(`academic term: ${n} passed`);
