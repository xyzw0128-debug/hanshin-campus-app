import { HttpClient } from './httpClient';
import { USER_AGENT } from './lmsAuth';
import { debugLog } from './debugLog';
import type { AcademicEvent, HomepageData, HomepageNotice, SchoolNoticeAttachment, SchoolNoticeDetail } from '../types';
import { BASE_SOURCES, SchoolSource, sourceById } from '../data/schoolSources';
import { fetchSource } from './schoolSources';

/**
 * 학교 홈페이지(www.hs.ac.kr) 학사일정·게시판 공지. 로그인이 필요 없고 SSO 세션과 무관하다.
 * 서버가 gzip·ETag를 지원하지 않으므로 요청 횟수를 앱에서 제한한다(학사일정 일주일에 1번, 공지 2시간에 1번).
 * 상세: docs/research-2026-11.md 2.1, 5.1
 */
export const HOMEPAGE_BASE = 'https://www.hs.ac.kr';

/**
 * 처음부터 받아 오던 게시판 (소식 > 학교 공지 기본 칩): 일반 24, 행사 273, 학사 274, 장학 275, 취업 276.
 * 출처 전체 목록은 data/schoolSources.ts. 새 글 알림은 학생이 출처별로 켠 것만 (config.schoolBoardAlerts, 기본 모두 꺼짐)
 */
export const HOMEPAGE_BOARDS: { id: string; name: string; menuId: string }[] = BASE_SOURCES.map(s => ({
  id: s.id,
  name: s.name,
  menuId: s.menuId!,
}));

/**
 * 공지 글을 브라우저로 열 주소. `/bbs/{site}/{id}/{no}/artclView.do`는 본문 조각이라
 * 휴대폰에서 PC 화면처럼 보이고 긴 줄이 잘림 → 홈페이지 목록에서 누를 때와 같은 반응형 화면
 * `/{site}/{menuId}/subview.do?enc=base64("fnct1|@@|" + 인코딩한 글 주소 + "|@@|")`로 연다.
 * 저장된 공지의 url은 예전 주소일 수 있어 K2Web 글은 열 때마다 이 함수로 만든다.
 * 바깥 기사(언론 보도)는 그 기사 주소, K2Web이 아닌 사이트는 목록에서 만든 url을 그대로.
 */
export function noticeViewUrl(n: { boardId: string; artclNo: string; url?: string; extUrl?: string }): string {
  if (n.extUrl) return toAbsoluteUrl(n.extUrl, HOMEPAGE_BASE);
  const src = sourceById(n.boardId);
  if (src && src.kind !== 'k2') return toAbsoluteUrl(n.url || '', HOMEPAGE_BASE); // K2Web이 아니면 검증된 목록 주소만 허용
  // 모르는 게시판: 'site/bbs' 또는 번호만(kor). layout=unknown이면 서버가 알맞은 화면으로 302
  const [site, bbs] = src?.site ? [src.site, src.bbs!] : n.boardId.includes('/') ? n.boardId.split('/') : ['kor', n.boardId];
  const path = `/bbs/${site}/${bbs}/${n.artclNo}/artclView.do`;
  if (!src?.menuId) return `${HOMEPAGE_BASE}${path}?layout=unknown`;
  const enc = btoa(`fnct1|@@|${encodeURIComponent(`${path}?`)}`);
  return `${HOMEPAGE_BASE}/${site}/${src.menuId}/subview.do?enc=${encodeURIComponent(enc)}`;
}

export const SCHEDULE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
/** 한 연도만 받지 못했을 때 다시 묻는 간격 */
const SCHEDULE_RETRY_MS = 24 * 60 * 60 * 1000;
export const NOTICE_INTERVAL_MS = 2 * 60 * 60 * 1000;
const NOTICE_ROWS = 5;

export const EMPTY_HOMEPAGE: HomepageData = { schedules: {}, notices: {}, lastSeenArtclNo: {} };

const decode = (s: string) =>
  s
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (m, d) => fromCode(d, m))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** 숫자 엔티티(&#128226; &#x27;) → 글자. 범위 밖이면 원문 그대로 */
export function fromCode(d: string, raw: string): string {
  const n = d[0] === 'x' || d[0] === 'X' ? parseInt(d.slice(1), 16) : Number(d);
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * yearSchdul 응답 HTML → 일정 목록.
 * 날짜는 "MM-DD (요일)" 또는 "MM-DD (요일) ~ MM-DD (요일)"로 연도가 없어서 요청한 연도를 붙이고,
 * 종료 월이 시작 월보다 작으면(12-15 ~ 01-06) 종료일을 다음 해로 본다.
 */
export function parseYearSchedule(html: string, year: number): AcademicEvent[] {
  const events: AcademicEvent[] = [];
  const re = /<dt>\s*<span[^>]*>([\s\S]*?)<\/span>\s*<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html || ''))) {
    const rawDate = decode(m[1]);
    const dates = [...rawDate.matchAll(/(\d{1,2})-(\d{1,2})/g)].map(d => [Number(d[1]), Number(d[2])]);
    if (dates.length === 0) continue;
    const [sm, sd] = dates[0];
    const [em, ed] = dates[dates.length - 1];
    const endYear = em < sm ? year + 1 : year;
    const title = decode(m[2]);
    if (!title) continue;
    const startDate = `${year}-${pad(sm)}-${pad(sd)}`;
    const endDate = `${endYear}-${pad(em)}-${pad(ed)}`;
    const idMatch = m[2].match(/set_layer\(\s*'(\d+)'/);
    events.push({
      id: idMatch ? idMatch[1] : `${startDate}_${title}`,
      title,
      startDate,
      endDate,
      rawDate,
    });
  }
  return events;
}

/**
 * artclList 응답 HTML → 공지 목록 (고정 공지는 pinned). 게시판 모양이 두 가지:
 * - 표형: `<tbody><tr>` 행, 제목 `_artclTdTitle`(본문은 <strong>), 작성자·날짜 칸
 * - 카드형(학과 게시판 일부): `<li><a class="artclLinkView">`, 제목 `.artclTitle`, 작성자 `<dt>작성자</dt><dd>`. 날짜 없음
 * 글 번호는 `jf_viewArtcl('site', 'bbs', '번호'[, '바깥 주소'])` 또는 href에서. 언론 보도는 href가 '#'이고 넷째 인자가 기사 주소.
 */
export function parseBoardList(html: string, boardId: string): HomepageNotice[] {
  const out: HomepageNotice[] = [];
  const src = html || '';
  const isArticle = (r: string) => /jf_viewArtcl\(|\/artclView\.do/.test(r);
  // 표형: 글 링크가 있는 <tr>. 카드형 글의 본문 미리보기에 <table>이 들어 있을 수 있어,
  // <tbody>가 있다는 것만으로 표형이라 보지 않고 글 행이 있는지로 가른다
  const tbody = src.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
  const tableRows = tbody ? tbody[1].split(/<tr\b/).slice(1).filter(isArticle) : [];
  const card = tableRows.length === 0 && /class="artclLinkView"/.test(src);
  if (tableRows.length === 0 && !card) return out;
  const rows = card ? src.split(/<li\b/).slice(1).filter(r => /class="artclLinkView"/.test(r)) : tableRows;
  for (const row of rows) {
    const call = row.match(/jf_viewArtcl\('[^']*',\s*'\d+',\s*'(\d+)'(?:,\s*'([^']*)')?\)/);
    const href = row.match(/href="[^"]*\/bbs\/[A-Za-z_0-9]+\/\d+\/(\d+)\/artclView\.do[^"]*"/);
    const artclNo = call?.[1] || href?.[1];
    if (!artclNo) continue;
    let title: string;
    if (card) {
      const t = row.match(/class="artclTitle"[^>]*>([\s\S]*?)<\/div>/);
      title = decode(t ? t[1] : '');
    } else {
      const strong = row.match(/<strong>([\s\S]*?)<\/strong>/);
      const titleCell = row.match(/class="_artclTdTitle"[^>]*>([\s\S]*?)<\/td>/);
      title = decode(strong ? strong[1] : titleCell ? titleCell[1].replace(/<span[\s\S]*?<\/span>/g, '') : '');
    }
    const cell = (cls: string) => {
      const c = row.match(new RegExp(`class="${cls}"[^>]*>([\\s\\S]*?)</td>`));
      return c ? decode(c[1]) : '';
    };
    const writer = card ? row.match(/<dt>\s*작성자\s*<\/dt>\s*<dd>([\s\S]*?)<\/dd>/) : null;
    const ext = call?.[2]?.replace(/&amp;/g, '&');
    const extUrl = ext && /^https?:\/\//.test(ext) ? ext : undefined;
    const n: HomepageNotice = {
      boardId,
      artclNo,
      title,
      author: card ? (writer ? decode(writer[1]) : '') : cell('_artclTdWriter'),
      dateStr: card ? '' : cell('_artclTdRdate'),
      pinned: /_artclNotice/.test(row),
      url: '',
    };
    if (extUrl) n.extUrl = extUrl;
    n.url = noticeViewUrl(n);
    out.push(n);
  }
  return out;
}

/**
 * 새 글 판단: 이전에 본 가장 큰 글 번호보다 큰 일반 글.
 * 처음 받는 게시판(기록 없음)은 알리지 않고 기준만 잡는다. 새 글을 바로 고정하는 경우가 있어 고정 공지도 포함한다.
 */
export function findNewNotices(notices: HomepageNotice[], lastSeen: number | undefined): HomepageNotice[] {
  if (!lastSeen) return [];
  const seen = new Set<string>();
  return notices.filter(n => {
    if (Number(n.artclNo) <= lastSeen || seen.has(n.artclNo)) return false;
    seen.add(n.artclNo);
    return true;
  });
}

/** 받아 올 학사일정 연도: 올해, 11~12월엔 다음 해도 */
export function scheduleYears(now: Date): number[] {
  const y = now.getFullYear();
  return now.getMonth() >= 10 ? [y, y + 1] : [y];
}

// Accept-Language가 없으면 요일이 영어("Tue")로 옴
const headers = {
  'User-Agent': USER_AGENT,
  Referer: `${HOMEPAGE_BASE}/kor/index.do`,
  'Accept-Language': 'ko-KR,ko;q=0.9',
};

export async function fetchYearSchedule(year: number): Promise<AcademicEvent[]> {
  const resp = await HttpClient.get({
    url: `${HOMEPAGE_BASE}/schdulmanage/kor/101/yearSchdul`,
    params: { year: String(year) },
    headers,
  });
  if (resp.status && resp.status >= 400) throw new Error(`학사일정 HTTP ${resp.status}`);
  return parseYearSchedule(String(resp.data ?? ''), year);
}

/** K2Web 게시판 첫 쪽. boardId는 출처 id ('24', 'domitory/1371') */
export async function fetchBoard(boardId: string): Promise<HomepageNotice[]> {
  const src = sourceById(boardId);
  const [site, bbs] = src?.site ? [src.site, src.bbs!] : boardId.includes('/') ? boardId.split('/') : ['kor', boardId];
  const resp = await HttpClient.get({
    url: `${HOMEPAGE_BASE}/bbs/${site}/${bbs}/artclList.do`,
    params: { page: '1', row: String(NOTICE_ROWS) },
    headers,
  });
  if (resp.status && resp.status >= 400) throw new Error(`게시판 ${boardId} HTTP ${resp.status}`);
  return parseBoardList(String(resp.data ?? ''), boardId);
}

export interface HomepageSyncResult {
  data: HomepageData;
  /** 모든 게시판의 새 글 (알릴지는 호출한 쪽이 게시판별 설정으로 고름) */
  newNotices: HomepageNotice[];
  changed: boolean;
}

const dotToday = (d: Date) => `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;

/** 한 번에 보내는 출처 요청 수 (출처를 많이 켜도 학교 서버에 한꺼번에 몰리지 않게) */
const SOURCE_CONCURRENCY = 4;

async function settleLimited<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { status: 'fulfilled', value: await fn(items[i]) };
      } catch (reason) {
        out[i] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

/** 출처를 끄면 그 출처의 글·새 글 기준을 지움 (다시 켜면 처음 켠 것처럼 기준부터 잡음). 기본 5개는 지우지 않음 */
export function dropUnfollowed(data: HomepageData, sources: SchoolSource[]): HomepageData {
  const keep = new Set([...sources.map(s => s.id), ...BASE_SOURCES.map(s => s.id)]);
  const pick = <V>(r: Record<string, V> | undefined) => r && Object.fromEntries(Object.entries(r).filter(([k]) => keep.has(k)));
  const stale = (r: Record<string, unknown> | undefined) => Object.keys(r || {}).some(k => !keep.has(k));
  if (!stale(data.notices) && !stale(data.lastSeenArtclNo) && !stale(data.readBaseline)) return data;
  return { ...data, notices: pick(data.notices) || {}, lastSeenArtclNo: pick(data.lastSeenArtclNo) || {}, readBaseline: pick(data.readBaseline) };
}

/**
 * 기한이 지난 것만 다시 받는다 (학사일정 일주일에 1번, 공지 2시간에 1번). force면 기한 무시.
 * sources: 받을 출처 (기본 5개 + 켠 출처, data/schoolSources.followedSources). 한 번도 받지 않은 출처는 기한과 관계없이 받는다.
 * 게시판·연도 하나가 실패해도 이전 데이터를 남기고 나머지는 갱신한다. 끈 출처의 글은 지운다.
 * onlyMissing: 출처를 켜고 끌 때. 새로 켠 출처만 받고 끈 출처만 지움 (기한이 지났어도 학사일정·다른 출처는 받지 않음:
 *   여기서 받으면 새 글 기준이 올라가는데 알림은 보내지 않아서 그 사이 새 글 알림이 사라짐)
 */
export async function syncHomepage(
  prev: HomepageData | undefined,
  now: Date = new Date(),
  force = false,
  sources: SchoolSource[] = BASE_SOURCES,
  onlyMissing = false
): Promise<HomepageSyncResult> {
  const kept = prev ? dropUnfollowed(prev, sources) : undefined;
  const base: HomepageData = {
    schedules: { ...(kept?.schedules || {}) },
    notices: { ...(kept?.notices || {}) },
    lastSeenArtclNo: { ...(kept?.lastSeenArtclNo || {}) },
    readBaseline: { ...(kept?.readBaseline || {}) },
    scheduleFetchedAt: kept?.scheduleFetchedAt,
    noticesFetchedAt: kept?.noticesFetchedAt,
  };
  const nowMs = now.getTime();
  const newNotices: HomepageNotice[] = [];
  let changed = kept !== prev;

  // 해가 바뀌거나 11월이 되어 받을 연도가 늘면 일주일을 기다리지 않음
  const years = scheduleYears(now);
  const scheduleDue =
    !onlyMissing &&
    (force ||
      !base.scheduleFetchedAt ||
      nowMs - base.scheduleFetchedAt >= SCHEDULE_INTERVAL_MS ||
      (years.some(y => !(String(y) in base.schedules)) && nowMs - base.scheduleFetchedAt >= SCHEDULE_RETRY_MS));
  const noticesDue = !onlyMissing && (force || !base.noticesFetchedAt || nowMs - base.noticesFetchedAt >= NOTICE_INTERVAL_MS);
  // 기한 전이어도 새로 켠 출처(받은 적 없음)는 받음. 이때는 받은 시각을 바꾸지 않음
  const toFetch = noticesDue ? sources : sources.filter(s => !(s.id in base.notices));

  const tasks: Promise<void>[] = [];
  if (scheduleDue) {
    tasks.push(
      Promise.allSettled(years.map(y => fetchYearSchedule(y))).then(results => {
        let ok = false;
        results.forEach((r, i) => {
          if (r.status === 'fulfilled') {
            // 받아 둔 일정이 있는데 빈 화면이 오면 지우지 않음 (학기 판단에도 씀). 다음 해는 아직 비어 있을 수 있어 처음이면 빈 결과도 저장
            const year = String(years[i]);
            if (!r.value.length && base.schedules[year]?.length) return;
            base.schedules[year] = r.value;
            ok = true;
          } else {
            debugLog('homepage', '학사일정 실패', { year: years[i], error: String(r.reason?.message || r.reason) });
          }
        });
        // 2년 전 이전 일정은 정리
        for (const y of Object.keys(base.schedules)) {
          if (Number(y) < now.getFullYear() - 1) delete base.schedules[y];
        }
        if (ok) {
          base.scheduleFetchedAt = nowMs;
          changed = true;
        }
      })
    );
  }
  if (toFetch.length > 0) {
    tasks.push(
      settleLimited(toFetch, SOURCE_CONCURRENCY, fetchSource).then(results => {
        let ok = false;
        results.forEach((r, i) => {
          const src = toFetch[i];
          if (r.status !== 'fulfilled') {
            debugLog('homepage', '게시판 실패', { board: src.id, error: String(r.reason?.message || r.reason) });
            return;
          }
          const list = r.value;
          if (list.length === 0) return; // 페이지 구조가 바뀌었거나 빈 응답 → 기존 데이터 유지
          ok = true;
          const lastSeen = base.lastSeenArtclNo[src.id];
          newNotices.push(...findNewNotices(list, lastSeen));
          const maxNo = Math.max(...list.map(n => Number(n.artclNo) || 0));
          base.lastSeenArtclNo[src.id] = Math.max(lastSeen || 0, maxNo);
          // 기본 5개 밖 출처를 처음 받음: 지금 있는 글은 읽은 것으로 (기본 5개는 예전처럼 schoolReadFrom 날짜로)
          if (!src.base && !(src.id in base.notices) && base.readBaseline![src.id] === undefined) base.readBaseline![src.id] = maxNo;
          // 날짜 없는 글(카드형)은 처음 본 날을 남김: 이전 목록에 있던 글은 그 값을, 새 글(이전 최대 번호보다 큼)만 오늘로.
          // 처음 받는 출처의 글, 글이 지워져 2쪽에서 올라온 옛 글은 비워 둠
          const prevSeen = new Map((base.notices[src.id] || []).map(n => [n.artclNo, n.seenDate]));
          base.notices[src.id] = list.map(n => {
            if (n.dateStr) return n;
            const isNew = lastSeen !== undefined && (Number(n.artclNo) || 0) > lastSeen;
            const seen = prevSeen.has(n.artclNo) ? prevSeen.get(n.artclNo) : isNew ? dotToday(now) : undefined;
            return seen ? { ...n, seenDate: seen } : n;
          });
        });
        if (ok) {
          if (noticesDue) base.noticesFetchedAt = nowMs;
          changed = true;
        }
      })
    );
  }
  await Promise.all(tasks);
  if (changed) {
    debugLog('homepage', '홈페이지 갱신', {
      schedule: scheduleDue,
      notices: toFetch.length,
      events: Object.values(base.schedules).reduce((s, l) => s + l.length, 0),
      newNotices: newNotices.length,
    });
  }
  return { data: base, newNotices, changed };
}

/**
 * 마감 알림을 거는 학사일정: 학생이 무언가 해야 하는 신청·등록·납부·휴복학·정정 일정.
 * '기간'만으로 고르면 기말고사기간·성적입력기간(교수 일정)까지 들어가서 뺐다.
 */
// 종합정보 신청 기간 쪽(DEADLINE_NAME_RE)과 맞춤: 겹치는 일정은 홈페이지 쪽만 알리므로 여기서 빠지면 양쪽 다 빠짐
const DEADLINE_TITLE_RE = /신청|등록|납부|휴학|복학|정정|이의|평가/;

/** 학사일정 마감 시각: 시간 정보가 없어서 종료일 18:00으로 둔다 (알림: 전날 18:00, 당일 15:00) */
export function scheduleDeadlineMs(e: AcademicEvent): number {
  const [y, m, d] = e.endDate.split('-').map(Number);
  return new Date(y, m - 1, d, 18, 0, 0).getTime();
}

/** 다가오는 마감 일정 (종료가 지나지 않은 신청·등록·납부 일정, 마감 순) */
export function upcomingScheduleDeadlines(data: HomepageData | undefined, nowMs: number = Date.now()): AcademicEvent[] {
  const seen = new Set<string>();
  const out: AcademicEvent[] = [];
  for (const list of Object.values(data?.schedules || {})) {
    for (const e of list) {
      if (!DEADLINE_TITLE_RE.test(e.title) || seen.has(e.id)) continue;
      if (scheduleDeadlineMs(e) <= nowMs) continue;
      seen.add(e.id);
      out.push(e);
    }
  }
  return out.sort((a, b) => scheduleDeadlineMs(a) - scheduleDeadlineMs(b));
}

const MAX_DETAIL_HTML_CHARS = 2_000_000;

/** 학교 공식 도메인(*.hs.ac.kr)의 http/https 주소인지 확인 (비-K2Web 본문 요청 CSP 우회 방어 · M-1) */
export function isAllowedSchoolHost(href: string): boolean {
  try {
    const u = new URL(href);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const h = u.hostname.toLowerCase();
    return h === 'hs.ac.kr' || h.endsWith('.hs.ac.kr');
  } catch {
    return false;
  }
}

/** HTML 엔티티·제어문자 제거 후 http/https 절대 URL만 허용 (javascript:/data:/file:/intent: 및 탭 우회 차단) */
export function toAbsoluteUrl(raw: string, base: string): string {
  const unescaped = (raw || '')
    .replace(/&amp;/gi, '&')
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (m, d) => fromCode(d, m))
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim();
  if (!unescaped || unescaped === '#') return '';
  try {
    const u = new URL(unescaped, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

/** 중첩 태그를 세어 지정 class 토큰 중 하나를 정확히 가진 첫 블록의 내부 HTML을 반환 */
function extractBalancedClassBlock(html: string, classTokens: string[], tags: string[] = ['div', 'article', 'section']): string {
  const tokenSet = new Set(classTokens);
  const tagSet = new Set(tags);
  const openRe = /<([a-zA-Z][\w-]*)\b([^<>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(html)) !== null) {
    const tag = m[1].toLowerCase();
    if (!tagSet.has(tag)) continue;
    const cls = m[2].match(/\bclass\s*=\s*(["'])([\s\S]*?)\1/i)?.[2] || '';
    if (!cls.split(/\s+/).some(t => tokenSet.has(t))) continue;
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
    return html.slice(start, start + 50_000);
  }
  return '';
}

/** HTML 조각 → 줄바꿈을 보존한 평문 (공지 본문 미리보기용) */
function htmlToMultilineText(html: string): string {
  return (html || '')
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|dd|dt|blockquote)>/gi, '\n')
    .replace(/<[^<>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (m, d) => fromCode(d, m))
    .replace(/&amp;/g, '&')
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''))
    .join('\n')
    .trim();
}

/**
 * K2Web 공지 상세 HTML (`/bbs/{site}/{bbs}/{artclNo}/artclView.do`) 파싱.
 * 제목·작성자·작성일·본문 평문·인라인 이미지·첨부파일 다운로드 링크를 추출한다.
 */
export function parseK2NoticeDetail(
  html: string,
  meta: { boardId: string; artclNo: string; title?: string; author?: string; dateStr?: string; url?: string }
): SchoolNoticeDetail {
  const src = (html || '').slice(0, MAX_DETAIL_HTML_CHARS);
  const titleRaw = src.match(/<h2\b[^<>]*class="[^"]*\bartclViewTitle\b[^"]*"[^<>]*>([\s\S]*?)<\/h2>/i)?.[1];
  const title = (titleRaw ? decode(titleRaw) : '') || meta.title || '';

  const headBlock = extractBalancedClassBlock(src, ['artclViewHead'], ['div']);
  const headField = (label: string) => {
    const m = headBlock.match(new RegExp(`<dt[^<>]*>\\s*${label}\\s*</dt>\\s*<dd[^<>]*>([\\s\\S]*?)</dd>`, 'i'));
    return m ? decode(m[1]) : '';
  };
  const author = headField('작성자') || meta.author || '';
  const dateStr = headField('작성일') || meta.dateStr || '';

  const bodyHtml = extractBalancedClassBlock(src, ['artclView'], ['div']);
  const bodyText = htmlToMultilineText(bodyHtml);

  const images: string[] = [];
  for (const im of bodyHtml.matchAll(/<img\b[^<>]*\bsrc=["']([^"']+)["']/gi)) {
    const u = toAbsoluteUrl(im[1], HOMEPAGE_BASE);
    if (u && !images.includes(u)) images.push(u);
  }

  const attachments: SchoolNoticeAttachment[] = [];
  const fileSection =
    src.match(/<dt\b[^<>]*class="[^"]*\bartclLabel\b[^"]*"[^<>]*>\s*첨부파일\s*<\/dt>\s*<dd[^<>]*>([\s\S]*?)<\/dd>/i)?.[1] || '';
  const fileScan = fileSection || src;
  for (const am of fileScan.matchAll(/<a\b[^<>]*\bhref=["']([^"']*\/download\.do[^"']*)["'][^<>]*>([\s\S]*?)<\/a>/gi)) {
    const url = toAbsoluteUrl(am[1], HOMEPAGE_BASE);
    const name = decode(am[2]);
    if (url && name && !attachments.some(a => a.url === url)) {
      attachments.push({ name, url });
    }
  }

  const url = meta.url || noticeViewUrl({ boardId: meta.boardId, artclNo: meta.artclNo });
  return { boardId: meta.boardId, artclNo: meta.artclNo, title, author, dateStr, bodyText, attachments, images, url };
}

/**
 * 학교 공지 본문·첨부 온디맨드 조회 (열 때만 호출).
 * - 바깥 기사(`extUrl`)는 원문 링크만 반환.
 * - K2Web 출처는 경량 본문 조각(`/bbs/{site}/{bbs}/{no}/artclView.do`, ~20KB)을 직접 받는다.
 * - 비-K2Web 외부 사이트는 원문 페이지에서 안전하게 본문 추출을 시도하되, 실패해도 원문 링크를 유지한다.
 */
export async function fetchSchoolNoticeDetail(
  notice: Pick<HomepageNotice, 'boardId' | 'artclNo' | 'title' | 'author' | 'dateStr' | 'url' | 'extUrl'>
): Promise<SchoolNoticeDetail> {
  const viewUrl = noticeViewUrl(notice);
  if (notice.extUrl) {
    return {
      boardId: notice.boardId,
      artclNo: notice.artclNo,
      title: notice.title,
      author: notice.author,
      dateStr: notice.dateStr,
      bodyText: '',
      attachments: [],
      images: [],
      url: toAbsoluteUrl(notice.extUrl, HOMEPAGE_BASE),
    };
  }
  const src = sourceById(notice.boardId);
  if (!src || src.kind === 'k2') {
    const [site, bbs] = src?.site ? [src.site, src.bbs!] : notice.boardId.includes('/') ? notice.boardId.split('/') : ['kor', notice.boardId];
    const resp = await HttpClient.get({
      url: `${HOMEPAGE_BASE}/bbs/${site}/${bbs}/${notice.artclNo}/artclView.do`,
      headers,
    });
    if (resp.status && resp.status >= 400) throw new Error(`공지 상세 HTTP ${resp.status}`);
    const html = typeof resp.data === 'string' ? resp.data : String(resp.data ?? '');
    if (html.length > MAX_DETAIL_HTML_CHARS) throw new Error('공지 본문이 너무 커서 읽지 않았어요.');
    return parseK2NoticeDetail(html, { ...notice, url: viewUrl });
  }

  // 비-K2Web 외부 기관 공지: 허용된 학교 도메인(*.hs.ac.kr)일 때만 본문·첨부 best-effort 추출 (실패 시 검증된 원문 링크 폴백)
  try {
    const targetUrl = toAbsoluteUrl(notice.url || viewUrl, HOMEPAGE_BASE);
    if (!targetUrl || !isAllowedSchoolHost(targetUrl)) throw new Error('허용되지 않은 공지 주소');
    const resp = await HttpClient.get({ url: targetUrl, headers });
    if (resp.status && resp.status >= 400) throw new Error(`HTTP ${resp.status}`);
    const html = typeof resp.data === 'string' ? resp.data : '';
    if (html.length > MAX_DETAIL_HTML_CHARS) throw new Error('응답 크기 상한 초과');
    const mainHtml = extractBalancedClassBlock(html, [
      'board_view',
      'view_cont',
      'bo_v_con',
      'article-view-content-div',
      'view_content',
      'content_view',
    ]);
    const bodyText = htmlToMultilineText(mainHtml).slice(0, 8000);
    const attachments: SchoolNoticeAttachment[] = [];
    for (const am of html.matchAll(/<a\b[^<>]*\bhref=["']([^"']*(?:download|file_down|fileDown)[^"']*)["'][^<>]*>([\s\S]*?)<\/a>/gi)) {
      const u = toAbsoluteUrl(am[1], targetUrl);
      const name = decode(am[2]);
      if (u && name && !attachments.some(a => a.url === u)) attachments.push({ name, url: u });
    }
    return {
      boardId: notice.boardId,
      artclNo: notice.artclNo,
      title: notice.title,
      author: notice.author,
      dateStr: notice.dateStr,
      bodyText,
      attachments,
      images: [],
      url: targetUrl,
    };
  } catch {
    return {
      boardId: notice.boardId,
      artclNo: notice.artclNo,
      title: notice.title,
      author: notice.author,
      dateStr: notice.dateStr,
      bodyText: '',
      attachments: [],
      images: [],
      url: toAbsoluteUrl(notice.url || '', HOMEPAGE_BASE) || viewUrl,
    };
  }
}
