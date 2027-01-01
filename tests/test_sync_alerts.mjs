// 동기화 알림 회귀 테스트: 실제 useLmsSync.performSync를 가짜 LMS 서버와 실제 SQLite(node:sqlite)에 연결해 돌린다.
//  새 강의 알림(앱이 아직 안 열린 강의를 먼저 받아도 열리면 워커가 한 번 알림), 마감 지난 과제, 첫 동기화 일부 실패 뒤 알림 폭탄, 포털 공지 갱신.
// 훅이 import.meta.env와 React를 쓰므로 esbuild(vite에 포함)로 묶어 불러온다. 학교 서버 접속 없음. 실행: node tests/test_sync_alerts.mjs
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

// ---------- 앱 코드 묶기 ----------
const outfile = path.join(tmp, 'app.cjs');
await build({
  stdin: {
    contents: `
      export { useLmsSync } from './src/hooks/useLmsSync';
      export { LmsScraperService } from './src/services/lmsScraper';
      export { NotificationService } from './src/services/notifications';
      export { createNodeLocalDb } from './src/db/nodeDriver';
      export { accountScopeFor } from './src/db/types';
      export { renderToString } from 'react-dom/server';
      export { createElement } from 'react';`,
    resolveDir: ROOT,
    loader: 'ts',
  },
  outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'error',
  define: { 'import.meta.env': '{"DEV":true}', 'import.meta.url': '""' },
});
const storage = new Map();
globalThis.localStorage = {
  getItem: k => storage.get(k) ?? null,
  setItem: (k, v) => void storage.set(k, String(v)),
  removeItem: k => void storage.delete(k),
};
const app = createRequire(import.meta.url)(outfile);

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

const SCHEDULE_HTML = '<dl><dt><span>03-02</span></dt><dd>1학기 개강일</dd></dl>';
const lms = {};
const resetLms = () => Object.assign(lms, { session: true, all: [], proceedable: [], complete: [], portal: [], todoFail: false, portalFail: false, coursesFail: false, logins: 0 });
function respond(url, method, data) {
  if (url.includes('getSessionInfo')) return lms.session ? { data: { user_no: 'TESTNO', user_name: '테스트' } } : '<html>login</html>';
  if (url.includes('/oauth2/authoriza.do')) return lms.logins++, { error: '0000', code: 'c' };
  if (url.includes('/oauth2/token2.do')) return '<input name="access_token" value="t">';
  if (url.startsWith('https://sso2.hs.ac.kr')) return '<input id="loginIp" value="127.0.0.1">';
  if (url.includes('/main/MainView.dunet')) {
    if (method === 'POST') lms.session = true;
    if (lms.portalFail) throw new Error('network');
    return `<div class="learn_pds">${lms.portal
      .map(([no, title]) => `<li><a class="boardlist" id="board14_${no}">${title}</a><span class="date">2026.12.20</span></li>`)
      .join('')}</div>`;
  }
  if (lms.coursesFail && url.includes('doListView')) throw new Error('network');
  if (url.includes('doListView')) return 'myCourseList.push({"course_id":"C1","class_no":"01","course_nm":"과목1","prof_nm":"p"});';
  if (url.includes('doTodoList')) {
    if (lms.todoFail) throw new Error('network');
    return pop(lms[new URLSearchParams(data).get('to_do_type')]);
  }
  if (url.includes('yearSchdul') && lms.schedule) return lms.schedule;
  throw new Error('offline');
}

const db = app.createNodeLocalDb({ dir: path.join(tmp, 'db'), migrationsDir: path.join(ROOT, 'src/db/migrations') });
let inFlight = 0;
let lastDone = 0;
globalThis.fetch = async (url, init) => {
  inFlight++;
  try {
    const body = JSON.parse(init.body);
    const ok = o => ({ ok: true, status: 200, json: async () => o });
    if (url === '/api/localdb') {
      const { account, sql, params, statements, since } = body.args;
      if (body.method === 'query') return ok({ result: await db.query(account, sql, params) });
      if (body.method === 'batch') return ok({ result: await db.batch(account, statements) });
      if (body.method === 'changes') return ok({ result: await db.changes(since) });
      throw new Error(`안 쓰는 호출: ${body.method}`);
    }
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
/** 동기화가 기다리지 않고 이어 하는 일(발송 선점·본 것 기록·DB 쓰기)이 끝날 때까지 */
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
let users = 0;
function newDevice() {
  resetLms();
  const userId = `synctester${++users}`;
  const config = { userId, userPw: 'pw', schoolBoardAlerts: [], schoolBoardSubscribed: [] };
  let state = { courses: [], assignments: [], lectures: [], notices: [], materials: [], readNoticeIds: [], seenItemKeys: [], profile: {} };
  const stateRef = { current: state };
  const setState = s => void (state = typeof s === 'function' ? s(state) : s);
  let performSync;
  const noop = () => undefined;
  /** 앱 다시 켬: 화면 상태의 seenItemKeys는 비고(appStateDb) 장부만 남는다 */
  const open = () => {
    state = { ...state, seenItemKeys: [] };
    stateRef.current = state;
    app.renderToString(app.createElement(() => {
      performSync = app.useLmsSync(config, stateRef, setState, noop, noop, noop, noop, () => ({ userId, loggedIn: true, epoch: 1 })).performSync;
      return null;
    }));
  };
  open();
  return {
    userId,
    open,
    notices: () => state.notices.map(n => n.title),
    state: () => state,
    /** App이 다른 동기화 결과를 저장하는 방식: 최신 값 위에 얹고 stateRef와 state를 함께 바꿈 */
    store(patch) {
      const next = { ...stateRef.current, ...patch };
      stateRef.current = next;
      setState(next);
    },
    /** performSync가 돌려준 값: 로그인 직후 안내 화면이 첫 동기화 성공·실패를 이 값으로 표시 */
    async syncResult(options) {
      const ok = await performSync(config, state, options);
      await settle();
      return ok;
    },
    /** 이번 동기화에서 앱이 보낸 알림들 */
    async sync(options = { silent: true }) {
      const before = sent.length;
      await performSync(config, state, options);
      await settle();
      return sent.slice(before);
    },
  };
}

// ---------- 워커: BackgroundSyncWorker와 같은 순서, 이름과 SQL은 LedgerDb.java에서 꺼냄 ----------
const J = {};
const ledgerJava = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/kr/ac/hs/lmsnotifier/LedgerDb.java'), 'utf8');
for (const m of ledgerJava.matchAll(/static final String (\w+)\s*=\s*((?:"(?:[^"\\]|\\.)*"\s*\+?\s*)+);/g)) {
  J[m[1]] = [...m[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(x => JSON.parse(`"${x[1]}"`)).join('');
}
async function claimNew(account, kind, items) {
  const now = Date.now();
  const seeded = (await db.query(account, J.SQL_META_GET, [J.META_SEEDED_PREFIX + kind])).length > 0;
  const seen = new Set((await db.query(account, J.SQL_SEEN_KEYS, [kind])).map(r => r.item_key));
  const claimed = [];
  for (const it of items) {
    if (!seeded || seen.has(it.id)) continue;
    const r = await db.batch(account, [{ sql: J.SQL_CLAIM_NOTIFICATION, params: [`new:${kind}:${it.id}`, kind, 'ch', now, J.SENT_BY_WORKER] }]);
    if (r.changes === 1) claimed.push(it.title);
  }
  await db.batch(account, [
    ...items.flatMap(it => [{ sql: J.SQL_SEEN_INSERT, params: [kind, it.id, now, now] }, { sql: J.SQL_SEEN_TOUCH, params: [now, kind, it.id] }]),
    { sql: J.SQL_META_PUT, params: [J.META_SEEDED_PREFIX + kind, String(now)] },
  ]);
  return claimed;
}
/** 백그라운드 확인 한 번: 진행 중 목록(proceedable)만 보고 알린 항목들을 돌려준다 */
async function runWorker(device) {
  const account = await app.accountScopeFor(device.userId);
  const r = app.LmsScraperService.parseTodoListHtml(pop(lms.proceedable));
  return [...(await claimNew(account, J.KIND_TODO, [...r.assignments, ...r.quizzes])), ...(await claimNew(account, J.KIND_LECTURE, r.lectures))];
}

const realWarn = console.warn;
console.warn = () => undefined; // 일부러 낸 실패(학교 홈페이지·공지 본문 등)의 경고는 가림
try {
  console.log('동기화 알림 회귀 테스트');

  await test('새 강의: 앱이 열리기 전에 먼저 받았어도, 열리면 백그라운드에서 한 번 알림', async () => {
    const d = newDevice();
    const w14 = lecture('w14', '14주차 강의', 3);
    const w15 = lecture('w15', '15주차 강의', 10);
    lms.all = [w14, w15]; // 15주차는 등록됐지만 아직 열리지 않음
    lms.proceedable = [w14];
    assert.deepStrictEqual(await d.sync(), []);
    assert.deepStrictEqual(await runWorker(d), [], '첫 확인은 이미 열린 강의를 기록만');
    lms.proceedable = [w14, w15];
    await d.sync(); // 열린 뒤 앱이 먼저 봐도
    assert.deepStrictEqual(await runWorker(d), ['15주차 강의 (0%)']);
    await d.sync();
    assert.deepStrictEqual(await runWorker(d), [], '같은 강의는 다시 알리지 않음');
  });

  await test('새 강의: 2.0.0이 lms_todo에 적어 둔 강의도 업데이트 뒤 열리면 알림, 업데이트 직후 몰아서 알리지 않음', async () => {
    const d = newDevice();
    const account = await app.accountScopeFor(d.userId);
    const [open, later] = [lecture('w1', '1주차', 3), lecture('w2', '2주차', 9)];
    const ids = app.LmsScraperService.parseTodoListHtml(pop([open, later])).lectures.map(l => l.id);
    await db.batch(account, [
      ...ids.map(id => ({ sql: J.SQL_SEEN_INSERT, params: [J.KIND_TODO, id, 1, 1] })),
      { sql: J.SQL_META_PUT, params: [J.META_SEEDED_PREFIX + J.KIND_TODO, '1'] },
    ]);
    lms.proceedable = [open];
    assert.deepStrictEqual(await runWorker(d), []);
    lms.proceedable = [open, later];
    assert.deepStrictEqual(await runWorker(d), ['2주차 (0%)']);
  });

  await test('새 과제: 마감 지난 과제·퀴즈는 알리지 않고, 마감 전이거나 마감이 없으면 알림', async () => {
    const d = newDevice();
    lms.all = [homework('h0', '기존 과제', 5)];
    assert.deepStrictEqual(await d.sync(), []);
    lms.all.push(homework('h1', '끝난 과제', -2), quiz('q1', '끝난 퀴즈', -1));
    assert.deepStrictEqual(await d.sync(), []);
    lms.all.push(homework('h2', '새 과제', 5));
    const [alert, ...rest] = await d.sync();
    assert.ok(alert?.includes('새 과제 등록') && alert.includes('새 과제\n기한'), alert);
    assert.deepStrictEqual(rest, []);
    lms.all.push(homework('h3', '마감 없는 과제', null));
    assert.strictEqual((await d.sync()).length, 1);
    lms.proceedable = [homework('h2', '새 과제', 5)];
    assert.deepStrictEqual(await runWorker(d), [], '앱이 알린 과제는 워커가 다시 알리지 않음');
  });

  await test('첫 동기화에서 할 일만 실패: 다음에 받은 기존 과제·과목 공지를 새것으로 알리지 않음', async () => {
    const d = newDevice();
    lms.portal = [['1', '포털 공지 A']];
    lms.all = [homework('h1', '기존 과제', 5), notice('n1', '기존 공지')];
    lms.todoFail = true;
    assert.deepStrictEqual(await d.sync(), []);
    d.open(); // 앱을 다시 켜도 같음
    lms.todoFail = false;
    assert.deepStrictEqual(await d.sync(), []);
    lms.all.push(homework('h2', '진짜 새 과제', 5));
    assert.strictEqual((await d.sync()).length, 1);
  });

  await test('첫 동기화에서 포털 공지만 실패: 다음에 받은 기존 포털 공지를 새것으로 알리지 않음', async () => {
    const d = newDevice();
    lms.portal = [['1', '포털 공지 A'], ['2', '포털 공지 B']];
    lms.all = [homework('h1', '기존 과제', 5), notice('n1', '기존 공지')];
    lms.portalFail = true;
    assert.deepStrictEqual(await d.sync(), []);
    lms.portalFail = false;
    assert.deepStrictEqual(await d.sync(), []);
    lms.portal.push(['3', '포털 공지 C']);
    assert.strictEqual((await d.sync()).length, 1);
  });

  await test('첫 동기화가 빈 목록(학기 초): 앱을 다시 켠 뒤에도 처음 올라온 과제·과목 공지를 알림', async () => {
    const d = newDevice();
    assert.deepStrictEqual(await d.sync(), []);
    d.open();
    lms.all = [homework('h1', '첫 과제', 5), notice('n1', '첫 공지')];
    const alerts = await d.sync();
    assert.strictEqual(alerts.length, 2, alerts.join(' / '));
  });

  await test('포털 공지: 로그인한 뒤에도 동기화할 때마다 새로 받음 (추가 로그인 없음)', async () => {
    const d = newDevice();
    lms.session = false;
    lms.portal = [['1', '포털 공지 A']];
    await d.sync({ silent: false, forceLogin: true });
    assert.deepStrictEqual(d.notices(), ['포털 공지 A']);
    lms.portal.push(['2', '포털 공지 B']);
    await d.sync();
    assert.deepStrictEqual(d.notices().sort(), ['포털 공지 A', '포털 공지 B']);
    lms.portal = [['2', '포털 공지 B'], ['3', '포털 공지 C']];
    await d.sync({ silent: false });
    assert.deepStrictEqual(d.notices().sort(), ['포털 공지 B', '포털 공지 C']);
    assert.strictEqual(lms.logins, 1, 'SSO 로그인을 늘리지 않음 (PC 세션 보호)');
  });

  await test('동기화 결과: 목록을 반영했으면 true, 조회에 실패하면 false (로그인 직후 안내 화면 표시)', async () => {
    const d = newDevice();
    const realError = console.error;
    console.error = () => undefined; // 일부러 낸 실패
    try {
      lms.coursesFail = true;
      assert.strictEqual(await d.syncResult(), false);
      lms.coursesFail = false;
      assert.strictEqual(await d.syncResult(), true);
    } finally {
      console.error = realError;
    }
  });

  await test('동시에 받기: LMS가 끝나면 학교 공지를 기다리지 않고 돌아오고, 그사이 저장된 학사 정보를 학교 공지가 지우지 않음', async () => {
    const d = newDevice();
    lms.schedule = SCHEDULE_HTML;
    let homepage;
    const ok = await d.syncResult({ silent: true, forceHomepage: true, quietDone: true, onHomepage: task => {
      homepage = task;
      // 학교 공지를 받는 중에 종합정보가 먼저 끝나 저장됨 (화면은 아직 다시 그려지지 않음)
      queueMicrotask(() => d.store({ academicData: { lastUpdated: 'mid' } }));
    } });
    assert.strictEqual(ok, true);
    assert.strictEqual(await homepage, true);
    assert.strictEqual(d.state().academicData?.lastUpdated, 'mid', '학사 정보가 남아 있음');
    assert.ok(Object.values(d.state().homepage?.schedules || {}).flat().length > 0, '학사일정도 저장됨');
    // 학교 홈페이지가 모두 실패하면 false (전체 동기화가 못 받은 항목으로 알림)
    lms.schedule = '';
    await d.syncResult({ silent: true, forceHomepage: true, onHomepage: task => (homepage = task) });
    assert.strictEqual(await homepage, false);
    assert.ok(Object.values(d.state().homepage.schedules).flat().length > 0, '실패해도 이전 일정 유지');
  });

  await test('본문 없는 공지: 한 번 확인하면 다시 받지 않고, 엉뚱한 글이 오면 다음에 다시 시도', async () => {
    const d = newDevice();
    lms.portal = [['71', '포스터 공지'], ['72', '다른 글이 오는 공지'], ['73', '글자 공지']];
    const real = app.LmsScraperService.getBoardItemDetail;
    const asked = [];
    const empty = { author: '', date: '', body: '', attachments: [], attachmentLinks: [] };
    app.LmsScraperService.getBoardItemDetail = async (_c, _n, _b, no) => {
      asked.push(no);
      if (no === '71') return { ...empty, title: '포스터 공지' };
      if (no === '72') return { ...empty, title: '오류 안내' };
      return { ...empty, title: '글자 공지', body: '본문입니다' };
    };
    try {
      await d.sync();
      assert.deepStrictEqual(asked.sort(), ['71', '72', '73']);
      asked.length = 0;
      await d.sync();
      assert.deepStrictEqual(asked, ['72']);
      const rows = await db.query(await app.accountScopeFor(d.userId), 'SELECT raw_json FROM rc_course_notice', []);
      assert.strictEqual(rows.filter(r => JSON.parse(r.raw_json).noTextBody).length, 1, '앱을 다시 켜도 기억');
    } finally {
      app.LmsScraperService.getBoardItemDetail = real;
    }
  });

  console.log(`동기화 알림 회귀 테스트 ${passed}건 통과`);
} finally {
  console.warn = realWarn;
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
