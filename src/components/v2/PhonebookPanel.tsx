import React, { useEffect, useMemo, useState } from 'react';
import {
  fetchPhonebook,
  PHONEBOOK_CACHE_MS,
} from '../../services/phonebookScraper';
import type { PhonebookData, PhonebookEntry } from '../../types';
import { V2Icon } from './Icons';
import { EmptyState, FilterChips, NoticeBanner } from './Primitives';

const CACHE_KEY = 'hs_app_phonebook_v1';

export function loadCachedPhonebook(): PhonebookData | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PhonebookData;
    if (!parsed || !Array.isArray(parsed.entries) || typeof parsed.fetchedAt !== 'number') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveCachedPhonebook(data: PhonebookData): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch {
    // 저장 공간 부족 등은 무시
  }
}

export function sanitizeDialNumber(raw: string): string {
  // 범위·복수 표기("031-379-0114~5", "031-379-0114, 0115", "031-379-0114/5")는 첫 번호만 추출하고 *# 제외 (L7)
  const first = (raw || '').split(/[~,/;(\n]/)[0] || '';
  return first.replace(/[^0-9+-]/g, '').replace(/(?!^)\+/g, '');
}

export function dialPhoneNumber(phone: string): void {
  const cleaned = sanitizeDialNumber(phone);
  if (!cleaned) return;
  window.location.href = `tel:${cleaned}`;
}

/**
 * 교내 전화번호부 패널 (4986 부서 + 4987 교수, 7일 캐시).
 * 게스트 모드와 로그인 후 `캠퍼스 > 전화` 탭이 공용으로 사용한다.
 */
export const PhonebookPanel: React.FC<{
  onDataLoaded?: (data: PhonebookData) => void;
}> = ({ onDataLoaded }) => {
  const [data, setData] = useState<PhonebookData | null>(() => loadCachedPhonebook());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'org' | 'prof'>('all');

  const refresh = async (force = false) => {
    const cached = loadCachedPhonebook();
    const fresh =
      cached &&
      !cached.partial &&
      Date.now() - cached.fetchedAt < PHONEBOOK_CACHE_MS &&
      cached.entries.length > 0;
    if (!force && fresh) {
      setData(cached);
      onDataLoaded?.(cached);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const fetched = await fetchPhonebook();
      // M8: 부분 실패 시 기존 온전한 캐시의 누락된 kind(부서/교수)를 보존
      let next = fetched;
      if (fetched.partial && cached && cached.entries.length > 0) {
        const hasOrg = fetched.entries.some(e => e.kind === 'org');
        const hasProf = fetched.entries.some(e => e.kind === 'prof');
        const kept = [
          ...(hasOrg ? fetched.entries.filter(e => e.kind === 'org') : cached.entries.filter(e => e.kind === 'org')),
          ...(hasProf ? fetched.entries.filter(e => e.kind === 'prof') : cached.entries.filter(e => e.kind === 'prof')),
        ];
        next = { ...fetched, entries: kept };
      }
      saveCachedPhonebook(next);
      setData(next);
      onDataLoaded?.(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : '전화번호부를 불러오지 못했어요.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh(false);
  }, []);

  const entries = data?.entries || [];
  const counts = useMemo(() => {
    let org = 0;
    let prof = 0;
    for (const e of entries) {
      if (e.kind === 'org') org++;
      else prof++;
    }
    return { all: entries.length, org, prof };
  }, [entries]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = entries.filter(e => {
      if (kindFilter !== 'all' && e.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        e.dept.toLowerCase().includes(q) ||
        e.subDept.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.phone.toLowerCase().includes(q) ||
        e.room.toLowerCase().includes(q)
      );
    });

    const map = new Map<string, PhonebookEntry[]>();
    for (const item of list) {
      const groupKey = item.dept || (item.kind === 'prof' ? '교수' : '기타');
      const arr = map.get(groupKey);
      if (arr) arr.push(item);
      else map.set(groupKey, [item]);
    }
    return [...map.entries()].map(([group, items]) => ({ group, items }));
  }, [entries, kindFilter, query]);

  return (
    <div className="pb-6">
      <div className="px-4 pt-2.5 flex items-center gap-2">
        <label className="flex-1 flex items-center gap-2 h-11 px-3 rounded-card bg-surface text-ink-3">
          <V2Icon name="search" size={18} />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="부서, 학과, 교수, 하는 일로 찾기"
            aria-label="교내 전화번호 검색"
            className="flex-1 min-w-0 h-full bg-transparent border-0 outline-none text-[15px] text-ink placeholder:text-ink-3"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="검색어 지우기"
              className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-3"
            >
              <V2Icon name="close" size={15} />
            </button>
          )}
        </label>
        <button
          type="button"
          onClick={() => void refresh(true)}
          disabled={loading}
          aria-label="전화번호부 새로고침"
          className="w-11 h-11 rounded-card bg-surface text-ink-2 inline-flex items-center justify-center shrink-0 active:bg-surface-2 disabled:opacity-50"
        >
          <V2Icon name="sync" size={18} className={loading ? 'animate-spin text-accent' : ''} />
        </button>
      </div>

      <FilterChips<'all' | 'org' | 'prof'>
        value={kindFilter}
        onChange={setKindFilter}
        options={[
          { id: 'all', label: '전체', count: counts.all },
          { id: 'org', label: '부서·학과', count: counts.org },
          { id: 'prof', label: '교수', count: counts.prof },
        ]}
      />

      {data?.partial && (
        <NoticeBanner tone="warn" icon="warn">
          <div className="flex items-center justify-between gap-2">
            <span>일부 목록만 불러왔어요. 다시 시도하면 전체 번호를 가져와요.</span>
            <button
              type="button"
              onClick={() => void refresh(true)}
              className="text-soon-ink font-bold whitespace-nowrap"
            >
              재시도
            </button>
          </div>
        </NoticeBanner>
      )}

      {error && entries.length > 0 && (
        <NoticeBanner tone="warn" icon="warn">
          <div className="flex items-center justify-between gap-2">
            <span>새로고침하지 못해 저장된 번호를 보여 드려요. ({error})</span>
            <button
              type="button"
              onClick={() => void refresh(true)}
              className="text-soon-ink font-bold whitespace-nowrap"
            >
              재시도
            </button>
          </div>
        </NoticeBanner>
      )}

      {error && entries.length === 0 && (
        <EmptyState
          icon="phone"
          title="전화번호부를 불러오지 못했어요"
          description={error}
          action={{ label: '다시 시도', onClick: () => void refresh(true) }}
        />
      )}

      {loading && entries.length === 0 && (
        <div className="px-4 pt-4 space-y-2.5">
          {[1, 2, 3, 4, 5].map(i => (
            <div key={i} className="h-14 rounded-surface bg-surface animate-pulse" />
          ))}
        </div>
      )}

      {!loading && entries.length > 0 && filteredGroups.length === 0 && (
        <EmptyState icon="phone" description="찾는 부서나 번호가 없어요." />
      )}

      {filteredGroups.map(({ group, items }) => (
        <section key={group}>
          <div className="flex items-baseline justify-between px-4 pt-4 pb-1.5 text-[13px] font-semibold text-ink-2">
            <span>{group}</span>
            <span className="text-[11px] font-medium text-ink-3">{items.length}</span>
          </div>
          <div className="mx-4 rounded-surface bg-surface overflow-hidden divide-y divide-line">
            {items.map((item, idx) => {
              const title = item.kind === 'prof' ? item.name || item.subDept : item.subDept || item.dept;
              const metaParts = [
                item.kind === 'prof' && item.subDept ? item.subDept : '',
                item.room ? item.room : '',
                item.phone,
              ].filter(Boolean);
              return (
                <div
                  key={`${item.kind}-${item.dept}-${title}-${item.phone}-${idx}`}
                  className="flex items-center gap-3 px-4 py-2.5 min-h-[54px]"
                >
                  <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <span className="text-[15px] font-medium text-ink truncate">{title}</span>
                    <span className="text-[12px] text-ink-2 truncate">{metaParts.join(' · ')}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => dialPhoneNumber(item.phone)}
                    aria-label={`${title} (${item.phone})에 전화 걸기`}
                    className="w-11 h-11 rounded-full bg-ok-soft text-ok inline-flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                  >
                    <V2Icon name="phone" size={18} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {entries.length > 0 && (
        <p className="px-4 pt-3 text-[11px] text-ink-3">
          한신대 홈페이지 교내·교수 전화번호 안내({entries.length}건 · 7일 캐시)
        </p>
      )}
    </div>
  );
};
