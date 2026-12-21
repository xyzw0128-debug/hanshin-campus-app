import { registerPlugin } from '@capacitor/core';
import { isBackgroundCheckable, type SchoolSource } from '../data/schoolSources';

export interface BackgroundSyncStatus {
  lastSyncTime: string;
  lastStatus: string;
  enabled: boolean;
  intervalMinutes: number;
  /** 백그라운드 워커가 마지막으로 유효한 세션을 확인한 시각(epoch ms, 없으면 0) */
  sessionOkAt?: number;
  /** 백그라운드 워커가 "다른 PC 에서 로그인" 응답을 받은 시각(epoch ms, 없으면 0) */
  sessionKickedAt?: number;
  /** 백그라운드 워커가 "다른 PC" 응답 없이 세션 만료를 본 시각(epoch ms, 없으면 0) = 자연 만료 */
  sessionExpiredAt?: number;
}

export interface BackgroundSyncPluginInterface {
  configure(options: { enabled: boolean; intervalMinutes: number }): Promise<{
    success: boolean;
    enabled: boolean;
    intervalMinutes: number;
  }>;
  getStatus(): Promise<BackgroundSyncStatus>;
  saveSession(): Promise<{ saved: boolean }>;
  restoreSession(): Promise<{ restored: boolean; hasCookie?: boolean }>;
  clearSession(): Promise<void>;
  getSeenItems(): Promise<{ ids: string[] }>;
  markItemsSeen(options: { ids: string[] }): Promise<void>;
  getDebugLog(): Promise<{ enabled: boolean; debugBuild?: boolean; log: string }>;
  setReportLog(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  recordSessionKicked(): Promise<void>;
  clearDebugLog(): Promise<void>;
  shareText(options: { text: string; title?: string }): Promise<void>;
  setNotificationPrefs(options: { push: boolean; newItems: boolean; newNotices: boolean }): Promise<void>;
  setSchoolAlerts(options: { sources: NativeSchoolSource[]; lastSeen: Record<string, number> }): Promise<void>;
  getSchoolSeen(): Promise<{ seen: Record<string, number> }>;
  /** 로그인한 계정 해시(64자리) 또는 null(로그아웃). 워커·마감 알람·위젯이 이 계정 DB를 직접 읽는다 */
  setActiveAccount(options: { account: string | null }): Promise<void>;
  /** 마감 알림 설정 저장 + 계정 DB(v_agenda)대로 다시 예약. count: 예약한 알람 수 */
  refreshReminders(options: ReminderSettings): Promise<{ count: number }>;
}

/** 워커가 받아 볼 학교 새 글 출처 (data/schoolSources.ts SchoolSource 중 워커가 쓰는 칸) */
export interface NativeSchoolSource {
  id: string;
  name: string;
  kind: string;
  site?: string;
  bbs?: string;
  page?: string;
}

export interface ReminderSettings {
  enabled: boolean;
  dayBefore: boolean;
  threeHours: boolean;
  /** 방금 학교 서버에서 받아 온 목록이면 그 시각(ms): 위젯의 "14:30 확인" 표시 */
  checkedAt?: number;
}

/** 마감 알림 대상 (화면 계산용. 네이티브는 이 목록을 받지 않고 계정 DB의 v_agenda를 직접 읽는다) */
export interface ReminderItem {
  id: string;
  kind: 'assignment' | 'quiz' | 'lecture' | 'schedule'; // schedule: 홈페이지 학사일정 (신청·등록·납부 기간 마감)
  courseNm: string;
  title: string;
  deadlineStr: string;
  deadlineMs: number;
}

let webFallbackEnabled = true;
let webFallbackInterval = 30;

const BackgroundSyncPlugin = registerPlugin<BackgroundSyncPluginInterface>('BackgroundSync', {
  web: {
    async configure(options: { enabled: boolean; intervalMinutes: number }) {
      webFallbackEnabled = options.enabled;
      webFallbackInterval = options.intervalMinutes;
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem('hs_lms_bg_sync_enabled', String(options.enabled));
          window.localStorage.setItem('hs_lms_bg_sync_interval', String(options.intervalMinutes));
        }
      } catch {}
      return {
        success: true,
        enabled: options.enabled,
        intervalMinutes: options.intervalMinutes,
      };
    },
    async getStatus(): Promise<BackgroundSyncStatus> {
      let enabled = webFallbackEnabled;
      let intervalMinutes = webFallbackInterval;
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          const savedEnabled = window.localStorage.getItem('hs_lms_bg_sync_enabled');
          if (savedEnabled !== null) enabled = savedEnabled !== 'false';
          const savedInt = window.localStorage.getItem('hs_lms_bg_sync_interval');
          if (savedInt) intervalMinutes = parseInt(savedInt, 10);
        }
      } catch {}
      return {
        lastSyncTime: '웹 프리뷰 (백그라운드 미지원)',
        lastStatus: '정상 (웹 환경)',
        enabled,
        intervalMinutes,
      };
    },
    async saveSession() {
      return { saved: false };
    },
    async restoreSession() {
      return { restored: false, hasCookie: false };
    },
    async clearSession() {},
    async getSeenItems() {
      return { ids: [] };
    },
    async markItemsSeen() {},
    async getDebugLog() {
      // 웹 개발 서버(vite dev)는 디버그 빌드처럼 취급. 주소에 ?release=1을 붙이면 배포 앱 화면으로 미리보기
      const previewRelease = typeof location !== 'undefined' && /[?&]release=1\b/.test(location.search);
      const dev = (import.meta as any).env?.DEV === true && !previewRelease;
      return { enabled: dev, debugBuild: dev, log: '' };
    },
    async setReportLog(options: { enabled: boolean }) {
      return { enabled: options.enabled };
    },
    async recordSessionKicked() {},
    async clearDebugLog() {},
    async shareText() {
      throw new Error('share not supported on web');
    },
    async setNotificationPrefs() {},
    async setSchoolAlerts() {},
    async getSchoolSeen() {
      return { seen: {} };
    },
    async setActiveAccount() {},
    async refreshReminders() {
      return { count: 0 };
    },
  },
});

/**
 * Android WorkManager 백그라운드 동기화 설정 (활성화 여부 및 주기 분 단위)
 */
export async function configureBackgroundSync(
  enabled: boolean,
  intervalMinutes: number = 30
): Promise<boolean> {
  try {
    const res = await BackgroundSyncPlugin.configure({ enabled, intervalMinutes });
    return res?.success ?? true;
  } catch (e) {
    console.warn('Failed to configure background sync plugin', e);
    return false;
  }
}

/**
 * Android WorkManager 마지막 동기화 시간 및 상태 조회
 */
export async function getBackgroundSyncStatus(): Promise<BackgroundSyncStatus> {
  try {
    return await BackgroundSyncPlugin.getStatus();
  } catch (e) {
    console.warn('Failed to get background sync status from plugin', e);
    return {
      lastSyncTime: '동기화 이력 없음',
      lastStatus: '조회 실패',
      enabled: false,
      intervalMinutes: 30,
    };
  }
}

/**
 * 현재 LMS 세션 쿠키 사본을 네이티브에 보관 (Capacitor가 앱 종료 시 세션 쿠키를 지우므로 워커/재시작용)
 */
export async function saveLmsSession(): Promise<void> {
  try {
    await BackgroundSyncPlugin.saveSession();
  } catch (e) {
    console.warn('Failed to save LMS session cookie', e);
  }
}

/**
 * 앱 시작 시 보관된 LMS 세션 쿠키 복원 (유효하면 SSO 재로그인 없이 재사용하여 PC 세션 보호)
 * restored: 보관 사본에서 복원함 / hasCookie: 복원 여부와 관계없이 지금 세션 쿠키가 있음
 */
export async function restoreLmsSession(): Promise<{ restored: boolean; hasCookie: boolean }> {
  try {
    const res = await BackgroundSyncPlugin.restoreSession();
    const restored = res?.restored ?? false;
    return { restored, hasCookie: res?.hasCookie ?? restored };
  } catch (e) {
    console.warn('Failed to restore LMS session cookie', e);
    return { restored: false, hasCookie: false };
  }
}

/** 앱이 받은 "다른 PC 에서 로그인" 응답을 워커에도 기록 */
export async function recordSessionKicked(): Promise<void> {
  try {
    await BackgroundSyncPlugin.recordSessionKicked();
  } catch {
    // 웹 환경 등: 앱 쪽 기록(sessionGuard)만으로도 판단 가능
  }
}

export async function clearLmsSession(): Promise<void> {
  try {
    await BackgroundSyncPlugin.clearSession();
  } catch (e) {
    console.warn('Failed to clear LMS session cookie', e);
  }
}

/**
 * 백그라운드 워커가 이미 알림을 보낸 항목 ID 목록
 */
export async function getBackgroundSeenItems(): Promise<string[]> {
  try {
    const res = await BackgroundSyncPlugin.getSeenItems();
    return Array.isArray(res?.ids) ? res.ids : [];
  } catch (e) {
    console.warn('Failed to get background seen items', e);
    return [];
  }
}

/**
 * 포그라운드에서 확인한 항목 ID를 워커 알림 이력에 병합
 */
export async function markBackgroundItemsSeen(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    await BackgroundSyncPlugin.markItemsSeen({ ids });
  } catch (e) {
    console.warn('Failed to mark background items seen', e);
  }
}

/**
 * 앱 알림 설정을 백그라운드 워커에 전달 (워커는 앱 설정을 직접 읽지 못함)
 */
export async function syncNotificationPrefs(cfg: {
  pushNotificationsEnabled?: boolean;
  newAssignmentAlert?: boolean;
  newNoticeAlert?: boolean;
}): Promise<void> {
  try {
    await BackgroundSyncPlugin.setNotificationPrefs({
      push: cfg.pushNotificationsEnabled !== false,
      newItems: cfg.newAssignmentAlert !== false,
      newNotices: cfg.newNoticeAlert !== false,
    });
  } catch (e) {
    console.warn('Failed to sync notification prefs', e);
  }
}

/**
 * 학교 새 글 알림을 켠 출처(D3: 도서관(서울) 제외)와 앱이 본 글 번호를 워커에 전달.
 * 꺼져 있던 출처를 앱 기준 번호 없이 다시 켜면 워커가 재시딩 대상으로 표시해 옛 글 알림 폭탄을 막는다.
 */
export async function syncSchoolAlerts(sources: SchoolSource[], lastSeen: Record<string, number> | undefined): Promise<void> {
  const allowed = sources.filter(isBackgroundCheckable);
  const ids = new Set(allowed.map(s => s.id));
  try {
    await BackgroundSyncPlugin.setSchoolAlerts({
      sources: allowed.map(({ id, name, kind, site, bbs, page }) => ({ id, name, kind, site, bbs, page })),
      lastSeen: Object.fromEntries(Object.entries(lastSeen || {}).filter(([k, v]) => ids.has(k) && v > 0)),
    });
  } catch (e) {
    console.warn('Failed to sync school alerts', e);
  }
}

/** 워커가 이미 본(알린) 출처별 가장 큰 글 번호. 실패하면 빈 값 (앱이 그대로 알림) */
export async function getBackgroundSchoolSeen(): Promise<Record<string, number>> {
  try {
    const res = await BackgroundSyncPlugin.getSchoolSeen();
    return res?.seen && typeof res.seen === 'object' ? res.seen : {};
  } catch (e) {
    console.warn('Failed to get background school seen', e);
    return {};
  }
}

/**
 * 워커·마감 알람·위젯이 볼 계정을 바꿈. null이면 해제하고 알람을 모두 취소.
 * 로그아웃은 계정 DB를 지우기 전에 null로 부를 것 (그새 깨어난 알람·위젯이 지운 파일을 찾지 않게)
 */
export async function setActiveAccount(account: string | null): Promise<void> {
  try {
    await BackgroundSyncPlugin.setActiveAccount({ account });
  } catch (e) {
    console.warn('Failed to set active account', e);
  }
}

/** 계정 DB의 마감 목록대로 알람·위젯을 다시 맞춤. DB에 쓴 뒤에 부를 것 */
export async function refreshReminders(settings: ReminderSettings): Promise<void> {
  await BackgroundSyncPlugin.refreshReminders(settings);
}

export { BackgroundSyncPlugin };
