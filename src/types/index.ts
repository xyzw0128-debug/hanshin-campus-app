export interface Course {
  course_id: string;
  class_no: string;
  course_nm: string;
  prof_nm?: string;
  alarm_count?: number;
}

export interface AssignmentItem {
  id: string;
  courseId: string;
  courseNm: string;
  title: string;
  deadlineStr: string;
  deadlineDate: string | null;
  statusInfo: string;
  isSubmitted: boolean;
  ddayBadgeText: string;
  badgeType: 'urgent' | 'warning' | 'done' | 'normal';
  timeLeftText: string;
  scoreText: string;
  description: string;
}

export interface LectureItem {
  id: string;
  courseId: string;
  courseNm: string;
  title: string;
  periodStr: string;
  statusInfo: string;
  isAttended: boolean;
  timeStr: string;
  progressPercent: number;
}

export interface LmsAttachment {
  name: string;
  url: string;
}

export interface NoticeItem {
  id: string;
  courseId: string;
  courseNm: string;
  boardNo: string;
  boardItemNo: string;
  title: string;
  author: string;
  dateStr: string;
  summaryLines: string[]; // 예전 3줄 요약 자리 (지금은 목록 제목). 화면에 쓰지 않고 DB 열(summary_lines)과 맞추려고 남김
  fullBody: string;
  attachments: string[];
  attachmentLinks?: LmsAttachment[];
  noTextBody?: boolean; // 열어 봤는데 글자 본문이 없던 공지 (동기화 때마다 다시 받지 않게)
  mark?: boolean; // 학생이 직접 중요 표시(true)·해제(false)한 공지. 화면에만 붙이고 us_item_flag에 저장
}

export interface MaterialItem {
  id: string;
  courseId: string;
  courseNm: string;
  title: string;
  dateStr: string; // 게시 기한 원문 (예: "(종료시한 : 2026.08.22 17:00:00)")
}

export interface TodoListResult {
  assignments: AssignmentItem[];
  lectures: LectureItem[];
  quizzes: AssignmentItem[];
  notices: NoticeItem[];
  materials?: MaterialItem[]; // 자료실 (doTodoList tab4)
  completeChecked?: boolean; // 완료 목록까지 받아 isSubmitted가 서버 값 그대로임
}

export type HomeCardId =
  | 'todayClasses'
  | 'quickHub'
  | 'summaryChips'
  | 'deadlines'
  | 'recentNotices'
  | 'upcomingSchedule'
  | 'urgentNotice';

export interface HomeCardSetting {
  id: HomeCardId;
  enabled: boolean;
}

export interface StudentProfile {
  name: string;
  studentNo: string;
  dept: string;
  gradeYear?: string; // 학년 (예: "2학년") — 종합정보 성적조회 output1
}

export interface UserConfig {
  userId: string;
  userPw: string;
  discordWebhookUrl: string;
  pushNotificationsEnabled: boolean;
  ddayReminderEnabled: boolean;
  threeHourReminderEnabled: boolean;
  syncIntervalMinutes: number;
  autoLogin: boolean;
  rememberId?: boolean;
  backgroundSyncEnabled?: boolean;
  newAssignmentAlert?: boolean; // 새 과제·강의·퀴즈 알림 (강의는 백그라운드 확인에서만)
  newNoticeAlert?: boolean; // 새 공지 알림
  themeMode?: 'system' | 'light' | 'dark';
  hideGrades?: boolean; // 성적 화면 평점 가리기
  foreignStudent?: boolean; // 외국인 유학생 (학적 자동 조회는 주민번호가 함께 와서 학생이 직접 고름)
  disabledStudent?: boolean; // 장애학생 (비교과 졸업인증 예외)
  protectPcSession?: boolean; // 다른 곳(PC) 로그인 의심 시 재로그인·자동 동기화 멈춤
  setupDone?: boolean; // 로그인 뒤 처음 설정(알림·절전·시간표)을 마침 (components/SetupView.tsx)
  subjectTheme?: 'gibon' | 'songrim' | 'danpung' | 'bada' | 'meok' | 'clear' | 'soft' | 'vivid' | 'one' | 'gray'; // 시간표·과목 팔레트 5종 (구 clear/soft/vivid/one/gray 자동 매핑)
  courseColorOverrides?: Record<string, number>; // 과목별 개별 색 오버라이드 (course_id 또는 정규화 과목명 → 0~7)
  schoolBoardAlerts?: string[]; // 켠 학교 새 글 출처 id (data/schoolSources.ts). 기본 없음 = 모두 꺼짐
  schoolBoardSubscribed?: string[]; // 목록에 표시할 학교 출처 id (알림은 끄고 목록만 구독 가능. 미설정 시 schoolBoardAlerts를 따름)
  schoolDeptAuto?: string; // 학적으로 찾아 자동으로 켠 학과 게시판 id (쉼표로). 학생이 끈 뒤 다시 켜지 않게 (deptSourcesToEnable)
  scheduleAlertCategories?: string[]; // 학교 일정(학사일정·신청 기간) 알림을 켠 카테고리 (utils/schedule.ts, 기본 없음 = 모두 꺼짐)
  scheduleAlertOverrides?: Record<string, boolean>; // 일정 상세에서 하나씩 켜고 끈 값 (일정 id → 켬/끔, 카테고리보다 우선)
  nonsubjectNewAlert?: boolean; // 이룸 교내비교과에 내가 신청할 수 있는 새 프로그램이 올라오면 알림 (기본 꺼짐, 앱이 학사 새로고침할 때만 확인)
}

export interface GradeSubject {
  subjCode: string;
  subjNm: string;
  compDiv: string;
  credits: number;
  grade: string;
  gpaPoint?: number;
  retake?: boolean; // 재수강 대상(COPL_CNFI_GBCD) — 졸업학점에서 제외
  parenthesizedCredit?: boolean; // 괄호 학점 "(0)" — 졸업학점 미산입
}

export interface SemesterGrade {
  year: string;
  semester: string; // SHYR_SMST (예: "2024-1학기")
  semesterCode?: string; // SMST_GBCD. 정규학기는 1·2
  appliedCredits: number;
  acquiredCredits: number;
  semesterGpa: number; // 성적 화면의 '최초평점평균'(SMST_RAT_AVRG, F·포기·재수강 포함). 학사경고 기준
  adjustedGpa?: number; // 성적 화면의 '평점평균'(COPL_RAT_AVRG, 재수강 제외)
  academicWarning?: boolean; // 서버가 판정한 학사경고 여부(SCHA_WARN_YN). 이전 데이터에는 없음
  percentile?: number;
  subjects: GradeSubject[];
}

export interface GradeSummary {
  totalAppliedCredits: number;
  totalAcquiredCredits: number;
  totalGpa: number;
  totalPercentile?: number;
  semesters: SemesterGrade[];
  student?: { name: string; gradeYear: string; major: string }; // 성적조회 output1 학적 정보
}

export interface TimetableItem {
  id: string;
  dayOfWeek: number; // 1: 월, 2: 화, 3: 수, 4: 목, 5: 금, 6: 토
  dayName: string;
  startTime: string; // e.g. "11:00"
  endTime: string; // e.g. "12:15"
  startMinutes: number; // e.g. 660
  endMinutes: number; // e.g. 735
  durationMinutes: number; // e.g. 75
  timeStr: string; // e.g. "11:00 - 12:15"
  subjectNm: string;
  profNm: string;
  classroom: string;
  colorIndex?: number;
  period?: number;
  unscheduled?: boolean; // 수업 시간 미지정 과목 (예: "(:~:)") — dayOfWeek 0, 그리드에 표시하지 않음
}

export interface GraduationRequiredCourse {
  name: string; // 과목/요건명 (예: 채플, 글쓰기의기초, 비교과프로그램)
  category: string; // 교양필수 / 주전공필수 / 비교과필수
  completedCount: number | null; // 이수 과목 수 (TOT)
  earned: string; // 이수 학점 또는 점수 (PNT, 예: "1.5", "2학기125")
  unit: string; // 과목 / 점
  note: string; // 적용 대상 안내 (예: "2023학번부터(편입생 면제)")
}

export interface GraduationDiagnosis {
  totalRequiredCredits: number;
  totalAcquiredCredits: number;
  majorRequiredCredits: number;
  majorAcquiredCredits: number;
  generalRequiredCredits: number;
  generalAcquiredCredits: number;
  otherAcquiredCredits: number;
  status: 'in_progress' | 'satisfied' | 'insufficient';
  completionPercent: number;
  note?: string;
  generalMaxCredits?: number; // 교양 최대 인정학점 (초과분은 졸업학점 미인정)
  commonRequiredCredits?: number; // 계열공통 기준학점 (2023학번부터)
  commonAcquiredCredits?: number;
  ruleText?: string; // 종합정보 졸업기준 안내 (DAN)
  multiMajorText?: string; // 다전공 기준 안내 (BOK)
  requiredCourses?: GraduationRequiredCourse[];
  criteriaMissing?: boolean; // 서버가 졸업 기준 행을 주지 않음 (기준 학점이 기본값·0이라 믿을 수 없음)
  creditsComputed?: boolean; // 성적 데이터로 취득학점을 계산했는지 여부
}

/** 채플 좌석 (종합정보 1474 채플좌석조회, ul72_0272013) */
export interface ChapelSeat {
  year: string;
  semester: string;
  seatCode: string;
  seatName: string;
  floor: string;
  courseName: string;
  classNo: string;
  dayOfWeek: string; // LESS_DYWEK_GBNM (예: 수)
  timeLabel: string; // TEHIN_GBNM
  note: string;
}

export interface ChapelInfo {
  year: string;
  semester: string;
  enrolled: boolean; // 이번 학기 채플 수강신청 여부 (CNT > 0)
  seats: ChapelSeat[];
}

/**
 * 종합정보 신청·조회 기간 (cs.main selectSchedule). 메뉴가 열리는 기간을 관리자가 등록한 값.
 * 지난 학기 기록도 섞여 오고, 종료일 오타(시작보다 이른 해)·상시 메뉴(2100년 이후 종료)가 있음 → utils/applicationPeriods 참고
 */
export interface ApplicationPeriod {
  id: string; // SCHE_GBCD_YEAR_SMST_FRDT
  code: string; // SCHE_GBCD
  name: string; // 앞의 "[학부생서비스] " 같은 분류를 뗀 이름
  group: string; // 분류 (학부생서비스, 교수서비스, 학적, 빈칸 …)
  target: string; // WORK_GB: IS 학부생, IG 대학원생, IP 교수, IA 조교, US·UL·UR 학사 일정, 빈칸
  year: string;
  semester: string; // 1·2 학기, 3·4 계절, 11~41은 생활관 등 기타 차수
  startDate: string; // "YYYY-MM-DD"
  endDate: string; // 오타를 고친 값
  menuCd: string; // SCHE_MENU_CD (메뉴 코드 체계와 다를 수 있음)
  always: boolean; // 종료일이 2100년 이후 → 상시 메뉴
  endDateFixed: boolean; // 종료일이 시작일보다 앞서 해를 고쳤음
}

/**
 * 등록금 납부 결과 한 학기 (종합정보 1919, ur61_0261002). 금액은 원 단위.
 * 항목 이름은 실제 화면 표 머리글 기준 (등록학기·납부일자·등록종류·입학금·수업료·학과회비·학생회비·O/T비·동문회비·교내장학·교외장학·납부액)
 */
export interface TuitionPayment {
  year: string;
  semester: string; // REGI_SMST_GBCD
  paidDate: string; // PMNT_DT 납부일자 "YYYY-MM-DD" (없으면 "")
  regiKindCode: string; // REGI_KN_GBCD 등록종류 코드 (화면은 공통코드 ds_000082로 이름 표시, 코드표 미확인)
  gradeCode: string; // REGI_GRADE_GBCD 등록 학년
  entranceFee: number; // SUM_ETRNCF 입학금
  tuition: number; // SUM_TUTF 수업료
  deptFee: number; // STD_ASSC_AMT 학과회비
  studentUnionFee: number; // GNR_STD_ASSC_AMT 학생회비
  orientationFee: number; // OT_AMT O/T비
  alumniFee: number; // DONGMOON_AMT 동문회비
  innerScholarship: number; // SCGR_SCHLSHIP_AMT 교내장학
  outerScholarship: number; // SUBR_SCHLSHIP_AMT 교외장학
  scholarship: number; // SUM_SCHLSHIP_AMT 장학 합계 (화면에는 없는 열)
  freeAmount: number; // SUM_FREE_AMT 감면 합계 (화면에는 없는 열)
  registrationAmount: number; // REGI_AMT 등록금액 (화면에는 없는 열, 뜻 미확인)
  paid: number; // PMNT_AMT 납부액
}

export interface TuitionInfo {
  available: boolean; // 납부결과 조회 기간인지 (DT_YN). false면 payments는 비어 있음
  payments: TuitionPayment[];
}

/** 장학금 수혜 내역 한 건 (종합정보 2066, ue61_0261006). 화면 머리글: 학년도·학기·장학코드·장학명·지급입학금·지급수업료·장학금계·비고 */
export interface ScholarshipPayment {
  year: string;
  semester: string;
  code: string; // EFLN_CD 장학코드
  name: string; // EFLN_NM 장학명
  entranceFee: number; // PAYM_ETRNCF 지급입학금
  tuition: number; // PAYM_TUTF 지급수업료
  amount: number; // TOTAL_PAYM_AMT 장학금계
  paidDate: string; // PAYM_DT "YYYY-MM-DD" (없으면 "")
  note: string; // NOTE 비고
}

/**
 * 학적 요약 (종합정보 로그인 응답 /cs/init/user의 gds_sessionScope). 추가 요청 없음.
 * 같은 응답의 전화번호·주소·생년월일·이메일은 저장하지 않는다
 */
export interface StudentRecord {
  status: string; // SCRG_ST_GBNM 학적상태 (재학, 휴학 …)
  statusCode: string; // SCRG_ST_GBCD (10 재학)
  grade: string; // GRADE_GBCD 학년 ("2")
  completedSemesters: number; // COPL_SMST_CNT 이수학기 수
  dept: string; // SBJT_NM 학과
  major: string; // MAJR_NM 전공
  admissionType: string; // ENTSCH_GBNM 입학구분 (신입학 …). 신입·편입만 나뉘고 학사편입·외국인은 구분되지 않음
  admissionCode?: string; // ENTSCH_GBCD (1 신입, 2 편입). 이전 버전에서 저장된 데이터에는 없음
  userType: string; // USER_GBNM (학부생)
}

/** 휴학·복학 신청 처리 상태 (1510 휴학결과조회 us99_0299006 / 1523 복학결과조회 us99_0299008) */
export interface LeaveRequest {
  kind: 'leave' | 'return';
  year: string; // RQST_YEAR 신청 학년도
  semester: string; // RQST_SMST_GBCD
  requestDate: string; // RQST_DT "YYYY-MM-DD"
  type: string; // SRCH_DETL_GBNM 휴학 구분 (일반휴학, 군휴학 …)
  returnYear: string; // 복학 예정 학년도 (휴학만, BKSC_PRAR_YEAR)
  returnSemester: string;
  stateCode: string; // PROC_STATE_GBCD (1 신청 = 수정·취소 가능)
  state: string; // PROC_STATE_GBNM 처리 상태
  rejectReason: string; // PROC_RSLT_CONT 불가 사유
}

/** 학적변동 이력 한 건 (1508 학적조회 selectChg). 병무 구분·학과 코드 등은 버림 */
export interface RecordChange {
  date: string; // SRCH_DT 변동일자
  type: string; // SRCH_GBNM 변동 (휴학, 복학 …)
  detail: string; // SRCH_DETL_GBNM 변동 사유 (일반휴학 …)
  leaveStart: string; // "2025-2" (LVAS_STRT_YEAR-SMST), 없으면 ""
  leaveEnd: string;
  leaveSemesters: number; // LVAS_SMST_CNT 휴학 학기 수
  plannedReturn: string; // "2026-1" (BKSC_PRAR_YEAR-SMST), 없으면 ""
}

/** 다전공 신청·이수 (1508 학적조회 selectMajr) */
export interface MajorRequest {
  type: string; // MAJR_GBNM (복수전공, 부전공 …)
  code?: string; // MAJR_GBCD (1 주전공 2 복수 3 부전공 5 마이크로 7 특화). 이전 버전에서 저장된 데이터에는 없음
  dept: string; // SBJT_NM
  requested: boolean; // RQST_YN
  confirmed: boolean; // COFI_YN 이수(확정) 여부
  confirmedDate: string; // COFI_DT
  curriculumYear: string; // CRCLM_APPL_YEAR 적용 교과과정
  cancelled: boolean; // ABAN_YN 포기
}

/** 편입 때 인정받은 과목 (2605 편입인정학점 조회 us99_0299023) */
export interface TransferCredit {
  compDiv: string; // COPL_GBNM 이수구분
  courseNm: string;
  credits: number;
}

/** 당해학기 성적 한 과목 (종합정보 1483, um72_0272001). 휴대폰·이메일·성별 열은 저장하지 않는다 */
export interface CurrentTermGradeSubject {
  courseCd: string;
  courseNm: string;
  classNo: string;
  compDiv: string;
  credits: number;
  attendScore: string;
  taskScore: string;
  midtermScore: string;
  finalScore: string;
  etcScores: string[];
  totalScore: string;
  grade: string; // 공시 전이면 빈 문자열
  correctionStatus: string; // CRCT_PROC_GBCD
  feedback: string; // FDBCK_CONT
}

export interface CurrentTermGrades {
  year: string;
  semester: string;
  gpa: number | null; // RAT
  appliedCredits: number | null; // RQST_PNT_SMMA
  subjects: CurrentTermGradeSubject[];
}

/** 이룸 마일리지 획득 내역 한 건 (/ptfol/imng/milgMngt/findMyKumMilgList.do) */
export interface NonsubjectMileageEntry {
  year: string;
  semester: string;
  date: string; // "2026.12.15" 등 원문
  category: string; // 항목 (교내비교과, 그룹비교과 …)
  title: string; // 상세내역
  kind: string; // 구분 (획득 등)
  points: number;
}

export interface NonsubjectMileage {
  fetchedAt: number;
  earned: number; // 총 획득 마일리지
  required: number; // 졸업인증 기준 마일리지 (보통 300)
  entries: NonsubjectMileageEntry[];
}

/** 도서관 대출 도서 한 권 (hslib.hs.ac.kr/lend_lend.mir) */
export interface LibraryLoan {
  regNo: string; // 등록번호 (예: HL0510250)
  biblioId: string; // 도서 상세 번호 (do_search_report 첫 인자)
  title: string; // 서명
  loanDate: string; // "YYYY-MM-DD"
  dueDate: string; // "YYYY-MM-DD"
  status: string; // 대출중, 연체 등
  renewStatus: string; // 연장 가능/불가 안내
}

export interface LibraryLoansData {
  fetchedAt: number;
  loans: LibraryLoan[];
}

/** 종합정보 학년도·학기 코드 (1·2 정규, 3 여름 계절, 4 겨울 계절) */
export interface TermRef {
  year: string;
  semester: string;
}

export interface SeasonalTimetable extends TermRef {
  /** 계절학기를 듣지 않으면 빈 목록 */
  items: TimetableItem[];
}

export interface PastTimetable {
  fetchedAt: number;
  items: TimetableItem[];
}

/** 전자출결 학기. 계절학기 번호는 아직 본 적이 없어 이름은 기간으로 정함 (날짜는 YYYY-MM-DD) */
export interface AttendanceTerm extends TermRef {
  start: string;
  end: string;
}

export interface AcademicData {
  lastUpdated: string | null;
  gradeSummary: GradeSummary | null;
  timetable: TimetableItem[];
  timetableTerm?: TermRef; // timetable이 어느 학기 것인지 (v2.0.0까지 저장한 자료에는 없음)
  seasonalTimetable?: SeasonalTimetable; // 마지막으로 조회한 계절학기 시간표
  fetchedTimes?: Partial<Record<'timetable' | 'seasonal' | 'grades' | 'tuition' | 'periods', number>>; // 묶음별 마지막으로 받은 시각 (utils/academicTerm.ts dueParts)
  pastTimetables?: Record<string, PastTimetable>; // 지난 학기 시간표 (열어 본 학기만, 키는 utils/academicTerm.ts termKey)
  pastAttendance?: Record<string, ClassAttendanceData>; // 지난 학기 전자출결 (열어 본 학기만)
  attendanceTerms?: AttendanceTerm[]; // 전자출결 기록이 있는 학기 (전자출결 서버가 준 목록)
  graduation: GraduationDiagnosis | null;
  chapel?: ChapelInfo | null; // 이전 버전에서 저장된 데이터에는 없음
  studentRecord?: StudentRecord | null; // 종합정보에 새로 로그인했을 때만 갱신 (세션 재사용 시 이전 값 유지)
  // 아래는 학사 하위 화면용 (화면 개편 4단계). 조회에 실패하면 undefined → 저장할 때 이전 값 유지
  tuition?: TuitionInfo;
  scholarships?: ScholarshipPayment[];
  leaveRequests?: LeaveRequest[]; // 휴학·복학 신청 처리 상태 (이번 학기)
  recordChanges?: RecordChange[];
  majorRequests?: MajorRequest[];
  transferCredits?: TransferCredit[]; // 편입생만 조회
  applicationPeriods?: ApplicationPeriod[]; // 종합정보 신청·조회 기간 (학부생 대상만 걸러 저장)
  classPeriods?: ApplicationPeriod[]; // 종합정보 [수업] 기간 중 수강신청·변경·취소만 (일정 목록·알림에는 쓰지 않음)
  classAttendance?: ClassAttendanceData; // 전자출결(강의실 출석). 조회에 실패하면 이전 값 유지
  nonsubject?: NonsubjectData; // 이룸 교내비교과 (신청 마감 전인 것). 조회에 실패하면 이전 값 유지
  seasonalGrades?: CurrentTermGrades; // 계절학기 공시 성적 (들은 경우만)
  currentTermGrades?: CurrentTermGrades; // 당해학기 공시 성적 (종합정보 1483, um72_0272001)
  nonsubjectMileage?: NonsubjectMileage; // 이룸 누적 비교과 마일리지 (findMyKumMilgList.do)
  libraryLoans?: LibraryLoansData; // 도서관 대출/반납 현황 (hslib.hs.ac.kr/lend_lend.mir)
}

/** 이룸(result.hs.ac.kr) 교내비교과 프로그램 하나 (9c). 목록 카드에서 읽은 값 */
export interface NonsubjectProgram {
  id: string; // encSddpbSeq (암호화된 항목 번호, 상세 주소에 씀)
  title: string;
  org: string; // 주관 부서 (분류 목록의 첫 칸)
  kinds: string[]; // 분류 나머지 칸 (프로그램 종류·역량 영역)
  applyStart: string; // "YYYY-MM-DD HH:MM"
  applyEnd: string;
  eduStart: string; // 교육기간, 없으면 ''
  eduEnd: string;
  target: string; // 신청대상 원문 ("한신대학교", "학부", "철학 철학과 인문융합대학" …)
  mileage: number | null;
  applicants: number | null;
  capacity: number | null; // 모집정원 (0·없음 = 제한 없음일 수 있음)
}

export interface NonsubjectData {
  fetchedAt: number;
  programs: NonsubjectProgram[];
}

/** 전자출결 한 칸의 출결. 코드표 01: 1출석 2지각 3조퇴 4결석 5휴강 8공결. null = 아직 안 함(앞으로 할 수업) */
export type ClassAttendStatus = 'attend' | 'late' | 'early' | 'absent' | 'cancel' | 'excused' | 'other';

/** 전자출결 수업 한 번 (주차·차시) */
export interface ClassAttendanceWeek {
  week: number;
  cls: number; // 그 주의 몇 번째 수업
  date: string; // YYYYMMDD
  start: string; // HHMM
  end: string;
  room: string;
  status: ClassAttendStatus | null;
}

/** 전자출결 과목 한 개. 휴대폰·기기·사진 등 응답의 다른 값은 받자마자 버리고 여기 있는 것만 남긴다 */
export interface ClassAttendance {
  lectureNo: string;
  code: string; // 교과목 코드 (LMS course_id 안에 들어 있음: '202620HS00' + 'AS012' + 'A')
  section: string; // 분반
  name: string;
  year: number;
  term: number;
  attend: number;
  late: number;
  early: number;
  absent: number;
  weeks: ClassAttendanceWeek[] | null; // 주차별 조회에 실패하면 null
}

export interface ClassAttendanceData {
  fetchedAt: number;
  courses: ClassAttendance[];
}

/** 학사일정 한 건 (홈페이지 yearSchdul). 날짜는 "YYYY-MM-DD" */
export interface AcademicEvent {
  id: string; // 홈페이지 일정 번호 (set_layer 첫 인자). 없으면 날짜+제목
  title: string;
  startDate: string;
  endDate: string; // 하루 일정이면 startDate와 같음
  rawDate: string; // 원문 (예: "02-03 (화) ~ 02-05 (목)")
}

/** 홈페이지 게시판 공지 한 건 (artclList) */
export interface HomepageNotice {
  boardId: string; // 출처 id (data/schoolSources.ts): '24' 일반 … 'domitory/1371' 생활관, 'lib/notice' 도서관
  artclNo: string; // 출처 안에서 새 글일수록 커지는 번호
  title: string;
  author: string;
  dateStr: string; // "2026.11.17" (카드형 게시판은 목록에 날짜가 없어 빈 값)
  seenDate?: string; // 날짜가 없는 글을 앱이 처음 본 날 "2026.12.12" (처음 받을 때 있던 글은 없음). 정렬·표시용
  pinned: boolean; // 목록 맨 위 고정 공지 (매 쪽 반복)
  url: string;
  extUrl?: string; // 언론 보도처럼 글이 바깥 기사일 때 그 주소
  period?: string; // 모집·신청 기간이 있는 글 (SW사업단 프로그램, 채용 공고) 원문
}

export interface SchoolNoticeAttachment {
  name: string;
  url: string;
}

/** 학교 공지 상세 온디맨드 조회 결과 (홈페이지 K2Web 및 외부 기관 공통) */
export interface SchoolNoticeDetail {
  boardId: string;
  artclNo: string;
  title: string;
  author: string;
  dateStr: string;
  bodyText: string;
  attachments: SchoolNoticeAttachment[];
  images: string[];
  url: string;
}

/** 교내 전화번호부 한 행 (홈페이지 4986 교내 부서 · 4987 교수) */
export interface PhonebookEntry {
  kind: 'org' | 'prof';
  dept: string; // 소속 (예: 교목실, 신학대학, AI·SW학부)
  subDept: string; // 업무명(4986) 또는 세부소속/직책(4987)
  name: string; // 교수 이름(4987). 부서(4986)는 빈 문자열
  phone: string; // 예: 031-379-0011
  room: string; // 실번호 (예: 4102, 빈 문자열 가능)
}

export interface PhonebookData {
  fetchedAt: number;
  entries: PhonebookEntry[];
  /** 부서(4986)·교수(4987) 중 한쪽만 성공한 부분 결과면 true → 다음 접속 시 재시도 가능 */
  partial?: boolean;
}

export interface HomepageData {
  /** 연도별 학사일정 ("2026" → 일정 목록) */
  schedules: Record<string, AcademicEvent[]>;
  scheduleFetchedAt?: number;
  /** 게시판별 최근 공지 */
  notices: Record<string, HomepageNotice[]>;
  noticesFetchedAt?: number;
  /** 게시판별로 이미 본 가장 큰 글 번호 (고정 공지 제외). 새 글 알림 판단용 */
  lastSeenArtclNo: Record<string, number>;
  /** 기본 5개 밖 출처를 처음 받았을 때의 가장 큰 글 번호. 이 번호까지는 읽은 것으로 봄 (날짜 없는 카드형 글, 켜자마자 안 읽음이 쌓이지 않게) */
  readBaseline?: Record<string, number>;
}

export interface AppStateData {
  lastSyncTime: string | null;
  lastSyncAt?: number; // 마지막으로 LMS 동기화에 성공한 시각(epoch ms). 앱 복귀 시 다시 동기화할지 판단, 날짜 표시
  courses: Course[];
  assignments: AssignmentItem[];
  lectures: LectureItem[];
  notices: NoticeItem[];
  seenItemKeys: string[];
  sentReminders: Record<string, string[]>;
  readNoticeIds?: string[]; // 사용자가 열어봤거나 '모두 읽음' 처리한 공지 ID
  schoolReads?: Record<string, boolean>; // 학교 공지 읽음 (utils/schoolRead.ts)
  schoolReadFrom?: string; // 학교 공지 읽음을 세기 시작한 날 YYYYMMDD
  materials?: MaterialItem[]; // LMS 자료실
  profile?: StudentProfile; // LMS 세션 정보(이름·학번·학과) 캐시
  academicData?: AcademicData;
  homepage?: HomepageData; // 홈페이지 학사일정·게시판 공지 (로그인 불필요)
  notifiedPeriodIds?: string[]; // 열림 알림을 보낸(또는 처음 연결 때 이미 열려 있던) 신청 기간 id
  seenProgramIds?: string[]; // 새 비교과 알림을 판단하려고 본 이룸 프로그램 id (처음 받을 때는 기록만)
}

