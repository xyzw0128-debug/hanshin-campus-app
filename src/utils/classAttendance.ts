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

export interface AttendanceTotals {
  attend: number;
  late: number;
  early: number;
  absent: number;
  excused: number;
  /** 휴강을 뺀 진행 차시 */
  held: number;
  /** 결석이 아닌 비율(%). 아직 진행한 수업이 없으면 null */
  rate: number | null;
}

/** 과목 여러 개(또는 하나)의 출결 합계. 전체와 과목별이 같은 식을 쓰게 한곳에서 계산 */
export function sumClassAttendance(list: ClassAttendance[]): AttendanceTotals {
  const t: AttendanceTotals = { attend: 0, late: 0, early: 0, absent: 0, excused: 0, held: 0, rate: null };
  for (const c of list) {
    t.attend += c.attend || 0;
    t.late += c.late || 0;
    t.early += c.early || 0;
    t.absent += c.absent || 0;
    t.excused += (c.weeks || []).filter(w => w.status === 'excused').length;
  }
  t.held = t.attend + t.late + t.early + t.absent + t.excused;
  if (t.held > 0) t.rate = ((t.held - t.absent) / t.held) * 100;
  return t;
}
