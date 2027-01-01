import React, { useRef, useState } from 'react';
import { termKey } from '../../utils/academicTerm';
import type { TermRef } from '../../types';
import { FilterChips } from './Primitives';

/**
 * 지난 학기 고르기 (수업 탭의 시간표·출결 공용).
 * 아직 받지 않은 학기를 고르면 그때 한 번 받고, 받은 것은 저장해 다시 묻지 않는다.
 */
export function usePastTerms<T extends TermRef>(o: {
  terms: T[];
  /** 지금 화면이 기본으로 보여 주는 학기 */
  base: TermRef | undefined;
  /** 이 학기를 서버에서 받아야 하는지 */
  needsLoad: (t: T) => boolean;
  load: (t: T) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [loading, setLoading] = useState('');
  const [failed, setFailed] = useState('');
  const baseKey = o.base ? termKey(o.base) : '';
  const picked = open ? o.terms.find(t => termKey(t) === key) : undefined;

  // 받는 동안 다른 학기를 고를 수 있으므로 늘 마지막 값을 봄
  const latest = useRef(o);
  latest.current = o;
  const wanted = useRef('');
  const busy = useRef(false);

  const pick = async (k: string) => {
    setKey(k);
    setFailed('');
    wanted.current = k;
    if (busy.current) return; // 지금 받는 것이 끝나면 아래 반복이 이어서 받음
    busy.current = true;
    // 한 번에 하나씩: 받는 사이 고른 학기가 바뀌었으면 마지막에 고른 것만 더 받음
    try {
      for (let done = ''; wanted.current !== done; ) {
        const cur = wanted.current;
        const { terms, base, needsLoad, load } = latest.current;
        const t = terms.find(x => termKey(x) === cur);
        if (t && !(base && termKey(base) === cur) && needsLoad(t)) {
          setLoading(cur);
          const ok = await load(t).catch(() => false);
          if (!ok && wanted.current === cur) setFailed(cur);
        }
        done = cur;
      }
    } finally {
      busy.current = false;
      setLoading('');
    }
  };

  return {
    open,
    key,
    pick,
    /** 기본 화면과 다른 학기를 보고 있으면 그 학기 */
    other: picked && key !== baseKey ? picked : undefined,
    isLoading: !!loading,
    hasFailed: !!failed && failed === key,
    toggle: () => {
      setOpen(!open);
      if (open) wanted.current = ''; // 접으면 기다리던 학기는 받지 않음
      else pick(baseKey || (o.terms[0] ? termKey(o.terms[0]) : ''));
    },
  };
}

export const PastToggle: React.FC<{ open: boolean; what: string; onClick: () => void }> = ({ open, what, onClick }) => (
  <button
    type="button"
    aria-expanded={open}
    onClick={onClick}
    className="mt-3 w-full h-10 rounded-surface bg-bg text-ink text-[13.5px] font-semibold"
  >
    {open ? `지난 ${what} 접기` : `지난 ${what} 보기`}
  </button>
);

export function TermChips<T extends TermRef>({ terms, value, label, onPick }: { terms: T[]; value: string; label: (t: T) => string; onPick: (key: string) => void }) {
  if (!terms.length) return null;
  return <FilterChips ariaLabel="학기 고르기" value={value} onChange={onPick} options={terms.map(t => ({ id: termKey(t), label: label(t) }))} />;
}

/** 고른 학기를 받는 중·실패·기록 없음 안내 */
export const PastNotice: React.FC<{ isLoading: boolean; hasFailed: boolean; empty: string; onRetry: () => void }> = ({ isLoading, hasFailed, empty, onRetry }) => (
  <div className="mx-4 mt-2 p-5 rounded-card bg-surface text-center text-[13.5px] text-ink-2" role="status">
    {isLoading ? '불러오는 중이에요...' : hasFailed ? '받지 못했어요.' : empty}
    {hasFailed && !isLoading && (
      <button type="button" onClick={onRetry} className="mt-3 w-full h-10 rounded-surface bg-bg text-ink font-semibold">
        다시 불러오기
      </button>
    )}
  </div>
);
