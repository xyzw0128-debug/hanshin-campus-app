import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { isReleaseBuild } from '../services/buildPolicy';

interface OnboardingViewProps {
  onLogin: (userId: string, userPw: string, options?: { rememberId: boolean; autoLogin: boolean }) => Promise<void>;
  isLoading: boolean;
  initialUserId?: string;
  initialRememberId?: boolean;
  /** 로그인 화면으로 돌아온 이유 (예: 저장된 비밀번호가 틀림) */
  notice?: string | null;
  /** 로그인 없이 학교 소식(홈페이지 공지·학사일정) 보기 (docs/ia-redesign.md 2.2) */
  onBrowseNews?: () => void;
}

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  onLogin,
  isLoading,
  initialUserId = '',
  initialRememberId = true,
  notice,
  onBrowseNews,
}) => {
  // 배포 앱: 로그인 옵션 숨김 (자동 로그인·아이디 저장은 항상 켜짐)
  const release = isReleaseBuild();
  const [userId, setUserId] = useState(initialUserId);
  const [userPw, setUserPw] = useState('');
  const [rememberId, setRememberId] = useState(initialRememberId);
  const [autoLogin, setAutoLogin] = useState(true);
  const [showPw, setShowPw] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isBusy = isLoading || isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const trimmedId = userId.trim();
    const trimmedPw = userPw.trim();

    if (!trimmedId || !trimmedPw) {
      setErrorMessage('아이디와 비밀번호를 모두 입력해주세요.');
      return;
    }

    try {
      setIsSubmitting(true);
      // 자동 로그인은 저장된 아이디가 있어야 동작하므로 아이디 저장을 함께 적용
      await onLogin(
        trimmedId,
        userPw,
        release ? { rememberId: true, autoLogin: true } : { rememberId: rememberId || autoLogin, autoLogin }
      );
    } catch (err: any) {
      setErrorMessage(
        err?.message || '아이디 또는 비밀번호가 올바르지 않습니다. 다시 확인해주세요.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const field = 'block w-full h-[52px] bg-transparent border-b-2 border-primary text-[19px] font-semibold text-on-surface placeholder:text-on-surface-muted placeholder:font-normal placeholder:text-body-l focus:outline-none disabled:opacity-50';

  return (
    <div className="flex-1 overflow-y-auto no-scrollbar px-5 pt-8 pb-10 bg-surface-container">
      <h1 className="text-[24px] leading-[32px] font-bold text-on-surface break-keep max-w-[250px]">과제 마감, 놓치지 않게 알려 줄게요</h1>
      <p className="mt-2 text-body-m text-on-surface-muted break-keep">학교 포털 계정 하나로 LMS와 종합정보를 함께 불러와요.</p>

      {notice && <div className="mt-4 p-4 bg-soon-container rounded-control text-body-m text-soon break-keep">{notice}</div>}

      <form onSubmit={handleSubmit} className="mt-8 space-y-8">
        <label className="block text-body-m text-on-surface-muted">
          아이디
          <input
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            placeholder="포털 아이디"
            value={userId}
            onChange={e => {
              setUserId(e.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            disabled={isBusy}
            className={field}
          />
        </label>
        <div className="relative">
          <label className="block text-body-m text-on-surface-muted">
            비밀번호
            <input
              type={showPw ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="포털 비밀번호"
              value={userPw}
              onChange={e => {
                setUserPw(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              disabled={isBusy}
              className={`${field} pr-12`}
            />
          </label>
          <button
            type="button"
            onClick={() => setShowPw(!showPw)}
            aria-label={showPw ? '비밀번호 숨기기' : '비밀번호 보기'}
            className="absolute right-0 bottom-0.5 w-12 h-12 flex items-center justify-center text-on-surface-muted"
          >
            {showPw ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
          </button>
        </div>

          {/* 로그인 옵션 분리: 아이디 저장 & 자동 로그인 유지 (디버그 빌드만) */}
          {!release && (
          <div className="flex items-center justify-between pt-1 px-0.5 text-xs text-on-surface-variant">
            <label className="flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberId || autoLogin}
                onChange={e => setRememberId(e.target.checked)}
                disabled={isBusy || autoLogin}
                title={autoLogin ? '자동 로그인 사용 시 아이디는 항상 저장됩니다' : undefined}
                className="w-3.5 h-3.5 rounded text-hs-700 dark:text-hs-500 focus:ring-hs-500 border-outline dark:bg-zinc-800"
              />
              <span className="font-semibold text-label-s">아이디 저장</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoLogin}
                onChange={e => setAutoLogin(e.target.checked)}
                disabled={isBusy}
                className="w-3.5 h-3.5 rounded text-hs-700 dark:text-hs-500 focus:ring-hs-500 border-outline dark:bg-zinc-800"
              />
              <span className="font-semibold text-label-s">자동 로그인 유지</span>
            </label>
          </div>
          )}

        <div className="space-y-2">
          {errorMessage && (
            <p role="alert" className="p-3.5 bg-urgent-container rounded-control text-body-m text-urgent break-keep">
              {errorMessage}
            </p>
          )}
          <button type="submit" disabled={isBusy} className="w-full min-h-[52px] bg-primary text-on-primary text-body-l font-bold rounded-control disabled:opacity-50">
            {isBusy ? '로그인 확인 중이에요' : '로그인'}
          </button>
          {onBrowseNews && (
            <button type="button" onClick={onBrowseNews} disabled={isBusy} className="w-full min-h-12 text-body-l font-semibold text-primary disabled:opacity-50">
              로그인 없이 학교 소식 보기
            </button>
          )}
        </div>
      </form>

      <div className="mt-6 p-4 bg-surface-container-high rounded-control text-body-m text-on-surface break-keep">
        <b className="block font-semibold">학생이 만든 비공식 앱이에요</b>
        학교가 운영하지 않아요. 비밀번호는 이 휴대폰에만 암호화해서 저장하고, 학교 로그인에만 써요.
      </div>
    </div>
  );
};
