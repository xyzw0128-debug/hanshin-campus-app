import type { NonsubjectMileage, NonsubjectMileageEntry, NonsubjectProgram } from '../types';
import { HttpClient } from './httpClient';
import { USER_AGENT } from './hsctisAuth';
import { decodeHtmlEntities } from './lmsScraper';
import { EROOM_BASE, EroomAuthError, EroomAuthService } from './eroomAuth';
import { programTimeMs } from '../utils/nonsubject';

export { programTimeMs };

/**
 * 이룸 교내비교과 목록 (9c). 서버가 그린 HTML 카드를 읽는다 (2026-12-12 확인).
 *
 * 카드: `.cont_box` 안에 상태(.label_box), 분류(ul.major_type li: 주관 부서, 종류…), 제목(a.tit, data-params의 encSddpbSeq),
 * dl 묶음(신청기간·교육기간·신청대상·신청신분), 그 뒤 .etc_cont에 마일리지·신청자·대기자·모집정원.
 * 기간 글자는 "2026.11.30 00:00~2026.12.21 00:00" (물결 앞뒤 공백이 섞여 옴).
 *
 * 한 쪽 10개, 해마다 300개쯤 올라와서 전부 받지 않는다. sort=0002('신청 마감순')로 받으면 모집 중인 것이 앞에 오고
 * 그 뒤로 마감 지난 것이 마감 늦은 순으로 온다(모집 중끼리의 순서는 마감 순이 아니었음). 그래서 한 쪽에 마감 전인 것이
 * 하나도 없을 때 멈춘다(최대 5쪽). operYySh=0000(모든 운영 연도): 학년 바뀔 때
 * 다음 해 프로그램 신청이 미리 열려도 놓치지 않게.
 */
export const EROOM_LIST_PATH = '/ptfol/imng/icmpNsbjtPgm/findIcmpNsbjtPgmList.do';
export const EROOM_MILEAGE_PATH = '/ptfol/imng/milgMngt/findMyKumMilgList.do';
const MAX_PAGES = 5;
/** 한 쪽 응답 상한 (보통 70KB). 넘으면 이상한 응답으로 보고 읽지 않음 (정규식 파싱 부담·메모리) */
const MAX_PAGE_CHARS = 2_000_000;


const text = (html: string) => decodeHtmlEntities(html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** "2026.11.30 00:00~ 2026.12.21 00:00" → ["2026-11-30 00:00", "2026-12-21 00:00"]. 시각이 없으면 시작 00:00·끝 23:59 */
export function parseRange(s: string): [string, string] | null {
  const re = /(\d{4})[.\-](\d{1,2})[.\-](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/g;
  const m = [...(s || '').matchAll(re)];
  if (m.length < 2) return null;
  const fmt = (x: RegExpMatchArray, end: boolean) => {
    const [, y, mo, d, h, mi] = x;
    const time = h !== undefined ? `${h.padStart(2, '0')}:${mi}` : end ? '23:59' : '00:00';
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')} ${time}`;
  };
  return [fmt(m[0], false), fmt(m[1], true)];
}

const num = (s: string | undefined) => {
  const m = /\d[\d,]*/.exec(s || '');
  return m ? Number(m[0].replace(/,/g, '')) : null;
};

/** 목록 HTML의 카드 원문 (걸러지기 전 개수를 쪽 넘김 판단에 씀). 마지막 카드는 쪽 번호 앞에서 자름 */
export function splitCards(html: string): string[] {
  const body = (html || '').split(/<div class="pageList/)[0].replace(/<!--[\s\S]*?-->/g, '');
  return body.split(/<div class="cont_box(?:\s[^"]*)?"[^>]*>/).slice(1);
}

/** 목록 HTML → 프로그램. id·제목·신청기간이 없는 카드, 학생이 신청할 수 없는 카드(신청신분에 '학생' 없음)는 뺀다 */
export function parseProgramList(html: string): NonsubjectProgram[] {
  const out: NonsubjectProgram[] = [];
  const seen = new Set<string>();
  for (const card of splitCards(html)) {
    const id = /encSddpbSeq(?:&quot;|")\s*:\s*(?:&quot;|")([0-9A-Za-z_+\/=-]+)/.exec(card)?.[1];
    const titleHtml = /<a\b[^>]*class="[^"]*\btit\b[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(card)?.[1];
    const title = titleHtml === undefined ? '' : text(titleHtml);
    if (!id || !title || seen.has(id)) continue;
    const field = (name: string) => {
      const re = new RegExp(`<dt[^>]*>\\s*${name}\\s*</dt>\\s*<dd[^>]*>([\\s\\S]*?)</dd>`);
      const m = re.exec(card);
      return m ? text(m[1]) : undefined;
    };
    const apply = parseRange(field('신청기간') || '');
    if (!apply) continue;
    const roles = field('신청신분');
    if (roles && !roles.includes('학생')) continue;
    const edu = parseRange(field('교육기간') || '');
    const kinds = [...(/<ul class="major_type">([\s\S]*?)<\/ul>/.exec(card)?.[1] || '').matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map(x => text(x[1])).filter(Boolean);
    seen.add(id);
    out.push({
      id,
      title,
      org: kinds[0] || '',
      kinds: kinds.slice(1),
      applyStart: apply[0],
      applyEnd: apply[1],
      eduStart: edu?.[0] || '',
      eduEnd: edu?.[1] || '',
      target: field('신청대상') || '',
      mileage: num(field('마일리지')),
      applicants: num(field('신청자')),
      capacity: num(field('모집정원')),
    });
  }
  return out;
}

/** 로그인 안 된 응답(로그인 화면으로 이동)인지. 5xx 서버 오류는 로그아웃이 아닌 서버 오류로 분리 */
const isLoggedOut = (status: number, html: string) =>
  (status >= 300 && status < 400) || (status >= 200 && status < 300 && !/id="sppiinpSearch"/.test(html));

async function getPage(page: number): Promise<{ status: number; html: string }> {
  const resp = await HttpClient.get({
    url: `${EROOM_BASE}${EROOM_LIST_PATH}`,
    params: { 'paginationInfo.currentPageNo': String(page), sort: '0002', operYySh: '0000', operSemCdSh: '0000' },
    headers: { 'User-Agent': USER_AGENT, Referer: `${EROOM_BASE}/index.do` },
    disableRedirects: true,
  });
  if (resp.status >= 500) throw new Error(`이룸 서버 오류 (HTTP ${resp.status})`);
  const html = typeof resp.data === 'string' ? resp.data : '';
  if (html.length > MAX_PAGE_CHARS) throw new Error('이룸 응답이 너무 커서 읽지 않았어요.');
  return { status: resp.status, html };
}

/**
 * 신청 마감 전인 교내비교과 (한 쪽이 모두 마감 지난 것이면 멈춤).
 * expectedOwner가 기존 세션 소유자와 다르면 먼저 SSO 쿠키로 세션을 다시 연다(계정 전환 보호).
 */
export async function fetchOpenPrograms(nowMs: number = Date.now(), expectedOwner?: string): Promise<NonsubjectProgram[]> {
  if (expectedOwner && !EroomAuthService.isSessionFor(expectedOwner)) {
    await EroomAuthService.login(expectedOwner);
  }
  let first = await getPage(1);
  if (isLoggedOut(first.status, first.html)) {
    await EroomAuthService.login(expectedOwner);
    first = await getPage(1);
    if (isLoggedOut(first.status, first.html)) throw new EroomAuthError();
  }
  const out: NonsubjectProgram[] = [];
  const seen = new Set<string>();
  // 첫 쪽에 카드가 하나도 없으면 화면 구조가 바뀐 것으로 보고 실패 (빈 목록으로 저장된 값을 지우지 않게)
  if (splitCards(first.html).length === 0) throw new Error('이룸 비교과 목록을 읽지 못했어요.');
  let html = first.html;
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (page > 1) {
      const r = await getPage(page);
      // 중간에 세션이 끊기면 일부만 저장하지 않고 실패 → 이전 값 유지
      if (isLoggedOut(r.status, r.html)) throw new EroomAuthError();
      html = r.html;
    }
    const raw = splitCards(html).length;
    const open = parseProgramList(html).filter(p => programTimeMs(p.applyEnd) > nowMs);
    for (const p of open) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
    if (raw < 10 || open.length === 0) break;
  }
  return out;
}

/** 부호와 소수를 포함한 숫자 파싱 (예: "-20", "30.5점", "1,250") */
function signedNum(s: string | undefined): number | null {
  const m = /([+-]?\d[\d,]*(?:\.\d+)?)/.exec(s || '');
  if (!m) return null;
  const v = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(v) ? v : null;
}

/** 중첩 <div>를 감안해 특정 class 토큰을 가진 첫 요소의 내부 HTML 추출 */
function extractClassBlock(html: string, classToken: string): string | null {
  const openRe = /<(div|section)\b([^<>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(html)) !== null) {
    const cls = m[2].match(/\bclass\s*=\s*(["'])([\s\S]*?)\1/i)?.[2] || '';
    if (!cls.split(/\s+/).includes(classToken)) continue;
    const tag = m[1].toLowerCase();
    const start = openRe.lastIndex;
    const nested = new RegExp(`<(/?)${tag}\\b[^<>]*>`, 'gi');
    nested.lastIndex = start;
    let depth = 1;
    let t: RegExpExecArray | null;
    while ((t = nested.exec(html)) !== null) {
      if (t[1]) {
        if (--depth === 0) return html.slice(start, t.index);
      } else if (!t[0].endsWith('/>')) {
        depth++;
      }
    }
    return html.slice(start);
  }
  return null;
}

/**
 * 이룸 마일리지 현황 페이지(/ptfol/imng/milgMngt/findMyKumMilgList.do) HTML 파싱.
 * - 상단 요약(.mile_right): `<span><em>250</em> 점 / 300 점</span>` (중첩 div 안전, 소수·쉼표 지원)
 * - 하단 내역 표: 헤더에 '취득일자'와 '마일리지'가 있는 표를 선택 (부호·소수 지원)
 */
export function parseMileagePage(html: string, nowMs: number = Date.now()): NonsubjectMileage | null {
  const src = html || '';
  const right = extractClassBlock(src, 'mile_right');
  if (!right) return null;
  const rightText = text(right);
  const ratio = rightText.match(/([\d,]+(?:\.\d+)?)\s*점?\s*\/\s*([\d,]+(?:\.\d+)?)\s*점?/);
  if (!ratio) return null;

  const earned = Number(ratio[1].replace(/,/g, ''));
  const required = Number(ratio[2].replace(/,/g, ''));
  if (!Number.isFinite(earned) || !Number.isFinite(required)) return null;

  const entries: NonsubjectMileageEntry[] = [];
  const tables = [...src.matchAll(/<table\b[^<>]*>([\s\S]*?)<\/table>/gi)].map(m => m[1]);
  const histTable = tables.find(t => t.includes('취득일자') && t.includes('마일리지'));
  const tbody = histTable?.match(/<tbody[^<>]*>([\s\S]*?)<\/tbody>/i)?.[1] || histTable || '';
  for (const m of tbody.matchAll(/<tr\b[^<>]*>([\s\S]*?)<\/tr>/gi)) {
    const tds = [...m[1].matchAll(/<td\b[^<>]*>([\s\S]*?)<\/td>/gi)].map(c => text(c[1]));
    // 8열: [번호, 학년도, 학기, 취득일자, 항목, 상세내역, 구분, 마일리지]
    if (tds.length < 8) continue;
    let pts = signedNum(tds[7]);
    if (pts === null) continue;
    if (pts > 0 && /차감|회수|취소/.test(tds[6])) pts = -pts;
    entries.push({
      year: tds[1],
      semester: tds[2],
      date: tds[3],
      category: tds[4],
      title: tds[5],
      kind: tds[6],
      points: pts,
    });
  }

  return { fetchedAt: nowMs, earned, required, entries };
}

const isMileageLoggedOut = (status: number, html: string): boolean =>
  (status >= 300 && status < 400) || (status >= 200 && status < 300 && !/mile_right/.test(html));

async function getMileagePage(): Promise<{ status: number; html: string }> {
  const resp = await HttpClient.get({
    url: `${EROOM_BASE}${EROOM_MILEAGE_PATH}`,
    headers: { 'User-Agent': USER_AGENT, Referer: `${EROOM_BASE}/index.do` },
    disableRedirects: true,
  });
  if (resp.status >= 500) throw new Error(`이룸 마일리지 서버 오류 (HTTP ${resp.status})`);
  const html = typeof resp.data === 'string' ? resp.data : '';
  if (html.length > MAX_PAGE_CHARS) throw new Error('이룸 마일리지 응답이 너무 커서 읽지 않았어요.');
  return { status: resp.status, html };
}

/**
 * 이룸 누적 비교과 마일리지 조회 (기존 SSO 쿠키 재사용).
 * 개인정보이므로 expectedOwner가 현재 세션 소유자와 다르면 반드시 SSO 세션 재확립 후 조회한다.
 */
export async function fetchMileage(nowMs: number = Date.now(), expectedOwner?: string): Promise<NonsubjectMileage> {
  if (!expectedOwner || !EroomAuthService.isSessionFor(expectedOwner)) {
    await EroomAuthService.login(expectedOwner);
  }
  let page = await getMileagePage();
  if (isMileageLoggedOut(page.status, page.html)) {
    await EroomAuthService.login(expectedOwner);
    page = await getMileagePage();
    if (isMileageLoggedOut(page.status, page.html)) throw new EroomAuthError();
  }
  const parsed = parseMileagePage(page.html, nowMs);
  if (!parsed) throw new Error('이룸 마일리지 정보를 읽지 못했어요.');
  return parsed;
}
