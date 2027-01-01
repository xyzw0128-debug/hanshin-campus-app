import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  SCHEDULE_CATEGORIES,
  SCHEDULE_CATEGORY_COLOR,
  holidaysOf,
  scheduleCategoryLabel,
  scheduleCategoryOf,
  type ScheduleCategory,
  type ScheduleItem,
} from '../utils/schedule';
import { useNow } from '../hooks/useNow';
import { dayGap } from './TodoAgenda';
import { V2Icon } from './v2/Icons';
import { EmptyState, SectionLabel, SwitchToggle } from './v2/Primitives';

const WEEK = '일월화수목금토';
const isoMs = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};
const md = (ms: number) => `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`;
/** 달력에서 한 날짜 칸에 그리는 막대 줄 수 */
const MAX_LANES = 2;
/** 달 칩: 지금 달 기준 앞뒤로 이만큼까지만 */
const MONTH_RANGE = 12;

/** 일정마다 겹치지 않는 줄 번호를 정함 (달력에서 같은 일정이 이어진 막대로 보이게) */
export function assignLanes<T extends { from: number; to: number }>(rows: T[]): Array<T & { lane: number }> {
  const ends: number[] = [];
  return [...rows]
    .sort((a, b) => a.from - b.from || a.to - b.to)
    .map(r => {
      let lane = 0;
      while (ends[lane] !== undefined && ends[lane] >= r.from) lane++;
      ends[lane] = r.to;
      return { ...r, lane };
    });
}

export interface ScheduleCalendarProps {
  items: ScheduleItem[];
  onOpen: (i: ScheduleItem) => void;
  emptyHint?: string;
  /** 일정 하나의 알림 (로그인 상태에서만. 없으면 종 버튼을 숨김) */
  isAlertOn?: (i: ScheduleItem) => boolean;
  onToggleAlert?: (i: ScheduleItem, on: boolean) => void;
  /** 카테고리별 알림 (로그인 상태에서만) */
  alertCategories?: string[];
  onToggleCategory?: (id: ScheduleCategory, on: boolean) => void;
  /** 푸시 알림이 꺼져 있으면 종·스위치를 잠금 */
  alertsDisabled?: boolean;
}

/**
 * 캠퍼스 > 일정: 달 칩 → 7열 달력(일정 색 막대) → 카테고리 칩 → 이 달 일정 목록(개별 알림 종) → 카테고리별 알림.
 * 날짜를 누르면 그날 일정만 보고, 한 번 더 누르면 풀린다.
 */
export const ScheduleCalendar: React.FC<ScheduleCalendarProps> = ({
  items,
  onOpen,
  emptyHint,
  isAlertOn,
  onToggleAlert,
  alertCategories,
  onToggleCategory,
  alertsDisabled = false,
}) => {
  const nowMs = useNow().getTime();
  const n = new Date(nowMs);
  const today = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  const [monthOffset, setMonthOffset] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<ScheduleCategory>>(() => new Set());

  const rows = useMemo(
    () => items.filter(i => scheduleCategoryOf(i) !== 'holiday').map(item => ({ item, cat: scheduleCategoryOf(item), from: isoMs(item.startDate), to: isoMs(item.endDate) })),
    [items]
  );
  const holidays = useMemo(() => holidaysOf(items).map(h => ({ name: h.name, from: isoMs(h.startDate), to: isoMs(h.endDate) })), [items]);
  const usedCategories = useMemo(() => {
    const used = new Set(rows.map(r => r.cat));
    return SCHEDULE_CATEGORIES.filter(c => used.has(c.id));
  }, [rows]);
  const events = useMemo(() => assignLanes(rows.filter(r => !r.item.long && !hidden.has(r.cat))), [rows, hidden]);
  const long = rows.filter(r => r.item.long && !hidden.has(r.cat));

  // 달 칩: 받은 일정이 있는 첫 달부터 마지막 달까지 (지금 달은 늘 포함)
  const monthIndex = (ms: number) => (new Date(ms).getFullYear() - n.getFullYear()) * 12 + new Date(ms).getMonth() - n.getMonth();
  const offsets = useMemo(() => {
    let lo = 0;
    let hi = 0;
    for (const r of rows) {
      if (r.item.long) continue;
      lo = Math.min(lo, monthIndex(r.from));
      hi = Math.max(hi, monthIndex(r.to));
    }
    lo = Math.max(-MONTH_RANGE, lo);
    hi = Math.min(MONTH_RANGE, hi);
    return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, n.getFullYear(), n.getMonth()]);

  const chipsRef = useRef<HTMLDivElement>(null);
  const firstScroll = useRef(true);
  useEffect(() => {
    const box = chipsRef.current;
    const chip = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !chip) return;
    box.scrollTo({
      left: chip.offsetLeft - box.offsetLeft - (box.clientWidth - chip.offsetWidth) / 2,
      behavior: firstScroll.current ? 'auto' : 'smooth',
    });
    firstScroll.current = false;
  }, [monthOffset, offsets.length]);

  if (items.length === 0) {
    return <EmptyState icon="cal" description={emptyHint || '일정을 아직 불러오지 않았어요. 위의 동기화를 눌러 주세요.'} />;
  }

  const month = new Date(n.getFullYear(), n.getMonth() + monthOffset, 1);
  const lastDate = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const monthFrom = month.getTime();
  const monthTo = new Date(month.getFullYear(), month.getMonth(), lastDate).getTime();
  const list = events
    .filter(r => (picked === null ? r.from <= monthTo && r.to >= monthFrom : r.from <= picked && picked <= r.to))
    .sort((a, b) => a.from - b.from || a.to - b.to);

  const monthHolidays = holidays.filter(h => h.from <= monthTo && h.to >= monthFrom).sort((a, b) => a.from - b.from);

  const pickMonth = (offset: number) => {
    setMonthOffset(offset);
    setPicked(null);
  };
  const toggleHidden = (id: ScheduleCategory) =>
    setHidden(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const status = (r: (typeof rows)[number]) => {
    if (r.item.deadlineMs <= nowMs) return '지남';
    const until = dayGap(r.from, nowMs);
    if (until > 0) return `D-${until}`;
    const left = dayGap(r.to, nowMs);
    return left <= 0 ? '오늘 마감' : `진행 중, ${left}일 남음`;
  };

  const renderRow = (r: (typeof rows)[number]) => {
    const { item, cat, from, to } = r;
    const closed = item.deadlineMs <= nowMs;
    const always = new Date(to).getFullYear() > 2100;
    const range = always ? '언제나 · ' : from === to ? '' : `${md(from)} – ${md(to)} · `;
    const on = !closed && !!isAlertOn?.(item);
    return (
      <div key={item.id} className="flex items-center gap-3 pl-4 pr-2 py-2.5">
        <div className={`w-[50px] shrink-0 flex flex-col ${closed ? 'opacity-60' : ''}`}>
          <b className="text-[15px] leading-5 font-bold text-ink">{md(from)}</b>
          <span className="text-[11px] text-ink-3">{WEEK[new Date(from).getDay()]}요일</span>
        </div>
        <span
          aria-hidden="true"
          className="w-[3px] self-stretch rounded-full shrink-0"
          style={{ backgroundColor: SCHEDULE_CATEGORY_COLOR[cat] }}
        />
        <button
          type="button"
          onClick={() => onOpen(item)}
          className={`flex-1 min-w-0 min-h-[44px] py-0.5 flex flex-col justify-center gap-0.5 text-left ${closed ? 'opacity-60' : ''}`}
        >
          <span className="text-[15px] leading-5 font-semibold text-ink break-keep">{item.title}</span>
          <span className="text-[12px] text-ink-2">
            {range}
            {scheduleCategoryLabel(cat)}
            {always ? '' : ` · ${status(r)}`}
          </span>
        </button>
        {onToggleAlert && !closed && (
          <button
            type="button"
            aria-pressed={on}
            aria-label={`${item.title} 알림 ${on ? '끄기' : '켜기'}`}
            disabled={alertsDisabled}
            onClick={() => onToggleAlert(item, !on)}
            className={`w-11 h-11 rounded-full shrink-0 inline-flex items-center justify-center transition active:scale-90 disabled:opacity-40 ${
              on ? 'text-accent-ink' : 'text-ink-3'
            }`}
          >
            <V2Icon name={on ? 'bell' : 'bellOff'} size={20} />
          </button>
        )}
      </div>
    );
  };

  return (
    <div>
      {/* 달 고르기 */}
      <div ref={chipsRef} role="group" aria-label="월 선택" className="flex gap-1.5 px-4 pt-2.5 pb-2.5 overflow-x-auto no-scrollbar">
        {offsets.map(o => {
          const m = new Date(n.getFullYear(), n.getMonth() + o, 1);
          const active = o === monthOffset;
          return (
            <button
              key={o}
              type="button"
              aria-pressed={active}
              onClick={() => pickMonth(o)}
              className={`relative shrink-0 h-8 px-3 rounded-chip border text-[13px] font-medium whitespace-nowrap transition-colors after:content-[''] after:absolute after:-inset-y-1.5 after:inset-x-0 ${
                active ? 'bg-ink border-ink text-bg' : 'bg-bg border-line text-ink-2'
              }`}
            >
              {m.getFullYear() !== n.getFullYear() ? `${m.getFullYear()}년 ` : ''}
              {m.getMonth() + 1}월
            </button>
          );
        })}
      </div>

      {/* 넓은 화면(wide): 왼쪽 달력, 오른쪽 목록 */}
      <div className="wide:grid wide:grid-cols-2 wide:items-start">
      <div className="min-w-0">
      {/* 달력 */}
      <div className="grid grid-cols-7 gap-y-0.5 px-4">
        {[...WEEK].map(w => (
          <span key={w} aria-hidden="true" className="py-1 text-center text-[11px] text-ink-3">
            {w}
          </span>
        ))}
        {Array.from({ length: month.getDay() }, (_, i) => (
          <span key={`out${i}`} />
        ))}
        {Array.from({ length: lastDate }, (_, i) => {
          const date = new Date(month.getFullYear(), month.getMonth(), i + 1);
          const ms = date.getTime();
          const isToday = ms === today;
          const isPicked = ms === picked;
          const es = events.filter(r => r.from <= ms && ms <= r.to);
          const holiday = holidays.find(h => h.from <= ms && ms <= h.to);
          return (
            <button
              key={ms}
              type="button"
              aria-pressed={isPicked}
              aria-label={`${date.getMonth() + 1}월 ${i + 1}일${isToday ? ' 오늘' : ''}${holiday ? ` ${holiday.name}` : ''}, 일정 ${es.length}개`}
              onClick={() => setPicked(isPicked ? null : ms)}
              className={`relative h-[38px] pt-1 flex flex-col items-center text-[13px] ${
                date.getDay() === 0 || holiday ? 'text-urgent' : 'text-ink'
              }`}
            >
              <span
                className={`grid place-items-center w-6 h-6 -mt-[3px] rounded-full ${
                  isToday ? 'bg-ink text-bg font-bold' : isPicked ? 'ring-[1.5px] ring-inset ring-accent font-bold' : ''
                }`}
              >
                {i + 1}
              </span>
              {es
                .filter(r => r.lane < MAX_LANES)
                .map(r => {
                  // 막대는 주(일~토)마다 끊어 그림: 시작·일요일은 왼쪽, 끝·토요일은 오른쪽을 둥글게 들임
                  const s = r.from === ms || date.getDay() === 0;
                  const e = r.to === ms || date.getDay() === 6;
                  return (
                    <i
                      key={r.item.id}
                      aria-hidden="true"
                      className={`absolute h-[3px] opacity-90 ${s ? 'rounded-l-[2px]' : ''} ${e ? 'rounded-r-[2px]' : ''}`}
                      style={{
                        bottom: 6 - r.lane * 5,
                        left: s && e ? '30%' : s ? '20%' : 0,
                        right: s && e ? '30%' : e ? '20%' : 0,
                        backgroundColor: SCHEDULE_CATEGORY_COLOR[r.cat],
                      }}
                    />
                  );
                })}
            </button>
          );
        })}
      </div>

      {monthHolidays.length > 0 && (
        <p className="px-4 pt-2 text-[12px] leading-[17px] text-urgent break-keep">
          {monthHolidays.map(h => `${h.from === h.to ? md(h.from) : `${md(h.from)}–${md(h.to)}`} ${h.name}`).join(' · ')}
        </p>
      )}

      {/* 카테고리 보이기/숨기기 */}
      <div role="group" aria-label="카테고리 표시" className="flex gap-1.5 px-4 pt-3 pb-2 overflow-x-auto no-scrollbar v2-chips-fade">
        {usedCategories.map(c => {
          const shown = !hidden.has(c.id);
          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={shown}
              onClick={() => toggleHidden(c.id)}
              className={`relative shrink-0 h-8 px-3 rounded-chip border text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors after:content-[''] after:absolute after:-inset-y-1.5 after:inset-x-0 ${
                shown ? 'bg-accent-soft text-accent-ink border-transparent' : 'bg-bg text-ink-2 border-line'
              }`}
            >
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-[2px]"
                style={{ backgroundColor: SCHEDULE_CATEGORY_COLOR[c.id] }}
              />
              {c.label}
            </button>
          );
        })}
        <span aria-hidden="true" className="shrink-0 w-3.5" />
      </div>

      </div>

      <div className="min-w-0">
      {picked !== null && (
        <SectionLabel className="!pt-2" action={{ label: `${month.getMonth() + 1}월 전체 보기`, onClick: () => setPicked(null) }}>
          {new Date(picked).getMonth() + 1}월 {new Date(picked).getDate()}일 일정
        </SectionLabel>
      )}
      {list.length > 0 ? (
        <div className="divide-y divide-line">{list.map(renderRow)}</div>
      ) : (
        <EmptyState icon="cal" description={picked !== null ? '이 날은 일정이 없어요' : '표시할 일정이 없어요'} />
      )}

      {long.length > 0 && picked === null && (
        <>
          <SectionLabel meta={long.length}>오래 열려 있는 기간</SectionLabel>
          <div className="divide-y divide-line">{long.map(renderRow)}</div>
        </>
      )}

      {/* 카테고리별 알림 */}
      {onToggleCategory && (
        <>
          <SectionLabel>카테고리별 알림</SectionLabel>
          <div className="mx-4 rounded-surface bg-surface overflow-hidden">
            {SCHEDULE_CATEGORIES.map((c, i) => (
              <div key={c.id} className={`mx-4 min-h-[48px] flex items-center gap-3 ${i > 0 ? 'border-t border-line' : ''}`}>
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                  style={{ backgroundColor: SCHEDULE_CATEGORY_COLOR[c.id] }}
                />
                <span className="flex-1 min-w-0 text-[14px] font-medium text-ink">{c.label}</span>
                <SwitchToggle
                  size="sm"
                  checked={(alertCategories || []).includes(c.id)}
                  disabled={alertsDisabled}
                  onChange={v => onToggleCategory(c.id, v)}
                  ariaLabel={`${c.label} 알림`}
                />
              </div>
            ))}
          </div>
          <p className="px-4 pt-2.5 text-[12px] leading-[17px] text-ink-3 break-keep">
            {alertsDisabled
              ? '푸시 알림이 꺼져 있어요. 설정 > 알림에서 켜면 고를 수 있어요.'
              : '켜면 신청·납부 같은 일정의 마감 전날과 당일에 알려 드려요. 그 밖의 일정은 옆의 종을 눌러 하나씩 켤 수 있어요.'}
          </p>
        </>
      )}
      </div>
      </div>
    </div>
  );
};
