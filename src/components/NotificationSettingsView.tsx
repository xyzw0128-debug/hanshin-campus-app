import React, { useEffect, useRef, useState } from 'react';
import { UserConfig } from '../types';
import { deptSourcesFor } from '../data/schoolSources';
import { SCHEDULE_CATEGORIES } from '../utils/schedule';
import { getBackgroundSyncStatus, BackgroundSyncStatus } from '../services/backgroundSync';
import { isDebugBuild } from '../services/debugLog';
import { isReleaseBuild } from '../services/buildPolicy';
import {
  getSystemStatus,
  openBatterySettings,
  openExactAlarmSettings,
  openNotificationSettings,
  SystemStatus,
} from '../services/appShell';
import { CheckRow, NavRow, RowText, SectionNote, SectionTitle, SelectRow, ToggleRow, sectionClass } from './settingsUi';
import { NoticeBanner, V2Icon } from './v2';
import { SourcesScreen, useSourceSets } from './v2/SourcesScreen';

interface NotificationSettingsViewProps {
  config: UserConfig;
  /** 바뀌는 즉시 저장 */
  onUpdate: (patch: Partial<UserConfig>) => Promise<void>;
  /** 학적·LMS의 학과·전공 이름 (학과 게시판 자동 추적) */
  deptNames?: Array<string | undefined>;
  onToast?: (msg: string) => void;
}

/** 목록 설정(config의 id 배열)에 하나를 넣거나 빼기 */
const toggleId = (list: string[] | undefined, id: string, on: boolean) =>
  on ? [...(list || []).filter(x => x !== id), id] : (list || []).filter(x => x !== id);

/**
 * 설정 > 알림. 알림 항목이 많아 설정 첫 화면에서 분리하고 종류별로 나눔:
 * 전체 → LMS → 마감 → 학교 일정 → 학교 게시판(구독 관리) → 백그라운드 확인 → 알림이 안 올 때
 */
export const NotificationSettingsView: React.FC<NotificationSettingsViewProps> = ({ config, onUpdate, deptNames = [], onToast }) => {
  const release = isReleaseBuild();
  const { subscribed, alerts } = useSourceSets(config);
  const myDepts = deptSourcesFor(...deptNames);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [bgStatus, setBgStatus] = useState<BackgroundSyncStatus | null>(null);
  const refreshBgStatus = () => getBackgroundSyncStatus().then(setBgStatus);
  useEffect(() => {
    refreshBgStatus();
  }, [config.backgroundSyncEnabled, config.syncIntervalMinutes, config.pushNotificationsEnabled]);

  // 알림 점검 (앱에서만). 설정 화면에 다녀오면 다시 확인
  const [sysStatus, setSysStatus] = useState<SystemStatus | null>(null);
  const recheckTimer = useRef<ReturnType<typeof setInterval>>();
  useEffect(() => {
    const refresh = () => getSystemStatus().then(setSysStatus);
    refresh();
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(recheckTimer.current);
    };
  }, []);
  // 배터리 최적화 허용 같은 확인 창은 앱 위에 겹쳐 떠서 화면 복귀 신호가 없음 → 누른 뒤 30초 동안 다시 확인
  const fixAndRecheck = (open: () => Promise<unknown>) => {
    open();
    clearInterval(recheckTimer.current);
    let n = 0;
    recheckTimer.current = setInterval(() => {
      getSystemStatus().then(setSysStatus);
      if (++n >= 20) clearInterval(recheckTimer.current);
    }, 1500);
  };

  const pushOn = config.pushNotificationsEnabled !== false;
  const bgOn = config.backgroundSyncEnabled !== false;
  const bgStatusText = !bgOn || !pushOn ? '꺼짐' : bgStatus?.lastStatus || '대기 중';

  return (
    <div className="pt-1.5">
      <div className={sectionClass}>
        <ToggleRow
          title="푸시 알림"
          description="끄면 아래 알림이 모두 멈춰요"
          checked={pushOn}
          onChange={v => onUpdate({ pushNotificationsEnabled: v })}
        />
      </div>

      <SectionTitle>LMS</SectionTitle>
      <div className={sectionClass}>
        <ToggleRow
          title="새 과제·강의·퀴즈"
          description={release ? undefined : '디스코드 웹훅에도 적용'}
          checked={config.newAssignmentAlert !== false}
          onChange={v => onUpdate({ newAssignmentAlert: v })}
        />
        <ToggleRow
          title="새 공지"
          description={'과목 공지. LMS 전체 공지는 앱을 열 때만 확인해요'}
          checked={config.newNoticeAlert !== false}
          onChange={v => onUpdate({ newNoticeAlert: v })}
        />
      </div>

      <SectionTitle>마감 알림</SectionTitle>
      <div className={sectionClass}>
        <ToggleRow
          title="하루 전"
          description="아직 안 낸 과제·퀴즈, 안 들은 강의"
          checked={config.ddayReminderEnabled !== false}
          onChange={v => onUpdate({ ddayReminderEnabled: v })}
          disabled={!pushOn}
        />
        <ToggleRow
          title="3시간 전"
          description="화면이 꺼져 있어도 울려요"
          checked={config.threeHourReminderEnabled !== false}
          onChange={v => onUpdate({ threeHourReminderEnabled: v })}
          disabled={!pushOn}
        />
      </div>

      {/* 학교 일정(학사일정·신청 기간) 열림·마감 알림: 카테고리별, 기본 모두 꺼짐. 일정 상세에서 하나씩도 켜고 끔 */}
      <SectionTitle>학교 일정</SectionTitle>
      <div className={sectionClass}>
        {SCHEDULE_CATEGORIES.map(c => (
          <ToggleRow
            key={c.id}
            title={c.label}
            description={c.example}
            checked={(config.scheduleAlertCategories || []).includes(c.id)}
            onChange={v => onUpdate({ scheduleAlertCategories: toggleId(config.scheduleAlertCategories, c.id, v) })}
            disabled={!pushOn}
          />
        ))}
        {/* 이룸 교내비교과(9c): 마감은 위 '비교과' 카테고리, 새로 올라온 것은 따로 (기본 꺼짐) */}
        <ToggleRow
          title="새 비교과 프로그램"
          description="이룸에 내가 신청할 수 있는 프로그램이 새로 올라오면"
          checked={!!config.nonsubjectNewAlert}
          onChange={v => onUpdate({ nonsubjectNewAlert: v })}
          disabled={!pushOn}
        />
      </div>

      <SectionNote>마감 전날과 당일에 알려 줘요. 신청이 열린 건 학사를 새로고침할 때 확인해요.</SectionNote>

      {/* 출처마다 구독(목록)과 알림(새 글)을 따로 켬 → 캠퍼스 > 소식과 같은 구독 관리 화면 */}
      <SectionTitle>학교 게시판 새 글</SectionTitle>
      <div className={sectionClass}>
        <NavRow
          title="학교 출처별 새 글"
          description={`구독 ${subscribed.size}곳 · 알림 ${alerts.size}곳`}
          value="출처 관리"
          onClick={() => setSourcesOpen(true)}
        />
      </div>
      <SectionNote>
        {myDepts.length > 0
          ? `학적에서 찾은 내 학과: ${myDepts.map(s => s.name).join(', ')}`
          : '학적에서 학과 게시판을 찾지 못했어요. 출처 관리에서 직접 골라 주세요.'}
      </SectionNote>

      <SectionTitle>앱이 꺼져 있을 때</SectionTitle>
      <div className={sectionClass}>
        <ToggleRow
          title="꺼져 있어도 확인하기"
          description="새 과제와 과목 공지를 확인하고, 낸 과제의 마감 알림은 지워요"
          checked={bgOn}
          onChange={v => onUpdate({ backgroundSyncEnabled: v })}
          disabled={!pushOn}
        />
        <SelectRow
          title="확인 주기"
          value={String(config.syncIntervalMinutes || 30)}
          options={[
            ...(isDebugBuild() ? ([['1', '1분 (디버그 테스트)']] as Array<[string, string]>) : []),
            ['15', '15분마다'],
            ['30', '30분마다'],
            ['60', '1시간마다'],
            ['120', '2시간마다'],
          ]}
          onChange={v => onUpdate({ syncIntervalMinutes: Number(v) })}
          disabled={!bgOn || !pushOn}
        />
        <div className="min-h-[56px] flex items-center gap-3 pl-4 pr-1.5 py-1.5">
          <RowText title="마지막 확인" description={[bgStatus?.lastSyncTime, bgStatusText].filter(Boolean).join(', ')} />
          <button
            type="button"
            onClick={refreshBgStatus}
            aria-label="상태 새로고침"
            className="w-11 h-11 rounded-full grid place-items-center text-ink-2 active:bg-surface-2"
          >
            <V2Icon name="sync" size={19} />
          </button>
        </div>
      </div>
      <NoticeBanner icon="shield">
        PC에서 LMS를 쓰는 중에 로그아웃되지 않게, 로그인이 끊겨 있으면 다시 로그인하지 않고 건너뛰어요.
      </NoticeBanner>

      {sysStatus && pushOn && (
        <>
          <SectionTitle>알림이 늦거나 안 올 때</SectionTitle>
          <div className={sectionClass}>
            <CheckRow
              title="알림 권한"
              ok={sysStatus.notificationsEnabled}
              okText="허용됨"
              badText="휴대폰 설정에서 이 앱의 알림이 꺼져 있어요"
              action="켜기"
              onFix={() => fixAndRecheck(openNotificationSettings)}
            />
            <CheckRow
              title="배터리 최적화 제외"
              ok={sysStatus.ignoringBatteryOptimizations}
              okText="제외됨: 앱이 꺼져 있어도 확인이 멈추지 않아요"
              badText={
                /samsung/i.test(sysStatus.manufacturer)
                  ? "절전 기능이 백그라운드 확인을 멈출 수 있어요. 삼성은 '잠자는 앱'에서도 빼 주세요"
                  : '절전 기능이 백그라운드 확인을 멈출 수 있어요'
              }
              action="제외하기"
              onFix={() => fixAndRecheck(openBatterySettings)}
            />
            <CheckRow
              title="정확한 시간에 알림"
              ok={sysStatus.exactAlarmsAllowed}
              okText="마감 알림이 제시간에 울려요"
              badText="마감 알림이 몇 분 늦을 수 있어요"
              action="허용하기"
              onFix={() => fixAndRecheck(openExactAlarmSettings)}
            />
          </div>
        </>
      )}

      {sourcesOpen && (
        <SourcesScreen
          config={config}
          onUpdateConfig={onUpdate}
          onBack={() => setSourcesOpen(false)}
          onToast={onToast}
        />
      )}
    </div>
  );
};
