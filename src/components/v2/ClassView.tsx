import React, { useMemo, useState } from 'react';
import { launchCampusApp } from '../../utils/campusLauncher';
import { CLASS_STATUS_LABEL, matchClassAttendance } from '../../utils/classAttendance';
import {
  activeRegistration,
  attendanceOf,
  attendanceTermLabel,
  attendanceTermList,
  attendanceView,
  homepageEvents,
  registrationWindows,
  sameTerm,
  termLabel,
  timetableOf,
  timetableTerms,
  timetableView,
  upcomingRegistration,
} from '../../utils/academicTerm';
import { matchCourse } from '../../utils/courseMatch';
import {
  courseColorVar,
  getCoursePaletteColor,
  normalizeSubjectTheme,
  subjectColors,
  SUBJECT_THEMES,
  type SubjectTheme,
} from '../../utils/subjectTheme';
import { mergeDayTimetable, type MergedTimetableItem } from '../../utils/timetable';
import type { ClassSeg } from '../../utils/v2Nav';
import type { AppStateData, ChapelInfo, ClassAttendance, ClassAttendStatus, TermRef, TimetableItem } from '../../types';
import { useNow } from '../../hooks/useNow';
import {
  AttendanceIcon,
  AttendanceLegend,
  AttendanceMatrix,
  type AttendanceGlyphKind,
} from './DataGraphics';
import { V2Icon } from './Icons';
import { EmptyState, SegmentedControl } from './Primitives';
import { BottomSheet, SubScreen } from './Shell';
import { NextTermDates, RegistrationCard } from './TermCards';
import { PastNotice, PastToggle, TermChips, usePastTerms } from './PastTerms';
import { Tint } from './Tint';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const HOUR_PX = 52;

const statusToGlyph = (s: ClassAttendStatus | null): AttendanceGlyphKind => {
  switch (s) {
    case 'attend':
      return '출석';
    case 'late':
      return '지각';
    case 'early':
      return '조퇴';
    case 'absent':
      return '결석';
    case 'excused':
      return '공결';
    case 'cancel':
      return '휴강';
    default:
      return '예정';
  }
};

const hhmm = (v: string) => (/^\d{4}$/.test(v) ? `${v.slice(0, 2)}:${v.slice(2)}` : v);
const ymdShort = (v: string) => {
  if (!/^\d{8}$/.test(v)) return v;
  const d = new Date(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8));
  if (d.getMonth() !== +v.slice(4, 6) - 1 || d.getDate() !== +v.slice(6, 8)) return v;
  return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`;
};

/**
 * 채플 카드 (v2): ChapelSeat 실필드(층·열·좌석·요일/교시)만 크게 표시 (없는 출석 횟수 도트 미표시 · D5)
 */
const ChapelCardV2: React.FC<{ chapel: ChapelInfo }> = ({ chapel }) => {
  const seat = (chapel.seats || []).find(s => s.floor || s.seatName || s.seatCode);
  if (!seat) {
    return (
      <div className="mx-4 rounded-surface bg-surface p-3.5 text-[13px] text-ink-2">
        이번 학기 채플 수강 중이지만 좌석이 아직 배정되지 않았어요.
      </div>
    );
  }
  const m = (seat.seatName || seat.seatCode || '').match(/^([A-Za-z가-힣]+)\s*-?\s*(\d+)/);
  const row = m ? m[1] : '';
  const no = m ? m[2] : seat.seatName || seat.seatCode || '-';
  const floorNum = (seat.floor || '').replace(/층$/g, '');

  return (
    <div className="mx-4 rounded-surface bg-surface p-3.5">
      <div className="flex items-center justify-between gap-2 text-[13px] font-semibold text-ink-2">
        <span>
          {seat.courseName || '채플'}
          {seat.classNo ? ` · ${seat.classNo}분반` : ''}
        </span>
        {seat.year && seat.semester && (
          <span>
            {seat.year}-{seat.semester}학기
          </span>
        )}
      </div>
      <div className="grid grid-cols-3 gap-1.5 mt-2.5">
        <div className="bg-bg rounded-surface px-1.5 py-2.5 text-center flex flex-col gap-0.5">
          <small className="text-[12px] text-ink-3">층</small>
          <b className="text-[28px] leading-[32px] font-bold text-accent-ink tracking-[-0.02em]">
            {floorNum || '-'}
            {floorNum && <em className="not-italic text-[14px] font-semibold text-ink-2 ml-0.5">층</em>}
          </b>
        </div>
        <div className="bg-bg rounded-surface px-1.5 py-2.5 text-center flex flex-col gap-0.5">
          <small className="text-[12px] text-ink-3">열</small>
          <b className="text-[28px] leading-[32px] font-bold text-accent-ink tracking-[-0.02em]">
            {row || '-'}
            {row && <em className="not-italic text-[14px] font-semibold text-ink-2 ml-0.5">열</em>}
          </b>
        </div>
        <div className="bg-bg rounded-surface px-1.5 py-2.5 text-center flex flex-col gap-0.5">
          <small className="text-[12px] text-ink-3">좌석</small>
          <b className="text-[28px] leading-[32px] font-bold text-accent-ink tracking-[-0.02em]">
            {no}
            {no !== '-' && <em className="not-italic text-[14px] font-semibold text-ink-2 ml-0.5">번</em>}
          </b>
        </div>
      </div>
      {(seat.dayOfWeek || seat.timeLabel) && (
        <div className="mt-2.5 flex items-baseline justify-between gap-2">
          <b className="text-[18px] leading-[24px] font-bold text-ink">
            {[seat.dayOfWeek ? `${seat.dayOfWeek}요일` : '', seat.timeLabel].filter(Boolean).join(' ')}
          </b>
          {seat.seatCode && <span className="text-[12px] text-ink-3">{seat.seatCode}</span>}
        </div>
      )}
      {seat.note && <p className="mt-1.5 text-[12px] text-ink-3">{seat.note}</p>}
    </div>
  );
};

export interface ClassViewProps {
  state: AppStateData;
  seg: ClassSeg;
  onSegChange: (seg: ClassSeg) => void;
  subjectColor: Map<string, number>;
  courseLinks?: Record<string, string>;
  theme: SubjectTheme;
  isDark: boolean;
  onThemeChange: (t: SubjectTheme) => void;
  isLoading: boolean;
  onRefresh: () => void;
  /** 지난 학기 시간표·출결 하나를 받아 저장. 받았으면 true */
  onLoadPastTerm: (kind: 'timetable' | 'attendance', term: TermRef) => Promise<boolean>;
  onOpenCourse: (courseId: string) => void;
}

/**
 * 한신대 앱 v2.0 `수업` 탭:
 * - 2세그먼트: 시간표 | 출결
 * - 주간 시간표 + 현재 시각선 + 과목 색 5종 팔레트 시트 + 수업 상세 시트(장식 출석 배지 제거) + 채플 카드
 * - 6종 출결 도형 매트릭스 + 주차별 출결 상세 SubScreen
 */
export const ClassView: React.FC<ClassViewProps> = ({
  state,
  seg,
  onSegChange,
  subjectColor,
  courseLinks,
  theme,
  isDark,
  onThemeChange,
  isLoading,
  onRefresh,
  onLoadPastTerm,
  onOpenCourse,
}) => {
  const now = useNow();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const todayDow = now.getDay();
  const nowMs = now.getTime();
  const events = useMemo(() => homepageEvents(state.homepage), [state.homepage]);
  const termView = useMemo(() => timetableView(state.academicData, events, nowMs), [state.academicData, events, nowMs]);
  const regWindows = useMemo(() => registrationWindows(events, state.academicData?.classPeriods), [events, state.academicData?.classPeriods]);
  const openRegistration = activeRegistration(regWindows, nowMs);
  const ttTerms = useMemo(() => timetableTerms(state.academicData), [state.academicData]);
  const pastTt = usePastTerms({
    terms: ttTerms,
    base: termView.items.length ? termView.term : undefined,
    needsLoad: t => timetableOf(state.academicData, t) === undefined,
    load: t => onLoadPastTerm('timetable', t),
  });
  const otherTt = pastTt.other;
  /** 지금 듣는 시간표인지. 아니면 오늘 강조·현재 시각선·날짜를 그리지 않음 */
  const isCurrent = termView.mode === 'now' && !otherTt;
  /** 방학·새 학기 전환 중에는 안내만 보이고 시간표는 접어 둠 */
  const ttFolded = (termView.mode === 'vacation' || termView.mode === 'stale') && !!state.academicData;
  const timetable = useMemo(
    () => (otherTt ? timetableOf(state.academicData, otherTt) || [] : termView.items),
    [otherTt, state.academicData, termView.items],
  );
  const scheduled = useMemo(() => timetable.filter(t => !t.unscheduled), [timetable]);
  const unscheduled = useMemo(() => timetable.filter(t => t.unscheduled), [timetable]);
  const days = useMemo(
    () => (scheduled.some(t => t.dayOfWeek === 6) ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5]),
    [scheduled],
  );
  const byDay = useMemo(
    () => new Map(days.map(d => [d, mergeDayTimetable(scheduled.filter(t => t.dayOfWeek === d))])),
    [scheduled, days],
  );

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<MergedTimetableItem | null>(null);
  const [selectedAtt, setSelectedAtt] = useState<ClassAttendance | null>(null);

  const attView = useMemo(() => attendanceView(state.academicData, events, nowMs), [state.academicData, events, nowMs]);
  const attTerms = useMemo(() => attendanceTermList(state.academicData), [state.academicData]);
  const pastAtt = usePastTerms({
    terms: attTerms,
    base: attView.term,
    // 주차별 기록을 받지 못한 과목이 있으면 다시 받음
    needsLoad: t => attendanceOf(state.academicData, t)?.every(c => c.weeks) !== true,
    load: t => onLoadPastTerm('attendance', t),
  });
  const otherAtt = pastAtt.other;
  const attFolded = attView.mode === 'vacation' || attView.mode === 'stale';
  const attCourses = useMemo(
    () => (otherAtt ? attendanceOf(state.academicData, otherAtt) || [] : attView.courses),
    [otherAtt, state.academicData, attView.courses],
  );

  const palId = normalizeSubjectTheme(theme);
  /** 지난 학기 과목은 지금 과목의 색에 영향을 주지 않게 따로 배정 */
  const pastColors = useMemo(() => {
    const names = seg === 'attendance' ? (otherAtt ? attCourses.map(c => c.name) : []) : otherTt ? timetable.map(t => t.subjectNm) : [];
    return names.length ? subjectColors([], names.map(subjectNm => ({ subjectNm }) as TimetableItem)).bySubject : null;
  }, [seg, otherAtt, attCourses, otherTt, timetable]);
  const colorIdxOf = (subjectNm: string) => pastColors?.get(subjectNm) ?? subjectColor.get(subjectNm) ?? 0;
  const colorVarOf = (subjectNm: string) => courseColorVar(colorIdxOf(subjectNm));

  // 이번 주 각 요일 날짜 숫자 (월~금/토)
  const weekDates = useMemo(() => {
    const monOffset = todayDow === 0 ? -6 : 1 - todayDow;
    const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + monOffset);
    return new Map(
      days.map(d => {
        const dt = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + (d - 1));
        return [d, dt.getDate()];
      }),
    );
  }, [days, now, todayDow]);

  const startHour = scheduled.length
    ? Math.min(9, ...scheduled.map(t => Math.floor(t.startMinutes / 60)))
    : 9;
  const endHour = scheduled.length
    ? Math.max(17, ...scheduled.map(t => Math.ceil(t.endMinutes / 60)))
    : 17;
  const totalHeight = (endHour - startHour) * HOUR_PX;
  const topPx = (min: number) => ((min - startHour * 60) / 60) * HOUR_PX;
  const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);
  const showNowLine = isCurrent && nowMin >= startHour * 60 && nowMin <= endHour * 60;

  // 출결 집계
  // L14: 전체·과목별 출석률 계산 공식 통일 (공결 포함 진행 차시 기준)
  const calcCourseAttendance = (c: ClassAttendance) => {
    let excused = 0;
    for (const w of c.weeks || []) {
      if (w.status === 'excused') excused++;
    }
    const attend = c.attend || 0;
    const late = c.late || 0;
    const early = c.early || 0;
    const absent = c.absent || 0;
    const held = attend + late + early + absent + excused;
    const rate = held > 0 ? ((held - absent) / held) * 100 : 100;
    return { attend, late, early, absent, excused, held, rate };
  };

  const attTotals = useMemo(() => {
    let attend = 0;
    let late = 0;
    let early = 0;
    let absent = 0;
    let excused = 0;
    for (const c of attCourses) {
      const s = calcCourseAttendance(c);
      attend += s.attend;
      late += s.late;
      early += s.early;
      absent += s.absent;
      excused += s.excused;
    }
    const held = attend + late + early + absent + excused;
    const rate = held > 0 ? ((held - absent) / held) * 100 : 100;
    return { attend, late, early, absent, excused, held, rate };
  }, [attCourses]);

  const buildMatrixProps = (c: ClassAttendance) => {
    const weeksList = c.weeks || [];
    const maxWeek = Math.max(15, ...weeksList.map(w => w.week || 0));
    const maxCls = Math.max(1, ...weeksList.map(w => w.cls || 1));
    const slots: AttendanceGlyphKind[] = new Array(maxWeek * maxCls).fill('예정');
    let curWeek = 0;
    for (const w of weeksList) {
      if (w.week >= 1 && w.cls >= 1) {
        const idx = (w.week - 1) * maxCls + (w.cls - 1);
        if (idx < slots.length) slots[idx] = statusToGlyph(w.status);
        if (w.status !== null && w.week > curWeek) curWeek = w.week;
      }
    }
    return { weeks: maxWeek, sessionsPerWeek: maxCls, slots, currentWeek: curWeek || undefined };
  };

  const todayBlocks = isCurrent ? byDay.get(todayDow) || [] : [];
  const selectedCourse = selectedSlot && !otherTt ? matchCourse(selectedSlot, state.courses, courseLinks) : null;
  const selectedSlotAtt = selectedCourse
    ? matchClassAttendance(selectedCourse, state.academicData?.classAttendance?.courses)
    : undefined;

  const ttPicker = pastTt.open && (
    <TermChips terms={ttTerms} value={pastTt.key} label={termLabel} onPick={pastTt.pick} />
  );
  const attPicker = pastAtt.open && (
    <TermChips terms={attTerms} value={pastAtt.key} label={attendanceTermLabel} onPick={pastAtt.pick} />
  );

  return (
    <div className="pb-8">
      <SegmentedControl<ClassSeg>
        ariaLabel="수업 보기"
        value={seg}
        onChange={onSegChange}
        options={[
          { id: 'timetable', label: '시간표' },
          { id: 'attendance', label: '출결' },
        ]}
      />

      {/* ================= 1) 시간표 ================= */}
      {seg === 'timetable' && (
        <div>
          {openRegistration && <RegistrationCard window={openRegistration} />}
          {ttFolded && state.academicData && (
            <div className="mx-4 mt-3 p-4 rounded-card bg-surface">
              {termView.mode === 'vacation' ? (
                <>
                  <b className="block text-[16px] font-bold text-ink">방학이에요</b>
                  <p className="mt-1 mb-1 text-[13px] text-ink-2 break-keep">
                    {sameTerm(state.academicData.seasonalTimetable, termView.status.seasonal?.term) ? '이번 계절학기에 신청한 수업이 없어요.' : '지금은 듣는 수업이 없어요.'}
                  </p>
                  <NextTermDates registrations={upcomingRegistration(regWindows, nowMs)} nextStart={termView.status.nextStart} />
                </>
              ) : (
                <>
                  <b className="block text-[16px] font-bold text-ink">이번 학기 시간표가 아직 없어요</b>
                  <p className="mt-1 text-[13px] text-ink-2 break-keep">수강신청을 마쳤다면 다시 불러와 주세요.</p>
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={onRefresh}
                    className="mt-3 w-full h-11 rounded-surface bg-accent text-on-accent text-[14.5px] font-bold disabled:opacity-50"
                  >
                    {isLoading ? '불러오는 중이에요...' : '시간표 불러오기'}
                  </button>
                </>
              )}
              {(termView.items.length > 0 || ttTerms.length > 0) && <PastToggle open={pastTt.open} what="시간표" onClick={pastTt.toggle} />}
            </div>
          )}
          {ttPicker}
          {ttFolded && !pastTt.open ? null : pastTt.open && !timetable.length ? (
            <PastNotice
              isLoading={pastTt.isLoading}
              hasFailed={pastTt.hasFailed}
              empty="이 학기에는 시간표가 없어요."
              onRetry={() => pastTt.pick(pastTt.key)}
            />
          ) : timetable.length === 0 ? (
            <div className="mx-4 mt-3 p-5 rounded-card bg-surface">
              <b className="block text-[16px] font-bold text-ink">시간표가 아직 없어요</b>
              <p className="mt-1 text-[13px] text-ink-2">
                종합정보시스템에서 이번 학기 주간 시간표와 채플 좌석을 가져와요.
              </p>
              <button
                type="button"
                disabled={isLoading}
                onClick={onRefresh}
                className="mt-3.5 w-full h-11 rounded-surface bg-accent text-on-accent text-[14.5px] font-bold disabled:opacity-50"
              >
                {isLoading ? '불러오는 중이에요...' : '시간표 불러오기'}
              </button>
              {ttTerms.length > 0 && <PastToggle open={pastTt.open} what="시간표" onClick={pastTt.toggle} />}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between px-4 pt-2.5 pb-1">
                <span className="text-[12px] text-ink-2">
                  {otherTt || termView.term ? `${termLabel(otherTt || termView.term!)} 시간표` : isCurrent ? '이번 학기 시간표' : '지난 시간표'}
                  {!otherTt && termView.mode === 'upcoming' && termView.status.nextStart
                    ? ` · ${Number(termView.status.nextStart.slice(5, 7))}월 ${Number(termView.status.nextStart.slice(8, 10))}일 개강`
                    : ''}
                </span>
                <span className="flex gap-1.5">
                {!ttFolded && ttTerms.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={pastTt.open}
                    onClick={pastTt.toggle}
                    className="h-8 px-2.5 rounded-[7px] bg-surface text-ink text-[12px] font-semibold"
                  >
                    {pastTt.open ? '지난 학기 닫기' : '지난 학기'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPaletteOpen(true)}
                  className="h-8 px-2.5 rounded-[7px] bg-surface text-ink text-[12px] font-semibold inline-flex items-center gap-1.5"
                >
                  <V2Icon name="palette" size={14} />
                  과목 색
                </button>
                </span>
              </div>

              {/* 주간 시간표 그리드 */}
              <div className="mx-3 mt-1 relative">
                <div
                  className="grid gap-[3px] pb-1.5"
                  style={{
                    gridTemplateColumns:
                      days.length === 6 ? '28px repeat(5, 1fr) 0.7fr' : '28px repeat(5, 1fr)',
                  }}
                >
                  <div />
                  {days.map(d => {
                    const isToday = isCurrent && d === todayDow;
                    return (
                      <div
                        key={d}
                        className={`py-1 rounded-[8px] text-center text-[12px] font-semibold flex flex-col items-center ${
                          isToday ? 'bg-ink text-bg' : 'text-ink-2'
                        }`}
                      >
                        <span>{DOW[d]}</span>
                        {isCurrent && (
                          <small className={`text-[11px] font-medium ${isToday ? 'opacity-75' : 'text-ink-3'}`}>{weekDates.get(d)}</small>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div
                  className="grid gap-[3px] relative"
                  style={{
                    gridTemplateColumns:
                      days.length === 6 ? '28px repeat(5, 1fr) 0.7fr' : '28px repeat(5, 1fr)',
                  }}
                >
                  {/* 시간 눈금 */}
                  <div className="relative" style={{ height: totalHeight }}>
                    {hours.map(h => (
                      <span
                        key={h}
                        style={{ top: (h - startHour) * HOUR_PX }}
                        className="absolute right-1 text-[10px] text-ink-3 -translate-y-1.5"
                      >
                        {h}
                      </span>
                    ))}
                  </div>

                  {/* 요일별 열 */}
                  {days.map(d => {
                    const isToday = isCurrent && d === todayDow;
                    const blocks = byDay.get(d) || [];
                    return (
                      <div
                        key={d}
                        style={{
                          height: totalHeight,
                          backgroundImage:
                            'repeating-linear-gradient(to bottom, transparent 0 51px, var(--line) 51px 52px)',
                        }}
                        className="relative rounded-[6px] z-[1]"
                      >
                        {isToday && <Tint color="var(--accent-soft)" pct={55} />}
                        {blocks.map(c => {
                          const cc = colorVarOf(c.subjectNm);
                          const live = isToday && c.startMinutes <= nowMin && nowMin < c.endMinutes;
                          const past = (isCurrent && d < todayDow) || (isToday && c.endMinutes <= nowMin);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => setSelectedSlot(c)}
                              aria-label={`${DOW[d]} ${c.startTime} ${c.subjectNm} ${c.classroom}`}
                              style={{
                                top: topPx(c.startMinutes) + 1,
                                height: Math.max(26, topPx(c.endMinutes) - topPx(c.startMinutes) - 2),
                                boxShadow: live ? `0 0 0 1.5px ${cc}` : undefined,
                              }}
                              className="absolute isolate bg-bg inset-x-0 rounded-[7px] pl-[5px] pr-[3px] py-1 text-left overflow-hidden flex flex-col gap-0.5 active:scale-[0.96] transition-transform"
                            >
                              <Tint color={cc} pct={past ? (isDark ? 11 : 7) : isDark ? 24 : 16} />
                              <span
                                aria-hidden="true"
                                className="absolute inset-y-0 left-0 w-[2.5px]"
                                style={{ backgroundColor: cc, opacity: past ? 0.45 : 1 }}
                              />
                              <b
                                className={`text-[11px] leading-[13.5px] font-bold text-ink tracking-[-0.02em] line-clamp-2 ${
                                  past ? 'opacity-55' : ''
                                }`}
                              >
                                {c.subjectNm}
                              </b>
                              {c.classroom && (
                                <span
                                  className={`text-[10.5px] leading-[12.5px] text-ink-2 tracking-[-0.02em] truncate ${
                                    past ? 'opacity-55' : ''
                                  }`}
                                >
                                  {c.classroom}
                                </span>
                              )}
                            </button>
                          );
                        })}

                        {isToday && showNowLine && (
                          <span
                            aria-hidden="true"
                            style={{ top: topPx(nowMin) }}
                            className="absolute inset-x-0 h-[2px] bg-urgent rounded-full pointer-events-none z-[2] before:content-[''] before:absolute before:-left-1 before:-top-[3px] before:w-2 before:h-2 before:rounded-full before:bg-urgent"
                          />
                        )}
                      </div>
                    );
                  })}

                  {/* 전체 현재 시각 점선 */}
                  {showNowLine && (
                    <div
                      aria-hidden="true"
                      style={{ top: topPx(nowMin) }}
                      className="absolute left-[31px] right-0 border-t-[1.5px] border-dashed border-urgent/45 pointer-events-none"
                    />
                  )}
                </div>
              </div>

              {/* 시간 미지정 과목 */}
              {unscheduled.length > 0 && (
                <>
                  <div className="flex items-baseline justify-between px-4 pt-5 pb-2 text-[13px] font-semibold text-ink-2">
                    <span>시간 미지정 과목</span>
                    <span className="text-[11px] text-ink-3">{unscheduled.length}</span>
                  </div>
                  <div className="mx-4 rounded-surface bg-surface overflow-hidden divide-y divide-line">
                    {unscheduled.map(t => (
                      <div key={t.id} className="px-4 py-3 flex items-center gap-3">
                        <span
                          aria-hidden="true"
                          className="w-[3px] h-7 rounded-full shrink-0"
                          style={{ backgroundColor: colorVarOf(t.subjectNm) }}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="text-[15px] font-medium text-ink truncate">{t.subjectNm}</div>
                          <div className="text-[12px] text-ink-2">
                            {t.profNm ? `${t.profNm} · ` : ''}시간표에 표시되지 않아요
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* 채플 카드 (수강 중일 때만) */}
              {!otherTt && state.academicData?.chapel?.enrolled && !termView.term?.semester.match(/[34]/) && (
                <>
                  <div className="px-4 pt-5 pb-2 text-[13px] font-semibold text-ink-2">채플</div>
                  <ChapelCardV2 chapel={state.academicData.chapel} />
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* ================= 2) 출결 ================= */}
      {seg === 'attendance' && (
        <div>
          {attFolded ? (
            <div className="mx-4 mt-3 p-4 rounded-card bg-surface">
              <b className="block text-[16px] font-bold text-ink">
                {attView.mode === 'stale'
                  ? '이번 학기 출결이 아직 없어요'
                  : termView.mode === 'now'
                    ? '계절학기 출결 기록이 아직 없어요'
                    : '방학이에요'}
              </b>
              <p className="mt-1 text-[13px] text-ink-2 break-keep">
                {attView.mode === 'stale' || termView.mode === 'now'
                  ? '전자출결에 기록이 올라오면 여기에 보여요.'
                  : '지금은 출석을 확인할 수업이 없어요.'}
              </p>
              <PastToggle open={pastAtt.open} what="출결" onClick={pastAtt.toggle} />
            </div>
          ) : (
            attTerms.length > 1 && (
              <div className="flex items-center justify-between px-4 pt-2.5">
                <span className="text-[12px] text-ink-2">{attView.term ? attendanceTermLabel(otherAtt || attView.term) : ''}</span>
                <button
                  type="button"
                  aria-expanded={pastAtt.open}
                  onClick={pastAtt.toggle}
                  className="h-8 px-2.5 rounded-[7px] bg-surface text-ink text-[12px] font-semibold"
                >
                  {pastAtt.open ? '지난 학기 닫기' : '지난 학기'}
                </button>
              </div>
            )
          )}
          {attPicker}
          {attFolded && !pastAtt.open ? null : otherAtt && !attCourses.length ? (
            <PastNotice
              isLoading={pastAtt.isLoading}
              hasFailed={pastAtt.hasFailed}
              empty="이 학기에는 전자출결 기록이 없어요."
              onRetry={() => pastAtt.pick(pastAtt.key)}
            />
          ) : attCourses.length === 0 ? (
            <EmptyState
              icon="uchek"
              title="전자출결 기록이 아직 없어요"
              description="종합정보·전자출결을 새로고침하면 과목별 출석·지각·결석과 주차별 매트릭스를 보여 드려요."
              action={{ label: isLoading ? '불러오는 중...' : '출결 불러오기', onClick: onRefresh }}
            />
          ) : (
            <>
              <div className="grid grid-cols-3 mx-4 mt-2 border-y border-line divide-x divide-line">
                <div className="py-3 pl-3">
                  <b className="block text-[20px] leading-6 font-semibold text-ink">
                    {attTotals.rate.toFixed(1)}
                    <small className="text-[13px] text-ink-3 font-medium">%</small>
                  </b>
                  <span className="text-[11px] text-ink-2">전체 출석 인정률</span>
                </div>
                <div className="py-3 pl-3">
                  <b className={`block text-[20px] leading-6 font-semibold ${attTotals.absent > 0 ? 'text-urgent' : 'text-ink'}`}>
                    {attTotals.absent}
                  </b>
                  <span className="text-[11px] text-ink-2">결석 누적</span>
                </div>
                <div className="py-3 pl-3">
                  <b className={`block text-[20px] leading-6 font-semibold ${attTotals.late > 0 ? 'text-soon-ink' : 'text-ink'}`}>
                    {attTotals.late}
                  </b>
                  <span className="text-[11px] text-ink-2">지각 누적</span>
                </div>
              </div>

              <AttendanceLegend className="px-4 pt-2.5 pb-1" />

              <div className="mt-1.5 divide-y divide-line">
                {attCourses.map(c => {
                  const { rate } = calcCourseAttendance(c);
                  const cc = colorVarOf(c.name);
                  const mat = buildMatrixProps(c);
                  return (
                    <button
                      key={`${c.code}_${c.section}_${c.lectureNo}`}
                      type="button"
                      onClick={() => setSelectedAtt(c)}
                      className="w-full px-4 py-3 text-left active:bg-surface"
                    >
                      <div className="flex items-center gap-2 mb-2">
                        <span
                          aria-hidden="true"
                          className="w-[3px] h-4 rounded-full shrink-0"
                          style={{ backgroundColor: cc }}
                        />
                        <span className="flex-1 min-w-0 text-[15px] font-semibold text-ink truncate">
                          {c.name}
                        </span>
                        <span
                          className={`text-[15px] font-bold ${
                            c.absent > 0 ? 'text-urgent' : rate < 95 ? 'text-soon-ink' : 'text-ink'
                          }`}
                        >
                          {rate.toFixed(1)}
                          <small className="text-[11px] text-ink-3 font-medium">%</small>
                        </span>
                        <V2Icon name="chev" size={16} className="text-ink-3" />
                      </div>
                      {c.weeks && c.weeks.length > 0 ? (
                        <AttendanceMatrix
                          courseName={c.name}
                          weeks={mat.weeks}
                          sessionsPerWeek={mat.sessionsPerWeek}
                          slots={mat.slots}
                          currentWeek={mat.currentWeek}
                        />
                      ) : (
                        <p className="text-[12px] text-ink-3">{otherAtt ? '주차별 기록을 받지 못했어요. 학기를 다시 누르면 불러와요.' : '주차별 기록은 다음 동기화 때 불러와요.'}</p>
                      )}
                      <div className="flex flex-wrap gap-2.5 mt-1.5 text-[11px] text-ink-2">
                        <span>
                          출석 <b className="text-ink">{c.attend}</b>
                        </span>
                        {c.late > 0 && (
                          <span>
                            지각 <b className="text-soon-ink">{c.late}</b>
                          </span>
                        )}
                        {c.early > 0 && (
                          <span>
                            조퇴 <b className="text-soon-ink">{c.early}</b>
                          </span>
                        )}
                        {c.absent > 0 && (
                          <span>
                            결석 <b className="text-urgent">{c.absent}</b>
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* ================= 과목 색 팔레트 시트 ================= */}
      <BottomSheet open={paletteOpen} onClose={() => setPaletteOpen(false)} ariaLabel="과목 색 테마">
        <div className="flex items-start justify-between pl-5 pr-3 mb-2">
          <div>
            <div className="text-[12.5px] text-ink-2 flex items-center gap-1.5">
              <V2Icon name="palette" size={14} />
              과목 색 테마
            </div>
            <h3 className="text-[20px] font-bold text-ink mt-0.5">시간표 색을 골라 보세요</h3>
          </div>
          <button
            type="button"
            onClick={() => setPaletteOpen(false)}
            aria-label="닫기"
            className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink"
          >
            <V2Icon name="close" size={20} />
          </button>
        </div>

        <div className="flex flex-col gap-1.5 px-4" role="radiogroup" aria-label="과목 색 팔레트">
          {SUBJECT_THEMES.map(p => {
            const active = palId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onThemeChange(p.id)}
                className={`flex items-center gap-3 p-3 rounded-surface text-left min-h-[56px] transition-colors ${
                  active ? 'bg-accent-soft ring-[1.5px] ring-inset ring-accent' : 'bg-surface'
                }`}
              >
                <span
                  className={`w-[22px] h-[22px] rounded-full grid place-items-center shrink-0 ${
                    active ? 'bg-accent text-on-accent' : 'ring-[1.5px] ring-inset ring-line-strong'
                  }`}
                >
                  {active && <V2Icon name="check" size={13} strokeWidth={2.4} />}
                </span>
                <span className="flex-1 min-w-0">
                  <b className="block text-[14px] font-semibold text-ink">{p.label}</b>
                  <small className="block text-[11px] text-ink-2">{p.desc}</small>
                </span>
                <span className="flex gap-[3px] shrink-0">
                  {p.colors.slice(0, 6).map((_, i) => (
                    <i
                      key={i}
                      style={{ backgroundColor: getCoursePaletteColor(p.id, i, isDark) }}
                      className="w-3.5 h-[22px] rounded-[4px]"
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>

        {todayBlocks.length > 0 && (
          <div className="grid grid-cols-4 gap-1 mx-4 mt-3">
            {todayBlocks.slice(0, 4).map(b => {
              const cc = colorVarOf(b.subjectNm);
              return (
                <div
                  key={b.id}
                  style={{ boxShadow: `inset 2.5px 0 0 ${cc}` }}
                  className="relative isolate bg-bg h-[30px] rounded-[6px] pl-[7px] pr-1 text-[11px] font-semibold text-ink flex items-center truncate"
                >
                  <Tint color={cc} pct={18} />
                  {b.subjectNm}
                </div>
              );
            })}
          </div>
        )}
        <p className="px-5 pt-2.5 text-[11.5px] text-ink-3">
          과목별 개별 색은 과목 상세 화면에서 따로 바꿀 수 있어요.
        </p>
      </BottomSheet>

      {/* ================= 수업 상세 시트 (장식 출석 처리됨 배지 제거 · D5) ================= */}
      <BottomSheet
        open={Boolean(selectedSlot)}
        onClose={() => setSelectedSlot(null)}
        ariaLabel={selectedSlot?.subjectNm || '수업 상세'}
      >
        {selectedSlot && (
          <div>
            <div className="flex items-start gap-2.5 pl-5 pr-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 text-[13px] text-ink-2">
                  <i
                    aria-hidden="true"
                    className="w-[9px] h-[9px] rounded-[2px] inline-block"
                    style={{ backgroundColor: colorVarOf(selectedSlot.subjectNm) }}
                  />
                  <span>
                    {DOW[selectedSlot.dayOfWeek]}요일 {selectedSlot.startTime} – {selectedSlot.endTime}
                  </span>
                </div>
                <h3 className="text-[20px] leading-[27px] font-bold text-ink mt-1">
                  {selectedSlot.subjectNm}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSlot(null)}
                aria-label="닫기"
                className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink"
              >
                <V2Icon name="close" size={20} />
              </button>
            </div>

            <div className="grid grid-cols-2 mx-5 mt-3.5 border-t border-line">
              <div className="py-2.5 pr-2.5 border-b border-line">
                <span className="block text-[11px] text-ink-2">강의실</span>
                <b className="text-[14px] font-semibold text-ink">{selectedSlot.classroom || '-'}</b>
              </div>
              <div className="py-2.5 pl-3 border-b border-l border-line">
                <span className="block text-[11px] text-ink-2">교수</span>
                <b className="text-[14px] font-semibold text-ink">{selectedSlot.profNm || '-'}</b>
              </div>
              {!otherTt && (<>
              <div className="py-2.5 pr-2.5 border-b border-line">
                <span className="block text-[11px] text-ink-2">LMS 연결</span>
                <b className="text-[14px] font-semibold text-ink">
                  {selectedCourse ? `${selectedCourse.class_no || ''}분반 연결됨` : '미연결'}
                </b>
              </div>
              <div className="py-2.5 pl-3 border-b border-l border-line">
                <span className="block text-[11px] text-ink-2">출결 요약</span>
                <b className="text-[14px] font-semibold text-ink">
                  {selectedSlotAtt
                    ? `출석 ${selectedSlotAtt.attend} · 결석 ${selectedSlotAtt.absent}`
                    : '-'}
                </b>
              </div>
              </>)}
            </div>

            <div className="px-5 pt-4 flex gap-2">
              {selectedCourse && (
                <button
                  type="button"
                  onClick={() => {
                    const cid = selectedCourse.course_id;
                    setSelectedSlot(null);
                    onOpenCourse(cid);
                  }}
                  className="flex-1 h-12 rounded-surface ring-1 ring-inset ring-line-strong text-[14.5px] font-semibold text-ink"
                >
                  과목 보기
                </button>
              )}
              {isCurrent && (
                <button
                  type="button"
                  onClick={() => launchCampusApp('attendance').catch(() => {})}
                  className="flex-1 h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <V2Icon name="uchek" size={17} />
                  전자출결 열기
                </button>
              )}
            </div>
          </div>
        )}
      </BottomSheet>

      {/* ================= 과목별 주차 출결 상세 SubScreen ================= */}
      {selectedAtt && (
        <SubScreen
          title={`${selectedAtt.name} 출결`}
          onBack={() => setSelectedAtt(null)}
        >
          <div className="grid grid-cols-4 mx-4 mt-2 rounded-surface bg-surface divide-x divide-line text-center">
            {(
              [
                ['출석', selectedAtt.attend, 'text-ok'],
                ['지각', selectedAtt.late, selectedAtt.late > 0 ? 'text-soon-ink' : 'text-ink'],
                ['조퇴', selectedAtt.early, selectedAtt.early > 0 ? 'text-soon-ink' : 'text-ink'],
                ['결석', selectedAtt.absent, selectedAtt.absent > 0 ? 'text-urgent' : 'text-ink'],
              ] as const
            ).map(([label, val, cls]) => (
              <div key={label} className="py-3">
                <b className={`block text-[20px] font-bold ${cls}`}>{val}</b>
                <span className="text-[11px] text-ink-2">{label}</span>
              </div>
            ))}
          </div>

          {selectedAtt.weeks && selectedAtt.weeks.length > 0 ? (
            <table className="w-[calc(100%-32px)] mx-4 mt-3 border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-[11px] text-ink-3">
                  <th className="py-2 font-medium w-14">주차</th>
                  <th className="py-2 font-medium">날짜 · 시간</th>
                  <th className="py-2 font-medium text-right">상태</th>
                </tr>
              </thead>
              <tbody>
                {selectedAtt.weeks
                  .filter(w => w.status !== null)
                  .slice()
                  .reverse()
                  .map((w, i) => {
                    const glyph = statusToGlyph(w.status);
                    return (
                      <tr key={`${w.week}-${w.cls}-${i}`} className="border-b border-line">
                        <td className="py-2.5 font-semibold text-ink">
                          {w.week}주 {w.cls}차
                        </td>
                        <td className="py-2.5 text-ink-2">
                          {ymdShort(w.date)} {hhmm(w.start)}
                          {w.room ? ` · ${w.room}` : ''}
                        </td>
                        <td className="py-2.5 text-right">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                            <AttendanceIcon kind={glyph} size={13} />
                            {w.status ? CLASS_STATUS_LABEL[w.status] : '예정'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          ) : (
            <EmptyState icon="uchek" description="주차별 상세 기록이 없어요." />
          )}
        </SubScreen>
      )}
    </div>
  );
};
