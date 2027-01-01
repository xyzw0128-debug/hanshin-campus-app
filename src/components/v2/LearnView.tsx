import React, { useMemo, useState } from 'react';
import { parseLectureDeadline } from '../../services/lmsScraper';
import type {
  AppStateData,
  AssignmentItem,
  LectureItem,
  NoticeItem,
} from '../../types';
import { parseNoticeDate } from '../../utils/date';
import { compareDue, isActiveAssignment, isActiveLecture } from '../../utils/lmsItems';
import { homepageEvents, timetableView } from '../../utils/academicTerm';
import { needsConfirm, noticeBoard, noticeTag, type NoticeBoard } from '../../utils/noticeReason';
import { courseColorVar } from '../../utils/subjectTheme';
import type { LearnSeg } from '../../utils/v2Nav';
import { useNow } from '../../hooks/useNow';
import { dayGap } from '../TodoAgenda';
import { V2Icon } from './Icons';
import { AssignmentRow, CourseDot, LectureRow, MaterialRow, mdOf, profLabel, RowGroup, Sep } from './LmsRows';
import { FilterChips, SlidingSegments, StatusPill } from './Primitives';
import { Tint } from './Tint';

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
 * - 5세그먼트: 할 일 | 강의 | 공지 | 자료실 | 과목 (안 읽은 공지가 있으면 보라 점)
 * - 과목 필터 칩 (과목 색 점 + 미확인 수)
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
  const [boardFilter, setBoardFilter] = useState<NoticeBoard | 'all'>('all');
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

  const courseWithUnread = state.courses.some(c => (courseUnreadMap.get(c.course_id) || 0) > 0);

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
  const pendingAssignments = useMemo(() => {
    const due = (a: AssignmentItem) => ({ done: false, ms: a.deadlineDate ? new Date(a.deadlineDate).getTime() : Infinity });
    return visibleAssignments
      .filter(a => !a.isSubmitted && !todoDoneIds?.has(a.id))
      .sort((a, b) => compareDue(due(a), due(b), nowMs));
  }, [visibleAssignments, todoDoneIds, nowMs]);
  const openAssignments = pendingAssignments.filter(a => isActiveAssignment(a, nowMs));
  const overdueAssignments = pendingAssignments.filter(a => !isActiveAssignment(a, nowMs));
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
  const visibleLectures = useMemo(() => {
    const due = (l: LectureItem) => ({ done: l.isAttended || !!todoDoneIds?.has(l.id), ms: parseLectureDeadline(l.periodStr) });
    return filteredLectures.filter(l => !todoHiddenIds?.has(l.id)).sort((a, b) => compareDue(due(a), due(b), nowMs));
  }, [filteredLectures, todoHiddenIds, todoDoneIds, nowMs]);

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
  const noticeBoards = useMemo(() => {
    const have = new Set(state.notices.map(noticeBoard));
    return (['과목', 'LMS 안내', '학습지원'] as const).filter(b => have.has(b));
  }, [state.notices]);
  // 종류 칩이 보일 때만 종류로 거름 (과목을 고르면 칩이 사라져 되돌릴 수 없음)
  const showBoards = noticeBoards.length > 1 && courseFilter === 'all';
  const board = showBoards && noticeBoards.some(b => b === boardFilter) ? boardFilter : 'all';
  const scopedNotices = useMemo(
    () =>
      filterByCourse(state.notices)
        .filter(n => board === 'all' || noticeBoard(n) === board)
        // 직접 중요 표시한 공지가 맨 위
        .sort((a, b) => Number(!!b.mark) - Number(!!a.mark) || parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr)),
    [state.notices, courseFilter, board],
  );
  const unreadNotices = scopedNotices.filter(n => !readIds.has(n.id));
  const filteredNotices = unreadOnly ? unreadNotices : scopedNotices;
  const filteredTotal = scopedNotices.length;
  const filteredUnread = unreadNotices.length;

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

  // 방학·학기 전환 중에는 지난 학기 것이라 '그 밖의 수강'에 넣지 않음
  const termView = useMemo(
    () => timetableView(state.academicData, homepageEvents(state.homepage), nowMs),
    [state.academicData, state.homepage, nowMs],
  );
  const isTermOn = termView.mode === 'now' || termView.mode === 'upcoming';
  const unscheduledTimetable = useMemo(() => (isTermOn ? termView.items.filter(t => t.unscheduled) : []), [isTermOn, termView.items]);
  const showChapel = isTermOn && !!state.academicData?.chapel?.enrolled && !/[34]/.test(termView.term?.semester || '');

  const assignmentRow = (a: AssignmentItem) => (
    <AssignmentRow
      key={a.id}
      item={a}
      color={colorOf(a.courseId)}
      nowMs={nowMs}
      manualDone={todoDoneIds?.has(a.id)}
      onOpen={onOpenAssignment}
    />
  );
  const lectureRow = (l: LectureItem) => (
    <LectureRow
      key={l.id}
      item={l}
      color={colorOf(l.courseId)}
      nowMs={nowMs}
      manualDone={todoDoneIds?.has(l.id)}
      onOpen={onOpenLecture}
    />
  );
  const shownCourses = courseFilter === 'all' ? state.courses : state.courses.filter(c => c.course_id === courseFilter);
  const chapelSeat = state.academicData?.chapel?.seats?.[0];

  return (
    <div className="pb-8">
      <SlidingSegments<LearnSeg>
        ariaLabel="학습 보기"
        value={seg}
        onChange={onSegChange}
        options={[
          { id: 'todo', label: '할 일' },
          { id: 'lectures', label: '강의' },
          { id: 'notices', label: '공지', dot: totalUnreadNotices > 0 },
          { id: 'materials', label: '자료실' },
          { id: 'courses', label: '과목', dot: courseWithUnread },
        ]}
      />

      {state.courses.length > 0 && (
        <FilterChips
          pill
          ariaLabel="과목 필터"
          value={courseFilter}
          onChange={setCourseFilter}
          options={[
            { id: 'all', label: '전체' },
            ...state.courses.map(c => ({
              id: c.course_id,
              label: c.course_nm.length > 10 ? `${c.course_nm.slice(0, 9)}…` : c.course_nm,
              dotColor: colorOf(c.course_id),
              count: courseUnreadMap.get(c.course_id) || undefined,
            })),
          ]}
        />
      )}

      {/* ---------------- 1) 할 일 ---------------- */}
      {seg === 'todo' && (
        <>
          <Section first title="마감 전" count={openAssignments.length} meta="마감 임박 순">
            {openAssignments.length > 0 ? (
              <RowGroup indent>{openAssignments.map(assignmentRow)}</RowGroup>
            ) : (
              <EmptyBox title="남은 과제가 없어요">
                {courseFilter === 'all' ? '마감 전 과제·퀴즈가 없어요.' : '이 과목은 마감 전 과제·퀴즈가 없어요.'}
              </EmptyBox>
            )}
          </Section>
          {soonLectures.length > 0 && (
            <Section title="곧 끝나는 온라인 강의" meta="3일 이내">
              <RowGroup>{soonLectures.map(lectureRow)}</RowGroup>
            </Section>
          )}
          {overdueAssignments.length > 0 && (
            <Section title="마감 지남" count={overdueAssignments.length}>
              <RowGroup indent>{overdueAssignments.map(assignmentRow)}</RowGroup>
            </Section>
          )}
          <Section title="제출 완료" count={doneAssignments.length}>
            {doneAssignments.length > 0 ? (
              <RowGroup indent>{doneAssignments.map(assignmentRow)}</RowGroup>
            ) : (
              <EmptyBox title="제출한 항목이 없어요">제출을 마치면 점수와 함께 여기에 모여요.</EmptyBox>
            )}
          </Section>
          <HiddenFold label="숨긴 항목" count={hiddenAssignments.length} open={showHidden} onToggle={() => setShowHidden(v => !v)}>
            <RowGroup indent faded>
              {hiddenAssignments.map(assignmentRow)}
            </RowGroup>
          </HiddenFold>
        </>
      )}

      {/* ---------------- 2) 강의 ---------------- */}
      {seg === 'lectures' && (
        <>
          <Section
            first
            title="온라인 강의"
            meta={
              visibleLectures.length > 0
                ? `평균 진도 ${Math.round(visibleLectures.reduce((s, l) => s + l.progressPercent, 0) / visibleLectures.length)}%`
                : undefined
            }
          >
            {visibleLectures.length > 0 ? (
              <RowGroup>{visibleLectures.map(lectureRow)}</RowGroup>
            ) : (
              <EmptyBox title="온라인 강의가 없어요">
                {courseFilter === 'all' ? '등록된 온라인 강의가 없어요.' : '이 과목은 등록된 온라인 강의가 없어요.'}
              </EmptyBox>
            )}
            <p className="mt-2.5 mx-1 text-[12px] leading-[17px] text-ink-3 break-keep">
              진도율 100%를 채우고 수강 기간 안에 끝내야 출석으로 인정돼요.
            </p>
          </Section>
          <HiddenFold label="숨긴 강의" count={hiddenLectures.length} open={showHidden} onToggle={() => setShowHidden(v => !v)}>
            <RowGroup faded>{hiddenLectures.map(lectureRow)}</RowGroup>
          </HiddenFold>
        </>
      )}

      {/* ---------------- 3) 공지 ---------------- */}
      {seg === 'notices' && showBoards && (
        <FilterChips
          ariaLabel="공지 종류"
          value={board}
          onChange={v => setBoardFilter(v as NoticeBoard | 'all')}
          options={[{ id: 'all' as const, label: '전체 공지' }, ...noticeBoards.map(b => ({ id: b, label: b }))]}
        />
      )}
      {seg === 'notices' && (
        <Section
          first
          title="공지"
          right={
            <button
              type="button"
              aria-pressed={unreadOnly}
              onClick={() => setUnreadOnly(v => !v)}
              className={`relative h-8 px-[11px] rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 transition active:scale-95 after:content-[''] after:absolute after:-inset-y-1.5 after:-inset-x-0.5 ${
                unreadOnly ? 'bg-ink text-bg' : 'bg-bg text-ink-2 ring-1 ring-inset ring-line-strong'
              }`}
            >
              안 읽음만
              <span className={`text-[11.5px] font-bold ${unreadOnly ? 'opacity-70' : 'text-accent-ink'}`}>{filteredUnread}</span>
            </button>
          }
        >
          {filteredNotices.length > 0 ? (
            <RowGroup>
              {filteredNotices.map(n => {
                const read = readIds.has(n.id);
                const check = needsConfirm(n, readIds, nowMs);
                const board = noticeBoard(n);
                const ms = parseNoticeDate(n.dateStr);
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => onOpenNotice(n)}
                    className="w-full px-3.5 py-[13px] flex items-start gap-3 text-left active:bg-surface-2"
                  >
                    <span className="w-2 pt-[7px] shrink-0">
                      {!read && <span role="img" aria-label="안 읽음" className="block w-[7px] h-[7px] rounded-full bg-accent" />}
                    </span>
                    <span className="flex-1 min-w-0">
                      {(check || read || board !== '과목') && (
                        <span className="flex flex-wrap gap-[5px] mb-1">
                          {check && <StatusPill tone="warn">{noticeTag(n)}</StatusPill>}
                          {board !== '과목' && <StatusPill>{board}</StatusPill>}
                          {read && <StatusPill>읽음</StatusPill>}
                        </span>
                      )}
                      <span
                        className={`block text-[15px] leading-[20px] tracking-[-0.02em] break-keep ${
                          read ? 'font-medium text-ink-2' : 'font-semibold text-ink'
                        }`}
                      >
                        {n.title}
                      </span>
                      <span className="mt-0.5 flex items-center flex-wrap text-[12.5px] leading-[17px] text-ink-3">
                        <CourseDot color={colorOf(n.courseId)} />
                        {n.courseNm}
                        {(!!ms || !!n.dateStr) && (
                          <>
                            <Sep />
                            {ms ? mdOf(ms) : n.dateStr}
                          </>
                        )}
                        {!!n.attachments?.length && (
                          <>
                            <Sep />
                            첨부 {n.attachments.length}
                          </>
                        )}
                      </span>
                    </span>
                    <V2Icon name="chev" size={17} className="mt-2 text-ink-3 shrink-0" />
                  </button>
                );
              })}
            </RowGroup>
          ) : (
            <EmptyBox title={unreadOnly && filteredTotal > 0 ? '모두 읽었어요' : '등록된 공지가 없어요'}>
              새 과목 공지가 오면 알림으로 알려드릴게요.
            </EmptyBox>
          )}
        </Section>
      )}

      {/* ---------------- 4) 자료실 ---------------- */}
      {seg === 'materials' &&
        (materialGroups.length > 0 ? (
          <>
            {materialGroups.map((g, i) => (
              <Section key={g.courseId} first={i === 0} title={g.courseNm} dot={colorOf(g.courseId)} meta={`${g.items.length}개`}>
                <RowGroup indent>
                  {g.items.map(m => (
                    <MaterialRow key={m.id} item={m} nowMs={nowMs} />
                  ))}
                </RowGroup>
              </Section>
            ))}
            <p className="mt-2.5 mx-5 text-[12px] text-ink-3">파일은 LMS 화면에서 받아요.</p>
          </>
        ) : (
          <Section first>
            <EmptyBox title="올라온 자료가 없어요">교수님이 자료를 올리면 여기에서 바로 확인할 수 있어요.</EmptyBox>
          </Section>
        ))}

      {/* ---------------- 5) 과목 ---------------- */}
      {seg === 'courses' && (
        <>
          <Section first title="수강 과목" meta={state.courses.length ? `미확인 ${totalUnreadNotices}개` : undefined}>
            {shownCourses.length > 0 ? (
              <RowGroup indent>
                {shownCourses.map(c => {
                  const u = courseUnreadMap.get(c.course_id) || 0;
                  return (
                    <button
                      key={c.course_id}
                      type="button"
                      onClick={() => onOpenCourse(c.course_id)}
                      className="w-full px-3.5 py-[11px] min-h-[58px] flex items-center gap-3 text-left active:bg-surface-2"
                    >
                      <CourseAvatar name={c.course_nm} color={colorOf(c.course_id)} />
                      <span className="flex-1 min-w-0">
                        <span className="block text-[15px] leading-[20px] tracking-[-0.02em] font-semibold text-ink break-keep">
                          {c.course_nm}
                        </span>
                        <span className="mt-0.5 flex items-center text-[12.5px] leading-[17px] text-ink-3">
                          {profLabel(c.prof_nm)}
                          {c.prof_nm && c.class_no && <Sep />}
                          {c.class_no && `${c.class_no}분반`}
                        </span>
                      </span>
                      {u > 0 ? (
                        <StatusPill tone="accent" ariaLabel={`미확인 ${u}개`}>
                          {u}
                        </StatusPill>
                      ) : (
                        <StatusPill>새 소식 없음</StatusPill>
                      )}
                    </button>
                  );
                })}
              </RowGroup>
            ) : (
              <EmptyBox title={termView.mode === 'vacation' ? '방학이에요' : '수강 과목이 없어요'}>
                {termView.mode === 'vacation' ? '지금은 듣는 과목이 없어요.' : '동기화하면 이번 학기 과목이 여기에 보여요.'}
              </EmptyBox>
            )}
          </Section>

          {(showChapel || unscheduledTimetable.length > 0) && (
            <Section title="그 밖의 수강">
              <RowGroup indent>
                {showChapel && (
                  <button
                    type="button"
                    onClick={onOpenTimetable}
                    className="w-full px-3.5 py-[11px] min-h-[58px] flex items-center gap-3 text-left active:bg-surface-2"
                  >
                    <CourseAvatar name="채플" color="var(--accent)" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-[15px] leading-[20px] font-semibold text-ink">채플</span>
                      <span className="mt-0.5 block text-[12.5px] leading-[17px] text-ink-3 truncate">
                        {[chapelSeat?.floor, chapelSeat?.seatName].filter(Boolean).join(' ') || '이번 학기 수강 중'}
                      </span>
                    </span>
                    <V2Icon name="chev" size={18} className="text-ink-3" />
                  </button>
                )}
                {unscheduledTimetable.map(t => (
                  <div key={t.id} className="px-3.5 py-[11px] min-h-[58px] flex items-center gap-3">
                    <CourseAvatar name={t.subjectNm} color="var(--ink-2)" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-[15px] leading-[20px] font-semibold text-ink break-keep">{t.subjectNm}</span>
                      <span className="mt-0.5 flex items-center text-[12.5px] leading-[17px] text-ink-3">
                        {t.profNm}
                        {t.profNm && <Sep />}
                        시간 미지정
                      </span>
                    </span>
                  </div>
                ))}
              </RowGroup>
            </Section>
          )}
        </>
      )}
    </div>
  );
};

/** 학습 탭 섹션: 15px 제목 + 오른쪽 보조 글(또는 버튼) */
const Section: React.FC<{
  title?: string;
  count?: number;
  dot?: string;
  meta?: string;
  right?: React.ReactNode;
  first?: boolean;
  children: React.ReactNode;
}> = ({ title, count, dot, meta, right, first, children }) => (
  <section className={`px-4 ${first ? 'mt-3' : 'mt-[18px]'}`}>
    {title && (
      <div className="flex items-center justify-between gap-2 mx-0.5 mb-2 min-h-6">
        <h2 className="min-w-0 flex items-center gap-1.5 text-[15px] font-bold tracking-[-0.02em] text-ink">
          {dot && <span aria-hidden="true" className="w-[7px] h-[7px] rounded-[3px] shrink-0" style={{ backgroundColor: dot }} />}
          {title}
          {typeof count === 'number' && <span>{count}</span>}
        </h2>
        {meta && <span className="text-[12.5px] text-ink-3 whitespace-nowrap">{meta}</span>}
        {right}
      </div>
    )}
    {children}
  </section>
);

const EmptyBox: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="rounded-[16px] bg-surface px-5 py-7 text-center text-[13.5px] leading-[1.5] text-ink-3 break-keep">
    <b className="block mb-1 text-[15px] text-ink-2">{title}</b>
    {children}
  </div>
);

const HiddenFold: React.FC<{
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}> = ({ label, count, open, onToggle, children }) =>
  count === 0 ? null : (
    <section className="px-4 mt-2.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="w-full min-h-11 px-0.5 flex items-center justify-between text-[13px] font-semibold text-ink-3"
      >
        <span>
          {label} {count}개
        </span>
        <span>{open ? '접기' : '보기'}</span>
      </button>
      {open && children}
    </section>
  );

const CourseAvatar: React.FC<{ name: string; color: string }> = ({ name, color }) => (
  <span
    aria-hidden="true"
    className="relative isolate bg-surface w-10 h-10 rounded-[12px] grid place-items-center shrink-0 text-[15px] font-extrabold"
    style={{ color }}
  >
    <Tint color={color} pct={18} />
    {(name || '?').trim()[0]}
  </span>
);
