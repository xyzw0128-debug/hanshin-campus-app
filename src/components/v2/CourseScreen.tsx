import React, { useMemo, useState } from 'react';
import type { AppStateData, AssignmentItem, LectureItem, NoticeItem } from '../../types';
import { matchClassAttendance, sumClassAttendance } from '../../utils/classAttendance';
import { matchCourse } from '../../utils/courseMatch';
import { parseNoticeDate } from '../../utils/date';
import { lectureAttendance } from '../../utils/lectureAttendance';
import { needsConfirm, noticeTag } from '../../utils/noticeReason';
import { courseColorVar } from '../../utils/subjectTheme';
import { mergeDayTimetable } from '../../utils/timetable';
import { parseLectureDeadline } from '../../services/lmsScraper';
import { useNow } from '../../hooks/useNow';
import { homepageEvents, timetableView } from '../../utils/academicTerm';
import { nextClass } from '../TimetableBoard';
import { AttendanceScreen } from './AttendanceScreen';
import { CourseColorPicker } from './CourseColorPicker';
import { V2Icon, type V2IconName } from './Icons';
import { AssignmentRow, LectureRow, MaterialRow, mdOf, profLabel } from './LmsRows';
import { Badge, EmptyState, SectionLabel } from './Primitives';
import { SubScreen } from './Shell';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
type CourseTab = 'notice' | 'files' | 'tasks';

/** 목록을 가장자리까지 펼치고 줄 사이에만 선 */
const OpenList: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="divide-y divide-line">{children}</div>;

const Lead: React.FC<{ icon: V2IconName }> = ({ icon }) => (
  <span aria-hidden="true" className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
    <V2Icon name={icon} size={18} />
  </span>
);

/**
 * 과목 상세: 과목 색·이름·교수·분반 → 다음 수업·출석·미확인 → 강의실 → 공지|자료실|과제 → 출결 → 과목 색.
 * 학점은 LMS 과목 목록과 시간표 응답 어디에도 없어 표시하지 않는다
 */
export const CourseScreen: React.FC<{
  state: AppStateData;
  courseId: string;
  readIds: Set<string>;
  colors: Map<string, number>;
  courseLinks?: Record<string, string>;
  todoDoneIds?: ReadonlySet<string>;
  todoHiddenIds?: ReadonlySet<string>;
  subjectTheme?: string;
  isDark?: boolean;
  isSyncing: boolean;
  onSync: () => void;
  onBack: () => void;
  onSelectColor: (courseId: string, colorIndex: number) => void;
  onOpenAssignment: (a: AssignmentItem) => void;
  onOpenLecture: (l: LectureItem) => void;
  onOpenNotice: (n: NoticeItem) => void;
}> = ({
  state,
  courseId,
  readIds,
  colors,
  courseLinks,
  todoDoneIds,
  todoHiddenIds,
  subjectTheme,
  isDark,
  isSyncing,
  onSync,
  onBack,
  onSelectColor,
  onOpenAssignment,
  onOpenLecture,
  onOpenNotice,
}) => {
  const now = useNow();
  const nowMs = now.getTime();
  const [tab, setTab] = useState<CourseTab>('notice');
  const [attOpen, setAttOpen] = useState(false);
  const course = state.courses.find(c => c.course_id === courseId);
  const colorIndex = colors.get(courseId) ?? 0;
  const color = courseColorVar(colorIndex);

  const mine = useMemo(
    () =>
      [...(state.academicData?.timetable || []), ...(state.academicData?.seasonalTimetable?.items || [])].filter(
        t => !t.unscheduled && matchCourse(t, state.courses, courseLinks)?.course_id === courseId
      ),
    [state.academicData?.timetable, state.academicData?.seasonalTimetable, state.courses, courseLinks, courseId]
  );
  const slots = useMemo(
    () => [1, 2, 3, 4, 5, 6].flatMap(d => mergeDayTimetable(mine.filter(t => t.dayOfWeek === d))),
    [mine]
  );
  // 방학이나 지난 학기 시간표로 다음 수업을 안내하지 않음
  const inTerm = timetableView(state.academicData, homepageEvents(state.homepage), nowMs).mode === 'now';
  const next = inTerm ? nextClass(mine, now) : null;
  const record = useMemo(
    () => matchClassAttendance(course, state.academicData?.classAttendance?.courses),
    [course, state.academicData?.classAttendance]
  );
  const rate = record ? sumClassAttendance([record]).rate : null;

  const notices = useMemo(
    () =>
      state.notices
        .filter(n => n.courseId === courseId)
        .sort((a, b) => parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr)),
    [state.notices, courseId]
  );
  const unread = notices.filter(n => !readIds.has(n.id)).length;
  const materials = (state.materials || []).filter(m => m.courseId === courseId);
  const allLectures = useMemo(() => state.lectures.filter(l => l.courseId === courseId), [state.lectures, courseId]);
  const online = useMemo(() => lectureAttendance(allLectures, nowMs), [allLectures, nowMs]);

  // 과제·퀴즈와 온라인 강의를 한 목록으로: 안 끝난 것 먼저, 마감 빠른 순 (숨긴 항목은 학습 탭에서 되돌림)
  const tasks = useMemo(() => {
    const rows: Array<{ id: string; done: boolean; ms: number; a?: AssignmentItem; l?: LectureItem }> = [
      ...state.assignments
        .filter(a => a.courseId === courseId && !todoHiddenIds?.has(a.id))
        .map(a => ({
          id: a.id,
          done: a.isSubmitted || !!todoDoneIds?.has(a.id),
          ms: a.deadlineDate ? new Date(a.deadlineDate).getTime() : Infinity,
          a,
        })),
      ...allLectures
        .filter(l => !todoHiddenIds?.has(l.id))
        .map(l => ({ id: l.id, done: l.isAttended || !!todoDoneIds?.has(l.id), ms: parseLectureDeadline(l.periodStr), l })),
    ];
    const by = (x: number, y: number) => (x === y ? 0 : x < y ? -1 : 1);
    return rows.sort((x, y) => Number(x.done) - Number(y.done) || (x.done ? by(y.ms, x.ms) : by(x.ms, y.ms)));
  }, [state.assignments, allLectures, courseId, todoDoneIds, todoHiddenIds]);

  if (!course) {
    return (
      <SubScreen title="과목" onBack={onBack}>
        <EmptyState icon="book" title="과목을 찾을 수 없어요" description="이번 학기 수강 목록에서 빠졌을 수 있어요." />
      </SubScreen>
    );
  }

  const tabs: Array<{ id: CourseTab; label: string; n: number }> = [
    { id: 'notice', label: '공지', n: unread },
    { id: 'files', label: '자료실', n: materials.length },
    { id: 'tasks', label: '과제', n: tasks.filter(t => !t.done).length },
  ];
  const nextText = !next ? '없음' : next.ongoing ? '지금 수업 중' : `${DOW[next.item.dayOfWeek]} ${next.item.startTime}`;
  const meta = [profLabel(course.prof_nm), course.class_no ? `${course.class_no}분반` : ''].filter(Boolean);

  return (
    <SubScreen
      title={course.course_nm}
      onBack={onBack}
      right={
        <button
          type="button"
          disabled={isSyncing}
          onClick={onSync}
          aria-label={isSyncing ? '동기화 중' : 'LMS 새로고침'}
          className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink active:bg-surface-2 shrink-0"
        >
          <V2Icon name="sync" size={20} className={isSyncing ? 'animate-spin text-accent' : ''} />
        </button>
      }
    >
      <div className="px-4 pt-1">
        <div className="flex items-center gap-2">
          <i aria-hidden="true" className="w-3 h-3 rounded-[3px] shrink-0" style={{ backgroundColor: color }} />
          <span className="text-display text-ink min-w-0 break-keep">{course.course_nm}</span>
        </div>
        {meta.length > 0 && <div className="mt-1 text-[13px] text-ink-2">{meta.join(' · ')}</div>}
      </div>

      <div className="grid grid-cols-3 mx-4 mt-3 border-y border-line divide-x divide-line">
        {[
          { k: '다음 수업', v: nextText, urgent: false },
          { k: '출석', v: rate === null ? '-' : `${rate.toFixed(1)}%`, urgent: false },
          { k: '미확인', v: `${unread}개`, urgent: unread > 0 },
        ].map(f => (
          <div key={f.k} className="py-2.5 pl-2.5 flex flex-col gap-px min-w-0">
            <span className="text-[11px] text-ink-2">{f.k}</span>
            <b className={`text-[14px] font-semibold ${f.urgent ? 'text-urgent' : 'text-ink'}`}>{f.v}</b>
          </div>
        ))}
      </div>

      <div className="px-4 pt-2 text-[12px] leading-[18px] text-ink-2">
        {slots.length > 0 ? (
          slots.map(s => (
            <p key={s.id} className="flex items-center gap-1.5">
              <V2Icon name="pin" size={13} />
              {DOW[s.dayOfWeek]} {s.startTime}–{s.endTime}
              {s.classroom ? ` · ${s.classroom}` : ''}
            </p>
          ))
        ) : (
          <p className="text-ink-3">시간표와 이어진 수업 시간이 없어요</p>
        )}
      </div>

      <div role="tablist" aria-label="과목 내용" className="flex mx-4 mt-1.5 border-b border-line">
        {tabs.map(t => {
          const on = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setTab(t.id)}
              className={`relative flex-1 h-11 text-[14px] ${
                on
                  ? "font-bold text-ink after:content-[''] after:absolute after:inset-x-[20%] after:-bottom-px after:h-0.5 after:rounded-[1px] after:bg-ink"
                  : 'font-medium text-ink-2'
              }`}
            >
              {t.label} <span className="font-medium text-ink-3">{t.n}</span>
            </button>
          );
        })}
      </div>

      {tab === 'notice' &&
        (notices.length > 0 ? (
          notices.map((n, i) => {
            const read = readIds.has(n.id);
            const ms = parseNoticeDate(n.dateStr);
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => onOpenNotice(n)}
                className="relative w-full px-4 py-3 flex items-start gap-3 text-left active:bg-surface"
              >
                {i > 0 && <span aria-hidden="true" className="absolute top-0 left-14 right-0 h-px bg-line" />}
                <span className="w-7 h-7 mt-px rounded-[8px] bg-surface text-ink-2 grid place-items-center shrink-0">
                  <V2Icon name="notice" size={16} />
                </span>
                <span className="flex-1 min-w-0 flex flex-col gap-[3px]">
                  <span className="flex items-center gap-1.5 text-[12px] text-ink-2">
                    {needsConfirm(n, readIds, nowMs) && <Badge tone="soon">{noticeTag(n)}</Badge>}
                    {read ? (
                      <span>읽음</span>
                    ) : (
                      <span role="img" aria-label="안 읽음" className="w-1.5 h-1.5 rounded-full bg-urgent" />
                    )}
                    {!!n.attachments?.length && (
                      <span className="inline-flex items-center gap-0.5" aria-label={`첨부 ${n.attachments.length}개`}>
                        <V2Icon name="file" size={12} />
                        {n.attachments.length}
                      </span>
                    )}
                  </span>
                  <span className={`text-[15px] leading-[21px] break-keep ${read ? 'font-medium text-ink-2' : 'font-semibold text-ink'}`}>
                    {n.title}
                  </span>
                </span>
                <span className="pt-px text-[12px] text-ink-3 shrink-0">{ms ? mdOf(ms) : n.dateStr}</span>
              </button>
            );
          })
        ) : (
          <EmptyState icon="notice" description="등록된 공지가 없어요" />
        ))}

      {tab === 'files' &&
        (materials.length > 0 ? (
          <OpenList>
            {materials.map(m => (
              <MaterialRow key={m.id} item={m} nowMs={nowMs} />
            ))}
          </OpenList>
        ) : (
          <EmptyState icon="file" description="올라온 강의 자료가 없어요" />
        ))}

      {tab === 'tasks' &&
        (tasks.length > 0 ? (
          <OpenList>
            {tasks.map(t =>
              t.a ? (
                <AssignmentRow
                  key={t.id}
                  item={t.a}
                  color={color}
                  nowMs={nowMs}
                  manualDone={todoDoneIds?.has(t.id)}
                  hideCourse
                  onOpen={onOpenAssignment}
                />
              ) : t.l ? (
                <LectureRow
                  key={t.id}
                  item={t.l}
                  color={color}
                  nowMs={nowMs}
                  manualDone={todoDoneIds?.has(t.id)}
                  hideCourse
                  onOpen={onOpenLecture}
                />
              ) : null
            )}
          </OpenList>
        ) : (
          <EmptyState icon="assign" description="과제와 온라인 강의가 없어요" />
        ))}

      {(record || allLectures.length > 0) && (
        <>
          <SectionLabel>출결</SectionLabel>
          <div className="mx-4 rounded-surface bg-surface overflow-hidden divide-y divide-line">
            {record && (
              <button
                type="button"
                onClick={() => setAttOpen(true)}
                className="w-full min-h-[56px] px-4 py-2.5 flex items-center gap-3 text-left active:bg-surface-2"
              >
                <Lead icon="uchek" />
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-medium text-ink">강의실 출석</span>
                  <span className="block text-[12px] text-ink-2">
                    출석 {record.attend} · 지각 {record.late} · 조퇴 {record.early} ·{' '}
                    <b className={record.absent > 0 ? 'font-semibold text-urgent' : 'font-normal'}>결석 {record.absent}</b>
                  </span>
                </span>
                <V2Icon name="chev" size={16} className="text-ink-3" />
              </button>
            )}
            {allLectures.length > 0 && (
              <div className="min-h-[56px] px-4 py-2.5 flex items-center gap-3">
                <Lead icon="lecture" />
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-medium text-ink">온라인 출석</span>
                  <span className="block text-[12px] text-ink-2">
                    들음 {online.attended} ·{' '}
                    <b className={online.missed > 0 ? 'font-semibold text-urgent' : 'font-normal'}>놓침 {online.missed}</b> · 남음{' '}
                    {online.remaining}
                  </span>
                </span>
                {online.rate !== null && (
                  <span className="text-right">
                    <b className="block text-[15px] font-semibold text-ink">{online.rate}%</b>
                    <span className="block text-[11px] text-ink-3">마감 지난 강의</span>
                  </span>
                )}
              </div>
            )}
          </div>
          {allLectures.length > 0 && (
            <p className="px-4 pt-2 text-[11px] leading-4 text-ink-3 break-keep">
              온라인 출석은 LMS 학습 진도 100%를 들음으로 셌어요. 실제 출석 인정은 교수님 출석부와 다를 수 있어요.
            </p>
          )}
        </>
      )}

      <CourseColorPicker
        course={course}
        currentIndex={colorIndex}
        subjectTheme={subjectTheme}
        isDark={isDark}
        onSelect={i => onSelectColor(course.course_id, i)}
      />

      {attOpen && record && (
        <AttendanceScreen
          record={record}
          fetchedAt={state.academicData?.classAttendance?.fetchedAt}
          onBack={() => setAttOpen(false)}
          zIndex={40}
        />
      )}
    </SubScreen>
  );
};
