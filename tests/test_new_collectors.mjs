import assert from 'node:assert/strict';
import { HsctisScraperService } from '../src/services/hsctisScraper.ts';
import { NexacroClient } from '../src/services/nexacroClient.ts';
import { parseMileagePage, fetchMileage } from '../src/services/eroomScraper.ts';
import { EroomAuthService } from '../src/services/eroomAuth.ts';
import { isLibraryGotoForm, LibraryAuthService } from '../src/services/libraryAuth.ts';
import { parseLibraryLoans, fetchLibraryLoans } from '../src/services/libraryScraper.ts';
import { HttpClient } from '../src/services/httpClient.ts';
import { createNodeLocalDb } from '../src/db/nodeDriver.ts';
import { runSync } from '../src/db/cacheTx.ts';
import { writeNoticeDetails, writeCourseNotices, readLmsSnapshot } from '../src/db/repos/remoteCache.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS ${name}`);
}

console.log('=== New Personal Collectors Tests ===');

await test('HsctisScraperService.parseCurrentTermGrades: 과목별 점수·등급·평점 파싱 및 민감열 미저장', () => {
  const mockResult = {
    parameters: {},
    errorCode: '0',
    errorMsg: '',
    datasets: {
      output1: [
        {
          SHYR: '2026',
          SMST_GBCD: '2',
          COURSE_CD: 'AS012',
          COURSE_NM: '데이터베이스',
          CLAS: '01',
          COPL_GBCD: '03',
          PNT: '3',
          ATEN_SCOR: '20',
          TASK_SCOR: '18',
          MIDT_SCOR: '28',
          FINA_SCOR: '30',
          ETC_SCOR_1: '2',
          ETC_SCOR_2: '',
          ETC_SCOR_3: '',
          SCOR: '98',
          SCRE_GRAD_GBCD: 'A+',
          CRCT_PROC_GBCD: '',
          FDBCK_CONT: '우수함',
          FDBCK_CONT_SUB: '',
          CELL_NO: '010-0000-0000',
          EMAIL: 'test@hs.ac.kr',
        },
      ],
      output2: [{ RAT: '4.25', RQST_PNT_SMMA: '18' }],
    },
  };
  const parsed = HsctisScraperService.parseCurrentTermGrades(mockResult, '2026', '2');
  assert.equal(parsed.gpa, 4.25);
  assert.equal(parsed.appliedCredits, 18);
  assert.equal(parsed.subjects.length, 1);
  assert.equal(parsed.subjects[0].compDiv, '전필');
  assert.equal('CELL_NO' in parsed.subjects[0], false);
  assert.equal('EMAIL' in parsed.subjects[0], false);
});

await test('HsctisScraperService.getAllAcademicData: 1483 단독 세션 오류(-7)가 학사 전체 실패를 유발하지 않음 (M3)', async () => {
  const origPost = NexacroClient.postService;
  try {
    NexacroClient.postService = async svc => {
      if (svc === 'um72_0272001') {
        return { parameters: {}, datasets: {}, errorCode: '-7', errorMsg: '올바르지 않은 접근' };
      }
      return { parameters: {}, datasets: {}, errorCode: '0', errorMsg: '' };
    };
    const data = await HsctisScraperService.getAllAcademicData('202400001');
    assert.equal(data.currentTermGrades, undefined);
    assert.ok(data.gradeSummary);
  } finally {
    NexacroClient.postService = origPost;
  }
});

await test('parseMileagePage: 중첩 div · 음수/차감 · 소수점 · 앞쪽 다른 표 무시 (L4)', () => {
  const html = `
    <div class="mileage_box">
      <div class="mile_right"><div><span><em>250.5</em> 점 / 300 점</span></div></div>
    </div>
    <table><tr><th>안내</th></tr><tr><td>관련 없는 표</td></tr></table>
    <table>
      <thead><tr><th>번호</th><th>학년도</th><th>학기</th><th>취득일자</th><th>항목</th><th>상세내역</th><th>구분</th><th>마일리지</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>2026</td><td>2학기</td><td>2026.12.10</td><td>그룹비교과</td><td>전공소학회</td><td>획득</td><td>30.5점</td></tr>
        <tr><td>2</td><td>2026</td><td>2학기</td><td>2026.12.12</td><td>교내비교과</td><td>취소 정정</td><td>차감</td><td>-20</td></tr>
        <tr><td>3</td><td>2026</td><td>2학기</td><td>2026.12.13</td><td>교내비교과</td><td>회수</td><td>차감</td><td>10</td></tr>
      </tbody>
    </table>`;
  const m = parseMileagePage(html, 1700000000000);
  assert.ok(m);
  assert.equal(m.earned, 250.5);
  assert.equal(m.required, 300);
  assert.equal(m.entries.length, 3);
  assert.equal(m.entries[0].points, 30.5);
  assert.equal(m.entries[1].points, -20);
  assert.equal(m.entries[2].points, -10);
});

await test('isLibraryGotoForm: 도서관 SSO action 화이트리스트 검증', () => {
  assert.equal(
    isLibraryGotoForm('<form action="https://hslib.hs.ac.kr/sso_portal_goto.mir" method="post"></form>'),
    true
  );
  assert.equal(
    isLibraryGotoForm('<form action="https://evil.example.com/sso_portal_goto.mir" method="post"></form>'),
    false
  );
});

await test('parseLibraryLoans: 대출 목록 파싱 · 모바일 중복 제거 · 빈 표 · 구조 변경 시 null (M7)', () => {
  const html = `
    <table>
      <thead><tr><th>전체선택</th><th>등록번호</th><th>서명</th><th>대출일</th><th>반납예정일</th><th>대출유형</th><th>연장</th></tr></thead>
      <tbody>
        <tr>
          <td></td>
          <td>HL0510250</td>
          <td><a href="#link" onclick="do_search_report('850945','HSLIB','');">운영체제 공룡책</a><ul class="mobile_b"><li>반납예정일 2027-01-04</li></ul></td>
          <td>2026-12-21</td>
          <td>2027-01-04</td>
          <td>대출중</td>
          <td>대출 당일 연장 불가</td>
        </tr>
      </tbody>
    </table>`;
  const loans = parseLibraryLoans(html);
  assert.ok(Array.isArray(loans));
  assert.equal(loans.length, 1);
  assert.equal(loans[0].title, '운영체제 공룡책');

  const emptyHtml = `<table><tr><th>전체선택</th><th>등록번호</th><th>서명</th><th>대출일</th><th>반납예정일</th><th>대출유형</th><th>연장</th></tr><tr><td colspan="7">데이터가 없습니다.</td></tr></table>`;
  assert.deepEqual(parseLibraryLoans(emptyHtml), []);

  // M7: 예약 표만 있고 대출 표가 없으면 null 반환 (0권으로 오인 금지)
  const changedHtml = `<table><tr><th>등록번호</th><th>서명</th><th>예약일</th></tr><tr><td>X</td><td>Y</td><td>2026-12-21</td></tr></table>`;
  assert.equal(parseLibraryLoans(changedHtml), null);
});

await test('H1 회귀: A→B 계정 전환 시 이전 계정의 이룸·도서관 쿠키를 재사용하지 않고 강제 재인증', async () => {
  const origGet = HttpClient.get;
  const origLibLogin = LibraryAuthService.login;
  const origEroomLogin = EroomAuthService.login;
  const libLogins = [];
  const eroomLogins = [];
  let activeLibCookieOwner = 'user_a';
  let activeEroomCookieOwner = 'user_a';

  try {
    LibraryAuthService.resetSession();
    EroomAuthService.resetSession();

    LibraryAuthService.login = async owner => {
      libLogins.push(owner);
      activeLibCookieOwner = owner;
      // Reflect internal sessionOwner update as real login() does
      Object.assign(LibraryAuthService, { sessionOwner: owner });
    };
    EroomAuthService.login = async owner => {
      eroomLogins.push(owner);
      activeEroomCookieOwner = owner;
      Object.assign(EroomAuthService, { sessionOwner: owner });
    };

    HttpClient.get = async opts => {
      if (opts.url.includes('lend_lend.mir')) {
        return {
          status: 200,
          headers: {},
          url: opts.url,
          data: `<table><tr><th>전체선택</th><th>등록번호</th><th>서명</th><th>대출일</th><th>반납예정일</th><th>대출유형</th><th>연장</th></tr>
            <tr><td></td><td>${activeLibCookieOwner}_book</td><td><a href="#">책_${activeLibCookieOwner}</a></td><td>2026-12-21</td><td>2027-01-04</td><td>대출중</td><td>불가</td></tr></table>`,
        };
      }
      return {
        status: 200,
        headers: {},
        url: opts.url,
        data: `<div class="mile_right"><span><em>${activeEroomCookieOwner === 'user_a' ? 250 : 40}</em> 점 / 300 점</span></div>`,
      };
    };

    // 1. A 계정으로 조회 → A 세션 확립
    const libA = await fetchLibraryLoans(1, 'user_a');
    const erA = await fetchMileage(1, 'user_a');
    assert.equal(libA.loans[0].regNo, 'user_a_book');
    assert.equal(erA.earned, 250);

    // 2. B 계정으로 전환 (A 쿠키가 남아 있다고 가정) → sessionOwner 불일치로 반드시 B login() 선행
    const libB = await fetchLibraryLoans(2, 'user_b');
    const erB = await fetchMileage(2, 'user_b');
    assert.deepEqual(libLogins, ['user_a', 'user_b']);
    assert.deepEqual(eroomLogins, ['user_a', 'user_b']);
    assert.equal(libB.loans[0].regNo, 'user_b_book');
    assert.equal(erB.earned, 40);
  } finally {
    HttpClient.get = origGet;
    LibraryAuthService.login = origLibLogin;
    EroomAuthService.login = origEroomLogin;
    LibraryAuthService.resetSession();
    EroomAuthService.resetSession();
  }
});

await test('M5 회귀: remoteCache가 공지 attachmentLinks를 rc_course_notice_body에 저장·복원하고 raw_json에서 제외', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-att-'));
  const db = createNodeLocalDb({ dir });
  try {
    const account = 'a'.repeat(64);
    const notice = {
      id: 'C1_board_7_101',
      courseId: 'C1',
      courseNm: '자료구조',
      boardNo: '7',
      boardItemNo: '101',
      title: '과제 공지',
      author: '교수',
      dateStr: '2026-12-10',
      isUrgent: false,
      summaryLines: ['과제 공지'],
      fullBody: '본문 내용입니다.',
      attachments: ['guide.pdf'],
      attachmentLinks: [{ name: 'guide.pdf', url: 'https://lms.hs.ac.kr/lms/file/download.do?id=1' }],
    };
    await runSync(db, account, 'lms_todo', tx => {
      writeCourseNotices(tx, [notice], 'todo');
      writeNoticeDetails(tx, [notice]);
    });
    const rawRows = await db.query(account, 'SELECT raw_json FROM rc_course_notice WHERE notice_id = ?', [notice.id]);
    assert.equal(rawRows[0].raw_json.includes('attachmentLinks'), false, '목록 raw_json에 attachmentLinks 미포함');
    const snap = await readLmsSnapshot(db, account);
    assert.deepEqual(snap.notices[0].attachments, ['guide.pdf']);
    assert.deepEqual(snap.notices[0].attachmentLinks, [
      { name: 'guide.pdf', url: 'https://lms.hs.ac.kr/lms/file/download.do?id=1' },
    ]);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`ALL ${passed} TESTS PASSED`);
