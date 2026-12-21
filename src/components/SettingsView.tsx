import React, { useState } from 'react';
import { StudentProfile, UserConfig } from '../types';
import { NotificationService, isValidDiscordWebhookUrl } from '../services/notifications';
import { isReleaseBuild } from '../services/buildPolicy';
import {
  getCoursePaletteColor,
  normalizeSubjectTheme,
  SUBJECT_THEMES,
} from '../utils/subjectTheme';
import { BottomSheet, NoticeBanner, SwitchToggle, V2Icon } from './v2';

interface SettingsViewProps {
  config: UserConfig;
  /** 토글·선택 항목은 바뀌는 즉시 저장 */
  onUpdate: (patch: Partial<UserConfig>) => Promise<void>;
  /** 아이디·비밀번호 변경은 LMS 로그인 확인 후 저장 (성공 여부 반환) */
  onChangeAccount: (userId: string, userPw: string) => Promise<boolean>;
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
  onOpenNotifications,
  onOpenWidget,
  onOpenCourseLink,
  profile,
  onOpenAppInfo,
  onLogout,
}) => {
  const release = isReleaseBuild();
  const [askLogout, setAskLogout] = useState(false);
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
    <div className="pb-10 space-y-1">
      {/* 프로필 + 주요 알림·위젯 */}
      <div className="mx-1 rounded-surface bg-surface overflow-hidden divide-y divide-line">
        <div className="px-4 py-3.5">
          <div className="text-[18px] font-bold text-ink">{profile.name || '한신대학교 학생'}</div>
          <div className="text-[12.5px] text-ink-2 mt-0.5">
            {[
              profile.dept,
              profile.gradeYear,
              profile.studentNo ? `학번 ${profile.studentNo}` : config.userId ? `아이디 ${config.userId}` : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenNotifications}
          className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
        >
          <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
            <V2Icon name="bell" size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-medium text-ink">알림 설정</span>
            <span className="block text-[12px] text-ink-2">
              {config.pushNotificationsEnabled !== false ? '켜짐 · 마감·공지·출처별 세부 설정' : '모두 꺼짐'}
            </span>
          </span>
          <V2Icon name="chev" size={16} className="text-ink-3" />
        </button>
        <button
          type="button"
          onClick={onOpenWidget}
          className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
        >
          <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
            <V2Icon name="stack" size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-medium text-ink">홈 화면 위젯</span>
            <span className="block text-[12px] text-ink-2">다가오는 마감 3개 · 바로가기 안내</span>
          </span>
          <V2Icon name="chev" size={16} className="text-ink-3" />
        </button>
        {onOpenCourseLink && (
          <button
            type="button"
            onClick={onOpenCourseLink}
            className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
          >
            <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
              <V2Icon name="link" size={18} />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[15px] font-medium text-ink">과목 수동 연결</span>
              <span className="block text-[12px] text-ink-2">시간표 ↔ LMS 과목 직접 연결 관리</span>
            </span>
            <V2Icon name="chev" size={16} className="text-ink-3" />
          </button>
        )}
      </div>

      {/* 화면 테마 3구 */}
      <div className="px-1 pt-4 pb-1.5 text-[13px] font-semibold text-ink-2">화면 테마</div>
      <div className="flex gap-1.5 px-1" role="radiogroup" aria-label="화면 테마">
        {(
          [
            ['light', '라이트', 'sun'],
            ['dark', '다크', 'moon'],
            ['system', '시스템', 'auto'],
          ] as const
        ).map(([k, label, icName]) => {
          const checked = themeMode === k;
          return (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => onUpdate({ themeMode: k })}
              className={`flex-1 h-[70px] rounded-surface flex flex-col items-center justify-center gap-1.5 text-[13px] transition-colors ${
                checked
                  ? 'bg-accent-soft text-accent-ink font-bold ring-[1.5px] ring-inset ring-accent'
                  : 'bg-surface text-ink-2 font-medium'
              }`}
            >
              <V2Icon name={icName} size={21} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* 과목 색 팔레트 5종 (L9: 팔레트 변경 시 과목별 개별 색 유지, 필요 시 초기화 버튼 제공) */}
      <div className="px-1 pt-4 pb-1.5 flex items-center justify-between text-[13px] font-semibold text-ink-2">
        <span>과목 색 테마</span>
        {Object.keys(config.courseColorOverrides || {}).length > 0 && (
          <button
            type="button"
            onClick={() => onUpdate({ courseColorOverrides: {} })}
            className="text-[12px] font-semibold text-accent-ink"
          >
            개별 색 초기화
          </button>
        )}
      </div>
      <div className="flex flex-col gap-1.5 px-1" role="radiogroup" aria-label="과목 색 테마">
        {SUBJECT_THEMES.map(p => {
          const checked = palId === p.id;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => onUpdate({ subjectTheme: p.id })}
              className={`flex items-center gap-3 p-3 rounded-surface text-left min-h-[54px] transition-colors ${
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

      {/* 학사 정보 가리기 */}
      <div className="mx-1 mt-3 rounded-surface bg-surface px-4 py-3 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <div className="text-[15px] font-medium text-ink">평점·성적 기본 가리기</div>
          <div className="text-[12px] text-ink-2">성적 화면을 열면 가려지고 3초 길게 눌러 엿볼 수 있어요</div>
        </div>
        <SwitchToggle
          checked={config.hideGrades !== false}
          onChange={v => onUpdate({ hideGrades: v })}
          ariaLabel="평점 기본 가리기"
        />
      </div>

      {/* PC 세션 보호 안내 (D5 정정 문구) */}
      <NoticeBanner tone="info" icon="shield" className="!mx-1 mt-3">
        <b className="text-ink font-semibold">PC 세션 보호</b> · 한신대 SSO는 다시 로그인하면 PC 세션이 끊겨요. 그래서 PC 로그인(세션 만료)이 감지되면 재로그인과 자동 동기화를 멈춰 PC 세션을 보호해요.
      </NoticeBanner>

      {/* 디버그 빌드 전용 계정·연동 */}
      {!release && (
        <>
          <div className="px-1 pt-4 pb-1.5 text-[13px] font-semibold text-ink-2">계정 (개발용)</div>
          <div className="mx-1 rounded-surface bg-surface overflow-hidden divide-y divide-line">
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
            <div className="px-4 py-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-[14.5px] font-medium text-ink">자동 로그인</div>
                <div className="text-[12px] text-ink-2">끄면 앱을 다시 열 때 비밀번호를 입력해야 해요</div>
              </div>
              <SwitchToggle
                checked={autoLoginOn}
                onChange={v => onUpdate({ autoLogin: v, ...(v ? { rememberId: true } : {}) })}
                ariaLabel="자동 로그인"
              />
            </div>
            <div className="px-4 py-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-[14.5px] font-medium text-ink">아이디 저장</div>
                <div className="text-[12px] text-ink-2">
                  {autoLoginOn ? '자동 로그인 중에는 항상 저장돼요' : '다음 로그인 때 아이디를 남겨 둬요'}
                </div>
              </div>
              <SwitchToggle
                checked={autoLoginOn || config.rememberId !== false}
                disabled={autoLoginOn}
                onChange={v => onUpdate({ rememberId: v })}
                ariaLabel="아이디 저장"
              />
            </div>
            <div className="px-4 py-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-[14.5px] font-medium text-ink">PC 세션 보호</div>
                <div className="text-[12px] text-ink-2">PC 로그인 감지 시 재로그인·자동 동기화 멈춤</div>
              </div>
              <SwitchToggle
                checked={config.protectPcSession !== false}
                onChange={v => onUpdate({ protectPcSession: v })}
                ariaLabel="PC 세션 보호"
              />
            </div>
          </div>

          <div className="px-1 pt-4 pb-1.5 text-[13px] font-semibold text-ink-2">연동 (개발용)</div>
          <div className="mx-1 rounded-surface bg-surface px-4 py-3 space-y-2">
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

      {/* 앱 정보 · 로그아웃 */}
      <div className="px-1 pt-4 pb-1.5 text-[13px] font-semibold text-ink-2">계정과 앱</div>
      <div className="mx-1 rounded-surface bg-surface overflow-hidden divide-y divide-line">
        <button
          type="button"
          onClick={onOpenAppInfo}
          className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
        >
          <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
            <V2Icon name="info" size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-medium text-ink">앱 정보</span>
            <span className="block text-[12px] text-ink-2">버전 · 문의 · 개인정보 안내</span>
          </span>
          <V2Icon name="chev" size={16} className="text-ink-3" />
        </button>
        <button
          type="button"
          disabled={accountBusy}
          onClick={() => setAskLogout(true)}
          className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left text-urgent font-semibold text-[15px] active:bg-surface-2 disabled:opacity-40"
        >
          <span className="w-8 h-8 rounded-[8px] bg-urgent-soft text-urgent grid place-items-center shrink-0">
            <V2Icon name="logout" size={18} />
          </span>
          <span>로그아웃</span>
        </button>
      </div>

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
