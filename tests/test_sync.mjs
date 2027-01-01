// 동기화 회귀 테스트: 실제 useLmsSync.performSync를 가짜 LMS 서버에 연결해 돌린다 (학교 서버 접속 없음).
// 훅이 import.meta.env와 React를 쓰므로 esbuild(vite에 포함)로 묶어 불러온다. 실행: node tests/test_sync.mjs
import assert from 'assert';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-sync-'));
const DAY = 24 * 60 * 60 * 1000;

let passed = 0;
const failed = [];
async function test(name, fn) {
  try {
    syncErrors = [];
    await fn();
    assert.deepStrictEqual(syncErrors, [], '동기화가 중간에 실패함');
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed.push(name);
    console.error(`  ✗ ${name}\n    ${String(e.message).split('\n').slice(0, 6).join('\n    ')}`);
  }
}

// ---------- 앱 코드 묶기 ----------
// 웹에서는 아무 일도 안 하는 워커 브리지를, 넘긴 값을 볼 수 있게 바꿔 끼운다
const bridge = { marked: [], seen: [] };
globalThis.__bridge = bridge;
const spyBridge = {
  name: 'spy-bridge',
  setup(b) {
    b.onLoad({ filter: /services[\\/]backgroundSync\.ts$/ }, args => {
      const src = fs.readFileSync(args.path, 'utf8');
      const out = src
        .replace('async markItemsSeen() {}', 'async markItemsSeen(o: any) { (globalThis as any).__bridge.marked.push(o.ids); }')
        .replace(/async getSeenItems\(\) \{[^}]*\{[^}]*\}[^}]*\}/, 'async getSeenItems() { return { ids: (globalThis as any).__bridge.seen }; }');
      assert.ok(out.includes('__bridge.marked') && out.includes('__bridge.seen'), 'backgroundSync.ts의 웹 구현이 바뀌어 테스트를 맞춰야 함');
      return { contents: out, loader: 'ts' };
    });
  },
};
const outfile = path.join(tmp, 'app.cjs');
await build({
  stdin: {
    contents: `
      export { useLmsSync } from './src/hooks/useLmsSync';
      export { NotificationService } from './src/services/notifications';
      export { syncHomepage } from './src/services/homepageScraper';
      export { HttpClient } from './src/services/httpClient';
      export { checkForUpdate, CURRENT_VERSION } from './src/services/updateCheck';
      export { renderToString } from 'react-dom/server';
      export { createElement } from 'react';`,
    resolveDir: ROOT,
    loader: 'ts',
  },
  outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'error', plugins: [spyBridge],
  define: { 'import.meta.env': '{"DEV":true}', 'import.meta.url': '""' },
});
const storage = new Map();
globalThis.localStorage = {
  getItem: k => storage.get(k) ?? null,
  setItem: (k, v) => void storage.set(k, String(v)),
  removeItem: k => void storage.delete(k),
};
const app = createRequire(import.meta.url)(outfile);
globalThis.window = { localStorage: globalThis.localStorage }; // Preferences 웹 구현이 씀

// ---------- 가짜 LMS ----------
const p2 = n => String(n).padStart(2, '0');
const stamp = ms => {
  const d = new Date(ms);
  return `${d.getFullYear()}.${p2(d.getMonth() + 1)}.${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:00`;
};
const li = (tab, id, title, date) =>
  `<li class="tab ${tab}"><a href="javascript:fnGoContent('x','C1','01','${id}');"><span class="subject">${title}</span><span class="lec_name">과목1</span><div class="date"><span>${date}</span></div></a></li>`;
const due = days => (days === null ? '' : `(종료시한 : ${stamp(Date.now() + days * DAY)})`);
const lecture = (id, title, days) => li('tab2', id, `${title} (0%)`, due(days));
const homework = (id, title, days) => li('tab5', id, title, due(days));
const quiz = (id, title, days) => li('tab7', id, title, due(days));
const notice = (id, title) => li('tab9', id, title, '(등록일 : 2026.12.20)');
const pop = items => `<div class="todolist_pop"><ul>${items.join('')}</ul></div>`;

const boardPage = (title, body) => `<h3>${title}</h3><div class="board_cont">${body}</div>`;

const lms = {};
const resetLms = () =>
  Object.assign(lms, { session: true, all: [], complete: [], portal: [], bodies: {}, todoFail: false, portalFail: false, portalPage: null, rawBoard: null, logins: 0, calls: [] });
const count = part => lms.calls.filter(u => u.includes(part)).length;
function respond(url, method, data) {
  lms.calls.push(url);
  if (url.includes('getSessionInfo')) return lms.session ? { data: { user_no: 'TESTNO', user_name: '테스트' } } : '<html>login</html>';
  if (url.includes('/oauth2/authoriza.do')) return lms.logins++, { error: '0000', code: 'c' };
  if (url.includes('/oauth2/token2.do')) return '<input name="access_token" value="t">';
  if (url.startsWith('https://sso2.hs.ac.kr')) return '<input id="loginIp" value="127.0.0.1">';
  if (url.includes('/main/MainView.dunet')) {
    if (method === 'POST') lms.session = true;
    if (lms.portalFail) throw new Error('network');
    if (lms.portalPage) return lms.portalPage;
    return `<div class="learn_pds">${lms.portal
      .map(([no, title]) => `<li><a class="boardlist" id="board14_${no}">${title}</a><span class="date">2026.12.20</span></li>`)
      .join('')}</div>`;
  }
  if (!lms.session) return '<html>login</html>';
  if (url.includes('doListView')) return 'myCourseList.push({"course_id":"C1","class_no":"01","course_nm":"과목1","prof_nm":"p"});';
  if (url.includes('doTodoList')) {
    if (lms.todoFail) throw new Error('network');
    return pop(lms[new URLSearchParams(data).get('to_do_type')]);
  }
  if (url.includes('doSetSessionClassRoom')) return '';
  if (url.includes('BoardItem')) {
    if (lms.rawBoard) return lms.rawBoard;
    const no = new URLSearchParams(data).get('boarditem_no');
    return no in lms.bodies ? boardPage(`공지 ${no}`, lms.bodies[no]) : '<html></html>';
  }
  throw new Error('offline');
}

let inFlight = 0;
let lastDone = 0;
let releases = [];
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://api.github.com/')) {
    return { ok: true, status: 200, json: async () => (String(url).includes('/latest') ? releases[0] : releases) };
  }
  inFlight++;
  try {
    const body = JSON.parse(init.body);
    const ok = o => ({ ok: true, status: 200, json: async () => o });
    try {
      return ok({ data: respond(body.url, body.method, body.data), status: 200, headers: {} });
    } catch (e) {
      return ok({ error: e.message });
    }
  } finally {
    inFlight--;
    lastDone = Date.now();
  }
};
/** 동기화가 기다리지 않고 이어 하는 일(공지 본문·학교 홈페이지)이 끝날 때까지 */
async function settle() {
  lastDone = Date.now();
  const limit = Date.now() + 10_000;
  while (inFlight > 0 || Date.now() - lastDone < 60) {
    assert.ok(Date.now() < limit, '동기화 뒤 작업이 끝나지 않음');
    await new Promise(r => setTimeout(r, 10));
  }
}

// ---------- 앱: 훅에서 performSync만 꺼내 쓴다 ----------
const sent = [];
app.NotificationService.sendLocalNotification = async (title, body) => (sent.push(`${title}\n${body}`), 1);
function newDevice(saved = {}) {
  resetLms();
  storage.clear();
  bridge.marked = [];
  bridge.seen = [];
  const config = { userId: 'synctester', userPw: 'pw', schoolBoardAlerts: [] };
  let state = { lastSyncTime: null, courses: [], assignments: [], lectures: [], notices: [], seenItemKeys: [], sentReminders: {}, ...saved };
  const setState = s => void (state = typeof s === 'function' ? s(state) : s);
  let performSync;
  const noop = () => undefined;
  /** 앱 다시 켬: 저장된 상태(JSON)만 남는다 */
  const open = () => {
    state = JSON.parse(JSON.stringify(state));
    app.renderToString(app.createElement(() => {
      performSync = app.useLmsSync(config, state, setState, noop, noop, noop, noop).performSync;
      return null;
    }));
  };
  open();
  return {
    open,
    state: () => state,
    notices: () => state.notices.map(n => n.title).sort(),
    patch: p => void (state = { ...state, ...p }),
    /** 이번 동기화에서 앱이 보낸 알림들 */
    async sync(options = { silent: true }) {
      const before = sent.length;
      lms.calls = [];
      open(); // 훅이 최신 state를 보게 다시 그림
      await performSync(config, undefined, options);
      await settle();
      return sent.slice(before);
    },
  };
}

const realWarn = console.warn;
const realError = console.error;
let syncErrors = [];
console.warn = () => undefined; // 일부러 낸 실패(학교 홈페이지·공지 본문 등)의 경고는 가림
console.error = (...a) => (a[0] === 'Sync failed' ? syncErrors.push(String(a[1]?.message || a[1])) : realError(...a));
try {
  console.log('동기화 회귀 테스트');

  // ----- 알림 -----
  await test('새 강의: 앱이 받은 강의를 워커에 "본 것"으로 넘기지 않음 (아직 안 열린 강의가 섞여 있음)', async () => {
    const d = newDevice();
    lms.all = [lecture('w15', '15주차 강의', 10), homework('h1', '과제', 5), notice('n1', '공지')];
    await d.sync();
    const ids = bridge.marked.flat();
    assert.ok(ids.some(id => id.includes('_assignment_')) && ids.some(id => id.includes('_board_')), ids.join());
    assert.deepStrictEqual(ids.filter(id => id.includes('_lecture_')), []);
  });

  await test('할 일을 못 받은 동기화는 워커에 첫 확인을 마친 것으로 알리지 않음', async () => {
    const d = newDevice();
    lms.portal = [['1', '포털 공지 A']];
    lms.todoFail = true;
    await d.sync();
    assert.deepStrictEqual(bridge.marked, []);
  });

  await test('새 과제: 마감 지난 과제·퀴즈는 알리지 않고, 마감 전이거나 마감이 없으면 알림', async () => {
    const d = newDevice();
    lms.all = [homework('h0', '기존 과제', 5)];
    assert.deepStrictEqual(await d.sync(), []);
    lms.all.push(homework('h1', '끝난 과제', -2), quiz('q1', '끝난 퀴즈', -1));
    assert.deepStrictEqual(await d.sync(), []);
    lms.all.push(homework('h2', '새 과제', 5));
    const alerts = await d.sync();
    assert.strictEqual(alerts.length, 1);
    assert.ok(alerts[0].includes('새 과제\n기한'), alerts[0]);
    lms.all.push(homework('h3', '마감 없는 과제', null));
    assert.strictEqual((await d.sync()).length, 1);
  });

  await test('첫 동기화에서 할 일만 실패: 다음에 받은 기존 과제·과목 공지를 새것으로 알리지 않음', async () => {
    const d = newDevice();
    lms.portal = [['1', '포털 공지 A']];
    lms.all = [homework('h1', '기존 과제', 5), notice('n1', '기존 공지')];
    lms.todoFail = true;
    assert.deepStrictEqual(await d.sync(), []);
    lms.todoFail = false;
    assert.deepStrictEqual(await d.sync(), []);
    lms.all.push(homework('h2', '진짜 새 과제', 5));
    assert.strictEqual((await d.sync()).length, 1);
  });

  await test('할 일을 계속 못 받는 사이 워커가 기록한 과제가 있어도, 처음 받은 기존 과제를 새것으로 알리지 않음', async () => {
    const d = newDevice();
    lms.portal = [['1', '포털 공지 A']];
    lms.todoFail = true;
    await d.sync();
    bridge.seen = ['C1_assignment_h1']; // 워커는 진행 중인 과제만 봄
    await d.sync();
    lms.todoFail = false;
    lms.all = [homework('h1', '진행 중 과제', 5), homework('h9', '아직 안 열린 기존 과제', 30)];
    assert.deepStrictEqual(await d.sync(), []);
    lms.all.push(homework('h10', '진짜 새 과제', 5));
    assert.strictEqual((await d.sync()).length, 1);
  });

  await test('첫 동기화에서 포털 공지만 실패: 다음에 받은 기존 포털 공지를 새것으로 알리지 않음', async () => {
    const d = newDevice();
    lms.portal = [['1', '포털 공지 A'], ['2', '포털 공지 B']];
    lms.all = [homework('h1', '기존 과제', 5)];
    lms.portalFail = true;
    assert.deepStrictEqual(await d.sync(), []);
    lms.portalFail = false;
    assert.deepStrictEqual(await d.sync(), []);
    lms.portal.push(['3', '포털 공지 C']);
    assert.strictEqual((await d.sync()).length, 1);
  });

  await test('첫 동기화가 빈 목록(학기 초): 그 뒤 처음 올라온 과제·과목 공지를 알림', async () => {
    const d = newDevice();
    assert.deepStrictEqual(await d.sync(), []);
    lms.all = [homework('h1', '첫 과제', 5), notice('n1', '첫 공지')];
    assert.strictEqual((await d.sync()).length, 2);
  });

  await test('1.4.0에서 업데이트: 본 항목 기록을 이어받아 기존 항목은 다시 알리지 않고 새 항목만 알림', async () => {
    const d = newDevice({ seenItemKeys: ['C1_assignment_h1', 'C1_board_7_n1', 'PORTAL_LMS_board_14_1'] });
    lms.portal = [['1', '포털 공지 A']];
    lms.all = [homework('h1', '기존 과제', 5), notice('n1', '기존 공지')];
    assert.deepStrictEqual(await d.sync(), []);
    lms.all.push(homework('h2', '새 과제', 5));
    assert.strictEqual((await d.sync()).length, 1);
  });

  await test('워커가 이미 알린 과제는 앱이 다시 알리지 않음', async () => {
    const d = newDevice();
    lms.all = [homework('h1', '기존 과제', 5)];
    await d.sync();
    lms.all.push(homework('h2', '새 과제', 5));
    bridge.seen = ['C1_assignment_h2'];
    assert.deepStrictEqual(await d.sync(), []);
  });

  // ----- 데이터 유지 -----
  await test('포털 공지: 로그인한 뒤에도 동기화할 때마다 새로 받음 (추가 로그인 없음)', async () => {
    const d = newDevice();
    lms.session = false;
    lms.portal = [['1', '포털 공지 A']];
    await d.sync({ silent: false, forceLogin: true });
    assert.deepStrictEqual(d.notices(), ['포털 공지 A']);
    lms.portal = [['2', '포털 공지 B'], ['3', '포털 공지 C']];
    await d.sync();
    assert.deepStrictEqual(d.notices(), ['포털 공지 B', '포털 공지 C']);
    assert.strictEqual(lms.logins, 1, 'SSO 로그인을 늘리지 않음 (PC 세션 보호)');
  });

  for (const [how, set] of [['요청 실패', () => (lms.portalFail = true)], ['메인 화면이 아닌 응답', () => (lms.portalPage = '<html>error</html>')]]) {
    await test(`포털 공지를 못 받으면(${how}) 이전 공지와 읽음 표시를 지킴`, async () => {
      const d = newDevice();
      lms.portal = [['1', '포털 공지 A'], ['2', '포털 공지 B']];
      lms.all = [notice('n1', '과목 공지')];
      await d.sync();
      d.patch({ readNoticeIds: ['PORTAL_LMS_board_14_1', 'C1_board_7_n1'] });
      set();
      await d.sync();
      assert.deepStrictEqual(d.notices(), ['과목 공지', '포털 공지 A', '포털 공지 B']);
      assert.deepStrictEqual(d.state().readNoticeIds, ['PORTAL_LMS_board_14_1', 'C1_board_7_n1']);
    });
  }

  await test('포털 공지가 정말 없어지면 목록에서도 지움', async () => {
    const d = newDevice();
    lms.portal = [['1', '포털 공지 A']];
    await d.sync();
    lms.portal = [];
    await d.sync();
    assert.deepStrictEqual(d.notices(), []);
  });

  // ----- 요청 줄이기 -----
  await test('세션 확인: 방금 확인했으면 다시 묻지 않고, 아니면 한 번 물음', async () => {
    const d = newDevice();
    await d.sync({ silent: true, sessionVerified: true });
    assert.strictEqual(count('getSessionInfo'), 0);
    await d.sync();
    assert.strictEqual(count('getSessionInfo'), 1);
  });

  await test('세션 확인을 건너뛴 동기화 중 끊김: 방금까지 정상이었으면 다시 로그인하지 않음 (PC 세션 보호)', async () => {
    const d = newDevice();
    lms.all = [homework('h1', '과제', 5)];
    await d.sync(); // 세션 정상 기록
    lms.session = false;
    await d.sync({ silent: true, sessionVerified: true });
    assert.strictEqual(lms.logins, 0);
    assert.strictEqual(d.state().assignments.length, 1);
  });

  await test('그림뿐인 공지: 본문을 한 번만 받고, 그 뒤 다른 공지의 본문을 받음', async () => {
    const d = newDevice();
    lms.portal = [1, 2, 3, 4, 5, 6].map(n => [String(n), `공지 ${n}`]);
    for (const n of [1, 2, 3, 4, 5]) lms.bodies[n] = '<img src="/a.png">';
    lms.bodies[6] = '여섯 번째 공지의 본문입니다';
    await d.sync();
    assert.strictEqual(count('BoardItem'), 5, lms.calls.join('\n'));
    await d.sync();
    assert.strictEqual(count('BoardItem'), 1);
    assert.ok(d.state().notices.find(n => n.title === '공지 6').fullBody.includes('본문입니다'));
    await d.sync();
    assert.strictEqual(count('BoardItem'), 0);
  });

  await test('그림뿐인 과목 공지도 본문을 한 번만 받음', async () => {
    const d = newDevice();
    lms.all = [notice('1', '공지 1')];
    lms.bodies[1] = '<img src="/a.png">';
    await d.sync();
    assert.strictEqual(count('BoardItem'), 1);
    await d.sync();
    assert.strictEqual(count('BoardItem'), 0);
  });

  await test('제목이 짧은 안내 화면이 와도 본문이 없는 공지로 적거나 제목을 바꾸지 않음', async () => {
    const d = newDevice();
    lms.portal = [['1', '[학사] 수강신청 안내']];
    lms.rawBoard = '<h3>안내</h3>';
    await d.sync();
    assert.deepStrictEqual(d.notices(), ['[학사] 수강신청 안내']);
    await d.sync();
    assert.strictEqual(count('BoardItem'), 1);
  });

  await test('로그인 때 받은 메인 화면에 공지가 없으면 다시 받지 않음', async () => {
    const d = newDevice();
    lms.session = false;
    await d.sync({ silent: false, forceLogin: true });
    assert.strictEqual(count('/main/MainView.dunet'), 1, lms.calls.join('\n'));
  });

  await test('공지 본문 대신 다른 화면이 오면 본문이 없는 공지로 적지 않음', async () => {
    const d = newDevice();
    lms.portal = [['1', '공지 1']];
    await d.sync(); // bodies에 없음 → 빈 화면
    await d.sync();
    assert.strictEqual(count('BoardItem'), 1);
  });

  // ----- 학사일정 -----
  await test('학사일정: 빈 화면이 와도 받아 둔 일정을 지우지 않고, 일주일에 한 번만 받음', async () => {
    const original = app.HttpClient.get;
    const years = [];
    let filled = true;
    app.HttpClient.get = async o => {
      if (!o.url.includes('yearSchdul')) throw new Error('offline');
      years.push(o.params.year);
      return { status: 200, data: filled ? '<dl><dt><span>03-02</span></dt><dd>1학기 개강일</dd></dl>' : '<html></html>' };
    };
    const at = (m, d) => new Date(2026, m - 1, d, 10);
    try {
      const first = (await app.syncHomepage(undefined, at(10, 20))).data;
      assert.strictEqual(first.schedules['2026'].length, 1);
      years.length = 0;
      await app.syncHomepage(first, at(10, 26));
      assert.deepStrictEqual(years, [], '일주일이 안 됐으면 받지 않음');
      filled = false;
      const second = (await app.syncHomepage(first, at(10, 28))).data;
      assert.deepStrictEqual(years, ['2026']);
      assert.strictEqual(second.schedules['2026'].length, 1, '빈 화면으로 지우지 않음');
      years.length = 0;
      await app.syncHomepage(second, at(11, 1));
      assert.deepStrictEqual(years, ['2026', '2027'], '받을 연도가 늘면 일주일을 기다리지 않음');
    } finally {
      app.HttpClient.get = original;
    }
  });

  // ----- 업데이트 안내 -----
  await test('업데이트 안내: 1.x 중 가장 높은 정식 버전만 봄 (2.x·시험판 제외)', async () => {
    const rel = (tag_name, extra = {}) => ({ tag_name, html_url: `https://github.com/x/releases/tag/${tag_name}`, draft: false, prerelease: false, ...extra });
    storage.clear();
    storage.set('hs_update_check', JSON.stringify({ checkedAt: Date.now(), latest: { version: '2.0.1', url: 'u' } })); // 1.4.0이 남긴 값
    releases = [rel('v2.0.1'), rel(`v${app.CURRENT_VERSION}`), rel('v1.3.6')];
    assert.strictEqual(await app.checkForUpdate(), null);
    assert.strictEqual(await app.checkForUpdate({ force: true }), null);
    releases = [rel('v2.1.0'), rel('v1.99.0'), rel('v1.100.0'), rel('v1.101.0', { prerelease: true }), rel('v1.102.0', { draft: true }), rel('v10.0.0')];
    assert.deepStrictEqual(await app.checkForUpdate({ force: true }), { version: '1.100.0', url: 'https://github.com/x/releases/tag/v1.100.0' });
  });
} finally {
  console.warn = realWarn;
  console.error = realError;
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${passed}개 통과, ${failed.length}개 실패`);
process.exit(failed.length ? 1 : 0);
