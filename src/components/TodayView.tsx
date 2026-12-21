import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Globe, IdCard, MapPin, RefreshCw, Search, Settings, SquarePen } from 'lucide-react';
import { AppStateData, NoticeItem } from '../types';
import { useNow } from '../hooks/useNow';
import { HeaderIconButton, HeaderTitleRow } from './TabHeader';
import { formatSyncTime, formatTodayLabel, parseNoticeDate } from '../utils/date';
import { launchCampusApp } from '../utils/campusLauncher';
import { openExternal } from '../services/appShell';
import { LMS_BASE } from '../services/lmsAuth';
import { needsConfirm, noticeReason } from '../utils/noticeReason';
import type { ScheduleItem } from '../utils/schedule';
import { deadlineStatus } from '../utils/date';
import { buildJobs, dayGap, groupJobs } from './TodoAgenda';
import { nextClass } from './TimetableBoard';
import { Card, Section } from './ui';

const WEEK = '일월화수목금토';

export const HomeHeader: React.FC<{
  lastSyncTime: string | null;
  /** 마지막 동기화 시각(ms). 오늘이 아니면 "어제 14:05"처럼 날짜를 붙여 보여 줌 */
  lastSyncAt?: number;
  isSyncing: boolean;
  onSync: () => void;
  onOpenSettings: () => void;
  onOpenSearch: () => void;
}> = ({ lastSyncTime, lastSyncAt, isSyncing, onSync, onOpenSettings, onOpenSearch }) => {
  const now = useNow();
  return (
    <HeaderTitleRow
      title={
        <>
          오늘 <span className="text-label-m text-on-surface-muted tracking-normal">{formatTodayLabel(now)}</span>
        </>
      }
    >
      <button
        onClick={onSync}
        disabled={isSyncing}
        className="flex items-center gap-1 px-1.5 min-h-12 text-label-m text-on-surface-muted tabular-nums disabled:opacity-60"
        aria-label="LMS 새로고침"
      >
        <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
        {(lastSyncAt ? formatSyncTime(lastSyncAt, now) : lastSyncTime) || '새로고침'}
      </button>
      <HeaderIconButton label="통합 검색" onClick={onOpenSearch}>
        <Search className="w-[22px] h-[22px]" />
      </HeaderIconButton>
      <HeaderIconButton label="설정" onClick={onOpenSettings}>
        <Settings className="w-[22px] h-[22px]" />
      </HeaderIconButton>
    </HeaderTitleRow>
  );
};

const span = (min: number) => (min < 60 ? `${min}분` : min % 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분` : `${min / 60}시간`);
const hm = (ms: number) => `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`;

/**
 * 오늘 화면: 다음 수업 → 바로가기 → 급한 일 3 → 새 과목 공지 → 학교 일정.
 * 스크롤 없이 한눈에 보이게, 자리가 모자라면 공지 → 급한 일 순으로 줄인다.
 */
export const TodayView: React.FC<{
  state: AppStateData;
  readIds: Set<string>;
  /** 알림을 켠 학교 일정 (급한 일에 섞음) */
  schoolDeadlines: ScheduleItem[];
  upcomingSchedule: ScheduleItem[];
  onOpenJob: (id: string) => void;
  onOpenTodo: () => void;
  onOpenOverdue: () => void;
  onOpenClasses: () => void;
  onOpenClass: (subject: { subjectNm: string; profNm: string }) => void;
  onOpenNews: () => void;
  onOpenNotice: (n: NoticeItem) => void;
  onOpenSchedule: (i: ScheduleItem) => void;
  onOpenCalendar: () => void;
}> = p => {
  const { state, readIds } = p;
  const now = useNow();
  const nowMs = now.getTime();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const timetable = state.academicData?.timetable || [];
  const next = useMemo(() => nextClass(timetable, now), [state.academicData?.timetable, nowMs]);
  const todayHas = timetable.some(t => !t.unscheduled && t.dayOfWeek === now.getDay());
  const groups = useMemo(() => groupJobs(buildJobs(state.assignments, state.lectures, nowMs), nowMs), [state.assignments, state.lectures, nowMs]);

  // 급한 일: 오늘부터 이틀 뒤까지 마감
  const urgent = useMemo(() => {
    const jobs = [...groups.today, ...groups.week]
      .filter(j => dayGap(j.ms, nowMs) <= 2)
      .map(j => ({ key: j.id, title: j.title, from: j.courseNm, ms: j.ms, open: () => p.onOpenJob(j.id) }));
    const school = p.schoolDeadlines
      .filter(i => i.deadlineMs > nowMs && dayGap(i.deadlineMs, nowMs) <= 2)
      .map(i => ({ key: i.id, title: i.title, from: '학교 일정', ms: i.deadlineMs, open: () => p.onOpenSchedule(i) }));
    return [...jobs, ...school].sort((a, b) => a.ms - b.ms);
  }, [groups, p.schoolDeadlines, nowMs]);

  const notices = useMemo(
    () =>
      state.notices
        .filter(n => !readIds.has(n.id))
        .sort((a, b) => Number(needsConfirm(b, readIds, nowMs)) - Number(needsConfirm(a, readIds, nowMs)) || parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr)),
    [state.notices, readIds, nowMs]
  );
  const event = p.upcomingSchedule[0];

  // 화면에 맞추기: 넘치면 공지 3 → 1, 그다음 급한 일 3 → 1
  const root = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(0);
  const [viewport, setViewport] = useState(0);
  useLayoutEffect(() => {
    const box = root.current?.closest('[data-scroll]') as HTMLElement | null;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setViewport(box.clientHeight));
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => setCut(0), [viewport, urgent.length, notices.length, !!event, !!next]);
  useLayoutEffect(() => {
    const box = root.current?.closest('[data-scroll]') as HTMLElement | null;
    if (box && cut < 4 && box.scrollHeight > box.clientHeight + 1) setCut(cut + 1);
  });
  const noticeMax = Math.max(1, 3 - cut);
  const urgentMax = Math.max(1, 3 - Math.max(0, cut - 2));

  const left = next && next.inDays === 0 ? next.item.startMinutes - nowMin : null;
  const todayLeft = next && next.inDays === 0 ? new Set(timetable.filter(t => !t.unscheduled && t.dayOfWeek === now.getDay() && t.startMinutes > next.item.startMinutes).map(t => t.subjectNm)).size : 0;
  const checkIn = left !== null && left <= 20 && left >= -15;

  const hero = () => {
    if (timetable.length === 0) {
      return (
        <Hero calm onClick={p.onOpenClasses} top="시간표가 아직 없어요" title="시간표 불러오기" bottom="종합정보시스템에서 받아 와요" />
      );
    }
    if (!next) return <Hero calm onClick={p.onOpenClasses} top="시간이 정해진 수업이 없어요" title="시간표 보기" bottom="" />;
    const c = next.item;
    if (next.inDays === 0) {
      return (
        <Hero
          onClick={() => p.onOpenClass(c)}
          top={next.ongoing ? `수업 중, ${span(c.endMinutes - nowMin)} 뒤 끝나요` : `${span(left!)} 뒤 수업`}
          title={c.subjectNm}
          bottom={[c.classroom, `${c.startTime}부터 ${c.endTime}까지`, todayLeft > 0 && `그다음 수업 ${todayLeft}개`].filter(Boolean).join(', ')}
        />
      );
    }
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + next.inDays);
    const when = next.inDays === 1 ? '내일' : `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`;
    return (
      <Hero
        calm
        onClick={() => p.onOpenClass(c)}
        top={todayHas ? '오늘 수업은 끝났어요' : '오늘은 수업이 없어요'}
        title={`${when} ${c.startTime}`}
        bottom={[c.subjectNm, c.classroom].filter(Boolean).join(', ')}
      />
    );
  };

  const app = (id: 'attendance' | 'library' | 'sugang') => () => {
    launchCampusApp(id).catch(e => console.warn('Campus app launch failed', e));
  };
  const quick: Array<[string, React.ComponentType<{ className?: string }>, () => void, boolean?]> = [
    ['출결', MapPin, app('attendance'), checkIn],
    ['도서관증', IdCard, app('library')],
    ['LMS', Globe, () => openExternal(LMS_BASE)],
    ['수강신청', SquarePen, app('sugang')],
  ];
  const rowClass = 'w-full min-h-[52px] px-4 py-1.5 flex items-center gap-2.5 text-left';
  const none = (text: string) => <p className="px-4 py-3.5 text-body-m text-on-surface-muted">{text}</p>;

  return (
    <div ref={root} className="space-y-1.5">
      {hero()}
      <div className="flex">
        {quick.map(([label, Icon, onClick, hot]) => (
          <button
            key={label}
            onClick={onClick}
            className={`flex-1 min-h-[56px] rounded-control flex flex-col items-center justify-center gap-1 text-label-m ${hot ? 'bg-primary text-on-primary' : 'text-on-surface'}`}
          >
            <Icon className={`w-[22px] h-[22px] ${hot ? '' : 'text-primary'}`} />
            {label}
          </button>
        ))}
      </div>
      <Section title="급한 일" action={{ label: '모두 보기', onClick: p.onOpenTodo }}>
        <Card>
          {urgent.length === 0 && none('이틀 안에 끝낼 일이 없어요.')}
          {urgent.slice(0, urgentMax).map(u => {
            const g = dayGap(u.ms, nowMs);
            const d = new Date(u.ms);
            const day = g === 0 ? '오늘' : g === 1 ? '내일' : `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`;
            return (
              <button key={u.key} onClick={u.open} className={rowClass}>
                <span className="flex-1 min-w-0">
                  <span className="block text-body-l leading-[22px] font-semibold text-on-surface truncate">{u.title}</span>
                  <span className={`block text-label-m truncate ${g === 0 ? 'text-urgent font-semibold' : 'text-on-surface-muted font-normal'}`}>
                    {u.from}, {day} {hm(u.ms)}까지{g === 0 ? `, ${deadlineStatus(u.ms, false, now).timeLeftText}` : ''}
                  </span>
                </span>
                <ChevronRight className="w-[18px] h-[18px] text-on-surface-muted flex-none" />
              </button>
            );
          })}
          {groups.overdue.length > 0 && (
            <button onClick={p.onOpenOverdue} className={rowClass}>
              <span className="flex-1 text-body-l text-on-surface">마감 지난 일 {groups.overdue.length}개</span>
              <ChevronRight className="w-[18px] h-[18px] text-on-surface-muted" />
            </button>
          )}
        </Card>
      </Section>
      <Section title="새 과목 공지" action={{ label: '모두 보기', onClick: p.onOpenNews }}>
        <Card>
          {notices.length === 0 && none('새 공지를 다 봤어요.')}
          {notices.slice(0, noticeMax).map(n => {
            const ms = parseNoticeDate(n.dateStr);
            const ago = !ms ? '' : dayGap(nowMs, ms) === 0 ? '오늘' : dayGap(nowMs, ms) === 1 ? '어제' : `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`;
            return (
              <button key={n.id} onClick={() => p.onOpenNotice(n)} className={rowClass}>
                <span className="flex-1 min-w-0">
                  <span className="block text-body-l leading-[22px] font-semibold text-on-surface truncate">{n.title}</span>
                  <span className="block text-label-m font-normal text-on-surface-muted truncate">
                    {needsConfirm(n, readIds, nowMs) && <b className="text-soon">{noticeReason(n)} </b>}
                    {[n.courseNm, ago].filter(Boolean).join(', ')}
                  </span>
                </span>
              </button>
            );
          })}
        </Card>
      </Section>
      {event && (
        <Section title="학교 일정" action={{ label: '모두 보기', onClick: p.onOpenCalendar }}>
          <Card>
            <button onClick={() => p.onOpenSchedule(event)} className={rowClass}>
              <span className="flex-1 min-w-0 text-body-l font-semibold text-on-surface truncate">{event.title}</span>
              <span className="text-body-m text-on-surface-muted whitespace-nowrap">{eventLabel(event, nowMs)}</span>
            </button>
          </Card>
        </Section>
      )}
    </div>
  );
};

function eventLabel(i: ScheduleItem, nowMs: number): string {
  const at = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return dayGap(new Date(y, m - 1, d).getTime(), nowMs);
  };
  const from = at(i.startDate);
  const to = at(i.endDate);
  return from > 0 ? `${from}일 뒤 시작` : to <= 0 ? '오늘까지' : `${to}일 남음`;
}

const Hero: React.FC<{ calm?: boolean; onClick: () => void; top: string; title: string; bottom: string }> = ({ calm, onClick, top, title, bottom }) => (
  <button
    onClick={onClick}
    className={`block w-full rounded-card px-[18px] py-3.5 text-left text-body-m ${
      calm ? 'bg-primary-container border border-outline-variant text-on-surface' : 'bg-primary text-on-primary'
    }`}
  >
    <span className="block">{top}</span>
    <b className={`block text-[20px] leading-[28px] font-bold break-keep ${calm ? 'text-primary' : ''}`}>{title}</b>
    {bottom && <span className="block">{bottom}</span>}
  </button>
);
