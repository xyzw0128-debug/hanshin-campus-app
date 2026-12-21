import React, { useMemo } from 'react';
import { AppStateData, AssignmentItem, HomepageNotice, LectureItem, LibraryLoan, NoticeItem } from '../types';
import { useNow } from '../hooks/useNow';
import { formatSyncTime, parseNoticeDate } from '../utils/date';
import { launchCampusApp } from '../utils/campusLauncher';
import { openExternal } from '../services/appShell';
import { LMS_BASE } from '../services/lmsAuth';
import { needsConfirm, noticeReason } from '../utils/noticeReason';
import { SCHOOL_SOURCES, followedSources } from '../data/schoolSources';
import { isSchoolRead } from '../utils/schoolRead';
import { courseColorVar } from '../utils/subjectTheme';
import { matchCourse } from '../utils/courseMatch';
import type { ScheduleItem } from '../utils/schedule';
import { buildJobs, dayGap, groupJobs } from './TodoAgenda';
import { nextClass } from './TimetableBoard';
import { mergeSchoolNotices } from './NewsViews';
import { HomeItemRing, PageHeader, SectionHeader, V2Icon, type V2IconName } from './v2';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];

const QUICK_LAUNCH: ReadonlyArray<{
  id: 'attendance' | 'library' | 'sugang' | 'lms' | 'portal';
  label: string;
  name: string;
  kind: '앱' | '웹';
  icon: V2IconName;
  url?: string;
}> = [
  { id: 'attendance', label: '전자출결', name: 'U-Check+', kind: '앱', icon: 'uchek' },
  { id: 'library', label: '도서관', name: '도서관 회원증', kind: '앱', icon: 'libcard' },
  { id: 'sugang', label: '수강신청', name: '한신대 수강신청', kind: '앱', icon: 'enroll' },
  { id: 'lms', label: 'LMS', name: 'LMS', kind: '웹', icon: 'lms', url: LMS_BASE },
  { id: 'portal', label: '종합정보', name: '종합정보시스템', kind: '웹', icon: 'portal', url: 'https://hsctis.hs.ac.kr/' },
];

const spanMin = (min: number) =>
  min < 60 ? `${min}분` : min % 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분` : `${min / 60}시간`;
const hm = (ms: number) =>
  `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`;
const mdw = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`;
};
const parseIsoEndMs = (iso: string): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], 23, 59).getTime();
};

export const HomeHeader: React.FC<{
  lastSyncTime: string | null;
  lastSyncAt?: number;
  isSyncing: boolean;
  syncPaused?: boolean;
  upcomingHint?: string;
  unreadCount?: number;
  onSync: () => void;
  onOpenSettings: () => void;
  onOpenSearch: () => void;
  onOpenAlerts?: () => void;
}> = ({
  lastSyncTime,
  lastSyncAt,
  isSyncing,
  syncPaused,
  upcomingHint,
  unreadCount = 0,
  onSync,
  onOpenSettings,
  onOpenSearch,
  onOpenAlerts,
}) => {
  const now = useNow();
  const dateLabel = `${now.getMonth() + 1}월 ${now.getDate()}일 ${DOW[now.getDay()]}요일`;
  const syncText = syncPaused
    ? '동기화 멈춤'
    : isSyncing
      ? '동기화 중'
      : (lastSyncAt ? formatSyncTime(lastSyncAt, now) : lastSyncTime) || '동기화';

  return (
    <PageHeader
      left={
        <div className="flex flex-col min-w-0">
          <b className="text-[19px] leading-6 font-bold tracking-[-0.01em] text-ink truncate">
            {dateLabel}
          </b>
          <span className="text-[12px] leading-4 text-ink-2 truncate">
            {upcomingHint || '한신대 앱'}
          </span>
        </div>
      }
      syncing={isSyncing}
      syncText={syncText}
      onSyncClick={onSync}
      onSearchClick={onOpenSearch}
      alertCount={unreadCount}
      onAlertsClick={onOpenAlerts}
      extraRight={
        !onOpenAlerts ? (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="설정"
            className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink active:bg-surface-2 shrink-0"
          >
            <V2Icon name="gear" size={21} />
          </button>
        ) : undefined
      }
    />
  );
};

/**
 * 한신대 앱 v2.0 `오늘` 화면:
 * - 수업 4상태 히어로 (수업 중 · 첫 수업 전 · 오늘 수업 끝 · 주말/수업 없음) + 전자출결 열기 버튼
 * - 5구 빠른 이동 (전자출결 · 도서관 · 수강신청 · LMS · 종합정보) — 식단표 제외(D5)
 * - 펼친 목록(open list) `마감 임박` (과제·퀴즈·강의 + 도서관 반납 조건부 통합 + 알림 켠 학교 일정)
 * - 펼친 목록 `새 소식 브리핑` (안 읽은 과목 공지 + 안 읽은 학교 공지)
 */
export const TodayView: React.FC<{
  state: AppStateData;
  readIds: Set<string>;
  colors?: Map<string, number>;
  subjectColor?: Map<string, number>;
  courseLinks?: Record<string, string>;
  todoDoneIds?: ReadonlySet<string>;
  todoHiddenIds?: ReadonlySet<string>;
  alertBoards?: string[];
  subscribedBoards?: string[];
  schoolDeadlines: ScheduleItem[];
  upcomingSchedule: ScheduleItem[];
  onOpenJob: (id: string) => void;
  onOpenAssignment?: (a: AssignmentItem) => void;
  onOpenLecture?: (l: LectureItem) => void;
  onOpenTodo: () => void;
  onOpenOverdue: () => void;
  onOpenClasses: () => void;
  onOpenClass: (subject: { subjectNm: string; profNm: string }) => void;
  onOpenNews: () => void;
  onOpenSchool?: (n: HomepageNotice) => void;
  onOpenNotice: (n: NoticeItem) => void;
  onOpenSchedule: (i: ScheduleItem) => void;
  onOpenCalendar: () => void;
  onOpenLibrary?: () => void;
}> = p => {
  const { state, readIds, colors, subjectColor, courseLinks, todoDoneIds, todoHiddenIds } = p;
  const now = useNow();
  const nowMs = now.getTime();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const timetable = state.academicData?.timetable || [];
  const next = useMemo(() => nextClass(timetable, now), [state.academicData?.timetable, nowMs]);

  const todayClasses = useMemo(
    () =>
      timetable
        .filter(t => !t.unscheduled && t.dayOfWeek === now.getDay())
        .sort((a, b) => a.startMinutes - b.startMinutes),
    [timetable, nowMs],
  );

  // 다음 수업(현재 수업 이후 오늘 남은 첫 수업)
  const afterCurrent = useMemo(() => {
    if (!next || next.inDays !== 0 || !next.ongoing) return null;
    return todayClasses.find(t => t.startMinutes >= next.item.endMinutes) || null;
  }, [next, todayClasses]);

  const chapelSeatText = useMemo(() => {
    const s = state.academicData?.chapel?.seats?.[0];
    if (!s) return '';
    return [s.floor, s.seatName].filter(Boolean).join(' ');
  }, [state.academicData?.chapel]);

  const colorForSubject = (subjectNm: string): string => {
    const idx = subjectColor?.get(subjectNm);
    if (typeof idx === 'number') return courseColorVar(idx);
    const matched = timetable.find(t => t.subjectNm === subjectNm);
    const c = matched ? matchCourse(matched, state.courses, courseLinks) : null;
    if (c && colors?.has(c.course_id)) return courseColorVar(colors.get(c.course_id)!);
    return 'var(--accent)';
  };

  const colorForCourse = (courseId: string): string =>
    colors?.has(courseId) ? courseColorVar(colors.get(courseId)!) : 'var(--accent)';

  const groups = useMemo(() => {
    const all = buildJobs(state.assignments, state.lectures, nowMs).filter(
      j => !todoHiddenIds?.has(j.id),
    );
    const adjusted = all.map(j =>
      todoDoneIds?.has(j.id) ? { ...j, done: true, live: false } : j,
    );
    return groupJobs(adjusted, nowMs);
  }, [state.assignments, state.lectures, nowMs, todoDoneIds, todoHiddenIds]);

  const totalPendingCount = groups.today.length + groups.week.length + groups.later.length;

  // 마감 임박: 3일 이내 과제·퀴즈 + 1일 이내 미수강 강의 + 도서관 대출 반납(1권 이상 시) + 3일 이내 알림 켠 일정
  type DueEntry = {
    key: string;
    title: string;
    sub: string;
    ms: number;
    percent: number;
    icon: V2IconName;
    color: string;
    urgent: boolean;
    soon: boolean;
    pill: string;
    onClick: () => void;
  };

  const dueEntries = useMemo<DueEntry[]>(() => {
    const out: DueEntry[] = [];
    for (const j of [...groups.today, ...groups.week]) {
      const dd = dayGap(j.ms, nowMs);
      const isLec = j.kind === '강의';
      if (isLec ? dd > 1 : dd > 3) continue;
      const minsLeft = Math.max(0, Math.round((j.ms - nowMs) / 60_000));
      const urgent = minsLeft < 1440;
      const soon = dd <= 3;
      const cc = colorForCourse(j.courseId);
      const ringCol = isLec ? cc : urgent ? 'var(--urgent)' : soon ? 'var(--soon)' : cc;
      const pct = isLec
        ? j.percent ?? 0
        : Math.min(100, Math.max(5, (minsLeft / (7 * 1440)) * 100));
      const pill = urgent
        ? minsLeft < 60
          ? `${minsLeft}분`
          : `${Math.floor(minsLeft / 60)}시간 ${minsLeft % 60}분`
        : dd === 0
          ? '오늘'
          : `D-${dd}`;
      out.push({
        key: j.id,
        title: j.title,
        sub: isLec
          ? `${j.courseNm} · 온라인 강의 · 진도 ${j.percent ?? 0}%`
          : `${j.courseNm} · ${j.kind} · ${mdw(j.ms)} ${hm(j.ms)}`,
        ms: j.ms,
        percent: pct,
        icon: isLec ? 'play' : j.kind === '퀴즈' ? 'quiz' : 'assign',
        color: ringCol,
        urgent,
        soon,
        pill,
        onClick: () => {
          if (j.assignment && p.onOpenAssignment) p.onOpenAssignment(j.assignment);
          else if (isLec && p.onOpenLecture) {
            const lec = state.lectures.find(l => l.id === j.id);
            if (lec) p.onOpenLecture(lec);
            else p.onOpenJob(j.id);
          } else p.onOpenJob(j.id);
        },
      });
    }

    // 도서관 대출 도서 반납 (1권 이상일 때만 조건부 통합 · D5)
    const loans: LibraryLoan[] = state.academicData?.libraryLoans?.loans || [];
    for (const loan of loans) {
      const ms = parseIsoEndMs(loan.dueDate);
      if (!Number.isFinite(ms)) continue;
      const dd = dayGap(ms, nowMs);
      const overdue = dd < 0;
      const urgent = dd <= 1;
      const soon = dd <= 3;
      out.push({
        key: `lib_${loan.regNo || loan.title}`,
        title: loan.title,
        sub: `도서관 반납 · ${loan.dueDate}까지${loan.status ? ` · ${loan.status}` : ''}`,
        ms,
        percent: overdue ? 5 : Math.min(100, Math.max(10, (dd / 14) * 100)),
        icon: 'book',
        color: urgent ? 'var(--urgent)' : soon ? 'var(--soon)' : 'var(--info)',
        urgent,
        soon,
        pill: overdue ? `${Math.abs(dd)}일 연체` : dd === 0 ? '오늘 반납' : `D-${dd}`,
        onClick: () => (p.onOpenLibrary ? p.onOpenLibrary() : openExternal('https://hslib.hs.ac.kr/lend_lend.mir')),
      });
    }

    // 알림 켠 학교 일정 (3일 이내)
    for (const s of p.schoolDeadlines) {
      const dd = dayGap(s.deadlineMs, nowMs);
      if (s.deadlineMs <= nowMs || dd > 3) continue;
      out.push({
        key: s.id,
        title: s.title,
        sub: `학교 일정 · ${s.startDate === s.endDate ? s.startDate : `${s.startDate} ~ ${s.endDate}`}`,
        ms: s.deadlineMs,
        percent: Math.min(100, Math.max(10, (dd / 7) * 100)),
        icon: 'cal',
        color: dd <= 1 ? 'var(--urgent)' : 'var(--accent)',
        urgent: dd <= 1,
        soon: dd <= 3,
        pill: dd === 0 ? '오늘' : `D-${dd}`,
        onClick: () => p.onOpenSchedule(s),
      });
    }

    return out.sort((a, b) => a.ms - b.ms);
  }, [groups, state.academicData?.libraryLoans, p.schoolDeadlines, nowMs, colors, state.lectures]);

  // 새 소식 브리핑: 안 읽은 과목 공지 + 안 읽은 학교 공지 (구독 출처, 식단 제외)
  const unreadCourseNotices = useMemo(
    () =>
      state.notices
        .filter(n => !readIds.has(n.id))
        .sort(
          (a, b) =>
            Number(needsConfirm(b, readIds, nowMs)) - Number(needsConfirm(a, readIds, nowMs)) ||
            parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr),
        ),
    [state.notices, readIds, nowMs],
  );

  const unreadSchoolNotices = useMemo(() => {
    const sources = followedSources(p.alertBoards, p.subscribedBoards).filter(s => s.id !== '1463');
    const out: Array<HomepageNotice & { sourceName: string }> = [];
    for (const src of sources) {
      const list = mergeSchoolNotices(state.homepage, src.id);
      for (const n of list) {
        if (!isSchoolRead(n, state)) {
          out.push({ ...n, sourceName: src.name });
        }
      }
    }
    return out.sort((a, b) => parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr));
  }, [state.homepage, state.schoolReads, state.schoolReadFrom, p.alertBoards, p.subscribedBoards]);

  const handleQuick = (q: (typeof QUICK_LAUNCH)[number]) => {
    if (q.url) openExternal(q.url);
    else launchCampusApp(q.id as 'attendance' | 'library' | 'sugang').catch(e => console.warn('Campus app launch failed', e));
  };

  const attSyncLabel = useMemo(() => {
    const at = state.academicData?.classAttendance?.fetchedAt;
    if (!at) return '전자출결 동기화 기록 없음';
    return `출결 기록은 ${formatSyncTime(at, now)} 동기화 기준`;
  }, [state.academicData?.classAttendance?.fetchedAt, now]);

  // 수업 4상태 히어로
  const renderHero = () => {
    if (timetable.length === 0) {
      return (
        <button
          type="button"
          onClick={p.onOpenClasses}
          className="mx-4 mt-1.5 w-[calc(100%-32px)] p-4 rounded-card bg-surface text-left active:scale-[0.985] transition-transform"
        >
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-ink-2">
            <V2Icon name="tabClass" size={14} />
            시간표가 아직 없어요
          </span>
          <div className="text-[18px] font-bold text-ink mt-1">시간표 불러오기</div>
          <div className="text-[13px] text-ink-2 mt-0.5">
            종합정보시스템에서 이번 학기 수업과 채플 좌석을 가져와요
          </div>
        </button>
      );
    }

    // 상태 1: 지금 수업 중
    if (next && next.inDays === 0 && next.ongoing) {
      const c = next.item;
      const total = Math.max(1, c.endMinutes - c.startMinutes);
      const elapsed = Math.max(0, Math.min(total, nowMin - c.startMinutes));
      const left = Math.max(0, c.endMinutes - nowMin);
      const pct = (elapsed / total) * 100;
      const cc = colorForSubject(c.subjectNm);
      return (
        <div className="mx-4 mt-1.5 rounded-card bg-surface overflow-hidden">
          <button
            type="button"
            onClick={() => p.onOpenClass(c)}
            className="block w-full px-3.5 pt-3.5 text-left"
          >
            <div className="flex items-start gap-2.5">
              <div className="flex-1 min-w-0">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-accent-ink">
                  <span className="v2-live-dot" />
                  지금 수업 중
                </span>
                <div className="text-[20px] leading-[26px] font-bold tracking-[-0.01em] text-ink mt-1 truncate">
                  {c.subjectNm}
                </div>
                <div className="flex items-center gap-2.5 flex-wrap text-[13px] text-ink-2 mt-0.5">
                  {c.classroom && (
                    <span className="inline-flex items-center gap-1">
                      <V2Icon name="pin" size={14} className="text-ink-3" />
                      {c.classroom}
                    </span>
                  )}
                  {c.profNm && (
                    <span className="inline-flex items-center gap-1">
                      <V2Icon name="person" size={14} className="text-ink-3" />
                      {c.profNm}
                    </span>
                  )}
                </div>
              </div>
              <div className="text-right shrink-0">
                <b className="block text-[28px] leading-[30px] font-semibold tracking-[-0.02em] text-ink">
                  {left}
                  <span className="text-[15px] font-medium">분</span>
                </b>
                <span className="text-[12px] text-ink-2">남음</span>
              </div>
            </div>
            <div className="mt-3">
              <div className="relative h-1.5 rounded-full bg-surface-2 overflow-hidden">
                <i
                  className="absolute inset-y-0 left-0 rounded-full v2-grow-x"
                  style={{ width: `${pct.toFixed(1)}%`, backgroundColor: cc }}
                />
              </div>
              <div className="flex justify-between text-[11px] text-ink-3 mt-1.5">
                <span>{c.startTime}</span>
                <span>
                  {elapsed}분 경과 · {total}분 중
                </span>
                <span>{c.endTime}</span>
              </div>
            </div>
          </button>

          {/* 전자출결 열기 버튼 + 마지막 동기화 기준 (장식 출석 배지 미사용) */}
          <div className="flex items-center gap-2.5 px-3.5 pt-3">
            <button
              type="button"
              onClick={() => launchCampusApp('attendance').catch(() => {})}
              className="h-10 px-3.5 rounded-surface bg-accent text-on-accent text-[14px] font-bold inline-flex items-center gap-1.5 shrink-0 active:scale-[0.97] transition-transform"
            >
              <V2Icon name="uchek" size={17} />
              전자출결 열기
            </button>
            <span className="text-[12px] text-ink-3 leading-[16px]">{attSyncLabel}</span>
          </div>

          {afterCurrent ? (
            <button
              type="button"
              onClick={() => p.onOpenClass(afterCurrent)}
              className="mt-3 w-full px-3.5 py-2.5 border-t border-line flex items-center gap-2 text-[13px] text-left active:bg-surface-2"
            >
              <span className="text-[11px] text-ink-3 shrink-0">다음</span>
              <span className="font-semibold text-ink shrink-0">{afterCurrent.startTime}</span>
              <span className="text-ink-2 truncate flex-1">
                {afterCurrent.subjectNm}
                {afterCurrent.classroom ? ` · ${afterCurrent.classroom}` : ''}
              </span>
              {afterCurrent.subjectNm.includes('채플') && chapelSeatText && (
                <span className="inline-flex items-center gap-1 h-[22px] px-1.5 rounded-[5px] bg-bg dark:bg-surface-2 text-[12px] font-semibold text-ink shrink-0">
                  <V2Icon name="seat" size={12} />
                  {chapelSeatText}
                </span>
              )}
            </button>
          ) : (
            <div className="h-3.5" />
          )}
        </div>
      );
    }

    // 상태 2: 오늘 수업 전
    if (next && next.inDays === 0 && !next.ongoing) {
      const c = next.item;
      const minsLeft = Math.max(0, c.startMinutes - nowMin);
      const firstStart = todayClasses[0]?.startTime;
      const lastEnd = todayClasses[todayClasses.length - 1]?.endTime;
      return (
        <div className="mx-4 mt-1.5 rounded-card bg-surface overflow-hidden">
          <button
            type="button"
            onClick={() => p.onOpenClass(c)}
            className="block w-full px-3.5 pt-3.5 pb-1 text-left"
          >
            <div className="flex items-start gap-2.5">
              <div className="flex-1 min-w-0">
                <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-ink-2">
                  <V2Icon name="clock" size={14} />
                  {todayClasses[0]?.id === c.id ? '첫 수업까지' : '다음 수업까지'}
                </span>
                <div className="text-[20px] leading-[26px] font-bold text-ink mt-1 truncate">
                  {c.subjectNm}
                </div>
                <div className="flex items-center gap-2.5 flex-wrap text-[13px] text-ink-2 mt-0.5">
                  {c.classroom && (
                    <span className="inline-flex items-center gap-1">
                      <V2Icon name="pin" size={14} className="text-ink-3" />
                      {c.classroom}
                    </span>
                  )}
                  {c.profNm && (
                    <span className="inline-flex items-center gap-1">
                      <V2Icon name="person" size={14} className="text-ink-3" />
                      {c.profNm}
                    </span>
                  )}
                </div>
              </div>
              <div className="text-right shrink-0">
                <b className="block text-[26px] leading-[30px] font-semibold tracking-[-0.02em] text-ink">
                  {minsLeft < 60 ? (
                    <>
                      {minsLeft}
                      <span className="text-[14px] font-medium">분</span>
                    </>
                  ) : (
                    spanMin(minsLeft)
                  )}
                </b>
                <span className="text-[12px] text-ink-2">{c.startTime} 시작</span>
              </div>
            </div>
          </button>
          <div className="mt-2.5 px-3.5 py-2.5 border-t border-line flex items-center gap-2 text-[12.5px] text-ink-2">
            <span className="text-[11px] text-ink-3 shrink-0">오늘</span>
            <span className="flex-1">
              수업 {todayClasses.length}개 · {firstStart}–{lastEnd}
            </span>
          </div>
        </div>
      );
    }

    // 상태 3: 오늘 수업이 끝남
    if (todayClasses.length > 0 && next) {
      const tc = next.item;
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + next.inDays);
      const dayText = next.inDays === 1 ? '내일' : `${DOW[d.getDay()]}요일`;
      const focusDue = dueEntries.find(e => e.urgent);
      return (
        <div className="mx-4 mt-1.5 rounded-card bg-surface overflow-hidden">
          <div className="px-3.5 pt-3.5 pb-1">
            <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-ok">
              <V2Icon name="check" size={14} />
              오늘 수업이 끝났어요
            </span>
            <button
              type="button"
              onClick={() => p.onOpenClass(tc)}
              className="block w-full text-left mt-1"
            >
              <div className="text-[17px] leading-[23px] font-bold text-ink truncate">
                {dayText} 첫 수업 {tc.startTime} {tc.subjectNm}
              </div>
              <div className="flex items-center gap-2.5 text-[13px] text-ink-2 mt-0.5">
                {tc.classroom && (
                  <span className="inline-flex items-center gap-1">
                    <V2Icon name="pin" size={14} className="text-ink-3" />
                    {tc.classroom}
                  </span>
                )}
                {tc.profNm && (
                  <span className="inline-flex items-center gap-1">
                    <V2Icon name="person" size={14} className="text-ink-3" />
                    {tc.profNm}
                  </span>
                )}
              </div>
            </button>
          </div>
          {focusDue ? (
            <button
              type="button"
              onClick={focusDue.onClick}
              className="mt-2.5 w-full px-3.5 py-2.5 border-t border-line flex items-center gap-2 text-[13px] text-left active:bg-surface-2"
            >
              <span className="text-[11px] font-semibold text-urgent shrink-0">마감 집중</span>
              <span className="flex-1 truncate text-ink font-medium">{focusDue.title}</span>
              <b className="text-[12.5px] text-urgent shrink-0">{focusDue.pill}</b>
            </button>
          ) : (
            <div className="h-3" />
          )}
        </div>
      );
    }

    // 상태 4: 주말·공강·방학 (다가오는 학사일정 D-day 3구)
    const isWeekend = now.getDay() === 0 || now.getDay() === 6;
    const nextDay = next
      ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + next.inDays)
      : null;
    return (
      <div className="mx-4 mt-1.5 rounded-card bg-surface overflow-hidden">
        <div className="px-3.5 pt-3.5">
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent-ink">
            <V2Icon name="cal" size={14} />
            {isWeekend ? '주말이에요' : '오늘은 수업이 없어요'}
          </span>
          {next && nextDay && (
            <button
              type="button"
              onClick={() => p.onOpenClass(next.item)}
              className="block w-full text-left text-[17px] leading-[23px] font-bold text-ink mt-1 truncate"
            >
              다음 수업은 {DOW[nextDay.getDay()]}요일 {next.item.startTime} {next.item.subjectNm}
            </button>
          )}
        </div>
        {p.upcomingSchedule.length > 0 ? (
          <div className="grid grid-cols-3 gap-1.5 px-3.5 pt-3 pb-3.5">
            {p.upcomingSchedule.slice(0, 3).map(ev => {
              const [y, m, d] = ev.startDate.split('-').map(Number);
              const dd = dayGap(new Date(y, m - 1, d).getTime(), nowMs);
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => p.onOpenSchedule(ev)}
                  className="rounded-surface bg-bg px-1.5 py-2 text-center flex flex-col gap-0.5 active:scale-95 transition-transform"
                >
                  <b className="text-[16px] font-bold text-accent-ink">
                    {dd <= 0 ? '진행 중' : `D-${dd}`}
                  </b>
                  <span className="text-[11.5px] text-ink-2 truncate">{ev.title}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="px-3.5 py-3 text-[12px] text-ink-3">
            다가오는 학사일정이 있으면 여기에 D-Day로 보여요.
          </div>
        )}
      </div>
    );
  };

  const totalUnreadNews = unreadCourseNotices.length + unreadSchoolNotices.length;

  return (
    <div className="pb-6">
      {/* 1. 수업 4상태 히어로 */}
      {renderHero()}

      {/* 2. 5구 빠른 이동 */}
      <div className="grid grid-cols-5 gap-0.5 px-2 pt-3 pb-1" role="group" aria-label="빠른 이동">
        {QUICK_LAUNCH.map(q => (
          <button
            key={q.id}
            type="button"
            onClick={() => handleQuick(q)}
            aria-label={`${q.name} ${q.kind} 열기`}
            className="flex flex-col items-center gap-1.5 py-1.5 rounded-surface text-[11px] font-medium text-ink-2 active:scale-95 active:bg-surface transition-transform"
          >
            <span className="relative w-11 h-11 rounded-[13px] bg-surface text-accent-ink grid place-items-center">
              <V2Icon name={q.icon} size={23} />
              {q.kind === '웹' && (
                <span className="absolute -right-0.5 -bottom-0.5 w-[15px] h-[15px] rounded-full bg-bg text-ink-3 grid place-items-center">
                  <V2Icon name="ext" size={10} />
                </span>
              )}
            </span>
            <span>{q.label}</span>
          </button>
        ))}
      </div>

      {/* 3. 펼친 목록: 마감 임박 (과제 · 강의 · 도서관 반납 조건부 · 학교 일정) */}
      <section className="px-4 pt-4 pb-1 mt-3 border-t-[8px] border-surface" aria-label="마감 임박">
        <SectionHeader
          title="마감 임박"
          icon="clock"
          iconColor="var(--urgent)"
          count={dueEntries.length}
          action={{ label: `할 일 ${totalPendingCount}건`, onClick: p.onOpenTodo }}
        />
        {dueEntries.length > 0 ? (
          <div className="divide-y divide-line">
            {dueEntries.map(it => (
              <button
                key={it.key}
                type="button"
                onClick={it.onClick}
                className="w-full py-2.5 min-h-[60px] flex items-center gap-3 text-left active:bg-surface"
              >
                <HomeItemRing percent={it.percent} color={it.color} icon={it.icon} />
                <span className="flex-1 min-w-0">
                  <span
                    className={`block text-[15px] leading-[20px] font-semibold truncate ${
                      it.urgent ? 'text-urgent' : 'text-ink'
                    }`}
                  >
                    {it.title}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-ink-2 truncate">
                    <span
                      aria-hidden="true"
                      className="w-[7px] h-[7px] rounded-full shrink-0"
                      style={{ backgroundColor: it.color }}
                    />
                    <span className="truncate">{it.sub}</span>
                  </span>
                </span>
                <span
                  className={`shrink-0 h-6 px-2 rounded-full text-[11.5px] font-bold inline-flex items-center whitespace-nowrap ${
                    it.urgent
                      ? 'bg-urgent-soft text-urgent'
                      : it.soon
                        ? 'bg-soon-soft text-soon-ink'
                        : 'bg-surface text-ink-2'
                  }`}
                >
                  {it.pill}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="py-5 text-center text-[13px] text-ink-3">
            3일 안에 끝나는 마감이 없어요
          </div>
        )}
        {groups.overdue.length > 0 && (
          <button
            type="button"
            onClick={p.onOpenOverdue}
            className="w-full py-2.5 border-t border-line flex items-center justify-between text-[13px] text-ink-2 active:bg-surface"
          >
            <span>마감 지난 미제출 항목 {groups.overdue.length}개</span>
            <V2Icon name="chev" size={15} className="text-ink-3" />
          </button>
        )}
      </section>

      {/* 4. 펼친 목록: 새 소식 브리핑 */}
      <section className="px-4 pt-4 pb-3 mt-2.5 border-t-[8px] border-surface" aria-label="새 소식 브리핑">
        <SectionHeader
          title="새 소식 브리핑"
          icon="notice"
          count={totalUnreadNews}
          meta="안 읽음"
          action={{ label: '전체', onClick: p.onOpenNews }}
        />
        {totalUnreadNews > 0 ? (
          <div className="divide-y divide-line">
            {unreadCourseNotices.slice(0, 4).map(n => {
              const reason = noticeReason(n);
              const urgent = n.isUrgent || reason === '긴급';
              const ms = parseNoticeDate(n.dateStr);
              const when = !ms
                ? n.dateStr
                : dayGap(nowMs, ms) === 0
                  ? '오늘'
                  : dayGap(nowMs, ms) === 1
                    ? '어제'
                    : `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => p.onOpenNotice(n)}
                  className="w-full py-2.5 flex items-center gap-2.5 text-left active:bg-surface"
                >
                  <span
                    className={`shrink-0 h-5 px-1.5 rounded-[5px] text-[11px] font-semibold inline-flex items-center ${
                      urgent
                        ? 'bg-urgent-soft text-urgent'
                        : reason
                          ? 'bg-soon-soft text-soon-ink'
                          : 'bg-accent-soft text-accent-ink'
                    }`}
                  >
                    {urgent ? '긴급' : reason ? '확인 필요' : '과목'}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[14.5px] font-semibold text-ink truncate">
                      {n.title.replace(/^\[긴급\]\s*/, '')}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-ink-2 truncate">
                      <span
                        aria-hidden="true"
                        className="w-[7px] h-[7px] rounded-full shrink-0"
                        style={{ backgroundColor: colorForCourse(n.courseId) }}
                      />
                      <span className="truncate">
                        {n.courseNm}
                        {when ? ` · ${when}` : ''}
                        {n.attachments?.length ? ` · 첨부 ${n.attachments.length}` : ''}
                      </span>
                    </span>
                  </span>
                  <span aria-label="안 읽음" className="w-[7px] h-[7px] rounded-full bg-accent shrink-0" />
                </button>
              );
            })}

            {unreadSchoolNotices.slice(0, 3).map(n => {
              const ms = parseNoticeDate(n.dateStr);
              const when = !ms
                ? n.dateStr
                : dayGap(nowMs, ms) === 0
                  ? '오늘'
                  : `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`;
              return (
                <button
                  key={`${n.boardId}_${n.artclNo}`}
                  type="button"
                  onClick={() => p.onOpenSchool?.(n)}
                  className="w-full py-2.5 flex items-center gap-2.5 text-left active:bg-surface"
                >
                  <span className="shrink-0 h-5 px-1.5 rounded-[5px] bg-info-soft text-info text-[11px] font-semibold inline-flex items-center">
                    {n.sourceName}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[14.5px] font-semibold text-ink truncate">
                      {n.title}
                    </span>
                    <span className="block text-[12px] text-ink-3 mt-0.5">
                      학교 공지{when ? ` · ${when}` : ''}
                    </span>
                  </span>
                  <span aria-label="안 읽음" className="w-[7px] h-[7px] rounded-full bg-accent shrink-0" />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="py-5 text-center text-[13px] text-ink-3">새 소식을 모두 읽었어요</div>
        )}
      </section>
    </div>
  );
};
