import type { GradeSubject, GradeSummary, SemesterGrade, StudentRecord } from '../types';
import { isTransferStudent } from './studentRecord';
import { ACADEMIC_WARNING, ANODEN_EARLY_GRADUATION_MIN_GPA, DEPT_TRANSFER, EARLY_GRADUATION_MIN_GPA, RETAKE, SEASONAL, pickByYear } from '../data/academicRules';

/**
 * 기존 성적 데이터(um72_0272005)로 하는 학사 규정 점검. 새 요청 없음.
 * 기준값은 src/data/academicRules.ts (홈페이지 학사안내 기준). 화면 연결 전이라 아직 어디서도 부르지 않음.
 */

export const RETAKE_ELIGIBLE_GRADES = RETAKE.eligibleGrades;
export const RETAKE_MAX_TIMES = RETAKE.maxTimes;
export const RETAKE_GRADE_CAP = RETAKE.gradeCap;
export const WARNING_GPA = ACADEMIC_WARNING.gpaBelow;
export const DISMISSAL_CONSECUTIVE = ACADEMIC_WARNING.dismissalConsecutive;
export const TRANSFER_MIN_GPA = DEPT_TRANSFER.minGpa;
export const SEASONAL_TERM_LIMIT = SEASONAL.termMax;
export const SEASONAL_TOTAL_LIMIT = SEASONAL.totalMax;

/**
 * 계절학기 판별. 정규학기는 SMST_GBCD 1·2, 이름 "2024-1학기"(2026-10 HAR). 계절학기 코드·이름은 실제 데이터로
 * 확인하지 못해, 이름에 계절 단어가 있거나 코드가 1·2·Z가 아니면 계절학기로 봄
 */
const SEASONAL_RE = /계절|여름|겨울|하계|동계/;

export const isSeasonalSemester = (sem: SemesterGrade) =>
  SEASONAL_RE.test(sem.semester || '') || (!!sem.semesterCode && !/^[12Z]$/i.test(sem.semesterCode.trim()));

const termLabel = (sem: SemesterGrade) => [sem.year, sem.semester].filter(Boolean).join(' ');

/** 한 해 안의 학기 순서: 1학기 → 여름 계절 → 2학기 → 겨울 계절 */
function termOrder(sem: SemesterGrade): number {
  const s = sem.semester || '';
  if (/하계|여름/.test(s)) return 2;
  if (/동계|겨울/.test(s)) return 4;
  if (sem.semesterCode?.trim() === '2' || /(^|\D)2학기/.test(s)) return 3;
  if (sem.semesterCode?.trim() === '1' || /(^|\D)1학기/.test(s)) return 1;
  return 5;
}

/**
 * 오래된 학기 먼저로 정렬한 사본. 저장된 성적은 최신 학기 먼저(hsctisScraper의 parseGradesData)라
 * "가장 최근 성적"·"최근부터 연속 경고"를 셀 때는 이 순서로 바꿔서 본다
 */
export function chronologicalSemesters(semesters: SemesterGrade[] | undefined): SemesterGrade[] {
  return [...(semesters || [])].sort((a, b) => Number(a.year) - Number(b.year) || termOrder(a) - termOrder(b));
}

/** 성적이 아직 안 나온(평점·과목 성적이 모두 비어 있는) 학기 */
function isPending(sem: SemesterGrade): boolean {
  if (sem.academicWarning) return false;
  if (sem.semesterGpa > 0) return false;
  return !sem.subjects.some(s => /^[A-DF][+0]?$/i.test(s.grade.trim()));
}

/** 평점 0이 정말 0점인지: 성적이 모두 나왔고(빈 칸 없음) 등급 과목이 전부 F. 그 밖의 0은 평점을 못 받은 것으로 봄 */
function isAllF(sem: SemesterGrade): boolean {
  const grades = sem.subjects.map(s => s.grade.trim().toUpperCase());
  const letters = grades.filter(g => /^[A-DF][+0]?$/.test(g));
  return letters.length > 0 && letters.every(g => g === 'F') && grades.every(Boolean);
}

export interface RetakeCandidate {
  subjCode: string;
  subjNm: string;
  compDiv: string;
  credits: number;
  grade: string; // 가장 최근 성적
  term: string; // 가장 최근 수강 학기
  timesTaken: number; // 같은 과목을 들은 횟수
  retakesLeft: number | null; // 남은 재수강 횟수. 필수과목은 제한이 없어 null
}

/**
 * 같은 과목을 묶는 키. 종합정보 과목 코드에는 분반이 붙어 있어("KYC54-C3", 재수강은 "KYC54-A1")
 * 분반을 떼고 봄. 코드가 없으면 이름
 */
const subjectKey = (sub: GradeSubject) => (sub.subjCode || '').trim().replace(/-[^-]*$/, '') || (sub.subjNm || '').trim();

/**
 * 재수강 가능 과목: 같은 과목(분반 뗀 코드, 없으면 이름)의 가장 최근 성적이 C+ 이하인 것.
 * 재수강 횟수 한도를 다 쓴 과목, 종합정보가 이미 재수강·포기 처리한 기록(retake)은 뺌.
 * 학기는 저장 순서와 상관없이 시간순으로 다시 정렬해서 봄.
 */
export function findRetakeCandidates(summary: GradeSummary | null | undefined): RetakeCandidate[] {
  const byKey = new Map<string, { latest: GradeSubject; term: string; times: number }>();
  for (const sem of chronologicalSemesters(summary?.semesters)) {
    for (const sub of sem.subjects) {
      const key = subjectKey(sub);
      if (!key) continue;
      const prev = byKey.get(key);
      byKey.set(key, { latest: sub, term: termLabel(sem), times: (prev?.times || 0) + 1 });
    }
  }
  const out: RetakeCandidate[] = [];
  for (const { latest, term, times } of byKey.values()) {
    // 재수강으로 대체된 기록: 새 기록의 과목 코드가 달라 따로 묶였어도 후보가 아님
    if (latest.retake) continue;
    const grade = latest.grade.trim().toUpperCase();
    if (!RETAKE_ELIGIBLE_GRADES.includes(grade)) continue;
    // 종합정보는 '전필'·'교필'처럼 줄여서 주기도 함
    const required = /필수|필$/.test(latest.compDiv.trim());
    const retakesLeft = required ? null : Math.max(0, RETAKE_MAX_TIMES - (times - 1));
    if (retakesLeft === 0) continue;
    out.push({
      subjCode: latest.subjCode,
      subjNm: latest.subjNm,
      compDiv: latest.compDiv,
      credits: latest.credits,
      grade,
      term,
      timesTaken: times,
      retakesLeft,
    });
  }
  // F 먼저, 그다음 낮은 성적 순
  const rank = (g: string) => RETAKE_ELIGIBLE_GRADES.length - RETAKE_ELIGIBLE_GRADES.indexOf(g);
  return out.sort((a, b) => rank(a.grade) - rank(b.grade));
}

export interface AcademicWarningStatus {
  warnedTerms: string[]; // 학사경고 받은 학기
  consecutive: number; // 가장 최근 정규학기부터 연속 경고 횟수
  dismissalRisk: boolean; // 다음 학기에 또 받으면 제적
  fromServer: boolean; // 서버 판정(SCHA_WARN_YN)을 썼는지. false면 평점으로 추정
}

/** 학사경고 이력. 서버의 학사경고 열이 있으면 그대로, 없으면 최초평점평균 1.50 미만으로 판단. 계절학기·성적 미확정 학기는 제외 */
export function checkAcademicWarnings(summary: GradeSummary | null | undefined): AcademicWarningStatus {
  const regular = chronologicalSemesters(summary?.semesters).filter(s => !isSeasonalSemester(s) && !isPending(s));
  const fromServer = regular.some(s => s.academicWarning != null);
  const warned = regular.map(s =>
    s.academicWarning != null ? s.academicWarning : s.semesterGpa > 0 ? s.semesterGpa < WARNING_GPA : isAllF(s)
  );
  let consecutive = 0;
  for (let i = warned.length - 1; i >= 0 && warned[i]; i--) consecutive++;
  return {
    warnedTerms: regular.filter((_, i) => warned[i]).map(termLabel),
    consecutive,
    dismissalRisk: consecutive === DISMISSAL_CONSECUTIVE - 1,
    fromServer,
  };
}

const isAnoden = (record?: StudentRecord | null) => /아노덴/.test(`${record?.dept || ''} ${record?.major || ''}`);

export interface GpaStanding {
  gpa: number; // 누적 평점(성적조회 총평점)
  transferEligible: boolean; // 전과 평점 기준(2.5) 충족. 전입학과 전공 2과목 이수로도 가능
  earlyGraduation: {
    allowed: boolean | null; // 편입학자는 조기졸업 불가. 입학구분을 모르면 null
    minGpa: number;
    gpaOk: boolean;
    inWindow: boolean | null; // 6~7학기 차인지. 이수 학기를 모르면 null
  };
}

/** 평점 기준 점검. admissionYear를 주면 2015년도 이전 입학의 조기졸업 기준(4.0)을 씀 (모르면 4.2) */
export function checkGpaStanding(
  summary: GradeSummary | null | undefined,
  record?: StudentRecord | null,
  admissionYear?: number
): GpaStanding {
  const gpa = Number(summary?.totalGpa) || 0;
  const minGpa = isAnoden(record)
    ? ANODEN_EARLY_GRADUATION_MIN_GPA
    : pickByYear(EARLY_GRADUATION_MIN_GPA, admissionYear) ?? pickByYear(EARLY_GRADUATION_MIN_GPA, 9999)!;
  const completed = record?.completedSemesters || 0;
  const transfer = isTransferStudent(record);
  return {
    gpa,
    transferEligible: gpa >= TRANSFER_MIN_GPA,
    earlyGraduation: {
      allowed: transfer === null ? null : !transfer,
      minGpa,
      gpaOk: gpa >= minGpa,
      // 6학기 또는 7학기 이수 후 조기졸업 → 현재 이수 학기 5~7이면 대상 시기
      inWindow: completed > 0 ? completed >= 5 && completed <= 7 : null,
    },
  };
}

export interface SeasonalSummary {
  terms: { term: string; credits: number; overTermLimit: boolean }[];
  totalCredits: number;
  remaining: number | null; // 누적 한도까지 남은 학점. 누적 제한이 없으면(아노덴) null
  eligible: boolean | null; // 3학기 이상 재학생(2학기 이상 이수)인지. 모르면 null
}

/** 계절학기 누적 학점 (신청학점 기준, 없으면 과목 학점 합) */
export function summarizeSeasonal(
  summary: GradeSummary | null | undefined,
  record?: StudentRecord | null
): SeasonalSummary {
  const anoden = isAnoden(record);
  const termMax = anoden ? SEASONAL.anodenTermMax : SEASONAL_TERM_LIMIT;
  const terms = (summary?.semesters || []).filter(isSeasonalSemester).map(s => {
    const credits = s.appliedCredits || s.subjects.reduce((a, x) => a + (x.credits || 0), 0);
    return { term: termLabel(s), credits, overTermLimit: credits > termMax };
  });
  const totalCredits = terms.reduce((a, t) => a + t.credits, 0);
  const completed = record?.completedSemesters || 0;
  return {
    terms,
    totalCredits,
    remaining: anoden ? null : Math.max(0, SEASONAL_TOTAL_LIMIT - totalCredits),
    // 아노덴은 1학년도 수강 가능
    eligible: anoden ? true : completed > 0 ? completed >= SEASONAL.minCompletedSemesters : null,
  };
}
