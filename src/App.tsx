import React, { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense } from 'react';
import { Home, ListTodo, Megaphone, CalendarDays, GraduationCap, CheckCircle, MonitorSmartphone, RotateCw, Download, X, ChevronLeft } from 'lucide-react';
import { HeaderTabs } from './components/TabHeader';
import { UserConfig, AppStateData, AssignmentItem, NoticeItem, StudentProfile, HomeCardSetting, AcademicData, ApplicationPeriod } from './types';
import { findNewlyOpenedPeriods } from './utils/applicationPeriods';
import { buildScheduleAlertReminders, categorizeSchedule, isScheduleAlertOn, periodItemId, scheduleAlertCandidateIds, SCHEDULE_CATEGORIES, upcomingForHome } from './utils/schedule';
import { isOpenAlertName, matchingHomepageEvent } from './utils/applicationPeriods';
import { Toggle } from './components/Toggle';
import { loadConfig, saveConfig, clearSecureStorage, loadAppState, saveAppState } from './services/storage';
import { LmsAuthService, isCredentialsError } from './services/lmsAuth';
import { NotificationService, onNotificationOpen } from './services/notifications';
import { useLmsSync, syncDeadlineReminders } from './hooks/useLmsSync';
import { HOMEPAGE_BOARDS, syncHomepage } from './services/homepageScraper';
import {
  configureBackgroundSync,
  restoreLmsSession,
  clearLmsSession,
  syncNotificationPrefs,
} from './services/backgroundSync';
import { consumeOpenTarget, openExternal, OpenTarget } from './services/appShell';
import { setRootBack, useBackHandler } from './services/backNav';
import { checkForUpdate, dismissUpdate, isUpdateDismissed, UpdateInfo } from './services/updateCheck';
import { usePullToRefresh, PULL_TRIGGER_PX } from './hooks/usePullToRefresh';
import { useSwipeTabs } from './hooks/useSwipeTabs';
import { useNow } from './hooks/useNow';
import { initDebugLog, debugLog } from './services/debugLog';
import { applyReleasePolicy } from './services/buildPolicy';
import { canRelogin, isSyncPaused, onSyncPausedChange, resumeSync } from './services/sessionGuard';
import { hadGraduationCard, normalizeHomeCards } from './utils/homeCards';
import {
  MainTab,
  nextNavHistory,
  parentView,
  resolveOpenTarget,
  restoreView,
  sameView,
  upNavHistory,
  ViewState,
} from './utils/navHistory';
import { isActiveAssignment, isActiveLecture } from './utils/lmsItems';
import { parseLectureDeadline } from './services/lmsScraper';

import { DetailBottomSheet } from './components/DetailBottomSheet';
import { HomeView, HomeHeader, HomeNavigateTarget } from './components/HomeView';
import { LmsView, LmsHeader, TODO_TABS, NEWS_TABS } from './components/LmsView';
import { AcademicHub, AcademicHubHeader } from './components/AcademicHub';
import { SchoolNoticeList, ScheduleList, ScheduleSheet, ScheduleItem, buildScheduleItems, groupSchedule } from './components/NewsViews';
import {
  HiddenCard,
  MultiMajorScreen,
  RecordScreen,
  RuleTopicId,
  RulesScreen,
  ScholarshipScreen,
  StudyCheckScreen,
  TuitionScreen,
} from './components/AcademicScreens';
import { ChapelCard } from './components/ChapelCard';
import { SearchOverlay } from './components/SearchOverlay';
import { ClassesHeader, CourseList, CourseDetail, CourseTab, CLASSES_SECTIONS, COURSE_TABS } from './components/ClassesView';
import { SubpageLayout } from './components/SubpageLayout';
import { ExitHint } from './components/ExitHint';

// 자주 열지 않는 화면은 처음 열 때 불러옴: 학사(종합정보 통신 코드 포함), 설정·홈 편집·앱 정보, 로그인 화면
const AcademicView = lazy(() => import('./components/AcademicView').then(m => ({ default: m.AcademicView })));
const SettingsView = lazy(() => import('./components/SettingsView').then(m => ({ default: m.SettingsView })));
const HomeEditView = lazy(() => import('./components/HomeEditView').then(m => ({ default: m.HomeEditView })));
const AppInfoView = lazy(() => import('./components/AppInfoView').then(m => ({ default: m.AppInfoView })));
const LicensesView = lazy(() => import('./components/LicensesView').then(m => ({ default: m.LicensesView })));
const OnboardingView = lazy(() => import('./components/OnboardingView').then(m => ({ default: m.OnboardingView })));
const loadHsctis = () =>
  Promise.all([import('./services/hsctisAuth'), import('./services/hsctisScraper')]).then(([auth, scraper]) => ({
    HsctisAuthService: auth.HsctisAuthService,
    HsctisScraperService: scraper.HsctisScraperService,
  }));

const CREDENTIALS_REJECTED_NOTICE =
  '저장된 비밀번호가 맞지 않아 로그아웃했어요. 포털 비밀번호를 바꿨다면 새 비밀번호로 로그인해 주세요. (여러 번 틀리면 포털 계정이 잠길 수 있어요)';

export type { MainTab } from './utils/navHistory';

/** 화면 위에 쌓이는 하위 화면 */
type Subpage = 'settings' | 'homeEdit' | 'appInfo' | 'licenses';

const SUBPAGE_TITLES: Record<Subpage, string> = {
  settings: '설정',
  homeEdit: '홈 화면 편집',
  appInfo: '앱 정보',
  licenses: '오픈소스 라이선스',
};

const EMPTY_STATE: AppStateData = {
  lastSyncTime: null,
  courses: [],
  assignments: [],
  lectures: [],
  notices: [],
  seenItemKeys: [],
  sentReminders: {},
};

/** 4단계에서 새로 연결한 학사 하위 화면 (성적·졸업 진단은 AcademicView) */
const NEW_ACADEMIC_SCREENS: ViewState['academic'][] = ['check', 'multiMajor', 'record', 'tuition', 'scholarship', 'rules'];

/** 학사 정보를 한 번도 불러오지 않았을 때 하위 화면 자리 */
const HiddenCardEmpty: React.FC<{ onRefresh: () => void; isLoading: boolean }> = ({ onRefresh, isLoading }) => (
  <button
    onClick={onRefresh}
    disabled={isLoading}
    className="w-full p-6 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl text-xs font-bold text-zinc-600 dark:text-zinc-300 disabled:opacity-60"
  >
    {isLoading ? '처음 불러오는 중이에요 (몇 초 걸려요)' : '학사 정보를 아직 불러오지 않았어요. 눌러서 불러오기'}
  </button>
);

/** 할 일 탭 배지에 셀 마감 범위 */
const DUE_SOON_MS = 24 * 60 * 60 * 1000;

/** 앱으로 돌아왔을 때 마지막 동기화가 이보다 오래됐으면 세션이 살아 있어도 다시 동기화 */
const RESUME_SYNC_AFTER_MS = 10 * 60 * 1000;

/** 백그라운드 동기화는 알림 전용이므로 푸시 알림이 꺼져 있으면 함께 끈다 */
const isBackgroundSyncOn = (cfg: UserConfig) =>
  cfg.backgroundSyncEnabled !== false && cfg.pushNotificationsEnabled !== false;

export const App: React.FC = () => {
  const [config, setConfig] = useState<UserConfig | null>(null);
  const configRef = useRef(config);
  configRef.current = config;
  const [state, setState] = useState<AppStateData>(EMPTY_STATE);
  const stateRef = useRef(state);
  stateRef.current = state;
  // 비밀번호 오류로 로그인 화면에 돌아왔을 때 보여 줄 안내
  const [loginNotice, setLoginNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<MainTab>('home');
  const [todoSub, setTodoSub] = useState<ViewState['todoSub']>('all');
  const [newsSub, setNewsSub] = useState<ViewState['newsSub']>('notices');
  // 소식 > 학교 공지의 게시판 칩, 열어 둔 일정 상세, 학사 규정에서 바로 보여 줄 섹션
  const [schoolBoard, setSchoolBoard] = useState<string>('all');
  const [selectedSchedule, setSelectedSchedule] = useState<ScheduleItem | null>(null);
  const [ruleFocus, setRuleFocus] = useState<RuleTopicId | null>(null);
  // 로그인 전 학교 소식 보기 (홈페이지는 로그인이 필요 없음, docs/ia-redesign.md 2.2·3.3)
  const [guestNews, setGuestNews] = useState(false);
  const [guestSub, setGuestSub] = useState<'school' | 'schedule'>('school');
  const [guestLoading, setGuestLoading] = useState(false);
  const [academicSub, setAcademicSub] = useState<ViewState['academic']>('hub');
  const [classesSub, setClassesSub] = useState<ViewState['classesSub']>('timetable');
  const [courseId, setCourseId] = useState<string | null>(null);
  // 과목 상세의 [할 일 | 공지]. 화면 기록에는 넣지 않고 과목을 새로 열 때마다 할 일부터
  const [courseTab, setCourseTab] = useState<CourseTab>('todo');
  const [subpages, setSubpages] = useState<Subpage[]>([]);
  const [isAcademicSyncing, setIsAcademicSyncing] = useState(false);

  const [selectedAssignment, setSelectedAssignment] = useState<AssignmentItem | null>(null);
  const [selectedNotice, setSelectedNotice] = useState<NoticeItem | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout>>();

  const [systemDark, setSystemDark] = useState<boolean>(
    () => !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
  );

  const showToast = (msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 2500);
  };

  // ---------- 화면 이동과 안드로이드 뒤로가기 ----------
  // 화면(탭·할 일 하위 탭·학사 하위 탭)을 옮길 때마다 직전 화면을 기록해 두고, 뒤로가기는 열린 창을 먼저 닫은 뒤
  // 기록을 거슬러 이전 화면 → 홈으로 돌아간다. 홈 탭으로 가면 기록을 비워 홈에서는 "한 번 더 누르면 종료".
  // (WebView history는 쓰지 않음: services/backNav.ts 참고)
  const [navHistory, setNavHistory] = useState<ViewState[]>([]);
  const currentView: ViewState = { tab: activeTab, todoSub, newsSub, academic: academicSub, classesSub, courseId };
  const viewRef = useRef<ViewState>(currentView);
  viewRef.current = currentView;

  const applyView = (v: ViewState) => {
    setActiveTab(v.tab);
    setTodoSub(v.todoSub);
    setNewsSub(v.newsSub);
    setAcademicSub(v.academic);
    setClassesSub(v.classesSub);
    setCourseId(v.courseId);
  };

  const goTo = useCallback((patch: Partial<ViewState>) => {
    const cur = viewRef.current;
    const next: ViewState = { ...cur, ...patch };
    if (sameView(cur, next)) return;
    setNavHistory(h => nextNavHistory(h, cur, next));
    viewRef.current = next;
    applyView(next);
  }, []);

  const switchTab = useCallback((tab: MainTab) => goTo({ tab }), [goTo]);

  /** 탭 안에서 한 단계 위로 (과목 상세 → 과목 목록, 학사 하위 화면 → 허브). 이미 루트면 false */
  const goUp = useCallback((): boolean => {
    const cur = viewRef.current;
    const up = parentView(cur);
    if (!up) return false;
    setNavHistory(h => upNavHistory(h, cur, up));
    viewRef.current = up;
    applyView(up);
    return true;
  }, []);

  /**
   * 상단 ‹ 버튼: 안드로이드 뒤로가기와 같게 같은 탭 안에서 온 화면이 있으면 그리로(규정 → 학업 점검),
   * 없으면 탭 안의 위 화면으로 (홈을 거쳐 온 과목 상세 → 과목 목록)
   */
  const goBackInTab = () => {
    const h = navHistoryRef.current;
    const cur = viewRef.current;
    const prev = h[h.length - 1];
    if (!prev || prev.tab !== cur.tab) {
      goUp();
      return;
    }
    const rest = h.slice(0, -1);
    navHistoryRef.current = rest;
    setNavHistory(rest);
    const next = restoreView(cur, prev);
    viewRef.current = next;
    applyView(next);
  };

  // 하단 탭 누르기: 다른 탭이면 그 탭으로, 지금 탭이면 맨 위로 + 루트 화면으로 (과목 상세 → 과목 목록)
  const contentRef = useRef<HTMLDivElement>(null);
  const pressTab = (tab: MainTab) => {
    if (tab !== viewRef.current.tab) return switchTab(tab);
    goUp();
    contentRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /** 로그아웃·계정 바뀜: 화면 상태와 이전 계정의 학사 동기화 실패 기록·열려던 알림 항목을 처음으로 */
  const resetView = useCallback(() => {
    const v: ViewState = { tab: 'home', todoSub: 'all', newsSub: 'notices', academic: 'hub', classesSub: 'timetable', courseId: null };
    setNavHistory([]);
    viewRef.current = v;
    applyView(v);
    academicSyncFailedRef.current = false;
    pendingOpenItemRef.current = null;
    setSchoolBoard('all');
    setRuleFocus(null);
    setSelectedSchedule(null);
    setGuestNews(false);
    setSearchOpen(false);
  }, []);

  const openCourse = (id: string) => {
    setCourseTab('todo');
    goTo({ tab: 'classes', classesSub: 'courses', courseId: id });
  };

  const goHome = useCallback(() => {
    setNavHistory([]);
    viewRef.current = { ...viewRef.current, tab: 'home' };
    setActiveTab('home');
  }, []);

  // 저장된 비밀번호가 틀림(포털 비밀번호 변경 등) → 더 시도하지 않고 로그인 화면으로.
  // 아이디와 화면 데이터(본 항목 기록 포함)는 남겨 같은 계정으로 다시 로그인하면 알림이 쏟아지지 않게 함
  const handleCredentialsRejected = useCallback(async (cfg?: UserConfig) => {
    const base = cfg || configRef.current;
    if (!base) return;
    debugLog('auth', '저장된 비밀번호 거부 → 로그인 화면으로');
    const next: UserConfig = { ...base, userPw: '', rememberId: true };
    setConfig(next);
    setSubpages([]);
    setSelectedAssignment(null);
    setSelectedNotice(null);
    setSelectedSchedule(null);
    setSearchOpen(false);
    resetView();
    setLoginNotice(CREDENTIALS_REJECTED_NOTICE);
    try {
      await saveConfig(next); // 비밀번호가 비면 보안 저장소의 비밀번호도 지움
      await configureBackgroundSync(false, base.syncIntervalMinutes ?? 30);
      await clearLmsSession();
      await LmsAuthService.logout();
    } catch (e) {
      console.warn('Credentials-rejected cleanup failed', e);
    }
  }, [resetView]);

  const { isSyncing, performSync } = useLmsSync(
    config,
    state,
    setState,
    setConfig,
    switchTab,
    showToast,
    handleCredentialsRejected
  );

  // 다른 곳(PC) 로그인 의심으로 자동 동기화를 멈춘 상태
  const [syncPaused, setSyncPaused] = useState<boolean>(isSyncPaused);
  useEffect(() => onSyncPausedChange(setSyncPaused), []);

  // ---------- 테마 (시스템 / 라이트 / 다크) ----------
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const themeMode = config?.themeMode || 'system';
  const isDark = themeMode === 'dark' || (themeMode === 'system' && systemDark);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  // ---------- 하위 화면 · 바텀시트 (뒤로가기로 가장 위의 것부터 닫힘) ----------
  const sheetOpen = !!(selectedAssignment || selectedNotice);
  const closeSheet = () => {
    setSelectedAssignment(null);
    setSelectedNotice(null);
    setSelectedSchedule(null);
  };
  const closeTopSubpage = () => setSubpages(prev => prev.slice(0, -1));
  useBackHandler(subpages.length > 0, closeTopSubpage);
  useBackHandler(sheetOpen, closeSheet);

  // 할 일·소식 검색 (null = 닫힘). 뒤로가기로 닫고, 다른 탭으로 가면 닫음
  const isLmsTab = activeTab === 'todo' || activeTab === 'news';
  // 통합 검색 창 (모든 탭 상단 검색 아이콘, docs/ia-redesign.md 3.7)
  const [searchOpen, setSearchOpen] = useState(false);
  // 올리면 할 일·소식 목록을 새로 그려 거르기를 처음으로 (알림으로 열 때)
  const [listResetKey, setListResetKey] = useState(0);
  const [todoStatusOnce, setTodoStatusOnce] = useState<'all' | undefined>(undefined);
  useEffect(() => setTodoStatusOnce(undefined), [activeTab, todoSub]);
  // 새 공지 묶음 알림으로 열면 과목 공지를 안 읽음만으로 (docs/ia-redesign.md 4.2)
  const [noticeUnreadFirst, setNoticeUnreadFirst] = useState(false);
  useEffect(() => {
    setSearchOpen(false);
  }, [activeTab]);
  // 새 공지 묶음 알림으로 켠 '안 읽음'은 과목 공지를 떠나면 풂 (다시 올 때는 보통 목록으로)
  useEffect(() => {
    if (activeTab !== 'news' || newsSub !== 'notices') setNoticeUnreadFirst(false);
  }, [activeTab, newsSub]);

  const openSubpage = (page: Subpage) => setSubpages(prev => [...prev, page]);
  const openSettings = () => openSubpage('settings');

  const openAssignment = (a: AssignmentItem) => setSelectedAssignment(a);

  // ---------- 공지 읽음 ----------
  const readNoticeIdSet = useMemo(() => new Set(state.readNoticeIds || []), [state.readNoticeIds]);

  // 하단 탭 배지: 할 일 = 24시간 안에 마감되는 미제출 과제·퀴즈와 미수강 강의, 소식 = 안 읽은 과목 공지
  const nowMs = useNow().getTime();
  const dueSoonCount =
    state.assignments.filter(
      a => isActiveAssignment(a, nowMs) && !!a.deadlineDate && new Date(a.deadlineDate).getTime() - nowMs <= DUE_SOON_MS
    ).length +
    state.lectures.filter(l => isActiveLecture(l, nowMs) && parseLectureDeadline(l.periodStr) - nowMs <= DUE_SOON_MS).length;
  const unreadNoticeCount = state.notices.filter(n => !readNoticeIdSet.has(n.id)).length;

  const markNoticesRead = (ids: string[]) => {
    const current = new Set(stateRef.current.readNoticeIds || []);
    const toAdd = ids.filter(id => !current.has(id));
    if (toAdd.length === 0) return;
    const nextState = { ...stateRef.current, readNoticeIds: [...current, ...toAdd] };
    setState(nextState);
    saveAppState(nextState);
  };

  const openNotice = (notice: NoticeItem) => {
    setSelectedNotice(notice);
    markNoticesRead([notice.id]);
  };

  // ---------- 초기화 ----------
  useEffect(() => {
    async function init() {
      await initDebugLog();
      // 설정과 상태를 병렬 로드 (네이티브 브리지 오버헤드 단축)
      const [loadedCfg, st] = await Promise.all([loadConfig(), loadAppState()]);
      // 배포 앱에서 숨긴 기능(Gemini·디스코드·PC 보호 스위치·계정 설정)의 값을 고정 (initDebugLog 이후여야 빌드 종류를 앎)
      const cfg = applyReleasePolicy(loadedCfg);
      setConfig(cfg);
      debugLog('app', '앱 시작', {
        hasAccount: !!(cfg.userId && cfg.userPw),
        backgroundSync: isBackgroundSyncOn(cfg),
        interval: cfg.syncIntervalMinutes,
        cachedAssignments: st.assignments?.length ?? 0,
      });
      // 기존에 저장된 샘플/데모 데이터가 있으면 정리하여 실제 계정 데이터와 혼동 방지
      if (st.academicData && st.academicData.lastUpdated === '동기화 대기 중') {
        st.academicData = undefined;
      }
      setState(st);

      const hasAccount = !!(cfg.userId && cfg.userPw);
      // 저장된 목록으로 마감 알림을 다시 예약 (강제 종료·정확한 알람 권한 해제 때 시스템이 알람을 지우므로)
      if (hasAccount) {
        syncDeadlineReminders(st.assignments || [], st.lectures || [], cfg, undefined, st.homepage, st.academicData?.applicationPeriods).catch(e =>
          console.warn('Reminder sync failed', e)
        );
      }
      // 알림 권한, 백그라운드 동기화 예약, 세션 쿠키 복원은 서로 독립이라 함께 처리 (시작 대기 시간 단축)
      // Capacitor가 앱 시작 시 지운 LMS 세션 쿠키를 복원 → 세션이 살아 있으면 SSO 재로그인 생략(PC 세션 보호)
      const [, , , restoreResult] = await Promise.all([
        cfg.pushNotificationsEnabled ? NotificationService.requestPermission() : Promise.resolve(),
        configureBackgroundSync(isBackgroundSyncOn(cfg) && hasAccount, cfg.syncIntervalMinutes ?? 30),
        syncNotificationPrefs(cfg),
        hasAccount ? restoreLmsSession() : Promise.resolve({ restored: false, hasCookie: false }),
      ]);

      // 포그라운드 진입 시: 계정 정보가 있는 경우 세션 유효성 확인 및 무자각 자동 재인증
      if (hasAccount) {
        const { restored, hasCookie } = restoreResult;
        const session = await LmsAuthService.checkSession();
        debugLog('app', '시작 시 세션 확인', { restoredCookie: restored, hasCookie, session });
        if (session === 'error') {
          // 네트워크 오류: 세션이 끊겼는지 알 수 없으므로 재로그인하지 않고 캐시 화면 유지
        } else if (session === 'invalid') {
          // 세션 쿠키 자체가 없으면 끊긴 게 아니라 처음부터 세션이 없는 것이므로 다른 곳 로그인을 의심하지 않음
          // (restored=false는 "이미 쿠키가 있어 복원할 필요가 없었음"일 수도 있으므로 hasCookie로 판단)
          const allowed =
            !hasCookie && !isSyncPaused()
              ? true
              : await canRelogin({ enabled: cfg.protectPcSession !== false, interactive: false });
          if (!allowed) {
            debugLog('app', '다른 곳 로그인 의심 → 시작 시 재로그인 생략');
            return;
          }
          try {
            await LmsAuthService.login(cfg.userId, cfg.userPw, true);
            performSync(cfg, st, { silent: true, sessionVerified: true });
          } catch (reauthErr) {
            if (isCredentialsError(reauthErr)) handleCredentialsRejected(cfg);
            else console.warn('Foreground silent re-auth skipped or failed', reauthErr);
          }
        } else {
          performSync(cfg, st, { silent: true, sessionVerified: true });
        }
      }
    }
    init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 앱 화면 복귀(포그라운드 전환): 마지막 동기화가 RESUME_SYNC_AFTER_MS보다 오래됐으면 조용히 동기화하고,
  // 최근이면 세션만 확인해 끊겼을 때만 동기화 (다시 로그인할지는 performSync가 PC 보호 기준으로 판단).
  // 세션이 살아 있어도 동기화하는 이유: 백그라운드 확인이 같은 세션을 30분마다 써서 세션이 몇 시간씩 유지되므로
  // 끊김만 기다리면 앱이 메모리에 남아 있는 동안 예전 목록이 그대로 남음
  const lastResumeSyncRef = useRef<number>(Date.now());
  useEffect(() => {
    const handleVisibilityChange = async () => {
      if (document.visibilityState !== 'visible' || !config?.userId || !config?.userPw) return;
      const now = Date.now();
      if (now - lastResumeSyncRef.current < 10000) return;
      lastResumeSyncRef.current = now;

      const lastSyncAt = stateRef.current.lastSyncAt || 0;
      if (now - lastSyncAt < RESUME_SYNC_AFTER_MS) {
        const session = await LmsAuthService.checkSession();
        debugLog('app', '포그라운드 복귀 세션 확인', { session });
        if (session !== 'invalid') return;
      } else {
        debugLog('app', '포그라운드 복귀: 마지막 동기화가 오래됨 → 동기화', {
          minutesSinceSync: lastSyncAt ? Math.round((now - lastSyncAt) / 60000) : null,
        });
      }
      performSync(config, undefined, { silent: true });
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [config, performSync]);

  // ---------- 로그인 전 학교 소식 ----------
  // force: 새로고침 버튼은 기한과 관계없이 다시 받음. 처음 열 때는 기한이 지난 것만 (학사일정 일주일에 1번, 공지 2시간에 1번).
  // 새 글 기준만 잡고 알림은 보내지 않음
  const openGuestNews = async (force = false) => {
    setGuestNews(true);
    setGuestLoading(true);
    try {
      const { data, changed } = await syncHomepage(stateRef.current.homepage, new Date(), force);
      if (changed) {
        const next = { ...stateRef.current, homepage: data };
        stateRef.current = next;
        setState(next);
        saveAppState(next);
      }
      // syncHomepage는 오류를 삼키고, 요청이 하나라도 성공하면 changed=true.
      // 새로고침인데 changed=false면 모두 실패, 처음 열 때는 받은 것도 저장된 것도 없을 때 실패로 봄
      const has =
        Object.values(data.notices || {}).some(l => l.length > 0) || Object.values(data.schedules || {}).some(l => l.length > 0);
      if (!changed && (force || !has)) showToast('학교 홈페이지에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
    } catch (e) {
      console.warn('Guest homepage sync failed', e);
    } finally {
      setGuestLoading(false);
    }
  };
  // 로그인 전 보기를 닫을 때 게시판·하위 탭도 처음으로 (로그인 뒤 소식 > 학교 공지와 같은 값을 씀)
  const closeGuestNews = () => {
    setGuestNews(false);
    setGuestSub('school');
    setSchoolBoard('all');
    setSelectedSchedule(null);
  };
  useBackHandler(guestNews && !(config?.userId && config?.userPw), closeGuestNews);
  // 로그인 전 보기 중에 바로가기·알림이 오면 로그인 화면으로 (target은 로그인 뒤 처리)
  const hasAccount = !!(config?.userId && config?.userPw);
  useEffect(() => {
    if (hasAccount) return;
    const onEvent = () => closeGuestNews();
    window.addEventListener('hsOpenTarget', onEvent);
    return () => window.removeEventListener('hsOpenTarget', onEvent);
  }, [hasAccount]);

  // ---------- 학사 가리기 (docs/ia-redesign.md 6) ----------
  // 설정(hideGrades, 기본 켬)이 켜져 있으면 학사 탭 전체를 가리고, 눈 아이콘으로 펼친 상태는 저장하지 않아
  // 학사 탭을 떠나거나 앱을 벗어나면 다시 가린다
  const [academicRevealed, setAcademicRevealed] = useState(false);
  const canHideAcademic = config?.hideGrades !== false;
  const academicHidden = canHideAcademic && !academicRevealed;
  // 학사 탭을 떠나거나 가리기 설정을 바꾸면(다시 켰을 때 펼친 채로 남지 않게) 다시 가림
  useEffect(() => {
    if (activeTab !== 'academics') setAcademicRevealed(false);
  }, [activeTab]);
  useEffect(() => setAcademicRevealed(false), [config?.hideGrades]);
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden) setAcademicRevealed(false);
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => document.removeEventListener('visibilitychange', onHidden);
  }, []);

  /**
   * 새로 열린 신청 기간 알림 (학사 새로고침 때만 확인). 켠 카테고리·직접 켠 일정만, 여러 건이면 묶음.
   * 처음 연결할 때(기록 없음)는 이미 열려 있던 것을 한꺼번에 알리지 않고 기록만 함. 돌려준 값을 저장
   */
  const notifyOpenedPeriods = (periods: ApplicationPeriod[] | undefined, notified: string[] | undefined): string[] | undefined => {
    if (!periods) return notified;
    // 이름과 관계없이 새로 열린 기간을 모두 받고, 카테고리 설정은 신청·납부 같은 이름에만 적용 (그 밖은 직접 켠 것만)
    const opened = findNewlyOpenedPeriods(periods, notified || [], Date.now(), true);
    const cfg = configRef.current;
    if (notified && cfg && cfg.pushNotificationsEnabled !== false) {
      // 홈페이지 학사일정과 겹치는 기간은 화면에 그쪽 항목으로 보이므로 그 id로 설정을 보고 화면을 엶
      const events = Object.values(stateRef.current.homepage?.schedules || {}).flat();
      // 카테고리도 화면에 보이는 항목(겹치면 홈페이지 제목)으로 판정해 일정 상세 토글과 같게
      const toAlert = opened.filter(p => {
        const hp = matchingHomepageEvent(p, events);
        return isScheduleAlertOn({ id: periodItemId(p, events), title: hp ? hp.title : p.name }, cfg, isOpenAlertName(p.name));
      });
      if (toAlert.length === 1) {
        const p = toAlert[0];
        NotificationService.sendLocalNotification('🗓️ 신청 기간이 열렸어요', `${p.name} (${p.endDate.slice(5).replace('-', '.')}까지)`, `hs_period_open_${p.id}`, {
          open: 'news:schedule',
          itemId: periodItemId(p, events),
        });
      } else if (toAlert.length > 1) {
        NotificationService.sendLocalNotification(
          `🗓️ 신청 기간 ${toAlert.length}개가 열렸어요`,
          `${toAlert[0].name} 외 ${toAlert.length - 1}개`,
          `hs_period_open_${toAlert.map(p => p.id).join('_')}`,
          { open: 'news:schedule' }
        );
      }
    }
    // 오래된 기록은 뒤에서부터 300개만 (지난 학기 일정은 다시 열리지 않음)
    return [...(notified || []), ...opened.map(p => p.id)].slice(-300);
  };

  // ---------- 학사 동기화 ----------
  const academicSyncFailedRef = useRef(false);

  const handleSyncAcademic = async () => {
    if (!config?.userId || !config?.userPw) {
      showToast('로그인을 위해 아이디와 비밀번호를 먼저 입력해주세요.');
      return;
    }
    setIsAcademicSyncing(true);
    try {
      showToast('종합정보시스템에서 시간표·성적을 불러오는 중...');
      // 학번은 종합정보 로그인(/cs/init/user)이 직접 주고, LMS 학번은 보조값일 뿐이므로
      // LMS SSO 로그인(PC 세션을 끊음)은 하지 않고 세션이 살아 있을 때만 세션 확인으로 채운다
      if (!LmsAuthService.getUserNo()) {
        await LmsAuthService.checkSession();
      }
      const { HsctisScraperService } = await loadHsctis();
      // 앱이 켜져 있는 동안은 종합정보 세션을 재사용하고, 만료가 확인될 때만 SSO로 다시 로그인
      const fetched = await HsctisScraperService.syncAcademic(config.userId, config.userPw);
      // 학적 요약은 새로 로그인했을 때만 오므로, 세션을 재사용해 비어 있으면 이전 값을 유지
      // 부가 정보(학적 변동·등록금 등)도 조회에 실패해 비어 있으면 이전 값을 유지
      const prev = stateRef.current.academicData;
      const academicData = {
        ...fetched,
        studentRecord: fetched.studentRecord ?? prev?.studentRecord ?? null,
        // 성적·졸업 진단·채플 중 일부만 실패했으면 그 부분은 이전 값 (모두 실패면 위에서 오류)
        gradeSummary: fetched.gradeSummary ?? prev?.gradeSummary ?? null,
        graduation: fetched.graduation ?? prev?.graduation ?? null,
        chapel: fetched.chapel ?? prev?.chapel ?? null,
        // 등록금은 조회 기간이 아니면 빈 목록이 오므로 마지막으로 본 값을 남겨 둠 (설계 3.5)
        tuition:
          fetched.tuition && !fetched.tuition.available && !fetched.tuition.payments.length && prev?.tuition?.payments.length
            ? { available: false, payments: prev.tuition.payments }
            : fetched.tuition ?? prev?.tuition,
        scholarships: fetched.scholarships ?? prev?.scholarships,
        leaveRequests: fetched.leaveRequests ?? prev?.leaveRequests,
        recordChanges: fetched.recordChanges ?? prev?.recordChanges,
        majorRequests: fetched.majorRequests ?? prev?.majorRequests,
        applicationPeriods: fetched.applicationPeriods ?? prev?.applicationPeriods,
      };
      const nextState: AppStateData = {
        ...stateRef.current,
        academicData,
        notifiedPeriodIds: notifyOpenedPeriods(academicData.applicationPeriods, stateRef.current.notifiedPeriodIds),
      };
      stateRef.current = nextState;
      setState(nextState);
      saveAppState(nextState);
      // 신청 기간이 바뀌었을 수 있으니 학교 일정 마감 알림도 다시 예약
      syncDeadlineReminders(
        nextState.assignments,
        nextState.lectures,
        configRef.current || config,
        undefined,
        nextState.homepage,
        academicData.applicationPeriods
      ).catch(e => console.warn('Reminder sync failed', e));
      academicSyncFailedRef.current = false;
      debugLog('academic', '학사 동기화 완료', {
        semesters: academicData.gradeSummary?.semesters.length ?? 0,
        timetableSlots: academicData.timetable.length,
        graduation: academicData.graduation
          ? `${academicData.graduation.totalAcquiredCredits}/${academicData.graduation.totalRequiredCredits}`
          : null,
      });
      showToast('학사 정보를 갱신했습니다.');
    } catch (e: any) {
      console.warn('Academic sync error', e);
      academicSyncFailedRef.current = true;
      if (isCredentialsError(e)) {
        handleCredentialsRejected();
        return;
      }
      showToast('종합정보 연결 실패: ' + (e.message || '인증 정보를 확인해주세요.'));
    } finally {
      setIsAcademicSyncing(false);
    }
  };

  // 수업·학사 탭 전환 시 학사 데이터가 없으면 자동 동기화 시도 (실패 후 무한 재시도 방지)
  useEffect(() => {
    if (
      (activeTab === 'academics' || (activeTab === 'classes' && classesSub === 'timetable')) &&
      config?.userId &&
      config?.userPw &&
      !state.academicData &&
      !isAcademicSyncing &&
      !academicSyncFailedRef.current
    ) {
      handleSyncAcademic();
    }
  }, [activeTab, classesSub, config?.userId, config?.userPw, state.academicData, isAcademicSyncing]);

  // ---------- 설정 (즉시 적용) ----------
  const updateConfig = useCallback(
    async (patch: Partial<UserConfig>) => {
      if (!config) return;
      const next: UserConfig = { ...config, ...patch };
      setConfig(next);
      try {
        await saveConfig(next);
      } catch (e: any) {
        showToast(e.message || '설정 저장에 실패했습니다.');
        return;
      }

      const changed = (k: keyof UserConfig) => patch[k] !== undefined && patch[k] !== config[k];
      if (changed('pushNotificationsEnabled') && next.pushNotificationsEnabled) {
        await NotificationService.requestPermission();
      }
      if (changed('backgroundSyncEnabled') || changed('pushNotificationsEnabled') || changed('syncIntervalMinutes')) {
        await configureBackgroundSync(isBackgroundSyncOn(next), next.syncIntervalMinutes ?? 30);
      }
      if (changed('protectPcSession') && next.protectPcSession === false) {
        resumeSync();
      }
      if (
        changed('ddayReminderEnabled') ||
        changed('threeHourReminderEnabled') ||
        changed('pushNotificationsEnabled') ||
        changed('scheduleAlertCategories') ||
        changed('scheduleAlertOverrides')
      ) {
        syncDeadlineReminders(
          stateRef.current.assignments,
          stateRef.current.lectures,
          next,
          undefined,
          stateRef.current.homepage,
          stateRef.current.academicData?.applicationPeriods
        ).catch(e =>
          console.warn('Reminder sync failed', e)
        );
      }
      if (changed('pushNotificationsEnabled') || changed('newAssignmentAlert') || changed('newNoticeAlert')) {
        syncNotificationPrefs(next);
      }
    },
    [config]
  );

  const changeAccount = async (userId: string, userPw: string): Promise<boolean> => {
    if (!config) return false;
    try {
      await LmsAuthService.login(userId, userPw, true);
      const next = { ...config, userId, userPw };
      setConfig(next);
      await saveConfig(next);
      showToast('계정 정보를 확인하고 저장했습니다.');
      performSync(next, undefined, { sessionVerified: true });
      return true;
    } catch (e: any) {
      showToast('변경 실패: ' + (e.message || '아이디 또는 비밀번호가 올바르지 않습니다.'));
      return false;
    }
  };

  const handleLogout = async () => {
    if (!config) return;
    // 아이디 저장(또는 아이디 저장을 포함하는 자동 로그인)이 켜져 있으면 다음 로그인 화면에 아이디를 남긴다
    const keepId = config.rememberId !== false || config.autoLogin !== false;
    const emptyCfg: UserConfig = {
      ...config,
      userId: keepId ? config.userId : '',
      userPw: '',
      // 비밀번호가 비면 saveConfig는 rememberId만 보고 아이디 보존을 정하므로, 자동 로그인으로 보존한 경우도 맞춰 둠
      rememberId: keepId ? true : config.rememberId,
    };
    setConfig(emptyCfg);
    await saveConfig(emptyCfg);
    await clearSecureStorage();
    await configureBackgroundSync(false, 30);
    await clearLmsSession();
    resumeSync(); // 다른 곳 로그인 의심으로 멈춘 상태가 다음 로그인으로 넘어가지 않게

    // 학교 공지·학사일정은 공개 정보라 남김: 로그인 전 보기에서 바로 보이고 다음 로그인 때 새 글 기준도 이어짐
    const cleared: AppStateData = { ...EMPTY_STATE, homepage: stateRef.current.homepage };
    stateRef.current = cleared;
    setState(cleared);
    await saveAppState(cleared);

    setSubpages([]);
    closeSheet();
    setSearchOpen(false);
    // 다음 로그인(다른 계정일 수 있음)이 이전 화면 상태·학사 동기화 실패 기록을 물려받지 않게
    resetView();

    await LmsAuthService.logout();
    // 종합정보 모듈을 이번 실행에서 불러온 적이 없으면 세션도 없으므로 정리할 것이 없음
    await loadHsctis().then(m => m.HsctisAuthService.logout()).catch(() => undefined);
    showToast('로그아웃되었습니다.');
  };

  // ---------- 탭 이동 ----------
  const navigate = (target: HomeNavigateTarget) => {
    if (target.tab === 'todo') goTo({ tab: 'todo', todoSub: target.sub });
    else if (target.tab === 'academics') goTo({ tab: 'academics', ...(target.sub ? { academic: target.sub } : {}) });
    else if (target.tab === 'classes') goTo({ tab: 'classes', classesSub: 'timetable', courseId: null });
    else goTo({ tab: 'news', newsSub: target.sub || 'notices' });
  };

  const changeLmsSub = (sub: ViewState['todoSub'] | ViewState['newsSub']) => {
    if (activeTab === 'todo') goTo({ todoSub: sub as ViewState['todoSub'] });
    else goTo({ newsSub: sub as ViewState['newsSub'] });
  };

  // 소식 > 일정 = 홈페이지 학사일정 + 종합정보 신청 기간
  const scheduleItems = useMemo(
    () => buildScheduleItems(state.homepage, state.academicData?.applicationPeriods),
    [state.homepage, state.academicData?.applicationPeriods]
  );
  const scheduleGroups = useMemo(() => groupSchedule(scheduleItems, nowMs), [scheduleItems, nowMs]);
  // 카테고리를 켜면 알림이 가는 일정 (일정 상세의 '이 일정 알림' 토글이 실제 예약과 같게)
  const scheduleCandidates = useMemo(
    () => scheduleAlertCandidateIds(state.homepage, state.academicData?.applicationPeriods, nowMs),
    [state.homepage, state.academicData?.applicationPeriods, nowMs]
  );
  // 학사 화면에 보여 줄 관련 신청 기간: 진행 중·예정, 오래 열려 있는 상시성 기간은 뺌
  const activeSchedule = useMemo(
    () => [...scheduleGroups.ongoing, ...scheduleGroups.upcoming].filter(i => !i.long),
    [scheduleGroups]
  );
  const ongoingScheduleTitles = useMemo(
    () => scheduleGroups.ongoing.filter(i => !i.long).map(i => i.title),
    [scheduleGroups]
  );

  const openRule = (topic: RuleTopicId) => {
    setRuleFocus(topic);
    goTo({ academic: 'rules' });
  };

  const renderAcademicScreen = () => {
    const props = {
      data: state.academicData || ({ lastUpdated: null, gradeSummary: null, timetable: [], graduation: null } as AcademicData),
      studentNo: profile.studentNo,
      schedule: activeSchedule,
      onOpenSchedule: setSelectedSchedule,
      onOpenRule: openRule,
    };
    switch (academicSub) {
      case 'check':
        return <StudyCheckScreen {...props} />;
      case 'multiMajor':
        return <MultiMajorScreen {...props} />;
      case 'record':
        return <RecordScreen {...props} />;
      case 'tuition':
        return <TuitionScreen {...props} />;
      case 'scholarship':
        return <ScholarshipScreen {...props} />;
      case 'rules':
        return <RulesScreen focus={ruleFocus} />;
      default:
        return null;
    }
  };

  const homeCards: HomeCardSetting[] = useMemo(() => normalizeHomeCards(config?.homeCards), [config?.homeCards]);
  // 홈에서 뺀 졸업 학점 카드(결정 4): 켜 두었던 사용자에게 한 번 안내하고 저장값에서 지움 (지운 뒤엔 다시 안 뜸)
  useEffect(() => {
    if (!hasAccount || !hadGraduationCard(config?.homeCards as Array<{ id: string; enabled?: boolean }>)) return;
    updateConfig({ homeCards: normalizeHomeCards(config?.homeCards) });
    showToast('졸업 학점 카드는 홈에서 빠졌어요. 학사 탭 > 졸업 진단에서 볼 수 있어요.');
  }, [hasAccount, config?.homeCards]);
  // 홈 마감 임박에 섞을 학교 일정: 알림을 켠 것만 (결정 1). id는 화면 항목과 같음
  const schoolDeadlines = useMemo(() => {
    if (!config || config.pushNotificationsEnabled === false) return [];
    const on = new Set(buildScheduleAlertReminders(state.homepage, state.academicData?.applicationPeriods, config, nowMs).map(r => r.id));
    return scheduleItems.filter(i => on.has(i.id));
  }, [state.homepage, state.academicData?.applicationPeriods, config?.pushNotificationsEnabled, config?.scheduleAlertCategories, config?.scheduleAlertOverrides, scheduleItems, nowMs]);
  // 마감 임박에 이미 섞인 일정은 빼고 (결정 1: 나머지만 다가오는 학교 일정에)
  const homeUpcomingSchedule = useMemo(() => {
    const mixed = new Set(schoolDeadlines.map(i => i.id));
    return upcomingForHome(scheduleItems.filter(i => !mixed.has(i.id)), nowMs);
  }, [scheduleItems, schoolDeadlines, nowMs]);

  const profile: StudentProfile = {
    name: state.profile?.name || LmsAuthService.getUserName() || state.academicData?.gradeSummary?.student?.name || '',
    studentNo: state.profile?.studentNo || LmsAuthService.getUserNo() || config?.userId || '',
    dept: state.profile?.dept || LmsAuthService.getDeptName() || state.academicData?.gradeSummary?.student?.major || '',
    gradeYear: state.academicData?.gradeSummary?.student?.gradeYear,
  };

  // ---------- 뒤로가기: 열린 창이 없을 때 → 이전 화면 → 홈 ----------
  const loggedIn = !!(config?.userId && config?.userPw);
  const navHistoryRef = useRef(navHistory);
  navHistoryRef.current = navHistory;
  useEffect(() => {
    setRootBack(loggedIn && (navHistory.length > 0 || activeTab !== 'home'), () => {
      if (!loggedIn) return false;
      const history = navHistoryRef.current;
      const cur = viewRef.current;
      // 탭 안의 하위 화면이면 먼저 그 탭의 위 화면으로 (과목 상세 → 과목 목록, 학사 하위 → 허브)
      // (docs/ia-redesign.md 4.3: 화면 스택 한 단계 뒤로 → 탭 루트 → 홈)
      // 단, 같은 탭 안에서 온 기록이 있으면 그쪽이 먼저 (학업 점검 → 규정 보기 → 뒤로 = 학업 점검)
      const sameTabPrev = history.length > 0 && history[history.length - 1].tab === cur.tab;
      const up = sameTabPrev ? null : parentView(cur);
      if (up) {
        const rest = upNavHistory(history, cur, up);
        navHistoryRef.current = rest; // 빠르게 연달아 눌러도 같은 화면을 두 번 꺼내지 않게
        setNavHistory(rest);
        viewRef.current = up;
        applyView(up);
        return true;
      }
      const prev = history[history.length - 1];
      if (prev) {
        const rest = history.slice(0, -1);
        navHistoryRef.current = rest;
        setNavHistory(rest);
        // 다른 탭이 기억하는 화면(과목 상세 등)은 그대로 두고 돌아갈 탭의 화면만 되돌림
        const next = restoreView(cur, prev);
        viewRef.current = next;
        applyView(next);
        return true;
      }
      if (viewRef.current.tab !== 'home') {
        goHome();
        return true;
      }
      return false;
    });
  }, [loggedIn, navHistory, activeTab, goHome]);
  useEffect(() => () => setRootBack(false, () => false), []);

  // ---------- 알림·위젯을 눌러 연 화면 ----------
  // 항목이 아직 목록에 없으면(백그라운드에서 먼저 알게 된 새 항목) 동기화가 끝난 뒤 한 번 더 찾아 연다
  const pendingOpenItemRef = useRef<{ kind: 'assignment' | 'notice' | 'school' | 'schedule'; itemId: string } | null>(null);
  const tryOpenPendingItem = () => {
    const pending = pendingOpenItemRef.current;
    if (!pending) return;
    const st = stateRef.current;
    if (pending.kind === 'assignment') {
      const a = st.assignments.find(x => x.id === pending.itemId);
      if (a) {
        pendingOpenItemRef.current = null;
        setSelectedNotice(null);
        setSelectedAssignment(a);
      }
    } else if (pending.kind === 'school') {
      // hp_<게시판>_<글번호>: 그 게시판 칩을 고르고, 목록에 있으면 원문을 연다
      const m = /^hp_(\d+)_(\d+)$/.exec(pending.itemId);
      if (!m) {
        pendingOpenItemRef.current = null;
      } else {
        // 모르는 게시판 번호면 전체로 (없는 칩이 골라져 빈 목록이 되지 않게)
        setSchoolBoard(HOMEPAGE_BOARDS.some(b => b.id === m[1]) ? m[1] : 'all');
        const n = (st.homepage?.notices?.[m[1]] || []).find(x => x.artclNo === m[2]);
        // 아직 받지 않은 새 글이면 홈페이지 갱신 뒤 다시 찾음 (아래 state.homepage 효과)
        if (n) {
          pendingOpenItemRef.current = null;
          openExternal(n.url);
        }
      }
    } else if (pending.kind === 'schedule') {
      const items = buildScheduleItems(st.homepage, st.academicData?.applicationPeriods);
      let item = items.find(x => x.id === pending.itemId);
      // 홈페이지 학사일정을 받기 전에 보낸 신청 기간 알림(hs_period_)은 이제 겹치는 홈페이지 항목으로 보일 수 있음
      if (!item && pending.itemId.startsWith('hs_period_')) {
        const p = st.academicData?.applicationPeriods?.find(x => `hs_period_${x.id}` === pending.itemId);
        const events = Object.values(st.homepage?.schedules || {}).flat();
        if (p) item = items.find(x => x.id === periodItemId(p, events));
      }
      if (item) {
        pendingOpenItemRef.current = null;
        setSelectedSchedule(item);
      }
    } else if (pending.kind === 'notice') {
      const n = st.notices.find(x => x.id === pending.itemId);
      if (n) {
        pendingOpenItemRef.current = null;
        setSelectedAssignment(null);
        openNotice(n);
      }
    } else {
      pendingOpenItemRef.current = null;
    }
  };
  const openTargetRef = useRef<(t: OpenTarget) => void>(() => undefined);
  openTargetRef.current = (t: OpenTarget) => {
    if (!t.target || !loggedIn) return;
    debugLog('app', '알림으로 열기', { target: t.target, hasItem: !!t.itemId });
    // 옛 이름(lms:*, academics:schedule)도 새 화면으로 바꿔 받음 (utils/navHistory.ts).
    // 모르는 target이면 보던 화면을 닫지 않고 무시
    const r = resolveOpenTarget(t.target, t.itemId);
    if (!r) return;
    setSubpages([]);
    closeSheet();
    setSearchOpen(false);
    // 할 일·소식 목록의 과목·상태·안 읽음 거르기를 풀어 알림으로 온 항목이 목록에 보이게
    if (r.view.tab === 'todo' || r.view.tab === 'news') setListResetKey(k => k + 1);
    setNoticeUnreadFirst(r.view.tab === 'news' && r.view.newsSub === 'notices' && !t.itemId);
    setTodoStatusOnce(undefined); // 검색에서 끝난 강의를 열며 켠 '모두'가 남지 않게
    // 학교 공지 묶음 알림: 전에 골라 둔 게시판이 남아 새 글이 안 보이지 않게
    if (r.view.tab === 'news' && r.view.newsSub === 'school' && !t.itemId) setSchoolBoard('all');
    setRuleFocus(null);
    if (r.view.tab === 'home') goHome();
    else goTo(r.view);
    const pending = r.item && t.itemId ? { kind: r.item, itemId: t.itemId } : null;
    pendingOpenItemRef.current = pending;
    tryOpenPendingItem();
    // 동기화가 돌지 않으면(방금 동기화했거나 학사 일정이라 LMS 동기화와 무관) 아래 isSyncing 효과가 정리하지 못하므로
    // 잠시 뒤에도 못 찾았고 동기화 중이 아니면 포기 (나중에 다른 화면에서 뜬금없이 열리지 않게)
    if (pending) {
      setTimeout(() => {
        if (pendingOpenItemRef.current !== pending || isSyncingRef.current) return;
        pendingOpenItemRef.current = null;
        showToast('항목을 찾을 수 없어요. 삭제됐거나 기간이 끝났을 수 있어요.');
      }, 20000);
    }
  };
  useEffect(() => {
    if (!loggedIn) return;
    const run = (t: OpenTarget) => openTargetRef.current(t);
    consumeOpenTarget().then(run);
    const onEvent = () => consumeOpenTarget().then(run);
    window.addEventListener('hsOpenTarget', onEvent);
    const off = onNotificationOpen(extra => run({ target: extra.open, itemId: extra.itemId }));
    return () => {
      window.removeEventListener('hsOpenTarget', onEvent);
      off();
    };
  }, [loggedIn]);
  useEffect(tryOpenPendingItem, [state.assignments, state.notices, state.homepage, state.academicData]);
  const wasSyncingRef = useRef(false);
  const isSyncingRef = useRef(false);
  isSyncingRef.current = isSyncing;
  useEffect(() => {
    if (wasSyncingRef.current && !isSyncing) {
      tryOpenPendingItem();
      // 동기화 뒤에도 없으면 포기 (나중에 뜬금없이 열리지 않게). 목록은 이미 열려 있음 (설계 4.2).
      // 학교 공지·일정은 홈페이지 갱신이 LMS 동기화보다 늦게 끝나므로 조금 더 기다렸다가 판단
      const giveUp = () => {
        if (pendingOpenItemRef.current) showToast('항목을 찾을 수 없어요. 삭제됐거나 기간이 끝났을 수 있어요.');
        pendingOpenItemRef.current = null;
      };
      const kind = pendingOpenItemRef.current?.kind;
      if (kind === 'school' || kind === 'schedule') {
        const waiting = pendingOpenItemRef.current;
        setTimeout(() => pendingOpenItemRef.current === waiting && giveUp(), 15000);
      } else {
        giveUp();
      }
    }
    wasSyncingRef.current = isSyncing;
  }, [isSyncing]);

  // ---------- 새 버전 안내 (GitHub Releases) ----------
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  useEffect(() => {
    if (!loggedIn) return;
    checkForUpdate().then(info => {
      if (info && !isUpdateDismissed(info.version)) setUpdateInfo(info);
    });
  }, [loggedIn]);

  // ---------- 당겨서 새로고침 (홈·할 일·소식·수업 > 과목) ----------
  // 시간표·학사는 새로고침마다 종합정보 SSO 로그인을 하므로 실수로 당겨 로그인되지 않게 새로고침 버튼으로만
  const isCoursesView = activeTab === 'classes' && classesSub === 'courses';
  const pullDistance = usePullToRefresh(contentRef, {
    enabled: loggedIn && (activeTab === 'home' || isLmsTab || isCoursesView) && !isSyncing,
    onRefresh: () => performSync(),
  });

  // ---------- 본문을 좌우로 밀어 하위 탭 넘기기 (할 일·수업·과목 상세) ----------
  // 위쪽 하위 탭을 일일이 누르지 않아도 되게. 하단 탭은 넘기지 않음
  const pageRef = useRef<HTMLDivElement>(null);
  const swipe: { tabs: string[] | null; active: string; onChange: (id: string) => void } = !loggedIn
    ? { tabs: null, active: '', onChange: () => undefined }
    : activeTab === 'todo'
    ? { tabs: TODO_TABS, active: todoSub, onChange: id => goTo({ todoSub: id as ViewState['todoSub'] }) }
    : activeTab === 'news'
    ? { tabs: NEWS_TABS, active: newsSub, onChange: id => goTo({ newsSub: id as ViewState['newsSub'] }) }
    : activeTab === 'classes' && courseId
    ? { tabs: COURSE_TABS.map(t => t.id), active: courseTab, onChange: id => setCourseTab(id as CourseTab) }
    : activeTab === 'classes'
    ? { tabs: CLASSES_SECTIONS.map(t => t.id), active: classesSub, onChange: id => goTo({ classesSub: id as ViewState['classesSub'] }) }
    : { tabs: null, active: '', onChange: () => undefined };
  useSwipeTabs(contentRef, pageRef, swipe);

  // 본문이 상단 바 아래로 밀려 올라갔으면 상단 바에 그림자. 화면(탭·하위 탭)을 바꾸면 본문을 맨 위부터 보여 줌
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    contentRef.current?.scrollTo(0, 0);
    setScrolled(false);
  }, [activeTab, todoSub, newsSub, academicSub, classesSub, courseId, courseTab]);

  if (!config) {
    return (
      <div className="min-h-screen max-w-md mx-auto bg-white dark:bg-zinc-900 p-4 space-y-4">
        <div className="h-12 bg-zinc-200 dark:bg-zinc-800 rounded-xl animate-pulse" />
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-20 bg-zinc-200 dark:bg-zinc-800 rounded-2xl animate-pulse" />
          ))}
        </div>
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-24 bg-zinc-200 dark:bg-zinc-800 rounded-2xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  // 로그인 전 학교 소식: 학교 공지 · 일정만 (종 버튼·알림 토글 없음)
  if ((!config.userId || !config.userPw) && guestNews) {
    return (
      <div className="flex flex-col h-screen max-w-md mx-auto bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 overflow-hidden relative">
        <header className="flex-shrink-0 px-4 bg-white dark:bg-zinc-900 border-b border-zinc-200/80 dark:border-zinc-800">
          <div className="flex items-center gap-1 min-h-[60px] py-2 -ml-2">
            <button onClick={closeGuestNews} aria-label="로그인 화면으로" className="p-2 rounded-xl text-zinc-600 dark:text-zinc-300">
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="flex-1 min-w-0">
              <h1 className="text-base font-black tracking-tight">학교 소식</h1>
              <p className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">로그인하면 과제·과목 공지·학사 정보도 볼 수 있어요</p>
            </div>
            <button onClick={() => openGuestNews(true)} disabled={guestLoading} aria-label="새로고침" className="p-2 rounded-xl text-zinc-500 disabled:opacity-60">
              <RotateCw className={`w-5 h-5 ${guestLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <HeaderTabs
            tabs={[
              { id: 'school' as const, label: '학교 공지' },
              { id: 'schedule' as const, label: '일정' },
            ]}
            active={guestSub}
            onChange={id => setGuestSub(id as typeof guestSub)}
          />
        </header>
        <div className="flex-1 overflow-y-auto no-scrollbar p-4 pb-8">
          {guestSub === 'school' ? (
            <SchoolNoticeList
              homepage={state.homepage}
              board={schoolBoard}
              onBoardChange={setSchoolBoard}
              emptyHint="학교 공지를 아직 불러오지 않았어요. 위 새로고침 버튼을 눌러 주세요."
            />
          ) : (
            <ScheduleList
              items={buildScheduleItems(state.homepage, undefined)}
              onOpen={setSelectedSchedule}
              emptyHint="학사일정을 아직 불러오지 않았어요. 위 새로고침 버튼을 눌러 주세요."
            />
          )}
        </div>
        <ScheduleSheet item={selectedSchedule} onClose={() => setSelectedSchedule(null)} />
        {toastMessage && (
          <div className="toast-anim absolute top-3 inset-x-4 bg-hs-800 dark:bg-hs-500 text-white px-4 py-2.5 rounded-2xl shadow-xl z-50 flex items-center gap-2 text-xs font-semibold">
            <CheckCircle className="w-4 h-4 text-emerald-400 dark:text-emerald-300 flex-shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}
      </div>
    );
  }

  // 최초 로그인 온보딩 화면
  if (!config.userId || !config.userPw) {
    return (
      <div className="flex flex-col h-screen max-w-md mx-auto bg-white dark:bg-zinc-900">
        <Suspense fallback={<div className="flex-1" />}>
        <OnboardingView
          initialUserId={config.userId || ''}
          initialRememberId={config.rememberId !== false}
          notice={loginNotice}
          onBrowseNews={() => openGuestNews()}
          onLogin={async (id, pw, geminiKey, options) => {
            // 1. LMS 서버에 먼저 실제 로그인을 시도하여 검증 (실패 시 에러 발생 -> OnboardingView 에러 표시)
            await LmsAuthService.login(id, pw, true);

            // 다른 계정으로 로그인하면 이전 계정의 화면 데이터·본 항목 기록을 비움
            const switchingUser = !!config.userId && config.userId !== id;
            // 학교 공지·학사일정은 공개 정보라 남김 (로그인 전 보기에서 받은 것)
            const fresh: AppStateData = { ...EMPTY_STATE, homepage: stateRef.current.homepage };
            if (switchingUser) {
              resetView();
              setState(fresh);
              stateRef.current = fresh;
              await saveAppState(fresh);
            }
            closeGuestNews();

            // 2. 검증 성공 시에만 config 저장 및 상태 반영
            const updated: UserConfig = applyReleasePolicy({
              ...config,
              userId: id,
              userPw: pw,
              geminiApiKey: geminiKey,
              rememberId: options?.rememberId ?? true,
              autoLogin: options?.autoLogin ?? true,
            });
            await saveConfig(updated);
            setConfig(updated);
            setLoginNotice(null);

            // 로그아웃 때 꺼 둔 백그라운드 동기화를 설정대로 다시 켬
            if (updated.pushNotificationsEnabled) await NotificationService.requestPermission();
            await configureBackgroundSync(isBackgroundSyncOn(updated), updated.syncIntervalMinutes ?? 30);
            await syncNotificationPrefs(updated);

            performSync(updated, switchingUser ? fresh : undefined, { sessionVerified: true }).catch(e =>
              console.error('Initial sync error:', e)
            );
          }}
          isLoading={isSyncing}
        />
        </Suspense>
        <ExitHint bottomClass="bottom-6" />
      </div>
    );
  }

  const topSubpage = subpages[subpages.length - 1];

  const tabs: Array<{ id: MainTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: 'home', label: '홈', icon: Home },
    { id: 'todo', label: '할 일', icon: ListTodo, badge: dueSoonCount },
    { id: 'news', label: '소식', icon: Megaphone, badge: unreadNoticeCount },
    { id: 'classes', label: '수업', icon: CalendarDays },
    { id: 'academics', label: '학사', icon: GraduationCap },
  ];

  return (
    <div className="flex flex-col h-screen max-w-md mx-auto bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 overflow-hidden relative">
      {/* 동기화 진행 표시 (상단 얇은 막대) */}
      {(isSyncing || isAcademicSyncing) && (
        <div className="absolute top-0 inset-x-0 h-0.5 z-40 overflow-hidden bg-hs-100 dark:bg-hs-950">
          <div className="h-full w-1/3 bg-hs-600 dark:bg-hs-400 animate-[syncbar_1.2s_ease-in-out_infinite]" />
        </div>
      )}

      {/* 토스트 */}
      {toastMessage && (
        <div className="toast-anim absolute top-3 inset-x-4 bg-hs-800 dark:bg-hs-500 text-white px-4 py-2.5 rounded-2xl shadow-xl z-50 flex items-center gap-2 text-xs font-semibold">
          <CheckCircle className="w-4 h-4 text-emerald-400 dark:text-emerald-300 flex-shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* 상단 바: 탭 제목·버튼·하위 탭. 본문만 스크롤되어 목록을 내려도 하위 탭을 바로 누를 수 있음 */}
      <header
        className={`relative z-10 flex-shrink-0 px-4 bg-white dark:bg-zinc-900 border-b border-zinc-200/80 dark:border-zinc-800 transition-shadow ${
          scrolled ? 'shadow-[0_4px_12px_-6px_rgba(42,32,54,0.25)]' : ''
        }`}
      >
        {activeTab === 'home' && (
          <HomeHeader
            displayName={profile.name || '한신인'}
            lastSyncTime={state.lastSyncTime}
            lastSyncAt={state.lastSyncAt}
            isSyncing={isSyncing}
            onSync={() => performSync()}
            onOpenSettings={openSettings}
            onOpenSearch={() => setSearchOpen(true)}
          />
        )}
        {isLmsTab && (
          <LmsHeader
            title={activeTab === 'todo' ? '할 일' : '소식'}
            tabs={activeTab === 'todo' ? TODO_TABS : NEWS_TABS}
            state={state}
            subTab={activeTab === 'todo' ? todoSub : newsSub}
            onSubTabChange={changeLmsSub}
            readNoticeIds={readNoticeIdSet}
            onOpenSearch={() => setSearchOpen(true)}
            isSyncing={isSyncing}
            onSync={() => performSync()}
            onOpenSettings={openSettings}
          />
        )}
        {activeTab === 'classes' && (
          <ClassesHeader
            state={state}
            section={classesSub}
            onSectionChange={sec => goTo({ classesSub: sec })}
            course={state.courses.find(c => c.course_id === courseId) || null}
            courseId={courseId}
            courseTab={courseTab}
            onCourseTabChange={setCourseTab}
            onCloseCourse={goBackInTab}
            isAcademicLoading={isAcademicSyncing}
            onRefreshAcademic={handleSyncAcademic}
            isSyncing={isSyncing}
            onSync={() => performSync()}
            onOpenSettings={openSettings}
            onOpenSearch={() => setSearchOpen(true)}
            readNoticeIds={readNoticeIdSet}
          />
        )}
        {activeTab === 'academics' && (
          <AcademicHubHeader
            screen={academicSub}
            onBack={goBackInTab}
            academicData={state.academicData}
            isLoading={isAcademicSyncing}
            onRefresh={handleSyncAcademic}
            hidden={academicHidden}
            canHide={canHideAcademic}
            onToggleHidden={() => setAcademicRevealed(r => !r)}
            onOpenSettings={openSettings}
            onOpenSearch={() => setSearchOpen(true)}
          />
        )}
      </header>

      {/* 메인 콘텐츠 */}
      <div
        ref={contentRef}
        onScroll={e => setScrolled(e.currentTarget.scrollTop > 0)}
        className="flex-1 overflow-y-auto overflow-x-hidden no-scrollbar p-4 pb-24"
      >
        {/* 당겨서 새로고침 표시 */}
        {pullDistance > 0 && (
          <div className="flex flex-col items-center justify-end overflow-hidden" style={{ height: pullDistance }}>
            <RotateCw
              className={`w-5 h-5 mb-1 ${pullDistance >= PULL_TRIGGER_PX ? 'text-hs-700 dark:text-hs-300' : 'text-zinc-400'}`}
              style={{ transform: `rotate(${pullDistance * 4}deg)` }}
            />
            <span className="text-[10px] font-semibold text-zinc-400 mb-2">
              {pullDistance >= PULL_TRIGGER_PX ? '놓으면 새로고침' : '당겨서 새로고침'}
            </span>
          </div>
        )}
        {updateInfo && activeTab === 'home' && (
          <div className="mb-3.5 p-3 bg-hs-50 dark:bg-hs-950/60 border border-hs-200 dark:border-hs-900 rounded-2xl flex items-center gap-2.5">
            <Download className="w-5 h-5 text-hs-700 dark:text-hs-300 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-xs font-bold text-hs-900 dark:text-hs-100">새 버전 {updateInfo.version}이 나왔어요</div>
              <div className="text-[11px] text-hs-800/80 dark:text-hs-300/80 mt-0.5">받은 APK를 설치하면 데이터는 그대로 유지돼요.</div>
            </div>
            <button
              onClick={() => openExternal(updateInfo.url)}
              className="px-2.5 py-1.5 bg-hs-700 dark:bg-hs-500 text-white text-[11px] font-bold rounded-xl whitespace-nowrap"
            >
              받기
            </button>
            <button
              onClick={() => {
                dismissUpdate(updateInfo.version);
                setUpdateInfo(null);
              }}
              className="p-1 text-hs-700/60 dark:text-hs-300/60"
              aria-label="업데이트 안내 닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {syncPaused && (activeTab === 'home' || isLmsTab || isCoursesView) && (
          <div className="mb-3.5 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-2xl flex items-start gap-2.5">
            <MonitorSmartphone className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="text-xs font-bold text-amber-900 dark:text-amber-200">다른 곳에서 LMS 사용 중인 것 같아요</div>
              <div className="text-[11px] text-amber-800/80 dark:text-amber-300/80 mt-0.5 leading-snug">
                PC 쪽 로그인이 끊기지 않도록 자동 동기화를 멈췄어요. 다시 로그인하면 그쪽 LMS는 로그아웃돼요.
              </div>
            </div>
            <button
              onClick={() => {
                resumeSync();
                performSync(undefined, undefined, { forceLogin: true });
              }}
              disabled={isSyncing}
              className="self-center px-2.5 py-1.5 bg-amber-600 dark:bg-amber-500 text-white text-[11px] font-bold rounded-xl whitespace-nowrap disabled:opacity-50"
            >
              다시 로그인
            </button>
          </div>
        )}
        {/* 좌우로 밀 때 손가락을 따라 움직이는 부분 (위 안내 상자는 제자리) */}
        <div ref={pageRef}>
        {activeTab === 'home' && (
          <HomeView
            state={state}
            cards={homeCards}
            readNoticeIds={readNoticeIdSet}
            onOpenAssignment={openAssignment}
            onOpenNotice={openNotice}
            onNavigate={navigate}
            onEditHome={() => openSubpage('homeEdit')}
            schoolDeadlines={schoolDeadlines}
            upcomingSchedule={homeUpcomingSchedule}
            onOpenSchedule={setSelectedSchedule}
          />
        )}

        {activeTab === 'news' && newsSub === 'school' && (
          <SchoolNoticeList
            homepage={state.homepage}
            board={schoolBoard}
            onBoardChange={setSchoolBoard}
           
            alertBoards={config.schoolBoardAlerts || []}
            onToggleAlert={(id, on) => {
              const cur = config.schoolBoardAlerts || [];
              updateConfig({ schoolBoardAlerts: on ? [...cur.filter(x => x !== id), id] : cur.filter(x => x !== id) });
              if (on && config.pushNotificationsEnabled === false) showToast('푸시 알림이 꺼져 있어 알림이 오지 않아요. 설정에서 켜 주세요.');
            }}
          />
        )}
        {activeTab === 'news' && newsSub === 'schedule' && (
          <ScheduleList items={scheduleItems} onOpen={setSelectedSchedule} />
        )}
        {(activeTab === 'todo' || (activeTab === 'news' && newsSub === 'notices')) && (
          <LmsView
            key={`${activeTab}_${listResetKey}`}
            initialUnreadOnly={activeTab === 'news' && noticeUnreadFirst}
            initialTodoStatus={activeTab === 'todo' ? todoStatusOnce : undefined}
            state={state}
            tabs={activeTab === 'todo' ? TODO_TABS : NEWS_TABS}
            subTab={activeTab === 'todo' ? todoSub : newsSub}
            onSubTabChange={changeLmsSub}
            query={null}
            readNoticeIds={readNoticeIdSet}
            onOpenAssignment={openAssignment}
            onOpenNotice={openNotice}
            onMarkAllRead={markNoticesRead}
          />
        )}

        {isCoursesView && !courseId && (
          <CourseList state={state} readNoticeIds={readNoticeIdSet} onOpenCourse={openCourse} />
        )}
        {isCoursesView && courseId && (
          <CourseDetail
            key={courseId}
            state={state}
            courseId={courseId}
            tab={courseTab}
            readNoticeIds={readNoticeIdSet}
            onOpenAssignment={openAssignment}
            onOpenNotice={openNotice}
            onMarkAllRead={markNoticesRead}
          />
        )}

        {activeTab === 'academics' && academicSub === 'hub' && (
          <AcademicHub
            academicData={state.academicData}
            studentNo={profile.studentNo}
            hidden={academicHidden}
            isLoading={isAcademicSyncing}
            onRefresh={handleSyncAcademic}
            onOpen={screen => {
              setRuleFocus(null);
              goTo({ academic: screen });
            }}
            ongoingTitles={ongoingScheduleTitles}
          />
        )}

        {activeTab === 'academics' && NEW_ACADEMIC_SCREENS.includes(academicSub) && (
          academicHidden && academicSub !== 'rules' ? (
            <HiddenCard onReveal={() => setAcademicRevealed(true)} />
          ) : !state.academicData && academicSub !== 'rules' ? (
            <HiddenCardEmpty onRefresh={handleSyncAcademic} isLoading={isAcademicSyncing} />
          ) : (
            renderAcademicScreen()
          )
        )}

        {((activeTab === 'classes' && classesSub === 'timetable') ||
          (activeTab === 'academics' && (academicSub === 'grades' || academicSub === 'graduation'))) && (
          <Suspense fallback={<div className="h-40 bg-zinc-200/60 dark:bg-zinc-800/60 rounded-2xl animate-pulse" />}>
          <AcademicView
            key={activeTab}
            academicData={state.academicData}
            isLoading={isAcademicSyncing}
            onRefresh={handleSyncAcademic}
            section={activeTab === 'classes' ? 'timetable' : (academicSub as Exclude<ViewState['academic'], 'hub'>)}
            hidden={activeTab === 'academics' && academicHidden}
            onReveal={() => setAcademicRevealed(true)}
          />
          </Suspense>
        )}

        {/* 채플 좌석은 시간표 아래 (docs/ia-redesign.md 3.4) */}
        {activeTab === 'classes' && classesSub === 'timetable' && state.academicData?.chapel?.enrolled && (
          <ChapelCard chapel={state.academicData.chapel} />
        )}
        </div>
      </div>

      {/* 하위 화면 (설정 · 홈 편집 · 앱 정보) */}
      {topSubpage && (
        <SubpageLayout title={SUBPAGE_TITLES[topSubpage]} onBack={closeTopSubpage}>
          <Suspense fallback={null}>
          {topSubpage === 'settings' && (
            <SettingsView
              config={config}
              onUpdate={updateConfig}
              onChangeAccount={changeAccount}
              onOpenHomeEdit={() => openSubpage('homeEdit')}
              profile={profile}
              onOpenAppInfo={() => openSubpage('appInfo')}
              onLogout={() => {
                setSubpages([]);
                handleLogout();
              }}
            />
          )}
          {topSubpage === 'homeEdit' && (
            <HomeEditView cards={homeCards} onChange={cards => updateConfig({ homeCards: cards })} />
          )}
          {topSubpage === 'appInfo' && <AppInfoView onOpenLicenses={() => openSubpage('licenses')} />}
          {topSubpage === 'licenses' && <LicensesView />}
          </Suspense>
        </SubpageLayout>
      )}

      {/* 상세 바텀시트 */}
      <DetailBottomSheet assignment={selectedAssignment} notice={selectedNotice} onClose={closeSheet} />
      <SearchOverlay
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        state={state}
        schedule={scheduleItems}
        onOpenAssignment={a => {
          setSearchOpen(false);
          openAssignment(a);
        }}
        onOpenLecture={l => {
          setSearchOpen(false);
          // 강의 상세 화면은 아직 없어 온라인 강의 목록으로: 과목 거르기를 풀고, 끝난 강의면 '모두'로 보여 줌
          setTodoStatusOnce(isActiveLecture(l, Date.now()) ? undefined : 'all');
          setListResetKey(k => k + 1);
          goTo({ tab: 'todo', todoSub: 'lectures' });
        }}
        onOpenNotice={n => {
          setSearchOpen(false);
          openNotice(n);
        }}
        onOpenSchoolNotice={n => openExternal(n.url)}
        onOpenSchedule={i => {
          setSearchOpen(false);
          setSelectedSchedule(i);
        }}
      />

      <ScheduleSheet item={selectedSchedule} onClose={() => setSelectedSchedule(null)}>
        {selectedSchedule && selectedSchedule.deadlineMs > nowMs && (
          <div className="flex items-center gap-3 p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/60">
            <div className="flex-1 min-w-0">
              <div className="text-xs font-bold text-zinc-800 dark:text-zinc-100">이 일정 알림</div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
                {selectedSchedule.source === 'hsctis' ? '열릴 때(학사 새로고침 때 확인)와 ' : ''}마감 전날·당일.{' '}
                {SCHEDULE_CATEGORIES.find(c => c.id === categorizeSchedule(selectedSchedule.title))?.label} 카테고리
              </div>
            </div>
            <Toggle
              label="이 일정 알림"
              checked={isScheduleAlertOn(selectedSchedule, config, scheduleCandidates.has(selectedSchedule.id))}
              disabled={config.pushNotificationsEnabled === false}
              onChange={v => updateConfig({ scheduleAlertOverrides: { ...(config.scheduleAlertOverrides || {}), [selectedSchedule.id]: v } })}
            />
          </div>
        )}
      </ScheduleSheet>

      {/* 하단 탭 */}
      <div className="absolute bottom-0 inset-x-0 h-16 bg-white/95 dark:bg-zinc-900/95 backdrop-blur border-t border-zinc-200/80 dark:border-zinc-800 flex items-center justify-around px-2 z-20">
        {tabs.map(t => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => pressTab(t.id)}
              className={`relative flex flex-col items-center gap-1 flex-1 py-1 transition-colors ${
                active ? 'text-hs-700 dark:text-hs-300' : 'text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200'
              }`}
            >
              {active && <span className="absolute -top-2 h-0.5 w-8 rounded-full bg-hs-700 dark:bg-hs-400" />}
              <span className="relative">
                <t.icon className="w-5 h-5" />
                {!!t.badge && (
                  <span className="absolute -top-1.5 left-3 min-w-[16px] px-1 rounded-full bg-red-500 text-white text-[9px] font-black leading-[15px] text-center">
                    {t.badge > 99 ? '99+' : t.badge}
                  </span>
                )}
              </span>
              <span className={`text-[11px] ${active ? 'font-bold' : 'font-semibold'}`}>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* 홈에서 첫 번째 뒤로가기 → "한 번 더 누르면 종료" (하단 탭 바로 위) */}
      <ExitHint />
    </div>
  );
};
