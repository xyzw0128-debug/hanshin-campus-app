import { Capacitor, registerPlugin } from '@capacitor/core';

/** 알림·위젯으로 열린 화면. target 예: "todo:assignments", "news:notices", "home" (utils/navHistory.ts의 resolveOpenTarget) */
export interface OpenTarget {
  target?: string;
  itemId?: string;
}

export interface SystemStatus {
  /** 이 앱의 알림 권한 */
  notificationsEnabled: boolean;
  /** 배터리 최적화에서 제외됨 (백그라운드 확인이 절전 기능에 멈추지 않음) */
  ignoringBatteryOptimizations: boolean;
  /** 정확한 알람 허용 (Android 12+, 마감 알림이 제시간에) */
  exactAlarmsAllowed: boolean;
  manufacturer: string;
}

interface AppShellPluginInterface {
  setBackState(options: { canGoBack: boolean }): Promise<void>;
  setWindowTheme(options: { dark: boolean }): Promise<void>;
  armExit(): Promise<void>;
  consumeOpenTarget(): Promise<OpenTarget>;
  getSystemStatus(): Promise<SystemStatus>;
  openBatterySettings(): Promise<void>;
  setCourseColors(options: { colors: Record<string, number> }): Promise<void>;
  pinWidget(): Promise<{ supported: boolean }>;
  openExactAlarmSettings(): Promise<void>;
  openNotificationSettings(): Promise<void>;
  addCalendarEvent(options: { title: string; description: string; beginMs: number; endMs: number }): Promise<void>;
}

const AppShell = registerPlugin<AppShellPluginInterface>('AppShell', {
  web: {
    async setBackState() {},
    async setWindowTheme() {},
    async armExit() {
      window.dispatchEvent(new Event('hsBackExitHint'));
    },
    async consumeOpenTarget() {
      return {};
    },
    async getSystemStatus() {
      return { notificationsEnabled: true, ignoringBatteryOptimizations: true, exactAlarmsAllowed: true, manufacturer: '' };
    },
    async openBatterySettings() {},
    async setCourseColors() {},
    async pinWidget() {
      return { supported: false };
    },
    async openExactAlarmSettings() {},
    async openNotificationSettings() {},
    async addCalendarEvent(options) {
      downloadIcs(options);
    },
  },
});

export const isNativeApp = () => Capacitor.isNativePlatform();

export async function setNativeBackState(canGoBack: boolean): Promise<void> {
  try {
    await AppShell.setBackState({ canGoBack });
  } catch {
    // 네이티브 플러그인이 없는 이전 빌드: 기본 뒤로가기 동작
  }
}

/** 웹 화면 바깥(가로에서 카메라 구멍 옆)의 창 배경을 앱 테마에 맞춤 */
export const setWindowTheme = (dark: boolean) => AppShell.setWindowTheme({ dark }).catch(() => undefined);

export async function armNativeExit(): Promise<void> {
  try {
    await AppShell.armExit();
  } catch {}
}

export async function consumeOpenTarget(): Promise<OpenTarget> {
  try {
    return (await AppShell.consumeOpenTarget()) || {};
  } catch {
    return {};
  }
}

export async function getSystemStatus(): Promise<SystemStatus | null> {
  if (!isNativeApp()) return null;
  try {
    return await AppShell.getSystemStatus();
  } catch {
    return null;
  }
}

export const openBatterySettings = () => AppShell.openBatterySettings().catch(() => undefined);
/** 홈 화면 위젯의 과목 색 (과목 이름 → 색 번호) */
export const setWidgetColors = (colors: Record<string, number>) => AppShell.setCourseColors({ colors }).catch(() => undefined);

/** 위젯 추가 확인 창. 런처가 지원하지 않으면 false */
export const pinWidget = () =>
  AppShell.pinWidget()
    .then(r => r.supported)
    .catch(() => false);

export const openExactAlarmSettings = () => AppShell.openExactAlarmSettings().catch(() => undefined);
export const openNotificationSettings = () => AppShell.openNotificationSettings().catch(() => undefined);

/**
 * 기기 캘린더에 마감 일정 추가 화면을 엶 (앱에서는 캘린더 앱, 웹에서는 .ics 파일).
 * 마감 시각으로 끝나는 1시간짜리 일정으로 만든다.
 */
export async function addDeadlineToCalendar(item: { title: string; courseNm: string; deadlineMs: number; deadlineStr?: string }) {
  const description = [item.courseNm, item.deadlineStr ? `기한: ${item.deadlineStr}` : '', '한신대 앱에서 추가']
    .filter(Boolean)
    .join('\n');
  await AppShell.addCalendarEvent({
    title: `[마감] ${item.title}`,
    description,
    beginMs: item.deadlineMs - 60 * 60 * 1000,
    endMs: item.deadlineMs,
  });
}

function downloadIcs(o: { title: string; description: string; beginMs: number; endMs: number }) {
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//hs-lms-notifier//KO',
    'BEGIN:VEVENT',
    `UID:${o.beginMs}-${Math.abs(hashCode(o.title))}@hs-lms-notifier`,
    `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(o.beginMs)}`,
    `DTEND:${stamp(o.endMs)}`,
    `SUMMARY:${esc(o.title)}`,
    `DESCRIPTION:${esc(o.description)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = 'deadline.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

const INTERNAL_HOST_RE = /^(?:localhost|.*\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[?::1\]?)$/i;

/**
 * 외부 브라우저로 열 수 있는 안전한 절대 URL만 허용 (M-1):
 * - http:/https: 프로토콜만 허용 (javascript:/data:/blob:/file:/intent:/content:/tel: 등 차단)
 * - Capacitor 앱 내부 오리진(localhost/loopback) 차단
 */
export function sanitizeExternalUrl(raw: string): string {
  const cleaned = String(raw || '').replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!cleaned) return '';
  try {
    const u = new URL(cleaned);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (!u.hostname || INTERNAL_HOST_RE.test(u.hostname)) return '';
    return u.href;
  } catch {
    return '';
  }
}

/** 외부 링크를 기기 브라우저로 엶 (단일 관문 스킴/호스트 검증 후 실행) */
export const openExternal = (url: string) => {
  const safe = sanitizeExternalUrl(url);
  if (!safe) return null;
  return window.open(safe, '_blank', 'noopener,noreferrer');
};
