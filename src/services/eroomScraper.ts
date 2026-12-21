import type { NonsubjectProgram } from '../types';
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

/** 로그인 안 된 응답(로그인 화면으로 이동)인지 */
const isLoggedOut = (status: number, html: string) => (status >= 300 && status < 400) || !/id="sppiinpSearch"/.test(html);

async function getPage(page: number): Promise<{ status: number; html: string }> {
  const resp = await HttpClient.get({
    url: `${EROOM_BASE}${EROOM_LIST_PATH}`,
    params: { 'paginationInfo.currentPageNo': String(page), sort: '0002', operYySh: '0000', operSemCdSh: '0000' },
    headers: { 'User-Agent': USER_AGENT, Referer: `${EROOM_BASE}/index.do` },
    disableRedirects: true,
  });
  const html = typeof resp.data === 'string' ? resp.data : '';
  if (html.length > MAX_PAGE_CHARS) throw new Error('이룸 응답이 너무 커서 읽지 않았어요.');
  return { status: resp.status, html };
}

/**
 * 신청 마감 전인 교내비교과 (한 쪽이 모두 마감 지난 것이면 멈춤).
 * 세션이 없으면 SSO로 한 번 열고 다시 받는다. 열지 못하면 EroomAuthError
 */
export async function fetchOpenPrograms(nowMs: number = Date.now()): Promise<NonsubjectProgram[]> {
  let first = await getPage(1);
  if (isLoggedOut(first.status, first.html)) {
    await EroomAuthService.login();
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
