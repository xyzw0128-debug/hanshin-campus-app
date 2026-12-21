import type { Course, TimetableItem, UserConfig } from '../types';
import { matchCourse } from './courseMatch';
import { getSubjectColorIndex } from './timetable';

/** 시간표·과목 색 묶음. 실제 색은 index.css 의 [data-subject-theme] */
export type SubjectTheme = NonNullable<UserConfig['subjectTheme']>;
export const SUBJECT_THEMES: Array<{ id: SubjectTheme; label: string }> = [
  { id: 'clear', label: '선명하게' },
  { id: 'soft', label: '연하게' },
  { id: 'vivid', label: '진하게' },
  { id: 'one', label: '한 가지 색' },
  { id: 'gray', label: '무채색' },
];

const CHAPEL = 8; // 채플은 늘 회색
const COUNT = 8;

/**
 * 과목 색 번호. 이름에서 고른 색이 이미 쓰였으면 남은 색으로 옮겨 8과목까지는 서로 겹치지 않는다.
 * 시간표와 이어진 LMS 과목은 같은 색. bySubject = 시간표 과목 이름, byCourse = LMS course_id
 */
export function subjectColors(courses: Course[], timetable: TimetableItem[] | undefined): { bySubject: Map<string, number>; byCourse: Map<string, number> } {
  const bySubject = new Map<string, number>();
  const byCourse = new Map<string, number>();
  const used = new Set<number>();
  const pick = (name: string) => {
    if (name.includes('채플')) return CHAPEL;
    const base = getSubjectColorIndex(name) % COUNT;
    for (let i = 0; i < COUNT; i++) {
      const c = (base + i) % COUNT;
      if (!used.has(c)) {
        used.add(c);
        return c;
      }
    }
    return base;
  };
  const names = [...new Set((timetable || []).map(t => t.subjectNm))].sort();
  for (const n of names) bySubject.set(n, pick(n));
  for (const t of timetable || []) {
    const c = matchCourse(t, courses);
    if (c && !byCourse.has(c.course_id)) byCourse.set(c.course_id, bySubject.get(t.subjectNm)!);
  }
  for (const c of [...courses].sort((a, b) => a.course_id.localeCompare(b.course_id))) {
    if (!byCourse.has(c.course_id)) byCourse.set(c.course_id, pick(c.course_nm));
  }
  return { bySubject, byCourse };
}
