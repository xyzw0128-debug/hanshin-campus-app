import React, { useEffect, useRef, useState } from 'react';
import { useBackHandler } from '../../services/backNav';
import type { V2Tab } from '../../utils/v2Nav';
import { V2Icon, type V2IconName } from './Icons';

/* ============================================================================
   BottomNav — v2 5탭 내비게이션 (오늘 · 학습 · 수업 · 캠퍼스 · 나)
   폭 600px부터(가로로 든 폰·태블릿)는 화면 왼쪽 세로 메뉴가 된다
   ============================================================================ */
const NAV_TABS: ReadonlyArray<{ id: V2Tab; label: string; icon: V2IconName }> = [
  { id: 'today', label: '오늘', icon: 'tabToday' },
  { id: 'learn', label: '학습', icon: 'book' },
  { id: 'class', label: '수업', icon: 'tabClass' },
  { id: 'campus', label: '캠퍼스', icon: 'tabCampus' },
  { id: 'me', label: '나', icon: 'tabMe' },
];

export interface BottomNavProps {
  activeTab: V2Tab;
  onSelect: (tab: V2Tab) => void;
  badges?: Partial<Record<V2Tab, number>>;
  /** 게스트 모드에서 로그인 필요 탭을 흐리게 표시할 목록 */
  lockedTabs?: ReadonlySet<V2Tab>;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onSelect,
  badges,
  lockedTabs,
}) => (
  <nav
    role="tablist"
    aria-label="주요 메뉴"
    className="app-nav shrink-0 h-[66px] px-1.5 pb-1 grid grid-cols-5 bg-[var(--nav)] shadow-nav backdrop-blur-md relative z-20 rail:absolute rail:inset-y-0 rail:left-0 rail:h-auto rail:pr-0 rail:py-1 rail:grid-cols-1 rail:auto-rows-[minmax(48px,64px)] rail:[align-content:safe_center] rail:overflow-y-auto rail:no-scrollbar rail:shadow-none rail:border-r rail:border-line"
  >
    {NAV_TABS.map(tab => {
      const selected = activeTab === tab.id;
      const badge = badges?.[tab.id] || 0;
      const locked = !!lockedTabs?.has(tab.id);
      return (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={selected}
          aria-label={`${tab.label}${badge > 0 ? `, 새 항목 ${badge}개` : ''}${locked ? ', 로그인 필요' : ''}`}
          onClick={() => onSelect(tab.id)}
          className={`relative min-h-[48px] flex flex-col items-center justify-center gap-[3px] text-[11px] transition-colors ${
            selected ? 'text-ink font-semibold' : 'text-ink-3 font-medium'
          } ${locked && !selected ? 'opacity-60' : ''}`}
        >
          {selected && (
            <span
              aria-hidden="true"
              className="absolute top-0 left-1/2 -translate-x-1/2 w-5 h-[2.5px] rounded-b-[3px] bg-accent rail:top-1/2 rail:left-0 rail:translate-x-0 rail:-translate-y-1/2 rail:w-[2.5px] rail:h-6 rail:rounded-none rail:rounded-r-[3px]"
            />
          )}
          <span
            className={`transition-transform duration-200 ${
              selected ? 'text-accent -translate-y-[1px]' : ''
            }`}
          >
            <V2Icon name={tab.icon} size={23} />
          </span>
          <span>{tab.label}</span>
          {badge > 0 && (
            <span className="absolute top-[7px] left-[calc(50%+6px)] min-w-[16px] h-4 px-1 rounded-full bg-accent text-on-accent text-[11px] font-bold leading-4 text-center shadow-[0_0_0_2px_var(--bg)]">
              {badge > 99 ? '99+' : badge}
            </span>
          )}
        </button>
      );
    })}
  </nav>
);

/* ============================================================================
   PageHeader — 탭 상단 sticky 헤더 (동기화 칩 · 통합 검색 · 알림함 / 게스트 로그인)
   ============================================================================ */
export interface PageHeaderProps {
  left: React.ReactNode;
  scrolled?: boolean;
  guest?: boolean;
  syncing?: boolean;
  syncText?: string;
  onSyncClick?: () => void;
  onSearchClick?: () => void;
  alertCount?: number;
  onAlertsClick?: () => void;
  onLoginClick?: () => void;
  /** 검색 왼쪽에 놓는 버튼 (나 탭의 라이트/다크 전환 등) */
  leading?: React.ReactNode;
  /** 맨 오른쪽에 놓는 버튼 (나 탭의 설정 톱니) */
  trailing?: React.ReactNode;
}

/** 헤더의 44px 둥근 아이콘 버튼 */
export const HeaderIconButton: React.FC<{
  icon: V2IconName;
  label: string;
  onClick: () => void;
  children?: React.ReactNode;
}> = ({ icon, label, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    className="relative w-11 h-11 rounded-full inline-flex items-center justify-center text-ink active:bg-surface-2 active:scale-95 transition-transform shrink-0"
  >
    <V2Icon name={icon} size={22} />
    {children}
  </button>
);

/** 나 탭: 누를 때마다 라이트 ↔ 다크 */
export const ThemeFlipButton: React.FC<{
  isDark: boolean;
  onThemeModeChange: (mode: 'light' | 'dark') => void;
}> = ({ isDark, onThemeModeChange }) => (
  <HeaderIconButton
    icon={isDark ? 'sun' : 'moon'}
    label={`${isDark ? '라이트' : '다크'} 모드로 바꾸기`}
    onClick={() => onThemeModeChange(isDark ? 'light' : 'dark')}
  />
);

export const PageHeader: React.FC<PageHeaderProps> = ({
  left,
  scrolled = false,
  guest = false,
  syncing = false,
  syncText,
  onSyncClick,
  onSearchClick,
  alertCount = 0,
  onAlertsClick,
  onLoginClick,
  leading,
  trailing,
}) => (
  <header
    className={`page-bar sticky top-0 z-10 min-h-[56px] py-2 flex items-center gap-1 bg-bg/[0.92] backdrop-blur-md transition-shadow ${
      scrolled ? 'shadow-[0_1px_0_var(--line)]' : ''
    }`}
  >
    <div className="flex-1 min-w-0">{left}</div>
    {leading}
    {!guest && onSyncClick && syncText && (
      <button
        type="button"
        onClick={onSyncClick}
        aria-label={`동기화 상태: ${syncText}`}
        className="relative h-8 pl-2 pr-2.5 mr-0.5 rounded-full bg-surface text-ink-2 text-[12px] font-medium inline-flex items-center gap-1.5 after:content-[''] after:absolute after:-inset-y-1.5 after:-inset-x-0.5"
      >
        <V2Icon name="sync" size={15} className={syncing ? 'animate-spin text-accent' : ''} />
        <span className="whitespace-nowrap">{syncText}</span>
      </button>
    )}
    {onSearchClick && <HeaderIconButton icon="search" label="통합 검색" onClick={onSearchClick} />}
    {guest && onLoginClick ? (
      <button
        type="button"
        onClick={onLoginClick}
        className="relative h-[34px] px-3 ml-0.5 mr-1 rounded-full bg-accent text-on-accent text-[13px] font-bold inline-flex items-center gap-[5px] shrink-0 after:content-[''] after:absolute after:-inset-y-[5px] after:-inset-x-0.5"
      >
        <V2Icon name="login" size={16} />
        로그인
      </button>
    ) : (
      onAlertsClick && (
        <HeaderIconButton icon="bell" label={`알림 ${alertCount}개`} onClick={onAlertsClick}>
          {alertCount > 0 && (
            <span className="absolute top-2 right-[7px] min-w-[16px] h-4 px-1 rounded-full bg-accent text-on-accent text-[11px] font-bold leading-4 text-center shadow-[0_0_0_2px_var(--bg)]">
              {alertCount > 99 ? '99+' : alertCount}
            </span>
          )}
        </HeaderIconButton>
      )
    )}
    {trailing}
  </header>
);

/* ============================================================================
   SubScreen — 우측 슬라이드 인 서브화면 (안드로이드 뒤로가기 자동 등록)
   ============================================================================ */
export interface SubScreenProps {
  title: React.ReactNode;
  onBack: () => void;
  right?: React.ReactNode;
  children: React.ReactNode;
  /** 헤더 숨김 (로그인·온보딩 등 커스텀 헤더가 있을 때) */
  hideHeader?: boolean;
  /** z-index 단계 (중첩 서브화면용, 기본 30) */
  zIndex?: number;
}

export const SubScreen: React.FC<SubScreenProps> = ({
  title,
  onBack,
  right,
  children,
  hideHeader = false,
  zIndex = 30,
}) => {
  const [scrolled, setScrolled] = useState(false);
  useBackHandler(true, onBack);

  return (
    <div
      data-no-tab-swipe
      data-no-pull-refresh
      className="app-overlay fixed inset-0 bg-bg flex flex-col v2-view-in"
      style={{ zIndex }}
    >
      {!hideHeader && (
        <header
          className={`page-bar [--bar-l:4px] shrink-0 min-h-[56px] py-1.5 flex items-center gap-0.5 bg-bg relative z-10 transition-shadow ${
            scrolled ? 'shadow-[0_1px_0_var(--line)]' : ''
          }`}
        >
          <button
            type="button"
            onClick={onBack}
            aria-label="뒤로가기"
            className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink active:bg-surface-2 shrink-0"
          >
            <V2Icon name="back" size={22} />
          </button>
          <h1 className="flex-1 min-w-0 text-[17px] font-semibold text-ink truncate">{title}</h1>
          {right}
        </header>
      )}
      <div
        onScroll={e => setScrolled(e.currentTarget.scrollTop > 4)}
        className="page-col flex-1 overflow-y-auto overflow-x-hidden pb-10 no-scrollbar overscroll-contain"
      >
        {children}
      </div>
    </div>
  );
};

/* ============================================================================
   BottomSheet — 스크림 + 드래그 핸들 + 안드로이드 뒤로가기 자동 등록
   ============================================================================ */
export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  children: React.ReactNode;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  onClose,
  ariaLabel,
  children,
}) => {
  const [dragY, setDragY] = useState(0);
  const startYRef = useRef<number | null>(null);

  useBackHandler(open, onClose);

  useEffect(() => {
    if (!open) {
      setDragY(0);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const onGrabDown = (e: React.PointerEvent<HTMLDivElement>) => {
    startYRef.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onGrabMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (startYRef.current === null) return;
    const dy = Math.max(0, e.clientY - startYRef.current);
    setDragY(dy);
  };
  const onGrabUp = () => {
    if (startYRef.current === null) return;
    const shouldClose = dragY > 80;
    startYRef.current = null;
    setDragY(0);
    if (shouldClose) onClose();
  };

  return (
    <div
      data-no-tab-swipe
      data-no-pull-refresh
      className="fixed inset-0 z-50 flex flex-col justify-end"
    >
      <div
        className="absolute inset-0 bg-[var(--scrim)] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
        className={`relative w-full max-w-[560px] mx-auto max-h-[90%] flex flex-col bg-[var(--sheet)] rounded-t-sheet shadow-sheet ${
          dragY > 0 ? '' : 'transition-transform duration-300'
        }`}
      >
        <div
          onPointerDown={onGrabDown}
          onPointerMove={onGrabMove}
          onPointerUp={onGrabUp}
          onPointerCancel={onGrabUp}
          className="shrink-0 h-[26px] flex items-center justify-center cursor-grab touch-none"
        >
          <span aria-hidden="true" className="w-[38px] h-[4.5px] rounded-full bg-line-strong" />
        </div>
        <div className="overflow-y-auto overflow-x-hidden pb-6 no-scrollbar overscroll-contain">
          {children}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
   Toast — 하단 플로팅 알림 메시지
   ============================================================================ */
export const Toast: React.FC<{
  message: string | null;
  icon?: V2IconName;
}> = ({ message, icon = 'check' }) => (
  <div
    role="status"
    aria-live="polite"
    className={`fixed left-4 right-4 bottom-[82px] rail:bottom-5 max-w-[480px] mx-auto z-[60] flex items-center gap-2.5 px-3.5 py-3 rounded-card bg-ink text-bg text-[13px] font-medium pointer-events-none transition-all duration-200 ${
      message ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2.5'
    }`}
  >
    {message && (
      <>
        <V2Icon name={icon} size={18} />
        <span className="min-w-0 flex-1">{message}</span>
      </>
    )}
  </div>
);
