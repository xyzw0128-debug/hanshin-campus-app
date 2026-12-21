import React, { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useBackHandler } from '../services/backNav';

interface SubjectFilterProps {
  subjects: string[];
  selectedSubject: string;
  onSelectSubject: (sub: string) => void;
}

/**
 * 과목별 필터: "선택: 전체 ⌄"를 누르면 과목 목록이 작은 창으로 열림.
 * 듣는 과목이 많아도 창이 화면을 덮지 않게 높이를 제한하고 창 안에서 스크롤한다.
 * 바깥을 누르거나 안드로이드 뒤로가기로 닫힘
 */
const SubjectFilterInner: React.FC<SubjectFilterProps> = ({ subjects, selectedSubject, onSelectSubject }) => {
  const [open, setOpen] = useState(false);
  useBackHandler(open, () => setOpen(false));
  const filtered = selectedSubject !== '전체';

  const choose = (sub: string) => {
    onSelectSubject(sub);
    setOpen(false);
  };

  return (
    <div className="relative flex items-center justify-between gap-2 px-1">
      <span className="text-label-m text-on-surface-muted whitespace-nowrap">과목별 필터</span>
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`flex items-center gap-0.5 min-w-0 h-8 pl-3 pr-2 rounded-full border text-label-m transition-colors ${
          filtered
            ? 'bg-primary-container border-primary/30 text-on-primary-container'
            : 'bg-surface-container border-outline text-on-surface-variant'
        }`}
      >
        <span className="truncate">
          선택: <b>{selectedSubject}</b>
        </span>
        <ChevronDown className={`w-4 h-4 flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        // 창 안에서 목록을 위로 끌거나 옆으로 밀어도 당겨서 새로고침·하위 탭 넘기기가 되지 않게
        // (hooks/usePullToRefresh.ts, hooks/useSwipeTabs.ts)
        <div data-no-pull-refresh data-no-tab-swipe className="contents">
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div
            role="listbox"
            aria-label="과목 선택"
            className="absolute right-0 top-full mt-1.5 z-30 w-56 max-h-[min(50vh,18rem)] overflow-y-auto overscroll-contain py-1 bg-surface-container border border-outline-variant rounded-card"
          >
            {subjects.map(sub => {
              const on = sub === selectedSubject;
              return (
                <button
                  key={sub}
                  role="option"
                  aria-selected={on}
                  onClick={() => choose(sub)}
                  className={`w-full flex items-center gap-2 px-4 min-h-12 py-2 text-left text-body-m ${
                    on
                      ? 'font-bold text-on-primary-container bg-primary-container'
                      : 'text-on-surface active:bg-surface-container-high'
                  }`}
                >
                  <span className="flex-1 break-keep">{sub}</span>
                  {on && <Check className="w-4 h-4 flex-shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export const SubjectFilter = React.memo(SubjectFilterInner);
