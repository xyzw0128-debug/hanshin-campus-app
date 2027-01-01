import React, { useState } from 'react';
import { StudentProfile, UserConfig } from '../types';
import { NotificationService, isValidDiscordWebhookUrl } from '../services/notifications';
import { isReleaseBuild } from '../services/buildPolicy';
import {
  getCoursePaletteColor,
  normalizeSubjectTheme,
  SUBJECT_THEMES,
} from '../utils/subjectTheme';
import { Badge, BottomSheet, NoticeBanner, SectionLabel, V2Icon } from './v2';
import { SourcesScreen, useSourceSets } from './v2/SourcesScreen';
import { NavRow, RowLead, RowText, ThemePicker, ToggleRow, sectionClass } from './settingsUi';

interface SettingsViewProps {
  config: UserConfig;
  /** 토글·선택 항목은 바뀌는 즉시 저장 */
  onUpdate: (patch: Partial<UserConfig>) => Promise<void>;
  /** 아이디·비밀번호 변경은 LMS 로그인 확인 후 저장 (성공 여부 반환) */
  onChangeAccount: (userId: string, userPw: string) => Promise<boolean>;
  /** 마지막 동기화 시각·상태 문구 (헤더 칩과 같음) */
  syncText: string;
  isSyncing: boolean;
  onOpenSync: () => void;
  /** 종합정보 자료를 받은 적이 있음 */
  academicConnected: boolean;
  onToast?: (msg: string) => void;
  /** 설정 > 알림 하위 화면 */
  onOpenNotifications: () => void;
  onOpenWidget: () => void;
  onOpenCourseLink?: () => void;
  /** 계정·앱 정보 */
  profile: StudentProfile;
  onOpenAppInfo: () => void;
  onLogout: () => void;
}

const SecretInput: React.FC<{ value: string; onChange: (v: string) => void; placeholder?: string }> = ({
  value,
  onChange,
  placeholder,
}) => {
  const [show, setShow] = useState(false);
  return (
    <div className="relative flex-1 flex items-center h-11 rounded-surface bg-bg border border-line pl-3 pr-1">
      <input
        type={show ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        onChange={e => onChange(e.target.value)}
        className="flex-1 min-w-0 h-full bg-transparent border-0 outline-none text-[13.5px] text-ink placeholder:text-ink-3"
      />
      <button
        type="button"
        onClick={() => setShow(!show)}
        className="w-9 h-9 rounded-full inline-flex items-center justify-center text-ink-3"
        aria-label={show ? '숨기기' : '보기'}
      >
        <V2Icon name={show ? 'eyeOff' : 'eye'} size={17} />
      </button>
    </div>
  );
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  config,
  onUpdate,
  onChangeAccount,
  syncText,
  isSyncing,
  onOpenSync,
  academicConnected,
  onToast,
  onOpenNotifications,
  onOpenWidget,
  onOpenCourseLink,
  profile,
  onOpenAppInfo,
  onLogout,
}) => {
  const release = isReleaseBuild();
  const [askLogout, setAskLogout] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const { subscribed, alerts } = useSourceSets(config);
  const pushOn = config.pushNotificationsEnabled !== false;
  const schedCount = (config.scheduleAlertCategories || []).length;
  const [userId, setUserId] = useState(config.userId);
  const [userPw, setUserPw] = useState(config.userPw);
  const [accountBusy, setAccountBusy] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState(config.discordWebhookUrl);
  const [webhookResult, setWebhookResult] = useState<string | null>(null);
  const [isTestingWebhook, setIsTestingWebhook] = useState(false);

  const autoLoginOn = config.autoLogin !== false;
  const themeMode = config.themeMode || 'system';
  const palId = normalizeSubjectTheme(config.subjectTheme);
  const isDark =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const accountChanged = userId.trim() !== config.userId || userPw !== config.userPw;

  const handleTestWebhook = async () => {
    const cleanUrl = (webhookUrl || '').trim();
    if (!isValidDiscordWebhookUrl(cleanUrl)) {
      setWebhookResult('올바른 디스코드 웹훅 주소(https://discord.com/api/webhooks/...)를 입력해주세요.');
      return;
    }
    setIsTestingWebhook(true);
    setWebhookResult(null);
    try {
      const ok = await NotificationService.sendDiscordWebhook(
        cleanUrl,
        '🧪 **[한신대 앱]** 디스코드 웹훅 연결 테스트 성공! 정상적으로 알림을 수신할 수 있습니다.',
      );
      setWebhookResult(
        ok ? '테스트 메시지를 보냈습니다.' : '전송에 실패했습니다. 채널 권한 또는 URL을 확인해주세요.',
      );
    } catch {
      setWebhookResult('네트워크 오류로 전송에 실패했습니다.');
    } finally {
      setIsTestingWebhook(false);
    }
  };

  return (
    <div>
      <SectionLabel className="!pt-1.5">알림</SectionLabel>
      <div className={sectionClass}>
        <ToggleRow
          title="푸시 알림"
          description="끄면 아래 알림이 모두 멈춰요"
          checked={pushOn}
          onChange={v => onUpdate({ pushNotificationsEnabled: v })}
        />
        <ToggleRow
          title="마감 하루 전"
          description="과제·퀴즈·온라인 강의"
          checked={config.ddayReminderEnabled !== false}
          onChange={v => onUpdate({ ddayReminderEnabled: v })}
          disabled={!pushOn}
        />
        <ToggleRow
          title="마감 3시간 전"
          description="제출하지 않은 항목만"
          checked={config.threeHourReminderEnabled !== false}
          onChange={v => onUpdate({ threeHourReminderEnabled: v })}
          disabled={!pushOn}
        />
        <ToggleRow
          title="새 과제·강의·퀴즈"
          checked={config.newAssignmentAlert !== false}
          onChange={v => onUpdate({ newAssignmentAlert: v })}
          disabled={!pushOn}
        />
        <ToggleRow
          title="새 과목 공지"
          checked={config.newNoticeAlert !== false}
          onChange={v => onUpdate({ newNoticeAlert: v })}
          disabled={!pushOn}
        />
        <NavRow
          title="학교 출처별 새 글"
          description={`구독 ${subscribed.size}곳 · 알림 ${alerts.size}곳`}
          value="출처 관리"
          onClick={() => setSourcesOpen(true)}
        />
        <ToggleRow
          title="이룸 새 비교과"
          description="신청할 수 있는 프로그램이 새로 올라오면"
          checked={!!config.nonsubjectNewAlert}
          onChange={v => onUpdate({ nonsubjectNewAlert: v })}
          disabled={!pushOn}
        />
        <NavRow
          title="알림 자세히"
          description={`학교 일정 ${schedCount > 0 ? `${schedCount}종 켜짐` : '꺼짐'} · 확인 주기 · 알림이 안 올 때`}
          onClick={onOpenNotifications}
        />
      </div>

      <SectionLabel>화면 테마</SectionLabel>
      <ThemePicker value={themeMode} onChange={v => onUpdate({ themeMode: v })} />

      {/* 과목 색 팔레트 5종 (L9: 팔레트 변경 시 과목별 개별 색 유지, 필요 시 초기화 버튼 제공) */}
      <SectionLabel
        action={
          Object.keys(config.courseColorOverrides || {}).length > 0
            ? { label: '개별 색 초기화', onClick: () => onUpdate({ courseColorOverrides: {} }) }
            : undefined
        }
      >
        과목 색 테마
      </SectionLabel>
      <div className="flex flex-col gap-1.5 px-4 pt-1" role="radiogroup" aria-label="과목 색 테마">
        {SUBJECT_THEMES.map(p => {
          const checked = palId === p.id;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => onUpdate({ subjectTheme: p.id })}
              className={`flex items-center gap-3 p-3 rounded-surface text-left min-h-[56px] transition-colors ${
                checked ? 'bg-accent-soft ring-[1.5px] ring-inset ring-accent' : 'bg-surface'
              }`}
            >
              <span
                className={`w-[22px] h-[22px] rounded-full grid place-items-center shrink-0 ${
                  checked ? 'bg-accent text-on-accent' : 'ring-[1.5px] ring-inset ring-line-strong'
                }`}
              >
                {checked && <V2Icon name="check" size={13} strokeWidth={2.4} />}
              </span>
              <span className="flex-1 min-w-0">
                <b className="block text-[14px] font-semibold text-ink">{p.label}</b>
                <small className="block text-[11px] text-ink-2">{p.desc}</small>
              </span>
              <span className="flex gap-[3px] shrink-0">
                {p.colors.slice(0, 6).map((_, i) => (
                  <i
                    key={i}
                    style={{ backgroundColor: getCoursePaletteColor(p.id, i, isDark) }}
                    className="w-3.5 h-[22px] rounded-[4px]"
                  />
                ))}
              </span>
            </button>
          );
        })}
      </div>

      <SectionLabel>화면</SectionLabel>
      <div className={sectionClass}>
        <ToggleRow
          title="평점·성적 기본 가리기"
          description="성적 화면을 열면 가려지고 3초 길게 눌러 엿볼 수 있어요"
          checked={config.hideGrades !== false}
          onChange={v => onUpdate({ hideGrades: v })}
        />
        <NavRow title="홈 화면 위젯" description="다가오는 마감 3개 · 바로가기 안내" onClick={onOpenWidget} />
        {onOpenCourseLink && (
          <NavRow title="과목 수동 연결" description="시간표와 LMS 과목 이름이 다를 때 직접 연결" onClick={onOpenCourseLink} />
        )}
      </div>

      <SectionLabel>학적 특이사항</SectionLabel>
      <div className={sectionClass}>
        <ToggleRow
          title="외국인 유학생"
          description="면제 과목·교양 상한·한국어시험 기준을 졸업 진단에 반영해요"
          checked={config.foreignStudent === true}
          onChange={v => onUpdate({ foreignStudent: v })}
        />
        <ToggleRow
          title="장애학생"
          description="비교과 졸업인증 대상에서 빼요. 이 기기에만 저장해요"
          checked={config.disabledStudent === true}
          onChange={v => onUpdate({ disabledStudent: v })}
        />
      </div>

      <SectionLabel>동기화</SectionLabel>
      <div className={sectionClass}>
        <div className="min-h-[56px] px-4 py-2.5 flex items-center gap-3">
          <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
            <V2Icon name="sync" size={18} className={isSyncing ? 'animate-spin text-accent' : ''} />
          </span>
          <RowText
            title={`마지막 동기화 · ${syncText}`}
            description={
              pushOn && config.backgroundSyncEnabled !== false
                ? `백그라운드에서 ${config.syncIntervalMinutes || 30}분마다`
                : '앱을 열 때만 확인해요'
            }
          />
          <button
            type="button"
            onClick={onOpenSync}
            className="relative shrink-0 h-8 px-2.5 rounded-[7px] bg-bg dark:bg-surface-2 text-ink text-[12px] font-semibold after:content-[''] after:absolute after:-inset-1.5"
          >
            동기화 상태
          </button>
        </div>
      </div>
      {/* PC 세션 보호 안내 (D5 정정 문구) */}
      <NoticeBanner tone="info" icon="shield">
        <b className="text-ink font-semibold">PC 세션 보호</b> · 한신대 SSO는 다시 로그인하면 PC 세션이 끊겨요. 그래서 PC 로그인(세션 만료)이 감지되면 재로그인과 자동 동기화를 멈춰 PC 세션을 보호해요.
      </NoticeBanner>

      {/* 디버그 빌드 전용 계정·연동 */}
      {!release && (
        <>
          <SectionLabel>계정 (개발용)</SectionLabel>
          <div className={sectionClass}>
            <div className="px-4 py-3 space-y-2">
              <input
                value={userId}
                onChange={e => setUserId(e.target.value)}
                placeholder="포털 아이디"
                className="w-full h-11 rounded-surface bg-bg border border-line px-3 text-[13.5px] text-ink outline-none"
              />
              <div className="flex gap-2">
                <SecretInput value={userPw} onChange={setUserPw} placeholder="비밀번호" />
                <button
                  type="button"
                  disabled={!accountChanged || accountBusy || !userId.trim() || !userPw}
                  onClick={async () => {
                    setAccountBusy(true);
                    const ok = await onChangeAccount(userId.trim(), userPw);
                    if (!ok) {
                      setUserId(config.userId);
                      setUserPw(config.userPw);
                    }
                    setAccountBusy(false);
                  }}
                  className="h-11 px-4 rounded-surface bg-accent text-on-accent text-[13px] font-bold disabled:opacity-40"
                >
                  {accountBusy ? '확인 중' : '변경'}
                </button>
              </div>
              <p className="text-[11.5px] text-ink-3">변경 시 LMS 로그인으로 계정을 확인한 뒤 저장합니다.</p>
            </div>
            <ToggleRow
              title="자동 로그인"
              description="끄면 앱을 다시 열 때 비밀번호를 입력해야 해요"
              checked={autoLoginOn}
              onChange={v => onUpdate({ autoLogin: v, ...(v ? { rememberId: true } : {}) })}
            />
            <ToggleRow
              title="아이디 저장"
              description={autoLoginOn ? '자동 로그인 중에는 항상 저장돼요' : '다음 로그인 때 아이디를 남겨 둬요'}
              checked={autoLoginOn || config.rememberId !== false}
              disabled={autoLoginOn}
              onChange={v => onUpdate({ rememberId: v })}
            />
            <ToggleRow
              title="PC 세션 보호"
              description="PC 로그인 감지 시 재로그인·자동 동기화 멈춤"
              checked={config.protectPcSession !== false}
              onChange={v => onUpdate({ protectPcSession: v })}
            />
          </div>

          <SectionLabel>연동 (개발용)</SectionLabel>
          <div className="mx-4 rounded-surface bg-surface px-4 py-3 space-y-2">
            <div className="text-[14px] font-semibold text-ink">Discord 웹훅</div>
            <div className="flex gap-2">
              <SecretInput
                value={webhookUrl}
                onChange={v => {
                  setWebhookUrl(v);
                  setWebhookResult(null);
                }}
                placeholder="https://discord.com/api/webhooks/..."
              />
              <button
                type="button"
                disabled={webhookUrl.trim() === (config.discordWebhookUrl || '')}
                onClick={() => onUpdate({ discordWebhookUrl: webhookUrl.trim() })}
                className="h-11 px-4 rounded-surface bg-accent text-on-accent text-[13px] font-bold disabled:opacity-40"
              >
                저장
              </button>
            </div>
            {webhookUrl.trim() && (
              <button
                type="button"
                onClick={handleTestWebhook}
                disabled={isTestingWebhook}
                className="h-8 px-3 rounded-[7px] bg-accent-soft text-accent-ink text-[12px] font-bold disabled:opacity-50"
              >
                {isTestingWebhook ? '전송 중...' : '연결 테스트'}
              </button>
            )}
            {webhookResult && <p className="text-[12px] text-ink-2">{webhookResult}</p>}
          </div>
        </>
      )}

      <SectionLabel>계정</SectionLabel>
      <div className={sectionClass}>
        <div className="min-h-[56px] px-4 py-2.5 flex items-center gap-3">
          <RowLead icon="person" />
          <RowText
            title={profile.name || '한신대학교 학생'}
            description={[
              profile.studentNo || (config.userId ? `아이디 ${config.userId}` : ''),
              profile.dept,
              profile.gradeYear,
            ]
              .filter(Boolean)
              .join(' · ')}
          />
        </div>
        <div className="min-h-[56px] px-4 py-2.5 flex items-center gap-3">
          <RowLead icon="lms" />
          <RowText title="LMS" description="과제 · 강의 · 공지" />
          <Badge tone="ok" icon="check">
            연결
          </Badge>
        </div>
        <div className="min-h-[56px] px-4 py-2.5 flex items-center gap-3">
          <RowLead icon="portal" />
          <RowText title="종합정보시스템" description="성적 · 학적 · 시간표" />
          {academicConnected ? (
            <Badge tone="ok" icon="check">
              연결
            </Badge>
          ) : (
            <Badge tone="line">아직 안 받음</Badge>
          )}
        </div>
        <NavRow icon="info" title="앱 정보" description="버전 · 문의 · 개인정보 안내" onClick={onOpenAppInfo} />
        <button
          type="button"
          disabled={accountBusy}
          onClick={() => setAskLogout(true)}
          className="w-full min-h-[56px] px-4 py-2.5 flex items-center gap-3 text-left text-[15px] font-medium text-urgent active:bg-surface-2 disabled:opacity-40"
        >
          <RowLead icon="logout" urgent />
          로그아웃
        </button>
      </div>

      {sourcesOpen && (
        <SourcesScreen
          config={config}
          onUpdateConfig={onUpdate}
          onBack={() => setSourcesOpen(false)}
          onToast={onToast}
        />
      )}

      <BottomSheet open={askLogout} onClose={() => setAskLogout(false)} ariaLabel="로그아웃 확인">
        <div className="px-5">
          <h3 className="text-[20px] font-bold text-ink">로그아웃할까요?</h3>
          <p className="mt-2 text-[14px] leading-[21px] text-ink-2">
            {release
              ? '저장한 아이디·비밀번호와 과제, 공지, 성적이 이 휴대폰에서 모두 지워져요. 다시 로그인하면 새로 받아요.'
              : '저장한 비밀번호와 과제, 공지, 성적이 이 휴대폰에서 지워져요. 다시 로그인하면 새로 받아요.'}
          </p>
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={() => setAskLogout(false)}
              className="flex-1 h-12 rounded-surface bg-surface-2 text-ink text-[15px] font-semibold"
            >
              그대로 두기
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="flex-1 h-12 rounded-surface bg-urgent text-on-urgent text-[15px] font-bold"
            >
              로그아웃
            </button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
};
