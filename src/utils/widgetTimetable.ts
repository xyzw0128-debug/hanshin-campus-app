import type { AcademicData, AcademicEvent } from '../types';
import { timetableView } from './academicTerm';
import { mergeDayTimetable } from './timetable';

/**
 * 홈 화면 시간표 위젯에 넘기는 앞으로 며칠의 시간표.
 * 학기 판별·연강 합치기를 Java로 다시 만들지 않으려고 날짜별로 다 계산해서 넘긴다 (그리는 쪽: TimetableWidget.java)
 */
export const WIDGET_DAYS = 28;

/** class: 수업 있음 · none: 수업 없는 날 · holiday: 공휴일 · vacation: 방학 · unknown: 그 학기 시간표를 아직 못 받음 */
export type WidgetDayState = 'class' | 'none' | 'holiday' | 'vacation' | 'unknown';

export interface WidgetLesson {
  name: string;
  room: string;
  /** 자정부터 몇 분 */
  start: number;
  end: number;
  /** 과목 색 번호 0~8, 색을 안 쓰면 -1 */
  color: number;
}

export interface WidgetDay {
  /** YYYY-MM-DD */
  date: string;
  state: WidgetDayState;
  /** 공휴일 이름 */
  holiday?: string;
  lessons: WidgetLesson[];
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function buildWidgetDays(
  academic: AcademicData | undefined,
  events: AcademicEvent[],
  holidays: Array<{ name: string; startDate: string; endDate: string }>,
  colorOf: (subjectNm: string) => number | undefined,
  nowMs: number
): WidgetDay[] {
  const today = new Date(nowMs);
  return Array.from({ length: WIDGET_DAYS }, (_, i) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, 12);
    const date = isoOf(day);
    const view = timetableView(academic, events, day.getTime());
    if (view.mode === 'none' || view.mode === 'stale') return { date, state: 'unknown', lessons: [] };
    if (view.mode !== 'now') return { date, state: 'vacation', lessons: [] };
    const holiday = holidays.find(h => h.startDate <= date && date <= h.endDate);
    if (holiday) return { date, state: 'holiday', holiday: holiday.name, lessons: [] };
    const lessons = mergeDayTimetable(view.items.filter(t => !t.unscheduled && t.dayOfWeek === day.getDay())).map(m => ({
      name: m.subjectNm,
      room: m.classroom || '',
      start: m.startMinutes,
      end: m.endMinutes,
      color: colorOf(m.subjectNm) ?? -1,
    }));
    return { date, state: lessons.length ? 'class' : 'none', lessons };
  });
}
