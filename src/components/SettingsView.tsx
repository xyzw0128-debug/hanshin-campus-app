import React, { useState } from 'react';
import { Bell, Eye, EyeOff, Info, LayoutGrid } from 'lucide-react';
import { StudentProfile, UserConfig } from '../types';
import { NotificationService, isValidDiscordWebhookUrl } from '../services/notifications';
import { isReleaseBuild } from '../services/buildPolicy';
import { Sheet } from './ui';
import { NavRow, SectionTitle, ThemeRow, ToggleRow, sectionClass, smallButtonClass } from './settingsUi';

interface SettingsViewProps {
  config: UserConfig;
  /** 토글·선택 항목은 바뀌는 즉시 저장 */
  onUpdate: (patch: Partial<UserConfig>) => Promise<void>;
  /** 아이디·비밀번호 변경은 LMS 로그인 확인 후 저장 (성공 여부 반환) */
  onChangeAccount: (userId: string, userPw: string) => Promise<boolean>;
  /** 설정 > 알림 하위 화면 */
  onOpenNotifications: () => void;
  onOpenWidget: () => void;
  /** 계정·앱 정보 (예전 전체메뉴에 있던 것) */
  profile: StudentProfile;
  onOpenAppInfo: () => void;
  /** 디자인 실험 (개발용, 디버그 빌드에서만 메뉴 보임) */
  onOpenDesignLab: () => void;
  onLogout: () => void;
}

const inputClass =
  'w-full bg-surface border border-outline-variant rounded-xl px-3 py-2 text-xs text-on-surface focus:outline-none';

const SecretInput: React.FC<{ value: string; onChange: (v: string) => void; placeholder?: string }> = ({
  value,
  onChange,
  placeholder,
}) => {
  const [show, setShow] = useState(false);
  return (
    <div className="relative flex-1">
      <input
        type={show ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        onChange={e => onChange(e.target.value)}
        className={`${inputClass} pr-9`}
      />
      <button
        type="button"
        onClick={() => setShow(!show)}
        className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-on-surface-muted"
        aria-label={show ? '숨기기' : '보기'}
      >
        {show ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  config,
  onUpdate,
  onChangeAccount,
  onOpenNotifications,
  onOpenWidget,
  profile,
  onOpenAppInfo,
  onOpenDesignLab,
  onLogout,
}) => {
  const release = isReleaseBuild();
  const [askLogout, setAskLogout] = useState(false);
  // 입력값(계정·키)은 저장 버튼을 눌러야 반영
  const [userId, setUserId] = useState(config.userId);
  const [userPw, setUserPw] = useState(config.userPw);
  const [accountBusy, setAccountBusy] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState(config.discordWebhookUrl);
  const [webhookResult, setWebhookResult] = useState<string | null>(null);
  const [isTestingWebhook, setIsTestingWebhook] = useState(false);

  const autoLoginOn = config.autoLogin !== false;
  const themeMode = config.themeMode || 'system';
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
        '🧪 **[한신대 LMS]** 디스코드 웹훅 연결 테스트 성공! 정상적으로 알림을 수신할 수 있습니다.'
      );
      setWebhookResult(ok ? '테스트 메시지를 보냈습니다.' : '전송에 실패했습니다. 채널 권한 또는 URL을 확인해주세요.');
    } catch {
      setWebhookResult('네트워크 오류로 전송에 실패했습니다.');
    } finally {
      setIsTestingWebhook(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className={sectionClass}>
        <div className="px-4 py-3">
          <div className="text-[19px] leading-7 font-bold text-on-surface">{profile.name || '한신대학교 학생'}</div>
          <div className="text-body-m text-on-surface-muted break-keep">
            {[profile.dept, profile.gradeYear, profile.studentNo && `학번 ${profile.studentNo}`].filter(Boolean).join(', ')}
          </div>
        </div>
        <NavRow icon={Bell} title="알림" description={config.pushNotificationsEnabled !== false ? '켜짐' : '모두 꺼짐'} onClick={onOpenNotifications} />
        <NavRow icon={LayoutGrid} title="홈 화면 위젯" description="다가오는 마감 3개. 앱 아이콘 바로가기도 여기 있어요" onClick={onOpenWidget} />
      </div>

      <SectionTitle>화면</SectionTitle>
      <div className={sectionClass}>
        <ThemeRow value={themeMode} onChange={v => onUpdate({ themeMode: v })} />
        <ToggleRow
          title="학사 정보 가리기"
          description="학사 탭을 떠나면 다시 가려요"
          checked={config.hideGrades !== false}
          onChange={v => onUpdate({ hideGrades: v })}
        />
      </div>

      {/* 계정·연동 섹션은 디버그 빌드에서만 (배포 앱: 계정 변경은 로그아웃 후 다시 로그인, 외부 연동 없음) */}
      {!release && (
        <>
      <SectionTitle>계정</SectionTitle>
      <div className={sectionClass}>
        <div className="px-4 py-3 space-y-2">
          <input value={userId} onChange={e => setUserId(e.target.value)} placeholder="포털 아이디" className={inputClass} />
          <div className="flex gap-2">
            <SecretInput value={userPw} onChange={setUserPw} placeholder="비밀번호" />
            <button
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
              className={smallButtonClass}
            >
              {accountBusy ? '확인 중' : '변경'}
            </button>
          </div>
          <p className="text-label-s text-on-surface-muted">변경 시 LMS 로그인으로 계정을 확인한 뒤 저장합니다.</p>
        </div>
        <ToggleRow
          title="자동 로그인"
          description="끄면 앱을 다시 열 때 비밀번호를 입력해야 합니다"
          checked={autoLoginOn}
          onChange={v => onUpdate({ autoLogin: v, ...(v ? { rememberId: true } : {}) })}
        />
        <ToggleRow
          title="아이디 저장"
          description={autoLoginOn ? '자동 로그인 사용 중에는 항상 저장됩니다' : undefined}
          checked={autoLoginOn || config.rememberId !== false}
          onChange={v => onUpdate({ rememberId: v })}
          disabled={autoLoginOn}
        />
        <ToggleRow
          title="PC 로그인 보호"
          description="다른 곳에서 LMS에 로그인한 것 같으면 다시 로그인하지 않고 자동 동기화를 멈춤"
          checked={config.protectPcSession !== false}
          onChange={v => onUpdate({ protectPcSession: v })}
        />
      </div>

      <SectionTitle>연동</SectionTitle>
      <div className={sectionClass}>
        <div className="px-4 py-3 space-y-2">
          <div className="text-sm font-semibold text-on-surface">디스코드 웹훅</div>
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
              disabled={webhookUrl.trim() === (config.discordWebhookUrl || '')}
              onClick={() => onUpdate({ discordWebhookUrl: webhookUrl.trim() })}
              className={smallButtonClass}
            >
              저장
            </button>
          </div>
          {webhookUrl.trim() && (
            <button
              onClick={handleTestWebhook}
              disabled={isTestingWebhook}
              className="text-xs font-bold text-primary bg-primary-container px-3 py-1.5 rounded-lg disabled:opacity-50"
            >
              {isTestingWebhook ? '전송 중' : '연결 테스트'}
            </button>
          )}
          {webhookResult && <p className="text-xs text-on-surface-variant">{webhookResult}</p>}
          <p className="text-label-s text-on-surface-muted">웹훅 주소가 유출되면 다른 사람이 채널에 메시지를 올릴 수 있으니 주의하세요.</p>
        </div>
      </div>
        </>
      )}

      <SectionTitle>계정과 앱</SectionTitle>
      <div className={sectionClass}>
        <NavRow icon={Info} title="앱 정보" description="버전, 문의, 개인정보 안내" onClick={onOpenAppInfo} />
        {!release && <NavRow title="디자인 실험 (개발용)" onClick={onOpenDesignLab} />}
        <button
          disabled={accountBusy}
          onClick={() => setAskLogout(true)}
          className="w-full min-h-[56px] px-4 text-left text-body-l font-semibold text-urgent disabled:opacity-40"
        >
          로그아웃
        </button>
      </div>
      {askLogout && (
        <Sheet title="로그아웃할까요?" onClose={() => setAskLogout(false)}>
          <p className="text-body-m text-on-surface-muted break-keep">저장한 비밀번호와 과제, 공지, 성적이 이 휴대폰에서 지워져요. 다시 로그인하면 새로 받아요.</p>
          <div className="mt-4 flex gap-2">
            <button onClick={onLogout} className="flex-1 min-h-[52px] rounded-control bg-urgent text-on-urgent text-body-l font-bold">
              로그아웃
            </button>
            <button onClick={() => setAskLogout(false)} className="flex-1 min-h-[52px] rounded-control bg-surface-container-high text-on-surface text-body-l font-semibold">
              그대로 두기
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
};
