import React, { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense } from 'react';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { RotateCw } from 'lucide-react';
import type { AcademicData, TermRef } from './types';
import { UserConfig, AppStateData, AssignmentItem, LectureItem, NoticeItem, HomepageNotice, StudentProfile, ApplicationPeriod } from './types';
import { findNewlyOpenedPeriods } from './utils/applicationPeriods';
import { displayEnd, findNewPrograms, schedulePrograms } from './utils/nonsubject';
import { todayIso, buildScheduleAlertReminders, categorizeSchedule, holidaysOf, isScheduleAlertOn, nearestScheduleHint, periodItemId, scheduleAlertCandidateIds, SCHEDULE_CATEGORIES } from './utils/schedule';
import { isOpenAlertName, matchingHomepageEvent } from './utils/applicationPeriods';
import { loadConfig, saveConfig, clearSecureStorage, removeLegacyAppState } from './services/storage';
import { loadAppStateFromDb, mergeHomepage, migrateLegacyStateIfNeeded } from './services/appStateDb';
import { LmsScraperService } from './services/lmsScraper';
import { LmsAuthService, isCredentialsError } from './services/lmsAuth';
import { NotificationService, onNotificationOpen } from './services/notifications';
import { useLmsSync, refreshDeadlineReminders, type SyncOptions } from './hooks/useLmsSync';
import { isSameNoticeTitle } from './utils/noticeMatch';
import { dropUnfollowed, syncHomepage } from './services/homepageScraper';
import { backgroundCheckSources, deptSourcesToEnable, followedSources } from './data/schoolSources';
import { confirmedMultiMajorDepts, isTransferStudent } from './utils/studentRecord';
import { publicScheduleAlertOverrides, stripPrivateConfig, stripPrivateSchool } from './utils/privateConfig';

/** 기록에서 고른 출처 id만 */
const pickIds = <V,>(r: Record<string, V> | undefined, ids: Set<string>): Record<string, V> =>
  Object.fromEntries(Object.entries(r || {}).filter(([k]) => ids.has(k)));
import {
  configureBackgroundSync,
  restoreLmsSession,
  saveLmsSession,
  clearLmsSession,
  setActiveAccount,
  syncNotificationPrefs,
  syncSchoolAlerts,
} from './services/backgroundSync';
import { consumeOpenTarget, getSystemStatus, openExternal, openNotificationSettings, OpenTarget, setWidgetColors, setWidgetTimetable, setWindowTheme, wasAppUpdated } from './services/appShell';
import { setRootBack, useBackHandler } from './services/backNav';
import { buildWidgetDays } from './utils/widgetTimetable';
import { markSeen, seenVersion, unseenNotes } from './utils/whatsNew';
import type { ReleaseNote } from './data/whatsNew';
import { WhatsNewSheet } from './components/WhatsNewSheet';
import { checkForUpdate, CURRENT_VERSION, dismissUpdate, isUpdateDismissed, UpdateInfo } from './services/updateCheck';
import { isUpdateWaiting, resetUpdate, resumeUpdate } from './services/appUpdate';
import { usePullToRefresh, PULL_TRIGGER_PX } from './hooks/usePullToRefresh';
import { useSwipeTabs } from './hooks/useSwipeTabs';
import { useNow } from './hooks/useNow';
import { initDebugLog, debugLog, clearDebugLogs, setReportLogEnabled } from './services/debugLog';
import { applyReleasePolicy, isReleaseBuild } from './services/buildPolicy';
import { clearLaunchLogs } from './utils/campusLauncher';
import { canRelogin, isSyncPaused, onSyncPausedChange, resumeSync } from './services/sessionGuard';
import { needsConfirm, noticeReason } from './utils/noticeReason';
import { dueParts, homepageEvents, mergeAcademic, mergeAttendance, seasonalGradesTerm, seasonalQueryTerm, termKey, termStatus, timetableQueryTerm, type AutoSyncPart } from './utils/academicTerm';
import type { AcademicPart } from './services/hsctisScraper';
import { phonebookFetchedAt, refreshPhonebook } from './services/phonebookStore';
import { initialSchoolReadFrom, isSchoolRead, pruneSchoolReads, schoolKey } from './utils/schoolRead';
import { subjectColors } from './utils/subjectTheme';
import { matchCourse } from './utils/courseMatch';
import {
  MainTab,
  nextNavHistory,
  parentView,
  restoreView,
  sameView,
  upNavHistory,
  ViewState,
} from './utils/navHistory';
import { isActiveAssignment, isActiveLecture } from './utils/lmsItems';
import { formatSyncTime } from './utils/date';
import { parseLectureDeadline } from './services/lmsScraper';
import { shadowDeleteAccountOnLogout, shadowWriteNoticeDetails } from './sync/lmsShadow';
import { shadowUpdateEventAlerts, shadowWriteEvents } from './sync/eventShadow';
import { shadowWriteAcademic, shadowWriteSchoolNotices } from './sync/schoolShadow';
import { getLiveStore, useLive } from './db/useLive';
import {
  AGENDA_EVENTS_SQL,
  AGENDA_TABLES,
  alertOnScheduleIds,
  SCHEDULE_EVENTS_SQL,
  SCHEDULE_EVENTS_TABLES,
  scheduleItemsFromEventRows,
  todaySchoolLists,
  type AgendaDbRow,
  type ScheduleEventDbRow,
} from './db/repos/events';
import {
  diffReadState,
  loadCourseLinks,
  loadItemFlags,
  loadUserState,
  persistCourseLink,
  persistItemFlag,
  persistPublicUserState,
  persistReadChanges,
  persistScheduleAlertOverride,
  removeCourseLink,
  sameBoolMap,
  userStateScopeFor,
  type LoadUserStateOptions,
  type UserStateTarget,
} from './services/userStateStore';
import { claimNewItems, loadSeen, prepareLedger, recordSeen } from './services/ledgerStore';
import { SEEN_KINDS, type SeenKind } from './db/repos/ledger';
import { ITEM_FLAG_KINDS, type UserStateSnapshot } from './db/repos/userState';
import { accountScopeFor, GUEST_SCOPE, normalizeUserId, type AccountScope } from './db/types';

import { DetailBottomSheet } from './components/DetailBottomSheet';
import { TodayView, HomeHeader } from './components/TodayView';
import { buildNewsRows } from './components/NewsInbox';
import { SetupState, setupSteps, SetupView } from './components/SetupView';
import { BottomNav, HeaderIconButton, PageHeader, ThemeFlipButton, type PageHeaderProps } from './components/v2/Shell';
import { SwitchToggle } from './components/v2/Primitives';
import { OperationalBanners } from './components/v2/OperationalBanners';
import type { MeDetailScreen } from './components/v2/MeView';
import { resolveV2OpenTarget, type CampusSeg, type ClassSeg, type LearnSeg, type V2Tab } from './utils/v2Nav';
import { SchoolNoticeSheet, ScheduleSheet, ScheduleItem, buildScheduleItems } from './components/NewsViews';
import { SubpageLayout } from './components/SubpageLayout';
import { ExitHint } from './components/ExitHint';

// 초기 번들 경량화(<500 kB): 첫 화면(오늘) 외 탭·하위 화면·검색·게스트·로그인은 지연 로드
const LearnView = lazy(() => import('./components/v2/LearnView').then(m => ({ default: m.LearnView })));
const ClassView = lazy(() => import('./components/v2/ClassView').then(m => ({ default: m.ClassView })));
const CampusView = lazy(() => import('./components/v2/CampusView').then(m => ({ default: m.CampusView })));
const MeView = lazy(() => import('./components/v2/MeView').then(m => ({ default: m.MeView })));
const CourseLinkSubScreen = lazy(() => import('./components/v2/MeView').then(m => ({ default: m.CourseLinkSubScreen })));
const GuestView = lazy(() => import('./components/GuestView').then(m => ({ default: m.GuestView })));
const CourseScreen = lazy(() => import('./components/v2/CourseScreen').then(m => ({ default: m.CourseScreen })));
const AlertsScreen = lazy(() => import('./components/v2/AlertsScreen').then(m => ({ default: m.AlertsScreen })));
const SyncSheet = lazy(() => import('./components/v2/SyncSheet').then(m => ({ default: m.SyncSheet })));
const SearchOverlay = lazy(() => import('./components/SearchOverlay').then(m => ({ default: m.SearchOverlay })));
const RulesScreen = lazy(() => import('./components/AcademicScreens').then(m => ({ default: m.RulesScreen })));
const WidgetView = lazy(() => import('./components/WidgetView').then(m => ({ default: m.WidgetView })));
const NotificationSettingsView = lazy(() =>
  import('./components/NotificationSettingsView').then(m => ({ default: m.NotificationSettingsView }))
);
const SettingsView = lazy(() => import('./components/SettingsView').then(m => ({ default: m.SettingsView })));
const AppInfoView = lazy(() => import('./components/AppInfoView').then(m => ({ default: m.AppInfoView })));
const LicensesView = lazy(() => import('./components/LicensesView').then(m => ({ default: m.LicensesView })));
const OnboardingView = lazy(() => import('./components/OnboardingView').then(m => ({ default: m.OnboardingView })));
const loadHsctis = () =>
  Promise.all([import('./services/hsctisAuth'), import('./services/hsctisScraper')]).then(([auth, scraper]) => ({
    HsctisAuthService: auth.HsctisAuthService,
    HsctisScraperService: scraper.HsctisScraperService,
  }));

const loadUcheck = () => import('./services/ucheckScraper');
const loadEroom = () => import('./services/eroomScraper');
const loadLibrary = () => import('./services/libraryScraper');

const CREDENTIALS_REJECTED_NOTICE =
  '저장된 비밀번호가 맞지 않아 로그아웃했어요. 포털 비밀번호를 바꿨다면 새 비밀번호로 로그인해 주세요. (여러 번 틀리면 포털 계정이 잠길 수 있어요)';

export type { MainTab } from './utils/navHistory';

/** 화면 위에 쌓이는 하위 화면 */
type Subpage = 'settings' | 'notifications' | 'widget' | 'rules' | 'appInfo' | 'licenses';

const SUBPAGE_TITLES: Record<Subpage, string> = {
  settings: '설정',
  notifications: '알림',
  widget: '홈 화면 위젯',
  rules: '학사 규정',
  appInfo: '앱 정보',
  licenses: '오픈소스 라이선스',
};

const EMPTY_STATE: AppStateData = {
  lastSyncTime: null,
  courses: [],
  assignments: [],
  lectures: [],
  notices: [],
  readNoticeIds: [],
  seenItemKeys: [],
  sentReminders: {},
};

/** v1 내부 MainTab ↔ v2 5탭 ID 매핑 */
const MAIN_TO_V2_TAB: Record<MainTab, V2Tab> = {
  home: 'today',
  todo: 'learn',
  classes: 'class',
  news: 'campus',
  academics: 'me',
};
const V2_TO_MAIN_TAB: Record<V2Tab, MainTab> = {
  today: 'home',
  learn: 'todo',
  class: 'classes',
  campus: 'news',
  me: 'academics',
};

/** 할 일 탭 배지에 셀 마감 범위 */
const DUE_SOON_MS = 24 * 60 * 60 * 1000;

/** 앱으로 돌아왔을 때 마지막 동기화가 이보다 오래됐으면 세션이 살아 있어도 다시 동기화 */
const RESUME_SYNC_AFTER_MS = 10 * 60 * 1000;
/** '지금 동기화'에서 전화번호부는 받은 지 하루가 지났을 때만 (거의 바뀌지 않는데 가장 큼) */
const FULL_SYNC_PHONEBOOK_AGE_MS = 24 * 60 * 60 * 1000;

/** 백그라운드 동기화는 알림 전용이므로 푸시 알림이 꺼져 있으면 함께 끈다 */
/** 시험판(scripts/build-trial.sh)은 원래 앱과 같이 깔아 쓰므로 뒤에서 로그인하지 않게 꺼 둠 */
const isTrialBuild = (import.meta as any).env?.VITE_TRIAL === '1';
const isBackgroundSyncOn = (cfg: UserConfig) =>
  !isTrialBuild &&
  cfg.backgroundSyncEnabled !== false && cfg.pushNotificationsEnabled !== false;

/** 두 YYYYMMDD 기준일 중 더 이른 날짜 (게스트 기본값인 '오늘'이 계정의 과거 읽음 기준일을 덮어쓰지 않게) */
const earlierDay = (a?: string, b?: string): string | undefined => (!a ? b : !b ? a : a < b ? a : b);

/**
 * 새 계정의 화면 상태에 지금 화면의 공개 값(학교 소식·학교 공지 읽음)을 얹음 (로그인·계정 전환).
 * 읽음은 지금 화면에서 바꾼 값이 우선. 기준일은 더 이른 날짜를 유지한다. DB에는 hydrateUserState의 carry가 같은 규칙으로 씀
 */
const withPublicState = (account: AppStateData, screen: AppStateData): AppStateData => ({
  ...account,
  homepage: mergeHomepage(account.homepage, screen.homepage),
  schoolReads: { ...(account.schoolReads || {}), ...(screen.schoolReads || {}) },
  schoolReadFrom: earlierDay(account.schoolReadFrom, screen.schoolReadFrom),
});

/** 이 설정의 대상 DB를 가리키는 키: 로그인 상태면 `u:<정규화 아이디>`, 아니면 게스트 */
const scopeKeyOf = (cfg: UserConfig | null) => (!cfg ? '' : cfg.userId && cfg.userPw ? `u:${normalizeUserId(cfg.userId)}` : GUEST_SCOPE);

export const App: React.FC = () => {
  const [config, setConfig] = useState<UserConfig | null>(null);
  const configRef = useRef(config);
  configRef.current = config;
  // 로그인·로그아웃·계정 전환마다 증가시켜 이전 세션의 늦은 그림자 쓰기(재렌더 전·같은 계정 재로그인 포함)를 차단
  const authEpochRef = useRef(0);
  // 로그인 직후 게스트 DB의 학교 공지 캐시·기준 번호를 옮겨 받을 대상 키 (`u:<정규화 아이디>`, 5단계). 한 번 쓰면 비움
  const guestImportKeyRef = useRef<string | null>(null);
  // 진행 중인 로그아웃 정리 작업: 직후 onLogin·loadGuestNews가 쿠키/DB 삭제와 겹치지 않게 기다린다
  const logoutPromiseRef = useRef<Promise<void> | null>(null);
  const applyConfig = useCallback((next: UserConfig | null, bumpAuthEpoch = false) => {
    if (bumpAuthEpoch) authEpochRef.current += 1;
    configRef.current = next;
    setConfig(next);
  }, []);
  /**
   * 지금 로그인 세대(아이디·비밀번호·authEpoch)를 잡아 두고, 그 뒤 로그아웃·계정 전환·비밀번호 거부가 없었는지 확인하는 함수.
   * 늦게 끝난 학사·전자출결·비교과 조회가 다른 계정(또는 로그아웃한 화면)의 상태·DB에 섞이지 않게 쓴다.
   * 아이디 저장으로 로그아웃 뒤에도 아이디가 남으므로 아이디만 비교하면 안 된다
   */
  const captureAuth = useCallback(() => {
    const cfg = configRef.current;
    const uid = cfg?.userId && cfg?.userPw ? cfg.userId : '';
    const epoch = authEpochRef.current;
    return () => !!uid && authEpochRef.current === epoch && configRef.current?.userId === uid && !!configRef.current?.userPw;
  }, []);
  const getAuthSnapshot = useCallback(
    () => ({
      userId: configRef.current?.userId || '',
      loggedIn: !!(configRef.current?.userId && configRef.current?.userPw),
      epoch: authEpochRef.current,
    }),
    []
  );
  const [state, setState] = useState<AppStateData>(EMPTY_STATE);
  /**
   * 상태의 최신 값. setState를 부를 때마다 바로 앞에서 함께 바꾼다 (그릴 때 state로 되돌리지 않음:
   * 여러 동기화가 동시에 끝나면 아직 그려지지 않은 앞의 결과가 사라짐). useLmsSync도 이 값을 함께 씀
   */
  const stateRef = useRef(state);

  // ---------- 사용자 상태 DB (us_*, 3단계) ----------
  // 읽음·일정 알림은 DB가 기준이다 (일정 알림은 UserConfig에도 함께 남김).
  // 대상 DB는 로그인 세대(authEpoch)마다 한 번 정한다: 로그인 상태면 계정 DB, 아니면 게스트 DB.
  // 세대가 바뀌면(로그아웃·계정 전환) 이전 대상으로 가는 읽기·쓰기는 isCurrent()에서 멈춘다.
  const userStateTargetRef = useRef<{ epoch: number; target: UserStateTarget } | null>(null);
  // 사용자가 읽음·알림을 바꿀 때마다 올림: DB에서 읽어 오는 사이 바뀌었으면 그 결과를 버리고 다시 읽음
  const userStateRevRef = useRef(0);
  const userStateTarget = useCallback((): UserStateTarget => {
    const epoch = authEpochRef.current;
    const cur = userStateTargetRef.current;
    if (cur && cur.epoch === epoch) return cur.target;
    const target: UserStateTarget = { scope: userStateScopeFor(configRef.current), isCurrent: () => authEpochRef.current === epoch };
    userStateTargetRef.current = { epoch, target };
    return target;
  }, []);
  /**
   * 워커·마감 알람·위젯이 볼 계정을 지금 로그인 상태에 맞춤 (로그인·앱 시작·계정 전환). 로그아웃은 handleLogout이 바로 해제한다.
   * 해시를 구하는 사이 로그아웃·전환이 있었으면 넘기지 않는다
   */
  const activateNativeAccount = useCallback(async () => {
    const t = userStateTarget();
    const scope = await t.scope;
    if (t.isCurrent()) await setActiveAccount(scope === GUEST_SCOPE ? null : scope);
  }, [userStateTarget]);
  /** 계정 DB(rc_event·us_alert_override 등)에 쓴 뒤 마감 알람·위젯을 다시 맞춤. 로그인 상태에서만 */
  const refreshRemindersFromDb = useCallback(() => {
    const cfg = configRef.current;
    if (!cfg?.userId || !cfg?.userPw) return;
    refreshDeadlineReminders(cfg).catch(e => console.warn('Reminder sync failed', e));
  }, []);
  /**
   * 알림 장부(lg_*)의 오래된 기록 정리 (로그인 상태, 기다리지 않음). 옛 기록(hs_lms_state)은 restoreStateFromDb가 이미 옮겼다.
   * 화면 목록을 '이미 본 것'으로 넘기지 않는다: 워커가 rc_todo에 넣고 아직 알리지 못한 새 항목의 알림이 사라지지 않게
   */
  const prepareAccountLedger = useCallback(
    () => prepareLedger(userStateTarget(), { allowSeed: isBackgroundSyncOn(configRef.current || undefined) }),
    [userStateTarget]
  );
  // 화면 상태를 DB에서 읽지 못한 대상 (eventsScopeKey와 같은 모양). 이때 화면이 비어 있다고 DB의 일정·공지·학사를 덮어쓰지 않게 한다
  const dbLoadFailedKeyRef = useRef<string | null>(null);
  // 로그인 전 부팅에서 v1.x 개인 데이터가 남아 있어 다음 로그인까지 보존한 상태 (부팅 시 네이티브 레거시 워커 기록을 지우지 않게)
  const keptLegacyPrivateRef = useRef(false);
  /**
   * 이 설정의 대상 DB(로그인: 계정, 아니면 게스트)에서 화면 상태를 되살린다 (앱 시작·로그인·계정 전환).
   * v1.x가 남긴 hs_lms_state가 있으면 먼저 DB로 옮긴다. privateOwner: 옛 상태의 개인 데이터가 이 계정 것이 확실한지.
   * applyConfig보다 먼저 부를 것: 화면이 비어 있는 채로 대상 DB가 바뀌면 효과가 DB의 일정·공지를 빈 값으로 덮는다.
   * DB를 쓸 수 없으면(배포 웹 등) 옛 상태나 null.
   */
  const restoreStateFromDb = useCallback(async (cfg: UserConfig, privateOwner: boolean, isCurrent: () => boolean): Promise<AppStateData | null> => {
    const loggedIn = !!(cfg.userId && cfg.userPw);
    const startedAt = Date.now();
    const mig = await migrateLegacyStateIfNeeded({
      userId: cfg.userId,
      loggedIn,
      config: cfg,
      privateOwner,
      allowSeed: isBackgroundSyncOn(cfg),
      isCurrent,
    });
    keptLegacyPrivateRef.current = !!mig.keptPrivate;
    if (mig.migrated || mig.removed || mig.error) {
      debugLog('db', '옛 화면 상태 옮기기', { migrated: mig.migrated, removed: mig.removed, keptPrivate: mig.keptPrivate, error: mig.error });
    }
    const old = mig.legacy;
    // 로그인 전이면 옛 상태의 개인 데이터는 화면에도 올리지 않음
    const legacy: AppStateData | null = !old
      ? null
      : loggedIn
        ? old
        : { ...EMPTY_STATE, homepage: old.homepage, schoolReads: old.schoolReads, schoolReadFrom: old.schoolReadFrom };
    try {
      const st = await loadAppStateFromDb(await userStateScopeFor(cfg), {
        isCurrent,
        followedIds: followedSources(cfg.schoolBoardAlerts, cfg.schoolBoardSubscribed).map(s => s.id),
      });
      dbLoadFailedKeyRef.current = null;
      debugLog('db', '화면 상태 읽기', { ms: Date.now() - startedAt, assignments: st.assignments.length, notices: st.notices.length });
      // 옮기기에 실패했으면 DB가 더 최신일 때만 DB 값 (옛 상태는 남아 있어 다음에 다시 옮김)
      return legacy && (st.lastSyncAt || 0) <= (legacy.lastSyncAt || 0) ? legacy : st;
    } catch (e: any) {
      dbLoadFailedKeyRef.current = scopeKeyOf(cfg);
      debugLog('db', '화면 상태 읽기 실패', { error: e?.name || 'error' });
      return legacy;
    }
  }, []);
  // 비밀번호 오류로 로그인 화면에 돌아왔을 때 보여 줄 안내
  const [loginNotice, setLoginNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<MainTab>('home');
  const [todoSub, setTodoSub] = useState<ViewState['todoSub']>('all');
  const [newsSub, setNewsSub] = useState<ViewState['newsSub']>('all');
  // 열어 둔 학교 공지·일정 상세
  const [selectedSchool, setSelectedSchool] = useState<HomepageNotice | null>(null);
  const [selectedSchedule, setSelectedSchedule] = useState<ScheduleItem | null>(null);
  // 로그인 전에는 공개 5탭(GuestView)이 기본이고, 로그인 화면은 그 위에 열린다 (뒤로가기로 닫음)
  const [loginOpen, setLoginOpen] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);
  const [academicSub, setAcademicSub] = useState<ViewState['academic']>('schedule');
  const [classesSub, setClassesSub] = useState<ViewState['classesSub']>('timetable');
  const [courseId, setCourseId] = useState<string | null>(null);
  const [subpages, setSubpages] = useState<Subpage[]>([]);
  const [isAcademicSyncing, setIsAcademicSyncing] = useState(false);
  // 진행 중인 학사 동기화 수: 계정 전환으로 버려진 이전 동기화가 늦게 끝나도 새 동기화의 진행 표시를 끄지 않게
  const academicSyncCountRef = useRef(0);

  const [selectedAssignment, setSelectedAssignment] = useState<AssignmentItem | null>(null);
  const [selectedLecture, setSelectedLecture] = useState<LectureItem | null>(null);
  const [selectedNotice, setSelectedNotice] = useState<NoticeItem | null>(null);
  const [learnSeg, setLearnSeg] = useState<LearnSeg>('todo');
  const [classSeg, setClassSeg] = useState<ClassSeg>('timetable');
  const [campusSeg, setCampusSeg] = useState<CampusSeg>('news');
  const [meScreen, setMeScreen] = useState<MeDetailScreen>(null);
  const [courseLinkOpen, setCourseLinkOpen] = useState(false);
  // 헤더: 알림함 서브화면 · 동기화 상태 시트 · 본문을 내렸을 때만 보이는 아래 선
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [courseLinks, setCourseLinks] = useState<Record<string, string>>({});
  const [todoDoneIds, setTodoDoneIds] = useState<Set<string>>(() => new Set());
  const [todoHiddenIds, setTodoHiddenIds] = useState<Set<string>>(() => new Set());
  /** 직접 중요 표시(true)·해제(false)한 LMS 공지 */
  const [noticeMarks, setNoticeMarks] = useState<ReadonlyMap<string, boolean>>(() => new Map());

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastUndo, setToastUndo] = useState<(() => void) | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout>>();

  const [systemDark, setSystemDark] = useState<boolean>(
    () => !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
  );

  const showToast = (msg: string, undo?: () => void) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    setToastUndo(() => undo || null);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), undo ? 5000 : 2500);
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

  /** 과목 상세 닫기 (상단 ‹ 와 안드로이드 뒤로가기 공용): 열기 전에 보던 화면으로, 기록이 없으면 시간표로 */
  const closeCourse = () => {
    const h = navHistoryRef.current;
    const prev = h[h.length - 1];
    if (!prev) {
      goUp();
      return;
    }
    const rest = h.slice(0, -1);
    navHistoryRef.current = rest;
    setNavHistory(rest);
    // 수업 탭에 과목 상세가 남아 나중에 다시 열리지 않게 과목은 비움
    const next: ViewState = { ...restoreView({ ...viewRef.current, classesSub: 'timetable', courseId: null }, prev) };
    viewRef.current = next;
    applyView(next);
  };

  // 하단 탭 누르기: 다른 탭이면 그 탭으로, 지금 탭이면 맨 위로 + 루트 화면으로 (과목 상세 → 과목 목록)
  const contentRef = useRef<HTMLDivElement>(null);
  const pressTab = (tab: MainTab) => {
    if (tab !== viewRef.current.tab) {
      if (tab !== 'academics') setMeScreen(null);
      return switchTab(tab);
    }
    if (tab === 'academics' && meScreen) setMeScreen(null);
    goUp();
    contentRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /** 로그아웃·계정 바뀜: 화면 상태와 이전 계정의 학사 동기화 실패 기록·열려던 알림 항목을 처음으로 */
  const resetView = useCallback(() => {
    const v: ViewState = { tab: 'home', todoSub: 'all', newsSub: 'all', academic: 'schedule', classesSub: 'timetable', courseId: null };
    setNavHistory([]);
    viewRef.current = v;
    applyView(v);
    academicSyncFailedRef.current = false;
    pendingOpenItemRef.current = null;
    setMeScreen(null);
    setCourseLinkOpen(false);
    setAlertsOpen(false);
    setSyncOpen(false);
    setSourcesOpen(false);
    setSelectedSchool(null);
    setSelectedSchedule(null);
    setSearchOpen(false);
  }, []);

  const openCourse = (id: string) => {
    setAlertsOpen(false);
    goTo({ tab: 'classes', classesSub: 'courses', courseId: id });
  };

  const goHome = useCallback(() => {
    setNavHistory([]);
    viewRef.current = { ...viewRef.current, tab: 'home' };
    setActiveTab('home');
  }, []);

  /** 모든 인증 싱글턴(LMS·종합정보·이룸·도서관·넥사크로 메뉴 캐시)과 세션 쿠키를 일괄 파기 (H-1) */
  const clearAllAuthSessions = useCallback(async () => {
    await LmsAuthService.logout().catch(() => undefined);
    await Promise.all([
      import('./services/eroomAuth').then(m => m.EroomAuthService.resetSession()).catch(() => undefined),
      import('./services/libraryAuth').then(m => m.LibraryAuthService.resetSession()).catch(() => undefined),
      loadHsctis().then(m => m.HsctisAuthService.logout()).catch(() => undefined),
      import('./services/nexacroClient').then(m => m.NexacroClient.clearMenuCache()).catch(() => undefined),
    ]);
  }, []);

  // 저장된 비밀번호가 틀림(포털 비밀번호 변경 등) → 더 시도하지 않고 로그인 화면으로.
  // 계정 SQLite DB는 디스크에 유지되므로 메모리 개인 상태·세션·표시 알림은 모두 비워 게스트 화면 노출을 막는다 (H-1 · M-3)
  const handleCredentialsRejected = useCallback(async (cfg?: UserConfig) => {
    const base = cfg || configRef.current;
    if (!base) return;
    debugLog('auth', '저장된 비밀번호 거부 → 로그인 화면으로');
    const cur = stateRef.current;
    const next: UserConfig = { ...base, userPw: '', rememberId: true };
    const cleared: AppStateData = {
      ...EMPTY_STATE,
      homepage: cur.homepage,
      schoolReads: cur.schoolReads,
      schoolReadFrom: cur.schoolReadFrom,
    };
    applyConfig(next, true);
    stateRef.current = cleared;
    setState(cleared);
    setActiveAccount(null); // 마감 알람·위젯 해제 (계정 DB 파일은 다시 로그인할 때 이어 씀)
    // 로그인 화면(게스트)에서 학교 소식을 볼 때 읽음·공개 학사일정 알림만 게스트 DB에 맞춰 둔다
    persistPublicUserState(userStateTarget(), {
      schoolReads: cleared.schoolReads,
      schoolReadFrom: cleared.schoolReadFrom,
      scheduleAlertOverrides: publicScheduleAlertOverrides(next.scheduleAlertOverrides),
    });
    setSubpages([]);
    setSelectedAssignment(null);
    setSelectedLecture(null);
    setSelectedNotice(null);
    setSelectedSchedule(null);
    setTodoDoneIds(new Set());
    setTodoHiddenIds(new Set());
    setNoticeMarks(new Map());
    setCourseLinks({});
    setSearchOpen(false);
    resetView();
    // 화면·세션을 비운 뒤라 바로 로그인 화면을 연다. 이 화면은 스스로 로그인하지 않으므로 틀린 비밀번호를 다시 보내지 않음
    setLoginNotice(CREDENTIALS_REJECTED_NOTICE);
    setLoginOpen(true);
    try {
      await saveConfig(next); // 비밀번호가 비면 보안 저장소의 비밀번호도 지움
      await configureBackgroundSync(false, base.syncIntervalMinutes ?? 30);
      await clearLmsSession();
      if (Capacitor.isNativePlatform()) {
        await LocalNotifications.removeAllDeliveredNotifications().catch(() => undefined);
      }
      await clearAllAuthSessions();
    } catch (e) {
      console.warn('Credentials-rejected cleanup failed', e);
    }
  }, [resetView, applyConfig, clearAllAuthSessions]);

  const { isSyncing, performSync } = useLmsSync(
    config,
    stateRef,
    setState,
    setConfig,
    switchTab,
    showToast,
    handleCredentialsRejected,
    getAuthSnapshot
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
    setWindowTheme(isDark);
  }, [isDark]);

  // ---------- 하위 화면 · 바텀시트 (DetailBottomSheet는 내부 BottomSheet가 자체 useBackHandler를 등록) ----------
  const closeSheet = () => {
    setSelectedAssignment(null);
    setSelectedLecture(null);
    setSelectedNotice(null);
    setSelectedSchool(null);
    setSelectedSchedule(null);
  };
  // 뒤로가기는 SubpageLayout(SubScreen)이 등록함
  const closeTopSubpage = () => setSubpages(prev => prev.slice(0, -1));

  // 할 일·소식 검색 (null = 닫힘). 뒤로가기로 닫고, 다른 탭으로 가면 닫음
  const isLmsTab = activeTab === 'todo' || activeTab === 'news';
  // 통합 검색 창 (모든 탭 상단 검색 아이콘, docs/archive/v2-ui/ia-redesign.md 3.7)
  const [searchOpen, setSearchOpen] = useState(false);
  // 올리면 할 일·소식 목록을 새로 그려 거르기를 처음으로 (알림으로 열 때)
  const [listResetKey, setListResetKey] = useState(0);
  const openJob = (_id: string, sub: ViewState['todoSub'] = 'all') => {
    setLearnSeg(sub === 'lectures' ? 'lectures' : 'todo');
    setListResetKey(k => k + 1); // 과목 거르기를 풀어 그 항목이 보이게
    goTo({ tab: 'todo', todoSub: sub });
  };
  useEffect(() => {
    setSearchOpen(false);
  }, [activeTab]);

  const openSubpage = (page: Subpage) => setSubpages(prev => [...prev, page]);
  const openSettings = () => openSubpage('settings');

  const openAssignment = (a: AssignmentItem) => {
    setSelectedLecture(null);
    setSelectedNotice(null);
    setSelectedAssignment(a);
  };
  const openLecture = (l: LectureItem) => {
    setSelectedAssignment(null);
    setSelectedNotice(null);
    setSelectedLecture(l);
  };
  const toggleTodoFlag = (itemId: string, flag: 'done' | 'hidden', next: boolean) => {
    const updater = flag === 'done' ? setTodoDoneIds : setTodoHiddenIds;
    userStateRevRef.current += 1;
    updater(prev => {
      const s = new Set(prev);
      if (next) s.add(itemId);
      else s.delete(itemId);
      return s;
    });
    const t = userStateTarget();
    persistItemFlag(t, ITEM_FLAG_KINDS.todo, itemId, flag, next).then(ok => {
      if (!t.isCurrent()) return;
      if (ok) {
        refreshRemindersFromDb();
        showToast(
          flag === 'done'
            ? next
              ? '직접 완료로 표시했어요'
              : '완료 표시를 해제했어요'
            : next
              ? '목록에서 숨겼어요'
              : '숨김을 해제했어요',
        );
      } else {
        // L2: DB 저장 실패 시 낙관적 상태 롤백 및 안내
        updater(prev => {
          const s = new Set(prev);
          if (next) s.delete(itemId);
          else s.add(itemId);
          return s;
        });
        showToast('변경 내용을 저장하지 못했어요. 다시 시도해 주세요.');
      }
    });
  };

  // ---------- 공지 읽음 ----------
  const readNoticeIdSet = useMemo(() => new Set(state.readNoticeIds || []), [state.readNoticeIds]);

  // 하단 탭 배지: 학습 = 24시간 내 마감 미완료/미숨김 과제·강의 (L1), 캠퍼스 = 안 읽은 학교 공지 (M6)
  const nowMs = useNow().getTime();
  const dueSoonCount =
    state.assignments.filter(
      a =>
        !todoDoneIds.has(a.id) &&
        !todoHiddenIds.has(a.id) &&
        isActiveAssignment(a, nowMs) &&
        !!a.deadlineDate &&
        new Date(a.deadlineDate).getTime() - nowMs <= DUE_SOON_MS
    ).length +
    state.lectures.filter(
      l =>
        !todoDoneIds.has(l.id) &&
        !todoHiddenIds.has(l.id) &&
        isActiveLecture(l, nowMs) &&
        parseLectureDeadline(l.periodStr) - nowMs <= DUE_SOON_MS
    ).length;
  const unreadCourseNoticeCount = useMemo(
    () => state.notices.filter(n => !readNoticeIdSet.has(n.id)).length,
    [state.notices, readNoticeIdSet]
  );
  const unreadSchoolCount = useMemo(
    () => buildNewsRows(state, readNoticeIdSet, 'school', nowMs).filter(r => !r.read).length,
    [state.homepage, state.schoolReads, state.schoolReadFrom, readNoticeIdSet, nowMs]
  );
  const unreadNoticeCount = unreadCourseNoticeCount + unreadSchoolCount;

  /** 과목 공지·학교 공지 읽음을 바꾸고, 되돌리기를 띄움. 화면 상태와 사용자 상태 DB(us_read)에 함께 기록 */
  const setRead = (rows: { notices: NoticeItem[]; school: HomepageNotice[] }, read: boolean, message?: string) => {
    const target = userStateTarget();
    const beforeNoticeSet = new Set(stateRef.current.readNoticeIds || []);
    const beforeSchool = { ...(stateRef.current.schoolReads || {}) };
    const touched = { notices: rows.notices.map(n => n.id), school: rows.school.map(schoolKey) };
    const commit = (patch: Pick<AppStateData, 'readNoticeIds' | 'schoolReads'>) => {
      if (!target.isCurrent()) return;
      const next = { ...stateRef.current, ...patch };
      stateRef.current = next;
      setState(next);
      userStateRevRef.current += 1;
      persistReadChanges(target, diffReadState(patch, touched));
    };
    const ids = new Set(beforeNoticeSet);
    for (const n of rows.notices) read ? ids.add(n.id) : ids.delete(n.id);
    const all = Object.values(stateRef.current.homepage?.notices || {}).flat();
    const schoolReads = { ...pruneSchoolReads(beforeSchool, all) };
    for (const n of rows.school) schoolReads[schoolKey(n)] = read;
    commit({ readNoticeIds: [...ids], schoolReads });
    if (message) {
      // 되돌리기는 실행 시점의 최신 상태에서 이번에 바꾼(touched) 항목만 원래 값으로 복원한다
      // (토스트 5초 사이 다른 공지를 열었어도 화면과 DB가 어긋나지 않게)
      showToast(message, () => {
        const curIds = new Set(stateRef.current.readNoticeIds || []);
        for (const id of touched.notices) {
          if (beforeNoticeSet.has(id)) curIds.add(id);
          else curIds.delete(id);
        }
        const curSchool = { ...(stateRef.current.schoolReads || {}) };
        for (const k of touched.school) {
          if (Object.prototype.hasOwnProperty.call(beforeSchool, k)) curSchool[k] = beforeSchool[k];
          else delete curSchool[k];
        }
        commit({ readNoticeIds: [...curIds], schoolReads: curSchool });
      });
    }
  };

  /** DB에서 읽은 사용자 상태를 화면 상태·설정에 반영 (다를 때만) */
  const applyUserStateSnapshot = (snap: UserStateSnapshot, isGuest: boolean) => {
    const cur = stateRef.current;
    const patch: Partial<AppStateData> = {};
    // 게스트 DB에는 LMS 공지 읽음이 없다: 비밀번호 거부로 로그인 화면에 온 경우 등 화면에 남은 계정 값을 지우지 않음
    if (!isGuest) {
      const have = new Set(cur.readNoticeIds || []);
      if (have.size !== snap.lmsReadIds.length || snap.lmsReadIds.some(id => !have.has(id))) patch.readNoticeIds = snap.lmsReadIds;
    }
    if (!sameBoolMap(cur.schoolReads, snap.schoolReads)) patch.schoolReads = snap.schoolReads;
    if (snap.schoolReadFrom && snap.schoolReadFrom !== cur.schoolReadFrom) patch.schoolReadFrom = snap.schoolReadFrom;
    if (Object.keys(patch).length) {
      const next = { ...cur, ...patch };
      stateRef.current = next;
      setState(next);
    }
    const cfg = configRef.current;
    if (cfg && !sameBoolMap(cfg.scheduleAlertOverrides, snap.scheduleAlertOverrides)) {
      const nextCfg: UserConfig = { ...cfg, scheduleAlertOverrides: snap.scheduleAlertOverrides };
      applyConfig(nextCfg);
      saveConfig(nextCfg).catch(e => console.warn('Config save failed', e));
      if (!isGuest) refreshRemindersFromDb(); // DB 값이 화면과 달랐음 → 알람도 DB대로
    }
  };

  /**
   * 지금 대상 DB(계정 또는 게스트)에 옛 상태 1회 import·공개 상태 넘겨받기를 한 뒤 읽어 화면에 반영.
   * DB를 못 쓰면(배포 웹 등) 아무것도 바꾸지 않아 기존 상태로 동작. 읽는 사이 사용자가 바꾸면 다시 읽는다.
   */
  const hydrateUserState = async (opts: LoadUserStateOptions): Promise<boolean> => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const t = userStateTarget();
      const rev = userStateRevRef.current;
      const [snap, scope, flags, noticeFlags, links] = await Promise.all([
        loadUserState(t, attempt === 0 ? opts : {}),
        t.scope,
        loadItemFlags(t, ITEM_FLAG_KINDS.todo),
        loadItemFlags(t, ITEM_FLAG_KINDS.notice),
        loadCourseLinks(t, 'hsctis'),
      ]);
      if (!snap || !t.isCurrent()) return false;
      if (rev !== userStateRevRef.current) continue;
      applyUserStateSnapshot(snap, scope === GUEST_SCOPE);
      if (scope !== GUEST_SCOPE) {
        if (flags) {
          setTodoDoneIds(new Set(flags.done));
          setTodoHiddenIds(new Set(flags.hidden));
        }
        if (noticeFlags) {
          setNoticeMarks(new Map([...(noticeFlags.important || []).map(id => [id, true] as const), ...(noticeFlags.normal || []).map(id => [id, false] as const)]));
        }
        if (links) setCourseLinks(Object.fromEntries(links.map(l => [l.externalId, l.courseId])));
      }
      return true;
    }
    return false;
  };

  const handleSetCourseLink = (subjectNm: string, targetCourseId: string | null) => {
    const prevValue = courseLinks[subjectNm];
    userStateRevRef.current += 1;
    setCourseLinks(prev => {
      const next = { ...prev };
      if (targetCourseId) next[subjectNm] = targetCourseId;
      else delete next[subjectNm];
      return next;
    });
    const t = userStateTarget();
    const op = targetCourseId
      ? persistCourseLink(t, 'hsctis', subjectNm, targetCourseId)
      : removeCourseLink(t, 'hsctis', subjectNm);
    op.then(ok => {
      if (!t.isCurrent()) return;
      if (ok) {
        showToast(targetCourseId ? '과목을 연결했어요' : '자동 매칭으로 되돌렸어요');
      } else {
        setCourseLinks(prev => {
          const rollback = { ...prev };
          if (prevValue) rollback[subjectNm] = prevValue;
          else delete rollback[subjectNm];
          return rollback;
        });
        showToast('과목 연결을 저장하지 못했어요. 다시 시도해 주세요.');
      }
    });
  };

  /** 화면에 넘기는 상태: 공지에 직접 표시한 값을 붙인 것 (저장하는 상태에는 섞지 않음) */
  const viewState = useMemo<AppStateData>(
    () => (noticeMarks.size ? { ...state, notices: state.notices.map(n => (noticeMarks.has(n.id) ? { ...n, mark: noticeMarks.get(n.id) } : n)) } : state),
    [state, noticeMarks]
  );
  const markedNotice = (n: NoticeItem): NoticeItem => ({ ...n, mark: noticeMarks.get(n.id) });

  /** 공지 중요 표시·해제. 제목으로 찾은 결과와 같아지면 저장한 표시를 지운다 */
  const setNoticeImportant = (notice: NoticeItem, important: boolean) => {
    const mark = important === !!noticeReason(notice) ? undefined : important;
    const before = noticeMarks;
    userStateRevRef.current += 1;
    setNoticeMarks(prev => {
      const next = new Map(prev);
      if (mark === undefined) next.delete(notice.id);
      else next.set(notice.id, mark);
      return next;
    });
    const t = userStateTarget();
    persistItemFlag(t, ITEM_FLAG_KINDS.notice, notice.id, 'important', mark === true)
      .then(ok => ok && persistItemFlag(t, ITEM_FLAG_KINDS.notice, notice.id, 'normal', mark === false))
      .then(ok => {
        if (!t.isCurrent()) return;
        if (!ok) setNoticeMarks(before);
        showToast(ok ? (important ? '중요 공지로 표시했어요' : '중요 표시를 해제했어요') : '저장하지 못했어요. 다시 시도해 주세요.');
      });
  };

  // 먼저 볼 것은 열어 본 것만으로 읽음이 되지 않음: 창의 '확인했어요'나 목록의 '확인'을 눌러야 함
  const openNotice = (notice: NoticeItem) => {
    setSelectedAssignment(null);
    setSelectedLecture(null);
    setSelectedNotice(notice);
    // 직접 중요 표시한 공지는 해제할 때까지 남으므로 열면 바로 읽음
    if (notice.mark || !needsConfirm(notice, readNoticeIdSet, Date.now())) setRead({ notices: [notice], school: [] }, true);
  };
  const confirmNotice = (notice: NoticeItem) => setRead({ notices: [notice], school: [] }, true, '확인했어요. 아래 목록에 있어요');
  const openSchoolNotice = (n: HomepageNotice) => {
    setRead({ notices: [], school: [n] }, true);
    setToastMessage(null); // 되돌리기 알림이 창 단추를 가리지 않게
    setSelectedSchool(n);
  };

  // 공지를 열었는데 본문을 아직 안 받았으면 그때 받음. 로그인이 살아 있을 때만 (다시 로그인하면 PC 세션이 끊김)
  const [bodyLoading, setBodyLoading] = useState(false);
  useEffect(() => {
    const n = selectedNotice;
    const hasBody = !!n?.fullBody && n.fullBody !== n.title;
    const missingLinks = !!n?.attachments?.length && !(n.attachmentLinks && n.attachmentLinks.length > 0);
    if (!n || (hasBody && !missingLinks) || !n.boardNo || !n.boardItemNo) return;
    let gone = false;
    const uidAtStart = configRef.current?.userId || '';
    const epochAtStart = authEpochRef.current;
    const isSameAuth = () =>
      !!uidAtStart &&
      authEpochRef.current === epochAtStart &&
      configRef.current?.userId === uidAtStart &&
      !!configRef.current?.userPw;
    setBodyLoading(true);
    (async () => {
      const course = stateRef.current.courses.find(c => c.course_id === n.courseId);
      const portal = n.courseId === 'PORTAL_LMS' || n.boardNo === '14' || n.boardNo === '140';
      if ((!course && !portal) || isSyncPaused() || (await LmsAuthService.checkSession()) !== 'valid') return;
      const d = await LmsScraperService.getBoardItemDetail(portal ? 'PORTAL_LMS' : n.courseId, course?.class_no || '', n.boardNo!, n.boardItemNo!);
      // 다른 글이나 오류 화면이 왔으면 쓰지 않음
      if (!d.body || !isSameNoticeTitle(d.title, n.title)) return;
      if (!isSameAuth()) return;
      const add = {
        fullBody: d.body,
        author: d.author || n.author,
        attachments: d.attachments.length ? d.attachments : n.attachments,
        ...(d.attachmentLinks.length ? { attachmentLinks: d.attachmentLinks } : {}),
      };
      const next = { ...stateRef.current, notices: stateRef.current.notices.map(x => (x.id === n.id ? { ...x, ...add } : x)) };
      stateRef.current = next;
      setState(next);
      // 계정 DB에도 본문·첨부 (기다리지 않음)
      const updatedNotice = next.notices.find(x => x.id === n.id);
      if (updatedNotice) {
        shadowWriteNoticeDetails(uidAtStart, [updatedNotice], { isCurrent: isSameAuth }).catch(e =>
          debugLog('db', '공지 본문 기록 실패', { error: e?.name || 'error' })
        );
      }
      if (!gone) setSelectedNotice(cur => (cur?.id === n.id ? { ...cur, ...add } : cur));
    })()
      .catch(e => console.warn('Notice body load failed', e))
      .finally(() => !gone && setBodyLoading(false));
    return () => {
      gone = true;
      setBodyLoading(false);
    };
  }, [selectedNotice?.id]);

  // ---------- 처음 설정 ----------
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [setupSync, setSetupSync] = useState<'run' | 'done' | 'fail'>('run');
  const nextSetup = () => {
    if (!setup) return;
    if (setup.at + 1 < setup.steps.length) return setSetup({ ...setup, at: setup.at + 1 });
    setSetup(null);
    updateConfig({ setupDone: true });
    getSystemStatus().then(s => setNotifyOff(s?.notificationsEnabled === false));
  };
  // 알림 권한이 꺼져 있으면 오늘 화면에 알려 줌 (설정에 다녀오면 다시 확인)
  const [notifyOff, setNotifyOff] = useState(false);
  useEffect(() => {
    const check = () => document.visibilityState === 'visible' && getSystemStatus().then(s => setNotifyOff(s?.notificationsEnabled === false));
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);

  // ---------- 초기화 ----------
  useEffect(() => {
    async function init() {
      await initDebugLog();
      const loadedCfg = await loadConfig();
      // 배포 앱에서 숨긴 기능(디스코드·PC 보호 스위치·계정 설정)의 값을 고정 (initDebugLog 이후여야 빌드 종류를 앎)
      const cfg = applyReleasePolicy(loadedCfg);
      // 화면 상태는 대상 DB에서 (업데이트 직후 한 번은 옛 저장 상태를 옮긴 뒤)
      const bootEpoch = authEpochRef.current;
      const st: AppStateData = (await restoreStateFromDb(cfg, true, () => authEpochRef.current === bootEpoch)) ?? { ...EMPTY_STATE };
      // 학교 공지 읽음을 세기 시작하는 날 (그 전 글은 읽은 것으로 봄)
      if (!st.schoolReadFrom) st.schoolReadFrom = initialSchoolReadFrom(Date.now());
      // 설정과 상태를 같은 틱에 바꿈: 효과가 빈 상태를 새 대상 DB에 쓰지 않게
      applyConfig(cfg, true);
      stateRef.current = st;
      setState(st);
      debugLog('app', '앱 시작', {
        hasAccount: !!(cfg.userId && cfg.userPw),
        backgroundSync: isBackgroundSyncOn(cfg),
        interval: cfg.syncIntervalMinutes,
        cachedAssignments: st.assignments?.length ?? 0,
      });
      // 사용자 상태 DB: 설정에 남은 일정 알림을 1회 import하고 읽음 기준일을 정한 뒤 DB 값으로 맞춤 (기다리지 않음)
      hydrateUserState({
        legacy: { readNoticeIds: st.readNoticeIds, schoolReads: st.schoolReads, schoolReadFrom: st.schoolReadFrom, scheduleAlertOverrides: cfg.scheduleAlertOverrides },
        initialSchoolReadFrom: st.schoolReadFrom,
      });

      const hasAccount = !!(cfg.userId && cfg.userPw);
      // 계정 DB대로 마감 알림을 다시 예약 (강제 종료·정확한 알람 권한 해제 때 시스템이 알람을 지우므로).
      // 활성 계정 설정은 기다린다: v1.x 워커의 알림 이력이 이때 장부로 옮겨지므로 첫 동기화·백그라운드 설정보다 먼저여야 함
      const isInitialAuth = captureAuth();
      // 비로그인 부팅인데 v1.x 개인 데이터가 다음 로그인까지 보존 중이면 네이티브 워커 이력(PREF_SEEN_ITEM_IDS 등)을 지금 지우지 않는다
      if (hasAccount || !keptLegacyPrivateRef.current) {
        await activateNativeAccount().catch(e => console.warn('Activate account failed', e));
      }
      if (hasAccount && isInitialAuth()) {
        prepareAccountLedger();
        refreshRemindersFromDb();
      }
      // 처음 설정을 안 마쳤으면(로그인 뒤 도중에 닫음, 이전 버전에서 업데이트) 빠진 권한만 한 번 안내
      if (hasAccount && !cfg.setupDone) {
        const steps = setupSteps(await getSystemStatus(), false, true);
        if (steps.length) setSetup({ steps, at: 0 });
      }
      // 백그라운드 동기화 예약, 세션 쿠키 복원은 서로 독립이라 함께 처리 (시작 대기 시간 단축)
      // Capacitor가 앱 시작 시 지운 LMS 세션 쿠키를 복원 → 세션이 살아 있으면 SSO 재로그인 생략(PC 세션 보호)
      const [, , restoreResult] = await Promise.all([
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
            performSync(cfg, st, { silent: true }).then(() => runDueSyncRef.current());
          } catch (reauthErr) {
            if (isCredentialsError(reauthErr)) handleCredentialsRejected(cfg);
            else console.warn('Foreground silent re-auth skipped or failed', reauthErr);
          }
        } else {
          performSync(cfg, st, { silent: true }).then(() => runDueSyncRef.current());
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
        if (session !== 'invalid') {
          if (session === 'valid') runDueSyncRef.current();
          return;
        }
      } else {
        debugLog('app', '포그라운드 복귀: 마지막 동기화가 오래됨 → 동기화', {
          minutesSinceSync: lastSyncAt ? Math.round((now - lastSyncAt) / 60000) : null,
        });
      }
      performSync(config, undefined, { silent: true }).then(() => runDueSyncRef.current());
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [config, performSync]);

  // ---------- 로그인 전 학교 소식 ----------
  // force: 새로고침 버튼은 기한과 관계없이 다시 받음. 처음 열 때는 기한이 지난 것만 (학사일정 일주일에 1번, 공지 2시간에 1번).
  // 새 글 기준만 잡고 알림은 보내지 않음
  const loadGuestNews = async (force = false) => {
    if (logoutPromiseRef.current) await logoutPromiseRef.current;
    const epoch = authEpochRef.current;
    setGuestLoading(true);
    try {
      const { data, changed } = await syncHomepage(stateRef.current.homepage, new Date(), force, followedSources(config?.schoolBoardAlerts, config?.schoolBoardSubscribed));
      if (changed) {
        // 받는 사이 로그인했으면 그 계정의 소식에 합침 (게스트 때 받은 것으로 덮지 않게)
        const homepage = authEpochRef.current === epoch ? data : mergeHomepage(stateRef.current.homepage, data);
        const next = { ...stateRef.current, homepage };
        stateRef.current = next;
        setState(next);
      }
      // syncHomepage는 오류를 삼키고, 요청이 하나라도 성공하면 changed=true.
      // 새로고침인데 changed=false면 모두 실패, 처음 열 때는 받은 것도 저장된 것도 없을 때 실패로 봄
      const has =
        Object.values(data.notices || {}).some(l => l.length > 0) || Object.values(data.schedules || {}).some(l => l.length > 0);
      if (!changed && (force || !has) && authEpochRef.current === epoch) showToast('학교 홈페이지에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
    } catch (e) {
      console.warn('Guest homepage sync failed', e);
    } finally {
      setGuestLoading(false);
    }
  };
  const hasAccount = !!(config?.userId && config?.userPw);
  const configReady = !!config;
  // 로그인하지 않은 채 열었거나 로그아웃하면 바로 공개 소식·학사일정을 채움 (받은 지 얼마 안 됐으면 요청하지 않음)
  useEffect(() => {
    if (configReady && !hasAccount) loadGuestNews();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configReady, hasAccount]);
  // 로그인 전에 바로가기·알림이 오면 로그인 화면으로 (target은 로그인 뒤 처리)
  useEffect(() => {
    if (hasAccount) return;
    const onEvent = () => {
      setSubpages([]);
      setSelectedSchedule(null);
      setSelectedSchool(null);
      setLoginOpen(true);
    };
    window.addEventListener('hsOpenTarget', onEvent);
    return () => window.removeEventListener('hsOpenTarget', onEvent);
  }, [hasAccount]);

  /**
   * 새 항목 알림을 공용 장부(lg_seen·lg_notification_log)를 거쳐 보냄: 이미 봤거나 알린 것은 빼고, 선점한 것만 send로.
   * 끝나면 seenIds를 본 것으로 기록. DB를 못 쓰면 items를 그대로 보냄
   */
  const notifyNewWithLedger = <T,>(kind: SeenKind, items: T[], keyOf: (item: T) => string, seenIds: string[], send: (items: T[]) => void) => {
    const t = userStateTarget();
    (async () => {
      if (items.length) {
        const seen = await loadSeen(t, [kind]);
        const mine = await claimNewItems(t, kind, items.filter(i => !seen.has(keyOf(i))), keyOf, 'app');
        if (mine.length && t.isCurrent()) send(mine);
      }
      await recordSeen(t, kind, seenIds, true); // 기준을 잡았다는 표시도 남김 (다시 켠 뒤 '처음'으로 보지 않게)
    })().catch(e => console.warn('New item notification failed', e));
  };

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
      const send = (list: ApplicationPeriod[]) => {
        if (list.length === 1) {
          const p = list[0];
          NotificationService.sendLocalNotification('🗓️ 신청 기간이 열렸어요', `${p.name} (${p.endDate.slice(5).replace('-', '.')}까지)`, `hs_period_open_${p.id}`, {
            open: 'news:schedule',
            itemId: periodItemId(p, events),
          });
        } else if (list.length > 1) {
          NotificationService.sendLocalNotification(
            `🗓️ 신청 기간 ${list.length}개가 열렸어요`,
            `${list[0].name} 외 ${list.length - 1}개`,
            `hs_period_open_${list.map(p => p.id).join('_')}`,
            { open: 'news:schedule' }
          );
        }
      };
      notifyNewWithLedger(SEEN_KINDS.period, toAlert, p => p.id, opened.map(p => p.id), send);
    } else {
      recordSeen(userStateTarget(), SEEN_KINDS.period, opened.map(p => p.id), true);
    }
    // 오래된 기록은 뒤에서부터 300개만 (지난 학기 일정은 다시 열리지 않음)
    return [...(notified || []), ...opened.map(p => p.id)].slice(-300);
  };

  // ---------- 학사 동기화 ----------
  const academicSyncFailedRef = useRef(false);

  /** 전자출결 과목별·주차별 출석 (9b-2). 이 계정 상태에 붙이므로 받는 사이 로그아웃·계정 전환이면 버림 */
  const classAttendanceBusyRef = useRef(false);
  const refreshClassAttendance = (): Promise<boolean> => {
    const isSameAuth = captureAuth();
    if (!isSameAuth() || classAttendanceBusyRef.current) return Promise.resolve(true);
    classAttendanceBusyRef.current = true;
    return Promise.all([loadUcheck(), loadHsctis()])
      .then(([m, h]) => (isSameAuth() ? m.fetchClassAttendance(h.HsctisAuthService.getStudentNo(), todayIso(Date.now())) : null))
      .then(got => {
        const cur = stateRef.current;
        if (!got || !cur.academicData || !isSameAuth()) return true;
        const nextState: AppStateData = { ...cur, academicData: mergeAttendance(cur.academicData, got.courses, got.terms, Date.now()) };
        stateRef.current = nextState;
        setState(nextState);
        return true;
      })
      .catch(e => {
        debugLog('ucheck', '전자출결 조회 실패 → 이전 값 유지', { error: String(e?.message || e) });
        return false;
      })
      .finally(() => {
        classAttendanceBusyRef.current = false;
      });
  };

  /**
   * 이룸 교내비교과 신청 기간 (9c) + 누적 비교과 마일리지. 받는 사이 로그아웃·계정 전환이면 버림.
   * - 비교과 목록을 먼저 저장한 뒤 마일리지를 이어서 조회(한쪽 실패가 다른 쪽을 막지 않음).
   * - expectedOwner로 현재 계정 식별자를 넘겨 계정 전환 시 이전 계정 쿠키 혼입을 차단(H1).
   */
  const nonsubjectBusyRef = useRef(false);
  const refreshNonsubject = (): Promise<boolean> => {
    const isSameAuth = captureAuth();
    const owner = normalizeUserId(configRef.current?.userId || '');
    if (!isSameAuth() || !owner || nonsubjectBusyRef.current) return Promise.resolve(true);
    let ok = true;
    nonsubjectBusyRef.current = true;
    return loadEroom()
      .then(async m => {
        if (!isSameAuth()) return ok;
        try {
          const programs = await m.fetchOpenPrograms(Date.now(), owner);
          const cur = stateRef.current;
          if (programs && cur.academicData && isSameAuth()) {
            const withPrograms: AppStateData = {
              ...cur,
              academicData: { ...cur.academicData, nonsubject: { fetchedAt: Date.now(), programs } },
            };
            const mine = schedulePrograms(withPrograms);
            const { fresh, seen } = findNewPrograms(mine, cur.seenProgramIds);
            const cfg = configRef.current;
            const alertOn = !!cfg?.nonsubjectNewAlert && cfg.pushNotificationsEnabled !== false;
            notifyNewWithLedger(SEEN_KINDS.program, alertOn ? fresh : [], p => p.id, mine.map(p => p.id), list => {
              const p = list[0];
              const end = displayEnd(p.applyEnd);
              const until = `${end.slice(5, 7)}.${end.slice(8, 10)} ${end.slice(11)}`;
              if (list.length === 1) {
                NotificationService.sendLocalNotification('🎓 새 비교과 프로그램', `${p.title} (${until} 신청 마감)`, `er_new_${p.id}`, {
                  open: 'news:schedule',
                  itemId: `er_${p.id}`,
                });
              } else {
                NotificationService.sendLocalNotification(`🎓 새 비교과 프로그램 ${list.length}개`, `${p.title} 외 ${list.length - 1}개`, `er_new_${list.length}_${p.id}`, {
                  open: 'news:schedule',
                });
              }
            });
            const nextState: AppStateData = { ...withPrograms, seenProgramIds: seen };
            stateRef.current = nextState;
            setState(nextState);
          }
        } catch (e: any) {
          ok = false;
          debugLog('eroom', '이룸 비교과 조회 실패 → 이전 값 유지', { error: String(e?.message || e) });
        }

        if (!isSameAuth()) return ok;
        try {
          const mileage = await m.fetchMileage(Date.now(), owner);
          const cur = stateRef.current;
          if (mileage && cur.academicData && isSameAuth()) {
            const nextState: AppStateData = { ...cur, academicData: { ...cur.academicData, nonsubjectMileage: mileage } };
            stateRef.current = nextState;
            setState(nextState);
          }
        } catch (e: any) {
          ok = false;
          debugLog('eroom', '이룸 마일리지 조회 실패 → 이전 값 유지', { error: String(e?.message || e) });
        }
        return ok;
      })
      .catch(() => false)
      .finally(() => {
        nonsubjectBusyRef.current = false;
      });
  };

  /** 도서관 대출/반납 현황 (기존 SSO 쿠키 재사용, 비밀번호 재로그인 없음). 계정 소유자 일치 확인 후 조회 */
  const libraryLoansBusyRef = useRef(false);
  const refreshLibraryLoans = (): Promise<boolean> => {
    const isSameAuth = captureAuth();
    const owner = normalizeUserId(configRef.current?.userId || '');
    if (!isSameAuth() || !owner || libraryLoansBusyRef.current) return Promise.resolve(true);
    libraryLoansBusyRef.current = true;
    return loadLibrary()
      .then(m => (isSameAuth() ? m.fetchLibraryLoans(Date.now(), owner) : null))
      .then(libraryLoans => {
        const cur = stateRef.current;
        if (!libraryLoans || !cur.academicData || !isSameAuth()) return true;
        const nextState: AppStateData = { ...cur, academicData: { ...cur.academicData, libraryLoans } };
        stateRef.current = nextState;
        setState(nextState);
        return true;
      })
      .catch(e => {
        debugLog('library', '도서관 대출 조회 실패 → 이전 값 유지', { error: String(e?.message || e) });
        return false;
      })
      .finally(() => {
        libraryLoansBusyRef.current = false;
      });
  };

  type AcademicExtra = 'attendance' | 'nonsubject' | 'library';
  /**
   * 종합정보(+전자출결·이룸·도서관) 조회. 받지 못한 항목 이름을 돌려줌 (모두 받으면 빈 목록).
   * quiet: 문구를 띄우지 않음 (자동 조회, 전체 동기화). parts·extras: 받을 묶음 (없으면 모두)
   */
  const syncAcademicData = async ({
    quiet = false,
    parts,
    extras = ['attendance', 'nonsubject', 'library'],
  }: { quiet?: boolean; parts?: AcademicPart[]; extras?: AcademicExtra[] } = {}): Promise<string[]> => {
    const config = configRef.current;
    if (!config?.userId || !config?.userPw) {
      if (!quiet) showToast('로그인을 위해 아이디와 비밀번호를 먼저 입력해주세요.');
      return [];
    }
    // 받는 사이 로그아웃·계정 전환·비밀번호 거부가 있으면 결과를 버림 (다른 계정 상태·계정 DB에 섞이지 않게)
    const isSameAuth = captureAuth();
    academicSyncCountRef.current += 1;
    setIsAcademicSyncing(true);
    try {
      if (!quiet) showToast('종합정보시스템에서 시간표·성적을 불러오는 중...');
      // 학번은 종합정보 로그인(/cs/init/user)이 직접 주고, LMS 학번은 보조값일 뿐이므로
      // LMS SSO 로그인(PC 세션을 끊음)은 하지 않고 세션이 살아 있을 때만 세션 확인으로 채운다
      if (!LmsAuthService.getUserNo()) {
        await LmsAuthService.checkSession();
      }
      const { HsctisScraperService } = await loadHsctis();
      // 기다리는 사이 로그아웃·계정 전환이면 이전 계정 비밀번호로 SSO 로그인하지 않음 (새 계정 세션 쿠키·PC 세션 보호)
      if (!isSameAuth()) return [];
      const now = Date.now();
      const events = homepageEvents(stateRef.current.homepage);
      const term = timetableQueryTerm(events, stateRef.current.academicData?.classPeriods, now);
      // 앱이 켜져 있는 동안은 종합정보 세션을 재사용하고, 만료가 확인될 때만 SSO로 다시 로그인
      const fetched = await HsctisScraperService.syncAcademic(config.userId, config.userPw, {
        parts,
        term,
        seasonalTerm: seasonalQueryTerm(events, now),
        seasonalGradesTerm: seasonalGradesTerm(stateRef.current.academicData, events, now),
        nextTerm: termStatus(events, now).next,
        transfer: isTransferStudent(stateRef.current.academicData?.studentRecord) === true,
      });
      if (!isSameAuth()) {
        debugLog('academic', '학사 동기화 결과 버림 (로그아웃·계정 전환)');
        return [];
      }
      // 받지 못했거나 이번에 묻지 않은 항목은 이전 값을 유지
      const academicData = mergeAcademic(stateRef.current.academicData, fetched, term, now);
      const nextState: AppStateData = {
        ...stateRef.current,
        academicData,
        notifiedPeriodIds: notifyOpenedPeriods(fetched.applicationPeriods, stateRef.current.notifiedPeriodIds),
      };
      stateRef.current = nextState;
      setState(nextState);
      // 신청 기간이 바뀌었으면 아래 '학교 일정 DB' 효과가 rc_event에 쓴 뒤 마감 알림을 다시 예약함
      academicSyncFailedRef.current = false;
      debugLog('academic', '학사 동기화 완료', {
        semesters: academicData.gradeSummary?.semesters.length ?? 0,
        timetableSlots: academicData.timetable.length,
        graduation: academicData.graduation
          ? `${academicData.graduation.totalAcquiredCredits}/${academicData.graduation.totalRequiredCredits}`
          : null,
      });
      // 셋을 함께 받음. SSO로 세션을 여는 일만 한 번에 하나씩 (services/ssoQueue, 동시 checkSession 충돌 방지).
      // 먼저 부른 순서로 열리므로 여는 시간이 짧은 이룸, 그 뒤 받을 것이 많은 전자출결, 한 번만 묻는 도서관 순
      const failed = [...fetched.failedParts];
      const [nonsubjectOk, attendanceOk, libraryOk] = await Promise.all([
        !extras.includes('nonsubject') || refreshNonsubject(),
        !extras.includes('attendance') || refreshClassAttendance(),
        !extras.includes('library') || refreshLibraryLoans(),
      ]);
      if (!attendanceOk) failed.push('전자출결');
      if (!nonsubjectOk) failed.push('이룸');
      if (!libraryOk) failed.push('도서관');
      if (!isSameAuth()) return [];
      if (!quiet) showToast(failed.length ? `받지 못한 항목: ${failed.join(', ')}` : '학사 정보를 갱신했습니다.');
      return failed;
    } catch (e: any) {
      console.warn('Academic sync error', e);
      // 이전 계정의 늦은 실패가 지금 계정을 로그아웃시키거나(비밀번호 거부 처리) 실패 기록을 남기지 않게
      if (!isSameAuth()) return [];
      academicSyncFailedRef.current = true;
      if (isCredentialsError(e)) {
        handleCredentialsRejected();
        return [];
      }
      if (!quiet) showToast('종합정보 연결 실패: ' + (e.message || '인증 정보를 확인해주세요.'));
      return ['종합정보시스템', ...(extras.length ? ['전자출결·이룸·도서관'] : [])];
    } finally {
      academicSyncCountRef.current = Math.max(0, academicSyncCountRef.current - 1);
      if (academicSyncCountRef.current === 0) setIsAcademicSyncing(false);
    }
  };

  /** 지난 학기 시간표·전자출결 하나를 받아 저장 (수업 탭에서 학기를 눌렀을 때 한 번). 받았으면 true */
  const loadPastTerm = async (kind: 'timetable' | 'attendance', term: TermRef): Promise<boolean> => {
    const config = configRef.current;
    if (!config?.userId || !config?.userPw) return false;
    // 동기화와 SSO 세션을 함께 쓰므로 겹치지 않게 함
    if (fullSyncBusyRef.current || academicSyncCountRef.current > 0 || classAttendanceBusyRef.current) {
      showToast('동기화가 끝난 뒤 다시 눌러 주세요.');
      return false;
    }
    const isSameAuth = captureAuth();
    academicSyncCountRef.current += 1;
    setIsAcademicSyncing(true);
    try {
      const { HsctisScraperService, HsctisAuthService } = await loadHsctis();
      if (!isSameAuth()) return false;
      let patch: (a: AcademicData) => Partial<AcademicData>;
      if (kind === 'timetable') {
        const items = await HsctisScraperService.syncTermTimetable(config.userId, config.userPw, term);
        patch = a => ({ pastTimetables: { ...a.pastTimetables, [termKey(term)]: { fetchedAt: Date.now(), items } } });
      } else {
        await HsctisAuthService.login(config.userId, config.userPw);
        const { fetchClassAttendance } = await loadUcheck();
        if (!isSameAuth()) return false;
        const { courses, terms } = await fetchClassAttendance(HsctisAuthService.getStudentNo(), todayIso(Date.now()), term);
        patch = a => ({ attendanceTerms: terms || a.attendanceTerms, pastAttendance: { ...a.pastAttendance, [termKey(term)]: { fetchedAt: Date.now(), courses } } });
      }
      const cur = stateRef.current;
      if (!isSameAuth() || !cur.academicData) return false;
      const nextState: AppStateData = { ...cur, academicData: { ...cur.academicData, ...patch(cur.academicData) } };
      stateRef.current = nextState;
      setState(nextState);
      return true;
    } catch (e: any) {
      debugLog('academic', '지난 학기 조회 실패', { kind, error: String(e?.message || e) });
      if (isSameAuth() && isCredentialsError(e)) handleCredentialsRejected();
      return false;
    } finally {
      academicSyncCountRef.current = Math.max(0, academicSyncCountRef.current - 1);
      if (academicSyncCountRef.current === 0) setIsAcademicSyncing(false);
    }
  };

  const handleSyncAcademic = async () => {
    setSyncFailures(await syncAcademicData());
  };

  // ---------- 전체 동기화 (첫 로그인 · '지금 동기화') ----------
  const [syncFailures, setSyncFailures] = useState<string[]>([]);
  const [isFullSyncing, setIsFullSyncing] = useState(false);
  const fullSyncBusyRef = useRef(false);
  /**
   * LMS를 받은 뒤(세션 확인·PC 보호 판단) 학교 소식·종합정보·전화번호부를 함께 받고, 못 받은 항목을 모음.
   * startLms: 받은 설정을 그대로 넘겨 performSync를 부를 것
   */
  const syncEverything = async (startLms: (options: SyncOptions) => Promise<boolean>) => {
    let homepage: Promise<boolean> = Promise.resolve(true);
    const lms = startLms({ forceHomepage: true, quietDone: true, onHomepage: task => (homepage = task) });
    if (fullSyncBusyRef.current) return;
    fullSyncBusyRef.current = true;
    setIsFullSyncing(true);
    setSyncFailures([]);
    const isSameAuth = captureAuth();
    try {
      const failed: string[] = [];
      if (!(await lms)) failed.push('LMS');
      // LMS가 다시 로그인하지 않고 멈췄으면(PC 보호) 종합정보도 로그인하지 않음. 비밀번호 거부·로그아웃도 여기서 끝
      if (!isSameAuth()) return;
      const academic = async () => {
        if (isSyncPaused()) return ['종합정보시스템', '전자출결·이룸·도서관'];
        // 어느 학기를 물을지 학사일정으로 정하므로, 저장된 일정이 없으면(첫 로그인) 일정부터
        if (!homepageEvents(stateRef.current.homepage).length) await homepage;
        return syncAcademicData({ quiet: true });
      };
      const [homepageOk, academicFailed, phonebookOk] = await Promise.all([
        homepage,
        academic(),
        refreshPhonebook(FULL_SYNC_PHONEBOOK_AGE_MS).then(() => true, () => false),
      ]);
      if (!homepageOk) failed.push('학교 소식');
      failed.push(...academicFailed);
      if (!phonebookOk) failed.push('전화번호부');
      if (!isSameAuth()) return;
      setSyncFailures(failed);
      showToast(failed.length ? `받지 못한 항목: ${failed.join(', ')}` : '모두 동기화했어요');
    } finally {
      fullSyncBusyRef.current = false;
      setIsFullSyncing(false);
    }
  };

  // ---------- 일정에 맞춘 자동 조회 (앱을 열었을 때만, 백그라운드에서는 하지 않음) ----------
  const dueTriedRef = useRef(new Map<string, number>());
  const runDueSync = async () => {
    const isSameAuth = captureAuth();
    if (!isSameAuth() || isSyncPaused() || fullSyncBusyRef.current || academicSyncCountRef.current > 0) return;
    const now = Date.now();
    const uid = normalizeUserId(configRef.current?.userId || '');
    // 실패한 항목을 앱을 열 때마다 다시 묻지 않게 한 시간은 쉼
    const due = dueParts({
      events: homepageEvents(stateRef.current.homepage),
      academic: stateRef.current.academicData,
      phonebookAt: phonebookFetchedAt(),
      nowMs: now,
    }).filter(p => now - (dueTriedRef.current.get(`${uid}:${p}`) || 0) > 3_600_000);
    if (!due.length) return;
    due.forEach(p => dueTriedRef.current.set(`${uid}:${p}`, now));
    debugLog('academic', '일정에 맞춘 자동 조회', { due });
    if (due.includes('phonebook')) refreshPhonebook().catch(() => undefined);
    const has = (p: AutoSyncPart) => due.includes(p);
    const parts = (['timetable', 'seasonal', 'grades', 'tuition', 'periods'] as const).filter(has);
    const extras = (['attendance', 'nonsubject', 'library'] as const).filter(has);
    if (parts.length || extras.length) await syncAcademicData({ quiet: true, parts, extras });
  };
  const runDueSyncRef = useRef(runDueSync);
  runDueSyncRef.current = runDueSync;

  // 수업·나 탭 전환 시 학사 데이터가 없으면 자동 동기화 시도 (실패 후 무한 재시도 방지)
  useEffect(() => {
    if (
      (activeTab === 'academics' || (activeTab === 'classes' && !courseId)) &&
      config?.userId &&
      config?.userPw &&
      !state.academicData &&
      !isAcademicSyncing &&
      !isFullSyncing &&
      !academicSyncFailedRef.current
    ) {
      handleSyncAcademic();
    }
  }, [activeTab, courseId, config?.userId, config?.userPw, state.academicData, isAcademicSyncing]);

  // ---------- 설정 (즉시 적용) ----------
  const updateConfig = useCallback(
    async (patch: Partial<UserConfig>) => {
      if (!config) return;
      const next: UserConfig = { ...config, ...patch };
      applyConfig(next);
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
      // 카테고리·일정 하나의 알림은 DB에 쓴 뒤 다시 예약 (shadowUpdateEventAlerts 효과, 일정 상세 토글)
      if (changed('ddayReminderEnabled') || changed('threeHourReminderEnabled') || changed('pushNotificationsEnabled')) {
        refreshRemindersFromDb();
      }
      if (changed('pushNotificationsEnabled') || changed('newAssignmentAlert') || changed('newNoticeAlert')) {
        syncNotificationPrefs(next);
      }
    },
    [config, applyConfig, refreshRemindersFromDb]
  );

  // ---------- 학교 새 글 출처 ----------
  // 학적(종합정보)·LMS 학과 이름으로 내 학과 게시판을 찾아 켬 (자동 추적). 학생이 끈 게시판은 다시 켜지 않음
  const studentRecord = state.academicData?.studentRecord;
  // 확정된 복수·부전공 학과 포함. 배열은 렌더마다 새로 생기므로 문자열로 비교
  const multiMajorDepts = confirmedMultiMajorDepts(state.academicData?.majorRequests).join('|');
  useEffect(() => {
    if (!config) return;
    const r = deptSourcesToEnable(
      config.schoolDeptAuto, studentRecord?.dept, studentRecord?.major, state.profile?.dept, ...multiMajorDepts.split('|')
    );
    if (!r) return;
    const cur = config.schoolBoardAlerts || [];
    updateConfig({ schoolBoardAlerts: [...cur, ...r.add.filter(id => !cur.includes(id))], schoolDeptAuto: r.key });
  }, [config?.schoolDeptAuto, studentRecord?.dept, studentRecord?.major, state.profile?.dept, multiMajorDepts, updateConfig]);

  // 출처를 켜거나 끄면: 새로 켠 출처만 바로 받고, 끈 출처의 글은 지움 (다른 출처는 받는 간격 그대로).
  // 공지 동기화가 끝날 때(noticesFetchedAt)도 다시 봄: 동기화가 이전 설정으로 돌아 켠 출처가 빠졌거나 끈 출처가 남았을 수 있음
  const followKey = `${(config?.schoolBoardAlerts || []).join(',')}|${(config?.schoolBoardSubscribed || []).join(',')}`;
  const hasConfig = !!config;
  const noticesFetchedAt = state.homepage?.noticesFetchedAt;
  useEffect(() => {
    const hp = stateRef.current.homepage;
    const cfg = configRef.current;
    if (!cfg || !hp?.noticesFetchedAt) return; // 아직 한 번도 안 받았으면 동기화 때 한꺼번에
    const sources = followedSources(cfg.schoolBoardAlerts, cfg.schoolBoardSubscribed);
    const ids = new Set(sources.map(s => s.id));
    const stored = Object.keys(hp.notices || {});
    if (sources.every(s => stored.includes(s.id)) && stored.every(id => ids.has(id))) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const { data, changed } = await syncHomepage(stateRef.current.homepage, new Date(), false, sources, true);
        if (!changed || cancelled) return; // 받는 사이 설정이 또 바뀌면 버리고 다음 실행에 맡김
        // 받는 사이 다른 동기화가 저장했을 수 있어 지금 상태에 받은 출처만 얹음
        const cur = stateRef.current.homepage || data;
        const merged = {
          ...cur,
          notices: { ...cur.notices, ...pickIds(data.notices, ids) },
          lastSeenArtclNo: { ...cur.lastSeenArtclNo, ...pickIds(data.lastSeenArtclNo, ids) },
          readBaseline: { ...(cur.readBaseline || {}), ...pickIds(data.readBaseline, ids) },
        };
        const next = { ...stateRef.current, homepage: dropUnfollowed(merged, sources) };
        stateRef.current = next;
        setState(next);
      } catch (e) {
        console.warn('School source sync failed', e);
      }
    }, 1500); // 토글을 연달아 누를 때 한 번만
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [followKey, hasConfig, noticesFetchedAt]);

  // 앱이 꺼져 있을 때도 알리도록 워커에 알림 켠 출처(D3: 도서관(서울) 제외)와 본 글 번호를 넘김
  // 로그인 계정 키를 의존성에 넣어 로그아웃→재로그인·계정전환 뒤에도 출처 목록을 다시 넘긴다
  const alertKey = (config?.schoolBoardAlerts || []).join(',');
  const lastSeenKey = JSON.stringify(state.homepage?.lastSeenArtclNo || {});
  const schoolAlertAccountKey = config?.userId && config?.userPw ? normalizeUserId(config.userId) : '';
  useEffect(() => {
    if (!hasConfig || !schoolAlertAccountKey) return;
    syncSchoolAlerts(backgroundCheckSources(configRef.current?.schoolBoardAlerts), stateRef.current.homepage?.lastSeenArtclNo);
  }, [alertKey, hasConfig, lastSeenKey, schoolAlertAccountKey]);

  const changeAccount = async (userId: string, userPw: string): Promise<boolean> => {
    if (!configRef.current) return false;
    // 로그인 도중 학교 세션 쿠키가 새 계정으로 바뀌므로, 이전 계정의 진행 중인 동기화·상세 쓰기가
    // 새 계정 쿠키로 받은 응답을 이전 계정 DB/상태에 쓰지 않도록 login 전에 세대 번호를 먼저 올린다.
    authEpochRef.current += 1;
    const loginEpoch = authEpochRef.current;
    // 이전 계정의 LMS·종합정보·이룸·도서관 세션과 쿠키를 모두 비운 뒤 새 로그인을 시작한다 (H-1)
    await clearAllAuthSessions();
    try {
      await LmsAuthService.login(userId, userPw, true);
      // 로그인 대기 중 로그아웃·비밀번호 거부 등으로 세대가 바뀌었으면 결과를 버린다
      const curCfg = configRef.current;
      if (authEpochRef.current !== loginEpoch || !curCfg?.userId || !curCfg?.userPw) return false;
      const switchingUser = normalizeUserId(curCfg.userId) !== normalizeUserId(userId);
      // 다른 계정이면 그 계정 DB에 남은 캐시·장부부터 읽음. 옛 상태(hs_lms_state)는 이전 계정 것이므로 옮기지 않음
      const restored = switchingUser
        ? await restoreStateFromDb({ ...curCfg, userId, userPw }, false, () => authEpochRef.current === loginEpoch)
        : null;
      const latestCfg = configRef.current;
      if (authEpochRef.current !== loginEpoch || !latestCfg?.userId || !latestCfg?.userPw) return false;
      const cur = stateRef.current;
      const baseCfg = switchingUser ? stripPrivateConfig(latestCfg, false) : latestCfg;
      const next = { ...baseCfg, userId, userPw };
      let nextState: AppStateData | undefined;
      // applyConfig와 새 계정 상태 반영을 같은 동기 틱에서 끝내 DB/상태 대상 불일치 틈을 없앤다
      applyConfig(next, true);
      if (switchingUser) {
        nextState = withPublicState(restored ?? EMPTY_STATE, { ...cur, ...stripPrivateSchool(latestCfg, cur) });
        stateRef.current = nextState;
        setState(nextState);
        setTodoDoneIds(new Set());
        setTodoHiddenIds(new Set());
        setNoticeMarks(new Map());
        setCourseLinks({});
      }
      await activateNativeAccount();
      saveLmsSession();
      prepareAccountLedger();
      // 새 계정 DB의 읽음 기록으로 바꿈. 학교 공지 읽음·공개 학사일정 알림만 지금 화면 값을 넘겨받음.
      // 화면에 남은 LMS 공지 읽음은 다른 계정 전환 시 새 계정 DB에 넣지 않는다
      {
        const st = stateRef.current;
        const pub = { schoolReads: st.schoolReads, schoolReadFrom: st.schoolReadFrom, scheduleAlertOverrides: next.scheduleAlertOverrides };
        hydrateUserState({
          legacy: switchingUser ? pub : { ...pub, readNoticeIds: st.readNoticeIds },
          carry: pub,
          initialSchoolReadFrom: st.schoolReadFrom,
        });
      }
      await saveConfig(next);
      showToast('계정 정보를 확인하고 저장했습니다.');
      performSync(next, nextState);
      return true;
    } catch (e: any) {
      // 부분 로그인 실패(1~2단계 SSO 성공 후 3단계 LMS 실패) 시 남은 타 계정 SSO 쿠키를 즉시 파기 (H-1)
      await clearAllAuthSessions();
      // 로그인 실패 시 선제 epoch 증가로 중단됐을 수 있는 기존 계정 사용자 상태 수화를 복구
      if (authEpochRef.current === loginEpoch && configRef.current?.userId && configRef.current?.userPw) {
        hydrateUserState({});
      }
      showToast('변경 실패: ' + (e.message || '아이디 또는 비밀번호가 올바르지 않습니다.'));
      return false;
    }
  };

  const handleLogout = async () => {
    const curCfg = configRef.current;
    if (!curCfg) return;
    // 배포 빌드에서 명시적 로그아웃 시에는 아이디까지 삭제한다 (M-2). 디버그 빌드에서만 rememberId/autoLogin 존중
    const keepId = !isReleaseBuild() && (curCfg.rememberId !== false || curCfg.autoLogin !== false);
    // 이 계정의 SQLite 파일을 지운다 (아이디를 비우기 전에 원래 아이디로).
    // 첫 await 전에 configRef·authEpoch·화면 상태(cleared)를 모두 동기 갱신해 진행 중인 그림자 쓰기와
    // 직후 게스트 보기/재로그인 간 상태 틈을 없앤다.
    const logoutUserId = curCfg.userId;
    const emptyCfg: UserConfig = {
      ...stripPrivateConfig(curCfg, !keepId),
      userPw: '',
      // 비밀번호가 비면 saveConfig는 rememberId만 보고 아이디 보존을 정하므로, 자동 로그인으로 보존한 경우도 맞춰 둠
      rememberId: keepId ? true : curCfg.rememberId,
    };
    const cleared: AppStateData = {
      ...EMPTY_STATE,
      // 자동으로 켠 학과 게시판은 이전 사용자의 학과를 드러내므로 글·읽음 기록도 게스트로 넘기지 않음
      ...stripPrivateSchool(curCfg, stateRef.current),
      schoolReadFrom: stateRef.current.schoolReadFrom,
    };
    applyConfig(emptyCfg, true);
    stateRef.current = cleared;
    setState(cleared);
    setSubpages([]);
    closeSheet();
    setTodoDoneIds(new Set());
    setTodoHiddenIds(new Set());
    setNoticeMarks(new Map());
    setCourseLinks({});
    setSearchOpen(false);
    // 다음 로그인(다른 계정일 수 있음)이 이전 화면 상태·학사 동기화 실패 기록을 물려받지 않게
    resetView();

    const run = (async () => {
      // 워커·마감 알람·위젯을 먼저 떼어 낸 뒤(알람 취소) 계정 DB 파일을 지운다
      const deactivated = setActiveAccount(null);
      const deleteDbPromise = logoutUserId
        ? shadowDeleteAccountOnLogout(logoutUserId, { beforeDelete: () => deactivated })
            .then(() => accountScopeFor(logoutUserId).then(acc => getLiveStore().clearAccount(acc)))
            .catch(e => debugLog('db', '로그아웃 DB 삭제 실패', { error: e?.name || 'error' }))
        : Promise.resolve();
      // 공개 상태(학교 공지 읽음·기준일·공개 학사일정 알림)만 게스트 DB에 맞춰 둠 (계정 DB는 위에서 지움)
      const guestSyncPromise = (() => {
        const pub = { schoolReads: cleared.schoolReads, schoolReadFrom: cleared.schoolReadFrom, scheduleAlertOverrides: emptyCfg.scheduleAlertOverrides };
        return hydrateUserState({ legacy: pub, carry: pub, initialSchoolReadFrom: cleared.schoolReadFrom }).catch(() => false);
      })();
      await saveConfig(emptyCfg);
      await clearSecureStorage();
      await configureBackgroundSync(false, 30);
      await clearLmsSession();
      if (Capacitor.isNativePlatform()) {
        await LocalNotifications.removeAllDeliveredNotifications().catch(() => undefined);
      }
      // 이전 사용자 디버그 로그·문제 신고 로그·런처 성능 로그를 파기해 게스트 화면 열람 차단 (M-3)
      clearLaunchLogs();
      await setReportLogEnabled(false).catch(() => undefined);
      await clearDebugLogs().catch(() => undefined);
      resumeSync(); // 다른 곳 로그인 의심으로 멈춘 상태가 다음 로그인으로 넘어가지 않게
      // 아직 DB로 옮기지 못한 옛 상태가 있어도 로그아웃하면 남기지 않음 (다음 계정으로 옮겨지지 않게)
      await removeLegacyAppState().catch(e => debugLog('db', '옛 화면 상태 삭제 실패', { error: e?.name || 'error' }));

      await clearAllAuthSessions();
      await Promise.all([deleteDbPromise, guestSyncPromise]);
      showToast('로그아웃되었습니다.');
    })();
    logoutPromiseRef.current = run;
    try {
      await run;
    } finally {
      if (logoutPromiseRef.current === run) logoutPromiseRef.current = null;
    }
  };

  // ---------- 탭 이동 ----------
  // 학사 > 일정 = 홈페이지 학사일정 + 종합정보 신청 기간
  // 비교과는 나에게 해당하고 마감 전인 것만 (마감이 지나면 다음 nowMs 갱신 때 빠짐)
  const myPrograms = useMemo(
    () => schedulePrograms(state, nowMs),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.academicData?.nonsubject, state.academicData?.studentRecord, state.profile?.dept, nowMs]
  );
  // ---------- 학교 일정 DB (rc_event·v_agenda, 4단계) ----------
  // 학사일정·신청 기간·비교과·알림 카테고리가 바뀌면 rc_event에 다시 물질화(로그인: 계정 DB, 아니면 게스트 DB).
  // 화면은 useLive로 rc_event·v_agenda를 구독하고, DB를 쓸 수 없거나(배포 웹) 이번 기록이 실패했으면
  // 메모리 계산(buildScheduleItems 등)을 쓴다.
  const eventsScopeKey = scopeKeyOf(config);
  const [eventsScope, setEventsScope] = useState<{ key: string; scope: AccountScope } | null>(null);
  useEffect(() => {
    if (!eventsScopeKey) return;
    let alive = true;
    // 키에 정규화한 아이디가 들어 있으므로 그 값으로 해시 (configRef가 그새 바뀌어도 키와 대상이 어긋나지 않게)
    (eventsScopeKey === GUEST_SCOPE ? Promise.resolve(GUEST_SCOPE) : accountScopeFor(eventsScopeKey.slice(2)))
      .then(scope => {
        if (alive) setEventsScope({ key: eventsScopeKey, scope });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [eventsScopeKey]);
  // 계정 해시를 다시 구하는 동안(계정 전환 직후)은 이전 대상 DB를 읽지 않는다
  const eventsAccount = eventsScope && eventsScope.key === eventsScopeKey ? eventsScope.scope : null;
  // 마지막 물질화가 실패한 대상: DB의 행이 화면 상태보다 낡았을 수 있어 메모리 계산을 씀
  const [eventsDbFailedKey, setEventsDbFailedKey] = useState<string | null>(null);
  const eventsWriteUser = () => {
    const cfg = configRef.current;
    return cfg?.userId && cfg?.userPw ? cfg.userId : null;
  };
  const eventsWriteGuard = () => {
    const epoch = authEpochRef.current;
    const key = eventsScopeKey;
    return () => authEpochRef.current === epoch && currentEventsScopeKey() === key;
  };
  const currentEventsScopeKey = () => scopeKeyOf(configRef.current);
  useEffect(() => {
    if (!eventsScopeKey) return;
    const st = stateRef.current;
    const rec = st.academicData?.studentRecord;
    const key = eventsScopeKey;
    const isGuest = key === GUEST_SCOPE;
    // 시작할 때 DB를 못 읽었고 화면도 아직 채워지지 않았으면 쓰지 않음: rc_event는 전체를 다시 쓰므로 남아 있던 일정·마감 알람이 지워진다
    if (dbLoadFailedKeyRef.current === key && (!st.homepage || (!isGuest && !st.academicData))) {
      setEventsDbFailedKey(key);
      return;
    }
    const guard = eventsWriteGuard();
    // 게스트 DB에는 공개 학사일정(homepage)만 기록한다 (비밀번호 거부 등으로 화면에 남은 개인 학사·비교과 유출 방지)
    shadowWriteEvents(
      eventsWriteUser(),
      {
        homepage: st.homepage,
        periods: isGuest ? undefined : st.academicData?.applicationPeriods,
        programs: isGuest ? undefined : st.academicData?.nonsubject?.programs,
        myNames: isGuest ? undefined : [rec?.dept, rec?.major, st.profile?.dept],
        scheduleAlertCategories: configRef.current?.scheduleAlertCategories,
      },
      { isCurrent: guard }
    )
      .then(r => {
        if (r.skipped !== 'not_current' && currentEventsScopeKey() === key) setEventsDbFailedKey(null);
        if (r.written && !isGuest && guard()) refreshRemindersFromDb();
      })
      .catch(e => {
        if (currentEventsScopeKey() === key) setEventsDbFailedKey(key);
        debugLog('db', '학교 일정 DB 기록 실패', { error: e?.name || 'error' });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventsScopeKey, state.homepage?.schedules, state.homepage?.scheduleFetchedAt, state.academicData?.applicationPeriods, state.academicData?.nonsubject, state.academicData?.studentRecord, state.profile?.dept]);
  // 학교 공지(공개): 공지 목록·새 글 기준·읽음 기준 번호가 바뀌면 대상 DB(계정 또는 게스트)에 씀. 받은 시각만 바뀌어도 남김 (2시간 간격 판단)
  // 로그인 직후 첫 기록이면 게스트 DB 값을 먼저 옮겨 받는다
  useEffect(() => {
    if (!eventsScopeKey) return;
    const key = eventsScopeKey;
    // 시작할 때 DB를 못 읽었으면 불완전한 화면 상태로 기존 학교 공지·baseline_no를 덮어쓰지 않음 (guestImportKey도 소비하지 않음)
    if (dbLoadFailedKeyRef.current === key) return;
    // 계정 대상의 첫 실행에서 일치 여부와 관계없이 비운다: 로그인 직후 효과가 돌기 전에 로그아웃·전환되면
    // 남은 값이 나중에 게스트에서 오지 않은 로그인(계정 전환으로 복귀 등)에서 소비되지 않게
    const importFromGuest = key !== GUEST_SCOPE && guestImportKeyRef.current === key;
    if (key !== GUEST_SCOPE) guestImportKeyRef.current = null;
    shadowWriteSchoolNotices(eventsWriteUser(), stateRef.current.homepage, { isCurrent: eventsWriteGuard(), importFromGuest }).catch(e =>
      debugLog('db', '학교 공지 DB 기록 실패', { error: e?.name || 'error' })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventsScopeKey, state.homepage?.notices, state.homepage?.noticesFetchedAt, state.homepage?.lastSeenArtclNo, state.homepage?.readBaseline]);
  // 학사·학생 정보(개인): 로그인한 계정 DB에만 씀. 게스트면 shadowWriteAcademic이 건너뜀
  useEffect(() => {
    if (!eventsScopeKey || eventsScopeKey === GUEST_SCOPE) return;
    if (dbLoadFailedKeyRef.current === eventsScopeKey) return;
    const st = stateRef.current;
    shadowWriteAcademic(eventsWriteUser(), st.academicData, st.profile, { isCurrent: eventsWriteGuard() }).catch(e =>
      debugLog('db', '학사 DB 기록 실패', { error: e?.name || 'error' })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventsScopeKey, state.academicData, state.profile]);
  // 알림 카테고리만 바뀌면 rc_event.alert_on만 다시 계산 (물질화와 같은 줄에 서서 순서가 보장됨)
  const alertCategoriesKey = (config?.scheduleAlertCategories || []).join('|');
  useEffect(() => {
    if (!eventsScopeKey) return;
    const guard = eventsWriteGuard();
    const isGuest = eventsScopeKey === GUEST_SCOPE;
    shadowUpdateEventAlerts(eventsWriteUser(), configRef.current?.scheduleAlertCategories, { isCurrent: guard })
      .then(r => {
        if (r.written && !isGuest && guard()) refreshRemindersFromDb();
      })
      .catch(e => debugLog('db', '학교 일정 알림 설정 DB 반영 실패', { error: e?.name || 'error' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventsScopeKey, alertCategoriesKey]);
  const eventsLive = useLive<ScheduleEventDbRow>(eventsAccount, 'events:schedule', SCHEDULE_EVENTS_SQL, [], SCHEDULE_EVENTS_TABLES);
  const agendaLive = useLive<AgendaDbRow>(eventsAccount, 'agenda:events', AGENDA_EVENTS_SQL, [], AGENDA_TABLES);
  // DB를 쓸지: 기록에 실패하지 않았고 두 읽기 모두 성공 + 일정이 하나 이상 (배포 웹은 읽기가 실패해 메모리 계산)
  const useEventsDb =
    !!eventsAccount &&
    eventsDbFailedKey !== eventsScopeKey &&
    eventsLive.status === 'ok' &&
    agendaLive.status === 'ok' &&
    (eventsLive.rows?.length ?? 0) > 0;
  const memScheduleItems = useMemo(
    () => (useEventsDb ? null : buildScheduleItems(state.homepage, state.academicData?.applicationPeriods, myPrograms)),
    [useEventsDb, state.homepage, state.academicData?.applicationPeriods, myPrograms]
  );
  const dbScheduleItems = useMemo(() => (useEventsDb ? scheduleItemsFromEventRows(eventsLive.rows, nowMs) : null), [useEventsDb, eventsLive.rows, nowMs]);
  const scheduleItems: ScheduleItem[] = dbScheduleItems ?? memScheduleItems ?? [];
  // 카테고리를 켜면 알림이 가는 일정 (일정 상세의 '이 일정 알림' 토글이 실제 예약과 같게)
  const scheduleCandidates = useMemo(
    () => scheduleAlertCandidateIds(state.homepage, state.academicData?.applicationPeriods, nowMs, myPrograms),
    [state.homepage, state.academicData?.applicationPeriods, nowMs, myPrograms]
  );

  /** 일정 하나의 알림 켜기/끄기 (일정 상세의 스위치 · 달력의 종 공용). DB에 쓴 뒤 마감 알림을 다시 예약 */
  const setScheduleAlert = (id: string, on: boolean) => {
    userStateRevRef.current += 1;
    const t = userStateTarget();
    persistScheduleAlertOverride(t, id, on).then(ok => {
      if (ok && t.isCurrent()) refreshRemindersFromDb();
    });
    updateConfig({ scheduleAlertOverrides: { ...(configRef.current?.scheduleAlertOverrides || {}), [id]: on } });
  };

  // 과목 색: 시간표와 LMS 과목을 이름으로 이어 같은 색으로 (+ 과목별 개별 오버라이드 · 수동 연결 M5)
  const allTimetable = useMemo(
    () => [...(state.academicData?.timetable || []), ...(state.academicData?.seasonalTimetable?.items || [])],
    [state.academicData?.timetable, state.academicData?.seasonalTimetable]
  );
  const { byCourse: colors, bySubject } = useMemo(
    () => subjectColors(state.courses, allTimetable, config?.courseColorOverrides, courseLinks),
    [state.courses, allTimetable, config?.courseColorOverrides, courseLinks],
  );
  const subjectTheme = config?.subjectTheme || 'gibon';
  useEffect(() => {
    document.documentElement.dataset.subjectTheme = subjectTheme;
  }, [subjectTheme]);
  // 홈 화면 위젯에도 같은 과목 색 (한 가지 색·무채색이면 색 네모 없이)
  useEffect(() => {
    if (!config?.userId || !config?.userPw) return;
    const map: Record<string, number> = {};
    if (subjectTheme !== 'one' && subjectTheme !== 'gray') {
      for (const x of [...state.assignments, ...state.lectures]) {
        const c = colors.get(x.courseId);
        if (c !== undefined && x.courseNm) map[x.courseNm] = c;
      }
      for (const c of state.courses) if (colors.has(c.course_id)) map[c.course_nm] = colors.get(c.course_id)!;
    }
    setWidgetColors(map);
  }, [colors, subjectTheme, state.assignments, state.lectures, state.courses, config?.userId, config?.userPw]);
  // 홈 화면 시간표 위젯: 앞으로 28일치를 계산해 넘김. 학사 자료를 아직 못 읽었으면 넘겨 둔 것을 그대로 둠
  const todayKey = new Date(nowMs).toDateString();
  const widgetDays = useMemo(() => {
    const plain = subjectTheme === 'one' || subjectTheme === 'gray';
    return buildWidgetDays(
      state.academicData,
      homepageEvents(state.homepage),
      holidaysOf(scheduleItems),
      name => (plain ? undefined : bySubject.get(name)),
      nowMs
    );
    // nowMs는 날짜가 바뀔 때만 의미가 있음
  }, [state.academicData, state.homepage, scheduleItems, bySubject, subjectTheme, todayKey]);
  const widgetDaysJson = JSON.stringify(widgetDays);
  const hasAcademic = !!state.academicData;
  useEffect(() => {
    if (!hasAcademic || !config?.userId || !config?.userPw) return;
    const t = userStateTarget();
    t.scope.then(scope => {
      if (t.isCurrent() && scope !== GUEST_SCOPE) setWidgetTimetable(scope, JSON.parse(widgetDaysJson));
    });
  }, [widgetDaysJson, hasAcademic, config?.userId, config?.userPw, userStateTarget]);
  // 홈 마감 임박에 섞을 학교 일정: 알림을 켠 것만 (결정 1). id는 화면 항목과 같음
  // 알림이 켜진 일정 id: DB면 v_agenda(카테고리 기본값 + 일정별 설정 us_alert_override), 아니면 메모리 계산
  const scheduleAlertOnIds = useMemo(() => {
    if (!config || config.pushNotificationsEnabled === false) return null;
    if (useEventsDb) return alertOnScheduleIds(agendaLive.rows, nowMs);
    return new Set(buildScheduleAlertReminders(state.homepage, state.academicData?.applicationPeriods, config, nowMs, myPrograms).map(r => r.id));
  }, [useEventsDb, agendaLive.rows, state.homepage, state.academicData?.applicationPeriods, config?.pushNotificationsEnabled, config?.scheduleAlertCategories, config?.scheduleAlertOverrides, nowMs, myPrograms]);
  // 마감 임박에 섞는 학교 일정(알림 켠 것)과, 이미 섞인 것은 뺀 다가오는 학교 일정 (결정 1)
  const { schoolDeadlines, upcomingSchedule: homeUpcomingSchedule } = useMemo(
    () => todaySchoolLists(scheduleItems, scheduleAlertOnIds, nowMs),
    [scheduleItems, scheduleAlertOnIds, nowMs]
  );

  const profile: StudentProfile = {
    name: state.profile?.name || LmsAuthService.getUserName() || state.academicData?.gradeSummary?.student?.name || '',
    studentNo: state.profile?.studentNo || LmsAuthService.getUserNo() || '',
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
      // (docs/archive/v2-ui/ia-redesign.md 4.3: 화면 스택 한 단계 뒤로 → 탭 루트 → 홈)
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
  const pendingOpenItemRef = useRef<{ kind: 'assignment' | 'lecture' | 'notice' | 'school' | 'schedule'; itemId: string } | null>(null);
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
    } else if (pending.kind === 'lecture') {
      const l = st.lectures.find(x => x.id === pending.itemId);
      if (l) {
        pendingOpenItemRef.current = null;
        openLecture(l);
      }
    } else if (pending.kind === 'school') {
      // hp_<출처 id>_<글번호>: 목록에 있으면 원문을 연다 (출처 id에 '/'가 있을 수 있음: 'domitory/1371')
      const m = /^hp_(.+)_(\d+)$/.exec(pending.itemId);
      if (!m) {
        pendingOpenItemRef.current = null;
      } else {
        // 모르거나 끈 출처의 글은 다시 받지 않으므로 기다리지 않음
        const followed = followedSources(configRef.current?.schoolBoardAlerts, configRef.current?.schoolBoardSubscribed).some(s => s.id === m[1]);
        if (!followed) pendingOpenItemRef.current = null;
        const n = (st.homepage?.notices?.[m[1]] || []).find(x => x.artclNo === m[2]);
        // 아직 받지 않은 새 글이면 홈페이지 갱신 뒤 다시 찾음 (아래 state.homepage 효과)
        if (n) {
          pendingOpenItemRef.current = null;
          openSchoolNotice(n);
        }
      }
    } else if (pending.kind === 'schedule') {
      // 비교과는 마감이 지난 것도 (마감 알림을 마감 뒤에 눌러도 상세가 열리게)
      const items = buildScheduleItems(st.homepage, st.academicData?.applicationPeriods, schedulePrograms(st, 0));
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
  /** 알림·위젯을 눌러 특정 화면으로 들어왔는지 (이번 실행에는 바뀐 점으로 가리지 않음) */
  const openedByTargetRef = useRef(false);
  const openTargetRef = useRef<(t: OpenTarget) => void>(() => undefined);
  openTargetRef.current = (t: OpenTarget) => {
    if (!t.target || !loggedIn) return;
    if (t.target !== 'home') openedByTargetRef.current = true;
    debugLog('app', '알림으로 열기', { target: t.target, hasItem: !!t.itemId });
    // v1·v2 알림/위젯 딥링크를 모두 v2 5탭 + 세그먼트/하위 화면으로 변환 (utils/v2Nav.ts)
    const r = resolveV2OpenTarget(t.target, t.itemId);
    if (!r) return;
    setSubpages([]);
    closeSheet();
    setCourseLinkOpen(false);
    setSearchOpen(false);
    setSyncOpen(false);
    setAlertsOpen(r.sub?.kind === 'alerts');
    setSourcesOpen(r.sub?.kind === 'sources');
    const mainTab = V2_TO_MAIN_TAB[r.view.tab];
    if (r.view.learnSeg) setLearnSeg(r.view.learnSeg);
    if (r.view.classSeg) setClassSeg(r.view.classSeg);
    if (r.view.campusSeg) setCampusSeg(r.view.campusSeg);
    if (r.sub?.kind === 'me') {
      if (r.sub.screen === 'settings') {
        setMeScreen(null);
        openSubpage('settings');
      } else if (r.sub.screen === 'courseLink') {
        setMeScreen(null);
        setCourseLinkOpen(true);
      } else {
        setMeScreen(r.sub.screen);
      }
    } else {
      setMeScreen(null);
    }
    if (mainTab === 'todo' || mainTab === 'news') setListResetKey(k => k + 1);
    if (r.sub?.kind === 'update') {
      // 알림을 눌러 왔으면 전에 닫은 버전이어도 안내를 다시 보여줌
      checkForUpdate({ force: true })
        .then(info => (info ? setUpdateInfo(info) : showToast('이미 최신 버전이에요.')))
        .catch(() => showToast('새 버전을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.'));
    }
    if (mainTab === 'home') goHome();
    else goTo({ tab: mainTab, courseId: null, todoSub: r.view.learnSeg === 'lectures' ? 'lectures' : 'all' });
    const pending = r.item && t.itemId ? { kind: r.item, itemId: t.itemId } : null;
    pendingOpenItemRef.current = pending;
    tryOpenPendingItem();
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
  useEffect(tryOpenPendingItem, [state.assignments, state.lectures, state.notices, state.homepage, state.academicData]);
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

  // ---------- 업데이트 뒤 바뀐 점 (한 번만) ----------
  const [whatsNew, setWhatsNew] = useState<ReleaseNote[] | null>(null);
  const overlayOpen =
    searchOpen || syncOpen || alertsOpen || sourcesOpen || courseLinkOpen || subpages.length > 0 || !!(selectedAssignment || selectedLecture || selectedNotice || selectedSchool || selectedSchedule);
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = overlayOpen;
  useEffect(() => {
    if (!loggedIn) return;
    let gone = false;
    // 알림·위젯으로 연 화면이 먼저 정해지게 잠깐 기다림. 못 보여 주면 기록하지 않아 다음 실행 때 다시 봄
    const timer = setTimeout(async () => {
      const notes = unseenNotes(seenVersion(), await wasAppUpdated(), CURRENT_VERSION);
      if (gone) return;
      if (!notes.length) markSeen(CURRENT_VERSION);
      else if (!openedByTargetRef.current && !overlayOpenRef.current) setWhatsNew(notes);
    }, 1200);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [loggedIn]);

  // ---------- 새 버전 안내 (GitHub Releases) ----------
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [pcBannerDismissed, setPcBannerDismissed] = useState(false);
  useEffect(() => {
    if (!syncPaused) setPcBannerDismissed(false);
  }, [syncPaused]);
  useEffect(() => {
    // 앱을 켜 둔 채 며칠 쓰는 경우도 있으므로 화면에 돌아올 때도 확인 (GitHub 요청은 12시간에 한 번).
    // 로그인 전에는 앱 정보에서 시작한 업데이트를 이어서 할 때만
    const check = async () => {
      if (document.visibilityState !== 'visible' || (!loggedIn && !isUpdateWaiting())) return;
      const info = await checkForUpdate();
      if (!info) return;
      const resumed = await resumeUpdate(info);
      if (resumed) showToast('새 버전을 받아 업데이트할게요.');
      if (resumed || !isUpdateDismissed(info.version)) setUpdateInfo(info);
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [loggedIn]);

  // ---------- 당겨서 새로고침 (오늘·학습·캠퍼스) ----------
  // 수업·나는 새로고침마다 종합정보 SSO 로그인을 하므로 실수로 당겨 로그인되지 않게 버튼으로만
  const isSchoolNewsView = activeTab === 'news';
  const pullDistance = usePullToRefresh(contentRef, {
    enabled: loggedIn && (activeTab === 'home' || isLmsTab) && !isSyncing,
    onRefresh: () => performSync(undefined, undefined, { schoolView: isSchoolNewsView }),
  });

  // v2 5세그먼트 + 가로 스크롤 칩과의 충돌 방지를 위해 레거시 3탭 본문 좌우 스와이프 비활성화 (M1)
  const pageRef = useRef<HTMLDivElement>(null);
  const swipe: { tabs: string[] | null; active: string; onChange: (id: string) => void } = {
    tabs: null,
    active: '',
    onChange: () => undefined,
  };
  useSwipeTabs(contentRef, pageRef, swipe);

  // 화면(탭·하위 탭)을 바꾸면 본문을 맨 위부터 보여 줌
  useEffect(() => {
    contentRef.current?.scrollTo(0, 0);
  }, [activeTab, todoSub, newsSub, academicSub, classesSub, learnSeg, classSeg, campusSeg]);

  if (!config) {
    return (
      <div className="min-h-screen max-w-[960px] mx-auto bg-bg p-4 space-y-4">
        <div className="h-12 bg-surface-2 rounded-surface animate-pulse" />
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-20 bg-surface-2 rounded-card animate-pulse" />
          ))}
        </div>
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-24 bg-surface-2 rounded-card animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  // 로그인 전: 공개 정보만 보이는 5탭. 로그인 화면은 그 위에 열려 뒤로가기로 닫으면 보던 자리로 돌아온다
  if (!config.userId || !config.userPw) {
    const page = subpages[subpages.length - 1];
    return (
      <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <GuestView
        homepage={state.homepage}
        config={config}
        isRead={n => isSchoolRead(n, state)}
        isLoading={guestLoading}
        onRefresh={() => loadGuestNews(true)}
        onLogin={() => setLoginOpen(true)}
        onUpdateConfig={updateConfig}
        onOpenSchedule={setSelectedSchedule}
        onOpenNotice={openSchoolNotice}
        onOpenRules={() => openSubpage('rules')}
        onOpenAppInfo={() => openSubpage('appInfo')}
        isDark={isDark}
        onToast={showToast}
      >
        {page && (
          <SubpageLayout title={SUBPAGE_TITLES[page]} onBack={closeTopSubpage}>
            <Suspense fallback={null}>
              {page === 'rules' && <RulesScreen focus={null} />}
              {page === 'appInfo' && <AppInfoView onOpenLicenses={() => openSubpage('licenses')} />}
              {page === 'licenses' && <LicensesView />}
            </Suspense>
          </SubpageLayout>
        )}
        <ScheduleSheet item={selectedSchedule} onClose={() => setSelectedSchedule(null)} />
        <SchoolNoticeSheet
          notice={selectedSchool}
          isRead={selectedSchool ? isSchoolRead(selectedSchool, state) : true}
          onSetRead={(n, r) => setRead({ notices: [], school: [n] }, r, r ? '읽음으로 표시했어요' : '안 읽음으로 되돌렸어요')}
          onClose={() => setSelectedSchool(null)}
        />
        {toastMessage && (
          <div role="status" className="absolute bottom-[76px] rail:bottom-5 inset-x-5 max-w-[480px] mx-auto bg-ink text-bg px-4 py-3 rounded-surface z-[60] text-[13.5px] font-semibold">
            {toastMessage}
          </div>
        )}
        <ExitHint />
      </GuestView>
      {loginOpen && (
        <OnboardingView
          initialUserId={config.userId || ''}
          initialRememberId={config.rememberId !== false}
          notice={loginNotice}
          onBack={() => setLoginOpen(false)}
          onLogin={async (id, pw, options) => {
            // 직전 로그아웃의 세션 쿠키·DB 삭제 정리가 진행 중이면 먼저 끝나길 기다린다
            if (logoutPromiseRef.current) await logoutPromiseRef.current;

            // 직전 아이디가 같음이 확실한 경우에만 기존 화면 데이터·읽음 기록을 유지한다
            // (아이디가 비어 있거나 다른 계정이면 반드시 초기화해 교차 유출 차단)
            const prevCfg = configRef.current || config;
            const samePrevUser = !!prevCfg.userId && normalizeUserId(prevCfg.userId) === normalizeUserId(id);
            const switchingUser = !samePrevUser;
            // 다른 계정 로그인 전 이전 계정의 모든 인증 싱글턴·세션 쿠키를 먼저 파기 (H-1)
            if (switchingUser) await clearAllAuthSessions();

            // 1. LMS 서버에 먼저 실제 로그인을 시도하여 검증 (실패 시 부분 SSO 쿠키도 즉시 정리)
            try {
              await LmsAuthService.login(id, pw, true);
            } catch (loginErr) {
              await clearAllAuthSessions();
              throw loginErr;
            }

            if (switchingUser) resetView();
            setSubpages([]);
            setSelectedSchedule(null);
            setSelectedSchool(null);

            // 2. 검증 성공 시에만 config 저장 및 상태 반영 (다른 계정이면 이전 계정 개인 설정 제거 · M-2)
            const baseCfg = switchingUser ? stripPrivateConfig(prevCfg, false) : prevCfg;
            const updated: UserConfig = applyReleasePolicy({
              ...baseCfg,
              userId: id,
              userPw: pw,
              rememberId: options?.rememberId ?? true,
              autoLogin: options?.autoLogin ?? true,
            });
            // 이 계정 DB에 남은 캐시·읽음·알림 장부를 되살림 (비밀번호 거부 뒤 다시 로그인, 예전에 쓰던 계정).
            // 옛 상태(hs_lms_state)가 남아 있으면 같은 아이디일 때만 이 계정으로 옮김
            const loginEpoch = authEpochRef.current;
            const restored = await restoreStateFromDb(updated, samePrevUser, () => authEpochRef.current === loginEpoch);
            if (authEpochRef.current !== loginEpoch) return;
            const steps = prevCfg.setupDone
              ? []
              : setupSteps(await getSystemStatus(), true, !!(restored?.academicData || (samePrevUser && stateRef.current.academicData)));
            await saveConfig(updated);
            setSetupSync('run');
            if (steps.length) setSetup({ steps, at: 0 });
            guestImportKeyRef.current = `u:${normalizeUserId(id)}`;
            // 같은 아이디인데 화면이 DB보다 최신이면(DB 기록 실패) 화면 값을 이어 씀. 학교 소식은 로그인 전 보기에서 받은 것과 합침
            const cur = stateRef.current;
            const keepScreen = samePrevUser && (!restored || (cur.lastSyncAt || 0) > (restored.lastSyncAt || 0));
            const nextState = withPublicState(
              keepScreen ? cur : restored ?? EMPTY_STATE,
              switchingUser ? { ...cur, ...stripPrivateSchool(prevCfg, cur) } : cur
            );
            // 설정과 상태를 같은 틱에 바꿈: 효과가 이전 화면 값을 새 계정 DB에 쓰지 않게
            applyConfig(updated, true);
            stateRef.current = nextState;
            setState(nextState);
            setLoginOpen(false);
            // 다른 계정으로 로그인할 때는 이전 계정의 네이티브 워커 이력(PREF_SEEN_ITEM_IDS·PREF_NOTIFIED)이 이관되지 않게 먼저 비움
            if (switchingUser) await clearLmsSession();
            await activateNativeAccount();
            saveLmsSession();
            prepareAccountLedger();
            setLoginNotice(null);
            // 계정 DB로: 로그인 전(게스트) 학교 공지 읽음·일정 알림을 넘겨받고, 그 계정의 읽음 기록을 불러옴
            {
              const cur = stateRef.current;
              const pub = { schoolReads: cur.schoolReads, schoolReadFrom: cur.schoolReadFrom, scheduleAlertOverrides: updated.scheduleAlertOverrides };
              hydrateUserState({
                legacy: { ...pub, readNoticeIds: switchingUser ? [] : cur.readNoticeIds },
                carry: pub,
                initialSchoolReadFrom: cur.schoolReadFrom,
              });
            }

            // 로그아웃 때 꺼 둔 백그라운드 동기화를 설정대로 다시 켬
            await configureBackgroundSync(isBackgroundSyncOn(updated), updated.syncIntervalMinutes ?? 30);
            await syncNotificationPrefs(updated);

            // 첫 로그인은 LMS·학교 소식·학사·전자출결·이룸·도서관·전화번호부를 모두 받음
            syncEverything(options => {
              const lms = performSync(updated, nextState, options).catch(e => (console.error('Initial sync error:', e), false));
              lms.then(ok => setSetupSync(ok ? 'done' : 'fail'));
              return lms;
            });
          }}
          isLoading={isSyncing}
        />
      )}
      </Suspense>
    );
  }

  if (setup) {
    return (
      <div className="flex flex-col h-screen max-w-md mx-auto bg-surface-container">
        <SetupView
          setup={setup}
          state={state}
          config={config}
          onUpdateConfig={updateConfig}
          sync={setupSync}
          academicLoading={isAcademicSyncing}
          onLoadAcademic={async () => {
            await handleSyncAcademic();
            return !!stateRef.current.academicData;
          }}
          onNext={nextSetup}
        />
        <ExitHint bottomClass="bottom-6" />
      </div>
    );
  }

  const topSubpage = subpages[subpages.length - 1];
  const syncText = syncPaused
    ? '동기화 멈춤'
    : isSyncing || isAcademicSyncing
      ? '동기화 중'
      : (state.lastSyncAt ? formatSyncTime(state.lastSyncAt, new Date(nowMs)) : state.lastSyncTime) || '동기화';
  // 오늘 · 학습 · 수업 · 캠퍼스가 같이 쓰는 헤더 오른쪽: [동기화 칩 → 동기화 상태] [검색] [알림함]
  const headerProps: Omit<PageHeaderProps, 'left'> = {
    scrolled: headerScrolled,
    syncing: isSyncing || isAcademicSyncing,
    syncText,
    onSyncClick: () => setSyncOpen(true),
    onSearchClick: () => setSearchOpen(true),
    alertCount: unreadNoticeCount,
    onAlertsClick: () => setAlertsOpen(true),
  };
  const followedBoardCount = followedSources(config.schoolBoardAlerts, config.schoolBoardSubscribed).length;
  const timetableSubjects = Array.from(new Set(allTimetable.map(t => t.subjectNm).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'ko')
  );

  return (
    <div className="app-frame flex flex-col h-screen bg-bg text-ink overflow-clip relative">
      {/* 동기화 진행 표시 (상단 얇은 막대) */}
      {(isSyncing || isAcademicSyncing) && (
        <div className="absolute top-0 inset-x-0 h-0.5 z-40 overflow-hidden bg-accent-soft">
          <div className="h-full w-1/3 bg-accent animate-[syncbar_1.2s_ease-in-out_infinite]" />
        </div>
      )}

      {/* 토스트 (M9: z-[60]으로 바텀시트 z-50 위에 표시) */}
      {toastMessage && (
        <div className="absolute bottom-[76px] rail:bottom-5 inset-x-5 max-w-[480px] mx-auto bg-ink text-bg px-4 py-3 rounded-surface z-[60] flex items-center gap-2 text-[13.5px] font-semibold shadow-sheet">
          <span className="flex-1">{toastMessage}</span>
          {toastUndo && (
            <button
              onClick={() => {
                toastUndo();
                setToastMessage(null);
              }}
              className="-my-3 -mr-2 px-3 min-h-11 font-bold underline underline-offset-2 whitespace-nowrap"
            >
              되돌리기
            </button>
          )}
        </div>
      )}

      {/* 상단 바: 본문을 내리면 아래 선이 나타남. 설정 톱니와 라이트/다크 전환은 나 탭에만 */}
      <div className="relative z-10 shrink-0">
        {activeTab === 'home' && <HomeHeader hint={nearestScheduleHint(scheduleItems, nowMs)} {...headerProps} />}
        {activeTab === 'todo' && <PageHeader left={<h1 className="text-display text-ink">학습</h1>} {...headerProps} />}
        {activeTab === 'classes' && <PageHeader left={<h1 className="text-display text-ink">수업</h1>} {...headerProps} />}
        {activeTab === 'news' && <PageHeader left={<h1 className="text-display text-ink">캠퍼스</h1>} {...headerProps} />}
        {activeTab === 'academics' && (
          <PageHeader
            left={<h1 className="text-display text-ink">나</h1>}
            scrolled={headerScrolled}
            leading={<ThemeFlipButton isDark={isDark} onThemeModeChange={m => updateConfig({ themeMode: m })} />}
            onSearchClick={() => setSearchOpen(true)}
            trailing={<HeaderIconButton icon="gear" label="설정" onClick={openSettings} />}
          />
        )}
      </div>

      {/* 메인 콘텐츠 */}
      <div
        ref={contentRef}
        data-scroll
        onScroll={e => setHeaderScrolled(e.currentTarget.scrollTop > 4)}
        className="page-col flex-1 overflow-y-auto overflow-x-hidden no-scrollbar pt-1 pb-7 bg-bg"
      >
        {/* 당겨서 새로고침 표시 */}
        {pullDistance > 0 && (
          <div className="flex flex-col items-center justify-end overflow-hidden" style={{ height: pullDistance }}>
            <RotateCw
              className={`w-5 h-5 mb-1 ${pullDistance >= PULL_TRIGGER_PX ? 'text-accent' : 'text-ink-3'}`}
              style={{ transform: `rotate(${pullDistance * 4}deg)` }}
            />
            <span className="text-[11px] font-semibold text-ink-3 mb-2">
              {pullDistance >= PULL_TRIGGER_PX ? '놓으면 새로고침' : '당겨서 새로고침'}
            </span>
          </div>
        )}
        <OperationalBanners
          className="mb-2"
          syncPaused={syncPaused && !pcBannerDismissed && (activeTab === 'home' || isLmsTab)}
          isSyncing={isSyncing}
          onResumePcSync={() => {
            resumeSync();
            performSync(undefined, undefined, { forceLogin: true });
          }}
          onDismissPcPause={() => setPcBannerDismissed(true)}
          updateInfo={activeTab === 'home' ? updateInfo : null}
          onDismissUpdate={() => {
            if (!updateInfo) return;
            dismissUpdate(updateInfo.version);
            resetUpdate();
            setUpdateInfo(null);
          }}
          notifyOff={notifyOff && activeTab === 'home' && config.pushNotificationsEnabled !== false}
        />
        {/* 좌우로 밀 때 손가락을 따라 움직이는 부분 (위 안내 상자는 제자리) */}
        <div ref={pageRef}>
        {activeTab === 'home' && (
          <TodayView
            state={viewState}
            readIds={readNoticeIdSet}
            colors={colors}
            subjectColor={bySubject}
            courseLinks={courseLinks}
            todoDoneIds={todoDoneIds}
            todoHiddenIds={todoHiddenIds}
            boardConfig={config}
            schoolDeadlines={schoolDeadlines}
            upcomingSchedule={homeUpcomingSchedule}
            onOpenJob={openJob}
            onOpenAssignment={openAssignment}
            onOpenLecture={openLecture}
            onOpenTodo={() => {
              setLearnSeg('todo');
              goTo({ tab: 'todo', todoSub: 'all' });
            }}
            onOpenOverdue={() => {
              setLearnSeg('todo');
              openJob('overdue');
            }}
            onOpenClasses={() => goTo({ tab: 'classes', classesSub: 'timetable', courseId: null })}
            onOpenClass={c => {
              const course = matchCourse(c, state.courses, courseLinks);
              if (course) openCourse(course.course_id);
              else goTo({ tab: 'classes', classesSub: 'timetable', courseId: null });
            }}
            onOpenNews={() => {
              if (unreadCourseNoticeCount === 0 && unreadSchoolCount > 0) {
                setCampusSeg('news');
                goTo({ tab: 'news', newsSub: 'school' });
              } else {
                setLearnSeg('notices');
                goTo({ tab: 'todo', todoSub: 'all' });
              }
            }}
            onOpenSchool={openSchoolNotice}
            onOpenNotice={openNotice}
            onOpenSchedule={setSelectedSchedule}
            onOpenCalendar={() => {
              setCampusSeg('schedule');
              goTo({ tab: 'news', newsSub: 'school' });
            }}
            onOpenLibrary={() => {
              setMeScreen('library');
              goTo({ tab: 'academics' });
            }}
          />
        )}

        <Suspense fallback={<div className="p-4 space-y-3"><div className="h-10 bg-surface-2 rounded-surface animate-pulse" /><div className="h-32 bg-surface-2 rounded-card animate-pulse" /></div>}>
        {activeTab === 'todo' && (
          <LearnView
            key={listResetKey}
            state={viewState}
            seg={learnSeg}
            onSegChange={setLearnSeg}
            readIds={readNoticeIdSet}
            colors={colors}
            todoDoneIds={todoDoneIds}
            todoHiddenIds={todoHiddenIds}
            subjectTheme={subjectTheme}
            isDark={isDark}
            onOpenAssignment={openAssignment}
            onOpenLecture={openLecture}
            onOpenNotice={openNotice}
            onOpenCourse={openCourse}
            onOpenTimetable={() => goTo({ tab: 'classes', classesSub: 'timetable', courseId: null })}
          />
        )}

        {activeTab === 'news' && (
          <CampusView
            key={listResetKey}
            state={state}
            config={config}
            seg={campusSeg}
            onSegChange={setCampusSeg}
            scheduleItems={scheduleItems}
            onUpdateConfig={updateConfig}
            onOpenSchoolNotice={openSchoolNotice}
            onOpenSchedule={setSelectedSchedule}
            sourcesOpen={sourcesOpen}
            onSourcesOpenChange={setSourcesOpen}
            isAlertOn={i => isScheduleAlertOn(i, config, scheduleCandidates.has(i.id))}
            onToggleAlert={(i, on) => {
              setScheduleAlert(i.id, on);
              showToast(on ? '이 일정의 알림을 켰어요' : '이 일정의 알림을 껐어요');
            }}
            onRefreshAcademic={handleSyncAcademic}
            isAcademicLoading={isAcademicSyncing}
            onToast={showToast}
          />
        )}

        {activeTab === 'classes' && (
          <ClassView
            state={state}
            seg={classSeg}
            onSegChange={setClassSeg}
            subjectColor={bySubject}
            courseLinks={courseLinks}
            theme={subjectTheme}
            isDark={isDark}
            onThemeChange={t => updateConfig({ subjectTheme: t })}
            isLoading={isAcademicSyncing}
            onRefresh={handleSyncAcademic}
            onLoadPastTerm={loadPastTerm}
            onOpenCourse={openCourse}
          />
        )}
        {activeTab === 'academics' && (
          <MeView
            state={state}
            config={config}
            profile={profile}
            screen={meScreen}
            onScreenChange={setMeScreen}
            schedule={scheduleItems}
            onOpenSchedule={setSelectedSchedule}
            syncText={syncText}
            isAcademicLoading={isAcademicSyncing}
            onOpenSync={() => setSyncOpen(true)}
            onRefreshAcademic={handleSyncAcademic}
            onOpenSettings={openSettings}
            onGoNonsubject={() => {
              setMeScreen(null);
              setCampusSeg('nonsubject');
              goTo({ tab: 'news', newsSub: 'school' });
            }}
          />
        )}
        </Suspense>

        </div>
      </div>

      <Suspense fallback={null}>
        {/* 과목 상세 (수업 탭 위에 열림) */}
        {activeTab === 'classes' && courseId && (
          <CourseScreen
            key={courseId}
            state={viewState}
            courseId={courseId}
            readIds={readNoticeIdSet}
            colors={colors}
            courseLinks={courseLinks}
            todoDoneIds={todoDoneIds}
            todoHiddenIds={todoHiddenIds}
            subjectTheme={subjectTheme}
            isDark={isDark}
            isSyncing={isSyncing}
            onSync={() => performSync()}
            onBack={closeCourse}
            onSelectColor={(cid, idx) =>
              updateConfig({ courseColorOverrides: { ...(config.courseColorOverrides || {}), [cid]: idx } })
            }
            onOpenAssignment={openAssignment}
            onOpenLecture={openLecture}
            onOpenNotice={openNotice}
          />
        )}
        {alertsOpen && (
          <AlertsScreen
            state={viewState}
            readIds={readNoticeIdSet}
            onBack={() => setAlertsOpen(false)}
            onOpenNotice={openNotice}
            onOpenSchoolNotice={openSchoolNotice}
            onReadAll={rows => setRead(rows, true, '모두 읽음으로 했어요')}
          />
        )}
        {syncOpen && (
          <SyncSheet
            open
            onClose={() => setSyncOpen(false)}
            state={state}
            subscribedCount={followedBoardCount}
            isSyncing={isSyncing}
            isAcademicLoading={isAcademicSyncing}
            syncPaused={syncPaused}
            backgroundMinutes={isBackgroundSyncOn(config) ? config.syncIntervalMinutes ?? 30 : null}
            nowMs={nowMs}
            isFullSyncing={isFullSyncing}
            phonebookAt={phonebookFetchedAt()}
            failures={syncFailures}
            onSync={() => {
              if (syncPaused) resumeSync();
              syncEverything(options => performSync(undefined, undefined, { ...options, forceLogin: syncPaused }));
            }}
          />
        )}
      </Suspense>

      {/* 하위 화면 (설정 · 앱 정보) */}
      {topSubpage && (
        <SubpageLayout title={SUBPAGE_TITLES[topSubpage]} onBack={closeTopSubpage}>
          <Suspense fallback={null}>
          {topSubpage === 'settings' && (
            <SettingsView
              config={config}
              isDark={isDark}
              onUpdate={updateConfig}
              onChangeAccount={changeAccount}
              syncText={syncText}
              isSyncing={isSyncing}
              onOpenSync={() => setSyncOpen(true)}
              academicConnected={!!state.academicData}
              onToast={showToast}
              onOpenNotifications={() => openSubpage('notifications')}
              onOpenWidget={() => openSubpage('widget')}
              onOpenCourseLink={() => {
                setSubpages([]);
                setCourseLinkOpen(true);
              }}
              profile={profile}
              onOpenAppInfo={() => openSubpage('appInfo')}
              onLogout={() => {
                setSubpages([]);
                handleLogout();
              }}
            />
          )}
          {topSubpage === 'notifications' && (
            <NotificationSettingsView
              config={config}
              onUpdate={updateConfig}
              onToast={showToast}
              deptNames={[state.academicData?.studentRecord?.dept, state.academicData?.studentRecord?.major, state.profile?.dept, ...confirmedMultiMajorDepts(state.academicData?.majorRequests)]}
            />
          )}
          {topSubpage === 'widget' && <WidgetView state={state} colors={colors} days={widgetDays} />}
          {topSubpage === 'appInfo' && <AppInfoView onOpenLicenses={() => openSubpage('licenses')} />}
          {topSubpage === 'licenses' && <LicensesView />}
          </Suspense>
        </SubpageLayout>
      )}

      <WhatsNewSheet
        notes={whatsNew}
        onClose={() => {
          markSeen(CURRENT_VERSION);
          setWhatsNew(null);
        }}
      />

      {/* 상세 바텀시트 */}
      <DetailBottomSheet
        assignment={selectedAssignment}
        lecture={selectedLecture}
        notice={selectedNotice && markedNotice(selectedNotice)}
        onSetNoticeImportant={setNoticeImportant}
        courseColorIndex={
          selectedAssignment
            ? colors.get(selectedAssignment.courseId)
            : selectedLecture
              ? colors.get(selectedLecture.courseId)
              : selectedNotice
                ? colors.get(selectedNotice.courseId)
                : undefined
        }
        itemDone={
          selectedAssignment
            ? todoDoneIds.has(selectedAssignment.id)
            : selectedLecture
              ? todoDoneIds.has(selectedLecture.id)
              : false
        }
        itemHidden={
          selectedAssignment
            ? todoHiddenIds.has(selectedAssignment.id)
            : selectedLecture
              ? todoHiddenIds.has(selectedLecture.id)
              : false
        }
        onToggleItemFlag={toggleTodoFlag}
        noticeRead={selectedNotice ? readNoticeIdSet.has(selectedNotice.id) : false}
        onSetNoticeRead={(n, r) => {
          setRead({ notices: [n], school: [] }, r, r ? '읽음으로 표시했어요' : '안 읽음으로 되돌렸어요');
        }}
        onOpenCourse={openCourse}
        onClose={closeSheet}
        bodyLoading={bodyLoading}
        onConfirmNotice={
          selectedNotice && !noticeMarks.get(selectedNotice.id) && needsConfirm(markedNotice(selectedNotice), readNoticeIdSet, nowMs)
            ? () => {
                confirmNotice(selectedNotice);
                closeSheet();
              }
            : undefined
        }
      />
      {searchOpen && (
        <Suspense fallback={null}>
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
              openLecture(l);
            }}
            onOpenNotice={n => {
              setSearchOpen(false);
              openNotice(n);
            }}
            onOpenSchoolNotice={n => {
              setSearchOpen(false);
              openSchoolNotice(n);
            }}
            onOpenSchedule={i => {
              setSearchOpen(false);
              setSelectedSchedule(i);
            }}
          />
        </Suspense>
      )}

      <SchoolNoticeSheet
        notice={selectedSchool}
        isRead={selectedSchool ? isSchoolRead(selectedSchool, state) : true}
        onSetRead={(n, r) => setRead({ notices: [], school: [n] }, r, r ? '읽음으로 표시했어요' : '안 읽음으로 되돌렸어요')}
        onClose={() => setSelectedSchool(null)}
      />
      <ScheduleSheet item={selectedSchedule} onClose={() => setSelectedSchedule(null)}>
        {selectedSchedule && selectedSchedule.deadlineMs > nowMs && (
          <div className="flex items-center gap-3 py-2.5">
            <div className="flex-1 min-w-0">
              <div className="text-[14px] font-semibold text-ink">일정 알림</div>
              <div className="text-[12px] leading-4 text-ink-2 break-keep">
                {config.pushNotificationsEnabled === false
                  ? '설정에서 푸시 알림을 켜면 받을 수 있어요'
                  : selectedSchedule.source === 'hsctis'
                    ? '열릴 때, 마감 전날, 마감 당일에 알려 드려요'
                    : '마감 전날과 당일에 알려 드려요'}
              </div>
            </div>
            <SwitchToggle
              ariaLabel="이 일정 알림"
              checked={config.pushNotificationsEnabled !== false && isScheduleAlertOn(selectedSchedule, config, scheduleCandidates.has(selectedSchedule.id))}
              disabled={config.pushNotificationsEnabled === false}
              onChange={v => setScheduleAlert(selectedSchedule.id, v)}
            />
          </div>
        )}
      </ScheduleSheet>

      {/* 과목 수동 연결 (SQLite us_course_link) */}
      {courseLinkOpen && (
        <Suspense fallback={null}>
          <CourseLinkSubScreen
            timetableSubjects={timetableSubjects}
            courses={state.courses}
            links={courseLinks}
            onSetLink={handleSetCourseLink}
            onBack={() => setCourseLinkOpen(false)}
          />
        </Suspense>
      )}

      {/* v2 5탭 하단 내비게이션 (오늘 · 학습 · 수업 · 캠퍼스 · 나) */}
      <BottomNav
        activeTab={MAIN_TO_V2_TAB[activeTab]}
        onSelect={tab => pressTab(V2_TO_MAIN_TAB[tab])}
        badges={{ learn: dueSoonCount, campus: unreadSchoolCount }}
      />

      {/* 홈에서 첫 번째 뒤로가기 → "한 번 더 누르면 종료" (하단 탭 바로 위) */}
      <ExitHint />
    </div>
  );
};
