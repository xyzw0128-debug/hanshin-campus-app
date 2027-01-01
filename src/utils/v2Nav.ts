/**
 * 한신대 앱 v2.0 5탭 내비게이션 · 뒤로가기 기록 · 구 알림/위젯 딥링크 변환.
 * (구 v1.x navHistory.ts 는 U1~U4 전환 완료 후 U5에서 제거한다.)
 */

export type V2Tab = 'today' | 'learn' | 'class' | 'campus' | 'me';
export type LearnSeg = 'todo' | 'lectures' | 'notices' | 'materials' | 'courses';
export type ClassSeg = 'timetable' | 'attendance';
export type CampusSeg = 'news' | 'schedule' | 'nonsubject' | 'phonebook';

export type MeScreen =
  | 'grades'
  | 'graduation'
  | 'multiMajor'
  | 'record'
  | 'tuition'
  | 'scholarship'
  | 'rules'
  | 'periods'
  | 'library'
  | 'settings'
  | 'courseLink';

export const ME_SCREENS: readonly MeScreen[] = [
  'grades',
  'graduation',
  'multiMajor',
  'record',
  'tuition',
  'scholarship',
  'rules',
  'periods',
  'library',
  'settings',
  'courseLink',
] as const;

export type V2SubRoute =
  | { kind: 'course'; courseId: string; tab?: 'notices' | 'materials' | 'tasks' }
  | { kind: 'attendance'; courseId: string }
  | { kind: 'me'; screen: MeScreen }
  | { kind: 'alerts' }
  | { kind: 'sources' }
  | { kind: 'update' }
  | { kind: 'login' }
  | { kind: 'onboarding'; step: 1 | 2 | 3 };

/** 5개 메인 탭과 각 탭의 현재 세그먼트 상태 */
export interface V2ViewState {
  tab: V2Tab;
  learnSeg: LearnSeg;
  classSeg: ClassSeg;
  campusSeg: CampusSeg;
}

export const INITIAL_V2_VIEW: V2ViewState = {
  tab: 'today',
  learnSeg: 'todo',
  classSeg: 'timetable',
  campusSeg: 'news',
};

export const MAX_V2_NAV_HISTORY = 20;

/** 현재 탭에서 실제로 보이는 세그먼트만 비교 */
export function sameV2View(a: V2ViewState, b: V2ViewState): boolean {
  if (a.tab !== b.tab) return false;
  switch (a.tab) {
    case 'learn':
      return a.learnSeg === b.learnSeg;
    case 'class':
      return a.classSeg === b.classSeg;
    case 'campus':
      return a.campusSeg === b.campusSeg;
    default:
      return true;
  }
}

/**
 * cur → next로 이동할 때의 탭 뒤로가기 기록.
 * 'today'로 돌아오면 기록을 비워 '오늘' 탭에서 두 번 눌러 종료가 동작하게 한다.
 * 같은 화면은 기록에 한 번만 남겨 루프를 막는다.
 */
export function nextV2NavHistory(
  history: V2ViewState[],
  cur: V2ViewState,
  next: V2ViewState,
): V2ViewState[] {
  if (sameV2View(cur, next)) return history;
  if (next.tab === 'today') return [];
  return [...history.filter(v => !sameV2View(v, cur) && !sameV2View(v, next)), cur].slice(
    -MAX_V2_NAV_HISTORY,
  );
}

/** 뒤로가기로 prev 화면을 복원할 때 다른 탭이 기억하는 세그먼트는 유지 */
export function restoreV2View(cur: V2ViewState, prev: V2ViewState): V2ViewState {
  const next: V2ViewState = { ...cur, tab: prev.tab };
  if (prev.tab === 'learn') next.learnSeg = prev.learnSeg;
  if (prev.tab === 'class') next.classSeg = prev.classSeg;
  if (prev.tab === 'campus') next.campusSeg = prev.campusSeg;
  return next;
}

export interface ResolvedV2OpenTarget {
  view: Partial<V2ViewState> & { tab: V2Tab };
  sub?: V2SubRoute;
  item?: 'assignment' | 'lecture' | 'notice' | 'school' | 'schedule';
}

const LEGACY_ME_SUBS: Record<string, MeScreen> = {
  grades: 'grades',
  graduation: 'graduation',
  check: 'graduation',
  multiMajor: 'multiMajor',
  record: 'record',
  tuition: 'tuition',
  scholarship: 'scholarship',
  rules: 'rules',
  periods: 'periods',
  library: 'library',
  settings: 'settings',
  courseLink: 'courseLink',
};

/**
 * 알림·위젯이 전달하는 화면 지정 문자열("탭:하위")을 v2 화면으로 변환.
 * 구 v1.x 알림·예약 마감 알림·홈 화면 위젯이 보내는 모든 키를 100% 호환한다.
 */
export function resolveV2OpenTarget(
  target: string,
  itemId?: string | null,
): ResolvedV2OpenTarget | null {
  const raw = (target || '').trim();
  if (!raw) return null;
  let [tab, sub] = raw.split(':');

  // 옛 홈페이지 새 글 알림: home + itemId "hp_<출처>_<글번호>"
  if ((tab === 'home' || tab === 'today') && itemId && itemId.startsWith('hp_')) {
    return { view: { tab: 'campus', campusSeg: 'news' }, item: 'school' };
  }

  // 1) 오늘 (구 home)
  if (tab === 'home' || tab === 'today') {
    return { view: { tab: 'today' } };
  }

  // 새 버전 알림 (Java AppUpdater): 오늘 화면의 업데이트 안내
  if (tab === 'update') {
    return { view: { tab: 'today' }, sub: { kind: 'update' } };
  }

  // 2) 알림함 / 구독 관리 단축 키
  if (tab === 'alerts' || (tab === 'me' && sub === 'alerts')) {
    return { view: { tab: 'today' }, sub: { kind: 'alerts' } };
  }
  if (tab === 'sources' || (tab === 'campus' && sub === 'sources')) {
    return { view: { tab: 'campus', campusSeg: 'news' }, sub: { kind: 'sources' } };
  }

  // 3) 학습 (구 todo:*, lms:*, news:notices, classes:courses)
  if (tab === 'learn') {
    if (!sub || sub === 'todo' || sub === 'assignments' || sub === 'all') {
      return {
        view: { tab: 'learn', learnSeg: 'todo' },
        ...(itemId ? { item: 'assignment' } : {}),
      };
    }
    if (sub === 'lectures') {
      return {
        view: { tab: 'learn', learnSeg: 'lectures' },
        ...(itemId ? { item: 'lecture' } : {}),
      };
    }
    if (sub === 'notices') {
      return {
        view: { tab: 'learn', learnSeg: 'notices' },
        ...(itemId ? { item: 'notice' } : {}),
      };
    }
    if (sub === 'materials') return { view: { tab: 'learn', learnSeg: 'materials' } };
    if (sub === 'courses') return { view: { tab: 'learn', learnSeg: 'courses' } };
    return { view: { tab: 'learn', learnSeg: 'todo' } };
  }
  if (tab === 'todo' || tab === 'lms') {
    if (!sub || sub === 'all' || sub === 'assignments') {
      return {
        view: { tab: 'learn', learnSeg: 'todo' },
        ...(sub === 'assignments' && itemId ? { item: 'assignment' } : {}),
      };
    }
    if (sub === 'lectures') {
      return {
        view: { tab: 'learn', learnSeg: 'lectures' },
        ...(itemId ? { item: 'lecture' } : {}),
      };
    }
    if (sub === 'notices') {
      return {
        view: { tab: 'learn', learnSeg: 'notices' },
        ...(itemId ? { item: 'notice' } : {}),
      };
    }
    if (sub === 'materials') return { view: { tab: 'learn', learnSeg: 'materials' } };
    return null;
  }

  // 4) 수업 (구 classes)
  if (tab === 'class' || tab === 'classes') {
    if (sub === 'courses') return { view: { tab: 'learn', learnSeg: 'courses' } };
    if (sub === 'attendance') return { view: { tab: 'class', classSeg: 'attendance' } };
    return { view: { tab: 'class', classSeg: 'timetable' } };
  }

  // 5) 캠퍼스 (구 news:*, academics:schedule)
  if (tab === 'campus') {
    if (!sub || sub === 'news' || sub === 'school') {
      return {
        view: { tab: 'campus', campusSeg: 'news' },
        ...(itemId ? { item: 'school' } : {}),
      };
    }
    if (sub === 'schedule') {
      return {
        view: { tab: 'campus', campusSeg: 'schedule' },
        ...(itemId ? { item: 'schedule' } : {}),
      };
    }
    if (sub === 'nonsubject') return { view: { tab: 'campus', campusSeg: 'nonsubject' } };
    if (sub === 'phonebook') return { view: { tab: 'campus', campusSeg: 'phonebook' } };
    return { view: { tab: 'campus', campusSeg: 'news' } };
  }
  if (tab === 'news') {
    if (sub === 'notices') {
      return {
        view: { tab: 'learn', learnSeg: 'notices' },
        ...(itemId ? { item: 'notice' } : {}),
      };
    }
    if (sub === 'schedule') {
      return {
        view: { tab: 'campus', campusSeg: 'schedule' },
        ...(itemId ? { item: 'schedule' } : {}),
      };
    }
    return {
      view: { tab: 'campus', campusSeg: 'news' },
      ...(sub === 'school' && itemId ? { item: 'school' } : {}),
    };
  }

  // 6) 나 (구 academics:*)
  if (tab === 'academics' || tab === 'me') {
    if (sub === 'schedule') {
      return {
        view: { tab: 'campus', campusSeg: 'schedule' },
        ...(itemId ? { item: 'schedule' } : {}),
      };
    }
    if (!sub || sub === 'hub') {
      return { view: { tab: 'me' } };
    }
    const screen = LEGACY_ME_SUBS[sub];
    if (screen) {
      return { view: { tab: 'me' }, sub: { kind: 'me', screen } };
    }
    return { view: { tab: 'me' } };
  }

  return null;
}
