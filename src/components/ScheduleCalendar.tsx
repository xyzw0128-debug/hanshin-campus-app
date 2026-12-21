import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ScheduleItem } from '../utils/schedule';
import { useNow } from '../hooks/useNow';
import { dayGap } from './TodoAgenda';
import { Card, EmptyBox, Fold, Section } from './ui';

const WEEK = '일월화수목금토';
const DAY = 86_400_000;
const isoMs = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};
const md = (ms: number) => `${new Date(ms).getMonth() + 1}월 ${new Date(ms).getDate()}일`;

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

/** 학사 > 일정: 달력 + 고른 날의 일정 + 다가오는 일정 (학사일정과 종합정보 신청 기간) */
export const ScheduleCalendar: React.FC<{
  items: ScheduleItem[];
  onOpen: (i: ScheduleItem) => void;
  emptyHint?: string;
  /** 없으면(로그인 전) 숨김 */
  onOpenAlerts?: () => void;
}> = ({ items, onOpen, emptyHint, onOpenAlerts }) => {
  const nowMs = useNow().getTime();
  const n = new Date(nowMs);
  const today = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  const [monthOffset, setMonthOffset] = useState(0);
  const [picked, setPicked] = useState<number | null>(null); // null = 오늘 (자정이 지나면 따라감)
  const sel = picked ?? today;
  const events = useMemo(
    () => assignLanes(items.filter(i => !i.long).map(i => ({ item: i, from: isoMs(i.startDate), to: isoMs(i.endDate) }))),
    [items]
  );
  if (items.length === 0) {
    return <EmptyBox text={emptyHint || '일정을 아직 불러오지 않았어요. 위의 새로고침을 눌러 주세요.'} />;
  }

  const month = new Date(n.getFullYear(), n.getMonth() + monthOffset, 1);
  const lastDate = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Array.from(
    { length: Math.ceil((month.getDay() + lastDate) / 7) * 7 },
    (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - month.getDay() + i)
  );
  const onDay = events.filter(r => r.from <= sel && sel <= r.to).sort((a, b) => a.to - b.to);
  const upcoming = events.filter(r => r.from > Math.max(sel, today));
  const past = events.filter(r => r.to < today && r.to >= today - 60 * DAY).sort((a, b) => b.to - a.to);
  const long = items.filter(i => i.long);

  const row = (i: ScheduleItem) => {
    const from = isoMs(i.startDate);
    const to = isoMs(i.endDate);
    const left = dayGap(to, nowMs);
    const until = dayGap(from, nowMs);
    const closed = i.deadlineMs <= nowMs;
    const end = i.long ? '' : closed ? '지남' : until > 0 ? `${until}일 뒤 시작` : left === 0 ? '오늘 마감' : `${left}일 남음`;
    return (
      <button key={i.id} onClick={() => onOpen(i)} className="w-full min-h-[56px] px-4 py-2.5 flex items-center gap-3 text-left">
        <span className="flex-1 min-w-0">
          <span className="block text-body-l font-semibold text-on-surface break-keep">{i.title}</span>
          <span className="block text-body-s text-on-surface-muted">
            {i.program ? '이룸 비교과 신청 · ' : ''}
            {new Date(to).getFullYear() > 2100 ? '언제나' : from === to ? md(from) : `${md(from)}부터 ${md(to)}까지`}
          </span>
        </span>
        <span className={`text-body-m whitespace-nowrap ${!closed && until <= 0 && left <= 1 ? 'text-urgent font-bold' : 'text-on-surface-muted'}`}>{end}</span>
      </button>
    );
  };
  const arrow = 'w-12 h-12 flex items-center justify-center text-on-surface';

  return (
    <div className="space-y-3">
      <div className="bg-surface-container border border-outline-variant rounded-card px-3 pt-1 pb-3">
        <div className="flex items-center pl-1">
          <b className="flex-1 text-[18px] font-bold text-on-surface">
            {month.getFullYear()}년 {month.getMonth() + 1}월
          </b>
          {(monthOffset !== 0 || sel !== today) && (
            <button
              onClick={() => {
                setMonthOffset(0);
                setPicked(null);
              }}
              className="min-h-12 px-2 text-body-m font-semibold text-primary"
            >
              오늘
            </button>
          )}
          <button onClick={() => setMonthOffset(monthOffset - 1)} aria-label="이전 달" className={arrow}>
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button onClick={() => setMonthOffset(monthOffset + 1)} aria-label="다음 달" className={arrow}>
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
        <div className="grid grid-cols-7 text-center">
          {[...WEEK].map(w => (
            <span key={w} className="pt-1 pb-2 text-label-m text-on-surface-muted">
              {w}
            </span>
          ))}
          {cells.map(d => {
            const ms = d.getTime();
            const isToday = ms === today;
            const isSel = ms === sel;
            const es = events.filter(r => r.from <= ms && ms <= r.to);
            return (
              <button
                key={ms}
                onClick={() => setPicked(ms === today ? null : ms)}
                aria-pressed={isSel}
                aria-label={`${md(ms)}, 일정 ${es.length}개`}
                className="relative h-14 pt-0.5 flex flex-col items-center"
              >
                <b
                  className={`w-[30px] h-[30px] leading-[28px] rounded-full text-body-m !leading-[28px] tabular-nums ${
                    isToday
                      ? 'bg-primary text-on-primary font-bold'
                      : isSel
                      ? 'ring-2 ring-inset ring-primary font-bold text-on-surface'
                      : d.getMonth() !== month.getMonth()
                      ? 'font-normal text-on-surface-muted'
                      : 'font-medium text-on-surface'
                  }`}
                >
                  {d.getDate()}
                </b>
                {es
                  .filter(r => r.lane < 3)
                  .map(r => (
                    <i
                      key={r.item.id}
                      className="absolute h-1 bg-primary/40"
                      style={{ top: 36 + r.lane * 6, left: r.from === ms ? 5 : 0, right: r.to === ms ? 5 : 0 }}
                    />
                  ))}
              </button>
            );
          })}
        </div>
      </div>
      <Section
        title={sel === today ? '오늘' : `${md(sel)} ${WEEK[new Date(sel).getDay()]}요일`}
        note={onDay.length > 0 ? `일정 ${onDay.length}개` : undefined}
      >
        {onDay.length > 0 ? <Card>{onDay.map(r => row(r.item))}</Card> : <EmptyBox text="이 날은 일정이 없어요." />}
      </Section>
      {upcoming.length > 0 && (
        <Section title="다가오는 일정">
          <Card>{upcoming.map(r => row(r.item))}</Card>
        </Section>
      )}
      {(long.length > 0 || past.length > 0) && (
        <Section title="나머지">
          <div className="space-y-2">
            {long.length > 0 && <Fold title={`오래 열려 있는 기간 ${long.length}개`}>{long.map(row)}</Fold>}
            {past.length > 0 && <Fold title={`지난 일정 ${past.length}개`}>{past.map(r => row(r.item))}</Fold>}
          </div>
        </Section>
      )}
      {onOpenAlerts && (
        <button onClick={onOpenAlerts} className="w-full min-h-12 text-body-m font-semibold text-primary">
          알림 받을 일정 고르기
        </button>
      )}
    </div>
  );
};
