import type { ClassAttendance, ClassAttendStatus, Course } from '../types';

/** LMS 과목과 이어진 전자출결 과목. LMS course_id = 연도·학기 + 'HS00' + 교과목 코드 + 분반 (예: 202620HS00AS012A) */
export function matchClassAttendance(course: Course | undefined, list: ClassAttendance[] | undefined): ClassAttendance | undefined {
  if (!course || !list?.length) return undefined;
  const id = course.course_id || '';
  // 학기: 1학기 '10', 2학기 '20' (202620HS00…)
  const byCode = list.find(a => a.code && a.section && id.startsWith(`${a.year}${a.term}`) && id.endsWith(`${a.code}${a.section}`));
  if (byCode) return byCode;
  // 코드가 안 맞는 과목은 이름이 정확히 같은 것이 하나뿐일 때만 (전자출결 목록은 이번 학기 과목뿐)
  const norm = (s: string) => s.replace(/\(.*?\)/g, '').replace(/\s+/g, '');
  const name = norm(course.course_nm || '');
  if (!name) return undefined;
  const byName = list.filter(a => norm(a.name || '') === name);
  return byName.length === 1 ? byName[0] : undefined;
}

export const CLASS_STATUS_LABEL: Record<ClassAttendStatus, string> = {
  attend: '출석',
  late: '지각',
  early: '조퇴',
  absent: '결석',
  cancel: '휴강',
  excused: '공결',
  other: '기타',
};
