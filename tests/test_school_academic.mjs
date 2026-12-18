// DB 재설계 5단계 테스트: 학교 공지(rc_school_notice)·기준 번호(lg_school_baseline)·학사(rc_academic)·학생 정보(rc_profile),
// 게스트 → 계정 import.
//  - K2Web fixture: DB에 쓴 뒤 번호·제목·새 글 판단이 parseBoardList·findNewNotices·expected.json과 같음
//  - 로그인 전 소식 보기(게스트 DB) → 로그인(import + carryPublicUserState) → 읽음 판정(isSchoolRead)과 기준 번호 유지
//  - 학사·프로필은 계정 DB에만, 부분 조회 실패(undefined)는 이전 값 유지, us_* 거부, 세대·로그아웃 삭제 가드
// Node 내장 node:sqlite(nodeDriver)로 임시 폴더에서 돌리고 끝나면 지운다. 네트워크 접속 없음.
// 실행: npx tsx tests/test_school_academic.mjs
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createNodeLocalDb } from '../src/db/nodeDriver.ts';
import { accountFileName, accountScopeFor, GUEST_SCOPE } from '../src/db/types.ts';
import { CacheTx, runSync } from '../src/db/cacheTx.ts';
import * as sc from '../src/db/repos/school.ts';
import * as ac from '../src/db/repos/academic.ts';
import * as us from '../src/db/repos/userState.ts';
import { importGuestSchoolData, resetSchoolShadowMemo, shadowWriteAcademic, shadowWriteSchoolNotices } from '../src/sync/schoolShadow.ts';
import { shadowDeleteAccountOnLogout } from '../src/sync/lmsShadow.ts';
import { findNewNotices, parseBoardList } from '../src/services/homepageScraper.ts';
import { isSchoolRead, schoolKey } from '../src/utils/schoolRead.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = path.join(ROOT, 'src/db/migrations');
const FIX = path.join(ROOT, 'tests/fixtures/k2web_board');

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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-school-'));
let dirCount = 0;
const opened = [];
const freshDb = () => {
  const dir = path.join(tmpRoot, `d${++dirCount}`);
  const db = createNodeLocalDb({ dir, migrationsDir: MIGRATIONS });
  db.dir = dir;
  opened.push(db);
  return db;
};

const USER = 'tester05';
const OTHER = 'tester06';
const count = async (db, acc, table) => Number((await db.query(acc, `SELECT COUNT(*) AS n FROM ${table}`))[0].n);

const html = fs.readFileSync(path.join(FIX, 'notice_list.html'), 'utf8');
const expected = JSON.parse(fs.readFileSync(path.join(FIX, 'notice_list.expected.json'), 'utf8'));
const SRC = expected.sourceId;
const list = parseBoardList(html, SRC);

const n = (boardId, artclNo, extra = {}) => ({
  boardId,
  artclNo: String(artclNo),
  title: `글 ${artclNo}`,
  author: '학사팀',
  dateStr: '2099.03.02',
  pinned: false,
  url: `https://example.invalid/${boardId}/${artclNo}`,
  ...extra,
});

/** 카드형(날짜 없음) 출처 + 표형 출처가 섞인 homepage */
const sampleHomepage = () => ({
  schedules: {},
  notices: {
    [SRC]: list,
    'dept/1': [
      n('dept/1', 120, { dateStr: '', seenDate: '2099.03.05', author: '' }),
      n('dept/1', 118, { dateStr: '', extUrl: 'https://news.invalid/a?b=1&c=2' }),
      n('dept/1', 110, { dateStr: '', period: '2099.03.01 ~ 2099.03.10', pinned: true }),
    ],
  },
  lastSeenArtclNo: { [SRC]: expected.lastSeen, 'dept/1': 118 },
  readBaseline: { 'dept/1': 115 },
});

try {
  await test('K2Web fixture: DB에 쓴 번호·제목·새 글이 parseBoardList·findNewNotices·expected.json과 같음', async () => {
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    const hp = sampleHomepage();
    const input = sc.schoolWriteInput(hp);
    await runSync(db, acc, sc.SCHOOL_NOTICE_SOURCE, tx => sc.writeSchoolNotices(tx, input));
    const snap = await sc.readSchoolSnapshot(db, acc);
    assert.deepStrictEqual(
      snap.notices[SRC].map(x => ({ no: x.artclNo, title: x.title })),
      expected.items,
      'DB 번호·제목이 expected.json과 다름'
    );
    const viaDb = (await sc.newSchoolNotices(db, acc, SRC)).map(x => x.artclNo);
    assert.deepStrictEqual(viaDb, expected.newNos, 'DB 새 글 판단이 expected.json과 다름');
    assert.deepStrictEqual(viaDb, findNewNotices(list, expected.lastSeen).map(x => x.artclNo));
    // 카드형 출처도 같은 규칙 (고정 공지 포함, 번호 > last_seen)
    assert.deepStrictEqual(
      (await sc.newSchoolNotices(db, acc, 'dept/1')).map(x => x.artclNo),
      findNewNotices(hp.notices['dept/1'], 118).map(x => x.artclNo)
    );
    // 처음 받는 출처(기준 없음)는 새 글 없음
    const hp2 = { ...hp, lastSeenArtclNo: { 'dept/1': 118 } };
    const db2 = freshDb();
    await runSync(db2, acc, sc.SCHOOL_NOTICE_SOURCE, tx => sc.writeSchoolNotices(tx, sc.schoolWriteInput(hp2)));
    assert.deepStrictEqual(await sc.newSchoolNotices(db2, acc, SRC), []);
    assert.deepStrictEqual(findNewNotices(list, undefined), []);
  });

  await test('스냅샷 패리티: 공지 목록(순서·날짜·seenDate·extUrl·period·고정)·기준 번호가 화면 homepage와 같음, 중복 번호는 처음 것', async () => {
    const db = freshDb();
    const hp = sampleHomepage();
    // 고정 공지가 일반 목록에도 다시 나오는 경우
    hp.notices['dept/1'].push(n('dept/1', 110, { title: '중복 (뒤)', dateStr: '' }));
    await runSync(db, GUEST_SCOPE, sc.SCHOOL_NOTICE_SOURCE, tx => sc.writeSchoolNotices(tx, sc.schoolWriteInput(hp)));
    const snap = await sc.readSchoolSnapshot(db, GUEST_SCOPE);
    const dedup = l => l.filter((x, i) => l.findIndex(y => y.artclNo === x.artclNo) === i);
    assert.deepStrictEqual(snap.notices[SRC], dedup(list));
    assert.deepStrictEqual(snap.notices['dept/1'], dedup(hp.notices['dept/1']));
    assert.strictEqual(snap.notices['dept/1'][2].title, '글 110');
    assert.deepStrictEqual(snap.lastSeenArtclNo, hp.lastSeenArtclNo);
    assert.deepStrictEqual(snap.readBaseline, hp.readBaseline);
    // 화면에서 읽음 판정이 DB 스냅샷으로도 같음
    const reads = { schoolReadFrom: '20990303', schoolReads: { [schoolKey(list[0])]: false } };
    for (const [id, l] of Object.entries(hp.notices)) {
      for (const x of l) {
        assert.strictEqual(
          isSchoolRead(x, { ...reads, homepage: { readBaseline: snap.readBaseline } }),
          isSchoolRead(x, { ...reads, homepage: hp }),
          `${id}/${x.artclNo}`
        );
      }
    }
  });

  await test('다시 쓰기: 목록에서 사라진 글은 쓸려 나감, last_seen_no는 MAX로만, 끈 출처의 baseline_no는 NULL, worker_notified_no 보존', async () => {
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    const hp = sampleHomepage();
    await runSync(db, acc, sc.SCHOOL_NOTICE_SOURCE, tx => sc.writeSchoolNotices(tx, sc.schoolWriteInput(hp)));
    // 워커 전용 열 (6~7단계에서 Java가 씀) 흉내
    await db.batch(acc, [{ sql: 'UPDATE lg_school_baseline SET worker_notified_no = ? WHERE source_id = ?', params: [900009, SRC] }]);
    // dept/1 출처를 끔(dropUnfollowed): 글·기준이 화면에서 빠짐. SRC의 lastSeen은 더 작은 값이 와도 내려가지 않음
    const next = {
      schedules: {},
      notices: { [SRC]: list.slice(0, 2) },
      lastSeenArtclNo: { [SRC]: 900001 },
      readBaseline: {},
    };
    await runSync(db, acc, sc.SCHOOL_NOTICE_SOURCE, tx => sc.writeSchoolNotices(tx, sc.schoolWriteInput(next)));
    const snap = await sc.readSchoolSnapshot(db, acc);
    assert.deepStrictEqual(Object.keys(snap.notices), [SRC]);
    assert.strictEqual(snap.notices[SRC].length, 2);
    assert.strictEqual(snap.lastSeenArtclNo[SRC], expected.lastSeen, 'last_seen_no는 내려가지 않음');
    assert.strictEqual(snap.lastSeenArtclNo['dept/1'], 118, '끈 출처의 high-water mark는 남음');
    assert.deepStrictEqual(snap.readBaseline, {}, '끈 출처의 읽음 기준 번호는 지움 (다시 켜면 새로 잡음)');
    const w = await db.query(acc, 'SELECT worker_notified_no FROM lg_school_baseline WHERE source_id = ?', [SRC]);
    assert.strictEqual(Number(w[0].worker_notified_no), 900009, 'worker_notified_no는 앱이 건드리지 않음');
    // 공지가 하나도 없으면(아직 받은 적 없음) 쓰지 않아 이전 행이 남음
    assert.strictEqual(sc.schoolWriteInput({ schedules: {}, notices: {}, lastSeenArtclNo: {} }), null);
    assert.strictEqual(sc.schoolWriteInput(undefined), null);
    const r = await shadowWriteSchoolNotices(USER, { schedules: {}, notices: { [SRC]: [] }, lastSeenArtclNo: {} }, { db });
    assert.deepStrictEqual(r, { written: false, skipped: 'empty' });
    assert.strictEqual(await count(db, acc, 'rc_school_notice'), 2);
  });

  await test('로그인 전 소식 보기 → 로그인: 게스트 DB 공지·기준 번호를 계정 DB로 옮기고 읽음 판정이 그대로 (import 두 번 같음)', async () => {
    resetSchoolShadowMemo();
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    const hp = sampleHomepage();
    // 1) 로그인 전: 게스트 DB에 공지·기준, 읽음은 3단계 사용자 상태(게스트)
    assert.strictEqual((await shadowWriteSchoolNotices(null, hp, { db })).written, true);
    const pub = { schoolReadFrom: '20990303', schoolReads: { [schoolKey(list[1])]: true, [schoolKey(hp.notices['dept/1'][0])]: false } };
    await us.carryPublicUserState(db, GUEST_SCOPE, pub);
    // 계정 DB에 이미 있던 값: 다른 출처의 기준(계정 값이 우선), 더 큰 last_seen
    await runSync(db, acc, sc.SCHOOL_NOTICE_SOURCE, tx =>
      sc.writeSchoolNotices(tx, {
        notices: [],
        baselines: [
          { source_id: 'dept/1', baseline_no: 100, last_seen_no: 130 },
          { source_id: 'lib/notice', baseline_no: 7, last_seen_no: 9 },
        ],
      })
    );
    // 2) 로그인: import → 화면 값 쓰기 전 상태 확인
    const im = await importGuestSchoolData(USER, { db });
    assert.strictEqual(im.written, true);
    const once = await sc.readSchoolSnapshot(db, acc);
    assert.deepStrictEqual(once.notices, (await sc.readSchoolSnapshot(db, GUEST_SCOPE)).notices, '공지 캐시가 옮겨짐');
    assert.deepStrictEqual(once.readBaseline, { 'dept/1': 100, 'lib/notice': 7 }, 'baseline_no는 계정 값이 우선');
    assert.deepStrictEqual(once.lastSeenArtclNo, { [SRC]: expected.lastSeen, 'dept/1': 130, 'lib/notice': 9 }, 'last_seen_no는 큰 값');
    // 두 번 해도 같음
    await importGuestSchoolData(USER, { db });
    const twice = await sc.readSchoolSnapshot(db, acc);
    assert.deepStrictEqual(twice, once);
    // 3) 앱 로그인 흐름과 같게: 읽음은 carryPublicUserState, 공지는 화면 값으로 다시 씀(importFromGuest)
    await us.carryPublicUserState(db, acc, pub);
    const w = await shadowWriteSchoolNotices(USER, hp, { db, importFromGuest: true });
    assert.strictEqual(w.written, true);
    const after = await sc.readSchoolSnapshot(db, acc);
    const usSnap = await us.readUserStateSnapshot(db, acc);
    const guestUs = await us.readUserStateSnapshot(db, GUEST_SCOPE);
    assert.deepStrictEqual(usSnap.schoolReads, guestUs.schoolReads);
    assert.strictEqual(usSnap.schoolReadFrom, guestUs.schoolReadFrom);
    // 로그인 뒤 판정 = 로그인 전 판정 (화면 값이 기준: 화면 readBaseline 115)
    for (const l of Object.values(hp.notices)) {
      for (const x of l) {
        const before = isSchoolRead(x, { ...pub, homepage: hp });
        const fromDb = isSchoolRead(x, { schoolReads: usSnap.schoolReads, schoolReadFrom: usSnap.schoolReadFrom, homepage: { readBaseline: after.readBaseline } });
        assert.strictEqual(fromDb, before, `${x.boardId}/${x.artclNo}`);
      }
    }
    assert.strictEqual(after.readBaseline['dept/1'], 115);
    assert.strictEqual(after.lastSeenArtclNo['dept/1'], 130, '계정 high-water mark는 유지');
    // 게스트 DB는 그대로 남음
    assert.ok((await count(db, GUEST_SCOPE, 'rc_school_notice')) > 0);
    // 게스트 DB가 비었으면 import는 쓰지 않음, 게스트로는 import 안 함
    const empty = freshDb();
    assert.deepStrictEqual(await importGuestSchoolData(USER, { db: empty }), { written: false, skipped: 'empty' });
    assert.deepStrictEqual(await importGuestSchoolData(null, { db: empty }), { written: false, skipped: 'guest' });
  });

  await test('같은 값을 다시 쓰지 않음(memo), import·다른 쓰기가 끼면 다시 씀', async () => {
    resetSchoolShadowMemo();
    const db = freshDb();
    const hp = sampleHomepage();
    assert.strictEqual((await shadowWriteSchoolNotices(USER, hp, { db })).written, true);
    assert.deepStrictEqual(await shadowWriteSchoolNotices(USER, hp, { db }), { written: false, skipped: 'unchanged' });
    await shadowWriteSchoolNotices(null, hp, { db }); // 게스트 DB
    await importGuestSchoolData(USER, { db }); // 같은 줄에서 sync_gen이 오름
    assert.strictEqual((await shadowWriteSchoolNotices(USER, hp, { db })).written, true);
    const changed = { ...hp, lastSeenArtclNo: { ...hp.lastSeenArtclNo, [SRC]: 900005 } };
    assert.strictEqual((await shadowWriteSchoolNotices(USER, changed, { db })).written, true);
    const acad = { lastUpdated: 'x', gradeSummary: null, timetable: [], graduation: null };
    assert.strictEqual((await shadowWriteAcademic(USER, acad, undefined, { db })).written, true);
    assert.deepStrictEqual(await shadowWriteAcademic(USER, acad, undefined, { db }), { written: false, skipped: 'unchanged' });
  });

  await test('학사·프로필: 계정 DB에만, dataset별 행, undefined(조회 실패)는 이전 값 유지, 스냅샷 패리티', async () => {
    resetSchoolShadowMemo();
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    const academic = {
      lastUpdated: '2099-03-02 10:00',
      gradeSummary: { gpa: 4.1, credits: 66 },
      timetable: [{ day: 1, start: '09:00', title: '자료구조' }],
      graduation: null,
      tuition: { amount: 1, paid: true },
      nonsubject: { fetchedAt: 1, programs: [] },
    };
    const profile = { name: '홍길동', studentNo: '20990001', dept: '컴퓨터공학과' };
    // 게스트(비밀번호 거부로 화면에 남은 개인 데이터)는 쓰지 않음, 파일 행도 없음
    assert.deepStrictEqual(await shadowWriteAcademic(null, academic, profile, { db }), { written: false, skipped: 'guest' });
    assert.strictEqual(await count(db, GUEST_SCOPE, 'rc_academic'), 0);
    assert.strictEqual(await count(db, GUEST_SCOPE, 'rc_profile'), 0);
    const w = await shadowWriteAcademic(USER, academic, profile, { db });
    assert.deepStrictEqual(w, { written: true, rows: 6 });
    const snap = await ac.readAcademicSnapshot(db, acc);
    assert.deepStrictEqual(snap.academicData, academic);
    assert.deepStrictEqual(snap.profile, profile);
    // 다음 조회에서 tuition 실패(undefined), 시간표 바뀜 → tuition은 이전 값, 프로필 없음 → 이전 프로필 유지
    const next = { ...academic, tuition: undefined, timetable: [] };
    await shadowWriteAcademic(USER, next, undefined, { db });
    const snap2 = await ac.readAcademicSnapshot(db, acc);
    assert.deepStrictEqual(snap2.academicData.tuition, academic.tuition);
    assert.deepStrictEqual(snap2.academicData.timetable, []);
    assert.deepStrictEqual(snap2.profile, profile);
    // 이상한 키는 쓰지 않음, 빈 입력은 쓰지 않음
    assert.deepStrictEqual(ac.academicWriteInput({ 'a b': 1, ok: 2 }, null).datasets.map(d => d.dataset), ['ok']);
    assert.strictEqual(ac.academicWriteInput(undefined, undefined), null);
    assert.deepStrictEqual(await shadowWriteAcademic(USER, undefined, undefined, { db }), { written: false, skipped: 'empty' });
    // 다른 계정 DB에는 없음
    const other = await accountScopeFor(OTHER);
    assert.strictEqual((await ac.readAcademicSnapshot(db, other)).academicData, undefined);
  });

  await test('CacheTx·runSync는 us_* 쓰기를 거부하고, 학교·학사 쓰기는 us_*를 건드리지 않음', async () => {
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    await us.setRead(db, acc, us.READ_KINDS.schoolNotice, ['274_1'], false);
    const tx = new CacheTx('x', 1, 1);
    assert.throws(() => tx.exec('UPDATE us_read SET is_read = 1'));
    assert.throws(() => tx.upsert('us_read_from', ['kind'], { kind: 'school_notice', from_day: '20990101' }));
    await assert.rejects(runSync(db, acc, sc.SCHOOL_NOTICE_SOURCE, t => t.exec('DELETE FROM us_read')));
    await shadowWriteSchoolNotices(USER, sampleHomepage(), { db });
    await shadowWriteAcademic(USER, { lastUpdated: 'x', gradeSummary: null, timetable: [], graduation: null }, undefined, { db });
    await importGuestSchoolData(USER, { db });
    assert.strictEqual(await us.getRead(db, acc, us.READ_KINDS.schoolNotice, '274_1'), false);
  });

  await test('세대 가드: isCurrent false면 쓰지 않음(파일도 안 만듦), 로그아웃 삭제 뒤 늦은 쓰기·import는 파일을 다시 만들지 않음', async () => {
    resetSchoolShadowMemo();
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    const hp = sampleHomepage();
    const file = () => fs.existsSync(path.join(db.dir, accountFileName(acc)));
    assert.deepStrictEqual(await shadowWriteSchoolNotices(USER, hp, { db, isCurrent: () => false }), { written: false, skipped: 'not_current' });
    assert.deepStrictEqual(await shadowWriteAcademic(USER, { timetable: [] }, undefined, { db, isCurrent: () => false }), {
      written: false,
      skipped: 'not_current',
    });
    assert.deepStrictEqual(await importGuestSchoolData(USER, { db, isCurrent: () => false }), { written: false, skipped: 'not_current' });
    assert.ok(!file(), '계정 파일 없음');
    await shadowWriteSchoolNotices(null, hp, { db });
    await shadowWriteSchoolNotices(USER, hp, { db });
    assert.ok(file());
    const lateNotices = shadowWriteSchoolNotices(USER, { ...hp, readBaseline: {} }, { db, importFromGuest: true });
    const lateAcademic = shadowWriteAcademic(USER, { timetable: [1] }, undefined, { db });
    const del = shadowDeleteAccountOnLogout(USER, { db });
    const [ln, la, deleted] = await Promise.all([lateNotices, lateAcademic, del]);
    assert.strictEqual(deleted, true);
    assert.strictEqual(ln.written, false);
    assert.strictEqual(la.written, false);
    assert.ok(!file(), '지운 계정 파일이 다시 생기지 않음');
    // 게스트 DB를 읽는 사이(학교 공지 줄 안) 로그아웃 삭제가 시작되면: 삭제는 그 줄을 기다리고, 쓰기는 batch 직전에 멈춤
    let open;
    const gate = new Promise(r => (open = r));
    const slow = { ...db, query: async (a, sql, p) => (a === GUEST_SCOPE ? (await gate, db.query(a, sql, p)) : db.query(a, sql, p)) };
    await shadowWriteSchoolNotices(USER, hp, { db });
    const gated = shadowWriteSchoolNotices(USER, hp, { db: slow, importFromGuest: true });
    await new Promise(r => setTimeout(r, 20));
    const deleting = shadowDeleteAccountOnLogout(USER, { db });
    await new Promise(r => setTimeout(r, 20));
    open();
    assert.strictEqual(await deleting, true);
    assert.strictEqual((await gated).written, false);
    assert.ok(!file(), '게스트 읽기 중 삭제 뒤에도 파일 없음');
    // 다시 로그인하면 memo에 속지 않고 다시 씀, 게스트 DB는 그대로
    assert.strictEqual((await shadowWriteSchoolNotices(USER, hp, { db })).written, true);
    assert.ok((await count(db, GUEST_SCOPE, 'rc_school_notice')) > 0);
  });

  await test('Neon 리뷰 보완: import 순서 역전 없음(M1), import만 했을 때 written(L2), 계정 행 우선·worker 열·NULL last_seen 보존, 번호 없는 목록(L1)', async () => {
    resetSchoolShadowMemo();
    const db = freshDb();
    const acc = await accountScopeFor(USER);
    const hp1 = sampleHomepage();
    // 게스트 DB: hp1 + 옛 글 하나
    const guestHp = { ...hp1, notices: { ...hp1.notices, 'old/1': [n('old/1', 5)] }, lastSeenArtclNo: { ...hp1.lastSeenArtclNo, 'old/1': 5 } };
    await shadowWriteSchoolNotices(null, guestHp, { db });
    // (M1) 게스트 읽기가 느린 import 쓰기(hp1)를 먼저 부르고, 바로 뒤 최신 화면 값(hp2)을 쓴다 → 최종은 hp2
    let open;
    const gate = new Promise(r => (open = r));
    const slow = { ...db, query: async (a, sql, p) => (a === GUEST_SCOPE ? (await gate, db.query(a, sql, p)) : db.query(a, sql, p)) };
    const hp2 = { schedules: {}, notices: { [SRC]: list.slice(0, 2) }, lastSeenArtclNo: { [SRC]: 900004 }, readBaseline: { [SRC]: 900002 } };
    const first = shadowWriteSchoolNotices(USER, hp1, { db: slow, importFromGuest: true });
    await new Promise(r => setTimeout(r, 10));
    const second = shadowWriteSchoolNotices(USER, hp2, { db });
    await new Promise(r => setTimeout(r, 10));
    open();
    const [r1, r2] = await Promise.all([first, second]);
    assert.strictEqual(r1.written, true);
    assert.strictEqual(r2.written, true);
    const snap = await sc.readSchoolSnapshot(db, acc);
    assert.deepStrictEqual(snap.notices, hp2.notices, '먼저 부른 import가 뒤에 쓴 최신 목록을 덮지 않음, 옛 게스트 글도 남지 않음');
    assert.deepStrictEqual(snap.readBaseline, hp2.readBaseline);
    // (L2) 화면 homepage가 비어 import만 한 경우도 written
    resetSchoolShadowMemo();
    const db2 = freshDb();
    await shadowWriteSchoolNotices(null, hp1, { db: db2 });
    const onlyImport = await shadowWriteSchoolNotices(USER, undefined, { db: db2, importFromGuest: true });
    assert.strictEqual(onlyImport.written, true);
    assert.ok((await count(db2, acc, 'rc_school_notice')) > 0, 'import한 게스트 공지가 남음(화면 값이 없어 쓸지 않음)');
    // 계정 DB에 같은 글이 이미 있으면 계정 행 우선, worker_notified_no 보존
    const db3 = freshDb();
    await shadowWriteSchoolNotices(null, hp1, { db: db3 });
    const mine = { ...hp1, notices: { [SRC]: [{ ...list[0], title: '계정 쪽 제목' }] }, lastSeenArtclNo: { [SRC]: 1 }, readBaseline: {} };
    await shadowWriteSchoolNotices(USER, mine, { db: db3 });
    await db3.batch(acc, [{ sql: 'UPDATE lg_school_baseline SET worker_notified_no = ? WHERE source_id = ?', params: [777, SRC] }]);
    await importGuestSchoolData(USER, { db: db3 });
    const s3 = await sc.readSchoolSnapshot(db3, acc);
    assert.strictEqual(s3.notices[SRC].find(x => x.artclNo === list[0].artclNo).title, '계정 쪽 제목');
    assert.strictEqual(s3.lastSeenArtclNo[SRC], expected.lastSeen, '큰 last_seen_no');
    const w3 = await db3.query(acc, 'SELECT worker_notified_no FROM lg_school_baseline WHERE source_id = ?', [SRC]);
    assert.strictEqual(Number(w3[0].worker_notified_no), 777);
    // 화면에 출처 글은 있는데 lastSeen 값이 없으면(NULL) 기존 last_seen_no를 지우지 않음
    await shadowWriteSchoolNotices(USER, { ...mine, lastSeenArtclNo: {} }, { db: db3 });
    assert.strictEqual((await sc.readSchoolSnapshot(db3, acc)).lastSeenArtclNo[SRC], expected.lastSeen);
    // (L1) 번호가 모두 빈 목록은 쓰지 않아 이전 행을 쓸어내지 않음
    const broken = { schedules: {}, notices: { [SRC]: [n(SRC, '')] }, lastSeenArtclNo: {} };
    assert.strictEqual(sc.schoolWriteInput(broken), null);
    const before = await count(db3, acc, 'rc_school_notice');
    assert.deepStrictEqual(await shadowWriteSchoolNotices(USER, broken, { db: db3 }), { written: false, skipped: 'empty' });
    assert.strictEqual(await count(db3, acc, 'rc_school_notice'), before);
  });

  await test('DB를 쓸 수 없는 환경: 실패를 호출하는 쪽에 알림', async () => {
    const broken = {
      query: () => Promise.reject(new Error('이 환경에는 LocalDb가 없습니다')),
      batch: () => Promise.reject(new Error('이 환경에는 LocalDb가 없습니다')),
      changes: () => Promise.reject(new Error('x')),
      deleteAccount: () => Promise.reject(new Error('x')),
      onChange: () => () => undefined,
    };
    await assert.rejects(shadowWriteSchoolNotices('nodb-user', sampleHomepage(), { db: broken }));
    await assert.rejects(shadowWriteAcademic('nodb-user', { timetable: [] }, undefined, { db: broken }));
    await assert.rejects(importGuestSchoolData('nodb-user', { db: broken }));
  });

  console.log(`  -> school/academic PASSED (${passed} tests)`);
} finally {
  for (const db of opened) {
    try {
      db.close();
    } catch {}
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
