import React, { useState } from 'react';
import { isReleaseBuild } from '../services/buildPolicy';
import { SubScreen, V2Icon } from './v2';

interface OnboardingViewProps {
  onLogin: (userId: string, userPw: string, options?: { rememberId: boolean; autoLogin: boolean }) => Promise<void>;
  isLoading: boolean;
  initialUserId?: string;
  initialRememberId?: boolean;
  /** 로그인 화면으로 돌아온 이유 (예: 저장된 비밀번호가 틀림) */
  notice?: string | null;
  /** 닫고 로그인 전 화면(공개 정보)으로 돌아감 */
  onBack: () => void;
}

/**
 * 한신대 통합 로그인 화면 (v2.0).
 * 한신대 포털 아이디는 학번과 다른 학생도 있으므로 라벨은 항상 "아이디 / 비밀번호"를 사용한다(D5).
 */
export const OnboardingView: React.FC<OnboardingViewProps> = ({
  onLogin,
  isLoading,
  initialUserId = '',
  initialRememberId = true,
  notice,
  onBack,
}) => {
  const release = isReleaseBuild();
  const [userId, setUserId] = useState(initialUserId);
  const [userPw, setUserPw] = useState('');
  const [rememberId, setRememberId] = useState(initialRememberId);
  const [autoLogin, setAutoLogin] = useState(true);
  const [showPw, setShowPw] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isBusy = isLoading || isSubmitting;
  // 로그인 확인 중에는 닫지 않음 (닫은 뒤에 갑자기 로그인된 화면으로 바뀌지 않게)
  const close = () => {
    if (!isBusy) onBack();
  };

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
      await onLogin(
        trimmedId,
        userPw,
        release
          ? { rememberId: true, autoLogin: true }
          : { rememberId: rememberId || autoLogin, autoLogin },
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      setErrorMessage(msg || '아이디 또는 비밀번호가 올바르지 않습니다. 다시 확인해주세요.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SubScreen title="로그인" onBack={close} zIndex={40}>
    <div className="w-full max-w-[420px] mx-auto px-5 pt-2 min-h-full text-ink flex flex-col">
      <div className="self-center w-[60px] h-[60px] rounded-[18px] bg-accent text-on-accent grid place-items-center text-[26px] font-extrabold shadow-sm">
        한
      </div>
      <h1 className="text-center text-[21px] leading-[28px] font-bold tracking-[-0.01em] mt-3.5">
        한신대 통합 로그인
      </h1>
      <p className="text-center text-[13.5px] leading-[20px] text-ink-2 mt-1.5 mb-5 max-w-[300px] self-center">
        포털 아이디와 비밀번호로 한 번 로그인하면 LMS · 종합정보 · 전자출결 · 이룸이 함께 연결돼요.
      </p>

      {notice && (
        <div
          role="status"
          className="mb-4 px-3.5 py-3 rounded-surface bg-soon-soft text-soon-ink text-[13px] leading-[19px] flex gap-2 items-start"
        >
          <V2Icon name="warn" size={17} className="mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col">
        <label className="flex flex-col gap-1.5 mb-3">
          <span className="text-[13px] font-semibold text-ink-2">아이디</span>
          <div className="h-[50px] rounded-card bg-surface ring-1 ring-inset ring-line focus-within:ring-2 focus-within:ring-accent px-3.5 flex items-center">
            <input
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="포털 아이디"
              value={userId}
              onChange={e => {
                setUserId(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              disabled={isBusy}
              className="w-full h-full bg-transparent border-0 outline-none text-[16px] text-ink placeholder:text-ink-3 disabled:opacity-50"
            />
          </div>
        </label>

        <label className="flex flex-col gap-1.5 mb-2">
          <span className="text-[13px] font-semibold text-ink-2">비밀번호</span>
          <div className="h-[50px] rounded-card bg-surface ring-1 ring-inset ring-line focus-within:ring-2 focus-within:ring-accent pl-3.5 pr-1 flex items-center">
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
              className="flex-1 min-w-0 h-full bg-transparent border-0 outline-none text-[16px] text-ink placeholder:text-ink-3 disabled:opacity-50"
            />
            <button
              type="button"
              onClick={() => setShowPw(v => !v)}
              aria-label={showPw ? '비밀번호 숨기기' : '비밀번호 보기'}
              className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink-3 active:bg-surface-2 shrink-0"
            >
              <V2Icon name={showPw ? 'eyeOff' : 'eye'} size={20} />
            </button>
          </div>
        </label>

        {/* 로그인 옵션 분리 (디버그 빌드 전용 — 배포 빌드는 항상 자동 로그인·아이디 저장 유지) */}
        {!release && (
          <div className="flex items-center gap-5 my-1">
            <button
              type="button"
              role="checkbox"
              aria-checked={autoLogin}
              disabled={isBusy}
              onClick={() => setAutoLogin(v => !v)}
              className="inline-flex items-center gap-2 min-h-11 text-[14px] text-ink disabled:opacity-50"
            >
              <span
                className={`w-[22px] h-[22px] rounded-[6px] grid place-items-center transition-colors ${
                  autoLogin
                    ? 'bg-accent text-on-accent'
                    : 'ring-1 ring-inset ring-line-strong text-transparent'
                }`}
              >
                <V2Icon name="check" size={14} strokeWidth={2.3} />
              </span>
              <span>자동 로그인</span>
            </button>

            <button
              type="button"
              role="checkbox"
              aria-checked={rememberId || autoLogin}
              disabled={isBusy || autoLogin}
              onClick={() => setRememberId(v => !v)}
              className="inline-flex items-center gap-2 min-h-11 text-[14px] text-ink disabled:opacity-50"
            >
              <span
                className={`w-[22px] h-[22px] rounded-[6px] grid place-items-center transition-colors ${
                  rememberId || autoLogin
                    ? 'bg-accent text-on-accent'
                    : 'ring-1 ring-inset ring-line-strong text-transparent'
                }`}
              >
                <V2Icon name="check" size={14} strokeWidth={2.3} />
              </span>
              <span>아이디 저장</span>
            </button>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-2 px-3.5 py-3 rounded-surface bg-urgent-soft text-urgent text-[13px] leading-[19px] flex gap-2 items-start"
          >
            <V2Icon name="warn" size={17} className="mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={isBusy}
          className="mt-4 w-full h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-55"
        >
          {isBusy && <V2Icon name="sync" size={17} className="animate-spin" />}
          <span>{isBusy ? '로그인 확인 중이에요' : '로그인'}</span>
        </button>

        <button
          type="button"
          onClick={close}
          disabled={isBusy}
          className="mt-1 self-center min-h-11 px-3 text-[13.5px] font-semibold text-accent-ink disabled:opacity-50"
        >
          로그인 없이 둘러보기
        </button>
      </form>

      <p className="mt-auto pt-6 text-center text-[11.5px] leading-[17px] text-ink-3">
        비밀번호는 이 기기의 암호화 저장소에만 보관되며 학교 로그인 서버에만 전송돼요.
      </p>
    </div>
    </SubScreen>
  );
};
