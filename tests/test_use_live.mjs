// DB 재설계 4단계 테스트: useLive 코어(db/liveStore.ts) — React 없이 Node에서.
//  64 LRU 교체, 테이블별 선택 무효화와 '*' 전체 무효화, seq 역순 도착(무효화는 항상, lastSeq는 Math.max),
//  계정 A↔B 캐시 격리, 같은 결과면 알리지 않음, DB 오류 시 'error'(호출하는 쪽 fallback), 늦게 끝난 이전 읽기 버림,
//  앱 복귀 changes(lastSeq) 재동기화, 실제 nodeDriver 변경 이벤트로 v_agenda 갱신.
// 실행: npx tsx tests/test_use_live.mjs
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { LiveStore, LIVE_CACHE_SIZE, liveCacheKey, sameRows } from '../src/db/liveStore.ts';
import { createNodeLocalDb } from '../src/db/nodeDriver.ts';
import { accountScopeFor } from '../src/db/types.ts';
import * as ev from '../src/db/repos/events.ts';
import * as us from '../src/db/repos/userState.ts';
import { shadowUpdateEventAlerts, shadowWriteEvents } from '../src/sync/eventShadow.ts';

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

const flush = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r));
};

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

/** 결과를 테스트가 정하는 가짜 DB. data[account][sql] = rows 또는 Error. deferred면 손으로 끝냄 */
function fakeDb() {
  const listeners = new Set();
  const fake = {
    data: {},
    calls: [],
    deferred: false,
    pending: [],
    changesResult: { seq: 0, tables: [] },
    changesCalls: [],
    query(account, sql, params) {
      fake.calls.push({ account, sql, params });
      const v = fake.data[account]?.[sql];
      const settle = (res, rej) => (v instanceof Error ? rej(v) : res(structuredClone(v ?? [])));
      if (fake.deferred) return new Promise((res, rej) => fake.pending.push({ account, sql, settle: () => settle(res, rej), resolveWith: rows => res(rows) }));
      return new Promise(settle);
    },
    batch: () => Promise.reject(new Error('no')),
    changes(since) {
      fake.changesCalls.push(since);
      return Promise.resolve(fake.changesResult);
    },
    deleteAccount: () => Promise.resolve({ deleted: false }),
    onChange(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    emit(e) {
      for (const l of listeners) l(e);
    },
    get listenerCount() {
      return listeners.size;
    },
    set(account, sql, rows) {
      (fake.data[account] ||= {})[sql] = rows;
    },
  };
  return fake;
}

const spec = (account, key, sql, tables, params = []) => ({ account, key, sql, tables, params });

try {
  await test('sameRows: 행 순서·열·값 비교', async () => {
    assert.ok(sameRows([{ a: 1, b: 'x' }], [{ a: 1, b: 'x' }]));
    assert.ok(!sameRows([{ a: 1 }], [{ a: 2 }]));
    assert.ok(!sameRows([{ a: 1 }], [{ a: 1, b: null }]));
    assert.ok(!sameRows([{ a: 1 }, { a: 2 }], [{ a: 2 }, { a: 1 }]));
    assert.ok(sameRows([], []));
    assert.ok(!sameRows(undefined, []));
    assert.ok(sameRows([{ a: NaN }], [{ a: NaN }]));
  });

  await test('구독하면 읽고, 같은 결과면 알리지 않음 (스냅샷 참조 유지 → 리렌더 없음)', async () => {
    const db = fakeDb();
    const store = new LiveStore(() => db);
    store.attach();
    db.set(A, 'Q1', [{ id: 1 }]);
    const s = spec(A, 'k', 'Q1', ['rc_event']);
    assert.deepStrictEqual(store.getSnapshot(s), { status: 'loading', rows: undefined });
    let n = 0;
    const off = store.subscribe(s, () => n++);
    await flush();
    const snap1 = store.getSnapshot(s);
    assert.deepStrictEqual(snap1, { status: 'ok', rows: [{ id: 1 }] });
    assert.strictEqual(n, 1);
    db.emit({ seq: 1, tables: ['rc_event'], account: A });
    await flush();
    assert.strictEqual(db.calls.length, 2, '다시 읽음');
    assert.strictEqual(n, 1, '같은 결과라 알리지 않음');
    assert.strictEqual(store.getSnapshot(s), snap1, '스냅샷 참조 그대로');
    db.set(A, 'Q1', [{ id: 2 }]);
    db.emit({ seq: 2, tables: ['rc_event'], account: A });
    await flush();
    assert.strictEqual(n, 2);
    assert.deepStrictEqual(store.getSnapshot(s).rows, [{ id: 2 }]);
    off();
  });

  await test('테이블이 겹치는 구독만 다시 읽고, "*"는 모두 다시 읽음', async () => {
    const db = fakeDb();
    const store = new LiveStore(() => db);
    store.attach();
    const s1 = spec(A, 'events', 'QE', ['rc_event']);
    const s2 = spec(A, 'agenda', 'QA', ['rc_todo', 'rc_event', 'us_alert_override', 'us_item_flag']);
    const s3 = spec(A, 'notices', 'QN', ['rc_course_notice']);
    for (const s of [s1, s2, s3]) store.subscribe(s, () => undefined);
    await flush();
    const count = sql => db.calls.filter(c => c.sql === sql).length;
    assert.deepStrictEqual([count('QE'), count('QA'), count('QN')], [1, 1, 1]);
    db.emit({ seq: 1, tables: ['us_alert_override'], account: A });
    await flush();
    assert.deepStrictEqual([count('QE'), count('QA'), count('QN')], [1, 2, 1], 'us_alert_override → agenda만');
    db.emit({ seq: 2, tables: ['rc_event', 'sync_state'], account: A });
    await flush();
    assert.deepStrictEqual([count('QE'), count('QA'), count('QN')], [2, 3, 1]);
    db.emit({ seq: 3, tables: ['lg_seen'], account: A });
    await flush();
    assert.deepStrictEqual([count('QE'), count('QA'), count('QN')], [2, 3, 1], '관계없는 테이블은 무시');
    db.emit({ seq: 4, tables: ['*'], account: A });
    await flush();
    assert.deepStrictEqual([count('QE'), count('QA'), count('QN')], [3, 4, 2], '* → 전부');
  });

  await test('seq 역순 도착: 작은 seq도 무효화는 항상 하고 lastSeq는 Math.max로만 오름', async () => {
    const db = fakeDb();
    const store = new LiveStore(() => db);
    store.attach();
    const s = spec(A, 'k', 'Q', ['rc_event']);
    store.subscribe(s, () => undefined);
    await flush();
    db.emit({ seq: 10, tables: ['rc_todo'], account: A });
    assert.strictEqual(store.lastSeq, 10);
    db.emit({ seq: 7, tables: ['rc_event'], account: A }); // 늦게 도착한 이전 변경
    await flush();
    assert.strictEqual(store.lastSeq, 10, '내려가지 않음');
    assert.strictEqual(db.calls.length, 2, '작은 seq라도 rc_event 무효화를 수행');
    db.emit({ seq: 12, tables: ['rc_event'], account: A });
    assert.strictEqual(store.lastSeq, 12);
    // 앱 복귀: changes(lastSeq)로 놓친 변경 → 겹치면 다시 읽음, 응답 seq가 작아도 lastSeq 유지
    db.changesResult = { seq: 11, tables: ['rc_event'] };
    await store.resync();
    await flush();
    assert.deepStrictEqual(db.changesCalls, [12]);
    assert.strictEqual(store.lastSeq, 12);
    assert.strictEqual(db.calls.length, 4);
    db.changesResult = { seq: 20, tables: ['*'] };
    await store.resync();
    await flush();
    assert.strictEqual(store.lastSeq, 20);
    assert.strictEqual(db.calls.length, 5);
    db.changesResult = { seq: 20, tables: [] };
    await store.resync();
    await flush();
    assert.strictEqual(db.calls.length, 5, '변경 없음 → 다시 읽지 않음');
  });

  await test('계정 A↔B 격리: 캐시 키에 계정, 이벤트는 그 계정 항목만', async () => {
    const db = fakeDb();
    const store = new LiveStore(() => db);
    store.attach();
    db.set(A, 'Q', [{ who: 'A' }]);
    db.set(B, 'Q', [{ who: 'B' }]);
    const sa = spec(A, 'events', 'Q', ['rc_event']);
    const sb = spec(B, 'events', 'Q', ['rc_event']);
    assert.notStrictEqual(liveCacheKey(A, 'events', []), liveCacheKey(B, 'events', []));
    const offA = store.subscribe(sa, () => undefined);
    await flush();
    offA();
    // 계정 전환: B의 첫 스냅샷은 A 값이 아니라 loading
    assert.deepStrictEqual(store.getSnapshot(sb), { status: 'loading', rows: undefined });
    store.subscribe(sb, () => undefined);
    await flush();
    assert.deepStrictEqual(store.getSnapshot(sb).rows, [{ who: 'B' }]);
    assert.deepStrictEqual(store.getSnapshot(sa).rows, [{ who: 'A' }], 'A 캐시는 A 것 그대로');
    const callsB = () => db.calls.filter(c => c.account === B).length;
    const before = callsB();
    db.emit({ seq: 1, tables: ['*'], account: A });
    await flush();
    assert.strictEqual(callsB(), before, 'A 변경은 B를 다시 읽지 않음');
    db.emit({ seq: 2, tables: ['rc_event'], account: B });
    await flush();
    assert.strictEqual(callsB(), before + 1);
    // clearAccount(A): 구독자가 없는 A 캐시만 지우고 B는 유지, 진행 중 읽기 결과도 버림
    db.deferred = true;
    store.subscribe(sa, () => undefined)();
    const pendingA = db.pending.pop();
    store.clearAccount(A);
    assert.strictEqual(store.has(sa), false, 'clearAccount 후 A 엔트리 삭제');
    assert.strictEqual(store.has(sb), true, 'B 엔트리 유지');
    pendingA.resolveWith([{ who: 'STALE_A' }]);
    await flush();
    assert.strictEqual(store.has(sa), false, 'clearAccount 이후 늦게 끝난 A 읽기 결과는 캐시에 들어오지 않음');
  });

  await test(`LRU ${LIVE_CACHE_SIZE}개: 오래 안 쓴 것부터 버리고, 구독 중인 항목은 남김`, async () => {
    assert.strictEqual(LIVE_CACHE_SIZE, 64);
    const db = fakeDb();
    const store = new LiveStore(() => db);
    const pinned = spec(A, 'pinned', 'Q', ['rc_event']);
    store.subscribe(pinned, () => undefined); // 가장 오래됐지만 구독 중
    for (let i = 0; i < 63; i++) store.getSnapshot(spec(A, `k${i}`, 'Q', ['rc_event']));
    assert.strictEqual(store.size, 64);
    store.getSnapshot(spec(A, 'k0', 'Q', ['rc_event'])); // k0을 최근으로
    store.getSnapshot(spec(A, 'k63', 'Q', ['rc_event']));
    assert.strictEqual(store.size, 64);
    assert.ok(store.has(pinned), '구독 중이면 남음');
    assert.ok(store.has(spec(A, 'k0')), '최근에 쓴 k0은 남음');
    assert.ok(!store.has(spec(A, 'k1')), '가장 오래 안 쓴 k1이 빠짐');
    for (let i = 64; i < 200; i++) store.getSnapshot(spec(A, `k${i}`, 'Q', ['rc_event']));
    assert.strictEqual(store.size, 64);
    assert.ok(store.has(pinned));
    // 같은 key라도 params가 다르면 다른 항목
    assert.notStrictEqual(liveCacheKey(A, 'k', [1]), liveCacheKey(A, 'k', [2]));
  });

  await test('늦게 끝난 이전 읽기는 버림 (무효화 뒤 새 읽기 결과가 남음)', async () => {
    const db = fakeDb();
    db.deferred = true;
    const store = new LiveStore(() => db);
    store.attach();
    const s = spec(A, 'k', 'Q', ['rc_event']);
    store.subscribe(s, () => undefined);
    db.emit({ seq: 1, tables: ['rc_event'], account: A });
    assert.strictEqual(db.pending.length, 2);
    db.pending[1].resolveWith([{ v: 'new' }]);
    await flush();
    db.pending[0].resolveWith([{ v: 'old' }]);
    await flush();
    assert.deepStrictEqual(store.getSnapshot(s).rows, [{ v: 'new' }]);
  });

  await test('DB 오류·DB 없음: status error (호출하는 쪽 fallback), 예외를 밖으로 던지지 않음', async () => {
    const db = fakeDb();
    db.set(A, 'Q', new Error('이 환경에는 LocalDb가 없습니다'));
    const store = new LiveStore(() => db);
    let n = 0;
    store.subscribe(spec(A, 'k', 'Q', ['rc_event']), () => n++);
    await flush();
    assert.deepStrictEqual(store.getSnapshot(spec(A, 'k', 'Q', ['rc_event'])), { status: 'error', rows: undefined });
    assert.strictEqual(n, 1);
    // getDb 자체가 던지는 경우 (attach·query·resync 모두)
    const throwing = new LiveStore(() => {
      throw new Error('no db');
    });
    assert.doesNotThrow(() => throwing.attach());
    throwing.subscribe(spec(A, 'k', 'Q', ['x']), () => undefined);
    await flush();
    assert.strictEqual(throwing.getSnapshot(spec(A, 'k', 'Q', ['x'])).status, 'error');
    await throwing.resync();
    // 다시 성공하면 ok로
    db.set(A, 'Q', [{ ok: 1 }]);
    db.emit({ seq: 1, tables: ['rc_event'], account: A });
    store.attach();
    db.emit({ seq: 2, tables: ['rc_event'], account: A });
    await flush();
    assert.strictEqual(store.getSnapshot(spec(A, 'k', 'Q', ['rc_event'])).status, 'ok');
  });

  await test('구독자가 없는 동안 무효화된 항목은 캐시 값을 먼저 보여 주고 다시 구독할 때 새로 읽음', async () => {
    const db = fakeDb();
    const store = new LiveStore(() => db);
    store.attach();
    db.set(A, 'Q', [{ v: 1 }]);
    const s = spec(A, 'k', 'Q', ['rc_event']);
    const off = store.subscribe(s, () => undefined);
    await flush();
    off();
    db.set(A, 'Q', [{ v: 2 }]);
    db.emit({ seq: 1, tables: ['rc_event'], account: A });
    await flush();
    assert.strictEqual(db.calls.length, 1, '구독자가 없으면 바로 읽지 않음');
    assert.deepStrictEqual(store.getSnapshot(s).rows, [{ v: 1 }], '캐시 값을 먼저');
    store.subscribe(s, () => undefined);
    await flush();
    assert.deepStrictEqual(store.getSnapshot(s).rows, [{ v: 2 }]);
  });

  await test('실제 nodeDriver: 일정 물질화·개별 알림·카테고리 변경 이벤트로 v_agenda 구독이 갱신', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-live-'));
    const db = createNodeLocalDb({ dir: tmp, migrationsDir: MIGRATIONS });
    try {
      const acc = await accountScopeFor('tester01');
      const store = new LiveStore(() => db);
      store.attach();
      const agenda = spec(acc, 'agenda:events', ev.AGENDA_EVENTS_SQL, ev.AGENDA_TABLES);
      let n = 0;
      store.subscribe(agenda, () => n++);
      await flush(10);
      assert.deepStrictEqual(store.getSnapshot(agenda), { status: 'ok', rows: [] });
      const homepage = { schedules: { 2099: [{ id: 'e1', title: '휴학 신청', startDate: '2099-03-01', endDate: '2099-03-05', rawDate: '' }] }, notices: {}, lastSeenArtclNo: {} };
      await shadowWriteEvents('tester01', { homepage, scheduleAlertCategories: [], nowMs: 0 }, { db });
      await flush(10);
      const on = () => store.getSnapshot(agenda).rows.map(r => [r.src_id, r.alert_on]);
      assert.deepStrictEqual(on(), [['e1', 0]]);
      await shadowUpdateEventAlerts('tester01', ['record'], { db });
      await flush(10);
      assert.deepStrictEqual(on(), [['e1', 1]], '카테고리 → rc_event.alert_on');
      await us.setScheduleAlertOverride(db, acc, 'hp_schedule_e1', false, 1);
      await flush(10);
      assert.deepStrictEqual(on(), [['e1', 0]], '개별 설정 → us_alert_override');
      const before = n;
      await shadowWriteEvents('tester01', { homepage, scheduleAlertCategories: ['record'], nowMs: 0 }, { db }); // 같은 결과 → 행 값 그대로
      await flush(10);
      assert.strictEqual(n, before, '결과가 같으면 알리지 않음');
      assert.ok(store.lastSeq > 0);
    } finally {
      db.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test('N1 clearAccount: 구독 중인 항목은 loading으로 되돌려 남기고, 이후 이벤트로 다시 읽음', async () => {
    const db = fakeDb();
    const store = new LiveStore(() => db);
    store.attach();
    db.set(A, 'Q', [{ v: 1 }]);
    const live = spec(A, 'live', 'Q', ['rc_event']);
    const idle = spec(A, 'idle', 'Q', ['rc_event']);
    let n = 0;
    store.subscribe(live, () => n++);
    store.subscribe(idle, () => undefined)();
    await flush();
    assert.strictEqual(n, 1);
    // 다시 읽는 중에 비움 → 늦게 온 결과는 버림
    db.deferred = true;
    db.emit({ seq: 1, tables: ['rc_event'], account: A });
    const late = db.pending.pop();
    const calls = db.calls.length;
    store.clearAccount(A);
    assert.ok(store.has(live), '구독 중 항목은 남음');
    assert.ok(!store.has(idle), '구독자 없는 항목은 지움');
    assert.deepStrictEqual(store.getSnapshot(live), { status: 'loading', rows: undefined });
    assert.strictEqual(n, 2, '화면에 알림');
    assert.strictEqual(db.calls.length, calls, '비우기만 하고 다시 읽지 않음');
    late.resolveWith([{ v: 'late' }]);
    await flush();
    assert.strictEqual(store.getSnapshot(live).status, 'loading');
    db.deferred = false;
    db.set(A, 'Q', [{ v: 2 }]);
    db.emit({ seq: 2, tables: ['rc_event'], account: A });
    await flush();
    assert.deepStrictEqual(store.getSnapshot(live).rows, [{ v: 2 }], '이후 이벤트를 계속 받음');
    assert.strictEqual(n, 3);
  });

  await test('L2 deleted 이벤트: 다시 읽지 않고 그 계정만 비움, resync도 되살리지 않음', async () => {
    const db = fakeDb();
    const store = new LiveStore(() => db);
    store.attach();
    db.set(A, 'Q', [{ who: 'A' }]);
    db.set(B, 'Q', [{ who: 'B' }]);
    const sa = spec(A, 'k', 'Q', ['rc_event']);
    const sb = spec(B, 'k', 'Q', ['rc_event']);
    store.subscribe(sa, () => undefined);
    store.subscribe(sb, () => undefined);
    await flush();
    const countA = () => db.calls.filter(c => c.account === A).length;
    db.emit({ seq: 5, tables: ['*'], account: A, deleted: true });
    await flush();
    assert.strictEqual(countA(), 1, '지운 계정은 query를 부르지 않음');
    assert.strictEqual(store.getSnapshot(sa).status, 'loading');
    assert.deepStrictEqual(store.getSnapshot(sb).rows, [{ who: 'B' }], '다른 계정은 그대로');
    assert.strictEqual(store.lastSeq, 5);
    // 앱 복귀: 계정 없는 '*' 무효화도 지운 계정은 건너뜀
    db.changesResult = { seq: 9, tables: ['*'] };
    const beforeB = db.calls.length;
    await store.resync();
    // 구독이 하나 더 붙어도(같은 화면의 다른 컴포넌트) 읽지 않음
    store.subscribe(sa, () => undefined);
    await flush();
    assert.strictEqual(countA(), 1);
    assert.strictEqual(db.calls.length, beforeB + 1, 'B만 다시 읽음');
    // 같은 계정으로 다시 로그인해 쓰기가 생기면 정상으로
    db.emit({ seq: 10, tables: ['rc_event'], account: A });
    await flush();
    assert.deepStrictEqual(store.getSnapshot(sa).rows, [{ who: 'A' }]);
  });

  await test('L2 실제 nodeDriver: 구독 중 로그아웃 삭제 뒤에도 파일이 다시 생기지 않음', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-live-'));
    const db = createNodeLocalDb({ dir: tmp, migrationsDir: MIGRATIONS });
    try {
      await db.batch(A, [{ sql: "INSERT INTO rc_course (course_id, title) VALUES ('C1', '과목')" }]);
      const events = [];
      db.onChange(e => events.push(e));
      const store = new LiveStore(() => db);
      store.attach();
      const s = spec(A, 'courses', 'SELECT course_id FROM rc_course', ['rc_course']);
      store.subscribe(s, () => undefined);
      await flush(10);
      assert.strictEqual(store.getSnapshot(s).rows.length, 1);
      const file = db.resolvePath(A);
      assert.deepStrictEqual(await db.deleteAccount(A), { deleted: true });
      assert.strictEqual(events.at(-1).deleted, true);
      store.clearAccount(A); // App 로그아웃이 이어서 부름
      await store.resync();
      await flush(10);
      assert.ok(!fs.existsSync(file), '지운 파일이 되살아나지 않음');
      assert.strictEqual(store.getSnapshot(s).status, 'loading');
      await db.batch(A, [{ sql: "INSERT INTO rc_course (course_id, title) VALUES ('C2', '과목')" }]);
      await flush(10);
      assert.ok(!('deleted' in events.at(-1)), '일반 변경에는 deleted 없음');
      assert.deepStrictEqual(store.getSnapshot(s).rows.map(r => r.course_id), ['C2']);
    } finally {
      db.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  console.log(`  -> useLive core PASSED (${passed} tests)`);
} finally {
  /* 임시 폴더는 각 테스트가 지움 */
}
