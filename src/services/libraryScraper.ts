import type { LibraryLoan, LibraryLoansData } from '../types';
import { HttpClient } from './httpClient';
import { USER_AGENT } from './hsctisAuth';
import { decodeHtmlEntities } from './lmsScraper';
import { HSLIB_BASE, LibraryAuthError, LibraryAuthService } from './libraryAuth';

export const LIBRARY_LEND_PATH = '/lend_lend.mir';
const MAX_PAGE_CHARS = 2_000_000;

const clean = (html: string): string =>
  decodeHtmlEntities((html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

const isoDate = (s: string): string => {
  const m = (s || '').match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : clean(s);
};

/**
 * 도서관 대출 현황(/lend_lend.mir) HTML 파싱.
 * - '등록번호'·'대출일'·'반납예정일' 헤더가 있는 첫 표(대출 현황)만 읽는다.
 * - 서명 셀(td[2]) 안에는 모바일용 중복 정보(<ul class="mobile_b...">)가 함께 들어 있으므로
 *   첫 <a> 태그의 텍스트만 도서 제목으로 추출한다.
 * - 대출 표 자체가 없거나, 표는 있는데 데이터 행도 '데이터가 없습니다' 안내도 없으면
 *   화면 구조 변경/이상 응답으로 보고 null을 반환한다(기존 대출 캐시 덮어쓰기 방지).
 */
export function parseLibraryLoans(html: string): LibraryLoan[] | null {
  const src = html || '';
  const tables = [...src.matchAll(/<table\b[^<>]*>([\s\S]*?)<\/table>/gi)].map(m => m[1]);
  const lendTable = tables.find(t => t.includes('등록번호') && t.includes('반납예정일') && t.includes('대출일'));
  if (!lendTable) return null;

  const rows = [...lendTable.matchAll(/<tr\b[^<>]*>([\s\S]*?)<\/tr>/gi)];
  const out: LibraryLoan[] = [];
  const seen = new Set<string>();
  let explicitEmpty = false;

  for (const r of rows) {
    const tds = [...r[1].matchAll(/<td\b[^<>]*>([\s\S]*?)<\/td>/gi)].map(c => c[1]);
    if (tds.length === 0) continue;
    if (tds.some(c => /데이터가\s*없습니다|대출\s*내역이\s*없/.test(clean(c)))) {
      explicitEmpty = true;
      continue;
    }
    // 7열: [선택체크박스, 등록번호, 서명, 대출일, 반납예정일, 대출유형, 연장]
    if (tds.length < 6) continue;
    const regNo = clean(tds[1]);
    if (!regNo) continue;

    const titleCell = tds[2];
    const anchor = titleCell.match(/<a\b[^<>]*>([\s\S]*?)<\/a>/i);
    const title = clean(anchor ? anchor[1] : titleCell.replace(/<ul\b[\s\S]*$/i, ''));
    if (!title) continue;

    const biblioId = titleCell.match(/do_search_report\(\s*['"](\d+)['"]/)?.[1] || '';
    const loanDate = isoDate(clean(tds[3]));
    const dueDate = isoDate(clean(tds[4]));
    const status = clean(tds[5]);
    const renewStatus = tds[6] ? clean(tds[6]) : '';

    const key = `${regNo}|${dueDate}`;
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({ regNo, biblioId, title, loanDate, dueDate, status, renewStatus });
  }
  if (out.length === 0 && !explicitEmpty) return null;
  return out;
}

const isLoggedOut = (status: number, html: string): boolean =>
  (status >= 300 && status < 400) ||
  (status >= 200 &&
    status < 300 &&
    (/MEMBER LOGIN|home_login_id|home_login_write/i.test(html) || !/등록번호/.test(html) || !/대출일/.test(html)));

async function getLendPage(): Promise<{ status: number; html: string }> {
  const resp = await HttpClient.get({
    url: `${HSLIB_BASE}${LIBRARY_LEND_PATH}`,
    headers: { 'User-Agent': USER_AGENT, Referer: `${HSLIB_BASE}/main_main.mir` },
    disableRedirects: true,
  });
  if (resp.status >= 500) throw new Error(`도서관 서버 오류 (HTTP ${resp.status})`);
  const html = typeof resp.data === 'string' ? resp.data : '';
  if (html.length > MAX_PAGE_CHARS) throw new Error('도서관 응답이 너무 커서 읽지 않았어요.');
  return { status: resp.status, html };
}

/**
 * 도서관 대출 도서 목록 조회 (대출 0권이면 loans: []).
 * 개인정보이므로 expectedOwner가 현재 세션 소유자와 다르면 반드시 SSO 세션 재확립 후 조회한다.
 * 구조 변경으로 파싱 실패(null)하면 예외를 던져 호출부에서 이전 대출 캐시를 유지하게 한다.
 */
export async function fetchLibraryLoans(nowMs: number = Date.now(), expectedOwner?: string): Promise<LibraryLoansData> {
  if (!expectedOwner || !LibraryAuthService.isSessionFor(expectedOwner)) {
    await LibraryAuthService.login(expectedOwner);
  }
  let page = await getLendPage();
  if (isLoggedOut(page.status, page.html)) {
    await LibraryAuthService.login(expectedOwner);
    page = await getLendPage();
    if (isLoggedOut(page.status, page.html)) throw new LibraryAuthError();
  }
  const loans = parseLibraryLoans(page.html);
  if (loans === null) throw new Error('도서관 대출 목록 화면을 읽지 못했어요.');
  return { fetchedAt: nowMs, loans };
}
