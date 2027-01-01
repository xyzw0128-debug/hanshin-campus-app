import React from 'react';
import { openExternal, openNotificationSettings } from '../../services/appShell';
import { canUpdateInApp, runUpdateAction, useUpdateState } from '../../services/appUpdate';
import { CURRENT_VERSION, type UpdateInfo } from '../../services/updateCheck';
import { updateView } from '../../utils/updateView';
import { V2Icon } from './Icons';

export interface OperationalBannersProps {
  /** PC 세션 감지 자동 동기화 멈춤 여부 */
  syncPaused?: boolean;
  isSyncing?: boolean;
  onResumePcSync?: () => void;
  onDismissPcPause?: () => void;
  /** 새 버전 업데이트 정보 */
  updateInfo?: UpdateInfo | null;
  currentVersion?: string;
  onDismissUpdate?: () => void;
  /** 기기 알림 권한 꺼짐 안내 */
  notifyOff?: boolean;
  className?: string;
}

/**
 * 홈(오늘) 상단 운영 배너 3종:
 * 1) PC 세션 보호 경고 (재개 · 무시)
 * 2) 새 버전 업데이트 안내 (업데이트 · 바뀐 점 · 닫기)
 * 3) 기기 알림 꺼짐 안내 (켜기)
 */
export const OperationalBanners: React.FC<OperationalBannersProps> = ({
  syncPaused = false,
  isSyncing = false,
  onResumePcSync,
  onDismissPcPause,
  updateInfo,
  currentVersion = CURRENT_VERSION,
  onDismissUpdate,
  notifyOff = false,
  className = '',
}) => {
  const updateState = useUpdateState();
  if (!syncPaused && !updateInfo && !notifyOff) return null;
  const update = updateInfo && updateView(updateInfo.version, currentVersion, updateState, canUpdateInApp(updateInfo));

  return (
    <div className={`grid gap-1.5 mx-4 mt-1 mb-2 ${className}`}>
      {syncPaused && (
        <div
          role="status"
          className="flex items-center gap-2.5 pl-3 pr-2.5 py-2.5 rounded-surface bg-soon-soft text-ink"
        >
          <span className="w-8 h-8 rounded-[9px] bg-bg text-soon-ink grid place-items-center shrink-0">
            <V2Icon name="shield" size={18} />
          </span>
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <b className="text-[13.5px] font-bold leading-[1.35]">
              PC 로그인이 감지돼 자동 동기화를 멈췄어요
            </b>
            <span className="text-[12px] text-ink-2 leading-[1.4]">
              한신대 SSO는 다시 로그인하면 PC 세션이 끊길 수 있어 잠시 쉬고 있어요.
            </span>
          </div>
          <div className="flex flex-col gap-1 shrink-0 items-stretch">
            {onResumePcSync && (
              <button
                type="button"
                disabled={isSyncing}
                onClick={onResumePcSync}
                className="min-h-8 px-2.5 rounded-[8px] bg-bg text-soon-ink text-[12.5px] font-bold whitespace-nowrap disabled:opacity-50"
              >
                재개
              </button>
            )}
            {onDismissPcPause && (
              <button
                type="button"
                onClick={onDismissPcPause}
                className="min-h-7 px-2 rounded-[8px] text-ink-3 text-[12px] font-semibold whitespace-nowrap"
              >
                무시
              </button>
            )}
          </div>
        </div>
      )}

      {updateInfo && update && (
        <div
          role="status"
          className="flex items-center gap-2.5 pl-3 pr-2.5 py-2.5 rounded-surface bg-accent-soft text-ink"
        >
          <span className="w-8 h-8 rounded-[9px] bg-bg text-accent-ink grid place-items-center shrink-0">
            <V2Icon name="download" size={18} />
          </span>
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <b className="text-[13.5px] font-bold leading-[1.35]">
              {update.title}
            </b>
            <span className="text-[12px] text-ink-2 leading-[1.4]">
              {update.body}
            </span>
            {update.pageLink && (
              <button
                type="button"
                onClick={() => openExternal(updateInfo.url)}
                className="self-start min-h-7 text-[12px] font-semibold text-accent-ink"
              >
                {update.pageLink}
              </button>
            )}
          </div>
          <div className="flex flex-col gap-1 shrink-0 items-stretch">
            {update.action && (
              <button
                type="button"
                onClick={() => runUpdateAction(update.action!.kind, updateInfo)}
                className="min-h-8 px-2.5 rounded-[8px] bg-bg text-accent-ink text-[12.5px] font-bold whitespace-nowrap"
              >
                {update.action.label}
              </button>
            )}
            {onDismissUpdate && !update.busy && (
              <button
                type="button"
                onClick={onDismissUpdate}
                aria-label="업데이트 안내 닫기"
                className="min-h-7 px-2 rounded-[8px] text-ink-3 inline-flex items-center justify-center"
              >
                <V2Icon name="close" size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      {notifyOff && (
        <div
          role="status"
          className="flex items-center gap-2.5 pl-3 pr-2.5 py-2.5 rounded-surface bg-soon-soft text-ink"
        >
          <span className="w-8 h-8 rounded-[9px] bg-bg text-soon-ink grid place-items-center shrink-0">
            <V2Icon name="bellOff" size={18} />
          </span>
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <b className="text-[13.5px] font-bold leading-[1.35]">알림이 꺼져 있어요</b>
            <span className="text-[12px] text-ink-2 leading-[1.4]">
              마감 하루 전·3시간 전 알림을 보내려면 기기 알림 권한이 필요해요.
            </span>
          </div>
          <button
            type="button"
            onClick={() => openNotificationSettings()}
            className="min-h-8 px-3 rounded-[8px] bg-bg text-soon-ink text-[12.5px] font-bold whitespace-nowrap shrink-0"
          >
            켜기
          </button>
        </div>
      )}
    </div>
  );
};
