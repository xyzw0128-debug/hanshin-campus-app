import React, { useEffect, useRef, useState } from 'react';
import { SCHOOL_SOURCES } from '../data/schoolSources';
import { getSystemStatus, openBatterySettings, SystemStatus } from '../services/appShell';
import { NotificationService } from '../services/notifications';
import type { AppStateData, UserConfig } from '../types';
import { SwitchToggle, V2Icon } from './v2';

/** v2 온보딩 3단계: 알림 허용 → 배터리 최적화 제외 → 기본 알림 선택 */
export type SetupStep = 'notify' | 'battery' | 'alerts';
export interface SetupState {
  steps: SetupStep[];
  at: number;
}

/** 보여 줄 온보딩 단계. 이미 허용한 권한은 건너뛰고, 로그인 직후엔 기본 알림 확인 단계를 마지막에 둔다. */
export function setupSteps(
  status: SystemStatus | null,
  afterLogin: boolean,
  _hasTimetable = false,
): SetupStep[] {
  if (!status && !afterLogin) return [];
  return [
    !status?.notificationsEnabled && 'notify',
    !status?.ignoringBatteryOptimizations && 'battery',
    afterLogin && 'alerts',
  ].filter(Boolean) as SetupStep[];
}

export const SetupView: React.FC<{
  setup: SetupState;
  state: AppStateData;
  config?: UserConfig;
  onUpdateConfig?: (partial: Partial<UserConfig>) => void;
  /** 첫 동기화 상태 (하단 상태 칩 표시용, 온보딩 진행을 막지 않음) */
  sync: 'run' | 'done' | 'fail';
  academicLoading?: boolean;
  onLoadAcademic?: () => Promise<boolean>;
  onNext: () => void;
}> = ({ setup, state, config, onUpdateConfig, sync, onNext }) => {
  const step = setup.steps[setup.at];
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const nextRef = useRef(onNext);
  nextRef.current = onNext;

  useEffect(() => {
    getSystemStatus().then(setStatus);
  }, []);

  // 절전 제외 확인 창은 앱 위에 겹쳐 떠서 복귀 신호가 없음 → 허용되면 자동 다음 단계
  useEffect(() => {
    if (step !== 'battery') return;
    const t = window.setInterval(() => {
      getSystemStatus().then(s => {
        if (s?.ignoringBatteryOptimizations) {
          window.clearInterval(t);
          nextRef.current();
        }
      });
    }, 1500);
    return () => window.clearInterval(t);
  }, [step]);

  const baseSchoolIds = SCHOOL_SOURCES.filter(s => s.base).map(s => s.id);
  const baseSchoolSet = new Set(baseSchoolIds);
  const curAlerts = config?.schoolBoardAlerts || [];
  const schoolAlertOn = baseSchoolIds.some(id => curAlerts.includes(id));
  const toggleSchoolAlert = (next: boolean) => {
    // 자동 추적된 학과 게시판 등은 보존하고 기본 5개 학교 출처만 추가/해제 (L5)
    const nonBase = curAlerts.filter(id => !baseSchoolSet.has(id));
    onUpdateConfig?.({
      schoolBoardAlerts: next ? [...new Set([...baseSchoolIds, ...nonBase])] : nonBase,
    });
  };

  return (
    <div className="flex-1 flex flex-col bg-bg text-ink overflow-hidden">
      {/* 상단 단계 도트 + 카운터 */}
      <header className="shrink-0 h-14 px-5 flex items-center justify-between">
        <div className="flex gap-1.5" aria-hidden="true">
          {setup.steps.map((s, i) => (
            <span
              key={s}
              className={`h-2 rounded-full transition-all duration-200 ${
                i === setup.at ? 'w-[22px] bg-accent' : 'w-2 bg-line-strong'
              }`}
            />
          ))}
        </div>
        <span className="text-[12px] font-medium text-ink-3">
          {setup.at + 1} / {setup.steps.length}
        </span>
      </header>

      <div className="flex-1 overflow-y-auto no-scrollbar px-5 pt-6 pb-8 flex flex-col">
        {step === 'notify' && (
          <>
            <span className="self-center w-[76px] h-[76px] rounded-[24px] bg-accent-soft text-accent-ink grid place-items-center mt-2">
              <V2Icon name="bell" size={34} />
            </span>
            <h1 className="text-center text-[20px] leading-[27px] font-bold mt-4">
              마감과 새 공지를 알림으로 받을까요?
            </h1>
            <p className="text-center text-[14px] leading-[21px] text-ink-2 mt-2 mb-6">
              과제 마감 하루 전·3시간 전, 새 과제와 과목 공지, 학교 새 글을 놓치지 않게 알려 드려요.
            </p>
            <div className="mb-6 px-4 py-3 rounded-surface bg-surface">
              <b className="block text-[13.5px] font-semibold text-ink">[데이터베이스] 마감 3시간 전</b>
              <span className="block text-[12.5px] text-ink-2 mt-0.5">ER 다이어그램 설계 과제</span>
            </div>
            <button
              type="button"
              onClick={() => NotificationService.requestPermission().finally(onNext)}
              className="w-full h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold active:scale-[0.98] transition-transform"
            >
              알림 허용
            </button>
            <button
              type="button"
              onClick={onNext}
              className="mt-2 self-center min-h-11 px-4 text-[13.5px] font-semibold text-accent-ink"
            >
              나중에 할게요
            </button>
          </>
        )}

        {step === 'battery' && (
          <>
            <span className="self-center w-[76px] h-[76px] rounded-[24px] bg-accent-soft text-accent-ink grid place-items-center mt-2">
              <V2Icon name="battery" size={34} />
            </span>
            <h1 className="text-center text-[20px] leading-[27px] font-bold mt-4">
              배터리 최적화에서 빼 주세요
            </h1>
            <p className="text-center text-[14px] leading-[21px] text-ink-2 mt-2 mb-5">
              안드로이드가 앱을 재우면 백그라운드 동기화와 알림이 늦어져요. 설정에서 이 앱만 ‘제한 없음’으로 바꿔 주세요.
            </p>
            <div className="grid gap-2 mb-5">
              {[
                '설정 › 배터리 › 백그라운드 사용 제한',
                '한신대 앱 선택',
                '‘제한 없음’ 선택',
              ].map((txt, idx) => (
                <div
                  key={txt}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-surface bg-surface text-[14px] text-ink"
                >
                  <span className="w-6 h-6 rounded-full bg-accent text-on-accent text-[12px] font-bold grid place-items-center shrink-0">
                    {idx + 1}
                  </span>
                  <span>{txt}</span>
                </div>
              ))}
            </div>
            {(!status || /samsung/i.test(status.manufacturer)) && (
              <p className="text-[12px] text-ink-3 text-center mb-4">
                삼성 기기는 “잠자는 앱” 목록에서도 제외해야 제시간에 알림이 와요.
              </p>
            )}
            <button
              type="button"
              onClick={() => void openBatterySettings()}
              className="w-full h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold active:scale-[0.98] transition-transform"
            >
              설정 열기
            </button>
            <button
              type="button"
              onClick={onNext}
              className="mt-2 self-center min-h-11 px-4 text-[13.5px] font-semibold text-accent-ink"
            >
              {setup.at + 1 < setup.steps.length ? '다음' : '건너뛰기'}
            </button>
          </>
        )}

        {step === 'alerts' && (
          <>
            <span className="self-center w-[76px] h-[76px] rounded-[24px] bg-accent-soft text-accent-ink grid place-items-center mt-2">
              <V2Icon name="gear" size={34} />
            </span>
            <h1 className="text-center text-[20px] leading-[27px] font-bold mt-4">
              기본 알림을 골라 주세요
            </h1>
            <p className="text-center text-[14px] leading-[21px] text-ink-2 mt-2 mb-5">
              나중에 설정에서 언제든 바꿀 수 있어요.
            </p>
            <div className="rounded-surface bg-surface overflow-hidden divide-y divide-line mb-6">
              {[
                {
                  label: '마감 하루 전',
                  sub: '과제·퀴즈·온라인 강의',
                  checked: config?.ddayReminderEnabled !== false,
                  onChange: (v: boolean) => onUpdateConfig?.({ ddayReminderEnabled: v }),
                },
                {
                  label: '마감 3시간 전',
                  sub: '제출하지 않은 항목만',
                  checked: config?.threeHourReminderEnabled !== false,
                  onChange: (v: boolean) => onUpdateConfig?.({ threeHourReminderEnabled: v }),
                },
                {
                  label: '새 과제·강의·퀴즈',
                  sub: 'LMS에 새 할 일이 올라오면',
                  checked: config?.newAssignmentAlert !== false,
                  onChange: (v: boolean) => onUpdateConfig?.({ newAssignmentAlert: v }),
                },
                {
                  label: '새 과목 공지',
                  sub: '수강 과목 게시판 새 글',
                  checked: config?.newNoticeAlert !== false,
                  onChange: (v: boolean) => onUpdateConfig?.({ newNoticeAlert: v }),
                },
                {
                  label: '학교 새 글',
                  sub: '일반·학사·장학·취업·행사 공지',
                  checked: schoolAlertOn,
                  onChange: toggleSchoolAlert,
                },
              ].map(item => (
                <div key={item.label} className="flex items-center gap-3 px-4 py-3 min-h-[54px]">
                  <div className="flex-1 min-w-0">
                    <div className="text-[15px] font-medium text-ink">{item.label}</div>
                    <div className="text-[12px] text-ink-2">{item.sub}</div>
                  </div>
                  <SwitchToggle
                    checked={item.checked}
                    onChange={item.onChange}
                    ariaLabel={item.label}
                  />
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={onNext}
              className="w-full h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold active:scale-[0.98] transition-transform"
            >
              시작하기
            </button>
          </>
        )}

        {/* 백그라운드 첫 동기화 상태 칩 */}
        <div className="mt-auto pt-6 flex justify-center">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface text-[12px] text-ink-2">
            <V2Icon
              name={sync === 'run' ? 'sync' : sync === 'done' ? 'check' : 'info'}
              size={14}
              className={
                sync === 'run'
                  ? 'animate-spin text-accent'
                  : sync === 'done'
                    ? 'text-ok'
                    : 'text-soon-ink'
              }
            />
            {sync === 'run'
              ? 'LMS와 학사 정보를 가져오고 있어요...'
              : sync === 'done'
                ? `과목 ${state.courses.length}개 · 공지 ${state.notices.length}개 동기화 완료`
                : '첫 동기화는 홈에서 다시 새로고침할 수 있어요'}
          </span>
        </div>
      </div>
    </div>
  );
};
