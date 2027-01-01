import { useState, useRef, useCallback } from 'react';
import { UserConfig, AppStateData, AssignmentItem, LectureItem, NoticeItem, Course, TodoListResult } from '../types';
import { LmsAuthService, isCredentialsError } from '../services/lmsAuth';
import { LmsScraperService } from '../services/lmsScraper';
import { NotificationService, sanitizeDiscordText } from '../services/notifications';
import { sortAssignments, sortLectures, sortNotices } from '../utils/lmsSort';
import {
  getBackgroundSchoolSeen,
  refreshReminders,
  saveLmsSession,
} from '../services/backgroundSync';
import { claimNewItems, claimSchoolNotices, loadBaselines, loadSeen, loadWorkerSchoolNotified, recordSeen, type LedgerTarget } from '../services/ledgerStore';
import { newItemChecker, SEEN_KINDS } from '../db/repos/ledger';
import { noticeReason } from '../utils/noticeReason';
import { isSameNoticeTitle } from '../utils/noticeMatch';
import { syncHomepage } from '../services/homepageScraper';
import { followedSources, sourceName } from '../data/schoolSources';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { debugLog } from '../services/debugLog';
import { canRelogin, SyncPausedError } from '../services/sessionGuard';
import { isPortalNotice, shadowWriteLmsSync, shadowWriteNoticeDetails } from '../sync/lmsShadow';
import { accountScopeFor, normalizeUserId } from '../db/types';

/** 저장해 두는 "이미 본 항목" ID 상한. 현재 목록에 있는 항목은 항상 남기고 오래된 것부터 정리 */
const MAX_SEEN_KEYS = 3000;

export function mergeSeenKeys(prev: string[], current: string[]): string[] {
  const currentSet = new Set(current);
  const older = prev.filter(k => !currentSet.has(k));
  const room = MAX_SEEN_KEYS - currentSet.size;
  return [...(room > 0 ? older.slice(-room) : []), ...currentSet];
}

const isSessionExpiredError = (e: any): boolean =>
  !!(e?.message?.includes('세션 만료') || e?.message?.includes('로그인이 필요합니다'));

const LEGACY_REMINDERS_CLEARED_KEY = 'hs_legacy_reminders_cleared';

/**
 * 마감 하루 전·3시간 전 알림 갱신 (과제·퀴즈·온라인 강의, 알림을 켠 학교 일정).
 * 네이티브(DeadlineReminders)가 계정 DB의 v_agenda를 읽어 화면이 꺼져 있어도 울리는 알람으로 예약한다.
 * 목록을 넘기지 않으므로 rc_todo·rc_event·us_alert_override에 쓴 **뒤에** 부를 것.
 * checkedAt: 방금 동기화로 받아 온 목록일 때만 넘김 (홈 화면 위젯의 확인 시각). 다시 예약만 할 때는 생략
 */
export async function refreshDeadlineReminders(cfg: UserConfig, checkedAt?: number): Promise<void> {
  await refreshReminders({
    enabled: cfg.pushNotificationsEnabled !== false,
    dayBefore: cfg.ddayReminderEnabled !== false,
    threeHours: cfg.threeHourReminderEnabled !== false,
    checkedAt,
  });
  // 1.2.0까지는 알림 라이브러리로 예약했음(화면이 꺼져 있으면 늦게 울림) → 남아 있는 예약을 한 번 지움
  if (Capacitor.isNativePlatform() && !localStorage.getItem(LEGACY_REMINDERS_CLEARED_KEY)) {
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length > 0) {
      await LocalNotifications.cancel({ notifications: pending.notifications.map(n => ({ id: n.id })) });
    }
    localStorage.setItem(LEGACY_REMINDERS_CLEARED_KEY, '1');
  }
}

export type TabType = import('../utils/navHistory').MainTab;

export interface SyncOptions {
  silent?: boolean;
  forceLogin?: boolean;
  /** 소식 > 학교 공지·일정에서 새로고침: LMS 완료 문구 대신 홈페이지를 받은 뒤 학교 쪽 문구를 띄움 */
  schoolView?: boolean;
  /** 학교 소식·학사일정을 기한과 관계없이 다시 받음 ('지금 동기화') */
  forceHomepage?: boolean;
  /** 학교 소식·학사일정은 기다리지 않고 돌아오므로, 다 받은 시점과 성공 여부가 필요하면 여기서 받음 (LMS가 실패하면 불리지 않음) */
  onHomepage?: (task: Promise<boolean>) => void;
  /** 완료 문구를 띄우지 않음 (부른 쪽이 전체 결과를 한 번에 알림) */
  quietDone?: boolean;
}

export function useLmsSync(
  config: UserConfig | null,
  /** 화면 상태의 최신 값. App과 같은 것을 써야 동시에 끝난 동기화가 서로의 결과를 지우지 않음 */
  stateRef: React.MutableRefObject<AppStateData>,
  setState: React.Dispatch<React.SetStateAction<AppStateData>>,
  setConfig: React.Dispatch<React.SetStateAction<UserConfig | null>>,
  setActiveTab: (tab: TabType) => void,
  showToast: (msg: string) => void,
  onCredentialsRejected: (cfg: UserConfig) => void,
  getAuthSnapshot?: () => { userId: string; loggedIn: boolean; epoch: number }
): {
  isSyncing: boolean;
  /** 새 목록을 화면에 반영했으면 true (학교 공지·학사일정은 기다리지 않음 → onHomepage) */
  performSync: (userCfg?: UserConfig, curState?: AppStateData, options?: SyncOptions) => Promise<boolean>;
} {
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  // 진행 중인 동기화 수. 조용한(자동) 동기화는 이미 진행 중이면 건너뜀: 겹치면 같은 요청을 두 번 보내고,
  // 세션이 끊긴 경우 SSO 로그인을 두 번 해서 먼저 만든 세션이 끊김("다른 PC 로그인" 오탐)
  const activeSyncsRef = useRef(0);
  const bodyTaskRef = useRef<number>(0);

  const configRef = useRef(config);
  configRef.current = config;
  const getAuthSnapshotRef = useRef(getAuthSnapshot);
  getAuthSnapshotRef.current = getAuthSnapshot;

  /** 받았으면 true (기한 전이라 받지 않은 것 포함). 홈페이지 갱신 → 상태 저장, 학사·장학 새 글 알림. 학사일정이 바뀌면 App이 rc_event에 쓴 뒤 마감 알림을 다시 예약함 */
  const refreshHomepage = useCallback(
    async (cfg: UserConfig, isCurrent?: () => boolean, ledger?: LedgerTarget, force = false): Promise<boolean> => {
      const prevHp = stateRef.current.homepage;
      const { data, newNotices, changed } = await syncHomepage(prevHp, new Date(), force, followedSources(cfg.schoolBoardAlerts, cfg.schoolBoardSubscribed));
      if (isCurrent && !isCurrent()) return true;
      if (!changed) return !force;
      const next: AppStateData = { ...stateRef.current, homepage: data };
      stateRef.current = next;
      setState(next); // DB(rc_school_notice·rc_event)에는 App의 학교 공지·일정 효과가 씀

      // 학교 게시판 새 글: 학생이 소식 > 학교 공지에서 종을 켠 게시판만 (기본 모두 꺼짐)
      // 앱이 꺼져 있던 사이 워커가 이미 알린 글(lg_school_baseline.worker_notified_no 이하)은 다시 알리지 않고,
      // 동시 실행 경합은 lg_notification_log 선점으로 원자적 차단
      const latestCfg = configRef.current || cfg;
      const alertBoards = new Set(latestCfg.schoolBoardAlerts || []);
      let workerSeen: Record<string, number> = {};
      if (newNotices.length > 0) {
        // 네이티브에서는 getBackgroundSchoolSeen()이 레거시 1회 이관 + DB 조회를 한 번에 처리하므로 중복 조회하지 않음.
        // 웹 개발 환경(또는 네이티브 호출 실패)에서만 TS DB 조회를 사용
        if (Capacitor.isNativePlatform()) {
          workerSeen = await getBackgroundSchoolSeen();
        } else if (ledger) {
          workerSeen = (await loadWorkerSchoolNotified(ledger)) || {};
        }
      }
      if (isCurrent && !isCurrent()) return true;
      const candidates = newNotices.filter(n => alertBoards.has(n.boardId) && Number(n.artclNo) > (workerSeen[n.boardId] || 0));
      if (latestCfg.pushNotificationsEnabled === false || candidates.length === 0) return true;
      const toAlert = ledger
        ? await claimSchoolNotices(ledger, candidates, n => n.boardId, n => n.artclNo, 'app')
        : candidates;
      if (isCurrent && !isCurrent()) return true;
      if (toAlert.length > 3) {
        // 한꺼번에 많이 오면 한 번에 묶어 알림 → 학교 공지 목록
        NotificationService.sendLocalNotification(
          `🏫 학교 공지 새 글 ${toAlert.length}건`,
          `${toAlert[0].title} 외 ${toAlert.length - 1}건`,
          `hp_bundle_${toAlert.map(n => n.artclNo).join('_')}`,
          { open: 'news:school' }
        );
      } else {
        for (const n of toAlert) {
          const board = sourceName(n.boardId);
          NotificationService.sendLocalNotification(
            `🏫 [${board}] 새 글`,
            n.title,
            `hp_${n.boardId}_${n.artclNo}`,
            { open: 'news:school', itemId: `hp_${n.boardId}_${n.artclNo}` }
          );
        }
      }
      return true;
    },
    [setState]
  );

  const performSync = useCallback(async (userCfg?: UserConfig, curState?: AppStateData, options?: SyncOptions): Promise<boolean> => {
    const silent = options?.silent ?? false;
    const forceLogin = options?.forceLogin ?? false;

    const activeCfg = userCfg || configRef.current;
    const activeState = curState || stateRef.current;
    if (!activeCfg || !activeCfg.userId || !activeCfg.userPw) {
      if (!silent) {
        setActiveTab('home');
        showToast('로그인을 위해 아이디와 비밀번호를 먼저 입력해주세요.');
      }
      return false;
    }

    const syncUserId = activeCfg.userId;
    const syncUserNorm = normalizeUserId(syncUserId);
    const startEpoch = getAuthSnapshotRef.current?.().epoch;
    const isCurrentAccount = () => {
      const snap = getAuthSnapshotRef.current?.();
      if (snap) return snap.loggedIn && normalizeUserId(snap.userId) === syncUserNorm && snap.epoch === startEpoch;
      return normalizeUserId(configRef.current?.userId || '') === syncUserNorm && !!configRef.current?.userPw;
    };

    if (silent && activeSyncsRef.current > 0) {
      debugLog('sync', '이미 동기화 중 → 자동 동기화 건너뜀');
      return false;
    }
    activeSyncsRef.current++;
    setIsSyncing(true);
    const syncStartedAt = Date.now();
    debugLog('sync', 'LMS 동기화 시작', { silent, forceLogin });
    try {
      // 세션이 무효일 때만 SSO 재로그인. 다른 곳(PC) 로그인이 의심되면 재로그인하지 않음(PC 세션 보호)
      const reloginGuard = { enabled: activeCfg.protectPcSession !== false, interactive: !silent };
      const sessionState = forceLogin ? 'invalid' : await LmsAuthService.checkSession();
      // 네트워크 오류(error)로 세션 상태를 모르면 로그인하지 않고 바로 조회한다.
      // 세션이 살아 있는데 SSO 로그인을 하면 PC 세션을 끊으므로, 끊긴 게 확인될 때(아래 조회 실패)만 판단
      if (sessionState === 'invalid') {
        if (!forceLogin && !(await canRelogin(reloginGuard))) throw new SyncPausedError();
        if (!silent) showToast('LMS 서버 로그인 중...');
        await LmsAuthService.login(activeCfg.userId, activeCfg.userPw, true);
      }

      // 1. 과목 목록, 포털 공지사항, 통합 할일(과제/인강/퀴즈/공지)을 단일 라운드트립으로 병렬 고속 호출
      let courses: Course[];
      let portalNotices: NoticeItem[];
      let todoData: TodoListResult | null;
      // 포털 공지 조회 실패 여부 (화면 동작은 그대로 빈 목록, DB 그림자 쓰기는 이전 행을 지우지 않으려고 구분)
      // 첫 시도와 재시도의 플래그를 분리해, 첫 시도의 늦은 실패가 재시도 성공을 덮어쓰지 않게 한다.
      let portalFailed = false;
      const fetchPortal = (label: string) => {
        const state = { failed: false };
        const promise = LmsScraperService.getPortalNotices().catch(e => {
          console.warn(label, e);
          state.failed = true;
          return [] as NoticeItem[];
        });
        return { promise, state };
      };

      // 세션 만료는 재인증 분기로 넘기고, 그 외 할일 조회 실패는 null(이전 데이터 유지)로 처리
      let todoFetchedAt = Date.now();
      const fetchTodo = () => {
        todoFetchedAt = Date.now();
        return LmsScraperService.getTodoList('all', [], { checkComplete: true }).catch(e => {
          if (isSessionExpiredError(e)) throw e;
          console.warn('Failed to fetch todo list', e);
          return null;
        });
      };

      try {
        const portal1 = fetchPortal('Failed to fetch portal notices');
        [courses, portalNotices, todoData] = await Promise.all([
          LmsScraperService.getCourses(),
          portal1.promise,
          fetchTodo(),
        ]);
        portalFailed = portal1.state.failed;
      } catch (fetchErr: any) {
        if (isSessionExpiredError(fetchErr)) {
          debugLog('sync', '조회 중 세션 만료 감지 → 재인증 후 재시도');
          // 방금 확인한 세션이 조회 중 끊김 → 다른 곳 로그인 가능성이 높으므로 재로그인 전에 확인
          LmsAuthService.invalidateSession();
          if (!(await canRelogin(reloginGuard))) throw new SyncPausedError();
          await LmsAuthService.login(activeCfg.userId, activeCfg.userPw, true);
          const portal2 = fetchPortal('Failed to fetch portal notices retry');
          [courses, portalNotices, todoData] = await Promise.all([
            LmsScraperService.getCourses(),
            portal2.promise,
            fetchTodo(),
          ]);
          portalFailed = portal2.state.failed;
        } else {
          throw fetchErr;
        }
      }

      if (!isCurrentAccount()) return false;

      // 할일 조회 실패 시 빈 목록으로 덮어쓰지 않고 이전 과제/강의/과목 공지를 유지
      const todoFailed = todoData === null;
      if (todoFailed) debugLog('sync', '할일(doTodoList) 조회 실패 → 이전 과제/강의 유지');
      const todo: TodoListResult = todoData ?? {
        assignments: [],
        lectures: [],
        quizzes: [],
        notices: [],
        materials: [],
      };
      // 자료실: 조회 실패 시 이전 목록 유지
      const allMaterials = todoFailed ? activeState.materials || [] : todo.materials || [];

      // 과목 공식 명칭 맵 생성 및 수집된 데이터에 공식 과목명 정합성 부여
      const courseMap = new Map<string, string>();
      for (const c of courses) {
        if (c.course_id && c.course_nm) {
          courseMap.set(c.course_id, c.course_nm);
        }
      }
      for (const item of [...todo.assignments, ...todo.quizzes, ...todo.lectures, ...todo.notices, ...(todo.materials || [])]) {
        const canonicalNm = courseMap.get(item.courseId);
        if (canonicalNm) {
          item.courseNm = canonicalNm;
        }
      }

      // 기존 캐시된 과제 및 공지사항 맵 (제출 완료 상태 및 이미 받은 본문 보존)
      const cachedAssignmentMap = new Map<string, AssignmentItem>();
      for (const a of activeState.assignments || []) {
        if (a.id) cachedAssignmentMap.set(a.id, a);
      }

      const cachedNoticeMap = new Map<string, NoticeItem>();
      for (const n of activeState.notices || []) {
        if (n.id) cachedNoticeMap.set(n.id, n);
      }

      // 2. Map을 사용하여 과제, 퀴즈, 강의, 공지의 중복 완벽 제거 (Deduplication)
      const assignmentMap = new Map<string, AssignmentItem>();
      const lectureMap = new Map<string, LectureItem>();
      const noticeMap = new Map<string, NoticeItem>();

      // 과제(tab5) 및 퀴즈/시험(tab7, tab8) 통합 적재
      for (const item of [...todo.assignments, ...todo.quizzes]) {
        if (!assignmentMap.has(item.id)) {
          const cached = cachedAssignmentMap.get(item.id);
          // 완료 목록을 받지 못했을 때만 이전에 확인한 제출 완료를 보존 (받았으면 서버 값이 맞음)
          if (cached?.isSubmitted && !todo.completeChecked) {
            assignmentMap.set(item.id, {
              ...item,
              isSubmitted: true,
              statusInfo: '제출완료',
              badgeType: 'done',
              ddayBadgeText: '제출완료',
              timeLeftText: '제출완료됨',
            });
          } else {
            assignmentMap.set(item.id, item);
          }
        }
      }

      // 온라인 동영상 강의(tab2) 적재
      for (const l of todo.lectures) {
        if (!lectureMap.has(l.id)) {
          lectureMap.set(l.id, l);
        }
      }

      // 포털 전체 공지사항 (이러닝 긴급 공지, CTL 공지 등) 먼저 통합
      for (const pn of portalNotices) {
        if (!noticeMap.has(pn.id)) {
          const cached = cachedNoticeMap.get(pn.id);
          if (cached && (cached.fullBody || cached.noTextBody)) {
            noticeMap.set(pn.id, {
              ...pn,
              author: cached.author || pn.author,
              dateStr: cached.dateStr || pn.dateStr,
              fullBody: cached.fullBody || pn.fullBody,
              ...(cached.noTextBody ? { noTextBody: true } : {}),
              summaryLines: cached.summaryLines || pn.summaryLines,
              attachments: cached.attachments?.length ? cached.attachments : pn.attachments,
            });
          } else {
            noticeMap.set(pn.id, pn);
          }
        }
      }

      // doTodoList에서 수집된 과목별 공지사항(tab9) 통합
      for (const cn of todo.notices) {
        if (!noticeMap.has(cn.id)) {
          const cached = cachedNoticeMap.get(cn.id);
          if (cached && (cached.fullBody || cached.noTextBody)) {
            noticeMap.set(cn.id, {
              ...cn,
              author: cached.author || cn.author,
              dateStr: cached.dateStr || cn.dateStr,
              fullBody: cached.fullBody || cn.fullBody,
              ...(cached.noTextBody ? { noTextBody: true } : {}),
              summaryLines: cached.summaryLines || cn.summaryLines,
              attachments: cached.attachments?.length ? cached.attachments : cn.attachments,
            });
          } else {
            noticeMap.set(cn.id, cn);
          }
        }
      }

      if (todoFailed) {
        for (const a of activeState.assignments || []) {
          if (!assignmentMap.has(a.id)) assignmentMap.set(a.id, a);
        }
        for (const l of activeState.lectures || []) {
          if (!lectureMap.has(l.id)) lectureMap.set(l.id, l);
        }
        for (const n of activeState.notices || []) {
          if (!noticeMap.has(n.id)) noticeMap.set(n.id, n);
        }
      } else if (portalFailed) {
        // 포털 공지만 못 받음: 이전 포털 공지를 화면에 남김 (DB도 지우지 않음)
        for (const n of activeState.notices || []) {
          if (isPortalNotice(n) && !noticeMap.has(n.id)) noticeMap.set(n.id, n);
        }
      }

      const allAssignments = Array.from(assignmentMap.values());
      const allLectures = Array.from(lectureMap.values());
      const allNotices = Array.from(noticeMap.values());

      // 정렬: DB에서 되살릴 때(readLmsSnapshot)와 같은 규칙 (utils/lmsSort)
      const nowMs = Date.now();
      sortAssignments(allAssignments, nowMs);
      sortLectures(allLectures, nowMs);
      sortNotices(allNotices);

      // 3. 새 아이템 감지 및 알림 발송
      // 백그라운드 워커가 이미 알린 항목은 포그라운드에서 다시 알리지 않음
      // 장부(lg_seen)가 기준이고, DB를 못 쓰면 이번 실행에서 본 것(seenItemKeys)만으로 판단
      const ledger: LedgerTarget = { scope: accountScopeFor(syncUserId), isCurrent: isCurrentAccount };
      const lmsKinds = [SEEN_KINDS.todo, SEEN_KINDS.notice];
      const [ledgerSeen, baselines] = await Promise.all([loadSeen(ledger, lmsKinds), loadBaselines(ledger, lmsKinds)]);
      if (!isCurrentAccount()) return false;
      const prevKeys = new Set([...(activeState.seenItemKeys || []), ...ledgerSeen]);
      const isNewItem = newItemChecker(prevKeys, baselines);
      const newKeys: string[] = [];
      // 휴대폰 알림은 모아서 보냄: 한 건이면 그 항목, 여러 건이면 묶음 알림 하나 (docs/archive/v2-ui/ia-redesign.md 4.2)
      const pushAssignments: AssignmentItem[] = [];
      const pushNotices: NoticeItem[] = [];

      for (const a of allAssignments) {
        newKeys.push(a.id);
        // 전체 목록에는 마감이 지난 미제출 항목도 있다: 확인이 멈춘 사이 끝난 과제를 '새 과제'로 알리지 않음
        const pastDue = !!a.deadlineDate && new Date(a.deadlineDate).getTime() <= nowMs;
        // 새 과제 알림 설정이 기준, 휴대폰 푸시는 푸시 알림 설정까지 켜져 있을 때만
        if (isNewItem(a.id) && !a.isSubmitted && !pastDue && activeCfg.newAssignmentAlert !== false) {
          if (activeCfg.pushNotificationsEnabled !== false) pushAssignments.push(a);
          if (activeCfg.discordWebhookUrl) {
            NotificationService.sendDiscordWebhook(
              activeCfg.discordWebhookUrl,
              `🔔 **[${a.courseNm}] 새 과제 등록!**\n**${a.title}**\n↳ 기한: ${a.deadlineStr}`
            );
          }
        }
      }

      for (const n of allNotices) {
        newKeys.push(n.id);
        if (isNewItem(n.id) && activeCfg.newNoticeAlert !== false) {
          if (activeCfg.pushNotificationsEnabled !== false) pushNotices.push(n);
          if (activeCfg.discordWebhookUrl) {
            const safeCourse = sanitizeDiscordText(n.courseNm);
            const safeTitle = sanitizeDiscordText(n.title);
            const prefix = noticeReason(n) ? `🚨 **[${noticeReason(n)}]** ` : '📢 ';
            NotificationService.sendDiscordWebhook(
              activeCfg.discordWebhookUrl,
              `${prefix}**[${safeCourse}] 새 공지사항!**\n**${safeTitle}**`
            );
          }
        }
      }

      // 보내기 직전에 발송 장부를 선점: 그 사이 워커가 먼저 알린 항목은 빠진다. 화면 갱신을 늦추지 않게 기다리지 않음
      const sendPushes = async () => {
        const [toPush, toPushNotices] = await Promise.all([
          claimNewItems(ledger, SEEN_KINDS.todo, pushAssignments, a => a.id, 'app'),
          claimNewItems(ledger, SEEN_KINDS.notice, pushNotices, n => n.id, 'app'),
        ]);
        // 장부 선점(네이티브 브리지 왕복) 사이에 로그아웃·계정 전환이 있었으면 발송하지 않음
        if (!isCurrentAccount()) return;
        if (toPush.length === 1) {
          const a = toPush[0];
          NotificationService.sendLocalNotification(`📝 [${a.courseNm}] 새 과제 등록!`, `${a.title}\n기한: ${a.deadlineStr}`, a.id, {
            open: 'todo:assignments',
            itemId: a.id,
          });
        } else if (toPush.length > 1) {
          NotificationService.sendLocalNotification(
            `📝 LMS 새 과제·퀴즈 ${toPush.length}건 등록!`,
            `${toPush[0].title} 외 ${toPush.length - 1}건`,
            `bundle_${toPush.map(a => a.id).join('|')}`,
            { open: 'todo:assignments' } // 과제·퀴즈만 (백그라운드 워커와 같게)
          );
        }
        if (toPushNotices.length === 1) {
          const n = toPushNotices[0];
          NotificationService.sendLocalNotification(
            `${noticeReason(n) ? `[${noticeReason(n)}] ` : '📢 '}${n.courseNm} 새 공지`,
            n.title,
            n.id,
            { open: 'news:notices', itemId: n.id }
          );
        } else if (toPushNotices.length > 1) {
          NotificationService.sendLocalNotification(
            `📢 LMS 새 공지 ${toPushNotices.length}건`,
            `${toPushNotices[0].title} 외 ${toPushNotices.length - 1}건`,
            `bundle_${toPushNotices.map(n => n.id).join('|')}`,
            { open: 'news:notices' }
          );
        }
      };
      // 본 것으로 기록 → 워커가 다시 알리지 않음. 할 일 목록을 못 받았거나 백그라운드 동기화가 꺼져 있으면 기준 목록으로 표시하지 않는다
      // (다음에 워커가 과목 공지·할 일 전체를 새것으로 보지 않게, 꺼져 있다 다시 켠 첫 회차도 시딩부터 하도록)
      // 온라인 강의는 적지 않는다: 받은 목록에 아직 열리지 않은 강의가 섞여 있어, 열린 강의만 보는 워커가 따로 기록하고 알림 (SEEN_KINDS.lecture)
      sendPushes()
        .catch(e => console.warn('New item notification failed', e))
        .then(() => {
          const cfgNow = configRef.current || activeCfg;
          const seedWorker = !todoFailed && cfgNow.backgroundSyncEnabled !== false && cfgNow.pushNotificationsEnabled !== false;
          return Promise.all([
            recordSeen(ledger, SEEN_KINDS.todo, allAssignments.map(a => a.id), seedWorker, !todoFailed),
            recordSeen(ledger, SEEN_KINDS.notice, allNotices.map(n => n.id), seedWorker, !todoFailed),
          ]);
        });

      const now = new Date();
      const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

      // 동기화 도중 사용자가 읽음 처리한 내용이 덮어써지지 않도록 최신 상태 기준으로 유지 (DB us_read 정책과 일치: 일시 실패·재출현 시에도 읽음 보존)
      const latestReadIds = stateRef.current.readNoticeIds ?? activeState.readNoticeIds ?? [];
      // 학사·홈페이지 동기화가 이 동기화 도중 끝났으면 그 결과를 시작 때 값으로 덮지 않게 최신 값을 씀
      const latest = stateRef.current;
      const updatedState: AppStateData = {
        ...activeState,
        academicData: latest.academicData ?? activeState.academicData,
        notifiedPeriodIds: latest.notifiedPeriodIds ?? activeState.notifiedPeriodIds,
        seenProgramIds: latest.seenProgramIds ?? activeState.seenProgramIds,
        homepage: latest.homepage ?? activeState.homepage,
        readNoticeIds: latestReadIds,
        schoolReads: latest.schoolReads ?? activeState.schoolReads,
        schoolReadFrom: latest.schoolReadFrom ?? activeState.schoolReadFrom,
        materials: allMaterials,
        profile: {
          ...(activeState.profile || {}),
          name: LmsAuthService.getUserName() || activeState.profile?.name || '',
          studentNo: LmsAuthService.getUserNo() || activeState.profile?.studentNo || activeCfg.userId,
          dept: LmsAuthService.getDeptName() || activeState.profile?.dept || '',
        },
        lastSyncTime: timeStr,
        lastSyncAt: now.getTime(),
        courses,
        assignments: allAssignments,
        lectures: allLectures,
        notices: allNotices,
        seenItemKeys: mergeSeenKeys(activeState.seenItemKeys || [], newKeys),
      };

      // 화면에 즉시 렌더링 (체감 속도 1~2초 달성)
      setState(updatedState);
      stateRef.current = updatedState;
      if (!silent && !options?.schoolView && !options?.quietDone) showToast('LMS 과제 및 강의 동기화 완료!');

      debugLog('sync', 'LMS 동기화 완료', {
        ms: Date.now() - syncStartedAt,
        courses: courses.length,
        assignments: allAssignments.length,
        lectures: allLectures.length,
        notices: allNotices.length,
        portalNotices: portalNotices.length,
        newItems: newKeys.filter(k => !prevKeys.has(k)).length,
      });

      // 계정 DB(rc_*)에 기록: 앱을 다시 켜면 여기서 되살린다. 화면은 이미 갱신했으므로 기다리지 않음
      // 출처별로 따로: 조회에 실패한 출처는 DB의 이전 행을 지우지 않고 실패만 기록
      const portalIdSet = new Set(portalNotices.map(n => n.id));
      const shadowWritePromise = shadowWriteLmsSync(
        syncUserId,
        {
          courses,
          coursesOk: true,
          portalNotices: portalNotices.map(n => noticeMap.get(n.id) || n),
          portalOk: !portalFailed,
          assignments: allAssignments,
          lectures: allLectures,
          todoNotices: todo.notices.filter(n => !portalIdSet.has(n.id)).map(n => noticeMap.get(n.id) || n),
          materials: allMaterials,
          todoOk: !todoFailed,
          submittedKnown: !!todo.completeChecked,
          todoFetchedAt,
        },
        { isCurrent: isCurrentAccount }
      )
        .then(r => debugLog('db', 'LMS DB 기록', r))
        .catch(e => debugLog('db', 'LMS DB 기록 실패', { error: e?.name || 'error' }));

      // 세션 쿠키 사본 갱신 + 마감 예약 알림 갱신 (UI 차단 없음)
      if (!isCurrentAccount()) return true;
      const latestCfg = configRef.current || activeCfg;
      saveLmsSession();
      // 알람·위젯은 계정 DB를 읽으므로 그림자 쓰기가 끝난 뒤에 (실패했어도 이전 DB 내용으로 다시 예약)
      shadowWritePromise
        .then(() => (isCurrentAccount() ? refreshDeadlineReminders(configRef.current || latestCfg, todoFailed ? undefined : now.getTime()) : undefined))
        .catch(e => console.warn('Reminder sync failed', e));

      // 홈페이지 학사일정·게시판 공지 (로그인 불필요, 기한이 지난 것만 요청). 실패해도 LMS 동기화와 무관
      // 소식 > 학교 공지·일정에서 새로고침했으면 홈페이지까지 받은 뒤 학교 쪽 완료 문구
      const homepageTask = refreshHomepage(latestCfg, isCurrentAccount, ledger, options?.forceHomepage)
        .then(ok => {
          if (isCurrentAccount() && !silent && options?.schoolView) showToast('학교 공지·일정 새로고침 완료!');
          return ok;
        })
        .catch(e => {
          console.warn('Homepage sync failed', e);
          return false;
        });
      options?.onHomepage?.(homepageTask);

      // 4. 최근 공지 본문을 미리 받아 둠: 목록 미리보기와 바로 열기용 (화면을 기다리게 하지 않음)
      const taskId = ++bodyTaskRef.current;

      const missingBodies = allNotices.filter(
        n => n.boardNo && n.boardItemNo && !n.noTextBody && (!n.fullBody || n.fullBody === n.title)
      ).slice(0, 5); // 최근 5건만

      if (missingBodies.length > 0) {
        (async () => {
          const fetchedMap = new Map<string, NoticeItem>();
          for (const n of missingBodies) {
            if (bodyTaskRef.current !== taskId || !isCurrentAccount()) break;
            try {
              let detail;
              if (n.courseId === 'PORTAL_LMS' || n.boardNo === '14' || n.boardNo === '140') {
                detail = await LmsScraperService.getBoardItemDetail(
                  'PORTAL_LMS',
                  '',
                  n.boardNo!,
                  n.boardItemNo!
                );
              } else {
                const course = courses.find(c => c.course_id === n.courseId);
                if (!course) continue;

                detail = await LmsScraperService.getBoardItemDetail(
                  course.course_id,
                  course.class_no,
                  n.boardNo!,
                  n.boardItemNo!
                );
              }

              // 불변성 유지: 새 객체로 업데이트
              const updated: Partial<NoticeItem> = {};
              if (detail.title) updated.title = detail.title;
              if (detail.author) updated.author = detail.author;
              if (detail.date) updated.dateStr = detail.date;
              if (detail.body) updated.fullBody = detail.body;
              else if (isSameNoticeTitle(detail.title, n.title)) updated.noTextBody = true;
              if (detail.attachments.length > 0) updated.attachments = detail.attachments;
              if (detail.attachmentLinks.length > 0) updated.attachmentLinks = detail.attachmentLinks;

              // 원본 객체를 변이하지 않고 새 객체로 대체
              const merged = { ...n, ...updated };
              const idx = missingBodies.indexOf(n);
              if (idx >= 0) {
                missingBodies[idx] = merged;
              }
              fetchedMap.set(n.id, merged);
            } catch (err) {
              console.warn('Background notice body error', err);
            }
          }

          if (fetchedMap.size > 0 && bodyTaskRef.current === taskId && isCurrentAccount()) {
            // setState 업데이터 실행 시점에 의존하지 않도록 최신 상태에서 직접 계산 후 반영
            const base = stateRef.current;
            const finalNotices = base.notices.map(existing => fetchedMap.get(existing.id) || existing);
            const latestState = { ...base, notices: finalNotices };
            stateRef.current = latestState;
            setState(latestState);
            // 본문을 받은 공지만 DB에도 (목록에 있는 공지만 갱신, 목록 그림자 쓰기 이후 실행)
            const done = finalNotices.filter(x => fetchedMap.has(x.id));
            shadowWritePromise.finally(() => {
              shadowWriteNoticeDetails(syncUserId, done, { isCurrent: isCurrentAccount }).catch(e =>
                debugLog('db', '공지 상세 그림자 쓰기 실패', { error: e?.name || 'error' })
              );
            });
          }
        })();
      }
      return true;
    } catch (e: any) {
      if (e instanceof SyncPausedError) {
        debugLog('sync', '다른 곳 로그인 의심 → 재로그인 없이 동기화 중단', { silent });
        if (!silent) showToast('다시 로그인하지 않았어요. 동기화가 멈춘 상태예요.');
        return false;
      }
      debugLog('sync', 'LMS 동기화 실패', { error: e?.message || String(e), ms: Date.now() - syncStartedAt });
      console.error('Sync failed', e);
      if (isCredentialsError(e)) {
        if (!isCurrentAccount()) return false;
        // 저장된 비밀번호로 더 시도하지 않도록(포털 계정 잠김 방지) 로그인 화면으로 돌려보냄
        onCredentialsRejected(activeCfg);
      } else {
        if (!silent && isCurrentAccount()) {
          showToast(e.message || 'LMS 동기화에 실패했습니다.');
        }
      }
      return false;
    } finally {
      activeSyncsRef.current--;
      setIsSyncing(activeSyncsRef.current > 0);
    }
  }, [setIsSyncing, setState, setConfig, setActiveTab, showToast, onCredentialsRejected, refreshHomepage]);

  return { isSyncing, performSync };
}

