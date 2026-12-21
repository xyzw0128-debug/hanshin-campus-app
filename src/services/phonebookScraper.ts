import { HttpClient } from './httpClient';
import { USER_AGENT } from './lmsAuth';
import { HOMEPAGE_BASE, fromCode } from './homepageScraper';
import type { PhonebookData, PhonebookEntry } from '../types';

/**
 * 교내 전화번호부 (www.hs.ac.kr/kor/4986, 4987). 로그인 불필요, 게스트 모드에서도 사용 가능.
 * - 4986(교내 전화번호): 4열 단일 표 (소속 | 업무명 | 전화번호 | 실번호)
 * - 4987(교수 전화번호): 5열 단일 표 (소속 | 세부소속 | 이름 | 전화번호 | 실번호)
 * 자주 바뀌지 않으므로 7일 캐시.
 */
export const PHONEBOOK_ORG_URL = `${HOMEPAGE_BASE}/kor/4986/subview.do`;
export const PHONEBOOK_PROF_URL = `${HOMEPAGE_BASE}/kor/4987/subview.do`;
export const PHONEBOOK_CACHE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PHONEBOOK_HTML_CHARS = 2_000_000;

const HEADERS = {
  'User-Agent': USER_AGENT,
  Referer: `${HOMEPAGE_BASE}/kor/index.do`,
  'Accept-Language': 'ko-KR,ko;q=0.9',
};

const cleanCell = (html: string): string =>
  (html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^<>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (m, d) => fromCode(d, m))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

function extractTableRows(html: string): string[][] {
  if (!html) return [];
  const src = html.slice(0, MAX_PHONEBOOK_HTML_CHARS);
  const article = src.match(/<article\b[^<>]*id=["']_contentBuilder["'][^<>]*>([\s\S]*?)<\/article>/i)?.[1] || src;
  const tbody = article.match(/<tbody[^<>]*>([\s\S]*?)<\/tbody>/i)?.[1] || article;
  const rows: string[][] = [];
  for (const m of tbody.matchAll(/<tr\b[^<>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...m[1].matchAll(/<t[dh]\b[^<>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => cleanCell(c[1]));
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

const isHeaderRow = (cells: string[]): boolean =>
  cells[0] === '소속' && (cells[1] === '업무명' || cells[1] === '세부소속');

/** 교내 전화번호(4986) HTML 파싱: 소속 | 업무명 | 전화번호 | 실번호 */
export function parseOrgPhonebook(html: string): PhonebookEntry[] {
  const out: PhonebookEntry[] = [];
  for (const cells of extractTableRows(html)) {
    if (cells.length < 3 || isHeaderRow(cells)) continue;
    const [dept, subDept, phone, room = ''] = cells;
    if (!dept && !subDept) continue;
    if (!phone) continue;
    out.push({ kind: 'org', dept, subDept, name: '', phone, room });
  }
  return out;
}

/** 교수 전화번호(4987) HTML 파싱: 소속 | 세부소속 | 이름 | 전화번호 | 실번호 */
export function parseProfPhonebook(html: string): PhonebookEntry[] {
  const out: PhonebookEntry[] = [];
  for (const cells of extractTableRows(html)) {
    if (cells.length < 4 || isHeaderRow(cells)) continue;
    const [dept, subDept, name, phone, room = ''] = cells;
    if (!name && !dept) continue;
    if (!phone) continue;
    out.push({ kind: 'prof', dept, subDept, name, phone, room });
  }
  return out;
}

async function fetchHtml(url: string, label: string): Promise<string> {
  const resp = await HttpClient.get({ url, headers: HEADERS });
  if (resp.status && resp.status >= 400) throw new Error(`${label} HTTP ${resp.status}`);
  const html = typeof resp.data === 'string' ? resp.data : String(resp.data ?? '');
  if (html.length > MAX_PHONEBOOK_HTML_CHARS) throw new Error(`${label} 응답이 너무 큽니다.`);
  return html;
}

/** 교내 부서 + 교수 전화번호부 일괄 조회 (한쪽이 실패해도 다른 쪽은 반환하고 partial=true로 표시, 둘 다 실패 시 예외) */
export async function fetchPhonebook(nowMs: number = Date.now()): Promise<PhonebookData> {
  const [orgRes, profRes] = await Promise.allSettled([
    fetchHtml(PHONEBOOK_ORG_URL, '교내 전화번호부').then(parseOrgPhonebook),
    fetchHtml(PHONEBOOK_PROF_URL, '교수 전화번호부').then(parseProfPhonebook),
  ]);
  const entries: PhonebookEntry[] = [];
  const orgOk = orgRes.status === 'fulfilled' && orgRes.value.length > 0;
  const profOk = profRes.status === 'fulfilled' && profRes.value.length > 0;
  if (orgOk) entries.push(...orgRes.value);
  if (profOk) entries.push(...profRes.value);
  if (!orgOk && !profOk) {
    const reason = orgRes.status === 'rejected' ? orgRes.reason : profRes.status === 'rejected' ? profRes.reason : new Error('전화번호부 파싱 결과가 비어 있습니다.');
    throw reason instanceof Error ? reason : new Error(String(reason));
  }
  return { fetchedAt: nowMs, entries, partial: !(orgOk && profOk) };
}
