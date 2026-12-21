import { HttpClient } from './httpClient';
import { USER_AGENT } from './lmsAuth';
import { fetchBoard, fromCode } from './homepageScraper';
import type { HomepageNotice } from '../types';
import type { SchoolSource } from '../data/schoolSources';

/**
 * 학교 홈페이지(K2Web) 밖의 새 글 출처: 도서관, SW중심대학사업단, 대학일자리플러스센터, 한신학보.
 * 모두 로그인 없이 받는다. 구조는 2026-12-12 Chrome으로 확인 (메모리 school-sites-survey).
 * 글 번호(artclNo)는 출처마다 새 글일수록 커지는 번호, url은 휴대폰 화면으로 열리는 주소.
 */
export const HSLIB_BASE = 'https://hslib.hs.ac.kr';
export const SW_BASE = 'https://swuniv.hs.ac.kr';
export const JOB_BASE = 'https://job.hs.ac.kr';
export const HIM_BASE = 'https://him.hs.ac.kr';

/** 엔티티만 푼다 (JSON 값, RSS CDATA처럼 태그가 아닌 글자: '<기획>'·'<주>'를 지우면 안 됨) */
const unescape = (s: string) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (m, d) => fromCode(d, m))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** HTML 조각 → 글자 (태그를 지우고 엔티티를 풂) */
const decode = (s: string) => unescape(s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ''));

/** RSS 값: CDATA 안은 글자 그대로(엔티티만), 밖은 HTML처럼 */
const rssText = (s: string) => {
  const cdata = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return cdata ? unescape(cdata[1]) : decode(s);
};

/** '2026-12-10', '2026-12-10 10:50:08' → '2026.12.10' (학교 공지 읽음·정렬이 쓰는 모양) */
const dotDate = (s?: string) => {
  const m = (s || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : '';
};

/**
 * 도서관 공지 목록. 행: `<tr onclick="go_view('4976','default_notice_view');"><th>157</th>
 * <td class="text-left"><a href="#link"><span class='socialHSLIB'>공지</span>제목<span class="icon_list_new">N</span></a>…
 * <td class="hidden-xs hidden-sm">2026-12-10</td>`. 번호 칸이 숫자가 아니면 고정 글.
 */
export function parseHslibList(html: string, sourceId: string): HomepageNotice[] {
  const out: HomepageNotice[] = [];
  for (const row of (html || '').split(/<tr\b/).slice(1)) {
    const go = row.match(/go_view\('(\d+)'\s*,\s*'([a-z_]+)'\)/);
    if (!go) continue;
    const a = row.match(/<a\b[^>]*>([\s\S]*?)<\/a>/);
    const title = decode((a ? a[1] : '').replace(/<span class=["'](?:socialHSLIB|icon_list_new)["'][^>]*>[\s\S]*?<\/span>/g, ''));
    const date = row.match(/<td class="hidden-xs hidden-sm">\s*(\d{4}-\d{2}-\d{2})\s*<\/td>/);
    out.push({
      boardId: sourceId,
      artclNo: go[1],
      title,
      author: '도서관',
      dateStr: dotDate(date?.[1]),
      pinned: !/<th>\s*\d+\s*<\/th>/.test(row),
      url: `${HSLIB_BASE}/sb/${go[2]}.mir?sb_no=${go[1]}`,
    });
  }
  return out;
}

/**
 * SW중심대학사업단 공지 (그누보드). 행: `<tr class="bo_notice">`(고정) 또는 `<tr class="">`,
 * `<a href="https://swuniv.hs.ac.kr/07_01/329"><span class="ti">제목</span>`, `sv_member`, `td_datetime`.
 */
export function parseSwNoticeList(html: string, sourceId: string): HomepageNotice[] {
  const out: HomepageNotice[] = [];
  const seen = new Set<string>(); // 고정 글이 일반 목록에도 한 번 더 나올 수 있음
  for (const row of (html || '').split(/<tr\b/).slice(1)) {
    const link = row.match(/href="(?:https?:\/\/swuniv\.hs\.ac\.kr)?\/07_01\/(\d+)(?:[?#][^"]*)?"/);
    if (!link || seen.has(link[1])) continue;
    seen.add(link[1]);
    const title = row.match(/<span class="ti">([\s\S]*?)<\/span>/);
    const author = row.match(/class="sv_member">([\s\S]*?)<\/span>/);
    const date = row.match(/class="td_datetime">([\s\S]*?)<\/td>/);
    const cls = row.match(/^[^>]*class="([^"]*)"/);
    out.push({
      boardId: sourceId,
      artclNo: link[1],
      title: decode(title ? title[1] : ''),
      author: decode(author ? author[1] : ''),
      dateStr: dotDate(date?.[1]),
      pinned: /(^|\s)bo_notice(\s|$)/.test(cls?.[1] || ''),
      url: `${SW_BASE}/07_01/${link[1]}`,
    });
  }
  return out;
}

/**
 * SW중심대학사업단 프로그램 신청 목록 (/06/01.php). 항목: `<li><a href="?wr_id=1667&amp;cate=7&amp;page=">`,
 * `<span class="tag register">접수중</span>`, `.txtW`의 첫 `<p class="ti">`가 제목, `<p class="date">시작 ~ <br>끝</p>`.
 * 날짜(dateStr)는 모집 시작일. 상태(접수중·마감)는 작성자 칸에.
 */
export function parseSwProgramList(html: string, sourceId: string): HomepageNotice[] {
  const out: HomepageNotice[] = [];
  const seen = new Set<string>();
  // 카드 안에 <li>(모집기간)가 또 있어 <li>로 나누면 잘림 → 카드 전체를 감싼 <a> 단위로
  for (const m of (html || '').matchAll(/<a\b[^>]*\bhref="[^"]*[?&](?:amp;)?wr_id=(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g)) {
    const link = [m[0], m[1]];
    const item = m[2];
    if (seen.has(link[1])) continue;
    const at = item.indexOf('txtW');
    if (at < 0) continue; // 카드가 아닌 같은 글 링크(배너 등)는 건너뜀 (seen에 넣지 않음)
    const txt = item.slice(at);
    const title = txt.match(/<p class="ti">([\s\S]*?)<\/p>/);
    if (!title) continue;
    seen.add(link[1]);
    const status = item.match(/<span class="tag [^"]*">([\s\S]*?)<\/span>/);
    const period = item.match(/<p class="date">([\s\S]*?)<\/p>/);
    const periodText = period ? decode(period[1]) : '';
    out.push({
      boardId: sourceId,
      artclNo: link[1],
      title: decode(title[1]),
      author: status ? decode(status[1]) : '',
      dateStr: dotDate(periodText),
      pinned: false,
      url: `${SW_BASE}/06/01.php?wr_id=${link[1]}`,
      ...(periodText ? { period: periodText } : {}),
    });
  }
  return out;
}

type JobItem = Record<string, string | number | null | undefined>;
const jobList = (json: unknown): JobItem[] => {
  const j = typeof json === 'string' ? (() => { try { return JSON.parse(json); } catch { return null; } })() : json;
  const list = (j as { body?: { list?: unknown } })?.body?.list;
  return Array.isArray(list) ? (list as JobItem[]) : [];
};

/** 대학일자리플러스센터 공지 (getBoardContentSummaryList 응답 {code, body:{total_count, list}}) */
export function parseJobBoard(json: unknown, sourceId: string): HomepageNotice[] {
  return jobList(json)
    .filter(it => it.id != null && it.title)
    .map(it => ({
      boardId: sourceId,
      artclNo: String(it.id),
      title: unescape(String(it.title)),
      author: '일자리센터',
      dateStr: dotDate(String(it.registered_date || it.effective_start_date || '')),
      pinned: String(it.is_always_on_top) === '1',
      url: `${JOB_BASE}/?m1=board&m2=board_detail&menu_id=1029&board_content_id=${it.id}&board_id=${it.board_id || 1000}`,
    }));
}

/** 대학일자리플러스센터 채용 (getJobPostingSummaryList). 마감 9999-12-30은 상시 채용 */
export function parseJobPosting(json: unknown, sourceId: string): HomepageNotice[] {
  return jobList(json)
    .filter(it => it.id != null && it.title)
    .map(it => {
      const start = dotDate(String(it.posting_start_date || ''));
      const endRaw = String(it.posting_end_date || '');
      const end = endRaw.startsWith('9999') ? '상시' : dotDate(endRaw);
      const n: HomepageNotice = {
        boardId: sourceId,
        artclNo: String(it.id),
        title: unescape(String(it.title)),
        author: it.company_name ? unescape(String(it.company_name)) : '',
        dateStr: dotDate(String(it.registered_date || '')) || start,
        pinned: false,
        url: `${JOB_BASE}/?m1=recruitment&m2=recruitment_info&menu_id=1012&id=${it.id}`,
      };
      if (start || end) n.period = `${start} ~ ${end}`.trim();
      return n;
    });
}

/**
 * 한신학보 RSS (/rss/allArticle.xml): <item><title/><link>http://him.hs.ac.kr/news/articleView.html?idxno=1547</link>
 * <author/><pubDate>2026-12-11 11:54:10</pubDate>. 링크가 http라 https로 바꿈. 같은 주소를 휴대폰으로 열면 휴대폰 화면.
 */
export function parseRss(xml: string, sourceId: string): HomepageNotice[] {
  const out: HomepageNotice[] = [];
  for (const item of (xml || '').split(/<item\b/).slice(1)) {
    const tag = (t: string) => {
      const m = item.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`));
      return m ? rssText(m[1]) : '';
    };
    const link = tag('link');
    const no = link.match(/idxno=(\d+)/);
    if (!no) continue;
    out.push({
      boardId: sourceId,
      artclNo: no[1],
      title: tag('title'),
      author: tag('author'),
      dateStr: dotDate(tag('pubDate')),
      pinned: false,
      url: `${HIM_BASE}/news/articleView.html?idxno=${no[1]}`,
    });
  }
  return out;
}

const headers = { 'User-Agent': USER_AGENT, 'Accept-Language': 'ko-KR,ko;q=0.9' };
const text = (r: { data?: unknown }) => (typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? ''));
const check = (r: { status?: number }, what: string) => {
  if (r.status && r.status >= 400) throw new Error(`${what} HTTP ${r.status}`);
};

/** 일자리센터 API: 폼 POST, X-Requested-With가 있어야 JSON이 옴 */
async function jobApi(path: string, form: Record<string, string>): Promise<unknown> {
  const r = await HttpClient.post({
    url: `${JOB_BASE}${path}`,
    headers: {
      ...headers,
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Origin: JOB_BASE,
      Referer: `${JOB_BASE}/`,
    },
    data: new URLSearchParams(form).toString(),
  });
  check(r, `일자리센터 ${path}`);
  return r.data;
}

/** 출처 하나의 최신 목록 (첫 쪽) */
export async function fetchSource(src: SchoolSource): Promise<HomepageNotice[]> {
  switch (src.kind) {
    case 'k2':
      return fetchBoard(src.id);
    case 'hslib': {
      const r = await HttpClient.get({ url: `${HSLIB_BASE}/sb/${src.page}_list.mir`, headers });
      check(r, src.name);
      return parseHslibList(text(r), src.id);
    }
    case 'swNotice': {
      const r = await HttpClient.get({ url: `${SW_BASE}/bbs/board.php`, params: { bo_table: '07_01' }, headers });
      check(r, src.name);
      return parseSwNoticeList(text(r), src.id);
    }
    case 'swProgram': {
      const r = await HttpClient.get({ url: `${SW_BASE}/06/01.php`, headers });
      check(r, src.name);
      return parseSwProgramList(text(r), src.id);
    }
    case 'jobBoard':
      return parseJobBoard(
        await jobApi('/api/board/getBoardContentSummaryList', {
          isAvailable: '1', isDeleted: '0', page: '1', count: '10', includeBody: '0', parentBoardContentId: '-1',
          onlyAlwaysOnTop: '0', ignoreAlwaysOnTop: '1', withAlwaysOnTop: '0', boardTypeCode: '1', boardIdList: '1000', language: 'ko',
        }),
        src.id
      );
    case 'jobPosting': {
      // 추천채용(학교가 고른 공고)은 일반 목록에 안 나오고 따로 와서 둘 다 받아 합침 (2026-12-12 확인)
      const form = { isExternal: '0', isAvailable: '1', isDeleted: '0', page: '1', count: '10', language: 'ko' };
      const [plain, picked] = await Promise.all([
        jobApi('/api/career/getJobPostingSummaryList', form),
        jobApi('/api/career/getJobPostingSummaryList', { ...form, isRecommended: '1' }),
      ]);
      const byId = new Map<string, HomepageNotice>();
      for (const n of [...parseJobPosting(picked, src.id), ...parseJobPosting(plain, src.id)]) byId.set(n.artclNo, n);
      return [...byId.values()].sort((a, b) => Number(b.artclNo) - Number(a.artclNo));
    }
    case 'rss': {
      const r = await HttpClient.get({ url: `${HIM_BASE}/rss/allArticle.xml`, headers });
      check(r, src.name);
      return parseRss(text(r), src.id);
    }
  }
}
