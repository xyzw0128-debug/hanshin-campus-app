import type { ClassAttendance, AttendanceTerm, AcademicData, AcademicEvent, ApplicationPeriod, CurrentTermGrades, HomepageData, TermRef, TimetableItem } from '../types';
import { isOldMajorRequest } from './studentRecord';

/**
 * 지금이 학기 중인지 계절학기인지 방학인지, 수강신청 기간이 언제인지를 학사일정(홈페이지)과 종합정보 `[수업]` 기간으로 판단한다.
 * 종합정보 학기 코드: 1·2 정규, 4 겨울 계절(2026년 12월 시작이면 2026-4, 2027-01-01 신청 기간 응답에서 확인),
 * 3 여름 계절(4에서 미루어 짐작한 값이라 여름에 확인 필요).
 */

const isoOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const DAY = 86_400_000;
const msOf = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};
const addDays = (iso: string, n: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  return isoOf(new Date(y, m - 1, d + n).getTime());
};
const monthOf = (iso: string) => Number(iso.slice(5, 7));
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 날짜 범위 (양 끝 포함, YYYY-MM-DD) */
export interface DateWindow {
  start: string;
  end: string;
  title: string;
}

export function homepageEvents(homepage: HomepageData | undefined): AcademicEvent[] {
  const seen = new Set<string>();
  return Object.values(homepage?.schedules || {})
    .flat()
    .filter(e => ISO_RE.test(e.startDate || '') && ISO_RE.test(e.endDate || '') && !seen.has(e.id) && !!seen.add(e.id));
}

// ---------- 학기 상태 ----------

export const sameTerm = (a: TermRef | undefined, b: TermRef | undefined): boolean => !!a && !!b && a.year === b.year && a.semester === b.semester;

export function termLabel(t: TermRef): string {
  const name = { '1': '1학기', '2': '2학기', '3': '여름계절학기', '4': '겨울계절학기' }[t.semester];
  return `${t.year}년 ${name || `${t.semester}학기`}`;
}

/** 학사일정을 모를 때 달로만 정한 정규학기 (1월은 지난해 2학기, 2~7월 1학기, 8~12월 2학기) */
export function termByMonth(nowMs: number): TermRef {
  const d = new Date(nowMs);
  const m = d.getMonth() + 1;
  return { year: String(m === 1 ? d.getFullYear() - 1 : d.getFullYear()), semester: m >= 2 && m <= 7 ? '1' : '2' };
}

/** 개강일이 속한 정규학기 */
const termOfStart = (iso: string): TermRef => ({ year: iso.slice(0, 4), semester: monthOf(iso) <= 7 ? '1' : '2' });

export interface TermStatus {
  phase: 'regular' | 'seasonal' | 'break';
  /** 정규학기 중일 때 그 학기 */
  regular?: TermRef;
  regularStart?: string;
  /** 정규학기가 끝나는 날 (기말고사 마지막 날) */
  regularEnd?: string;
  seasonal?: { term: TermRef; start: string; end: string };
  /** 방학·계절학기일 때 다음 정규학기 */
  next?: TermRef;
  /** 다음 개강일 (학사일정에 올라왔을 때만) */
  nextStart?: string;
}

const SEASONAL_TERM_RE = /계절\s*(학기|수업)/;
const SEASONAL_TASK_RE = /신청|수강|성적|등록|이의|평가|납부|취소|고사|시험/;

/** 계절학기 수업 기간 (신청·성적 일정은 빼고) */
function seasonalWindows(events: AcademicEvent[]): Array<{ term: TermRef; start: string; end: string }> {
  return events
    .filter(e => SEASONAL_TERM_RE.test(e.title) && !SEASONAL_TASK_RE.test(e.title))
    .map(e => {
      const m = monthOf(e.startDate);
      const winter = m >= 10 || m <= 3;
      const year = Number(e.startDate.slice(0, 4)) - (m <= 3 ? 1 : 0);
      return { term: { year: String(year), semester: winter ? '4' : '3' }, start: e.startDate, end: e.endDate };
    });
}

/** 정규학기 기간: 개강(수업시작일)부터 그 뒤 첫 기말고사 마지막 날까지. 기말고사를 모르면 15주 */
function regularWindows(events: AcademicEvent[]): Array<{ term: TermRef; start: string; end: string }> {
  const ends = events.filter(e => /기말\s*고사/.test(e.title) && !/계절/.test(e.title)).map(e => e.endDate).sort();
  const byTerm = new Map<string, { term: TermRef; start: string; end: string }>();
  for (const e of events) {
    if (!/개강|수업\s*시작/.test(e.title) || /계절/.test(e.title)) continue;
    const term = termOfStart(e.startDate);
    const key = `${term.year}-${term.semester}`;
    const prev = byTerm.get(key);
    if (prev && prev.start <= e.startDate) continue;
    const end = ends.find(x => x > e.startDate && msOf(x) - msOf(e.startDate) < 150 * DAY);
    byTerm.set(key, { term, start: e.startDate, end: end || addDays(e.startDate, 15 * 7 - 1) });
  }
  return [...byTerm.values()].sort((a, b) => a.start.localeCompare(b.start));
}

export function termStatus(events: AcademicEvent[], nowMs: number): TermStatus {
  const today = isoOf(nowMs);
  const regulars = regularWindows(events);
  const cur = regulars.find(w => w.start <= today && today <= w.end);
  if (cur) return { phase: 'regular', regular: cur.term, regularStart: cur.start, regularEnd: cur.end };

  const d = new Date(nowMs);
  const m = d.getMonth() + 1;
  const byMonth = termByMonth(nowMs);
  // 이번 학기 일정을 하나도 모르면 달로 판단 (3~6월 21일, 9~12월 21일은 학기 중)
  const known = regulars.some(w => sameTerm(w.term, byMonth));
  if (!known && ((m >= 3 && m <= 6) || m >= 9) && !((m === 6 || m === 12) && d.getDate() > 21)) {
    return { phase: 'regular', regular: byMonth };
  }

  const nextWindow = regulars.find(w => w.start > today);
  const next: TermRef =
    nextWindow?.term ?? (m >= 6 && m <= 9 ? { year: String(d.getFullYear()), semester: '2' } : { year: String(d.getFullYear() + (m >= 10 ? 1 : 0)), semester: '1' });
  const seasonal = seasonalWindows(events).find(w => w.start <= today && today <= w.end);
  return { phase: seasonal ? 'seasonal' : 'break', seasonal, next, nextStart: nextWindow?.start };
}

// ---------- 수강신청 기간 ----------

export type RegistrationKind = '예비 수강신청' | '수강신청' | '수강신청 변경·취소';

export interface RegistrationWindow extends DateWindow {
  kind: RegistrationKind;
}

const REGISTRATION_RE = /수강\s*(신청|취소|변경|정정)|폐강/;
const NOT_REGISTRATION_RE = /계절|교수|입력|결과|조회|특별\s*교육|대학원/;
/** 1학기 시작 전의 신입생·편입생용 일정 (재학생에게는 해당 없음) */
const NEW_STUDENT_RE = /신\s*\(?\s*편?\s*\)?\s*입생|편입생|신입생/;
const MAX_REGISTRATION_DAYS = 30;

/** 재학생 수강신청 기간. 홈페이지와 종합정보의 날짜가 서로 달라 둘 다 넣음 */
export function registrationWindows(events: AcademicEvent[], classPeriods: ApplicationPeriod[] | undefined): RegistrationWindow[] {
  const rows: DateWindow[] = [
    ...events.map(e => ({ start: e.startDate, end: e.endDate, title: e.title })),
    ...(classPeriods || []).filter(p => !p.always).map(p => ({ start: p.startDate, end: p.endDate, title: p.name })),
  ];
  const out: RegistrationWindow[] = [];
  for (const r of rows) {
    if (!REGISTRATION_RE.test(r.title) || NOT_REGISTRATION_RE.test(r.title) || NEW_STUDENT_RE.test(r.title)) continue;
    if (/1학년/.test(r.title) && monthOf(r.start) <= 3) continue;
    if (msOf(r.end) - msOf(r.start) > MAX_REGISTRATION_DAYS * DAY) continue;
    const kind: RegistrationKind = /예비/.test(r.title) ? '예비 수강신청' : /취소|변경|정정|폐강/.test(r.title) ? '수강신청 변경·취소' : '수강신청';
    out.push({ ...r, kind });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
}

/** 오늘이 수강신청 기간이면 그 종류와 끝나는 날 */
export function activeRegistration(windows: RegistrationWindow[], nowMs: number): RegistrationWindow | null {
  const today = isoOf(nowMs);
  const open = windows.filter(w => w.start <= today && today <= w.end);
  if (!open.length) return null;
  const pick = open.find(w => w.kind === '수강신청') || open[0];
  const end = open.filter(w => w.kind === pick.kind).reduce((e, w) => (w.end > e ? w.end : e), pick.end);
  return { ...pick, end };
}

/** 앞으로 시작할 예비·본 수강신청 (종류마다 가장 이른 것 하나) */
export function upcomingRegistration(windows: RegistrationWindow[], nowMs: number): RegistrationWindow[] {
  const today = isoOf(nowMs);
  return (['예비 수강신청', '수강신청'] as const)
    .map(k => windows.find(w => w.kind === k && w.start > today))
    .filter((w): w is RegistrationWindow => !!w)
    .sort((a, b) => a.start.localeCompare(b.start));
}

/** 예비 수강신청 시작부터 취소 기간 끝까지를 한 덩어리로 (45일 안에 이어지는 기간끼리) */
export function registrationSpans(windows: RegistrationWindow[]): DateWindow[] {
  const out: DateWindow[] = [];
  for (const w of windows) {
    const last = out[out.length - 1];
    if (last && msOf(w.start) - msOf(last.end) <= 45 * DAY) {
      if (w.end > last.end) last.end = w.end;
    } else out.push({ start: w.start, end: w.end, title: '수강신청' });
  }
  return out;
}

/** 수강신청이 시작된 날로 본 대상 학기 (여름 신청은 2학기, 겨울 신청은 다음 1학기) */
function termOfRegistration(iso: string): TermRef {
  const m = monthOf(iso);
  if (m >= 6 && m <= 10) return { year: iso.slice(0, 4), semester: '2' };
  return { year: String(Number(iso.slice(0, 4)) + (m >= 11 ? 1 : 0)), semester: '1' };
}

/** 취소 기간이 끝난 뒤에도 시간표를 확인하는 날수 (폐강·정정이 늦게 반영되는 경우) */
const TIMETABLE_SETTLE_DAYS = 7;

/** 시간표를 자동으로 확인할 기간: 개강 전에는 수강신청 날만, 개강부터는 취소 기간이 끝나고 1주일 뒤까지 */
export function timetableCheckWindows(events: AcademicEvent[], classPeriods: ApplicationPeriod[] | undefined): DateWindow[] {
  const windows = registrationWindows(events, classPeriods);
  const regulars = regularWindows(events);
  return registrationSpans(windows).flatMap(span => {
    const term = termOfRegistration(span.start);
    const termStart = regulars.find(w => sameTerm(w.term, term))?.start ?? `${term.year}-${term.semester === '1' ? '03' : '09'}-01`;
    const before = windows.filter(w => w.start >= span.start && w.end <= span.end && w.start < termStart);
    const last = span.end > termStart ? span.end : termStart;
    return [...before, { start: termStart, end: addDays(last, TIMETABLE_SETTLE_DAYS), title: '개강 후 수강 확정' }];
  });
}

/** 시간표를 조회할 학기: 수강신청이 시작됐으면 그 학기, 아니면 지금 학기 */
export function timetableQueryTerm(events: AcademicEvent[], classPeriods: ApplicationPeriod[] | undefined, nowMs: number): TermRef {
  const today = isoOf(nowMs);
  const span = registrationSpans(registrationWindows(events, classPeriods)).find(w => w.start <= today && today <= w.end);
  return span ? termOfRegistration(span.start) : termStatus(events, nowMs).regular ?? termByMonth(nowMs);
}

// ---------- 화면에 보일 시간표 ----------

export interface TimetableView {
  /**
   * now: 지금 듣는 시간표 · upcoming: 미리 신청해 둔 다음 학기 · vacation: 방학(지난 시간표) ·
   * stale: 학기가 시작됐는데 아직 지난 학기 것 · none: 받은 시간표 없음
   */
  mode: 'now' | 'upcoming' | 'vacation' | 'stale' | 'none';
  items: TimetableItem[];
  /** items가 어느 학기 것인지 (모르면 없음) */
  term?: TermRef;
  status: TermStatus;
}

export function timetableView(academic: AcademicData | undefined, events: AcademicEvent[], nowMs: number): TimetableView {
  const status = termStatus(events, nowMs);
  const seasonal = academic?.seasonalTimetable;
  if (status.seasonal && seasonal?.items.length && sameTerm(seasonal, status.seasonal.term)) {
    return { mode: 'now', items: seasonal.items, term: { year: seasonal.year, semester: seasonal.semester }, status };
  }
  const items = academic?.timetable || [];
  const term = academic?.timetableTerm;
  if (status.phase === 'regular') {
    if (!items.length) return { mode: 'none', items, term, status };
    return { mode: !term || sameTerm(term, status.regular) ? 'now' : 'stale', items, term, status };
  }
  if (items.length && sameTerm(term, status.next)) return { mode: 'upcoming', items, term, status };
  return { mode: 'vacation', items, term, status };
}

// ---------- 지난 학기 보기 ----------

export const termKey = (t: TermRef): string => `${t.year}-${t.semester}`;

/** 한 해 안에서의 순서: 1학기 → 여름 → 2학기 → 겨울 */
const TERM_ORDER: Record<string, number> = { '1': 1, '3': 2, '2': 3, '4': 4 };
const newestFirst = (a: TermRef, b: TermRef) =>
  b.year.localeCompare(a.year) || (TERM_ORDER[b.semester] || 9) - (TERM_ORDER[a.semester] || 9);

function uniqueTerms<T extends TermRef>(terms: T[]): T[] {
  return [...new Map(terms.map(t => [termKey(t), t])).values()].sort(newestFirst);
}

/** 시간표를 볼 수 있는 학기 (최신순): 성적이 있는 학기 + 받아 둔 시간표의 학기 */
export function timetableTerms(academic: AcademicData | undefined): TermRef[] {
  const grades = (academic?.gradeSummary?.semesters || []).map(s => ({ year: String(s.year), semester: (s.semesterCode || '').trim() }));
  const regular = (academic?.attendanceTerms || []).filter(t => /^[12]$/.test(t.semester)).map(({ year, semester }) => ({ year, semester }));
  const seasonal = academic?.seasonalTimetable;
  return uniqueTerms([
    ...grades,
    ...regular,
    ...(academic?.timetableTerm && academic.timetable.length ? [academic.timetableTerm] : []),
    ...(seasonal?.items.length ? [{ year: seasonal.year, semester: seasonal.semester }] : []),
  ].filter(t => /^\d{4}$/.test(t.year) && /^[1-4]$/.test(t.semester)));
}

/** 그 학기 시간표. 아직 받지 않았으면 undefined */
export function timetableOf(academic: AcademicData | undefined, term: TermRef): TimetableItem[] | undefined {
  if (sameTerm(academic?.timetableTerm, term)) return academic?.timetable;
  if (sameTerm(academic?.seasonalTimetable, term)) return academic?.seasonalTimetable?.items;
  return academic?.pastTimetables?.[termKey(term)]?.items;
}

const attendanceTermOf = (courses: ClassAttendance[] | undefined): TermRef | undefined =>
  courses?.length ? { year: String(courses[0].year), semester: String(courses[0].term) } : undefined;

/** 전자출결을 볼 수 있는 학기 (최신순) */
export function attendanceTermList(academic: AcademicData | undefined): Array<TermRef & Partial<AttendanceTerm>> {
  const cur = attendanceTermOf(academic?.classAttendance?.courses);
  // 학기 목록을 아직 받지 않았으면 성적이 있는 정규학기로 대신함 (열어 보면 목록도 함께 받음)
  const known: Array<TermRef & Partial<AttendanceTerm>> = academic?.attendanceTerms || timetableTerms(academic).filter(t => /^[12]$/.test(t.semester));
  // 시작일을 알면 그 순서가 정확함 (계절학기 번호를 모름)
  return uniqueTerms<TermRef & Partial<AttendanceTerm>>([...(cur ? [cur] : []), ...known]).sort((a, b) =>
    a.start && b.start ? b.start.localeCompare(a.start) : newestFirst(a, b)
  );
}

export function attendanceTermLabel(t: TermRef & Partial<AttendanceTerm>): string {
  if (/^[12]$/.test(t.semester) || !t.start) return termLabel(t);
  const m = monthOf(t.start);
  return `${t.year}년 ${m >= 5 && m <= 8 ? '여름' : '겨울'}계절학기`;
}

export function attendanceOf(academic: AcademicData | undefined, term: TermRef): ClassAttendance[] | undefined {
  const cur = academic?.classAttendance?.courses;
  return sameTerm(attendanceTermOf(cur), term) ? cur : academic?.pastAttendance?.[termKey(term)]?.courses;
}

export interface AttendanceView {
  /** now: 지금 학기(계절학기 포함) · vacation: 방학이거나 계절학기 기록이 없음 · stale: 새 학기 기록이 아직 없음 · none: 받은 기록 없음 */
  mode: 'now' | 'vacation' | 'stale' | 'none';
  courses: ClassAttendance[];
  term?: TermRef & Partial<AttendanceTerm>;
  status: TermStatus;
}

export function attendanceView(academic: AcademicData | undefined, events: AcademicEvent[], nowMs: number): AttendanceView {
  const status = termStatus(events, nowMs);
  const courses = academic?.classAttendance?.courses || [];
  const ref = attendanceTermOf(courses);
  if (!ref) return { mode: 'none', courses, status };
  const term = academic?.attendanceTerms?.find(t => sameTerm(t, ref)) || ref;
  if (status.phase === 'regular') return { mode: sameTerm(ref, status.regular) ? 'now' : 'stale', courses, term, status };
  const today = isoOf(nowMs);
  const { start, end } = term as Partial<AttendanceTerm>;
  const seasonalNow = !/^[12]$/.test(ref.semester) && !!start && !!end && start <= today && today <= end;
  return { mode: seasonalNow ? 'now' : 'vacation', courses, term, status };
}

/** 새로 받은 전자출결 합치기. 학기가 바뀌면 이전 학기 것은 지난 출결로 옮김 */
export function mergeAttendance(academic: AcademicData, courses: ClassAttendance[], terms: AttendanceTerm[] | undefined, nowMs: number): AcademicData {
  const prevData = academic.classAttendance;
  const prev = prevData?.courses || [];
  const prevTerm = attendanceTermOf(prev);
  const moved = !!courses.length && !!prevTerm && !sameTerm(prevTerm, attendanceTermOf(courses));
  // 빈 목록은 덮어쓰지 않음(학기 전환·서버 이상). 받은 시각은 남겨 같은 날 다시 묻지 않음. 주차별만 실패한 과목은 이전 주차 기록 유지
  const merged =
    !courses.length && prev.length
      ? prev
      : courses.map(c => (c.weeks ? c : { ...c, weeks: (!moved && prev.find(p => p.lectureNo === c.lectureNo)?.weeks) || null }));
  return {
    ...academic,
    classAttendance: { fetchedAt: nowMs, courses: merged },
    attendanceTerms: terms || academic.attendanceTerms,
    ...(moved && prevData ? { pastAttendance: { ...academic.pastAttendance, [termKey(prevTerm!)]: prevData } } : {}),
  };
}

// ---------- 일정에 맞춘 자동 조회 ----------

/** 자동으로 받을 수 있는 묶음 */
export type AutoSyncPart = 'timetable' | 'seasonal' | 'grades' | 'tuition' | 'periods' | 'attendance' | 'nonsubject' | 'library' | 'phonebook';

const WEEK_MS = 7 * DAY;
const NONSUBJECT_REFRESH_MS = 3 * DAY;
export const PHONEBOOK_REFRESH_MS = 30 * DAY;
/** 이보다 오래전에 끝난 기간은 놓쳤어도 다시 받지 않음 */
const CATCH_UP_DAYS = 120;

/**
 * 기간 안이면 하루 1번, 앱을 닫아 둔 사이 기간이 지났으면 다음에 열 때 1번 (기간이 끝난 뒤 받은 적이 있으면 더 받지 않음)
 */
export function windowsDue(windows: DateWindow[], lastMs: number | undefined, nowMs: number): boolean {
  const last = lastMs || 0;
  if (isoOf(last) === isoOf(nowMs)) return false;
  return windows.some(w => {
    const end = msOf(addDays(w.end, 1));
    return msOf(w.start) <= nowMs && last < end && nowMs - end < CATCH_UP_DAYS * DAY;
  });
}

const GRADE_RE = /성적.*(조회|이의|정정)|이의\s*신청/;
const TUITION_RE = /(^|[^수])등록\s*(기간|금)|납부|분납|장학/;

function periodWindows(events: AcademicEvent[], periods: ApplicationPeriod[] | undefined, match: RegExp, except: RegExp): DateWindow[] {
  return [
    ...events.map(e => ({ start: e.startDate, end: e.endDate, title: e.title })),
    ...(periods || []).filter(p => !p.always).map(p => ({ start: p.startDate, end: p.endDate, title: p.name })),
  ].filter(w => match.test(w.title) && !except.test(w.title) && msOf(w.end) - msOf(w.start) <= 60 * DAY);
}

export interface AutoSyncInput {
  events: AcademicEvent[];
  academic: AcademicData | undefined;
  /** 전화번호부를 마지막으로 받은 시각 */
  phonebookAt?: number;
  nowMs: number;
}

/** 지금 자동으로 받아야 할 묶음. 학사 자료를 한 번도 받지 않았으면 첫 동기화가 모두 받으므로 전화번호부만 본다 */
export function dueParts({ events, academic, phonebookAt, nowMs }: AutoSyncInput): AutoSyncPart[] {
  const out: AutoSyncPart[] = [];
  if (academic) {
    const at = academic.fetchedTimes || {};
    const status = termStatus(events, nowMs);
    const notToday = (ms?: number) => isoOf(ms || 0) !== isoOf(nowMs);
    const view = timetableView(academic, events, nowMs);
    if (windowsDue(timetableCheckWindows(events, academic.classPeriods), at.timetable, nowMs) || ((view.mode === 'stale' || view.mode === 'none') && notToday(at.timetable))) out.push('timetable');

    // 계절학기: 들을 과목이 있는지는 처음 며칠만 확인하면 됨
    const seasonal = status.seasonal;
    if (seasonal) {
      const head: DateWindow = { start: seasonal.start, end: addDays(seasonal.start, 3), title: '계절학기' };
      if (!sameTerm(academic.seasonalTimetable, seasonal.term) ? notToday(at.seasonal) : windowsDue([head], at.seasonal, nowMs)) out.push('seasonal');
    }

    if (windowsDue(periodWindows(events, academic.applicationPeriods, GRADE_RE, /특별\s*교육|입력|장학/), at.grades, nowMs)) out.push('grades');
    // v2.0.1까지 저장한 다전공 자료는 포기 여부가 틀려 한 번 다시 받음 (학적은 tuition 묶음에 있음)
    const oldMajors = !!academic.majorRequests?.some(isOldMajorRequest) && notToday(at.tuition);
    if (oldMajors || windowsDue(periodWindows(events, academic.applicationPeriods, TUITION_RE, /생활관|기숙사|성빈|입사|결과|조회|확인/), at.tuition, nowMs)) out.push('tuition');
    if (nowMs - (at.periods || 0) >= WEEK_MS) out.push('periods');

    const attend: DateWindow[] = [];
    if (status.phase === 'regular') attend.push({ start: isoOf(nowMs), end: isoOf(nowMs), title: '학기 중' });
    for (const w of regularWindows(events)) attend.push({ start: w.start, end: w.end, title: '정규학기' });
    if (seasonal && view.mode === 'now') attend.push({ start: seasonal.start, end: seasonal.end, title: '계절학기' });
    if (windowsDue(attend, academic.classAttendance?.fetchedAt, nowMs)) out.push('attendance');

    if (nowMs - (academic.nonsubject?.fetchedAt || 0) >= NONSUBJECT_REFRESH_MS) out.push('nonsubject');
    if (notToday(academic.libraryLoans?.fetchedAt)) out.push('library');
  }
  if (nowMs - (phonebookAt || 0) >= PHONEBOOK_REFRESH_MS) out.push('phonebook');
  return out;
}

// ---------- 받은 학사 자료 합치기 ----------

/** 종합정보에서 이번에 받은 것 (요청하지 않았거나 실패한 것은 undefined) */
export type FetchedAcademic = Partial<AcademicData> & { failedParts?: string[] };

/**
 * 이전 값 위에 이번에 받은 것만 덮어쓴다. 실패·미요청 항목은 이전 값을 유지.
 * terms.timetable: 시간표를 어느 학기로 물었는지. 다음 학기가 아직 비어 있으면 지난 시간표를 지우지 않음
 */
export function mergeAcademic(prev: AcademicData | undefined, fetched: FetchedAcademic, queried: TermRef, nowMs: number): AcademicData {
  const { failedParts: _failed, ...f } = fetched;
  const next = { lastUpdated: null, gradeSummary: null, timetable: [], graduation: null, ...prev } as AcademicData;
  const target = next as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined || v === null || k === 'timetable' || k === 'tuition' || k === 'currentTermGrades' || k === 'seasonalGrades' || k === 'fetchedTimes') continue;
    target[k] = v;
  }
  // 받아 둔 성적이 있는데 한 학기도 없는 응답이 오면 서버 이상으로 보고 남김 (지난 성적은 없어지지 않음)
  const keptGrades = !f.gradeSummary?.semesters.length && !!prev?.gradeSummary?.semesters.length;
  if (keptGrades) next.gradeSummary = prev!.gradeSummary;
  // 졸업 기준만 받고 성적을 못 받으면 취득학점이 모두 0이라, 이미 계산해 둔 진단을 남김
  if (f.graduation && !f.graduation.creditsComputed && prev?.graduation?.creditsComputed) next.graduation = prev.graduation;
  // 학기가 바뀌어 덮어쓰게 될 시간표는 지난 시간표로 옮겨 둠
  const keep = (term: TermRef | undefined, items: TimetableItem[] | undefined) => {
    if (term && items?.length) next.pastTimetables = { ...next.pastTimetables, [termKey(term)]: { fetchedAt: nowMs, items } };
  };
  if (f.seasonalTimetable && !sameTerm(prev?.seasonalTimetable, f.seasonalTimetable)) keep(prev?.seasonalTimetable, prev?.seasonalTimetable?.items);
  if (f.timetable && (f.timetable.length || !prev?.timetable?.length || sameTerm(prev.timetableTerm, queried))) {
    if (!sameTerm(prev?.timetableTerm, queried)) keep(prev?.timetableTerm, prev?.timetable);
    next.timetable = f.timetable;
    next.timetableTerm = queried;
  }
  // 등록금은 조회 기간이 아니면 빈 목록이 오므로 마지막으로 본 값을 남겨 둠 (설계 3.5)
  if (f.tuition) {
    next.tuition =
      !f.tuition.available && !f.tuition.payments.length && prev?.tuition?.payments.length
        ? { available: false, payments: prev.tuition.payments }
        : f.tuition;
  }
  // 1483은 공시 종료·학기 전환 시 빈 목록이 올 수 있어, 과목이 1개 이상일 때만 갱신하고 비면 이전 값 유지
  if (f.currentTermGrades?.subjects.length) next.currentTermGrades = f.currentTermGrades;
  if (f.seasonalGrades?.subjects.length) next.seasonalGrades = f.seasonalGrades;
  const times = { ...prev?.fetchedTimes };
  if (f.timetable) times.timetable = nowMs;
  if (f.seasonalTimetable) times.seasonal = nowMs;
  if (f.gradeSummary && !keptGrades) times.grades = nowMs;
  if (f.tuition || f.scholarships) times.tuition = nowMs;
  if (f.applicationPeriods) times.periods = nowMs;
  next.fetchedTimes = times;
  return next;
}

export interface GradeNotice {
  grades: CurrentTermGrades;
  /** 지금이 이의신청·정정 기간이면 그 기간 */
  fixPeriod: DateWindow | null;
}

/** 보일 공시 성적 (정규학기, 계절학기 순) */
export function gradeNotices(academic: AcademicData | undefined, events: AcademicEvent[], nowMs: number): GradeNotice[] {
  return [academic?.currentTermGrades, academic?.seasonalGrades].flatMap(g => {
    if (!g?.subjects.length) return [];
    const { open, fixPeriod } = gradeNoticeState(academic, events, nowMs, g);
    return open ? [{ grades: g, fixPeriod }] : [];
  });
}

/** 계절학기를 확인하는 마지막 날까지 (끝난 뒤 성적 공시가 이어짐) */
const SEASONAL_AFTER_DAYS = 45;

/** 시간표를 확인할 계절학기: 진행 중이거나 끝난 지 얼마 안 된 것 */
export function seasonalQueryTerm(events: AcademicEvent[], nowMs: number): TermRef | undefined {
  const today = isoOf(nowMs);
  return seasonalWindows(events).find(w => w.start <= today && today <= addDays(w.end, SEASONAL_AFTER_DAYS))?.term;
}

/** 공시 성적을 물을 계절학기. 듣지 않았거나 공시가 끝나 과목별 성적에 들어왔으면 묻지 않음 */
export function seasonalGradesTerm(academic: AcademicData | undefined, events: AcademicEvent[], nowMs: number): TermRef | undefined {
  const term = seasonalQueryTerm(events, nowMs);
  if (!term) return undefined;
  if (sameTerm(academic?.seasonalTimetable, term) && !academic!.seasonalTimetable!.items.length) return undefined;
  return gradeNoticeState(academic, events, nowMs, term).open ? term : undefined;
}

/** 공시가 아직 유효한지: 같은 학기가 과목별 성적에 들어왔고 그 학기의 이의신청 기간도 끝났으면 open=false */
function gradeNoticeState(academic: AcademicData | undefined, events: AcademicEvent[], nowMs: number, cur: TermRef): { open: boolean; fixPeriod: DateWindow | null } {
  const today = isoOf(nowMs);
  const seasonalTerm = cur.semester === '3' || cur.semester === '4';
  // 이의신청은 학기가 끝난 뒤: 1학기 6~8월, 여름 7~9월, 2학기 12~이듬해 2월, 겨울 계절 이듬해 1~3월
  const [from, to] = {
    '1': [`${cur.year}-06-01`, `${cur.year}-08-31`],
    '3': [`${cur.year}-06-15`, `${cur.year}-09-30`],
    '4': [`${cur.year}-12-15`, `${Number(cur.year) + 1}-03-31`],
  }[cur.semester] || [`${cur.year}-12-01`, `${Number(cur.year) + 1}-02-28`];
  const fix = periodWindows(events, academic?.applicationPeriods, GRADE_RE, /특별\s*교육|입력|장학|대학원/).filter(
    w => /계절/.test(w.title) === seasonalTerm && w.start >= from && w.start <= to
  );
  const fixPeriod = fix.find(w => w.start <= today && today <= w.end) || null;
  const listed = !!academic?.gradeSummary?.semesters.some(
    s => String(s.year) === cur.year && (s.semesterCode?.trim() || '') === cur.semester && s.subjects.length > 0
  );
  const pending = fix.some(w => w.end >= today);
  return { open: !!fixPeriod || pending || !listed, fixPeriod };
}
