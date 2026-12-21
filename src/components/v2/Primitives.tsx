import React from 'react';
import { V2Icon, type V2IconName } from './Icons';

/* ============================================================================
   SegmentedControl — 2~5개 세그먼트 탭
   ============================================================================ */
export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  count?: number;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
}: {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`flex gap-0.5 p-[3px] mx-4 my-1 bg-surface rounded-surface ${className}`}
    >
      {options.map(opt => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={`flex-1 min-h-[38px] px-1 rounded-[8px] text-[13.5px] leading-none flex items-center justify-center gap-1 transition-all whitespace-nowrap ${
              active
                ? 'bg-bg dark:bg-surface-2 text-ink font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.08)] ring-1 ring-line dark:shadow-none dark:ring-0'
                : 'text-ink-2 font-medium'
            }`}
          >
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && opt.count > 0 && (
              <span
                className={`text-[11px] font-bold ${
                  active ? 'text-accent-ink' : 'text-ink-3'
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ============================================================================
   SlidingSegments — 학습 탭 세그먼트: 선택 칸이 미끄러지고, 새 소식은 숫자 대신 점으로 알림
   ============================================================================ */
export function SlidingSegments<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
}: {
  options: ReadonlyArray<{ id: T; label: string; dot?: boolean }>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  const index = Math.max(0, options.findIndex(o => o.id === value));
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`relative grid h-[42px] p-[3px] mx-4 mt-1 rounded-[12px] bg-surface-2 ${className}`}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-[3px] left-[3px] rounded-[9px] bg-raise shadow-[0_1px_2px_rgba(17,19,26,0.12)] transition-transform duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)]"
        style={{
          width: `calc((100% - 6px) / ${options.length})`,
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map(opt => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={`relative z-[1] rounded-[9px] inline-flex items-center justify-center gap-1 text-[13.5px] font-semibold whitespace-nowrap transition-colors after:content-[''] after:absolute after:-inset-y-1 after:inset-x-0 ${
              active ? 'text-ink' : 'text-ink-3'
            }`}
          >
            {opt.label}
            {opt.dot && (
              <span
                role="img"
                aria-label="새 글 있음"
                className="w-1.5 h-1.5 rounded-full bg-accent shrink-0 self-start mt-2.5"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ============================================================================
   FilterChips — 가로 스크롤 필터 칩 (우측 페이드 + 44px 터치 확장)
   ============================================================================ */
export interface ChipOption<T extends string> {
  id: T;
  label: string;
  count?: number;
  dotColor?: string;
}

export function FilterChips<T extends string>({
  options,
  value,
  onChange,
  soft = false,
  pill = false,
  ariaLabel,
  className = '',
}: {
  options: ReadonlyArray<ChipOption<T>>;
  value: T;
  onChange: (next: T) => void;
  soft?: boolean;
  /** 학습 탭의 둥근 과목 칩 (양쪽 페이드) */
  pill?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  if (pill) {
    return (
      <div
        role="group"
        aria-label={ariaLabel}
        className={`flex gap-1.5 px-4 pt-2.5 pb-1 overflow-x-auto no-scrollbar v2-chips-fade-both ${className}`}
      >
        {options.map(opt => {
          const active = opt.id === value;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(opt.id)}
              className={`relative shrink-0 h-[34px] px-[13px] rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 transition active:scale-95 after:content-[''] after:absolute after:-inset-y-[5px] after:-inset-x-0.5 ${
                active ? 'bg-ink text-bg' : 'bg-bg text-ink-2 ring-1 ring-inset ring-line-strong'
              }`}
            >
              {opt.dotColor && (
                <span
                  aria-hidden="true"
                  className="w-[7px] h-[7px] rounded-[3px] shrink-0"
                  style={{ backgroundColor: opt.dotColor }}
                />
              )}
              <span>{opt.label}</span>
              {typeof opt.count === 'number' && opt.count > 0 && (
                <span className={`text-[11.5px] font-bold ${active ? 'opacity-70' : 'text-accent-ink'}`}>
                  {opt.count}
                </span>
              )}
            </button>
          );
        })}
        <span aria-hidden="true" className="shrink-0 w-[18px]" />
      </div>
    );
  }
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`flex gap-1.5 px-4 py-2 overflow-x-auto no-scrollbar v2-chips-fade ${className}`}
    >
      {options.map(opt => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className={`relative shrink-0 h-8 px-3 rounded-chip text-[13px] font-medium inline-flex items-center gap-1.5 border transition-colors after:content-[''] after:absolute after:-inset-y-1.5 after:inset-x-0 ${
              active
                ? soft
                  ? 'bg-accent-soft text-accent-ink border-transparent font-semibold'
                  : 'bg-ink text-bg border-ink font-semibold'
                : 'bg-bg text-ink-2 border-line'
            }`}
          >
            {opt.dotColor && (
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-[2px] shrink-0"
                style={{ backgroundColor: opt.dotColor }}
              />
            )}
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span className={`text-[12px] ${active ? 'opacity-75' : 'text-ink-3'}`}>
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
      <span aria-hidden="true" className="shrink-0 w-3.5" />
    </div>
  );
}

/* ============================================================================
   StatusPill — 학습·홈 목록 오른쪽의 상태 알약 (solid = 24시간 안 마감)
   ============================================================================ */
export type PillTone = 'default' | 'solid' | 'urgent' | 'warn' | 'ok' | 'accent' | 'line';

const PILL_CLASSES: Record<PillTone, string> = {
  default: 'bg-surface-2 text-ink-2',
  solid: 'bg-urgent text-white dark:text-[#1A0710]',
  urgent: 'bg-urgent-soft text-urgent',
  warn: 'bg-soon-soft text-soon-ink',
  ok: 'bg-ok-soft text-ok',
  accent: 'bg-accent text-on-accent',
  line: 'bg-transparent text-ink-3 ring-1 ring-inset ring-line-strong',
};

export const StatusPill: React.FC<{
  tone?: PillTone;
  icon?: V2IconName;
  children: React.ReactNode;
  className?: string;
  ariaLabel?: string;
}> = ({ tone = 'default', icon, children, className = '', ariaLabel }) => (
  <span
    aria-label={ariaLabel}
    className={`inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-[11.5px] font-bold whitespace-nowrap shrink-0 ${PILL_CLASSES[tone]} ${className}`}
  >
    {icon && <V2Icon name={icon} size={12} strokeWidth={2.2} />}
    {children}
  </span>
);

/* ============================================================================
   KvList — 이름·값 목록 (학사 화면). total 줄은 굵은 윗줄로 합계 표시
   ============================================================================ */
export interface KvItem {
  label: React.ReactNode;
  value: React.ReactNode;
  total?: boolean;
  tone?: 'ok' | 'urgent' | 'soon';
}

export const KvList: React.FC<{ items: ReadonlyArray<KvItem>; className?: string }> = ({
  items,
  className = '',
}) => (
  <dl className={`mx-4 ${className}`}>
    {items.map((it, i) => (
      <div
        key={i}
        className={`flex justify-between gap-3 py-[11px] ${
          it.total ? 'border-t-[1.5px] border-ink text-[16px]' : 'border-t border-line text-[14px]'
        }`}
      >
        <dt className="text-ink-2 min-w-0">{it.label}</dt>
        <dd
          className={`font-semibold text-right break-words min-w-0 ${
            it.tone === 'ok'
              ? 'text-ok'
              : it.tone === 'urgent'
                ? 'text-urgent'
                : it.tone === 'soon'
                  ? 'text-soon-ink'
                  : 'text-ink'
          }`}
        >
          {it.value}
        </dd>
      </div>
    ))}
  </dl>
);

/** 서브화면·탭 안의 작은 섹션 이름 (13px) */
export const SectionLabel: React.FC<{
  children: React.ReactNode;
  action?: { label: string; onClick: () => void };
  meta?: React.ReactNode;
  className?: string;
}> = ({ children, action, meta, className = '' }) => (
  <div
    className={`flex items-baseline justify-between gap-2 px-4 pt-5 pb-2 text-[13px] font-semibold text-ink-2 ${className}`}
  >
    <h2 className="min-w-0">{children}</h2>
    {meta && <span className="text-[12px] font-medium text-ink-3">{meta}</span>}
    {action && (
      <button
        type="button"
        onClick={action.onClick}
        className="text-[12px] font-medium text-accent-ink py-2.5 pl-2.5 -my-2.5"
      >
        {action.label}
      </button>
    )}
  </div>
);

/* ============================================================================
   Badge — 6종 시맨틱 뱃지
   ============================================================================ */
export type BadgeTone = 'default' | 'urgent' | 'soon' | 'ok' | 'accent' | 'info' | 'line';

const BADGE_CLASSES: Record<BadgeTone, string> = {
  default: 'bg-surface-2 text-ink-2',
  urgent: 'bg-urgent-soft text-urgent',
  soon: 'bg-soon-soft text-soon-ink',
  ok: 'bg-ok-soft text-ok',
  accent: 'bg-accent-soft text-accent-ink',
  info: 'bg-info-soft text-info',
  line: 'bg-transparent text-ink-2 ring-1 ring-inset ring-line-strong',
};

export const Badge: React.FC<{
  tone?: BadgeTone;
  icon?: V2IconName;
  children: React.ReactNode;
  className?: string;
}> = ({ tone = 'default', icon, children, className = '' }) => (
  <span
    className={`inline-flex items-center gap-1 h-5 px-1.5 rounded-[5px] text-[11px] font-semibold whitespace-nowrap shrink-0 ${BADGE_CLASSES[tone]} ${className}`}
  >
    {icon && <V2Icon name={icon} size={12} />}
    {children}
  </span>
);

/* ============================================================================
   SwitchToggle — 44px 터치 영역 + 스프링 노브 스위치
   ============================================================================ */
export const SwitchToggle: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  size?: 'md' | 'sm';
  disabled?: boolean;
}> = ({ checked, onChange, ariaLabel, size = 'md', disabled = false }) => {
  const isSm = size === 'sm';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative shrink-0 rounded-full border-0 transition-colors after:content-[''] after:absolute after:-inset-y-2 after:-inset-x-1 ${
        isSm ? 'w-[38px] h-[22px]' : 'w-[44px] h-[26px]'
      } ${checked ? 'bg-accent' : 'bg-line-strong'} ${
        disabled ? 'opacity-35 cursor-not-allowed' : 'cursor-pointer'
      }`}
    >
      <span
        aria-hidden="true"
        className={`block rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.25)] transition-transform duration-200 ${
          isSm ? 'w-4 h-4' : 'w-5 h-5'
        } ${
          checked
            ? isSm
              ? 'translate-x-[19px] bg-white dark:bg-[#0D0F15]'
              : 'translate-x-[21px] bg-white dark:bg-[#0D0F15]'
            : 'translate-x-[3px] bg-[var(--knob)]'
        }`}
      />
    </button>
  );
};

/* ============================================================================
   SectionHeader — 펼친 목록(open list) 섹션 머리글
   ============================================================================ */
export const SectionHeader: React.FC<{
  title: string;
  icon?: V2IconName;
  iconColor?: string;
  count?: number;
  meta?: string;
  action?: { label: string; onClick: () => void };
  className?: string;
}> = ({ title, icon, iconColor, count, meta, action, className = '' }) => (
  <div className={`flex items-center justify-between gap-2 min-h-[34px] mb-1 ${className}`}>
    <div className="flex items-center gap-1.5 min-w-0">
      {icon && (
        <span className="flex shrink-0" style={iconColor ? { color: iconColor } : undefined}>
          <V2Icon name={icon} size={18} />
        </span>
      )}
      <h2 className="text-[17px] font-bold tracking-[-0.01em] text-ink truncate">{title}</h2>
      {typeof count === 'number' && (
        <span className="min-w-[22px] h-[22px] px-[7px] rounded-full bg-accent-soft text-accent-ink text-[13px] font-bold inline-grid place-items-center">
          {count}
        </span>
      )}
      {meta && <span className="text-[12px] text-ink-3 whitespace-nowrap">{meta}</span>}
    </div>
    {action && (
      <button
        type="button"
        onClick={action.onClick}
        className="text-[12.5px] font-semibold text-accent-ink inline-flex items-center gap-0.5 min-h-[36px] pl-1.5 whitespace-nowrap shrink-0"
      >
        <span>{action.label}</span>
        <V2Icon name="chev" size={14} />
      </button>
    )}
  </div>
);

/* ============================================================================
   NoticeBanner — 안내 · 경고 노트 박스
   ============================================================================ */
export const NoticeBanner: React.FC<{
  tone?: 'info' | 'warn';
  icon?: V2IconName;
  children: React.ReactNode;
  className?: string;
}> = ({ tone = 'info', icon, children, className = '' }) => (
  <div
    className={`mx-4 mt-2.5 px-3.5 py-3 rounded-surface flex gap-2.5 text-[13px] leading-[19px] text-ink-2 ${
      tone === 'warn' ? 'bg-soon-soft' : 'bg-surface'
    } ${className}`}
  >
    <span
      className={`shrink-0 mt-0.5 ${tone === 'warn' ? 'text-soon-ink' : 'text-ink-2'}`}
    >
      <V2Icon name={icon || (tone === 'warn' ? 'warn' : 'info')} size={18} />
    </span>
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

/* ============================================================================
   EmptyState — 빈 상태
   ============================================================================ */
export const EmptyState: React.FC<{
  icon?: V2IconName;
  title?: string;
  description: string;
  action?: { label: string; onClick: () => void };
  className?: string;
}> = ({ icon = 'info', title, description, action, className = '' }) => (
  <div
    className={`py-10 px-6 text-center text-[13px] text-ink-3 flex flex-col items-center gap-2.5 ${className}`}
  >
    <V2Icon name={icon} size={34} className="text-line-strong" />
    {title && <p className="text-[15px] font-semibold text-ink-2">{title}</p>}
    <p className="leading-[1.5] max-w-[280px]">{description}</p>
    {action && (
      <button
        type="button"
        onClick={action.onClick}
        className="mt-1 h-10 px-4 rounded-surface bg-accent text-on-accent text-[13.5px] font-semibold"
      >
        {action.label}
      </button>
    )}
  </div>
);
