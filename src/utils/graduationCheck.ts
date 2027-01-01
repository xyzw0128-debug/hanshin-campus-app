import type { GradeSummary, GraduationDiagnosis, GraduationRequiredCourse, StudentRecord } from '../types';
import { isSeasonalSemester } from './gradeChecks';
import { EXTRA_CURRICULAR, FOREIGN_EXEMPT_COURSES, GENERAL_REQUIRED_COURSES, isExtraCurricularExempt, MIN_REGISTERED_SEMESTERS, pickByYear, requiredCourseCount, type StudentContext } from '../data/academicRules';

export { MIN_REGISTERED_SEMESTERS, type StudentContext };

/**
 * 졸업 요건 점검: 기존 졸업진단(um72_0272004, 성적과 합산된 값)과 학적 요약으로 남은 요건을 정리. 새 요청 없음.
 * 교양필수 목록은 학생에게 해당하지 않는 과목(신학대학 전용, 특정 학번부터 등)도 함께 오므로
 * 비고(NOTE) 문구로 해당 여부와 필요 과목 수를 판단한다. 문구를 해석하지 못하면 applies=null.
 * 규정 출처: 홈페이지 졸업 안내(P4935)·졸업학점 PDF — docs/research-2026-11.md. 나 > 졸업 진단에서 씀.
 */


/** 신학대학 소속 (졸업학점 별표: 신학부 신학·기독교교육학). '신학·인문융합계열'은 모집단위라 그것만으로는 알 수 없음 */
function isTheology(dept: string): boolean | null {
  const rest = dept.replace(/신학\s*[·ㆍ.]?\s*인문\s*융합\s*(계열)?/g, '').trim();
  if (!rest) return null;
  return /신학|기독교(교육|상담)/.test(rest);
}

/**
 * 교양 상한이 없는 학생(외국인학생, 컴퓨터공학부·정보통신학부 2007~2015학번)이면 상한 때문에 뺀 학점을 되돌림.
 * 종합정보가 상한 값을 함께 주더라도 홈페이지 졸업 안내(P4935)를 따름
 */
export function withoutGeneralCap(
  g: GraduationDiagnosis | null | undefined,
  record: StudentRecord | null | undefined,
  ctx: StudentContext
): GraduationDiagnosis | null {
  if (!g) return null;
  const y = ctx.admissionYear;
  const itExempt = y !== null && y >= 2007 && y <= 2015 && /컴퓨터공학|정보통신/.test(`${record?.dept || ''} ${record?.major || ''}`);
  if (!g.generalMaxCredits || !(ctx.foreign || itExempt)) return g;
  const excess = g.creditsComputed ? Math.max(0, g.generalAcquiredCredits - g.generalMaxCredits) : 0;
  const total = round1(g.totalAcquiredCredits + excess);
  return {
    ...g,
    generalMaxCredits: undefined,
    totalAcquiredCredits: total,
    completionPercent: g.totalRequiredCredits > 0 ? Math.min(100, round1((total / g.totalRequiredCredits) * 100)) : 0,
  };
}

export function buildStudentContext(studentNo?: string | null, record?: StudentRecord | null): StudentContext {
  const y = /^(\d{4})/.exec(String(studentNo || '').trim());
  const year = y ? Number(y[1]) : NaN;
  const dept = `${record?.dept || ''} ${record?.major || ''}`.trim();
  const admission = record?.admissionType || '';
  return {
    admissionYear: year >= 1990 && year <= 2100 ? year : null,
    transfer: admission ? /편입/.test(admission) : null,
    theology: isTheology(dept),
    ...(/학사편입/.test(admission) ? { bachelorTransfer: true } : {}),
    ...(/외국인/.test(admission) ? { foreign: true } : {}),
    ...(/장애|특수교육대상/.test(admission) ? { disabled: true } : {}),
    ...(/아노덴/.test(dept) ? { anoden: true } : {}),
  };
}

export interface RequiredCourseStatus {
  name: string;
  category: string;
  applies: boolean | null; // 이 학생에게 해당하는지. 판단할 수 없으면 null
  requiredCount: number; // 이수해야 하는 과목 수
  completedCount: number | null;
  remaining: number | null; // 더 들어야 하는 과목 수 (해당 없음·모름이면 null)
  note: string;
}

const both = (a: boolean | null, b: boolean | null): boolean | null =>
  a === false || b === false ? false : a === null || b === null ? null : true;

/** 비고 문구 → 해당 여부. 예: "2023학번부터(편입생 면제)", "신학대학(외국인학생 면제)", "모든 대학(신학대학 제외 …)" */
function courseApplies(name: string, note: string, ctx: StudentContext): boolean | null {
  if (ctx.foreign && (/외국인[^,)]*면제/.test(note) || FOREIGN_EXEMPT_COURSES.includes(name))) return false;
  let applies: boolean | null = true;
  const from = /(\d{4})학번부터/.exec(note);
  if (from) applies = both(applies, ctx.admissionYear === null ? null : ctx.admissionYear >= Number(from[1]));
  if (/신학대학\s*제외/.test(note)) applies = both(applies, ctx.theology === null ? null : !ctx.theology);
  else if (/^신학대학(?!\s*\d)/.test(note.trim())) applies = both(applies, ctx.theology);
  if (/편입생?\s*면제/.test(note)) applies = both(applies, ctx.transfer === null ? null : !ctx.transfer);
  return applies;
}

/** 비고 문구 → 필요 과목 수. 예: "신학대학 8개 과목, 그외대학 4개 과목(…일반편입생_신학대학 4개/그외대학 2개 과목)", "2016학번부터 4개 과목(편입생 2개 과목)" */
function courseCount(note: string, ctx: StudentContext): number | null | undefined {
  const pick = (theo: string, other: string) =>
    ctx.theology === null ? (theo === other ? Number(theo) : null) : Number(ctx.theology ? theo : other);
  if (ctx.transfer) {
    const split = /편입생?[_\s]*신학대학\s*(\d+)개\s*\/\s*그외대학\s*(\d+)개/.exec(note);
    if (split) return pick(split[1], split[2]);
    const single = /편입생?\s*(\d+)개/.exec(note);
    if (single) return Number(single[1]);
  }
  const main = note.replace(/\([^)]*\)/g, '');
  const split = /신학대학\s*(\d+)개[^,]*,\s*그외대학\s*(\d+)개/.exec(main);
  if (split) return pick(split[1], split[2]);
  const n = /(\d+)개\s*과목/.exec(main);
  return n ? Number(n[1]) : undefined; // 비고에 과목 수가 없음
}

export function checkRequiredCourses(courses: GraduationRequiredCourse[] | undefined, ctx: StudentContext): RequiredCourseStatus[] {
  return (courses || [])
    .filter(c => c.unit !== '점') // 비교과(점수)는 checkExtraCurricular에서
    .map(c => {
      // 주전공필수는 과목 코드가 이름 자리에 오고 비고에 과목명이 옴 (예: SG401 / 졸업논문)
      const isMajor = /전공/.test(c.category);
      const name = isMajor && c.note && /^[A-Z]{1,4}\d{2,}/.test(c.name) ? `${c.note} (${c.name})` : c.name;
      let applies = isMajor ? true : courseApplies(c.name, c.note, ctx);
      let count = isMajor ? 1 : courseCount(c.note, ctx);
      // 비고로 판단하지 못하면 홈페이지 교양필수 표(academicRules)로 보충. 표에도 없는 과목이면 1과목
      if (!isMajor && (applies === null || count == null)) {
        const inTable = GENERAL_REQUIRED_COURSES.some(r => r.name === c.name);
        const fromTable = requiredCourseCount(c.name, ctx);
        if (applies === null && fromTable !== null) applies = fromTable > 0;
        if (count == null) {
          if (fromTable !== null && fromTable > 0) count = fromTable;
          else if (count === undefined && (!inTable || fromTable === 0)) count = 1;
          else count = null; // 비고가 모호하거나(대학별 수가 다른데 소속 모름) 표로도 판단 불가
        }
      }
      // 학사편입생은 교양과목을 이수하지 않아도 됨 (P4935 교양필수 표 아래 안내)
      if (!isMajor && ctx.bachelorTransfer) applies = false;
      const known = applies === true && count !== null && c.completedCount !== null;
      return {
        name,
        category: c.category,
        applies: applies === true && count === null ? null : applies,
        requiredCount: count ?? 0,
        completedCount: c.completedCount,
        remaining: known ? Math.max(0, count - c.completedCount) : null,
        note: c.note,
      };
    });
}

export interface ExtraCurricularStatus {
  applies: boolean | null;
  semesters: number | null; // 비교과 이수 학기
  points: number | null; // 마일리지 점수
  met: boolean | null;
  pointsLeft: number | null;
}

/** 비교과 졸업인증. 졸업진단의 비교과 행 PNT가 "2학기125" 형식(이수 학기 + 점수) */
export function checkExtraCurricular(courses: GraduationRequiredCourse[] | undefined, ctx: StudentContext): ExtraCurricularStatus {
  const row = (courses || []).find(c => c.unit === '점' || /비교과/.test(c.category));
  const m = /(?:(\d+)\s*학기)?\s*([\d.]+)?/.exec(row?.earned || '');
  const semesters = m?.[1] ? Number(m[1]) : row ? 0 : null;
  const points = m?.[2] ? Number(m[2]) : row ? 0 : null;
  const rule = pickByYear(EXTRA_CURRICULAR, ctx.admissionYear);
  let applies: boolean | null = ctx.admissionYear === null ? null : !!rule;
  if (isExtraCurricularExempt(ctx)) applies = false; // 편입 등 예외
  if (!row || applies !== true) return { applies: row ? applies : null, semesters, points, met: null, pointsLeft: null };
  const met = (points || 0) >= rule.points || (rule.semesters !== null && (semesters || 0) >= rule.semesters);
  return { applies, semesters, points, met, pointsLeft: Math.max(0, rule.points - (points || 0)) };
}

export interface CreditArea {
  key: 'total' | 'general' | 'common' | 'major';
  label: string;
  required: number;
  acquired: number;
  remaining: number;
  max?: number; // 교양 최대 인정학점
  excess?: number; // 상한을 넘어 졸업학점에 들어가지 않는 학점
}

export interface GraduationReview {
  credits: CreditArea[];
  requiredCourses: RequiredCourseStatus[];
  missingCourses: RequiredCourseStatus[]; // 해당되는데 덜 들은 필수 과목
  extraCurricular: ExtraCurricularStatus;
  semesters: {
    registered: number | null; // 이수 학기 (학적 요약)
    left: number | null; // 8학기까지 남은 학기 (편입생은 기준이 달라 null)
    averageCredits: number | null; // 지금까지 정규학기 평균 취득학점
    neededPerSemester: number | null; // 남은 학기에 학기당 필요한 학점
  };
  /** 종합정보 총 취득학점 중 과목 목록에서 영역을 찾지 못한 학점 (편입 인정학점 등). 없으면 0 */
  unlistedCredits: number;
  creditsComputed: boolean; // 성적으로 취득학점을 계산했는지 (false면 학점 수치 신뢰 불가)
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function reviewGraduation(
  graduation: GraduationDiagnosis | null | undefined,
  grades: GradeSummary | null | undefined,
  record: StudentRecord | null | undefined,
  ctx: StudentContext
): GraduationReview | null {
  if (!graduation) return null;
  const g = graduation;
  const area = (key: CreditArea['key'], label: string, required: number, acquired: number): CreditArea => ({
    key,
    label,
    required,
    acquired,
    remaining: round1(Math.max(0, required - acquired)),
  });
  const credits: CreditArea[] = [area('total', '졸업학점', g.totalRequiredCredits, g.totalAcquiredCredits)];
  const general = area('general', '교양', g.generalRequiredCredits, g.generalAcquiredCredits);
  if (g.generalMaxCredits) {
    general.max = g.generalMaxCredits;
    general.excess = round1(Math.max(0, g.generalAcquiredCredits - g.generalMaxCredits));
  }
  credits.push(general);
  if (g.commonRequiredCredits) credits.push(area('common', '계열공통', g.commonRequiredCredits, g.commonAcquiredCredits || 0));
  credits.push(area('major', '전공', g.majorRequiredCredits, g.majorAcquiredCredits));

  const requiredCourses = checkRequiredCourses(g.requiredCourses, ctx);
  // 교양 상한을 적용하기 전 합계와 비교 (상한 초과분을 누락으로 잘못 알리지 않게)
  const listed = g.generalAcquiredCredits + (g.commonAcquiredCredits || 0) + g.majorAcquiredCredits + g.otherAcquiredCredits;
  const unlistedCredits =
    g.creditsComputed && ctx.transfer !== false ? round1(Math.max(0, (grades?.totalAcquiredCredits || 0) - listed)) : 0;

  const registered = record?.completedSemesters || null;
  const left = registered === null || ctx.transfer !== false ? null : Math.max(0, MIN_REGISTERED_SEMESTERS - registered);
  const regular = (grades?.semesters || []).filter(s => !isSeasonalSemester(s) && s.acquiredCredits > 0);
  const averageCredits = regular.length ? round1(regular.reduce((a, s) => a + s.acquiredCredits, 0) / regular.length) : null;
  const totalLeft = credits[0].remaining;

  return {
    credits,
    requiredCourses,
    missingCourses: requiredCourses.filter(c => c.applies === true && (c.remaining || 0) > 0),
    extraCurricular: checkExtraCurricular(g.requiredCourses, ctx),
    semesters: {
      registered,
      left,
      averageCredits,
      neededPerSemester: left ? round1(totalLeft / left) : null,
    },
    unlistedCredits,
    creditsComputed: !!g.creditsComputed,
  };
}
