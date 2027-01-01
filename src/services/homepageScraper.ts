import { HttpClient } from './httpClient';
import { USER_AGENT } from './lmsAuth';
import { debugLog } from './debugLog';
import type { AcademicEvent, HomepageData, HomepageNotice } from '../types';

/**
 * 학교 홈페이지(www.hs.ac.kr) 학사일정·게시판 공지. 로그인이 필요 없고 SSO 세션과 무관하다.
 * 서버가 gzip·ETag를 지원하지 않으므로 요청 횟수를 앱에서 제한한다(학사일정 일주일에 1번, 공지 2시간에 1번).
 * 상세: docs/research-2026-11.md 2.1, 5.1
 */
export const HOMEPAGE_BASE = 'https://www.hs.ac.kr';

/**
 * 받아 오는 게시판 (소식 > 학교 공지 칩 순서): 일반 24, 행사 273, 학사 274, 장학 275, 취업 276.
 * 새 글 알림은 학생이 게시판별로 켠 것만 (config.schoolBoardAlerts, 기본 모두 꺼짐 — docs/ia-redesign.md 결정 5)
 */
export const HOMEPAGE_BOARDS: { id: string; name: string }[] = [
  { id: '24', name: '일반' },
  { id: '273', name: '행사' },
  { id: '274', name: '학사' },
  { id: '275', name: '장학' },
  { id: '276', name: '취업' },
];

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
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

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

/** artclList 응답 HTML → 공지 목록 (고정 공지는 pinned) */
export function parseBoardList(html: string, boardId: string): HomepageNotice[] {
  const out: HomepageNotice[] = [];
  const tbody = (html || '').match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
  if (!tbody) return out;
  const rows = tbody[1].split(/<tr\b/).slice(1);
  for (const row of rows) {
    const link = row.match(/href="\/bbs\/kor\/(\d+)\/(\d+)\/artclView\.do[^"]*"/);
    if (!link) continue;
    const strong = row.match(/<strong>([\s\S]*?)<\/strong>/);
    const titleCell = row.match(/class="_artclTdTitle"[^>]*>([\s\S]*?)<\/td>/);
    const title = decode(strong ? strong[1] : titleCell ? titleCell[1].replace(/<span[\s\S]*?<\/span>/g, '') : '');
    const cell = (cls: string) => {
      const c = row.match(new RegExp(`class="${cls}"[^>]*>([\\s\\S]*?)</td>`));
      return c ? decode(c[1]) : '';
    };
    out.push({
      boardId,
      artclNo: link[2],
      title,
      author: cell('_artclTdWriter'),
      dateStr: cell('_artclTdRdate'),
      pinned: /_artclNotice/.test(row),
      url: `${HOMEPAGE_BASE}/bbs/kor/${link[1]}/${link[2]}/artclView.do`,
    });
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

export async function fetchBoard(boardId: string): Promise<HomepageNotice[]> {
  const resp = await HttpClient.get({
    url: `${HOMEPAGE_BASE}/bbs/kor/${boardId}/artclList.do`,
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

/**
 * 기한이 지난 것만 다시 받는다 (학사일정 일주일에 1번, 공지 2시간에 1번). force면 기한 무시.
 * 게시판·연도 하나가 실패해도 이전 데이터를 남기고 나머지는 갱신한다.
 */
export async function syncHomepage(
  prev: HomepageData | undefined,
  now: Date = new Date(),
  force = false
): Promise<HomepageSyncResult> {
  const base: HomepageData = {
    schedules: { ...(prev?.schedules || {}) },
    notices: { ...(prev?.notices || {}) },
    lastSeenArtclNo: { ...(prev?.lastSeenArtclNo || {}) },
    scheduleFetchedAt: prev?.scheduleFetchedAt,
    noticesFetchedAt: prev?.noticesFetchedAt,
  };
  const nowMs = now.getTime();
  const newNotices: HomepageNotice[] = [];
  let changed = false;

  // 해가 바뀌거나 11월이 되어 받을 연도가 늘면 일주일을 기다리지 않고 마지막 조회 하루 뒤에 받음
  const years = scheduleYears(now);
  const scheduleDue =
    force ||
    !base.scheduleFetchedAt ||
    nowMs - base.scheduleFetchedAt >= SCHEDULE_INTERVAL_MS ||
    (years.some(y => !(String(y) in base.schedules)) && nowMs - base.scheduleFetchedAt >= SCHEDULE_RETRY_MS);
  const noticesDue = force || !base.noticesFetchedAt || nowMs - base.noticesFetchedAt >= NOTICE_INTERVAL_MS;

  const tasks: Promise<void>[] = [];
  if (scheduleDue) {
    tasks.push(
      Promise.allSettled(years.map(y => fetchYearSchedule(y))).then(results => {
        let ok = false;
        results.forEach((r, i) => {
          if (r.status === 'fulfilled') {
            ok = true;
            // 받아 둔 일정이 있는데 빈 화면이 오면 지우지 않음. 다음 해는 아직 비어 있을 수 있어 처음이면 빈 결과도 저장
            const year = String(years[i]);
            if (!r.value.length && base.schedules[year]?.length) return;
            base.schedules[year] = r.value;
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
  if (noticesDue) {
    tasks.push(
      Promise.allSettled(HOMEPAGE_BOARDS.map(b => fetchBoard(b.id))).then(results => {
        let ok = false;
        results.forEach((r, i) => {
          const board = HOMEPAGE_BOARDS[i];
          if (r.status !== 'fulfilled') {
            debugLog('homepage', '게시판 실패', { board: board.id, error: String(r.reason?.message || r.reason) });
            return;
          }
          const list = r.value;
          if (list.length === 0) return; // 페이지 구조가 바뀌었거나 빈 응답 → 기존 데이터 유지
          ok = true;
          const lastSeen = base.lastSeenArtclNo[board.id];
          newNotices.push(...findNewNotices(list, lastSeen));
          const maxNo = Math.max(...list.map(n => Number(n.artclNo) || 0));
          base.lastSeenArtclNo[board.id] = Math.max(lastSeen || 0, maxNo);
          base.notices[board.id] = list;
        });
        if (ok) {
          base.noticesFetchedAt = nowMs;
          changed = true;
        }
      })
    );
  }
  await Promise.all(tasks);
  if (changed) {
    debugLog('homepage', '홈페이지 갱신', {
      schedule: scheduleDue,
      notices: noticesDue,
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
