/** 하단 탭 (docs/archive/v2-ui/ia-redesign.md 2.1) */
export type MainTab = 'home' | 'todo' | 'news' | 'classes' | 'academics';
/** 할 일 탭의 하위 화면 (전체 = 과제·퀴즈·강의를 마감순으로 섞은 목록, 기본) */
export type TodoSub = 'all' | 'assignments' | 'lectures';
/** 수업 탭의 화면: 시간표(과목 목록 포함)와 과목 상세(courses + courseId) */
export type ClassesSub = 'timetable' | 'courses';
/** 소식 탭의 하위 화면 */
export type NewsSub = 'all' | 'notices' | 'school';
/** 학사 탭의 화면: 일정 달력과 내 학사(hub)가 나란히 있고, 나머지는 내 학사의 하위 화면 */
export type AcademicSub =
  | 'schedule'
  | 'hub'
  | 'grades'
  | 'check'
  | 'graduation'
  | 'multiMajor'
  | 'record'
  | 'tuition'
  | 'scholarship'
  | 'rules';
export const ACADEMIC_SUBS: AcademicSub[] = ['schedule', 'hub', 'grades', 'check', 'graduation', 'multiMajor', 'record', 'tuition', 'scholarship', 'rules'];

/** 뒤로가기로 돌아갈 화면 (탭 + 탭 안의 하위 화면) */
export interface ViewState {
  tab: MainTab;
  todoSub: TodoSub;
  newsSub: NewsSub;
  academic: AcademicSub;
  classesSub: ClassesSub;
  /** 열어 둔 과목 상세 (course_id). null이면 시간표 */
  courseId: string | null;
}

export const MAX_NAV_HISTORY = 20;

/** 같은 화면인지: 그 탭에 보이는 하위 상태만 비교 (다른 탭의 하위 상태는 화면을 바꾸지 않음) */
export function sameView(a: ViewState, b: ViewState): boolean {
  if (a.tab !== b.tab) return false;
  switch (a.tab) {
    case 'todo':
      return a.todoSub === b.todoSub;
    case 'news':
      return a.newsSub === b.newsSub;
    case 'classes':
      return a.classesSub === b.classesSub && a.courseId === b.courseId;
    case 'academics':
      return a.academic === b.academic;
    default:
      return true;
  }
}

/**
 * cur → next로 옮길 때의 뒤로가기 기록.
 * 홈 탭으로 가면 비움(홈에서는 종료 안내), 그 외에는 직전 화면을 쌓되 같은 화면은 한 번만 남겨
 * 탭을 오가도 뒤로가기가 같은 화면을 여러 번 거치지 않게 한다.
 */
export function nextNavHistory(history: ViewState[], cur: ViewState, next: ViewState): ViewState[] {
  if (sameView(cur, next)) return history;
  if (next.tab === 'home') return [];
  return [...history.filter(v => !sameView(v, cur) && !sameView(v, next)), cur].slice(-MAX_NAV_HISTORY);
}

/**
 * 탭 안에서 한 단계 위(과목 상세 → 과목 목록, 학사 하위 화면 → 허브)로 갈 때의 기록.
 * 지금 화면을 기록에 넣지 않고(위로 간 뒤 뒤로가기가 방금 닫은 화면을 다시 열지 않게) 기록 끝의 위 화면도 꺼냄
 */
export function upNavHistory(history: ViewState[], cur: ViewState, up: ViewState): ViewState[] {
  // 같은 탭의 더 깊은 화면(학업 점검 → 규정에서 위로 가면 학업 점검)도 함께 빼서 루트에서 뒤로가기가 그 화면을 다시 열지 않게
  const rest = history.filter(v => !sameView(v, cur) && !(v.tab === cur.tab && parentView(v)));
  return rest.length > 0 && sameView(rest[rest.length - 1], up) ? rest.slice(0, -1) : rest;
}

/** 탭 안의 위 화면. 이미 그 탭의 맨 위(루트)면 null */
export function parentView(v: ViewState): ViewState | null {
  if (v.tab === 'classes' && v.courseId) return { ...v, classesSub: 'timetable', courseId: null };
  if (v.tab === 'academics' && v.academic !== 'hub' && v.academic !== 'schedule') return { ...v, academic: 'hub' };
  return null;
}

/**
 * 뒤로가기로 기록의 화면(prev)에 돌아갈 때: 그 탭에 보이는 하위 상태만 되돌리고
 * 다른 탭의 하위 상태(각 탭이 기억하는 화면)는 지금 값을 유지
 */
export function restoreView(cur: ViewState, prev: ViewState): ViewState {
  const next: ViewState = { ...cur, tab: prev.tab };
  if (prev.tab === 'todo') next.todoSub = prev.todoSub;
  if (prev.tab === 'news') next.newsSub = prev.newsSub;
  if (prev.tab === 'classes') Object.assign(next, { classesSub: prev.classesSub, courseId: prev.courseId });
  if (prev.tab === 'academics') next.academic = prev.academic;
  return next;
}

/** 알림·위젯이 열 화면. item은 그 화면에서 바로 열 항목 종류 */
export interface ResolvedOpenTarget {
  view: Partial<ViewState> & { tab: MainTab };
  item?: 'assignment' | 'notice' | 'school' | 'schedule';
}

/**
 * 알림·위젯의 화면 지정 문자열("탭:하위")을 앱 화면으로 바꿈. 모르는 값이면 null.
 * 업데이트 전에 이미 떠 있던 알림·예약된 마감 알림을 위해 옛 이름(lms:*, academics:schedule)도 받는다
 * (docs/archive/v2-ui/ia-redesign.md 4.1 변환표, 최소 두 버전 유지).
 */
export function resolveOpenTarget(target: string, itemId?: string | null): ResolvedOpenTarget | null {
  let [tab, sub] = (target || '').split(':');
  // 옛 홈페이지 새 글 알림은 home + itemId "hp_<게시판>_<글번호>"로 왔음 → 학교 공지
  if (tab === 'home' && itemId && itemId.startsWith('hp_')) [tab, sub] = ['news', 'school'];
  if (tab === 'home') return { view: { tab: 'home' } };
  if (tab === 'todo' && (!sub || sub === 'all')) return { view: { tab: 'todo', todoSub: 'all' } };
  if (tab === 'news' && !sub) return { view: { tab: 'news', newsSub: 'all' } };
  if ((tab === 'todo' || tab === 'lms') && (sub === 'assignments' || sub === 'lectures')) {
    return { view: { tab: 'todo', todoSub: sub }, ...(sub === 'assignments' && itemId ? { item: 'assignment' } : {}) };
  }
  if ((tab === 'news' || tab === 'lms') && sub === 'notices') {
    return { view: { tab: 'news', newsSub: 'notices' }, ...(itemId ? { item: 'notice' } : {}) };
  }
  if (tab === 'news' && sub === 'school') {
    return { view: { tab: 'news', newsSub: 'school' }, ...(itemId ? { item: 'school' } : {}) };
  }
  // 일정은 소식에서 학사로 옮김: news:schedule 도 계속 받음 (예약돼 있는 마감 알림)
  if ((tab === 'news' && sub === 'schedule') || (tab === 'academics' && sub === 'schedule')) {
    return { view: { tab: 'academics', academic: 'schedule' }, ...(itemId ? { item: 'schedule' } : {}) };
  }
  if (tab === 'classes') return { view: { tab: 'classes', classesSub: 'timetable', courseId: null } };
  if (tab === 'academics') {
    return { view: { tab: 'academics', academic: ACADEMIC_SUBS.includes(sub as AcademicSub) ? (sub as AcademicSub) : 'schedule' } };
  }
  return null;
}
