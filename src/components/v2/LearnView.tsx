import React, { useMemo, useState } from 'react';
import { openExternal } from '../../services/appShell';
import { LMS_BASE } from '../../services/lmsAuth';
import { parseLectureDeadline, stripLectureProgress } from '../../services/lmsScraper';
import type {
  AppStateData,
  AssignmentItem,
  Course,
  LectureItem,
  NoticeItem,
} from '../../types';
import { parseNoticeDate } from '../../utils/date';
import { isActiveAssignment, isActiveLecture, isQuizItem } from '../../utils/lmsItems';
import { needsConfirm, noticeReason } from '../../utils/noticeReason';
import {
  courseColorVar,
  getCoursePaletteColor,
  normalizeSubjectTheme,
  SUBJECT_PALETTES,
} from '../../utils/subjectTheme';
import type { LearnSeg } from '../../utils/v2Nav';
import { useNow } from '../../hooks/useNow';
import { dayGap } from '../TodoAgenda';
import { DeadlineRing, LectureProgressBar } from './DataGraphics';
import { FileTypeIcon, V2Icon } from './Icons';
import { Badge, EmptyState, FilterChips, SegmentedControl } from './Primitives';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const hm = (ms: number) =>
  `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`;
const mdw = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`;
};
const dueLabel = (ms: number, nowMs: number) => {
  if (!Number.isFinite(ms)) return '기한 없음';
  const dd = dayGap(ms, nowMs);
  const day = dd === 0 ? '오늘 ' : dd === 1 ? '내일 ' : `${mdw(ms)} `;
  return `${day}${hm(ms)}`;
};

export interface LearnViewProps {
  state: AppStateData;
  seg: LearnSeg;
  onSegChange: (seg: LearnSeg) => void;
  readIds: Set<string>;
  colors: Map<string, number>;
  todoDoneIds?: ReadonlySet<string>;
  todoHiddenIds?: ReadonlySet<string>;
  subjectTheme?: string;
  isDark?: boolean;
  onOpenAssignment: (a: AssignmentItem) => void;
  onOpenLecture: (l: LectureItem) => void;
  onOpenNotice: (n: NoticeItem) => void;
  onOpenCourse: (courseId: string) => void;
  onOpenTimetable?: () => void;
}

/**
 * 한신대 앱 v2.0 `학습` 탭 (보드 구성):
 * - 5세그먼트: 할 일 | 강의 | 공지 | 자료실 | 과목
 * - 상단 과목 필터 칩 (과목 색 점 + 미확인 카운트)
 * - 7일 마감 링, 한 줄 강의 진도 바, `us_item_flag` 숨김/수동 완료 반영
 */
export const LearnView: React.FC<LearnViewProps> = ({
  state,
  seg,
  onSegChange,
  readIds,
  colors,
  todoDoneIds,
  todoHiddenIds,
  onOpenAssignment,
  onOpenLecture,
  onOpenNotice,
  onOpenCourse,
  onOpenTimetable,
}) => {
  const nowMs = useNow().getTime();
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [showHidden, setShowHidden] = useState(false);

  const colorOf = (courseId: string) =>
    colors.has(courseId) ? courseColorVar(colors.get(courseId)!) : 'var(--accent)';

  const courseUnreadMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of state.courses) m.set(c.course_id, 0);
    for (const n of state.notices) {
      if (!readIds.has(n.id)) m.set(n.courseId, (m.get(n.courseId) || 0) + 1);
    }
    return m;
  }, [state.courses, state.notices, readIds]);

  const totalUnreadNotices = useMemo(
    () => state.notices.filter(n => !readIds.has(n.id)).length,
    [state.notices, readIds],
  );

  const filterByCourse = <T extends { courseId: string }>(arr: T[]): T[] =>
    courseFilter === 'all' ? arr : arr.filter(x => x.courseId === courseFilter);

  // 할 일 분류
  const filteredAssignments = useMemo(() => filterByCourse(state.assignments), [state.assignments, courseFilter]);
  const hiddenAssignments = useMemo(
    () => filteredAssignments.filter(a => todoHiddenIds?.has(a.id)),
    [filteredAssignments, todoHiddenIds],
  );
  const visibleAssignments = useMemo(
    () => filteredAssignments.filter(a => !todoHiddenIds?.has(a.id)),
    [filteredAssignments, todoHiddenIds],
  );
  const openAssignments = useMemo(
    () =>
      visibleAssignments
        .filter(a => !a.isSubmitted && !todoDoneIds?.has(a.id))
        .sort((a, b) => {
          const am = a.deadlineDate ? new Date(a.deadlineDate).getTime() : Infinity;
          const bm = b.deadlineDate ? new Date(b.deadlineDate).getTime() : Infinity;
          return am - bm;
        }),
    [visibleAssignments, todoDoneIds],
  );
  const doneAssignments = useMemo(
    () =>
      visibleAssignments
        .filter(a => a.isSubmitted || todoDoneIds?.has(a.id))
        .sort((a, b) => {
          const am = a.deadlineDate ? new Date(a.deadlineDate).getTime() : 0;
          const bm = b.deadlineDate ? new Date(b.deadlineDate).getTime() : 0;
          return bm - am;
        }),
    [visibleAssignments, todoDoneIds],
  );

  // 강의 분류 (숨긴 강의도 접기 영역에서 되돌릴 수 있게 분리 · M3)
  const filteredLectures = useMemo(() => filterByCourse(state.lectures), [state.lectures, courseFilter]);
  const hiddenLectures = useMemo(
    () => filteredLectures.filter(l => todoHiddenIds?.has(l.id)),
    [filteredLectures, todoHiddenIds],
  );
  const visibleLectures = useMemo(
    () =>
      filteredLectures
        .filter(l => !todoHiddenIds?.has(l.id))
        .sort((a, b) => {
          const aDone = a.isAttended || todoDoneIds?.has(a.id) ? 1 : 0;
          const bDone = b.isAttended || todoDoneIds?.has(b.id) ? 1 : 0;
          if (aDone !== bDone) return aDone - bDone;
          const am = parseLectureDeadline(a.periodStr);
          const bm = parseLectureDeadline(b.periodStr);
          return (Number.isFinite(am) ? am : Infinity) - (Number.isFinite(bm) ? bm : Infinity);
        }),
    [filteredLectures, todoHiddenIds, todoDoneIds],
  );

  const soonLectures = useMemo(
    () =>
      visibleLectures.filter(l => {
        if (l.isAttended || todoDoneIds?.has(l.id)) return false;
        const ms = parseLectureDeadline(l.periodStr);
        return Number.isFinite(ms) && isActiveLecture(l, nowMs) && dayGap(ms, nowMs) <= 3;
      }),
    [visibleLectures, todoDoneIds, nowMs],
  );

  // 공지 분류
  const filteredNotices = useMemo(() => {
    let list = filterByCourse(state.notices)
      .slice()
      .sort((a, b) => parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr));
    if (unreadOnly) list = list.filter(n => !readIds.has(n.id));
    return list;
  }, [state.notices, courseFilter, unreadOnly, readIds]);

  // 자료실 그룹
  const materialGroups = useMemo(() => {
    const mats = filterByCourse(state.materials || []);
    const map = new Map<string, typeof mats>();
    for (const m of mats) {
      const arr = map.get(m.courseId);
      if (arr) arr.push(m);
      else map.set(m.courseId, [m]);
    }
    return [...map.entries()].map(([cid, items]) => ({
      courseId: cid,
      courseNm: items[0]?.courseNm || state.courses.find(c => c.course_id === cid)?.course_nm || '과목',
      items,
    }));
  }, [state.materials, state.courses, courseFilter]);

  const unscheduledTimetable = useMemo(
    () => (state.academicData?.timetable || []).filter(t => t.unscheduled),
    [state.academicData?.timetable],
  );

  const renderAssignmentRow = (a: AssignmentItem) => {
    const dueMs = a.deadlineDate ? new Date(a.deadlineDate).getTime() : NaN;
    const manualDone = !a.isSubmitted && !!todoDoneIds?.has(a.id);
    const done = a.isSubmitted || manualDone;
    const quiz = isQuizItem(a);
    const active = isActiveAssignment(a, nowMs);
    const minsLeft = Number.isFinite(dueMs) ? Math.round((dueMs - nowMs) / 60_000) : Infinity;
    const cc = colorOf(a.courseId);
    const stateLabel = a.isSubmitted
      ? a.scoreText && a.scoreText !== '-' && a.scoreText !== '미채점'
        ? a.scoreText
        : '제출 완료'
      : manualDone
        ? '직접 완료'
        : quiz
          ? active
            ? '미응시'
            : '마감됨'
          : active
            ? '미제출'
            : '마감 지남';

    return (
      <button
        key={a.id}
        type="button"
        onClick={() => onOpenAssignment(a)}
        className="w-full flex items-center gap-3 px-3.5 py-2.5 min-h-[58px] text-left active:bg-surface-2"
      >
        <DeadlineRing dueMs={Number.isFinite(dueMs) ? dueMs : null} done={done} size={40} nowMs={nowMs} />
        <span className="flex-1 min-w-0">
          <span
            className={`block text-[15px] leading-[20px] font-semibold truncate ${
              done ? 'text-ink-2 font-medium' : 'text-ink'
            }`}
          >
            {a.title}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-ink-3 truncate">
            <span
              aria-hidden="true"
              className="w-[7px] h-[7px] rounded-[2px] shrink-0"
              style={{ backgroundColor: cc }}
            />
            <span className="truncate">
              {a.courseNm} · {quiz ? '퀴즈' : '과제'} ·{' '}
              {done ? a.statusInfo || '완료' : dueLabel(dueMs, nowMs)}
            </span>
          </span>
        </span>
        <span
          className={`shrink-0 h-[22px] px-2 rounded-full text-[11.5px] font-bold inline-flex items-center whitespace-nowrap ${
            done
              ? 'bg-ok-soft text-ok'
              : active && minsLeft < 1440
                ? 'bg-urgent text-white dark:text-[#1A0710]'
                : !active
                  ? 'bg-urgent-soft text-urgent'
                  : 'ring-1 ring-inset ring-line-strong text-ink-3'
          }`}
        >
          {stateLabel}
        </span>
      </button>
    );
  };

  const renderLectureRow = (l: LectureItem) => {
    const endMs = parseLectureDeadline(l.periodStr);
    const manualDone = !l.isAttended && !!todoDoneIds?.has(l.id);
    const ok = l.isAttended || manualDone;
    const dd = Number.isFinite(endMs) ? dayGap(endMs, nowMs) : Infinity;
    const cc = colorOf(l.courseId);
    const title = stripLectureProgress(l.title);
    return (
      <button
        key={l.id}
        type="button"
        onClick={() => onOpenLecture(l)}
        className="w-full px-3.5 py-3 text-left active:bg-surface-2"
      >
        <div className="flex items-center gap-2">
          <span className="flex-1 min-w-0 text-[15px] leading-[20px] font-semibold text-ink truncate">
            {title}
          </span>
          {ok ? (
            <Badge tone="ok" icon="check">
              {l.isAttended ? '출석 인정' : '직접 완료'}
            </Badge>
          ) : (
            <Badge tone={dd <= 1 ? 'urgent' : dd <= 3 ? 'soon' : 'line'}>
              {!Number.isFinite(endMs) ? '진행 중' : dd < 0 ? '기간 종료' : dd === 0 ? '오늘' : `D-${dd}`}
            </Badge>
          )}
        </div>
        <div className="mt-1 flex items-center gap-1.5 text-[12.5px] text-ink-3 truncate">
          <span
            aria-hidden="true"
            className="w-[7px] h-[7px] rounded-[2px] shrink-0"
            style={{ backgroundColor: cc }}
          />
          <span className="truncate">
            {l.courseNm}
            {l.periodStr ? ` · ${l.periodStr}` : ''}
          </span>
        </div>
        <div className="mt-2 flex items-center gap-2.5">
          <LectureProgressBar percent={l.progressPercent} color={cc} className="flex-1" />
          <b className="text-[14px] font-bold text-ink min-w-[38px] text-right">
            {Math.round(l.progressPercent)}%
          </b>
        </div>
      </button>
    );
  };

  return (
    <div className="pb-8">
      {/* 5세그먼트 */}
      <SegmentedControl<LearnSeg>
        ariaLabel="학습 보기"
        value={seg}
        onChange={onSegChange}
        options={[
          { id: 'todo', label: '할 일', count: openAssignments.length },
          { id: 'lectures', label: '강의' },
          { id: 'notices', label: '공지', count: totalUnreadNotices },
          { id: 'materials', label: '자료실' },
          { id: 'courses', label: '과목' },
        ]}
      />

      {/* 과목 필터 칩 */}
      {state.courses.length > 0 && (
        <FilterChips
          value={courseFilter}
          onChange={setCourseFilter}
          options={[
            { id: 'all', label: '전체' },
            ...state.courses.map(c => ({
              id: c.course_id,
              label: c.course_nm.length > 10 ? c.course_nm.slice(0, 10) : c.course_nm,
              dotColor: colorOf(c.course_id),
              count: courseUnreadMap.get(c.course_id) || undefined,
            })),
          ]}
        />
      )}

      {/* ---------------- 1) 할 일 ---------------- */}
      {seg === 'todo' && (
        <div className="px-4 mt-2 space-y-4">
          <section>
            <div className="flex items-center justify-between mb-2 px-0.5">
              <h2 className="text-[15px] font-bold text-ink">
                마감 전 <span className="text-accent-ink">{openAssignments.length}</span>
              </h2>
              <span className="text-[12px] text-ink-3">마감 임박 순</span>
            </div>
            {openAssignments.length > 0 ? (
              <div className="rounded-[16px] bg-surface overflow-hidden divide-y divide-line">
                {openAssignments.map(renderAssignmentRow)}
              </div>
            ) : (
              <div className="rounded-[16px] bg-surface">
                <EmptyState
                  icon="tabTodo"
                  title="남은 과제가 없어요"
                  description="선택한 과목에 마감 전 과제·퀴즈가 없어요."
                />
              </div>
            )}
          </section>

          {soonLectures.length > 0 && (
            <section>
              <div className="flex items-center justify-between mb-2 px-0.5">
                <h2 className="text-[15px] font-bold text-ink">곧 끝나는 온라인 강의</h2>
                <span className="text-[12px] text-ink-3">3일 이내</span>
              </div>
              <div className="rounded-[16px] bg-surface overflow-hidden divide-y divide-line">
                {soonLectures.map(renderLectureRow)}
              </div>
            </section>
          )}

          <section>
            <div className="flex items-center justify-between mb-2 px-0.5">
              <h2 className="text-[15px] font-bold text-ink">
                제출 완료 <span className="text-ink-3">{doneAssignments.length}</span>
              </h2>
            </div>
            {doneAssignments.length > 0 ? (
              <div className="rounded-[16px] bg-surface overflow-hidden divide-y divide-line">
                {doneAssignments.map(renderAssignmentRow)}
              </div>
            ) : (
              <div className="rounded-[16px] bg-surface">
                <EmptyState
                  icon="check"
                  description="제출을 마치면 점수와 함께 여기에 모여요."
                />
              </div>
            )}
          </section>

          {hiddenAssignments.length > 0 && (
            <section>
              <button
                type="button"
                onClick={() => setShowHidden(v => !v)}
                className="w-full py-2 px-1 flex items-center justify-between text-[13px] font-semibold text-ink-3"
              >
                <span>숨긴 항목 {hiddenAssignments.length}개</span>
                <span>{showHidden ? '접기' : '보기'}</span>
              </button>
              {showHidden && (
                <div className="rounded-[16px] bg-surface overflow-hidden divide-y divide-line opacity-75">
                  {hiddenAssignments.map(renderAssignmentRow)}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* ---------------- 2) 강의 ---------------- */}
      {seg === 'lectures' && (
        <div className="px-4 mt-2">
          <div className="flex items-center justify-between mb-2 px-0.5">
            <h2 className="text-[15px] font-bold text-ink">온라인 강의</h2>
            <span className="text-[12.5px] text-ink-3">
              평균 진도{' '}
              {visibleLectures.length
                ? Math.round(
                    visibleLectures.reduce((s, l) => s + l.progressPercent, 0) / visibleLectures.length,
                  )
                : 0}
              %
            </span>
          </div>
          {visibleLectures.length > 0 ? (
            <div className="rounded-[16px] bg-surface overflow-hidden divide-y divide-line">
              {visibleLectures.map(renderLectureRow)}
            </div>
          ) : (
            <div className="rounded-[16px] bg-surface">
              <EmptyState
                icon="lecture"
                title="온라인 강의가 없어요"
                description="선택한 과목에 등록된 온라인 강의가 없어요."
              />
            </div>
          )}
          <p className="mt-2.5 px-1 text-[12px] text-ink-3">
            진도율 100%를 채우고 수강 기간 안에 끝내야 출석으로 인정돼요.
          </p>
          {hiddenLectures.length > 0 && (
            <section className="mt-3">
              <button
                type="button"
                onClick={() => setShowHidden(v => !v)}
                className="w-full py-2 px-1 flex items-center justify-between text-[13px] font-semibold text-ink-3"
              >
                <span>숨긴 강의 {hiddenLectures.length}개</span>
                <span>{showHidden ? '접기' : '보기'}</span>
              </button>
              {showHidden && (
                <div className="rounded-[16px] bg-surface overflow-hidden divide-y divide-line opacity-75">
                  {hiddenLectures.map(renderLectureRow)}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* ---------------- 3) 공지 ---------------- */}
      {seg === 'notices' && (
        <div className="px-4 mt-2">
          <div className="flex items-center justify-between mb-2 px-0.5">
            <h2 className="text-[15px] font-bold text-ink">과목 공지</h2>
            <button
              type="button"
              aria-pressed={unreadOnly}
              onClick={() => setUnreadOnly(v => !v)}
              className={`h-8 px-3 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                unreadOnly
                  ? 'bg-ink text-bg'
                  : 'bg-bg text-ink-2 ring-1 ring-inset ring-line-strong'
              }`}
            >
              <span>안 읽음만</span>
              <span className={unreadOnly ? 'opacity-75' : 'text-accent-ink'}>
                {totalUnreadNotices}
              </span>
            </button>
          </div>
          {filteredNotices.length > 0 ? (
            <div className="rounded-[16px] bg-surface overflow-hidden divide-y divide-line">
              {filteredNotices.map(n => {
                const read = readIds.has(n.id);
                const reason = noticeReason(n);
                const urgent = n.isUrgent || reason === '긴급';
                const check = needsConfirm(n, readIds, nowMs);
                const cc = colorOf(n.courseId);
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => onOpenNotice(n)}
                    className="w-full px-3.5 py-3 flex items-start gap-2.5 text-left active:bg-surface-2"
                  >
                    <span className="w-2 pt-2 shrink-0">
                      {!read && <span aria-label="안 읽음" className="block w-[7px] h-[7px] rounded-full bg-accent" />}
                    </span>
                    <span className="flex-1 min-w-0">
                      {(urgent || check || read) && (
                        <span className="flex gap-1 mb-1 flex-wrap">
                          {urgent && <Badge tone="urgent">긴급</Badge>}
                          {check && !urgent && <Badge tone="soon">{reason || '확인 필요'}</Badge>}
                          {read && <Badge>읽음</Badge>}
                        </span>
                      )}
                      <span
                        className={`block text-[15px] leading-[20px] ${
                          read ? 'font-medium text-ink-2' : 'font-semibold text-ink'
                        }`}
                      >
                        {n.title.replace(/^\[긴급\]\s*/, '')}
                      </span>
                      <span className="mt-1 flex items-center gap-1.5 text-[12.5px] text-ink-3 truncate">
                        <span
                          aria-hidden="true"
                          className="w-[7px] h-[7px] rounded-[2px] shrink-0"
                          style={{ backgroundColor: cc }}
                        />
                        <span className="truncate">
                          {n.courseNm}
                          {n.dateStr ? ` · ${n.dateStr}` : ''}
                          {n.attachments?.length ? ` · 첨부 ${n.attachments.length}` : ''}
                        </span>
                      </span>
                    </span>
                    <V2Icon name="chev" size={17} className="text-ink-3 mt-2" />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-[16px] bg-surface">
              <EmptyState
                icon="notice"
                title={unreadOnly ? '모두 읽었어요' : '등록된 공지가 없어요'}
                description="새 과목 공지가 올라오면 알림으로 알려 드릴게요."
              />
            </div>
          )}
        </div>
      )}

      {/* ---------------- 4) 자료실 ---------------- */}
      {seg === 'materials' && (
        <div className="px-4 mt-2 space-y-4">
          {materialGroups.length > 0 ? (
            materialGroups.map(g => (
              <section key={g.courseId}>
                <div className="flex items-center justify-between mb-2 px-0.5">
                  <h2 className="text-[15px] font-bold text-ink flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-[2px]"
                      style={{ backgroundColor: colorOf(g.courseId) }}
                    />
                    {g.courseNm}
                  </h2>
                  <span className="text-[12px] text-ink-3">{g.items.length}개</span>
                </div>
                <div className="rounded-[16px] bg-surface overflow-hidden divide-y divide-line">
                  {g.items.map(m => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => openExternal(LMS_BASE)}
                      className="w-full px-3.5 py-2.5 min-h-[58px] flex items-center gap-3 text-left active:bg-surface-2"
                    >
                      <FileTypeIcon fileName={m.title} />
                      <span className="flex-1 min-w-0">
                        <span className="block text-[15px] font-semibold text-ink truncate">
                          {m.title}
                        </span>
                        <span className="block text-[12px] text-ink-3 mt-0.5 truncate">
                          {m.dateStr || 'LMS 강의 자료실'}
                        </span>
                      </span>
                      <V2Icon name="ext" size={17} className="text-ink-3" />
                    </button>
                  ))}
                </div>
              </section>
            ))
          ) : (
            <div className="rounded-[16px] bg-surface">
              <EmptyState
                icon="file"
                title="올라온 자료가 없어요"
                description="교수님이 강의 자료를 올리면 여기에서 바로 확인할 수 있어요."
              />
            </div>
          )}
        </div>
      )}

      {/* ---------------- 5) 과목 ---------------- */}
      {seg === 'courses' && (
        <div className="px-4 mt-2 space-y-4">
          <section>
            <div className="flex items-center justify-between mb-2 px-0.5">
              <h2 className="text-[15px] font-bold text-ink">수강 과목</h2>
              <span className="text-[12px] text-ink-3">안 읽음 {totalUnreadNotices}개</span>
            </div>
            {state.courses.length > 0 ? (
              <div className="rounded-[16px] bg-surface overflow-hidden divide-y divide-line">
                {(courseFilter === 'all'
                  ? state.courses
                  : state.courses.filter(c => c.course_id === courseFilter)
                ).map(c => {
                  const u = courseUnreadMap.get(c.course_id) || 0;
                  const cc = colorOf(c.course_id);
                  return (
                    <button
                      key={c.course_id}
                      type="button"
                      onClick={() => onOpenCourse(c.course_id)}
                      className="w-full px-3.5 py-3 min-h-[58px] flex items-center gap-3 text-left active:bg-surface-2"
                    >
                      <span
                        className="w-10 h-10 rounded-card grid place-items-center text-[15px] font-extrabold shrink-0"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${cc} 18%, var(--surface))`,
                          color: cc,
                        }}
                      >
                        {(c.course_nm || '?')[0]}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[15px] font-semibold text-ink truncate">
                          {c.course_nm}
                        </span>
                        <span className="block text-[12.5px] text-ink-3 mt-0.5 truncate">
                          {[c.prof_nm ? `${c.prof_nm} 교수` : '', c.class_no ? `${c.class_no}분반` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      {u > 0 ? (
                        <span className="h-[22px] px-2 rounded-full bg-accent text-on-accent text-[11.5px] font-bold inline-flex items-center">
                          {u}
                        </span>
                      ) : (
                        <span className="h-[22px] px-2 rounded-full bg-surface-2 text-ink-2 text-[11.5px] font-semibold inline-flex items-center">
                          새 소식 없음
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-[16px] bg-surface">
                <EmptyState icon="book" description="동기화된 수강 과목이 없어요." />
              </div>
            )}
          </section>

          {(state.academicData?.chapel?.enrolled || unscheduledTimetable.length > 0) && (
            <section>
              <h2 className="text-[15px] font-bold text-ink mb-2 px-0.5">그 밖의 수강</h2>
              <div className="rounded-[16px] bg-surface overflow-hidden divide-y divide-line">
                {state.academicData?.chapel?.enrolled && (
                  <button
                    type="button"
                    onClick={onOpenTimetable}
                    className="w-full px-3.5 py-3 min-h-[58px] flex items-center gap-3 text-left active:bg-surface-2"
                  >
                    <span className="w-10 h-10 rounded-card bg-surface-2 text-ink-2 grid place-items-center text-[15px] font-extrabold shrink-0">
                      채
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[15px] font-semibold text-ink">채플</span>
                      <span className="block text-[12.5px] text-ink-3 mt-0.5 truncate">
                        {state.academicData.chapel.seats?.[0]
                          ? `${state.academicData.chapel.seats[0].floor} ${state.academicData.chapel.seats[0].seatName}`
                          : '이번 학기 수강 중'}
                      </span>
                    </span>
                    <V2Icon name="chev" size={17} className="text-ink-3" />
                  </button>
                )}
                {unscheduledTimetable.map(t => (
                  <div key={t.id} className="px-3.5 py-3 min-h-[58px] flex items-center gap-3">
                    <span className="w-10 h-10 rounded-card bg-surface-2 text-ink-2 grid place-items-center text-[15px] font-extrabold shrink-0">
                      {(t.subjectNm || '?')[0]}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[15px] font-semibold text-ink truncate">
                        {t.subjectNm}
                      </span>
                      <span className="block text-[12.5px] text-ink-3 mt-0.5">
                        {t.profNm ? `${t.profNm} · ` : ''}시간 미지정
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
   CourseColorPicker — 과목별 개별 색 스와치 (과목 상세 · 설정 공용)
   ============================================================================ */
export const CourseColorPicker: React.FC<{
  course: Course;
  currentIndex: number;
  subjectTheme?: string;
  isDark?: boolean;
  onSelect: (colorIndex: number) => void;
}> = ({ course, currentIndex, subjectTheme, isDark = false, onSelect }) => {
  const palId = normalizeSubjectTheme(subjectTheme);
  const pal = SUBJECT_PALETTES[palId];

  return (
    <div>
      <div className="px-4 pt-5 pb-2 text-[13px] font-semibold text-ink-2">
        과목 색 ({pal.label})
      </div>
      <div className="flex flex-wrap gap-2 px-4">
        {pal.colors.map((_, i) => {
          const hex = getCoursePaletteColor(palId, i, isDark);
          const active = i === currentIndex;
          return (
            <button
              key={i}
              type="button"
              aria-pressed={active}
              aria-label={`${course.course_nm} 색 ${i + 1}`}
              onClick={() => onSelect(i)}
              style={{
                backgroundColor: hex,
                boxShadow: active ? `0 0 0 2px var(--bg), 0 0 0 4px ${hex}` : undefined,
              }}
              className="relative w-8 h-8 rounded-[9px] grid place-items-center text-white dark:text-[#10121A] after:content-[''] after:absolute after:-inset-1.5"
            >
              {active && <V2Icon name="check" size={16} strokeWidth={2.4} />}
            </button>
          );
        })}
      </div>
    </div>
  );
};
