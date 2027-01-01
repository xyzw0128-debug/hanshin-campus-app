/**
 * 학사 규정 (학교 홈페이지 학사안내 기준, 2026-11-26 확인). 앱 안의 고정 데이터 — 학교에 요청하지 않음.
 *
 * - 학번에 따라 다른 값은 학번 구간 표로 둔다(YearRange). 홈페이지가 구간별로 안내하는 것만 넣었다.
 * - 학과별 전공학점·계열공통 학점은 졸업학점 PDF 표가 깨져 넣지 않는다. 개인 기준은 종합정보 졸업진단
 *   (um72_0272004)이 학번·학과에 맞춰 주므로 그 값을 먼저 쓰고, 여기 값은 서버가 주지 않는 부분만 채운다.
 * - 홈페이지는 현재 기준만 보여 주므로, 과거 개정 이력(예: 예전 학번에 다른 재수강 규정이 적용되는지)은 반영하지 못한다.
 * - 졸업학점 PDF는 2025학번까지 올라와 있음. 2026학번 이후는 마지막 구간(2023학번~)을 그대로 적용.
 * 화면 연결 전이라 아직 표시하지 않음.
 */

export const RULES_CHECKED_AT = '2026-11-26';
export const RULES_DISCLAIMER = '학교 홈페이지 학사안내 기준입니다. 최종 확인은 교무팀(031-379-0022~0023)에 하세요.';

const page = (n: number) => `https://www.hs.ac.kr/kor/${n}/subview.do`;

/** 판단에 쓰는 학생 정보. 모르면 null */
export interface StudentContext {
  admissionYear: number | null; // 학번 앞 4자리
  transfer: boolean | null; // 편입생
  theology: boolean | null; // 신학대학 소속
  // 아래는 해당할 때만 true (학적으로 확인되거나, 외국인·장애는 학생이 설정에서 고른 경우)
  bachelorTransfer?: boolean; // 학사편입: 교양 이수 불필요
  foreign?: boolean; // 외국인특별전형
  disabled?: boolean; // 장애학생 전형: 비교과 졸업인증 예외
  anoden?: boolean; // 아노덴인재대학
}

/** 학번 구간 (from·to 포함, 없으면 끝이 열림) */
export interface YearRange<T> {
  from?: number;
  to?: number;
  value: T;
}

export function pickByYear<T>(ranges: YearRange<T>[], year: number | null | undefined): T | null {
  if (!year) return null;
  const r = ranges.find(x => (x.from === undefined || year >= x.from) && (x.to === undefined || year <= x.to));
  return r ? r.value : null;
}

// ── 졸업 (P4935) ─────────────────────────────────────────────

export const MIN_REGISTERED_SEMESTERS = 8; // 조기졸업 대상자 예외

/** 졸업학점: 140학점, 2015년도 이후 입학자 130학점 (아노덴인재대학 120) */
export const GRADUATION_CREDITS: YearRange<number>[] = [
  { to: 2014, value: 140 },
  { from: 2015, value: 130 },
];
export const ANODEN_GRADUATION_CREDITS = 120;

/** 교양 이수학점 (최소~최대, 최대 초과분은 졸업학점 불인정). 컴퓨터공학부·정보통신학부 2007~2015학번, 외국인학생은 상한 없음 */
export const GENERAL_CREDITS: YearRange<{ min: number; max: number }>[] = [
  { from: 1999, to: 2003, value: { min: 35, max: 55 } },
  { from: 2004, to: 2016, value: { min: 35, max: 45 } },
  { from: 2017, to: 2022, value: { min: 35, max: 49 } },
  { from: 2023, value: { min: 35, max: 45 } },
];

/** 학번별 졸업학점 문서 (학과별 전공학점 표) */
export const GRADUATION_CREDIT_PDFS: YearRange<string>[] = [
  { to: 2003, value: 'https://www.hs.ac.kr/sites/kor/files/graduateCredit_2003.pdf' },
  { from: 2004, to: 2013, value: 'https://www.hs.ac.kr/sites/kor/files/graduateCredit(졸업학점2004~2013학번).pdf' },
  { from: 2014, to: 2018, value: 'https://www.hs.ac.kr/sites/kor/files/graduateCredit(졸업학점2014학번2018학번).pdf' },
  { from: 2019, to: 2022, value: 'https://www.hs.ac.kr/sites/kor/files/graduateCredit(졸업학점2019~2022학번).pdf' },
  { from: 2023, value: 'https://www.hs.ac.kr/sites/kor/files/graduateCredit(졸업학점2023~2025학번).pdf' },
];

/**
 * 교양필수 (P4935 표). college: theology=신학대학, general=일반대학(신학대학 제외), all=전체.
 * transfer: 편입학 과목 수 (0=면제). 학사편입생은 교양 이수 불필요. 외국인학생은 채플·성서·기독교·2023학번 신설 과목 면제
 */
export interface GeneralRequiredCourseRule {
  name: string;
  from?: number;
  college: 'theology' | 'general' | 'all';
  freshman: number;
  transfer: number;
}
export const GENERAL_REQUIRED_COURSES: GeneralRequiredCourseRule[] = [
  { name: '채플', college: 'theology', freshman: 8, transfer: 4 },
  { name: '채플', college: 'general', freshman: 4, transfer: 2 },
  { name: '성서입문', college: 'theology', freshman: 1, transfer: 1 },
  { name: '신학입문', college: 'theology', freshman: 1, transfer: 1 },
  { name: '성서관련', college: 'general', freshman: 1, transfer: 1 },
  { name: '기독관련', college: 'general', freshman: 1, transfer: 1 },
  { name: '대학생활길잡이', from: 2011, college: 'all', freshman: 1, transfer: 1 },
  { name: '사회생활길잡이', from: 2011, college: 'all', freshman: 1, transfer: 1 },
  { name: '진로와상담', from: 2016, college: 'all', freshman: 4, transfer: 2 },
  { name: '글쓰기의기초', from: 2023, college: 'all', freshman: 1, transfer: 0 },
  { name: '컴퓨팅사고와SW코딩', from: 2023, college: 'all', freshman: 1, transfer: 0 },
  { name: 'Essential English', from: 2023, college: 'all', freshman: 1, transfer: 0 },
];

/** 외국인학생 면제 과목 (홈페이지 목록 그대로. 그 밖의 과목은 종합정보 비고에 '외국인학생 면제'가 있을 때만) */
export const FOREIGN_EXEMPT_COURSES = ['채플', '성서관련', '기독관련', '글쓰기의기초', '컴퓨팅사고와SW코딩', 'Essential English'];

/** 이 학생에게 필요한 교양필수 과목 수. 해당 없으면 0, 판단할 수 없으면 null. 같은 이름이 대학별로 나뉘면 맞는 쪽 */
export function requiredCourseCount(name: string, ctx: StudentContext): number | null {
  const rules = GENERAL_REQUIRED_COURSES.filter(r => r.name === name);
  if (!rules.length) return null;
  let unknown = false;
  for (const r of rules) {
    if (r.from) {
      if (ctx.admissionYear === null) { unknown = true; continue; }
      if (ctx.admissionYear < r.from) continue;
    }
    if (r.college !== 'all') {
      if (ctx.theology === null) { unknown = true; continue; }
      if ((r.college === 'theology') !== ctx.theology) continue;
    }
    if (ctx.transfer === null) { if (r.freshman !== r.transfer) { unknown = true; continue; } return r.freshman; }
    return ctx.transfer ? r.transfer : r.freshman;
  }
  return unknown ? null : 0;
}

// ── 비교과 졸업인증 (P4938) ─────────────────────────────────

/** 300점, 2017~2019학번은 비교과 이수 3학기로도 인정. 아노덴·외국인특별전형·장애학생·편입생 예외 */
export const EXTRA_CURRICULAR: YearRange<{ points: number; semesters: number | null }>[] = [
  { from: 2017, to: 2019, value: { points: 300, semesters: 3 } },
  { from: 2020, value: { points: 300, semesters: null } },
];

/** 비교과 졸업인증 예외 (편입·외국인·장애학생·아노덴, 2016학번까지). 학번이나 입학구분을 모르면 예외로 단정하지 않음 */
export const isExtraCurricularExempt = (ctx: StudentContext): boolean =>
  ctx.transfer === true ||
  !!(ctx.foreign || ctx.disabled || ctx.anoden) ||
  (ctx.admissionYear !== null && !pickByYear(EXTRA_CURRICULAR, ctx.admissionYear));

// ── 성적·학적 규정 ──────────────────────────────────────────

/** 재수강 (P4915, 학사에 관한 내규 제22조의3) */
export const RETAKE = {
  eligibleGrades: ['C+', 'C0', 'C', 'D+', 'D0', 'D', 'F'],
  gradeCap: 'A0',
  maxTimes: 2, // 동일과목 2회 초과 불가, 필수과목 제외
};

/** 학사경고 (P4920, 학칙 제34조). 등록 후 수강신청을 안 해도 경고. 학점등록자 제외 */
export const ACADEMIC_WARNING = {
  gpaBelow: 1.5, // 해당 학기 평점
  dismissalConsecutive: 3,
};

/** 계절학기 (P4921). 3학기 이상 재학생, 휴학생 불가. 아노덴은 학기당 9학점·누적 제한 없음 */
export const SEASONAL = {
  termMax: 6,
  totalMax: 21,
  minCompletedSemesters: 2, // 3학기 이상 재학 = 2학기 이상 이수
  anodenTermMax: 9,
};

/** 조기졸업 (P4937). 6·7학기, 전학년 평점(F·재수강·포기 포함). 편입학자 불가. 2015년도 이전 입학자는 종전 규정 4.0 */
export const EARLY_GRADUATION_MIN_GPA: YearRange<number>[] = [
  { to: 2015, value: 4.0 },
  { from: 2016, value: 4.2 },
];
export const ANODEN_EARLY_GRADUATION_MIN_GPA = 3.0;

/** 전과 (P4924). 재학 중 1회, 총평점(F·재수강·포기 포함) 2.5 이상 또는 전입학과 전공 2과목 이수 */
export const DEPT_TRANSFER = {
  minGpa: 2.5,
  minCompletedSemesters: 2, // 편입생 1, 2023·2024 교과과정 3
  minCompletedSemestersTransferStudent: 1,
  minCompletedSemesters2023Curriculum: 3,
};

/** 휴학 (P4929). 일반휴학 통산 6학기(편입 3), 1학년 1학기 불가. 창업·임신출산육아(각 최대 2년)·군휴학은 합산 안 함 */
export const LEAVE = {
  generalMax: 6,
  generalMaxTransfer: 3,
  specialExtra: 1, // 부득이한 사유 시 특별휴학 1학기
};

/** 다전공 (P4925·4926·4927, 학사공지 152644·328300). 2025학년도 신입생부터 1개 이상 필수, 정원외 외국인 유학생 제외(학칙 제33조 ⑦) */
export const MULTI_MAJOR = {
  minCompletedSemesters: 2, // 복수·융합전공 신청 자격
  secondCredits: 36, // 복수·융합전공 하나
  minorCredits: 21,
  specialCredits: 21, // 특화전공
  microCredits: 9, // 마이크로전공
  requiredFrom: 2025,
};

/** 외국인 학생 졸업인증: TOPIK 4급 이상 또는 국제교류원 한국어시험 통과 (학사에 관한 내규 제12조의3) */
export const FOREIGN_KOREAN_TEST_FROM = 2022;

// ── 주제별 안내 (화면 표시용 요약) ──────────────────────────

export interface RuleTopic {
  id: string;
  title: string;
  url: string;
  points: string[];
  regulation: string; // 관련 규정
}

export const RULE_TOPICS: RuleTopic[] = [
  {
    id: 'graduation',
    title: '졸업 요건',
    url: page(4935),
    points: [
      '8학기 이상 등록 (조기졸업 대상자 예외)',
      '140학점, 2015학번부터 130학점 이상 (아노덴인재대학 120학점)',
      '교양 최소 35학점, 최대 인정 학점은 학번별(2017~2022학번 49, 2023학번부터 45). 초과분은 졸업학점 불인정',
      '교양필수와 학과 전공필수 이수. 전공필수는 입학학번 교과과정 기준(전과·복수전공은 승인 당시 기준)',
      '2025학년도 신입생부터 다전공 1개 이상 필수 (정원외 외국인 유학생 제외)',
      '편입생은 계열공통 대신 그 학점만큼 전공을 추가 이수. 학사편입생은 교양 이수 불필요',
      '외국인 학생은 2022학번부터 TOPIK 4급 이상 또는 국제교류원 한국어시험 통과',
    ],
    regulation: '학칙 제33조, 학사에 관한 내규 제12조·제12조의2·제12조의3, 편입학에 관한 시행세칙 제3조',
  },
  {
    id: 'extracurricular',
    title: '비교과 졸업인증',
    url: page(4938),
    points: [
      '2020학번부터: 비교과 마일리지 누적 300점',
      '2017~2019학번: 비교과 프로그램을 이수한 학기 3개 이상 또는 마일리지 300점',
      '아노덴인재대학·외국인특별전형·장애학생·편입생은 예외',
      '프로그램 이수 후 만족도 조사를 마쳐야 마일리지 적립 (result.hs.ac.kr)',
    ],
    regulation: '학사에 관한 내규 제12조의2',
  },
  {
    id: 'retake',
    title: '재수강',
    url: page(4915),
    points: [
      'C+ 이하 과목만 수강신청 기간에 신청',
      '재수강 성적은 A0까지',
      '동일과목 재수강은 2회까지 (필수과목 제외). 학수번호가 같으면 동일과목',
      '재수강으로 학점포기된 과목은 복원 불가',
    ],
    regulation: '학사에 관한 내규 제22조의3',
  },
  {
    id: 'warning',
    title: '학사경고',
    url: page(4920),
    points: [
      '학기 평점 1.50 미만, 또는 등록 후 수강신청을 하지 않으면 학사경고',
      '연속 3회 학사경고 시 제적 (학점등록자 제외)',
      '2차 이상 경고자는 학습프로그램 교육 필수, 미이수 시 다음 학기 수강학점 제한 가능',
    ],
    regulation: '학칙 제34조, 학사에 관한 내규 제26~27조',
  },
  {
    id: 'seasonal',
    title: '계절학기',
    url: page(4921),
    points: [
      '3학기 이상 재학생 (휴학생 불가)',
      '계절학기당 최대 6학점, 졸업 때까지 총 21학점 (아노덴 9학점·총계 제한 없음)',
      '최종 학기 계절학기 학점도 졸업사정에 반영',
    ],
    regulation: '계절학기 운영에 관한 내규',
  },
  {
    id: 'early-graduation',
    title: '조기졸업',
    url: page(4937),
    points: [
      '6학기 또는 7학기에 전과정 이수, 전학년 평점(F·재수강·포기 포함) 4.2 이상 (아노덴 3.0)',
      '2015년도 이전 입학자는 종전 규정 4.0 이상',
      '6·7학기 초 소정 기간에 신청. 편입학자는 불가',
    ],
    regulation: '학칙 제3조, 제41조',
  },
  {
    id: 'leave',
    title: '휴학',
    url: page(4929),
    points: [
      '일반휴학은 통산 6학기(편입 3학기)까지, 부득이한 경우 특별휴학 1학기',
      '1학년 1학기는 일반휴학 불가 (4주 이상 질병·임신출산육아·군입대 제외)',
      '창업·임신출산육아휴학은 최대 2년, 군휴학과 함께 일반휴학 학기에 합산 안 함',
      '신청은 수업일수 1/4선 이내 지정 기간. 수강신청 후 휴학하면 수강신청 내역이 삭제됨',
    ],
    regulation: '학칙 제21~23조, 학사에 관한 내규 제28~32조',
  },
  {
    id: 'return',
    title: '복학',
    url: page(4930),
    points: [
      '휴학 기간이 끝나면 복학. 1차 복학신청 기간에 신청해야 재학생과 같은 기간에 수강신청',
      '복학 신청 후 등록금을 내지 않으면 복학 취소',
      '군휴학자는 전역일이 수업일수 1/4선 이내면 당해 학기 복학 가능',
    ],
    regulation: '학칙 제24조, 학사에 관한 내규 제33조',
  },
  {
    id: 'dept-transfer',
    title: '전과',
    url: page(4924),
    points: [
      '2학기를 마친 뒤 재학 중 1회 (편입생 1학기, 2023·2024 교과과정 3학기)',
      '총평점(F·재수강·포기 포함) 2.5 이상 또는 전입학과 전공 2과목 이상 이수',
      '전입학과 교과과정을 새로 이수. 계열이 바뀌면 전입학과 등록금',
    ],
    regulation: '학칙 제33조, 학사에 관한 내규 제34~38조',
  },
  {
    id: 'multi-major',
    title: '복수·융합·부전공',
    url: page(4925),
    points: [
      '복수·융합전공은 2학기 이상 마친 뒤 매 학기 복수전공 신청 기간에 신청',
      '복수전공은 해당 학과가 정한 전공학점·전공필수와 졸업논문 이수. 등록금은 많은 쪽',
      '부전공은 해당 학과 전공 21학점 이상. 복수전공 포기 시 부전공으로 전환 가능',
      '복수·융합전공 36학점, 특화전공 21학점, 마이크로전공 9학점 이상',
    ],
    regulation: '복수전공에 관한 시행세칙, 융합전공 시행세칙, 학사에 관한 내규 제14조',
  },
  {
    id: 'graduation-delay',
    title: '졸업연기',
    url: page(4939),
    points: [
      '단일전공으로 졸업 가능한 사람 중 복수·연계전공, 교직, 부전공 이수 중인 경우',
      '졸업연기 후 수강신청하면 학점등록 등록금 납부. 승인 후 취소 불가',
    ],
    regulation: '학사에 관한 내규',
  },
];

// ── 학생별 기준 ─────────────────────────────────────────────

export interface StudentRules {
  graduationCredits: number | null;
  generalCredits: { min: number; max: number } | null;
  graduationCreditPdf: string | null;
  extraCurricular: { points: number; semesters: number | null } | null; // 해당 없으면 null
  earlyGraduation: { allowed: boolean | null; minGpa: number | null };
  deptTransferMinSemesters: number | null;
  generalLeaveMax: number | null;
}

/** 학번·편입 여부에 맞는 기준. 개인 수치는 졸업진단 값이 있으면 그쪽을 먼저 쓸 것 */
export function rulesFor(ctx: StudentContext): StudentRules {
  const y = ctx.admissionYear;
  return {
    graduationCredits: pickByYear(GRADUATION_CREDITS, y),
    generalCredits: pickByYear(GENERAL_CREDITS, y),
    graduationCreditPdf: pickByYear(GRADUATION_CREDIT_PDFS, y),
    extraCurricular: isExtraCurricularExempt(ctx) ? null : pickByYear(EXTRA_CURRICULAR, y),
    earlyGraduation: {
      allowed: ctx.transfer === null ? null : !ctx.transfer,
      minGpa: pickByYear(EARLY_GRADUATION_MIN_GPA, y),
    },
    deptTransferMinSemesters:
      ctx.transfer === null ? null : ctx.transfer ? DEPT_TRANSFER.minCompletedSemestersTransferStudent : DEPT_TRANSFER.minCompletedSemesters,
    generalLeaveMax: ctx.transfer === null ? null : ctx.transfer ? LEAVE.generalMaxTransfer : LEAVE.generalMax,
  };
}
