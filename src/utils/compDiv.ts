import type { GradeSubject, GradeSummary, MajorRequest, TransferCredit } from '../types';

/**
 * 이수구분 → 졸업 영역. 학교 공통코드 000041의 줄임말 (2027-01-01 확인):
 * 교필 교선 기초 전필 전선 교직 부전 일선 마전(마이크로) 복필 복선 학석 평생 연계 공필 공선 계공 융합 특화
 */
export type CreditDivision = 'general' | 'common' | 'major' | 'other';

export function divisionOf(compDiv: string | undefined): CreditDivision {
  const div = compDiv || '';
  if (div.startsWith('교직')) return 'other'; // 교직과정은 교양이 아님 (교양 상한에 걸리면 안 됨)
  if (div.startsWith('교')) return 'general';
  if (div.startsWith('계')) return 'common';
  if (div.startsWith('전')) return 'major';
  return 'other'; // 일반선택, 다전공 등
}

/** 서버 총 취득학점(COPL_PNT)과 같게 F/NP, 미확정 성적, 재수강 대상, 괄호 학점은 제외 */
export function countsTowardGraduation(sub: GradeSubject): boolean {
  const grade = (sub.grade || '').toUpperCase().trim();
  if (!grade || ['F', 'NP', 'FAIL', 'U'].includes(grade)) return false;
  return !sub.retake && !sub.parenthesizedCredit && sub.credits > 0;
}

/** 이수구분별 학점 합 */
export function sumDivisions(rows: { compDiv: string; credits: number }[]): Record<CreditDivision, number> {
  const sum = { general: 0, common: 0, major: 0, other: 0 };
  for (const r of rows) sum[divisionOf(r.compDiv)] += r.credits;
  return sum;
}

export const countedSubjects = (grades: GradeSummary | null | undefined): GradeSubject[] =>
  (grades?.semesters || []).flatMap(s => s.subjects).filter(countsTowardGraduation);

/** second = 학위가 하나 더 나오는 제2전공(복수·융합·연계·세부전공), minor 부전공, special 특화전공, micro 마이크로전공 */
export type MultiMajorKind = 'second' | 'minor' | 'special' | 'micro';

/**
 * 전공구분 코드(MAJR_GBCD) 1 주전공 2 복수 3 부전공 5 마이크로 7 특화. 코드가 없거나 모르면 이름으로.
 * main 주전공(이름은 '전공'으로 옴), none 다전공이 아닌 학·석사연계과정, null 모르는 종류
 */
export function multiMajorKind(m: Pick<MajorRequest, 'type' | 'code'>): MultiMajorKind | 'main' | 'none' | null {
  const byCode = { '1': 'main', '2': 'second', '3': 'minor', '5': 'micro', '7': 'special' } as const;
  const known = byCode[m.code as keyof typeof byCode];
  if (known) return known;
  if (/^전공$|주전공|제1전공|단일전공/.test(m.type)) return 'main';
  if (/학\s*[·ㆍ.]?\s*석사/.test(m.type)) return 'none'; // 이름의 '연계'가 연계전공으로 잡히지 않게 먼저 봄
  if (/마이크로/.test(m.type)) return 'micro';
  if (/특화/.test(m.type)) return 'special';
  if (/부전공/.test(m.type)) return 'minor';
  if (/복수|융합|연계|세부/.test(m.type)) return 'second';
  return null;
}

/** 다전공 종류별로 학점을 셀 이수구분. '평생'은 평생교육학·HRD 융합전공 과목 */
const KIND_DIVISIONS: Record<MultiMajorKind, RegExp> = {
  second: /^(복|융합|연계|평생)/,
  minor: /^부전/,
  special: /^특화/,
  micro: /^마(전|이크로)/,
};

export const creditsOfKind = (kind: MultiMajorKind, rows: (GradeSubject | TransferCredit)[]): number =>
  rows.filter(r => KIND_DIVISIONS[kind].test(r.compDiv || '')).reduce((a, r) => a + r.credits, 0);
