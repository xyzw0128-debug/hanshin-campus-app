import React from 'react';

/**
 * 탭 상단 바의 구성 요소. 상단 바는 App이 본문 스크롤 영역 밖에 그려서
 * 목록을 내려도 제목·버튼·하위 탭이 화면 위에 남는다.
 */

/** 제목 줄: 제목 · 보조 설명 · 오른쪽 버튼 */
export const HeaderTitleRow: React.FC<{
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ title, subtitle, children }) => (
  <div className="flex items-center gap-2 min-h-14 py-1">
    <div className="flex-1 min-w-0">
      <h1 className="text-title-l text-on-surface tracking-tight truncate">{title}</h1>
      {subtitle && (
        <p className="text-label-m text-on-surface-muted truncate">{subtitle}</p>
      )}
    </div>
    {children && <div className="flex items-center -mr-1.5">{children}</div>}
  </div>
);

export const HeaderIconButton: React.FC<{
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: React.ReactNode;
}> = ({ label, onClick, disabled, active, children }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    aria-label={label}
    className={`min-w-12 min-h-12 flex items-center justify-center rounded-full hover:bg-surface-container-high disabled:opacity-60 ${
      active ? 'text-primary' : 'text-on-surface'
    }`}
  >
    {children}
  </button>
);

export interface HeaderTab<T extends string> {
  id: T;
  label: string;
  /** 진행 중·안 읽은 항목 수 (0이면 숨김) */
  badge?: number;
}

/** 상단 바 아래 끝에 붙는 하위 탭 (선택한 탭에 밑줄) */
export function HeaderTabs<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: HeaderTab<T>[];
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="tablist" className="flex gap-5 overflow-x-auto no-scrollbar">
      {tabs.map(t => {
        const on = t.id === active;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.id)}
            className={`relative flex-shrink-0 flex items-center gap-1.5 min-h-12 text-body-m whitespace-nowrap transition-colors ${
              on ? 'font-bold text-primary' : 'font-semibold text-on-surface-muted'
            }`}
          >
            {t.label}
            {!!t.badge && (
              <span className="min-w-[18px] px-1 rounded-full bg-primary text-on-primary text-label-s leading-[18px] text-center">
                {t.badge > 99 ? '99+' : t.badge}
              </span>
            )}
            {on && <span className="absolute bottom-0 inset-x-0 h-0.5 bg-primary" />}
          </button>
        );
      })}
    </div>
  );
}
