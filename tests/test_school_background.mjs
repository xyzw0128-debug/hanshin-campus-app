/**
 * 7단계 백그라운드 학교 새 글 검증 (D3 출처 필터 · lg_school_baseline · lg_notification_log 앱↔워커 교차 검증).
 * 실행: npx tsx tests/test_school_background.mjs (npm test 포함)
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNodeLocalDb } from '../src/db/nodeDriver.ts';
import { GUEST_SCOPE, computeAccountHash } from '../src/db/types.ts';
import { runSync } from '../src/db/cacheTx.ts';
import { SCHOOL_SOURCES, backgroundCheckSources, followedSources, isBackgroundCheckable } from '../src/data/schoolSources.ts';
import { SCHOOL_NOTICE_SOURCE, schoolWriteInput, writeSchoolNotices } from '../src/db/repos/school.ts';
import * as L from '../src/db/repos/ledger.ts';
import { claimSchoolNotices, loadWorkerSchoolNotified } from '../src/services/ledgerStore.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const javaFile = name => fs.readFileSync(path.join(root, 'android/app/src/main/java/kr/ac/hs/lmsnotifier', name), 'utf8');

/** Java의 static final String SQL_... = "..." + "..."; 상수를 꺼낸다 */
function extractSqlConstants(src) {
  const out = {};
  const re = /static\s+final\s+String\s+(SQL_\w+)\s*=\s*([\s\S]*?);/g;
  let m;
  while ((m = re.exec(src))) {
    const parts = [];
    for (const s of m[2].matchAll(/"((?:\\.|[^"\\])*)"/g)) parts.push(JSON.parse(`"${s[1]}"`));
    out[m[1]] = parts.join('');
  }
  return out;
}

const J = extractSqlConstants(javaFile('LedgerDb.java'));
const checkerJava = javaFile('SchoolNoticeChecker.java');
assert.ok(J.SQL_SCHOOL_BASELINE_ONE && J.SQL_SCHOOL_INSERT && J.SQL_SCHOOL_RAISE && J.SQL_SCHOOL_READ && J.SQL_CLAIM_NOTIFICATION);

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-school-bg-'));
const opened = [];
let seq = 0;
function freshDb() {
  const dir = path.join(tmpRoot, `d${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  const db = createNodeLocalDb({ dir });
  opened.push(db);
  return db;
}

const USER = '202612345';
const ACC = await computeAccountHash(USER);
const NOW = 1_900_000_000_000;

const target = (db, extra = {}) => ({
  db,
  scope: Promise.resolve(ACC),
  isCurrent: () => true,
  now: () => NOW,
  ...extra,
});

async function readEffectiveJava(db, acc, sourceId) {
  const rows = await db.query(acc, J.SQL_SCHOOL_BASELINE_ONE, [sourceId]);
  if (!rows.length) return 0;
  const r = rows[0];
  const lastSeen = r.last_seen_no == null ? 0 : Number(r.last_seen_no);
  const workerNo = r.worker_notified_no == null ? 0 : Number(r.worker_notified_no);
  return Math.max(Math.max(lastSeen, 0), Math.max(workerNo, 0));
}

async function writeWorkerNotifiedJava(db, acc, sourceId, no, now = NOW) {
  await db.batch(acc, [
    { sql: J.SQL_SCHOOL_INSERT, params: [sourceId, no, now] },
    { sql: J.SQL_SCHOOL_RAISE, params: [no, now, sourceId, no] },
  ]);
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ok - ${name}`);
}

console.log('test_school_background: 7단계 백그라운드 학교 새 글 (D3 · lg_school_baseline · 중복 알림 차단)');
try {
  // ---- 1. D3 출처 규칙 (TS ↔ Java 일치) ----
  await test('D3: 도서관(서울)(lib/academic)만 백그라운드 제외, 나머지 비-K2Web 6개 + K2Web 전부 유지', () => {
    const allIds = SCHOOL_SOURCES.map(s => s.id);
    const bgIds = backgroundCheckSources(allIds).map(s => s.id);
    assert.ok(!bgIds.includes('lib/academic'), 'lib/academic은 백그라운드 제외');
    assert.strictEqual(bgIds.length, allIds.length - 1, 'lib/academic 딱 1개만 제외');

    const nonK2WebKept = ['lib/notice', 'sw/notice', 'sw/program', 'job/board', 'job/posting', 'him'];
    for (const id of nonK2WebKept) {
      assert.ok(bgIds.includes(id), `비-K2Web ${id}는 백그라운드 확인 유지`);
    }

    // 포그라운드(소식 > 학교)에서는 lib/academic 계속 조회 가능
    const followed = followedSources(['lib/academic']).map(s => s.id);
    assert.ok(followed.includes('lib/academic'), '포그라운드 followedSources는 lib/academic 유지');

    // Java SchoolNoticeChecker.isBackgroundSupported 규칙과 TS 일치 검증
    const exclMatch = /EXCLUDED_SOURCE_ID\s*=\s*"([^"]+)"/.exec(checkerJava);
    assert.strictEqual(exclMatch?.[1], 'lib/academic');
    const supportedSection = checkerJava.slice(
      checkerJava.indexOf('boolean isBackgroundSupported(String id, String kind)'),
      checkerJava.indexOf('boolean isBackgroundSupported(JSONObject src)')
    );
    const javaKinds = new Set([...supportedSection.matchAll(/case\s+"([^"]+)"/g)].map(m => m[1]));
    for (const s of SCHOOL_SOURCES) {
      const javaSupported = s.id !== exclMatch[1] && javaKinds.has(s.kind);
      assert.strictEqual(isBackgroundCheckable(s), javaSupported, `TS/Java 백그라운드 지원 일치: ${s.id}`);
    }
  });

  // ---- 2. 키 규약 ----
  await test('schoolNoticeNotifKey: TS·Java 키 형식 일치', () => {
    assert.strictEqual(L.ENTITY_SCHOOL_NOTICE, 'school_notice');
    assert.strictEqual(L.schoolNoticeNotifKey('24', '338901'), 'new:school_notice:24:338901');
    assert.strictEqual(L.schoolNoticeNotifKey('sw/notice', '330'), 'new:school_notice:sw/notice:330');
  });

  // ---- 3. lg_school_baseline 앱 ↔ 워커 교차 동작 (실제 SQLite) ----
  await test('lg_school_baseline: 첫 시딩은 worker_notified_no만, 기준은 MAX(last_seen_no, worker_notified_no)', async () => {
    const db = freshDb();
    // 빈 상태 → 0
    assert.strictEqual(await readEffectiveJava(db, ACC, 'sw/notice'), 0);
    // 워커 첫 시딩 → worker_notified_no만 기록, last_seen_no·baseline_no는 NULL
    await writeWorkerNotifiedJava(db, ACC, 'sw/notice', 330, NOW);
    const seededRow = (await db.query(ACC, "SELECT baseline_no, last_seen_no, worker_notified_no FROM lg_school_baseline WHERE source_id = 'sw/notice'"))[0];
    assert.strictEqual(seededRow.baseline_no, null);
    assert.strictEqual(seededRow.last_seen_no, null);
    assert.strictEqual(Number(seededRow.worker_notified_no), 330);
    assert.strictEqual(await readEffectiveJava(db, ACC, 'sw/notice'), 330);

    // 앱이 sw/notice(lastSeen=335, baseline=335)와 24(lastSeen=100)를 씀 → worker_notified_no 보존
    const hp = {
      schedules: {},
      notices: {
        '24': [{ boardId: '24', artclNo: '100', title: '일반', author: '', dateStr: '2026.12.20', pinned: false, url: 'u' }],
        'sw/notice': [{ boardId: 'sw/notice', artclNo: '335', title: 'SW', author: '', dateStr: '2026.12.20', pinned: false, url: 'u' }],
      },
      lastSeenArtclNo: { '24': 100, 'sw/notice': 335 },
      readBaseline: { 'sw/notice': 335 },
    };
    const input = schoolWriteInput(hp);
    await runSync(db, ACC, SCHOOL_NOTICE_SOURCE, tx => writeSchoolNotices(tx, input), { now: () => NOW + 1 });

    // 워커 기준: sw/notice = MAX(335, 330) = 335, 24 = MAX(100, NULL) = 100
    assert.strictEqual(await readEffectiveJava(db, ACC, 'sw/notice'), 335);
    assert.strictEqual(await readEffectiveJava(db, ACC, '24'), 100);
    assert.deepStrictEqual(await L.readAllWorkerNotifiedNos(db, ACC), { 'sw/notice': 330 });

    // 워커가 24에서 102를 알림 → worker_notified_no=102, last_seen_no=100 유지
    await writeWorkerNotifiedJava(db, ACC, '24', 102, NOW + 2);
    assert.strictEqual(await readEffectiveJava(db, ACC, '24'), 102);
    assert.deepStrictEqual(await L.readAllWorkerNotifiedNos(db, ACC), { '24': 102, 'sw/notice': 330 });
    const row24 = (await db.query(ACC, "SELECT last_seen_no, worker_notified_no FROM lg_school_baseline WHERE source_id = '24'"))[0];
    assert.strictEqual(Number(row24.last_seen_no), 100);
    assert.strictEqual(Number(row24.worker_notified_no), 102);
  });

  // ---- 4. 앱 ↔ 워커 동시 실행 중복 알림 원자적 차단 ----
  await test('lg_notification_log: 앱과 워커가 같은 학교 새 글을 동시에 봐도 한쪽만 발송', async () => {
    const db = freshDb();
    // 1) 워커가 24:101을 먼저 선점
    const w1 = await db.batch(ACC, [
      { sql: J.SQL_CLAIM_NOTIFICATION, params: [L.schoolNoticeNotifKey('24', '101'), L.ENTITY_SCHOOL_NOTICE, 'lms_background_sync', NOW, 'worker'] },
    ]);
    assert.strictEqual(w1.changes, 1);

    // 앱이 24:101과 24:102를 선점 시도 → 102만 통과
    const appMine = await claimSchoolNotices(
      target(db),
      [
        { boardId: '24', artclNo: '101', title: '워커가 이미 보냄' },
        { boardId: '24', artclNo: '102', title: '앱이 먼저 보냄' },
      ],
      n => n.boardId,
      n => n.artclNo,
      'app'
    );
    assert.deepStrictEqual(appMine.map(n => n.artclNo), ['102']);

    // 2) 워커가 뒤늦게 24:102를 선점 시도 → 0 (차단)
    const w2 = await db.batch(ACC, [
      { sql: J.SQL_CLAIM_NOTIFICATION, params: [L.schoolNoticeNotifKey('24', '102'), L.ENTITY_SCHOOL_NOTICE, 'lms_background_sync', NOW + 1, 'worker'] },
    ]);
    assert.strictEqual(w2.changes, 0);
  });

  // ---- 5. ledgerStore 학교 헬퍼 안전망 (게스트·로그아웃·DB 오류) ----
  await test('ledgerStore: loadWorkerSchoolNotified·claimSchoolNotices는 게스트/로그아웃/오류를 안전하게 처리', async () => {
    const db = freshDb();
    await writeWorkerNotifiedJava(db, ACC, 'him', 1548, NOW);
    assert.deepStrictEqual(await loadWorkerSchoolNotified(target(db)), { him: 1548 });

    // 게스트·비활성 세대는 DB 접근 안 함
    assert.strictEqual(await loadWorkerSchoolNotified(target(db, { scope: Promise.resolve(GUEST_SCOPE) })), null);
    assert.strictEqual(await loadWorkerSchoolNotified(target(db, { isCurrent: () => false })), null);
    assert.deepStrictEqual(
      await claimSchoolNotices(target(db, { isCurrent: () => false }), [{ boardId: '24', artclNo: '1' }], n => n.boardId, n => n.artclNo, 'app'),
      []
    );

    // DB 오류 시 claimSchoolNotices는 알림을 막지 않고 전체 반환, loadWorkerSchoolNotified는 null
    const broken = { query: async () => { throw new Error('no db'); }, batch: async () => { throw new Error('no db'); } };
    assert.strictEqual(await loadWorkerSchoolNotified(target(broken)), null);
    const items = [{ boardId: '24', artclNo: '9' }];
    assert.deepStrictEqual(await claimSchoolNotices(target(broken), items, n => n.boardId, n => n.artclNo, 'app'), items);
  });

  // ---- 6. 레거시 1회 이전 SQL 시퀀스 및 Java 구현 일치 검증 ----
  await test('importLegacySchool SQL: Java 구현 상수·순서 확인 + 1회 멱등 이전 및 기존 더 큰 값 보존', async () => {
    const ledgerJava = javaFile('LedgerDb.java');
    const fnStart = ledgerJava.indexOf('static int importLegacySchool(');
    const fnBody = ledgerJava.slice(fnStart, ledgerJava.indexOf('}', ledgerJava.indexOf('return n;', fnStart)) + 1);
    assert.ok(fnBody.includes('SQL_META_GET') && fnBody.includes('META_WORKER_SCHOOL_IMPORT'));
    assert.ok(fnBody.indexOf('SQL_SCHOOL_INSERT') < fnBody.indexOf('SQL_SCHOOL_RAISE'));
    assert.ok(fnBody.indexOf('SQL_SCHOOL_RAISE') < fnBody.indexOf('SQL_META_PUT'));
    // M1·L1 상수도 SchoolNoticeChecker.java와 LedgerDb.java 양쪽에 정리 대상로 포함됨
    assert.ok(checkerJava.includes('PREF_RESEED_IDS') && checkerJava.includes('PREF_APP_SEEN'));
    assert.ok(ledgerJava.includes('PREF_RESEED_IDS') && ledgerJava.includes('PREF_APP_SEEN'));

    const db = freshDb();
    await writeWorkerNotifiedJava(db, ACC, '24', 500, NOW);
    // Java importLegacySchool과 같은 배치: 24=400(더 작음→무시), him=1500(신규→삽입) + meta 표식
    await db.batch(ACC, [
      { sql: J.SQL_SCHOOL_INSERT, params: ['24', 400, NOW + 1] },
      { sql: J.SQL_SCHOOL_RAISE, params: [400, NOW + 1, '24', 400] },
      { sql: J.SQL_SCHOOL_INSERT, params: ['him', 1500, NOW + 1] },
      { sql: J.SQL_SCHOOL_RAISE, params: [1500, NOW + 1, 'him', 1500] },
      { sql: J.SQL_META_PUT, params: ['lg_worker_school_import_v1', String(NOW + 1)] },
    ]);
    assert.deepStrictEqual(await L.readAllWorkerNotifiedNos(db, ACC), { '24': 500, him: 1500 });
    const marker = await db.query(ACC, J.SQL_META_GET, ['lg_worker_school_import_v1']);
    assert.strictEqual(marker.length, 1);
  });

  // ---- 7. 8단계: 계정 DB만 사용 (v1.x Prefs 경로 제거) ----
  await test('SchoolNoticeChecker: 활성 계정이 없으면 확인하지 않고, 옛 Prefs 번호는 새로 쓰지 않음 (1회 이전 원본으로만 읽음)', () => {
    assert.ok(!/runLegacy|saveLegacy/.test(checkerJava));
    assert.ok(!/put\w+\(PREF_(SEEN|NOTIFIED)\b/.test(checkerJava));
    assert.ok(/if \(account == null\) return;/.test(checkerJava));
    assert.ok(/importLegacyWorkerSeenOnce/.test(javaFile('BackgroundSyncPlugin.java')), '앱 첫 동기화 전에 워커의 옛 알림 이력을 장부로 옮김');
    for (const f of ['BackgroundSyncPlugin.java', 'BackgroundSyncWorker.java']) assert.ok(!/putStringSet\([^)]*PREF_SEEN_ITEM_IDS/.test(javaFile(f)), f);
  });

  console.log(`  -> school_background PASSED (${passed} tests)`);
} finally {
  for (const db of opened) {
    try {
      db.close();
    } catch {}
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
