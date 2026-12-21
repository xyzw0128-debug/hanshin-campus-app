import type { Course } from '../types';
import { normalizeSubjectName } from './timetable';

/**
 * 종합정보 시간표의 과목과 LMS 과목을 이름으로 잇는다 (두 시스템에 공통 번호가 없음).
 * 괄호·띄어쓰기·대소문자를 무시하고 같은 이름 → 교수 이름으로 고르기 → 한쪽이 다른 쪽을 포함하는 과목이 하나뿐일 때.
 * 확실하지 않으면 null: 다른 과목의 할 일을 보여 주는 것보다 '못 찾음'이 낫다.
 */
export function matchCourse(
  subject: { subjectNm: string; profNm?: string },
  courses: Course[],
  links?: Record<string, string>,
): Course | null {
  const linkedId = links?.[subject.subjectNm];
  if (linkedId) {
    const found = courses.find(c => c.course_id === linkedId);
    if (found) return found;
  }
  const name = normalizeSubjectName(subject.subjectNm);
  if (!name) return null;
  const prof = (subject.profNm || '').replace(/\s+/g, '');
  const pick = (list: Course[]): Course | null => {
    const ids = new Set(list.map(c => c.course_id));
    if (ids.size === 1) return list[0];
    const same = prof ? list.filter(c => (c.prof_nm || '').replace(/\s+/g, '') === prof) : [];
    return new Set(same.map(c => c.course_id)).size === 1 ? same[0] : null;
  };
  const exact = courses.filter(c => normalizeSubjectName(c.course_nm) === name);
  if (exact.length > 0) return pick(exact);
  const near = courses.filter(c => {
    const n = normalizeSubjectName(c.course_nm);
    return n.length >= 3 && name.length >= 3 && (n.includes(name) || name.includes(n));
  });
  return near.length > 0 ? pick(near) : null;
}
