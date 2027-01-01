import { useSyncExternalStore } from 'react';
import { registerPlugin } from '@capacitor/core';
import { debugLog } from './debugLog';
import { isNativeApp, openExternal } from './appShell';
import type { UpdateInfo } from './updateCheck';
import type { UpdateActionKind, UpdatePhase, UpdateState } from '../utils/updateView';

/**
 * 앱 안 업데이트: 새 버전 APK를 받아 시스템 설치기로 넘긴다 (Java AppUpdatePlugin·AppUpdater).
 * 진행 상태는 하나뿐이라 홈 배너와 앱 정보가 같은 값을 본다.
 */
type InstallResult = Exclude<UpdatePhase, 'idle' | 'download' | 'install' | 'confirm'> | 'installed';

interface AppUpdatePluginInterface {
  canInstall(): Promise<{ allowed: boolean }>;
  openInstallPermission(): Promise<void>;
  install(options: { version: string; url: string; size: number; sha256: string }): Promise<{ status: InstallResult; manufacturer: string }>;
  addListener(
    event: 'updateState',
    cb: (e: { phase: 'download' | 'install' | 'confirm'; percent: number }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const AppUpdate = registerPlugin<AppUpdatePluginInterface>('AppUpdate');

/** 설치 허용 설정으로 보낸 버전. 기기에 따라 허용을 켜면 앱이 다시 시작되므로 메모리가 아니라 저장소에 둠 */
const WAITING_KEY = 'hs_update_waiting';
const WAITING_MS = 10 * 60 * 1000;

let state: UpdateState = { phase: 'idle', percent: 0, manufacturer: '' };
const listeners = new Set<() => void>();
/** 다시 누르면 이전 시도의 결과는 버림 */
let attempt = 0;
let listening = false;

function set(next: Partial<UpdateState>) {
  state = { ...state, ...next };
  listeners.forEach(l => l());
}

export const useUpdateState = (): UpdateState =>
  useSyncExternalStore(
    cb => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );

export const canUpdateInApp = (info: UpdateInfo) => isNativeApp() && !!info.apk;

async function startUpdate(info: UpdateInfo): Promise<void> {
  if (!info.apk || state.phase === 'download' || state.phase === 'install') return;
  const mine = ++attempt;
  set({ phase: 'download', percent: 0 });
  try {
    if (!listening) {
      listening = true;
      await AppUpdate.addListener('updateState', e => set({ phase: e.phase, percent: e.percent }));
    }
    const r = await AppUpdate.install({ version: info.version, ...info.apk });
    debugLog('update', `결과 ${r.status}`);
    if (mine !== attempt) return;
    set({ phase: r.status === 'installed' ? 'install' : r.status, manufacturer: r.manufacturer });
  } catch (e: any) {
    debugLog('update', '설치 실패', { message: e?.message });
    if (mine === attempt) set({ phase: 'failed' });
  }
}

async function openInstallPermission(info: UpdateInfo): Promise<void> {
  try {
    localStorage.setItem(WAITING_KEY, JSON.stringify({ version: info.version, at: Date.now() }));
    await AppUpdate.openInstallPermission();
  } catch {
    localStorage.removeItem(WAITING_KEY);
    openExternal(info.url);
  }
}

/** 설치 허용 설정에서 돌아왔을 때: 허용했으면 이어서 업데이트 */
export async function resumeUpdate(info: UpdateInfo): Promise<void> {
  if (!canUpdateInApp(info)) return;
  try {
    const waiting = JSON.parse(localStorage.getItem(WAITING_KEY) || 'null') as { version: string; at: number } | null;
    if (!waiting) return;
    if (waiting.version !== info.version || Date.now() - waiting.at > WAITING_MS) {
      localStorage.removeItem(WAITING_KEY);
      return;
    }
    if (!(await AppUpdate.canInstall()).allowed) return;
    localStorage.removeItem(WAITING_KEY);
    await startUpdate(info);
  } catch {
    // 이어서 하지 못하면 안내의 버튼으로 다시 시작
  }
}

/** 안내의 버튼을 눌렀을 때 */
export function runUpdateAction(kind: UpdateActionKind, info: UpdateInfo): void {
  if (kind === 'page' || !canUpdateInApp(info)) openExternal(info.url);
  else if (kind === 'permission') openInstallPermission(info);
  else startUpdate(info);
}
