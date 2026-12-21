import React, { useEffect, useRef, useState } from 'react';
import { AppStateData } from '../types';
import { getSystemStatus, openBatterySettings, SystemStatus } from '../services/appShell';
import { AddWidgetButton } from './WidgetView';
import { buildJobs } from './TodoAgenda';
import { NotificationService } from '../services/notifications';

/** 처음 설정: 정보 받기 → 알림 권한 → 절전에서 빼기 → 시간표 */
export type SetupStep = 'data' | 'notify' | 'battery' | 'timetable';
export interface SetupState {
  steps: SetupStep[];
  at: number;
}

/** 보여 줄 단계. 이미 허용한 것은 건너뜀. 로그인 직후가 아니면(업데이트한 사람) 빠진 권한만 */
export function setupSteps(status: SystemStatus | null, afterLogin: boolean, hasTimetable: boolean): SetupStep[] {
  if (!status && !afterLogin) return [];
  return [
    afterLogin && 'data',
    !status?.notificationsEnabled && 'notify',
    !status?.ignoringBatteryOptimizations && 'battery',
    afterLogin && !hasTimetable && 'timetable',
  ].filter(Boolean) as SetupStep[];
}

const Big: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h1 className="mt-6 mb-2 text-[24px] leading-[32px] font-bold text-on-surface break-keep">{children}</h1>
);

export const SetupView: React.FC<{
  setup: SetupState;
  state: AppStateData;
  /** 첫 동기화: 받는 중 / 끝 / 실패 */
  sync: 'run' | 'done' | 'fail';
  academicLoading: boolean;
  onLoadAcademic: () => Promise<boolean>;
  onNext: () => void;
}> = ({ setup, state, sync, academicLoading, onLoadAcademic, onNext }) => {
  const step = setup.steps[setup.at];
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const nextRef = useRef(onNext);
  nextRef.current = onNext;
  useEffect(() => {
    getSystemStatus().then(setStatus);
  }, []);

  // 절전 제외 확인 창은 앱 위에 겹쳐 떠서 복귀 신호가 없음 → 이 단계에 있는 동안 허용됐는지 확인하고 넘어감
  useEffect(() => {
    if (step !== 'battery') return;
    const t = setInterval(() => {
      getSystemStatus().then(s => {
        if (s?.ignoringBatteryOptimizations) {
          clearInterval(t);
          nextRef.current();
        }
      });
    }, 1500);
    return () => clearInterval(t);
  }, [step]);

  const main = (label: string, onClick: () => void, disabled = false) => (
    <button onClick={onClick} disabled={disabled} className="mt-6 w-full min-h-[52px] rounded-control bg-primary text-on-primary text-body-l font-bold disabled:opacity-50">
      {label}
    </button>
  );
  const later = (label: string) => (
    <button onClick={onNext} className="mt-1 w-full min-h-12 text-body-l font-semibold text-primary">
      {label}
    </button>
  );
  const text = 'text-body-l text-on-surface break-keep';
  const sub = 'text-body-m text-on-surface-muted break-keep';

  const jobs = buildJobs(state.assignments, state.lectures, Date.now()).filter(j => j.live).length;
  const done = sync === 'done';

  return (
    <div className="flex-1 overflow-y-auto no-scrollbar px-5 pt-5 pb-10">
      {setup.steps.length > 1 && (
        <p className="text-body-m text-on-surface-muted">
          처음 설정 {setup.at + 1} / {setup.steps.length}
        </p>
      )}
      {step === 'data' && (
        <>
          <Big>{done ? `할 일 ${jobs}개, 공지 ${state.notices.length}개를 가져왔어요` : sync === 'fail' ? '아직 가져오지 못했어요' : '과제와 공지를 가져오고 있어요'}</Big>
          <p className={sub}>{sync === 'fail' ? '로그인은 됐어요. 앱 안에서 새로고침하면 다시 받아요.' : '보통 몇 초면 끝나요.'}</p>
          <div className="mt-4 divide-y divide-outline-variant">
            {(
              [
                ['과목', `${state.courses.length}개`],
                ['과제와 온라인 강의', `할 일 ${jobs}개`],
                ['공지', `${state.notices.length}개`],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="min-h-[56px] flex items-center justify-between">
                <b className="text-body-l font-semibold text-on-surface">{k}</b>
                <span className={`text-body-m ${done ? 'text-on-surface' : 'text-on-surface-muted'}`}>{done ? v : sync === 'fail' ? '못 받음' : '받는 중'}</span>
              </div>
            ))}
          </div>
          {sync !== 'run' && main(setup.steps.length > 1 ? '다음' : '시작하기', onNext)}
        </>
      )}
      {step === 'notify' && (
        <>
          <Big>마감 하루 전과 3시간 전에 알려 드릴까요?</Big>
          <p className={text}>새 과제와 수업 공지가 올라와도 알려 줘요.</p>
          <div className="mt-4 px-4 py-3 rounded-control bg-surface-container-high">
            <b className="block text-body-m font-semibold text-on-surface">[자료구조] 마감 3시간 전</b>
            <span className={sub}>과제3 이진 탐색 트리 구현</span>
          </div>
          {main('알림 받기', () => NotificationService.requestPermission().finally(onNext))}
          {later('나중에 할게요')}
          <p className={`mt-3 ${sub}`}>위 알림은 예시예요. 종류별로 끄는 건 설정에서 할 수 있어요.</p>
        </>
      )}
      {step === 'battery' && (
        <>
          <Big>앱이 꺼져 있어도 알려 주려면</Big>
          <p className={text}>휴대폰 절전 기능이 확인을 멈출 수 있어요. 이 앱만 절전에서 빼 주세요.</p>
          {(!status || /samsung/i.test(status.manufacturer)) && <p className={`mt-2 ${sub}`}>삼성 휴대폰은 "잠자는 앱" 목록에서도 빼야 할 수 있어요.</p>}
          {main('절전에서 빼기', () => void openBatterySettings())}
          {later('건너뛰기')}
        </>
      )}
      {step === 'timetable' && (
        <>
          <Big>시간표도 불러올까요?</Big>
          <p className={text}>다음 수업과 강의실이 첫 화면에 나와요. 종합정보에서 따로 받아서 몇 초 더 걸려요.</p>
          {failed && !academicLoading && (
            <p role="alert" className="mt-4 p-3.5 rounded-control bg-urgent-container text-body-m text-urgent break-keep">
              시간표를 못 불러왔어요. 다시 누르거나, 나중에 수업 탭에서 불러올 수 있어요.
            </p>
          )}
          {main(academicLoading ? '불러오는 중이에요' : '시간표 불러오기', () => onLoadAcademic().then(ok => (ok ? onNext() : setFailed(true))), academicLoading)}
          {!academicLoading && later('나중에 할게요')}
          <h2 className="mt-7 text-title-m text-on-surface">홈 화면에서도 볼 수 있어요</h2>
          <p className={`mt-1 ${sub}`}>마감이 가까운 일 3개를 위젯으로 보여 줘요.</p>
          <AddWidgetButton quiet />
        </>
      )}
    </div>
  );
};
