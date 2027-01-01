// U0 디자인 뼈대 검증: 5종 과목 팔레트 · 구 테마 하위 호환 · 과목별 색 오버라이드 · v2 5탭 내비/딥링크 호환.
// 네트워크 접속 없음. 실행: npx tsx tests/test_v2_foundation.mjs
import assert from 'assert';
import {
  SUBJECT_PALETTES,
  SUBJECT_THEMES,
  normalizeSubjectTheme,
  getCoursePaletteColor,
  courseColorVar,
  subjectColors,
} from '../src/utils/subjectTheme.ts';
import {
  INITIAL_V2_VIEW,
  nextV2NavHistory,
  restoreV2View,
  resolveV2OpenTarget,
} from '../src/utils/v2Nav.ts';
import { normalizeAttendanceKind } from '../src/components/v2/DataGraphics.tsx';
import { setupSteps } from '../src/components/SetupView.tsx';
import { sanitizeDialNumber } from '../src/components/v2/PhonebookPanel.tsx';
import { createNodeLocalDb } from '../src/db/nodeDriver.ts';
import {
  ITEM_FLAG_KINDS,
  deleteCourseLink,
  getCourseLinks,
  getItemFlags,
  readUserStateSnapshot,
  setCourseLink,
  setItemFlag,
} from '../src/db/repos/userState.ts';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeExternalUrl } from '../src/services/appShell.ts';
import { isAllowedSchoolHost, noticeViewUrl } from '../src/services/homepageScraper.ts';
import { isSafeReleaseUrl, parseRelease, RELEASES_PAGE } from '../src/services/updateCheck.ts';
import { updateView } from '../src/utils/updateView.ts';
import { redactSensitive } from '../src/services/debugLog.ts';
import { buildIntentUri, isValidCampusPackage } from '../src/utils/campusLauncher.ts';

console.log('V2 Foundation 1: Subject palettes, legacy mapping & overrides...');
{
  assert.deepStrictEqual(
    SUBJECT_THEMES.map(t => t.id),
    ['gibon', 'songrim', 'danpung', 'bada', 'meok'],
    'v2 과목 팔레트 5종 순서',
  );
  for (const id of ['gibon', 'songrim', 'danpung', 'bada', 'meok']) {
    assert.strictEqual(SUBJECT_PALETTES[id].colors.length, 8, `${id} 팔레트는 8색`);
    assert.strictEqual(normalizeSubjectTheme(id), id);
  }
  // 구 v1.x 설정값 하위 호환 매핑
  assert.strictEqual(normalizeSubjectTheme('clear'), 'gibon');
  assert.strictEqual(normalizeSubjectTheme('soft'), 'songrim');
  assert.strictEqual(normalizeSubjectTheme('vivid'), 'danpung');
  assert.strictEqual(normalizeSubjectTheme('one'), 'bada');
  assert.strictEqual(normalizeSubjectTheme('gray'), 'meok');
  assert.strictEqual(normalizeSubjectTheme(undefined), 'gibon');
  assert.strictEqual(normalizeSubjectTheme('unknown'), 'gibon');

  assert.strictEqual(getCoursePaletteColor('gibon', 2, false), '#5B35B5');
  assert.strictEqual(getCoursePaletteColor('gibon', 2, true), '#A78BFA');
  assert.strictEqual(getCoursePaletteColor('clear', 0, false), '#2563EB');
  assert.strictEqual(courseColorVar(0), 'var(--s0)');
  assert.strictEqual(courseColorVar(8), 'var(--ink-3)');

  // 과목별 개별 색 오버라이드 (course_id · 과목명 모두 지원, 시간표와 연결된 LMS 과목 일치)
  const courses = [
    { course_id: 'C1', class_no: '01', course_nm: '운영체제', prof_nm: '이정훈' },
    { course_id: 'C2', class_no: '01', course_nm: '데이터베이스', prof_nm: '최윤아' },
    { course_id: 'C3', class_no: '01', course_nm: '인공지능개론', prof_nm: '오세린' },
  ];
  const timetable = [
    { id: 't1', dayOfWeek: 1, dayName: '월', startTime: '09:00', endTime: '10:15', startMinutes: 540, endMinutes: 615, durationMinutes: 75, timeStr: '09:00-10:15', subjectNm: '운영체제', profNm: '이정훈', classroom: '필헌관' },
    { id: 't2', dayOfWeek: 3, dayName: '수', startTime: '10:30', endTime: '11:45', startMinutes: 630, endMinutes: 705, durationMinutes: 75, timeStr: '10:30-11:45', subjectNm: '데이터베이스', profNm: '최윤아', classroom: '장공관' },
    { id: 't3', dayOfWeek: 3, dayName: '수', startTime: '12:00', endTime: '12:50', startMinutes: 720, endMinutes: 770, durationMinutes: 50, timeStr: '12:00-12:50', subjectNm: '채플', profNm: '교목실', classroom: '샬롬채플' },
  ];
  const res = subjectColors(courses, timetable, { C1: 5, 데이터베이스: 2, C3: 99 });
  assert.strictEqual(res.bySubject.get('운영체제'), 5, 'course_id 오버라이드가 시간표에도 반영');
  assert.strictEqual(res.byCourse.get('C1'), 5);
  assert.strictEqual(res.bySubject.get('데이터베이스'), 2, '과목명 오버라이드 반영');
  assert.strictEqual(res.byCourse.get('C2'), 2);
  assert.strictEqual(res.bySubject.get('채플'), 8, '채플은 항상 중립 회색 8');
  assert.ok(res.byCourse.get('C3') !== undefined && res.byCourse.get('C3') >= 0 && res.byCourse.get('C3') < 8, '범위 밖 오버라이드(99)는 무시 후 자동 배정');
  console.log('  -> Subject palettes & overrides PASSED');
}

console.log('V2 Foundation 2: 5-tab navigation history...');
{
  const v = (tab, learnSeg = 'todo', classSeg = 'timetable', campusSeg = 'news') => ({
    tab,
    learnSeg,
    classSeg,
    campusSeg,
  });
  let h = [];
  h = nextV2NavHistory(h, INITIAL_V2_VIEW, v('learn', 'todo'));
  h = nextV2NavHistory(h, v('learn', 'todo'), v('learn', 'lectures'));
  h = nextV2NavHistory(h, v('learn', 'lectures'), v('campus', 'schedule'));
  assert.deepStrictEqual(
    h.map(x => `${x.tab}:${x.learnSeg}:${x.campusSeg}`),
    ['today:todo:news', 'learn:todo:news', 'learn:lectures:news'],
  );
  // 이미 방문한 화면으로 가면 중복 제거
  h = nextV2NavHistory(h, v('campus', 'schedule'), v('learn', 'todo'));
  assert.deepStrictEqual(
    h.map(x => x.tab),
    ['today', 'learn', 'campus'],
    '중복 제거 후 직전 화면만 추가',
  );
  // 같은 화면이면 변경 없음
  assert.deepStrictEqual(nextV2NavHistory(h, v('learn', 'todo'), v('learn', 'todo')), h);
  // 오늘 탭으로 이동하면 뒤로가기 기록 초기화
  assert.deepStrictEqual(nextV2NavHistory(h, v('learn', 'todo'), v('today')), []);
  // restoreV2View: 돌아갈 탭의 세그먼트만 복원하고 다른 탭 세그먼트는 유지
  const restored = restoreV2View(v('campus', 'notices', 'attendance', 'phonebook'), v('learn', 'materials', 'timetable', 'news'));
  assert.deepStrictEqual(restored, v('learn', 'materials', 'attendance', 'phonebook'));
  console.log('  -> 5-tab navigation history PASSED');
}

console.log('V2 Foundation 3: Legacy & v2 deeplink mapping...');
{
  const rt = resolveV2OpenTarget;
  // 구 v1.x 알림·위젯 키 100% 호환
  assert.deepStrictEqual(rt('home'), { view: { tab: 'today' } });
  assert.deepStrictEqual(rt('home', 'hp_274_100'), { view: { tab: 'campus', campusSeg: 'news' }, item: 'school' });
  assert.deepStrictEqual(rt('todo'), { view: { tab: 'learn', learnSeg: 'todo' } });
  assert.deepStrictEqual(rt('todo:all'), { view: { tab: 'learn', learnSeg: 'todo' } });
  assert.deepStrictEqual(rt('todo:assignments', 'a1'), { view: { tab: 'learn', learnSeg: 'todo' }, item: 'assignment' });
  assert.deepStrictEqual(rt('lms:assignments', 'a1'), { view: { tab: 'learn', learnSeg: 'todo' }, item: 'assignment' });
  assert.deepStrictEqual(rt('todo:lectures', 'l1'), { view: { tab: 'learn', learnSeg: 'lectures' }, item: 'lecture' });
  assert.deepStrictEqual(rt('lms:lectures', 'l1'), { view: { tab: 'learn', learnSeg: 'lectures' }, item: 'lecture' });
  assert.deepStrictEqual(rt('learn:lectures', 'l1').item, 'lecture');
  assert.deepStrictEqual(rt('todo:lectures'), { view: { tab: 'learn', learnSeg: 'lectures' } });
  assert.deepStrictEqual(rt('lms:notices', 'n1'), { view: { tab: 'learn', learnSeg: 'notices' }, item: 'notice' });
  assert.deepStrictEqual(rt('news:notices', 'n1'), { view: { tab: 'learn', learnSeg: 'notices' }, item: 'notice' });
  assert.deepStrictEqual(rt('lms:materials'), { view: { tab: 'learn', learnSeg: 'materials' } });
  assert.deepStrictEqual(rt('news'), { view: { tab: 'campus', campusSeg: 'news' } });
  assert.deepStrictEqual(rt('news:all'), { view: { tab: 'campus', campusSeg: 'news' } });
  assert.deepStrictEqual(rt('news:school', 'hp_274_9'), { view: { tab: 'campus', campusSeg: 'news' }, item: 'school' });
  assert.deepStrictEqual(rt('news:schedule', 'ev1'), { view: { tab: 'campus', campusSeg: 'schedule' }, item: 'schedule' });
  assert.deepStrictEqual(rt('academics:schedule', 'ev1'), { view: { tab: 'campus', campusSeg: 'schedule' }, item: 'schedule' });
  assert.deepStrictEqual(rt('classes'), { view: { tab: 'class', classSeg: 'timetable' } });
  assert.deepStrictEqual(rt('classes:timetable'), { view: { tab: 'class', classSeg: 'timetable' } });
  assert.deepStrictEqual(rt('classes:courses'), { view: { tab: 'learn', learnSeg: 'courses' } });
  assert.deepStrictEqual(rt('academics'), { view: { tab: 'me' } });
  assert.deepStrictEqual(rt('academics:hub'), { view: { tab: 'me' } });
  assert.deepStrictEqual(rt('academics:grades'), { view: { tab: 'me' }, sub: { kind: 'me', screen: 'grades' } });
  assert.deepStrictEqual(rt('academics:check'), { view: { tab: 'me' }, sub: { kind: 'me', screen: 'graduation' } });
  assert.deepStrictEqual(rt('academics:graduation'), { view: { tab: 'me' }, sub: { kind: 'me', screen: 'graduation' } });
  assert.deepStrictEqual(rt('academics:tuition'), { view: { tab: 'me' }, sub: { kind: 'me', screen: 'tuition' } });

  // v2 신규 키
  assert.deepStrictEqual(rt('today'), { view: { tab: 'today' } });
  assert.deepStrictEqual(rt('learn:courses'), { view: { tab: 'learn', learnSeg: 'courses' } });
  assert.deepStrictEqual(rt('class:attendance'), { view: { tab: 'class', classSeg: 'attendance' } });
  assert.deepStrictEqual(rt('campus:nonsubject'), { view: { tab: 'campus', campusSeg: 'nonsubject' } });
  assert.deepStrictEqual(rt('campus:phonebook'), { view: { tab: 'campus', campusSeg: 'phonebook' } });
  assert.deepStrictEqual(rt('campus:sources'), { view: { tab: 'campus', campusSeg: 'news' }, sub: { kind: 'sources' } });
  assert.deepStrictEqual(rt('me:library'), { view: { tab: 'me' }, sub: { kind: 'me', screen: 'library' } });
  assert.deepStrictEqual(rt('me:alerts'), { view: { tab: 'today' }, sub: { kind: 'alerts' } });
  assert.strictEqual(rt(''), null);
  assert.strictEqual(rt('unknown:xyz'), null);
  console.log('  -> Deeplink mapping PASSED');
}

console.log('V2 Foundation 4: Attendance glyph normalization...');
{
  assert.strictEqual(normalizeAttendanceKind('출석'), '출석');
  assert.strictEqual(normalizeAttendanceKind('지각'), '지각');
  assert.strictEqual(normalizeAttendanceKind('조퇴'), '조퇴');
  assert.strictEqual(normalizeAttendanceKind('결석'), '결석');
  assert.strictEqual(normalizeAttendanceKind('공결'), '공결');
  assert.strictEqual(normalizeAttendanceKind('휴강'), '휴강');
  assert.strictEqual(normalizeAttendanceKind('미출석'), '예정');
  assert.strictEqual(normalizeAttendanceKind(''), '예정');
  console.log('  -> Attendance normalization PASSED');
}

console.log('V2 Foundation 5: U1 setupSteps & phone dial sanitizer...');
{
  const allDenied = { notificationsEnabled: false, ignoringBatteryOptimizations: false, exactAlarmsAllowed: false, manufacturer: 'samsung' };
  const allAllowed = { notificationsEnabled: true, ignoringBatteryOptimizations: true, exactAlarmsAllowed: true, manufacturer: 'samsung' };
  assert.deepStrictEqual(setupSteps(allDenied, true), ['notify', 'battery', 'alerts'], '첫 로그인(권한 미허용) → 3단계');
  assert.deepStrictEqual(setupSteps(allAllowed, true), ['alerts'], '첫 로그인(권한 이미 허용) → 기본 알림만');
  assert.deepStrictEqual(setupSteps(allDenied, false), ['notify', 'battery'], '업데이트 기존 사용자 → 빠진 권한만');
  assert.deepStrictEqual(setupSteps(allAllowed, false), [], '업데이트 기존 사용자(권한 충족) → 생략');
  assert.deepStrictEqual(setupSteps(null, true), ['notify', 'battery', 'alerts'], '웹/상태 미확인 첫 로그인 → 3단계');
  assert.deepStrictEqual(setupSteps(null, false), [], '웹 기존 사용자 → 생략');

  assert.strictEqual(sanitizeDialNumber('031-379-0114 (교무팀)'), '031-379-0114');
  assert.strictEqual(sanitizeDialNumber('031-379-0114~5'), '031-379-0114');
  assert.strictEqual(sanitizeDialNumber('031-379-0114, 0115'), '031-379-0114');
  assert.strictEqual(sanitizeDialNumber('*123#031-379-0114'), '123031-379-0114');
  assert.strictEqual(sanitizeDialNumber('javascript:alert(1)'), '');
  console.log('  -> U1 setupSteps & phone sanitizer PASSED');
}

console.log('V2 Foundation 6: U2 us_item_flag SQLite persistence...');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v2-flag-'));
  const db = createNodeLocalDb({ dir });
  try {
    const acc = 'b'.repeat(64);
    await setItemFlag(db, acc, ITEM_FLAG_KINDS.todo, 'a1', 'done', true, 1000);
    await setItemFlag(db, acc, ITEM_FLAG_KINDS.todo, 'a2', 'hidden', true, 1001);
    let flags = await getItemFlags(db, acc, ITEM_FLAG_KINDS.todo);
    assert.deepStrictEqual(flags, { done: ['a1'], hidden: ['a2'] });
    await setItemFlag(db, acc, ITEM_FLAG_KINDS.todo, 'a1', 'done', false, 1002);
    flags = await getItemFlags(db, acc, ITEM_FLAG_KINDS.todo);
    assert.deepStrictEqual(flags, { done: [], hidden: ['a2'] });
  } finally {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('  -> U2 us_item_flag persistence PASSED');
}

console.log('V2 Foundation 7: U4 us_course_link SQLite persistence...');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v2-link-'));
  const db = createNodeLocalDb({ dir });
  try {
    const acc = 'c'.repeat(64);
    await setCourseLink(db, acc, 'hsctis', '자료구조', 'C101', 1000);
    await setCourseLink(db, acc, 'hsctis', '알고리즘', 'C202', 1001);
    let links = await getCourseLinks(db, acc, 'hsctis');
    assert.deepStrictEqual(
      Object.fromEntries(links.map(l => [l.externalId, l.courseId])),
      { 자료구조: 'C101', 알고리즘: 'C202' },
    );
    await setCourseLink(db, acc, 'hsctis', '자료구조', 'C102', 1002);
    await deleteCourseLink(db, acc, 'hsctis', '알고리즘');
    links = await getCourseLinks(db, acc, 'hsctis');
    assert.deepStrictEqual(
      Object.fromEntries(links.map(l => [l.externalId, l.courseId])),
      { 자료구조: 'C102' },
    );
  } finally {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('  -> U4 us_course_link persistence PASSED');
}

console.log('V2 Foundation 8: Security hardening regression (M-1, M-3, M-4, L-3)...');
{
  // M-1: openExternal 단일 관문 (http/https 외 스킴 및 localhost 차단)
  assert.strictEqual(sanitizeExternalUrl('https://www.hs.ac.kr/kor/index.do'), 'https://www.hs.ac.kr/kor/index.do');
  assert.strictEqual(sanitizeExternalUrl('http://example.com/a'), 'http://example.com/a');
  assert.strictEqual(sanitizeExternalUrl('javascript:alert(1)'), '');
  assert.strictEqual(sanitizeExternalUrl('java\tscript:alert(1)'), '');
  assert.strictEqual(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.strictEqual(sanitizeExternalUrl('blob:https://localhost/abc'), '');
  assert.strictEqual(sanitizeExternalUrl('intent:#Intent;end'), '');
  assert.strictEqual(sanitizeExternalUrl('https://localhost/admin'), '');
  assert.strictEqual(sanitizeExternalUrl('http://127.0.0.1:3000/'), '');
  assert.strictEqual(sanitizeExternalUrl('https://sub.localhost/'), '');

  // M-1: noticeViewUrl extUrl/비-K2Web 위험 스킴 폴백 차단 + 학교 호스트 검증
  assert.strictEqual(noticeViewUrl({ boardId: '24', artclNo: '1', extUrl: 'javascript:alert(1)' }), '');
  assert.strictEqual(noticeViewUrl({ boardId: '24', artclNo: '1', extUrl: 'https://news.example.com/1' }), 'https://news.example.com/1');
  assert.strictEqual(noticeViewUrl({ boardId: 'sw/notice', artclNo: '1', url: 'javascript:alert(1)' }), '');
  assert.strictEqual(isAllowedSchoolHost('https://hslib.hs.ac.kr/sb/default_notice_list.mir'), true);
  assert.strictEqual(isAllowedSchoolHost('https://hs.ac.kr/'), true);
  assert.strictEqual(isAllowedSchoolHost('https://evil-hs.ac.kr.attacker.com/'), false);
  assert.strictEqual(isAllowedSchoolHost('javascript:alert(1)'), false);

  // M-1: GitHub 릴리스 URL 도메인 검증
  assert.strictEqual(isSafeReleaseUrl('https://github.com/xyzw0128-debug/hanshin-campus-app/releases/tag/v2.0.0'), true);
  assert.strictEqual(isSafeReleaseUrl('https://evil.com/xyzw0128-debug/hanshin-campus-app/releases'), false);
  assert.strictEqual(isSafeReleaseUrl('javascript:alert(1)'), false);

  // M-3: redactSensitive 강화 (특수문자 포함 비밀번호·학번/아이디·Cookie·역순 access_token)
  const maskedPw = redactSensitive('{"userPw":"p@ss,word;with space&1","userId":"202612345","studentNo":"202612345"}');
  assert(!maskedPw.includes('p@ss'), 'quoted password prefix leaked');
  assert(!maskedPw.includes('space&1'), 'quoted password suffix leaked');
  assert(!maskedPw.includes('202612345'), 'studentNo/userId leaked');
  const maskedCookie = redactSensitive('Set-Cookie: JSESSIONID=SECRET123; WMONID=W999; Path=/');
  assert(!maskedCookie.includes('SECRET123'), 'JSESSIONID leaked');
  assert(!maskedCookie.includes('W999'), 'WMONID leaked');
  const maskedToken1 = redactSensitive("<input name='access_token' value='TOK_ABC_123' />");
  const maskedToken2 = redactSensitive('<input value="TOK_XYZ_789" name="access_token" />');
  assert(!maskedToken1.includes('TOK_ABC_123'), 'single-quote access_token leaked');
  assert(!maskedToken2.includes('TOK_XYZ_789'), 'reversed-attr access_token leaked');

  // M-4: 프로덕션 index.html CSP에 unsafe-inline(script-src) 및 localhost 미포함 확인
  const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const cspMatch = indexHtml.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert(cspMatch, 'index.html CSP meta missing');
  const csp = cspMatch[1];
  assert(!csp.includes('localhost'), 'production CSP must not include localhost');
  assert(/script-src\s+'self'\s+capacitor:;/.test(csp), 'script-src must not allow unsafe-inline');
  assert(csp.includes("object-src 'none'"), 'object-src none required');
  assert(csp.includes("base-uri 'self'"), 'base-uri self required');

  // L-3: 캠퍼스 앱 패키지 화이트리스트
  assert.strictEqual(isValidCampusPackage('kr.ac.hanshin.attendance'), true);
  assert.strictEqual(isValidCampusPackage('liberty.hslib'), true);
  assert.strictEqual(isValidCampusPackage('com.evil.app'), false);
  assert.strictEqual(isValidCampusPackage('kr.ac.hanshin.attendance;S.foo=bar'), false);
  assert(buildIntentUri('kr.ac.hanshin.attendance').startsWith('intent:#Intent;package=kr.ac.hanshin.attendance;'));
  assert.throws(() => buildIntentUri('com.evil.app'));

  console.log('  -> Security hardening regression PASSED');
}

// 앱 안 업데이트: 릴리스 응답 읽기, 상태별 문구·버튼, 새 버전 알림으로 열기
{
  const base = 'https://github.com/xyzw0128-debug/hanshin-campus-app/releases';
  const sha = 'a'.repeat(64);
  const apk = {
    name: 'lms-notifier-v2.1.0.apk',
    state: 'uploaded',
    size: 2767703,
    digest: `sha256:${sha}`,
    browser_download_url: `${base}/download/v2.1.0/lms-notifier-v2.1.0.apk`,
  };
  const release = (assets, extra = {}) => ({ tag_name: 'v2.1.0', html_url: `${base}/tag/v2.1.0`, draft: false, prerelease: false, assets, ...extra });

  assert.deepStrictEqual(parseRelease(release([{ name: 'notes.txt' }, apk])), {
    version: '2.1.0',
    url: `${base}/tag/v2.1.0`,
    apk: { url: apk.browser_download_url, size: apk.size, sha256: sha },
  });
  // 확인할 수 없는 파일은 앱 안에서 받지 않고 릴리스 페이지로 보냄
  for (const bad of [
    { ...apk, digest: null },
    { ...apk, digest: 'sha256:1234' },
    { ...apk, state: 'starter' },
    { ...apk, size: 0 },
    { ...apk, name: 'app-release.aab' },
    { ...apk, browser_download_url: 'https://example.com/a.apk' },
  ]) {
    const info = parseRelease(release([bad]));
    assert.strictEqual(info.version, '2.1.0');
    assert.strictEqual(info.apk, undefined);
  }
  assert.strictEqual(parseRelease(release(undefined)).apk, undefined);
  assert.strictEqual(parseRelease(release([apk], { html_url: 'https://example.com' })).url, RELEASES_PAGE);
  assert.strictEqual(parseRelease(release([apk], { draft: true })), null);
  assert.strictEqual(parseRelease(release([apk], { prerelease: true })), null);
  assert.strictEqual(parseRelease({ message: 'rate limited' }), null);

  const view = (phase, { percent = 0, manufacturer = '', inApp = true } = {}) => updateView('2.1.0', '2.0.1', { phase, percent, manufacturer }, inApp);
  assert.strictEqual(view('idle').action.kind, 'start');
  assert.strictEqual(view('idle', { inApp: false }).action.kind, 'page');
  assert(view('idle').title.includes('v2.1.0') && view('idle').body.includes('v2.0.1'));
  assert.strictEqual(view('permission').action.kind, 'permission');
  assert(view('download', { percent: 42 }).title.includes('42%'));
  // 받거나 설치하는 중에는 버튼도 닫기도 없음. 확인 창을 놓쳤으면 다시 열 수 있어야 함
  for (const p of ['download', 'install']) assert(view(p).busy && view(p).action === null, p);
  assert(!view('confirm').busy && view('confirm').action.kind === 'start');
  for (const p of ['cancelled', 'blocked', 'storage', 'network', 'failed']) assert.strictEqual(view(p).action.kind, 'start', p);
  assert.strictEqual(view('conflict').action.kind, 'page');
  // 릴리스 페이지 링크는 처음과 실패했을 때만 (권한·확인 창 단계에서는 할 일 하나만)
  for (const p of ['idle', 'cancelled', 'blocked', 'storage', 'network', 'failed']) assert(view(p).pageLink, p);
  for (const p of ['permission', 'download', 'install', 'confirm', 'conflict']) assert.strictEqual(view(p).pageLink, null, p);
  assert(view('blocked', { manufacturer: 'samsung' }).body.includes('보안 위험 자동 차단'));
  assert(!view('blocked', { manufacturer: 'Google' }).body.includes('자동 차단'));

  assert.deepStrictEqual(resolveV2OpenTarget('update'), { view: { tab: 'today' }, sub: { kind: 'update' } });
  console.log('  -> In-app update PASSED');
}
