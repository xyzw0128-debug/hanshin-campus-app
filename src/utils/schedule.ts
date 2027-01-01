import type { AcademicEvent, ApplicationPeriod, HomepageData, NonsubjectProgram } from '../types';
import type { ReminderItem } from '../services/backgroundSync';
import { scheduleDeadlineMs, upcomingScheduleDeadlines } from '../services/homepageScraper';
import { displayEnd, programTimeMs, shortProgramTime } from './nonsubject';
import { buildPeriodReminderItems, duplicatesHomepageEvent, filterStudentPeriods, isOpenAlertName, isShortPeriod, matchingHomepageEvent, periodDays, periodDeadlineMs, MAX_ALERT_PERIOD_DAYS } from './applicationPeriods';

/**
 * 학교 일정(홈페이지 학사일정 + 종합정보 신청 기간 + 이룸 교내비교과 신청 기간)을 한 목록으로 다루고, 알림을 켤지 판단한다.
 * 알림은 학생이 고른 카테고리만, 기본 모두 꺼짐 (2026-11-28 결정, docs/archive/v2-ui/ia-redesign.md 결정 3을 대체).
 * 일정 상세에서 하나씩 켜고 끈 값(overrides)이 카테고리보다 우선.
 */

export interface ScheduleItem {
  /** 알림 itemId와 같은 체계: 학사일정 hp_schedule_<id>, 신청 기간 hs_period_<id>, 비교과 er_<encSddpbSeq> */
  id: string;
  title: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  source: 'homepage' | 'hsctis' | 'eroom';
  /** 비교과는 제목으로 분류하지 않고 늘 '비교과' */
  category?: ScheduleCategory;
  /** 비교과 카드 내용 (일정 상세에 보임) */
  program?: NonsubjectProgram;
  /** 마감 시각(종료일 18:00, 시간 정보가 없어서) */
  deadlineMs: number;
  /** 60일 넘게 열려 있거나 상시인 기간 → 목록에서 접어 둠 */
  long: boolean;
  rawDate?: string;
}

export const todayIso = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * 홈 '다가오는 학교 일정': 7일 안에 시작하거나(예정) 7일 안에 끝나는(진행 중) 일정, 가까운 날짜 순.
 * 오래 열려 있는 상시성 기간과 마감이 지난 것은 뺌
 */
export function upcomingForHome(items: ScheduleItem[], nowMs: number, days = 7, limit = 2): ScheduleItem[] {
  const today = todayIso(nowMs);
  const until = todayIso(nowMs + days * 24 * 60 * 60 * 1000);
  const keyDate = (i: ScheduleItem) => (i.startDate > today ? i.startDate : i.endDate);
  return items
    .filter(i => !i.long && i.deadlineMs > nowMs && keyDate(i) <= until)
    .sort((a, b) => keyDate(a).localeCompare(keyDate(b)) || a.deadlineMs - b.deadlineMs)
    .slice(0, limit);
}

/** 비교과 신청 기간 → 일정 항목. 마감 시각은 이룸이 준 그대로(시각이 있음), 종료일은 마감 직전 날 (…21 00:00 마감 → 20일) */
export function programScheduleItem(p: NonsubjectProgram): ScheduleItem {
  const deadlineMs = programTimeMs(p.applyEnd);
  const end = new Date(deadlineMs - 1);
  const endDate = Number.isNaN(deadlineMs) ? p.applyEnd.slice(0, 10) : todayIso(end.getTime());
  const startDate = p.applyStart.slice(0, 10);
  return {
    id: `er_${p.id}`,
    title: p.title,
    startDate: startDate <= endDate ? startDate : endDate,
    endDate,
    source: 'eroom',
    category: 'nonsubject',
    program: p,
    deadlineMs,
    long: false,
    rawDate: `${shortProgramTime(p.applyStart)} ~ ${shortProgramTime(displayEnd(p.applyEnd))}`,
  };
}

/**
 * 학사일정·신청 기간·비교과를 한 목록으로. 홈페이지 일정과 겹치는 신청 기간은 뺌.
 * programs는 이미 '나에게 해당하고 마감 전'으로 거른 것 (utils/nonsubject.ts schedulePrograms)
 */
export function buildScheduleItems(
  homepage: HomepageData | undefined,
  periods: ApplicationPeriod[] | undefined,
  programs: NonsubjectProgram[] = []
): ScheduleItem[] {
  const events: AcademicEvent[] = [];
  const seen = new Set<string>();
  for (const list of Object.values(homepage?.schedules || {})) {
    for (const e of list) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      events.push(e);
    }
  }
  const items: ScheduleItem[] = events.filter(e => /^\d{4}-\d{2}-\d{2}$/.test(e.startDate || '') && /^\d{4}-\d{2}-\d{2}$/.test(e.endDate || '')).map(e => ({
    id: `hp_schedule_${e.id}`,
    title: e.title,
    startDate: e.startDate,
    endDate: e.endDate,
    source: 'homepage',
    deadlineMs: scheduleDeadlineMs(e),
    long: false,
    rawDate: e.rawDate,
  }));
  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  const seenPeriods = new Set<string>();
  for (const p of periods || []) {
    // 같은 id가 두 번 오거나 날짜 형식이 이상한 행은 뺌 (목록 key 충돌·NaN 날짜 방지)
    if (seenPeriods.has(p.id) || !isoRe.test(p.startDate) || !isoRe.test(p.endDate)) continue;
    seenPeriods.add(p.id);
    if (duplicatesHomepageEvent(p, events)) continue;
    items.push({
      // 마감 알림(buildPeriodReminderItems)의 itemId와 같은 hs_period_ 접두어 → 알림으로 열 때 찾을 수 있게
      id: `hs_period_${p.id}`,
      title: p.name,
      startDate: p.startDate,
      endDate: p.endDate,
      source: 'hsctis',
      deadlineMs: periodDeadlineMs(p),
      long: p.always || periodDays(p) > MAX_ALERT_PERIOD_DAYS,
    });
  }
  const seenPrograms = new Set<string>();
  for (const p of programs) {
    if (seenPrograms.has(p.id) || !isoRe.test(p.applyStart.slice(0, 10)) || !isoRe.test(p.applyEnd.slice(0, 10))) continue;
    seenPrograms.add(p.id);
    items.push(programScheduleItem(p));
  }
  return items;
}

/** 진행 중(시작~종료 사이) / 예정 / 지난 묶음. 진행 중·예정은 마감 빠른 순, 지난 것은 최근 순 */
export function groupSchedule(items: ScheduleItem[], nowMs: number) {
  const today = todayIso(nowMs);
  const ongoing = items.filter(i => i.startDate <= today && today <= i.endDate);
  const upcoming = items.filter(i => i.startDate > today);
  const past = items.filter(i => i.endDate < today);
  const byStart = (a: ScheduleItem, b: ScheduleItem) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate);
  return {
    ongoing: ongoing.sort((a, b) => a.endDate.localeCompare(b.endDate)),
    upcoming: upcoming.sort(byStart),
    past: past.sort((a, b) => b.endDate.localeCompare(a.endDate)),
  };
}


// ---------- 카테고리와 알림 판단 ----------

/** 'holiday'(공휴일)는 고르는 카테고리가 아니라 달력에 빨간 날짜와 이름으로만 보임 */
export type ScheduleCategory = 'class' | 'record' | 'tuition' | 'nonsubject' | 'other' | 'holiday';

export const SCHEDULE_CATEGORIES: Array<{ id: ScheduleCategory; label: string; example: string }> = [
  { id: 'class', label: '수업·성적', example: '수강신청·시험·성적 이의신청·강의평가' },
  { id: 'record', label: '학적·전공', example: '휴학·복학·졸업·복수전공·전과' },
  { id: 'tuition', label: '등록·장학', example: '등록금 납부·장학금 신청·근로장학' },
  { id: 'nonsubject', label: '비교과', example: '이룸 교내비교과 신청 마감 (내가 신청할 수 있는 것)' },
  { id: 'other', label: '기타', example: '생활관·성빈학사·입학식 등 그 밖의 일정' },
];

/** 8개였던 예전 카테고리(~v2.0.0) → 지금 카테고리 */
const LEGACY_CATEGORY: Record<string, ScheduleCategory> = { scholarship: 'tuition', major: 'record', dorm: 'other' };

/** 저장된 알림 카테고리를 지금 목록으로 옮김: 합쳐진 것 중 하나라도 켜져 있었으면 켬. 바뀐 것이 없으면 받은 배열 그대로 */
export function migrateAlertCategories(ids: string[] | undefined): string[] | undefined {
  if (!ids?.some(id => LEGACY_CATEGORY[id])) return ids;
  return [...new Set(ids.map(id => LEGACY_CATEGORY[id] ?? id))];
}

/** 달력 막대·목록 세로선·카테고리 칩에 쓰는 색 (index.css 토큰만 사용해 라이트·다크 모두 맞음) */
export const SCHEDULE_CATEGORY_COLOR: Record<ScheduleCategory, string> = {
  class: 'var(--accent)',
  record: 'var(--info)',
  tuition: 'var(--soon)',
  nonsubject: 'var(--ok)',
  other: 'var(--ink-3)',
  holiday: 'var(--urgent)',
};

export const scheduleCategoryOf = (item: Pick<ScheduleItem, 'title' | 'category'>): ScheduleCategory =>
  (item.category && (LEGACY_CATEGORY[item.category] ?? item.category)) || categorizeSchedule(item.title);

export const scheduleCategoryLabel = (id: ScheduleCategory): string =>
  id === 'holiday' ? '공휴일' : SCHEDULE_CATEGORIES.find(c => c.id === id)?.label || '기타';

/**
 * 오늘 헤더의 한 줄: 가장 가까운 학사일정까지 남은 날 (예: '기말고사 D-19', 진행 중이면 '수강철회 진행 중').
 * 시험·수업·등록 같은 학사 일정만 보고 비교과·상시 기간은 뺀다. 보여 줄 것이 없으면 null (학기 주차는 자료가 없어 만들지 않음)
 */
export function nearestScheduleHint(items: ScheduleItem[], nowMs: number): string | null {
  const today = todayIso(nowMs);
  const days = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const list = items.filter(i => i.source !== 'eroom' && !i.long && i.deadlineMs > nowMs && scheduleCategoryOf(i) !== 'holiday');
  // 시험 일정이 있으면 먼저 (학생이 가장 많이 보는 날짜), 없으면 가장 가까운 것
  const byStart = (a: ScheduleItem, b: ScheduleItem) => a.startDate.localeCompare(b.startDate) || a.deadlineMs - b.deadlineMs;
  const upcoming = list.filter(i => i.startDate > today).sort(byStart);
  const pick =
    list.filter(i => /고사|시험/.test(i.title)).sort(byStart)[0] ||
    upcoming[0] ||
    list.sort((a, b) => a.deadlineMs - b.deadlineMs)[0];
  if (!pick) return null;
  const d = days(pick.startDate);
  return d > 0 ? `${pick.title} D-${d}` : `${pick.title} 진행 중`;
}

const HOLIDAY_RE = /신정|설날|설\s*연휴|3\.1절|삼일절|어린이날|석가탄신일|부처님\s*오신\s*날|현충일|광복절|추석|개천절|한글날|성탄절|크리스마스|제헌절|근로자의\s*날|노동절|(대체|임시)?\s*(공휴일|휴일)|지방선거|총선|대선|대통령\s*선거|국회의원\s*선거/;
/** 공휴일 이름에 학교 일정이 붙은 제목("3.1절, 1학기 개강일", "추석 연휴 보강")은 공휴일로만 보지 않음 */
const NOT_ONLY_HOLIDAY_RE = /개강|종강|수업|보강|휴강|신청|기간|등록|납부/;

const cleanHolidayName = (t: string) => t.replace(/\([^)]*\)/g, '').trim();

/**
 * 달력에 빨갛게 칠할 공휴일 (날짜 범위와 이름). "3.1절, 1학기 개강일"처럼 학교 일정과 묶인 제목은 시작일 하루만 공휴일로 봄
 */
export function holidaysOf(items: ScheduleItem[]): Array<{ name: string; startDate: string; endDate: string }> {
  const out: Array<{ name: string; startDate: string; endDate: string }> = [];
  for (const i of items) {
    if (i.source !== 'homepage') continue;
    if (scheduleCategoryOf(i) === 'holiday') {
      out.push({ name: cleanHolidayName(i.title), startDate: i.startDate, endDate: i.endDate });
      continue;
    }
    const part = i.title.split(',').find(p => categorizeSchedule(p) === 'holiday');
    if (part) out.push({ name: cleanHolidayName(part), startDate: i.startDate, endDate: i.startDate });
  }
  return out;
}

/**
 * 제목으로 분류. 순서가 중요: "특화전공결과조회"가 '공결'(수업)에 걸리지 않게 전공을 수업보다 먼저,
 * "수강신청기간(재학,복학)"은 학적이 아니라 수업, "성빈학사 입사비납부"는 등록금이 아니라 기타
 */
export function categorizeSchedule(title: string): ScheduleCategory {
  const t = title || '';
  if (HOLIDAY_RE.test(t) && !NOT_ONLY_HOLIDAY_RE.test(t)) return 'holiday';
  if (/생활관|기숙사|학사\s*입사|입사비|성빈/.test(t)) return 'other';
  if (/장학|근로/.test(t)) return 'tuition';
  if (/수강\s*(신청|취소|변경|정정|철회)|이수구분/.test(t)) return 'class';
  if (/복수전공|부전공|융합전공|연계전공|다전공|전과|전공\s*(배정|신청|결과|선택|변경)|특화전공|마이크로/.test(t)) return 'record';
  if (/등록금|납부|납입|분납|환불|(^|[^수])등록/.test(t)) return 'tuition';
  if (/휴학|복학|자퇴|재입학|졸업|학적|수료|학위/.test(t)) return 'record';
  if (/수강|성적|강의|시험|고사|이의|평가|출석|공결|보강|휴강|계절|학점|교과|개강|종강|수업/.test(t)) return 'class';
  return 'other';
}

export interface ScheduleAlertPrefs {
  scheduleAlertCategories?: string[];
  scheduleAlertOverrides?: Record<string, boolean>;
}

/**
 * 이 일정의 알림(열림·마감)을 보낼지. 카테고리 설정은 알림 후보(candidate: 신청·납부 같은 일정)에만 적용되고,
 * 후보가 아닌 일정(방학·시험 기간 등)은 일정 상세에서 직접 켠 것만 알림 → 상세 화면 토글과 실제 예약이 어긋나지 않게
 */
export function isScheduleAlertOn(item: { id: string; title: string; category?: ScheduleCategory }, prefs: ScheduleAlertPrefs, candidate = true): boolean {
  const o = prefs.scheduleAlertOverrides?.[item.id];
  if (o !== undefined) return o;
  return candidate && (prefs.scheduleAlertCategories || []).includes(scheduleCategoryOf(item));
}

/** 신청 기간 열림 알림에 쓸 화면 항목 id (홈페이지 학사일정과 겹치면 그쪽 id) */
export function periodItemId(p: ApplicationPeriod, homepageEvents: AcademicEvent[]): string {
  const hp = matchingHomepageEvent(p, homepageEvents);
  return hp ? `hp_schedule_${hp.id}` : `hs_period_${p.id}`;
}

/** 카테고리를 켜면 알림이 가는 일정 id: 마감 알림 후보 + 열림 알림 후보 */
export function scheduleAlertCandidateIds(
  homepage: HomepageData | undefined,
  periods: ApplicationPeriod[] | undefined,
  nowMs: number = Date.now(),
  programs: NonsubjectProgram[] = []
): Set<string> {
  const all = { scheduleAlertCategories: SCHEDULE_CATEGORIES.map(c => c.id) as string[] };
  const ids = new Set(buildScheduleAlertReminders(homepage, periods, all, nowMs, programs).map(r => r.id));
  const events: AcademicEvent[] = Object.values(homepage?.schedules || {}).flat();
  for (const p of filterStudentPeriods(periods || [])) {
    if (isOpenAlertName(p.name) && isShortPeriod(p)) ids.add(periodItemId(p, events));
  }
  return ids;
}

/**
 * 학교 일정 마감 알림 목록: 기본 후보(학사일정의 신청·등록·납부 일정, 신청 기간의 신청·납부 60일 이하) 중
 * 켠 카테고리 + 일정 상세에서 직접 켠 일정(후보가 아니어도). 마감이 지난 것은 뺌
 */
export function buildScheduleAlertReminders(
  homepage: HomepageData | undefined,
  periods: ApplicationPeriod[] | undefined,
  prefs: ScheduleAlertPrefs,
  nowMs: number = Date.now(),
  programs: NonsubjectProgram[] = []
): ReminderItem[] {
  const events: AcademicEvent[] = Object.values(homepage?.schedules || {}).flat();
  const candidates: ReminderItem[] = [
    ...upcomingScheduleDeadlines(homepage, nowMs).map(e => ({
      id: `hp_schedule_${e.id}`,
      kind: 'schedule' as const,
      courseNm: '', // 위젯에 "[학사] 제목"으로 보이도록 비워 둠
      title: e.title,
      deadlineStr: e.rawDate,
      deadlineMs: scheduleDeadlineMs(e),
    })),
    ...buildPeriodReminderItems(periods, nowMs, events),
  ];
  const out = candidates.filter(c => isScheduleAlertOn(c, prefs));
  // 비교과: 신청 마감 전인 것 모두 후보, 카테고리 '비교과'
  for (const p of programs) {
    const i = programScheduleItem(p);
    if (!(i.deadlineMs > nowMs)) continue;
    candidates.push({ id: i.id, kind: 'schedule', courseNm: '', title: i.title, deadlineStr: i.rawDate || '', deadlineMs: i.deadlineMs });
    if (isScheduleAlertOn(i, prefs)) out.push(candidates[candidates.length - 1]);
  }
  const have = new Set(candidates.map(c => c.id));
  const forced = Object.entries(prefs.scheduleAlertOverrides || {}).filter(([id, on]) => on && !have.has(id));
  if (forced.length > 0) {
    const byId = new Map(buildScheduleItems(homepage, periods, programs).map(i => [i.id, i]));
    for (const [id] of forced) {
      const i = byId.get(id);
      if (!i || i.deadlineMs <= nowMs) continue;
      out.push({ id, kind: 'schedule', courseNm: '', title: i.title, deadlineStr: i.rawDate || `${i.startDate} ~ ${i.endDate}`, deadlineMs: i.deadlineMs });
    }
  }
  return out.sort((a, b) => a.deadlineMs - b.deadlineMs);
}
