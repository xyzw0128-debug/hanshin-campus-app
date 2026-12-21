import assert from 'node:assert/strict';
import { parseOrgPhonebook, parseProfPhonebook } from '../src/services/phonebookScraper.ts';
import { parseK2NoticeDetail, toAbsoluteUrl } from '../src/services/homepageScraper.ts';
import { followedSources, backgroundCheckSources } from '../src/data/schoolSources.ts';
import { LmsScraperService } from '../src/services/lmsScraper.ts';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS ${name}`);
}

console.log('=== Public Collectors & Subscription Split Tests ===');

test('parseOrgPhonebook: 4열 표 파싱 · 헤더/빈번호 제외 · 엔티티 디코딩', () => {
  const html = `
    <article id="_contentBuilder">
      <table>
        <thead><tr><th>소속</th><th>업무명</th><th>전화번호</th><th>실번호</th></tr></thead>
        <tbody>
          <tr><td>소속</td><td>업무명</td><td>전화번호</td><td>실번호</td></tr>
          <tr><td>교목실</td><td>교목실_업무 &amp; 안내</td><td>031-379-0012</td><td>4106</td></tr>
          <tr><td>통합상황실</td><td>후문 경비실</td><td>031-379-0072</td><td>&nbsp;</td></tr>
          <tr><td>빈행</td><td>번호없음</td><td></td><td>100</td></tr>
        </tbody>
      </table>
    </article>`;
  const rows = parseOrgPhonebook(html);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    kind: 'org',
    dept: '교목실',
    subDept: '교목실_업무 & 안내',
    name: '',
    phone: '031-379-0012',
    room: '4106',
  });
  assert.deepEqual(rows[1], {
    kind: 'org',
    dept: '통합상황실',
    subDept: '후문 경비실',
    name: '',
    phone: '031-379-0072',
    room: '',
  });
});

test('parseProfPhonebook: 5열 표 파싱 · 교수 이름/세부소속 추출', () => {
  const html = `
    <article id="_contentBuilder">
      <table><tbody>
        <tr><td>소속</td><td>세부소속</td><td>이름</td><td>전화번호</td><td>실번호</td></tr>
        <tr><td>신학대학</td><td>신학대학장</td><td>이영미</td><td>031-379-0383</td><td>2102</td></tr>
        <tr><td>특화전공</td><td>인지감성컴퓨팅 PD</td><td>오석희</td><td>031-379-0675</td><td>18409</td></tr>
      </tbody></table>
    </article>`;
  const rows = parseProfPhonebook(html);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    kind: 'prof',
    dept: '신학대학',
    subDept: '신학대학장',
    name: '이영미',
    phone: '031-379-0383',
    room: '2102',
  });
  assert.equal(rows[1].name, '오석희');
  assert.equal(rows[1].room, '18409');
});

test('toAbsoluteUrl: javascript 탭 우회 및 위험 스킴(data/file/intent) 차단 (M1)', () => {
  assert.equal(toAbsoluteUrl('java\tscript:alert(1)', 'https://www.hs.ac.kr'), '');
  assert.equal(toAbsoluteUrl('&#106;avascript:alert(1)', 'https://www.hs.ac.kr'), '');
  assert.equal(toAbsoluteUrl('data:text/html,<script>alert(1)</script>', 'https://www.hs.ac.kr'), '');
  assert.equal(toAbsoluteUrl('file:///etc/passwd', 'https://www.hs.ac.kr'), '');
  assert.equal(toAbsoluteUrl('intent://scan/#Intent;end', 'https://www.hs.ac.kr'), '');
  assert.equal(toAbsoluteUrl('/bbs/kor/274/1/download.do', 'https://www.hs.ac.kr'), 'https://www.hs.ac.kr/bbs/kor/274/1/download.do');
});

test('parseK2NoticeDetail: 중첩 div 균형 추출 · 푸터 혼입 방지 · 닫히지 않은 태그 ReDoS 방어 (L1·L2)', () => {
  const html = `
    <div class="artclView-wrap">
      <div class="artclViewHead"><div class="right">
        <dl><dt>작성일</dt><dd>2026.12.16</dd></dl>
        <dl><dt>작성자</dt><dd> 오수연 </dd></dl>
      </div></div>
      <div class="artclViewTitleWrap">
        <h2 class="artclViewTitle"> [학적] 2027학년도 1학기 재입학 신청 안내 </h2>
      </div>
      <div class="artclView">
        <div><p>2027학년도 1학기 재입학 추가 신청 기간을 안내합니다.</p></div>
        <p>신청 기간은 12월 21일부터 12월 28일까지입니다.</p>
        <p>자세한 사항은 첨부파일을 확인해 주시기 바랍니다.</p>
        <p><img src="/dext5editordata/2026/12/sample.png" alt="안내"></p>
      </div>
      <div class="footer-only">이전글과 푸터가 본문에 섞이면 안 됩니다</div>
      <div class="artclItem viewForm">
        <dl class="artclForm">
          <dt class="artclLabel">첨부파일</dt>
          <dd class="artclInsert"><ul>
            <li><a href="/bbs/kor/274/69688/download.do"> 재입학_안내문.pdf </a></li>
          </ul></dd>
        </dl>
      </div>
    </div>`;
  const detail = parseK2NoticeDetail(html, { boardId: '274', artclNo: '338910' });
  assert.equal(detail.title, '[학적] 2027학년도 1학기 재입학 신청 안내');
  assert.equal(detail.author, '오수연');
  assert.equal(detail.dateStr, '2026.12.16');
  assert.equal(detail.summaryLines.length, 3);
  assert.ok(!detail.bodyText.includes('푸터가 본문에 섞이면'));
  assert.deepEqual(detail.images, ['https://www.hs.ac.kr/dext5editordata/2026/12/sample.png']);
  assert.deepEqual(detail.attachments, [
    { name: '재입학_안내문.pdf', url: 'https://www.hs.ac.kr/bbs/kor/274/69688/download.do' },
  ]);

  // L2: 닫히지 않은 <img 5만 개가 있어도 선형 시간 내 종료
  const evil = `<div class="artclView">${'<img '.repeat(50_000)}</div>`;
  const t0 = Date.now();
  parseK2NoticeDetail(evil, { boardId: '274', artclNo: '1' });
  assert.ok(Date.now() - t0 < 1000, '닫히지 않은 태그 입력이 1초 안에 끝나야 함');
});

test('followedSources: 구독과 알림 2단 분리 + 하위 호환 + D3 유지', () => {
  const legacy = followedSources(['domitory/1371']).map(s => s.id);
  assert.ok(legacy.includes('24') && legacy.includes('domitory/1371'));

  const split = followedSources(['274'], ['lib/academic', 'him']).map(s => s.id);
  assert.ok(split.includes('lib/academic'));
  assert.ok(split.includes('him'));

  const bg = backgroundCheckSources(['274', 'lib/academic', 'him']).map(s => s.id);
  assert.deepEqual(bg, ['274', 'him']);
});

test('LmsScraperService.parseBoardItemDetailHtml: 동명 파일 보존 · 상대경로 해결 · 외부호스트/위험스킴 차단 (M6)', () => {
  const html = `
    <table class="table_view_basic">
      <tr><th>과제 안내</th></tr>
      <tr><td>작성자 : 교수님 | 등록일 : 2026-12-10</td></tr>
      <tr><td>첨부된 스켈레톤 코드를 확인하세요.</td></tr>
      <tr><td>
        <a href="/lms/file/download.do?file_id=99&amp;seq=1">guide.pdf</a>
        <a href="../file/download.do?file_id=100">guide.pdf</a>
        <a href="//evil.example.com/steal.pdf">evil.pdf</a>
        <a href="data:text/html,x">data.pdf</a>
        <a href="javascript:fn_down(1)">js.pdf</a>
      </td></tr>
    </table>`;
  const detail = LmsScraperService.parseBoardItemDetailHtml(html);
  assert.equal(detail.attachmentLinks.filter(l => l.name === 'guide.pdf').length, 2);
  assert.equal(detail.attachmentLinks[0].url, 'https://lms.hs.ac.kr/lms/file/download.do?file_id=99&seq=1');
  assert.equal(detail.attachmentLinks[1].url, 'https://lms.hs.ac.kr/lms/class/file/download.do?file_id=100');
  assert.equal(detail.attachmentLinks.find(l => l.name === 'evil.pdf')?.url, '');
  assert.equal(detail.attachmentLinks.find(l => l.name === 'data.pdf')?.url, '');
  assert.equal(detail.attachmentLinks.find(l => l.name === 'js.pdf')?.url, '');
});

console.log(`ALL ${passed} TESTS PASSED`);
