import React, { useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { useBackHandler } from '../services/backNav';

/** 새 화면들이 함께 쓰는 모양: 회색 바탕 위 흰 카드, 제목은 카드 밖 (docs/archive/v2-ui/design-tokens.md 맨 위 상자) */

export const Card: React.FC<{ children: React.ReactNode; /** 구분선을 카드 끝까지 */ full?: boolean }> = ({ children, full }) => (
  <div className={`bg-surface-container border border-outline-variant rounded-card overflow-hidden ${full ? 'divide-y divide-outline-variant' : 'inset-lines'}`}>
    {children}
  </div>
);

export const EmptyBox: React.FC<{ text: string }> = ({ text }) => (
  <div className="p-6 text-center bg-surface-container rounded-card border border-outline-variant">
    <p className="text-body-m text-on-surface-muted break-keep">{text}</p>
  </div>
);

/** 카드 위 제목: 옆에 개수, 오른쪽에 버튼 하나 */
export const Section: React.FC<{
  title: React.ReactNode;
  note?: React.ReactNode;
  action?: { label: string; onClick: () => void };
  id?: string;
  children: React.ReactNode;
}> = ({ title, note, action, id, children }) => (
  <section id={id} className="scroll-mt-2">
    <div className="flex items-center gap-2 px-1 min-h-9">
      <h2 className="text-title-m text-on-surface">{title}</h2>
      {note && <span className="text-body-s text-on-surface-muted">{note}</span>}
      {action && (
        <button onClick={action.onClick} className="ml-auto -my-1.5 -mr-1 px-1 min-h-12 text-body-s font-medium text-primary whitespace-nowrap">
          {action.label}
        </button>
      )}
    </div>
    {children}
  </section>
);

/** 눌러서 펼치는 카드 (끝낸 일, 지난 일정) */
export const Fold: React.FC<{ title: string; initialOpen?: boolean; children: React.ReactNode }> = ({ title, initialOpen, children }) => {
  const [open, setOpen] = useState(!!initialOpen);
  return (
    <div className="bg-surface-container border border-outline-variant rounded-card overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="w-full min-h-[52px] px-4 flex items-center justify-between text-left text-body-l font-semibold text-on-surface"
      >
        {title}
        <ChevronDown className={`w-5 h-5 text-on-surface-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="border-t border-outline-variant inset-lines">{children}</div>}
    </div>
  );
};

export const SmallButton: React.FC<{ onClick: () => void; main?: boolean; children: React.ReactNode }> = ({ onClick, main, children }) => (
  <button
    onClick={onClick}
    className={`min-h-11 px-2.5 rounded-[10px] text-body-m font-semibold whitespace-nowrap ${
      main ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface'
    }`}
  >
    {children}
  </button>
);

/** 둥근 거르기 버튼 (보이는 높이 34, 누르는 높이 44) */
export const Pill: React.FC<{ on: boolean; onClick: () => void; role?: 'tab'; children: React.ReactNode }> = ({ on, onClick, role, children }) => (
  <button
    role={role}
    aria-selected={role === 'tab' ? on : undefined}
    aria-pressed={role === 'tab' ? undefined : on}
    onClick={onClick}
    className="min-h-11 flex items-center"
  >
    <span
      className={`px-[13px] leading-8 rounded-full border text-body-m whitespace-nowrap ${
        on ? 'bg-primary border-primary text-on-primary font-bold' : 'bg-surface-container border-outline-variant text-on-surface-muted font-medium'
      }`}
    >
      {children}
    </span>
  </button>
);

/** 과목 색 네모 (색 묶음은 utils/subjectTheme.ts, 값은 index.css 의 .subj-*) */
export const SubjectDot: React.FC<{ index: number }> = ({ index }) => (
  <i aria-hidden className={`subj-${index} inline-block w-[11px] h-[11px] mr-1.5 align-[-1px] ring-1 ring-inset ring-black/10 dark:ring-white/20`} />
);

/** 아래에서 올라오는 창. 바깥·X·뒤로가기로 닫힘 (fixed: 본문 스크롤 안에서 열어도 화면 전체를 덮음) */
export const Sheet: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => {
  useBackHandler(true, onClose);
  return (
    <div data-no-tab-swipe className="fixed inset-0 !mt-0 z-40 flex flex-col justify-end">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div role="dialog" aria-label={title} className="relative w-full max-w-[560px] mx-auto max-h-[90%] overflow-y-auto no-scrollbar bg-surface-container rounded-t-sheet px-5 pt-3 pb-8">
        <div className="flex items-center justify-between">
          <h2 className="text-title-l text-on-surface">{title}</h2>
          <button onClick={onClose} aria-label="닫기" className="w-12 h-12 -mr-3 flex items-center justify-center text-on-surface">
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};
