// 동시에 받기: 동시 실행 수 제한, SSO 세션 열기는 한 번에 하나, 전자출결 주차별·종합정보 묶음 조회 (가짜 응답만, 학교 서버 접속 없음)
import assert from 'node:assert';
import { createLimiter } from '../src/utils/limiter.ts';
import { HttpClient } from '../src/services/httpClient.ts';
import { EroomAuthService } from '../src/services/eroomAuth.ts';
import { LibraryAuthService } from '../src/services/libraryAuth.ts';
import { fetchClassAttendance } from '../src/services/ucheckScraper.ts';
import { HsctisScraperService } from '../src/services/hsctisScraper.ts';
import { syncHomepage } from '../src/services/homepageScraper.ts';
import { NexacroClient } from '../src/services/nexacroClient.ts';

let n = 0;
const test = async (name, fn) => {
  await fn();
  n++;
  console.log(`  ok ${name}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const withHttp = async (handler, run) => {
  const { get, post } = HttpClient;
  HttpClient.get = o => handler('GET', o);
  HttpClient.post = o => handler('POST', o);
  try {
    return await run();
  } finally {
    HttpClient.get = get;
    HttpClient.post = post;
  }
};

await test('동시 실행 제한: 최대 수, 부른 순서, 실패해도 자리 반납', async () => {
  const limit = createLimiter(2);
  let active = 0;
  let peak = 0;
  const order = [];
  const job = (id, fail) => limit(async () => {
    order.push(id);
    peak = Math.max(peak, ++active);
    await sleep(5);
    active--;
    if (fail) throw new Error(`x${id}`);
    return id;
  });
  const r = await Promise.allSettled([job(1), job(2, true), job(3), job(4, true), job(5)]);
  assert.strictEqual(peak, 2);
  assert.deepStrictEqual(order, [1, 2, 3, 4, 5]);
  assert.deepStrictEqual(r.map(x => x.value ?? x.reason.message), [1, 'x2', 3, 'x4', 5]);
  // 바로 던지는 일도 자리를 돌려줌
  await assert.rejects(limit(() => { throw new Error('sync'); }), /sync/);
  assert.strictEqual(await limit(async () => 'after'), 'after');
});

await test('응답 없는 일은 정한 시간 뒤 다음 일을 막지 않음', async () => {
  const limit = createLimiter(1, 20);
  void limit(() => new Promise(() => undefined));
  assert.strictEqual(await Promise.race([limit(async () => 'ok'), sleep(1000).then(() => 'blocked')]), 'ok');
});

// ---------- SSO ----------
const ME = '20990001';
const UCHECK = 'https://ucheck.hs.ac.kr';
const form = (action, token) => `<form method="post" action="${action}"><input type="hidden" name="access_token" value="${token}"/></form>`;
const lecture = no => ({ page_count: 9, student_no: ME, lecture_year: 2026, lecture_term: 2, lecture_no: no, curriculum_nm: `과목${no}` });
const week = (no, student = ME) => ({ page_count: 1, student_no: student, lecture_no: no, lecture_week: 1, class_no: 1, attend_type: '1' });
const keywordOf = (o, column) => o.data.sel.search_conditions.find(c => c.column === column)?.keyword;

/** 세션을 열지 않으면 로그인 화면으로 보내는 가짜 학교 서버. 세션을 여는 요청이 겹치면 overlap을 남김 */
function fakeSchool({ lectures = 8, badWeek } = {}) {
  const s = { ucheck: false, opening: null, overlap: [], openOrder: [], weekPeak: 0, weekCalls: [] };
  let weekActive = 0;
  const open = who => {
    if (s.opening && s.opening !== who) s.overlap.push(`${s.opening}+${who}`);
    if (s.opening !== who) s.openOrder.push(who);
    s.opening = who;
  };
  s.handler = async (method, o) => {
    const u = new URL(o.url);
    if (u.pathname === '/oauth2/checkSession.do') {
      const to = o.params.redirect_uri;
      const who = to.includes('ucheck') ? 'ucheck' : to.includes('hslib') ? 'library' : 'eroom';
      open(who);
      await sleep(8);
      return { status: 200, headers: {}, data: form(to, `tok-${who}`) };
    }
    if (u.pathname.endsWith('loginProc.do')) {
      await sleep(8);
      s.opening = null;
      return { status: 303, headers: {}, data: '' };
    }
    if (u.pathname === '/sso_portal_goto.mir') {
      await sleep(8);
      s.opening = null;
      return { status: 302, headers: { Location: '/lend_lend.mir' }, data: '' };
    }
    if (o.url === `${UCHECK}/`) {
      await sleep(8);
      s.ucheck = true;
      s.opening = null;
      return { status: 302, headers: {}, data: '' };
    }
    if (u.pathname.endsWith('/accountInfo.json')) {
      await sleep(2);
      return s.ucheck
        ? { status: 200, data: { data: { student_no: ME, target_yearterm: { lecture_year: 2026, lecture_term: 2 } } } }
        : { status: 302, data: '' };
    }
    if (u.pathname.startsWith('/lecture/')) return { status: 200, data: { data: Array.from({ length: lectures }, (_, i) => lecture(i + 1)) } };
    if (u.pathname.startsWith('/attend/')) {
      const no = Number(keywordOf(o, 'lecture_no'));
      s.weekCalls.push(no);
      s.weekPeak = Math.max(s.weekPeak, ++weekActive);
      await sleep(5);
      weekActive--;
      if (badWeek?.[no] === 'fail') return { status: 500, data: '' };
      return { status: 200, data: { data: [week(no, badWeek?.[no] === 'other' ? '20990002' : ME)] } };
    }
    await sleep(2);
    return { status: 200, headers: {}, data: '' };
  };
  return s;
}

await test('전자출결·이룸·도서관을 함께 시작해도 SSO 세션은 하나씩, 부른 순서로 열림', async () => {
  const s = fakeSchool();
  await withHttp(s.handler, async () => {
    const [, att] = await Promise.all([EroomAuthService.login('me'), fetchClassAttendance(ME, '2026-10-05'), LibraryAuthService.login('me')]);
    assert.deepStrictEqual(s.overlap, []);
    assert.deepStrictEqual(s.openOrder, ['eroom', 'ucheck', 'library']);
    assert.ok(EroomAuthService.isSessionFor('me') && LibraryAuthService.isSessionFor('me'));
    assert.strictEqual(att.courses.length, 8);
  });
  EroomAuthService.resetSession();
  LibraryAuthService.resetSession();
});

await test('앞의 세션 열기가 실패해도 뒤의 것은 열림', async () => {
  const s = fakeSchool();
  const broken = (m, o) => (o.params?.redirect_uri?.includes('loginProc') ? Promise.reject(new Error('network')) : s.handler(m, o));
  await withHttp(broken, async () => {
    const r = await Promise.allSettled([EroomAuthService.login('me'), LibraryAuthService.login('me')]);
    assert.deepStrictEqual(r.map(x => x.status), ['rejected', 'fulfilled']);
  });
  LibraryAuthService.resetSession();
});

await test('전자출결 주차별: 4과목씩, 결과가 과목에 맞게 붙고, 한 과목 실패는 그 과목만', async () => {
  const s = fakeSchool({ badWeek: { 3: 'fail' } });
  const { courses } = await withHttp(s.handler, () => fetchClassAttendance(ME, '2026-10-05'));
  assert.ok(s.weekPeak > 1 && s.weekPeak <= 4, `동시에 ${s.weekPeak}`);
  assert.deepStrictEqual(s.weekCalls.slice().sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepStrictEqual(courses.map(c => (c.weeks ? c.weeks.length : null)), [1, 1, null, 1, 1, 1, 1, 1]);
});

await test('전자출결: 남의 기록이 섞이면 첫 과목에서 멈추고, 중간이면 남은 요청을 보내지 않음', async () => {
  const first = fakeSchool({ badWeek: { 1: 'other' } });
  await withHttp(first.handler, () => assert.rejects(fetchClassAttendance(ME, '2026-10-05'), /걸러지지/));
  assert.deepStrictEqual(first.weekCalls, [1]);
  const mid = fakeSchool({ lectures: 20, badWeek: { 2: 'other' } });
  await withHttp(mid.handler, () => assert.rejects(fetchClassAttendance(ME, '2026-10-05'), /걸러지지/));
  await sleep(40);
  assert.ok(mid.weekCalls.length <= 8, `${mid.weekCalls.length}번 요청`);
});

// ---------- 종합정보 ----------
const ACADEMIC = ['getGrades', 'getTimetable', 'getGraduationDiagnosis', 'getChapelSeat', 'getTuitionPayments', 'getScholarships', 'getLeaveRequests', 'getReturnRequests', 'getRecordChanges', 'getApplicationPeriods', 'getCurrentTermGrades', 'getTransferCredits'];
async function withAcademic(behave, run) {
  const saved = Object.fromEntries(ACADEMIC.map(k => [k, HsctisScraperService[k]]));
  const s = { active: 0, peak: 0, done: 0, calls: [] };
  for (const k of ACADEMIC) {
    HsctisScraperService[k] = async () => {
      s.calls.push(k);
      s.peak = Math.max(s.peak, ++s.active);
      try {
        await sleep(k === 'getTuitionPayments' ? 30 : 5);
        return behave(k);
      } finally {
        s.active--;
        s.done++;
      }
    };
  }
  try {
    return await run(s);
  } finally {
    Object.assign(HsctisScraperService, saved);
  }
}
const good = k => ({ getGrades: { semesters: [] }, getTimetable: [{ id: 'a' }], getGraduationDiagnosis: null, getChapelSeat: null, getTuitionPayments: { payments: [] }, getRecordChanges: { changes: [], majors: [] } })[k] ?? [];

await test('종합정보: 한 번에 8개까지 보내고, 하나가 실패해도 나머지는 받음', () =>
  withAcademic(k => { if (k === 'getScholarships') throw new Error('x'); return good(k); }, async s => {
    const r = await HsctisScraperService.getAllAcademicData('me', { term: { year: '2026', semester: '2' } });
    assert.ok(s.peak > 4 && s.peak <= 8, `동시에 ${s.peak}`);
    assert.deepStrictEqual(r.failedParts, ['장학']);
    assert.strictEqual(r.timetable.length, 1);
    assert.strictEqual(r.scholarships, undefined, '실패한 항목은 비워 이전 값을 유지');
  }));

await test('종합정보: 편입 인정학점은 편입생만 묻고, 혼자 실패해도 다시 로그인하지 않음', async () => {
  await withAcademic(good, async s => {
    await HsctisScraperService.getAllAcademicData('me', {});
    assert.ok(!s.calls.includes('getTransferCredits'));
  });
  await withAcademic(k => { if (k === 'getTransferCredits') throw new Error('-7'); return good(k); }, async s => {
    const isSession = HsctisScraperService.isSessionError;
    HsctisScraperService.isSessionError = e => e?.message === '-7';
    try {
      const r = await HsctisScraperService.getAllAcademicData('me', { transfer: true });
      assert.ok(s.calls.includes('getTransferCredits'));
      assert.deepStrictEqual([r.failedParts, r.transferCredits, s.done], [['편입 인정학점'], undefined, 12]);
    } finally {
      HsctisScraperService.isSessionError = isSession;
    }
  });
});

await test('종합정보: 세션이 끊겼으면 보낸 조회가 모두 끝난 뒤에 다시 로그인하게 함', () =>
  withAcademic(good, async s => {
    const { postService } = NexacroClient;
    // 실제 세션 오류를 만들어 씀 (callMenuService가 세션 오류 코드에 던지는 것)
    HsctisScraperService.getGrades = async () => {
      NexacroClient.postService = async () => ({ errorCode: '-7', errorMsg: '', datasets: {}, variables: {} });
      try {
        return await HsctisScraperService['callMenuService']('x', 'm', [], {});
      } finally {
        NexacroClient.postService = postService;
      }
    };
    await assert.rejects(HsctisScraperService.getAllAcademicData('me', {}), e => HsctisScraperService.isSessionError(e));
    assert.strictEqual(s.active, 0);
    assert.ok(s.calls.includes('getTuitionPayments'));
  }));

await test('학사일정: 일주일에 1번, 빈 화면이 와도 받아 둔 일정을 지우지 않음, 받을 연도가 늘면 하루 뒤 다시', async () => {
  const DAY = 864e5;
  const asked = [];
  let html = '<dl><dt><span>03-02</span></dt><dd>1학기 개강일</dd></dl>';
  await withHttp(async (_m, o) => {
    if (!o.url.includes('yearSchdul')) throw new Error('offline');
    asked.push(o.params.year);
    return { status: 200, data: html };
  }, async () => {
    const t0 = new Date(2026, 9, 28, 12);
    const at = days => new Date(t0.getTime() + days * DAY);
    const sync = async (prev, days, force) => (await syncHomepage(prev, at(days), force, [])).data;
    const first = await sync(undefined, 0);
    assert.deepStrictEqual(asked.splice(0), ['2026']);
    await sync(first, 3); // 10월 31일
    assert.deepStrictEqual(asked.splice(0), []);
    const nov = await sync(first, 5); // 11월부터는 다음 해도
    assert.deepStrictEqual(asked.splice(0), ['2026', '2027']);
    await sync(nov, 11);
    assert.deepStrictEqual(asked.splice(0), []);
    html = '';
    const blank = await sync(nov, 13);
    assert.deepStrictEqual(asked.splice(0), ['2026', '2027']);
    assert.strictEqual(blank.schedules['2026'].length, 1);
  });
});

console.log(`parallel sync: ${n} passed`);
