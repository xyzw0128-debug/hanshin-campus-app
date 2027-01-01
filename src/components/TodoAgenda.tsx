import React, { useEffect, useMemo, useState } from 'react';
import { AssignmentItem, LectureItem } from '../types';
import { deadlineStatus, formatDeadlineDateTime } from '../utils/date';
import { isActiveAssignment, isActiveLecture, isQuizItem } from '../utils/lmsItems';
import { parseLectureDeadline, stripLectureProgress } from '../services/lmsScraper';
import { LMS_BASE } from '../services/lmsAuth';
import { addDeadlineToCalendar, openExternal } from '../services/appShell';
import { useNow } from '../hooks/useNow';
import { Card, EmptyBox, Fold, Section, SmallButton, SubjectDot } from './ui';

const WEEK = '일월화수목금토';
const DAY = 86_400_000;
const startOfDay = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
/** 달력 날짜 차이 (오늘 0, 내일 1) */
export const dayGap = (ms: number, nowMs: number) => (Number.isFinite(ms) ? Math.round((startOfDay(ms) - startOfDay(nowMs)) / DAY) : Infinity);
/** 마감까지 남은 날. 자정(00:00) 마감은 전날까지로 셈 (표시도 '…20일 24:00', utils/nonsubject.ts displayEnd) */
export const dueDayGap = (ms: number, nowMs: number) => dayGap(ms - 1, nowMs);
const md = (ms: number) => `${new Date(ms).getMonth() + 1}월 ${new Date(ms).getDate()}일`;
const hm = (ms: number) => `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`;

/** 과제·퀴즈·강의를 한 모양으로 */
export interface Job {
  id: string;
  kind: '과제' | '퀴즈' | '강의';
  courseId: string;
  courseNm: string;
  title: string;
  ms: number; // 마감 없음 = Infinity
  live: boolean; // 마감 전이고 아직 안 함
  done: boolean;
  percent?: number;
  assignment?: AssignmentItem;
  rawDeadline: string;
}

export function buildJobs(assignments: AssignmentItem[], lectures: LectureItem[], nowMs: number): Job[] {
  const ms = (v: number) => (Number.isFinite(v) ? v : Infinity);
  const jobs: Job[] = [
    ...assignments.map(
      (a): Job => ({
        id: a.id,
        kind: isQuizItem(a) ? '퀴즈' : '과제',
        courseId: a.courseId,
        courseNm: a.courseNm,
        title: a.title,
        ms: a.deadlineDate ? ms(new Date(a.deadlineDate).getTime()) : Infinity,
        live: isActiveAssignment(a, nowMs),
        done: a.isSubmitted,
        assignment: a,
        rawDeadline: a.deadlineStr,
      })
    ),
    ...lectures.map(
      (l): Job => ({
        id: l.id,
        kind: '강의',
        courseId: l.courseId,
        courseNm: l.courseNm,
        title: stripLectureProgress(l.title),
        ms: ms(parseLectureDeadline(l.periodStr)),
        live: isActiveLecture(l, nowMs),
        done: l.isAttended,
        percent: l.progressPercent,
        rawDeadline: l.periodStr,
      })
    ),
  ];
  return jobs.sort((x, y) => (x.ms === y.ms ? 0 : x.ms < y.ms ? -1 : 1));
}

/** 오늘 / 7일 안 / 마감 지난 일 / 그 뒤·마감 없음 / 끝낸 일 */
export function groupJobs(jobs: Job[], nowMs: number) {
  const live = jobs.filter(j => j.live);
  const recentFirst = (a: Job, b: Job) => (a.ms === b.ms ? 0 : !Number.isFinite(a.ms) ? 1 : !Number.isFinite(b.ms) ? -1 : b.ms - a.ms);
  return {
    today: live.filter(j => dayGap(j.ms, nowMs) <= 0),
    week: live.filter(j => dayGap(j.ms, nowMs) > 0 && dayGap(j.ms, nowMs) < 7),
    later: live.filter(j => dayGap(j.ms, nowMs) >= 7),
    overdue: jobs.filter(j => !j.done && !j.live).sort(recentFirst),
    done: jobs.filter(j => j.done).sort(recentFirst),
  };
}

export const TodoAgenda: React.FC<{
  assignments: AssignmentItem[];
  lectures: LectureItem[];
  colors: Map<string, number>;
  onOpenAssignment: (a: AssignmentItem) => void;
  /** 없으면(과목 화면 안) '과목 보기'를 숨김 */
  onOpenCourse?: (courseId: string) => void;
  /** 저장된 과목이 없을 때(첫 동기화 전) */
  notSynced?: boolean;
  /** 다른 화면에서 이 항목을 펼친 채로 열기 ('overdue' = 마감 지난 일로) */
  focusId?: string | null;
  onFocused?: () => void;
  /** 과목 화면: 날짜로 묶지 않고 남은 일과 끝난 일 둘로 */
  compact?: boolean;
}> = ({ assignments, lectures, colors, onOpenAssignment, onOpenCourse, notSynced, focusId, onFocused, compact }) => {
  const nowMs = useNow().getTime();
  const [expanded, setExpanded] = useState<string | null>(null);
  const g = useMemo(() => groupJobs(buildJobs(assignments, lectures, nowMs), nowMs), [assignments, lectures, nowMs]);
  const total = g.today.length + g.week.length + g.later.length + g.overdue.length + g.done.length;
  // 접힌 묶음 안의 항목으로 왔으면 그 묶음을 펼쳐 둠
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!focusId) return;
    setExpanded(focusId);
    setOpenedFor(focusId);
    const t = setTimeout(() => {
      document.getElementById(focusId === 'overdue' ? 'todo-overdue' : `todo-${focusId}`)?.scrollIntoView({ block: focusId === 'overdue' ? 'start' : 'center' });
      onFocused?.();
    }, 60);
    return () => clearTimeout(t);
  }, [focusId]);

  if (total === 0) return <EmptyBox text={notSynced ? '아직 LMS에서 받은 것이 없어요. 위의 새로고침을 눌러 주세요.' : '할 일이 없어요.'} />;

  const row = (j: Job, dateCol?: boolean) => {
    const gap = dayGap(j.ms, nowMs);
    const open = expanded === j.id;
    const d = new Date(j.ms);
    const inWeek = dateCol !== undefined;
    const end = j.done
      ? j.kind === '강의'
        ? '다 들음'
        : '제출함'
      : gap === Infinity
      ? '마감 없음'
      : !j.live
      ? `${gap === 0 ? '오늘' : gap === -1 ? '어제' : md(j.ms)} 마감`
      : inWeek
      ? hm(j.ms)
      : gap === 0
      ? `오늘 ${hm(j.ms)}`
      : gap === 1
      ? `내일 ${hm(j.ms)}`
      : md(j.ms);
    const hot = j.live && (gap === 0 || j.ms - nowMs < DAY);
    const info = j.done
      ? 'LMS에서 완료를 확인했어요.'
      : gap === Infinity
      ? '마감일이 정해지지 않았어요.'
      : !j.live
      ? `${formatDeadlineDateTime(j.ms)}에 마감이 지났어요.`
      : `${gap === 0 ? `오늘 ${hm(j.ms)}` : gap === 1 ? `내일 ${hm(j.ms)}` : formatDeadlineDateTime(j.ms)}까지, ${deadlineStatus(j.ms, false, new Date(nowMs)).timeLeftText.replace('남음', '남았어요.')}`;
    return (
      <div key={j.id} id={`todo-${j.id}`}>
        <button onClick={() => setExpanded(open ? null : j.id)} aria-expanded={open} className="w-full min-h-[56px] px-4 py-2.5 flex items-center gap-3 text-left">
          {inWeek && (
            <span className="w-11 flex-none self-start text-label-m text-on-surface-muted">
              {dateCol && (
                <>
                  <b className="block text-[18px] leading-6 font-bold text-on-surface tabular-nums">{d.getDate()}</b>
                  {gap === 1 ? '내일' : `${WEEK[d.getDay()]}요일`}
                </>
              )}
            </span>
          )}
          <span className="flex-1 min-w-0">
            <span className={`block text-body-l font-semibold break-keep ${j.done ? 'text-on-surface-variant' : 'text-on-surface'}`}>{j.title}</span>
            <span className="block text-body-m text-on-surface-muted">
              <SubjectDot index={colors.get(j.courseId) ?? 0} />
              {onOpenCourse ? `${j.courseNm} ` : ''}
              {j.kind}
              {j.percent !== undefined && !j.done ? ` ${j.percent}%` : ''}
            </span>
          </span>
          <span className={`text-body-m tabular-nums whitespace-nowrap ${hot ? 'text-urgent font-bold' : 'text-on-surface-muted font-medium'}`}>{end}</span>
        </button>
        {open && (
          <div className={`pb-4 pr-4 ${inWeek ? 'pl-[72px]' : 'pl-4'}`}>
            <p className="text-body-m text-on-surface-muted break-keep">{info}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {!j.done && (
                <SmallButton main onClick={() => openExternal(LMS_BASE)}>
                  LMS 열기
                </SmallButton>
              )}
              {j.assignment && <SmallButton onClick={() => onOpenAssignment(j.assignment!)}>자세히</SmallButton>}
              {j.live && Number.isFinite(j.ms) && (
                <SmallButton
                  onClick={() =>
                    addDeadlineToCalendar({ title: j.title, courseNm: j.courseNm, deadlineMs: j.ms, deadlineStr: j.rawDeadline }).catch(e =>
                      alert(e?.message || '캘린더를 열 수 없습니다.')
                    )
                  }
                >
                  캘린더
                </SmallButton>
              )}
              {onOpenCourse && <SmallButton onClick={() => onOpenCourse(j.courseId)}>과목 보기</SmallButton>}
            </div>
          </div>
        )}
      </div>
    );
  };

  if (compact) {
    const live = [...g.today, ...g.week, ...g.later];
    const past = [...g.overdue, ...g.done];
    return (
      <div className="space-y-2">
        {live.length > 0 ? <Card>{live.map(j => row(j))}</Card> : <EmptyBox text="남은 할 일이 없어요." />}
        {past.length > 0 && <Fold title={`끝났거나 지난 일 ${past.length}개`}>{past.map(j => row(j))}</Fold>}
      </div>
    );
  }
  const inFold = (list: Job[]) => list.some(j => j.id === openedFor);
  return (
    <div className="space-y-3">
      {g.today.length + g.week.length + g.later.length === 0 && <EmptyBox text="남은 할 일이 없어요." />}
      {g.today.length > 0 && (
        <Section title="오늘" note={`${g.today.length}개`}>
          <Card>{g.today.map(j => row(j))}</Card>
        </Section>
      )}
      {g.week.length > 0 && (
        <Section title="7일 안" note={`${g.week.length}개`}>
          <Card>{g.week.map((j, i) => row(j, i === 0 || dayGap(g.week[i - 1].ms, nowMs) !== dayGap(j.ms, nowMs)))}</Card>
        </Section>
      )}
      {g.overdue.length > 0 && (
        <Section id="todo-overdue" title="마감 지난 일" note={`${g.overdue.length}개`}>
          {g.overdue.length > 5 ? (
            <div className="space-y-2">
              <Card>{g.overdue.slice(0, 3).map(j => row(j))}</Card>
              <Fold key={openedFor || ''} title={`더 오래된 것 ${g.overdue.length - 3}개`} initialOpen={inFold(g.overdue.slice(3))}>
                {g.overdue.slice(3).map(j => row(j))}
              </Fold>
            </div>
          ) : (
            <Card>{g.overdue.map(j => row(j))}</Card>
          )}
        </Section>
      )}
      {(g.later.length > 0 || g.done.length > 0) && (
        <Section title="나머지">
          <div className="space-y-2">
            {g.later.length > 0 && (
              <Fold key={`l${openedFor || ''}`} title={`7일 뒤부터, 마감 없음 ${g.later.length}개`} initialOpen={inFold(g.later)}>
                {g.later.map(j => row(j))}
              </Fold>
            )}
            {g.done.length > 0 && (
              <Fold key={`d${openedFor || ''}`} title={`끝낸 일 ${g.done.length}개`} initialOpen={inFold(g.done)}>
                {g.done.map(j => row(j))}
              </Fold>
            )}
          </div>
        </Section>
      )}
    </div>
  );
};
