import {
  AcademicData,
  GradeSummary,
  SemesterGrade,
  GradeSubject,
  TimetableItem,
  GraduationDiagnosis,
  ChapelInfo,
  ChapelSeat,
  ApplicationPeriod,
  TuitionInfo,
  TuitionPayment,
  ScholarshipPayment,
  LeaveRequest,
  RecordChange,
  MajorRequest,
  TransferCredit,
  CurrentTermGrades,
  CurrentTermGradeSubject,
  TermRef,
} from '../types';
import {
  NexacroClient,
  NexacroResult,
  unescapeXml,
  HsctisSessionError,
  isSessionErrorCode,
} from './nexacroClient';
import { HsctisAuthService } from './hsctisAuth';
import { debugLog } from './debugLog';
import { createLimiter } from '../utils/limiter';
import { parseApplicationPeriods, filterRegistrationPeriods, filterStudentPeriods } from '../utils/applicationPeriods';
import { isTransferStudent, parseLeaveRequests, parseRecordChanges, parseMajorRequests, parseTransferCredits } from '../utils/studentRecord';
import { countedSubjects, sumDivisions } from '../utils/compDiv';
import { normalizeSubjectName, KNOWN_SUBJECT_COLORS, getSubjectColorIndex, PERIOD_TIMES } from '../utils/timetable';

// 시간표 공용 값은 utils/timetable로 옮김 (홈 화면이 학사 모듈 전체를 불러오지 않도록). 기존 import 경로 호환용 재내보내기
export { getSubjectColorIndex, PERIOD_TIMES } from '../utils/timetable';
import { LmsAuthService } from './lmsAuth';

function safeBtoa(str: string): string {
  try {
    return btoa(unescape(encodeURIComponent(str)));
  } catch {
    return typeof Buffer !== 'undefined' ? Buffer.from(str).toString('base64') : btoa(str);
  }
}

const cleanCell = (v: unknown) => unescapeXml(String(v ?? '')).trim();
/** "1,234,000" · "1234000.0" → 1234000 (없으면 0) */
const toAmount = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : 0;
};
/** "20260215" · "2026-02-15" · "2026.02.15" → "2026-02-15" */
const toIsoDate = (v: unknown) => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '';
};

function parseCredits(pntStr: any): number {
  if (pntStr === undefined || pntStr === null) return 0;
  const cleaned = String(pntStr).replace(/[()]/g, '').trim();
  const val = parseFloat(cleaned);
  return isNaN(val) ? 0 : val;
}

function mapCompDiv(rawCodeOrName: string): string {
  if (!rawCodeOrName) return '전공';
  const val = unescapeXml(rawCodeOrName).trim();
  const codeMap: Record<string, string> = {
    '01': '교필',
    '02': '교선',
    '03': '전필',
    '04': '전선',
    '05': '일선',
    '11': '교필',
    '12': '교선',
    '21': '전필',
    '22': '전선',
    '31': '일선',
  };
  return codeMap[val] || val;
}

const DAY_NAMES = ['', '월', '화', '수', '목', '금', '토'];

// 종합정보 메뉴 코드 (cs/init/user 메뉴 목록 HAR 기준)
const MENU_GRADES = '1487'; // 전체성적조회 (um72_0272005_m)
const MENU_CURRENT_GRADES = '1483'; // 당해학기성적조회 (um72_0272001_m)
const MENU_TIMETABLE = '2430'; // 수강신청및시간표조회 (ul72_0272017_m)
const MENU_GRADUATION = '1486'; // 교양및전공필수이수현황 (um72_0272004_m)
const MENU_TRANSFER_CREDITS = '2605'; // 편입인정학점 조회 (us99_0299023_m)
const MENU_CHAPEL = '1474'; // 채플좌석조회 (ul72_0272013_m)
const MENU_TUITION = '1919'; // 등록금납부결과 (ur61_0261002_m)
const MENU_SCHOLARSHIP = '2066'; // 장학수혜내역 (ue61_0261006_m)
const MENU_RECORD = '1508'; // 학적조회 (us99_0299001_m)
const MENU_LEAVE_RESULT = '1510'; // 휴학결과조회 (us99_0299006_m)
const MENU_RETURN_RESULT = '1523'; // 복학결과조회 (us99_0299009_m, 서비스는 us99_0299008)
const ORGN_UNDERGRAD = '30'; // 소속구분: 학부 (/cs/init WORK_ORGN_GBCD)

/**
 * 현재 조회할 학년도/학기 (1월은 전년도 2학기, 2~7월 1학기, 8~12월 2학기)
 */
function resolveCurrentTerm(year?: string, semester?: string): { year: string; semester: string } {
  const now = new Date();
  const month = now.getMonth() + 1;
  const defaultYear = month === 1 ? now.getFullYear() - 1 : now.getFullYear();
  const defaultSemester = month >= 2 && month <= 7 ? '1' : '2';
  return { year: year || String(defaultYear), semester: semester || defaultSemester };
}

/** 종합정보에서 한 번에 받을 묶음 */
export type AcademicPart = 'timetable' | 'seasonal' | 'grades' | 'tuition' | 'periods';

export interface AcademicFetchOptions {
  /** 받을 묶음. 없으면 모두 */
  parts?: AcademicPart[];
  /** 시간표·채플을 조회할 학기 */
  term?: TermRef;
  /** 계절학기 기간이면 그 학기 (seasonal 묶음) */
  seasonalTerm?: TermRef;
  /** 공시 성적을 함께 물을 계절학기 (grades 묶음) */
  seasonalGradesTerm?: TermRef;
  /** 방학이면 다음 정규학기: 복학 신청은 학기별로 물어야 해서 함께 조회 (휴학은 전체 이력이 옴) */
  nextTerm?: TermRef;
  /** 편입생이면 편입 인정학점도 조회 (grades 묶음). 세션을 재사용하면 입학구분을 새로 받지 않으므로 저장된 학적으로 알려 줌 */
  transfer?: boolean;
}

/** 이번에 받지 못한 항목 이름 (화면 안내용) */
export type FetchedAcademicData = AcademicData & { failedParts: string[] };

/**
 * 시간표 과목별 색상을 서로 겹치지 않게 배정
 * 고정 매핑 과목 → 해시 선호 색상 순으로 배정하고, 이미 쓰인 색이면 다음 빈 색으로 이동 (과목명 정렬 기준이라 결정론적)
 */
export function assignDistinctSubjectColors<T extends { subjectNm: string; colorIndex?: number }>(
  items: T[],
  paletteSize: number = 8
): T[] {
  const subjects = Array.from(new Set(items.map(it => normalizeSubjectName(it.subjectNm)))).sort();
  const known = subjects.filter(n => KNOWN_SUBJECT_COLORS[n] !== undefined);
  const others = subjects.filter(n => KNOWN_SUBJECT_COLORS[n] === undefined);
  const used = new Set<number>();
  const assigned = new Map<string, number>();

  for (const n of [...known, ...others]) {
    const preferred = getSubjectColorIndex(n, paletteSize);
    let idx = preferred;
    if (used.size < paletteSize) {
      for (let step = 0; step < paletteSize && used.has(idx); step++) {
        idx = (preferred + step + 1) % paletteSize;
      }
    }
    used.add(idx);
    assigned.set(n, idx);
  }

  return items.map(it => {
    const idx = assigned.get(normalizeSubjectName(it.subjectNm));
    return idx === undefined ? it : { ...it, colorIndex: idx };
  });
}

export interface ScheduleSlot {
  dayOfWeek: number;
  dayName: string;
  period: number;
  startTime: string;
  endTime: string;
  startMinutes: number;
  endMinutes: number;
  durationMinutes: number;
  timeStr: string;
}

export function resolveTimeFields(
  timeStr?: string,
  period?: number
): {
  startTime: string;
  endTime: string;
  startMinutes: number;
  endMinutes: number;
  durationMinutes: number;
  timeStr: string;
} {
  if (timeStr) {
    const match = /(\d{1,2}):(\d{2})\s*[~–—\-∼〜]\s*(\d{1,2}):(\d{2})/.exec(timeStr);
    if (match) {
      const startH = parseInt(match[1], 10);
      const startM = parseInt(match[2], 10);
      const endH = parseInt(match[3], 10);
      const endM = parseInt(match[4], 10);
      const startMinutes = startH * 60 + startM;
      let endMinutes = endH * 60 + endM;
      if (endMinutes < startMinutes) {
        // 자정을 넘기는 수업 (e.g. 23:40 ~ 00:55)
        endMinutes += 24 * 60;
      }
      const durationMinutes = endMinutes - startMinutes;
      const startTime = `${String(startH).padStart(2, '0')}:${String(startM).padStart(2, '0')}`;
      const endTime = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
      return {
        startTime,
        endTime,
        startMinutes,
        endMinutes,
        durationMinutes,
        timeStr: `${startTime} - ${endTime}`,
      };
    }
  }

  const p = period || 1;
  if (PERIOD_TIMES[p]) {
    return resolveTimeFields(PERIOD_TIMES[p], p);
  }

  const startMinutes = (8 + p) * 60;
  const endMinutes = startMinutes + 75;
  const startH = Math.floor(startMinutes / 60) % 24;
  const startM = startMinutes % 60;
  const endH = Math.floor(endMinutes / 60) % 24;
  const endM = endMinutes % 60;
  const startTime = `${String(startH).padStart(2, '0')}:${String(startM).padStart(2, '0')}`;
  const endTime = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
  return {
    startTime,
    endTime,
    startMinutes,
    endMinutes,
    durationMinutes: 75,
    timeStr: `${startTime} - ${endTime}`,
  };
}

/** 종합정보에 한 번에 보내는 조회 수 */
const ACADEMIC_CONCURRENCY = 8;

export class HsctisScraperService {
  /**
   * 실제 학번(USER_ID)을 HsctisAuthService 또는 입력값에서 안전하게 추출
   */
  private static resolveStudentNo(userId?: string): string {
    const studentNo = HsctisAuthService.getStudentNo();
    if (studentNo && /^\d+$/.test(studentNo)) {
      return studentNo;
    }
    const lmsUser = LmsAuthService.getUserNo();
    if (lmsUser && /^\d+$/.test(lmsUser)) {
      return lmsUser;
    }
    if (userId && /^\d+$/.test(userId)) {
      return userId;
    }
    return studentNo || lmsUser || userId || HsctisAuthService.getLoggedInUser();
  }

  /**
   * 1. 성적/학점 조회 서비스 (um72_0272005)
   */
  /**
   * 메뉴 서비스 호출. /cs/init 없이 바로 조회하고, 실패 코드가 오면 그때만 메뉴를 초기화해 한 번 다시 보낸다.
   * (2026-11-26 확인: 열지 않은 메뉴도 /cs/init 없이 ErrorCode 0으로 응답. 화면당 요청 3회 → 1회)
   */
  private static async callMenuService(
    serviceId: string,
    menuCd: string,
    transInfo: object[],
    extraVars: Record<string, string>,
    /** 재시도 뒤에도 실패 코드면 빈 응답 대신 오류로 (학사 하위 화면용 조회: 실패를 빈 목록으로 저장하지 않게) */
    throwOnFail = false
  ): Promise<NexacroResult> {
    const send = () =>
      NexacroClient.postService(serviceId, {
        variables: {
          TRANS_INFO: JSON.stringify(transInfo),
          SYSTEM_MENU_CD: menuCd,
          SYSTEM_LOGGING: 'Y',
          SYSTEM_CHECK_SCHE: 'N',
          ...extraVars,
        },
      });

    const isOk = (c: string) => c === '0' || c === '200';

    const first = await send();
    const code = first.errorCode || '0';
    if (isOk(code)) return first;
    // 세션이 끊긴 경우 메뉴 초기화로는 해결되지 않으므로 호출한 쪽에서 다시 로그인하게 한다
    if (isSessionErrorCode(code)) throw new HsctisSessionError();

    console.warn(`Nexacro ${serviceId} 실패 코드 [${code}] → 메뉴 초기화 후 1회 재시도`);
    await NexacroClient.initMenu(menuCd, true);
    const retry = await send();
    const retryCode = retry.errorCode || '0';
    if (isSessionErrorCode(retryCode)) throw new HsctisSessionError();
    if (throwOnFail && !isOk(retryCode)) throw new Error(`${serviceId} 조회 실패 [${retryCode}]`);
    return retry;
  }

  public static isSessionError(e: unknown): boolean {
    return e instanceof HsctisSessionError;
  }

  /**
   * 학사 동기화: 앱이 켜져 있는 동안은 기존 종합정보 세션을 재사용하고(SSO 재로그인 없음),
   * 세션 만료가 확인될 때만 SSO로 다시 로그인해 한 번 재시도한다.
   */
  public static async syncAcademic(userId: string, userPw: string, opts: AcademicFetchOptions = {}): Promise<FetchedAcademicData> {
    await HsctisAuthService.login(userId, userPw);
    try {
      return await this.getAllAcademicData(userId, opts);
    } catch (e) {
      if (!this.isSessionError(e)) throw e;
      debugLog('academic', '종합정보 세션 만료 → SSO 다시 로그인 후 재시도');
      await HsctisAuthService.login(userId, userPw, true);
      return this.getAllAcademicData(userId, opts);
    }
  }

  /** 지난 학기 시간표 하나 (수업 > 지난 시간표). 세션을 다시 쓰고, 만료됐을 때만 다시 로그인 */
  public static async syncTermTimetable(userId: string, userPw: string, term: TermRef): Promise<TimetableItem[]> {
    await HsctisAuthService.login(userId, userPw);
    try {
      return await this.getTimetable(userId, term.year, term.semester);
    } catch (e) {
      if (!this.isSessionError(e)) throw e;
      await HsctisAuthService.login(userId, userPw, true);
      return this.getTimetable(userId, term.year, term.semester);
    }
  }

  public static async getGrades(userId?: string): Promise<GradeSummary> {
    const activeUser = this.resolveStudentNo(userId);
    if (!activeUser) {
      throw new Error('학번 정보가 없습니다. 다시 로그인해주세요.');
    }

    const transInfo = [
      { id: 'select', recvDataset: 'ds_main', sqlId: 'kr.co.codefarm.svcm.um.um72_0272005.select', fileOptions: null },
      { id: 'selectSmstScre', recvDataset: 'ds_smst', sqlId: 'kr.co.codefarm.svcm.um.um72_0272005.selectSmstScre', fileOptions: null },
      { id: 'selectSubj', recvDataset: 'ds_subj', sqlId: 'kr.co.codefarm.svcm.um.um72_0272005.selectSubj', fileOptions: null },
      { id: 'selectToal', recvDataset: 'ds_sub', sqlId: 'kr.co.codefarm.svcm.um.um72_0272005.selectToal', fileOptions: null },
    ];

    const result = await this.callMenuService('um72_0272005', MENU_GRADES, transInfo, {
      crypto_STD_NO: safeBtoa(activeUser),
    });

    return this.parseGradesData(result);
  }

  /**
   * 2. 주간 강의시간표 조회 서비스 (ul72_0272017)
   */
  public static async getTimetable(
    userId?: string,
    year?: string,
    semester?: string
  ): Promise<TimetableItem[]> {
    const activeUser = this.resolveStudentNo(userId);
    if (!activeUser) {
      throw new Error('학번 정보가 없습니다. 다시 로그인해주세요.');
    }

    const { year: currentYear, semester: defaultSmtr } = resolveCurrentTerm(year, semester);

    const transInfo = [
      { id: 'select', recvDataset: 'ds_main', sqlId: 'kr.co.codefarm.svcm.ul.ul72_0272017.select', fileOptions: null },
    ];

    const result = await this.callMenuService('ul72_0272017', MENU_TIMETABLE, transInfo, {
      crypto_SHYR: safeBtoa(currentYear),
      crypto_SMST_GBCD: safeBtoa(defaultSmtr),
      crypto_STD_NO: safeBtoa(activeUser),
    });

    return this.parseTimetableData(result);
  }

  /**
   * 3. 졸업사정 학점 진단 서비스 (um72_0272004)
   */
  public static async getGraduationDiagnosis(userId?: string): Promise<GraduationDiagnosis> {
    const activeUser = this.resolveStudentNo(userId);
    if (!activeUser) {
      throw new Error('학번 정보가 없습니다. 다시 로그인해주세요.');
    }

    const transInfo = [
      { id: 'selectGrdtnPnt', recvDataset: 'ds_grdtnPnt', sqlId: 'kr.co.codefarm.svcm.um.um72_0272004.selectGrdtnPnt', fileOptions: null },
      { id: 'selectCltrEsse', recvDataset: 'ds_cltrEsse', sqlId: 'kr.co.codefarm.svcm.um.um72_0272004.selectCltrEsse', fileOptions: null },
    ];

    const result = await this.callMenuService('um72_0272004', MENU_GRADUATION, transInfo, {
      crypto_STD_NO: safeBtoa(activeUser),
    });

    return this.parseGraduationData(result);
  }

  /**
   * 4. 채플 좌석 조회 (ul72_0272013)
   * 사이트는 수강 여부(selectAtnlc)를 먼저 보고 좌석(select)을 따로 부르지만, 같은 서비스라 한 요청으로 묶는다.
   * 학번은 보내지 않음(세션 기준). 학년도·학기만 crypto_ 변수로 보냄
   */
  public static async getChapelSeat(year?: string, semester?: string): Promise<ChapelInfo> {
    const term = resolveCurrentTerm(year, semester);
    const transInfo = [
      { id: 'selectAtnlc', recvDataset: 'ds_chapel', sqlId: 'kr.co.codefarm.svcm.ul.ul72_0272013.selectAtnlc', fileOptions: null },
      { id: 'select', recvDataset: 'ds_chapelSeatAsig', sqlId: 'kr.co.codefarm.svcm.ul.ul72_0272013.select', fileOptions: null },
    ];
    const result = await this.callMenuService('ul72_0272013', MENU_CHAPEL, transInfo, {
      crypto_SHYR: safeBtoa(term.year),
      crypto_SMST_GBCD: safeBtoa(term.semester),
    });
    return this.parseChapelData(result, term.year, term.semester);
  }

  /** 데이터셋 이름(output1/ds_chapel 등)에 기대지 않고 열 이름으로 수강 여부·좌석 목록을 찾는다 */
  public static parseChapelData(result: NexacroResult, year: string, semester: string): ChapelInfo {
    const sets = Object.values(result.datasets || {});
    const seatRows = sets.find(rows => rows.length > 0 && ('SEAT_NM' in rows[0] || 'SEAT_CD' in rows[0])) || [];
    const cntRows = sets.find(rows => rows.length > 0 && 'CNT' in rows[0] && !('SEAT_NM' in rows[0]));
    const cnt = cntRows ? Number(cntRows[0].CNT) || 0 : 0;
    const val = (r: Record<string, string>, k: string) => unescapeXml(String(r[k] ?? '')).trim();

    const seats: ChapelSeat[] = seatRows.map(r => ({
      year: val(r, 'SHYR') || year,
      semester: val(r, 'SMST_GBCD') || semester,
      seatCode: val(r, 'SEAT_CD'),
      seatName: val(r, 'SEAT_NM'),
      floor: val(r, 'FLOOR'),
      courseName: val(r, 'COURSE_NM'),
      classNo: val(r, 'CLAS'),
      dayOfWeek: val(r, 'LESS_DYWEK_GBNM'),
      timeLabel: val(r, 'TEHIN_GBNM'),
      note: val(r, 'NOTE'),
    }));

    // 수강 여부 행이 없어도 좌석이 배정돼 있으면 수강 중으로 본다
    return { year, semester, enrolled: cnt > 0 || seats.length > 0, seats };
  }

  /**
   * 등록금 납부 결과 (1919). 화면처럼 조회 기간(select_dt → DT_YN)을 먼저 확인하고, 기간이 아니면 조회하지 않는다.
   * 학사 동기화(getAllAcademicData)에서 함께 부름.
   * 소속구분(ORGN_GBCD): 화면은 /cs/init의 WORK_ORGN_GBCD를 보내며 학부생은 '30'(2026-11-26 확인).
   * 빈 값을 보내면 오류 없이 0행이 오므로 반드시 넣어야 한다
   */
  public static async getTuitionPayments(userId?: string, orgnGbcd = ORGN_UNDERGRAD): Promise<TuitionInfo> {
    // 성적·시간표처럼 숫자 학번 (포털 아이디가 학번과 다른 학생도 있음)
    const loginUser = userId || HsctisAuthService.getLoggedInUser();
    const studentNo = this.resolveStudentNo(userId) || loginUser;
    const dt = await this.callMenuService(
      'ur61_0261002',
      MENU_TUITION,
      [{ id: 'select_dt', recvDataset: 'ds_dtYn', sqlId: 'kr.co.codefarm.svcm.ur.ur61_0261002.select_dt', fileOptions: null }],
      {},
      true
    );
    const dtRow = Object.values(dt.datasets || {}).find(r => r.length > 0 && 'DT_YN' in r[0]);
    if (!dtRow || String(dtRow[0].DT_YN) !== '1') return { available: false, payments: [] };

    const result = await this.callMenuService(
      'ur61_0261002',
      MENU_TUITION,
      [{ id: 'select', recvDataset: 'ds_pmnt', sqlId: 'kr.co.codefarm.svcm.ur.ur61_0261002.select', fileOptions: null }],
      {
        crypto_STD_NO: safeBtoa(studentNo),
        crypto_SBJT_CD: safeBtoa('000001'),
        crypto_ORGN_GBCD: safeBtoa(orgnGbcd),
        crypto_SYSTEM_ID: safeBtoa(loginUser),
        crypto_AUTH_APPL_YN: safeBtoa('0'),
      },
      true
    );
    return { available: true, payments: this.parseTuitionData(result) };
  }

  /** 납부 결과 → 금액 항목 전부 (이름·학번·학과명 열은 버림) */
  public static parseTuitionData(result: NexacroResult): TuitionPayment[] {
    const rows = Object.values(result.datasets || {}).find(r => r.length > 0 && 'REGI_YEAR' in r[0]) || [];
    return rows
      .map(r => ({
        year: cleanCell(r.REGI_YEAR),
        semester: cleanCell(r.REGI_SMST_GBCD),
        paidDate: toIsoDate(r.PMNT_DT),
        regiKindCode: cleanCell(r.REGI_KN_GBCD),
        gradeCode: cleanCell(r.REGI_GRADE_GBCD),
        entranceFee: toAmount(r.SUM_ETRNCF),
        tuition: toAmount(r.SUM_TUTF),
        deptFee: toAmount(r.STD_ASSC_AMT),
        studentUnionFee: toAmount(r.GNR_STD_ASSC_AMT),
        orientationFee: toAmount(r.OT_AMT),
        alumniFee: toAmount(r.DONGMOON_AMT),
        innerScholarship: toAmount(r.SCGR_SCHLSHIP_AMT),
        outerScholarship: toAmount(r.SUBR_SCHLSHIP_AMT),
        scholarship: toAmount(r.SUM_SCHLSHIP_AMT),
        freeAmount: toAmount(r.SUM_FREE_AMT),
        registrationAmount: toAmount(r.REGI_AMT),
        paid: toAmount(r.PMNT_AMT),
      }))
      .filter(p => p.year)
      .sort((a, b) => (b.year + b.semester).localeCompare(a.year + a.semester));
  }

  /** 장학금 수혜 내역 (2066). 화면도 조건 없이 조회함(열: EFLN_YEAR, SMST_GBCD, EFLN_NM, TOTAL_PAYM_AMT, PAYM_DT …) */
  public static async getScholarships(): Promise<ScholarshipPayment[]> {
    const result = await this.callMenuService(
      'ue61_0261006',
      MENU_SCHOLARSHIP,
      [{ id: 'select', recvDataset: 'ds_eflnPaym', sqlId: 'kr.co.codefarm.svcm.ue.ue61_0261006.select', fileOptions: null }],
      {},
      true
    );
    return this.parseScholarshipData(result);
  }

  /** 열 목록이 화면 소스에 없어(서버가 정함) 후보 열 이름 중 있는 것을 쓴다 */
  public static parseScholarshipData(result: NexacroResult): ScholarshipPayment[] {
    const pick = (r: Record<string, string>, keys: string[]) => {
      for (const k of keys) if (k in r && String(r[k] ?? '').trim() !== '') return String(r[k]);
      return '';
    };
    const rows =
      Object.values(result.datasets || {}).find(r => r.length > 0 && ('EFLN_NM' in r[0] || 'TOTAL_PAYM_AMT' in r[0])) || [];
    return rows
      .map(r => ({
        year: cleanCell(pick(r, ['EFLN_YEAR', 'SHYR', 'YEAR'])),
        semester: cleanCell(pick(r, ['SMST_GBCD', 'EFLN_SMST_GBCD', 'SMST'])),
        code: cleanCell(pick(r, ['EFLN_CD'])),
        name: cleanCell(pick(r, ['EFLN_NM', 'SCHLSHIP_NM'])),
        entranceFee: toAmount(pick(r, ['PAYM_ETRNCF'])),
        tuition: toAmount(pick(r, ['PAYM_TUTF'])),
        amount: toAmount(pick(r, ['TOTAL_PAYM_AMT', 'PAYM_AMT', 'SCHLSHIP_AMT'])),
        paidDate: toIsoDate(pick(r, ['PAYM_DT'])),
        note: cleanCell(pick(r, ['NOTE'])),
      }))
      .filter(p => p.name || p.amount)
      .sort((a, b) => (b.year + b.semester + b.paidDate).localeCompare(a.year + a.semester + a.paidDate));
  }

  /**
   * 휴학 신청 처리 상태 (1510 휴학결과조회). stndYear+stndSmst는 화면이 /cs/init 기준 학기를 쓰며 기본은 현재 학기.
   * 학사 동기화(getAllAcademicData)에서 함께 부름
   */
  public static async getLeaveRequests(year?: string, semester?: string): Promise<LeaveRequest[]> {
    const t = resolveCurrentTerm(year, semester);
    const result = await this.callMenuService(
      'us99_0299006',
      MENU_LEAVE_RESULT,
      [{ id: 'select', recvDataset: 'ds_srchRqst', sqlId: 'kr.co.codefarm.svcm.us.us99_0299006.select', fileOptions: null }],
      { crypto_SRCH_GBCD: safeBtoa('02'), crypto_STND_YEAR: safeBtoa(`${t.year}${t.semester}`) },
      true
    );
    return parseLeaveRequests(result, 'leave');
  }

  /** 복학 신청 처리 상태 (1523 복학결과조회 → 복학신청 서비스 us99_0299008의 selectSrchRqst) */
  public static async getReturnRequests(year?: string, semester?: string): Promise<LeaveRequest[]> {
    const t = resolveCurrentTerm(year, semester);
    const result = await this.callMenuService(
      'us99_0299008',
      MENU_RETURN_RESULT,
      [{ id: 'selectSrchRqst', recvDataset: 'ds_srchRqst', sqlId: 'kr.co.codefarm.svcm.us.us99_0299008.selectSrchRqst', fileOptions: null }],
      { crypto_RQST_YEAR: safeBtoa(t.year), crypto_RQST_SMST_GBCD: safeBtoa(t.semester), crypto_SRCH_GBCD: safeBtoa('03') },
      true
    );
    return parseLeaveRequests(result, 'return');
  }

  /** 이번 학기와 (방학이면) 다음 학기의 복학 신청. 하나라도 실패하면 실패로 두어 이전 기록을 지우지 않음 */
  private static async getReturnRequestsWith(next?: TermRef): Promise<LeaveRequest[]> {
    const cur = resolveCurrentTerm();
    const list = await this.getReturnRequests(cur.year, cur.semester);
    if (!next || (next.year === cur.year && next.semester === cur.semester)) return list;
    const more = await this.getReturnRequests(next.year, next.semester);
    const key = (r: LeaveRequest) => [r.year, r.semester, r.requestDate, r.type].join('|');
    return [...new Map([...more, ...list].map(r => [key(r), r])).values()];
  }

  /**
   * 학적변동 이력·다전공 (1508 학적조회). 화면은 기본 정보(select: 주민번호·주소 포함)도 함께 받지만
   * 여기서는 변동(selectChg)과 전공(selectMajr)만 요청한다.
   */
  public static async getRecordChanges(): Promise<{ changes: RecordChange[]; majors: MajorRequest[] }> {
    const result = await this.callMenuService(
      'us99_0299001',
      MENU_RECORD,
      [
        { id: 'selectMajr', recvDataset: 'ds_stdMajr', sqlId: 'kr.co.codefarm.svcm.us.us99_0299001.selectMajr', fileOptions: null },
        { id: 'selectChg', recvDataset: 'ds_scrgChg', sqlId: 'kr.co.codefarm.svcm.us.us99_0299001.selectChg', fileOptions: null },
      ],
      {},
      true
    );
    return { changes: parseRecordChanges(result), majors: parseMajorRequests(result) };
  }

  /** 편입 때 인정받은 학점 (2605 편입인정학점 조회). 편입생이 아니면 0건 */
  public static async getTransferCredits(): Promise<TransferCredit[]> {
    const result = await this.callMenuService(
      'us99_0299023',
      MENU_TRANSFER_CREDITS,
      [{ id: 'select', recvDataset: 'ds_incrprAdmit', sqlId: 'kr.co.codefarm.svcm.us.us99_0299023.select', fileOptions: null }],
      {},
      true
    );
    return parseTransferCredits(result);
  }

  /**
   * 신청·조회 기간 전체 (메인 화면 cs.main의 selectSchedule, 약 390행·지난 학기 포함).
   * 학사 동기화에서 함께 부르고 학부생 대상만 걸러 저장. 알림 연결은 utils/applicationPeriods.ts 참고
   */
  public static async getApplicationPeriods(): Promise<ApplicationPeriod[]> {
    const transInfo = [
      { id: 'selectSchedule', recvDataset: 'ds_schedule', sqlId: 'kr.co.codefarm.svcm.cs.main.selectSchedule', fileOptions: null },
    ];
    const result = await NexacroClient.postService('/cs/main', {
      variables: {
        TRANS_INFO: JSON.stringify(transInfo),
        SYSTEM_LOGGING: 'N',
        SYSTEM_CHECK_SCHE: 'N',
      },
    });
    const code = result.errorCode || '0';
    if (isSessionErrorCode(code)) throw new HsctisSessionError();
    if (code !== '0' && code !== '200') throw new Error(`신청 기간 조회 실패 [${code}] ${result.errorMsg || ''}`.trim());
    return parseApplicationPeriods(result);
  }

  /**
   * 당해학기 성적 조회 (종합정보 1483, um72_0272001).
   * 성적 공시·정정 기간에 과목별 세부 점수·등급·피드백을 보여준다.
   * 응답에 섞인 CELL_NO·EMAIL·PESN_GEND_NM 등 민감/불필요 열은 저장하지 않는다.
   */
  public static parseCurrentTermGrades(result: NexacroResult, year: string, semester: string): CurrentTermGrades {
    const datasets = Object.values(result.datasets || {});
    const subjRows = datasets.find(rows => rows.length > 0 && ('COURSE_NM' in rows[0] || 'COURSE_CD' in rows[0])) || [];
    const totRows = datasets.find(rows => rows.length > 0 && ('RAT' in rows[0] || 'RQST_PNT_SMMA' in rows[0])) || [];

    const subjects: CurrentTermGradeSubject[] = [];
    for (const r of subjRows) {
      const courseNm = cleanCell(r.COURSE_NM);
      const courseCd = cleanCell(r.COURSE_CD);
      if (!courseNm && !courseCd) continue;
      const etcScores = [cleanCell(r.ETC_SCOR_1), cleanCell(r.ETC_SCOR_2), cleanCell(r.ETC_SCOR_3)].filter(Boolean);
      subjects.push({
        courseCd,
        courseNm,
        classNo: cleanCell(r.CLAS),
        compDiv: mapCompDiv(r.COPL_GBCD || ''),
        credits: parseCredits(r.PNT),
        attendScore: cleanCell(r.ATEN_SCOR),
        taskScore: cleanCell(r.TASK_SCOR),
        midtermScore: cleanCell(r.MIDT_SCOR),
        finalScore: cleanCell(r.FINA_SCOR),
        etcScores,
        totalScore: cleanCell(r.SCOR),
        grade: cleanCell(r.SCRE_GRAD_GBCD),
        correctionStatus: cleanCell(r.CRCT_PROC_GBCD),
        feedback: [cleanCell(r.FDBCK_CONT), cleanCell(r.FDBCK_CONT_SUB)].filter(Boolean).join('\n'),
      });
    }

    const tot = totRows[0];
    const gpaRaw = tot ? parseFloat(cleanCell(tot.RAT)) : NaN;
    const creditsRaw = tot ? parseFloat(cleanCell(tot.RQST_PNT_SMMA)) : NaN;

    return {
      year: (subjRows[0] && cleanCell(subjRows[0].SHYR)) || year,
      semester: (subjRows[0] && cleanCell(subjRows[0].SMST_GBCD)) || semester,
      gpa: Number.isFinite(gpaRaw) ? gpaRaw : null,
      appliedCredits: Number.isFinite(creditsRaw) ? creditsRaw : null,
      subjects,
    };
  }

  public static async getCurrentTermGrades(
    userId?: string,
    year?: string,
    semester?: string
  ): Promise<CurrentTermGrades> {
    const activeUser = this.resolveStudentNo(userId);
    if (!activeUser) throw new Error('학번 정보가 없습니다. 다시 로그인해주세요.');
    const t = resolveCurrentTerm(year, semester);
    const transInfo = [
      { id: 'select', recvDataset: 'ds_main', sqlId: 'kr.co.codefarm.svcm.um.um72_0272001.select', fileOptions: null },
      { id: 'selectTot', recvDataset: 'ds_tot', sqlId: 'kr.co.codefarm.svcm.um.um72_0272001.selectTot', fileOptions: null },
    ];
    const result = await this.callMenuService(
      'um72_0272001',
      MENU_CURRENT_GRADES,
      transInfo,
      {
        crypto_SHYR: safeBtoa(t.year),
        crypto_SMST_GBCD: safeBtoa(t.semester),
        crypto_STD_NO: safeBtoa(activeUser),
      },
      true
    );
    return this.parseCurrentTermGrades(result, t.year, t.semester);
  }

  /**
   * 종합정보 학사 데이터 조회 및 통합 (/cs/init 없이 병렬 호출). opts.parts를 주면 그 묶음만 받고 나머지는 undefined
   */
  public static async getAllAcademicData(userId?: string, opts: AcademicFetchOptions = {}): Promise<FetchedAcademicData> {
    const activeUser = userId || HsctisAuthService.getLoggedInUser();
    const wants = (part: AcademicPart) => !opts.parts || opts.parts.includes(part);
    const limit = createLimiter(ACADEMIC_CONCURRENCY);
    // 세션이 끊긴 걸 알면 아직 보내지 않은 조회는 보내지 않음 (다시 로그인한 뒤 모두 다시 물음)
    let expired: unknown;
    const when = <T,>(part: AcademicPart, run: () => Promise<T>, lonely = false): Promise<T | undefined> => {
      if (!wants(part)) return Promise.resolve(undefined);
      return limit(async () => {
        if (expired) throw expired;
        try {
          return await run();
        } catch (e) {
          // lonely: 세션과 관계없이 혼자 세션 오류를 주기도 하는 조회 (1483 공시 성적)
          if (!lonely && this.isSessionError(e)) expired = e;
          throw e;
        }
      });
    };
    const { term, seasonalTerm, seasonalGradesTerm, nextTerm } = opts;
    const transfer = isTransferStudent(HsctisAuthService.getStudentRecord()) ?? opts.transfer;

    // 채플은 부가 정보라 실패해도 나머지 갱신은 진행 (세션 만료만 위로 올림)
    const coreTask = Promise.allSettled([
      when('grades', () => this.getGrades(activeUser)),
      when('timetable', () => this.getTimetable(activeUser, term?.year, term?.semester)),
      when('grades', () => this.getGraduationDiagnosis(activeUser)),
      when('timetable', () => this.getChapelSeat(term?.year, term?.semester)),
    ]);
    // 학사 하위 화면(학적·휴복학·다전공·등록금·장학·신청 기간)용. 부가 정보라 하나가 실패해도 나머지는 진행하고,
    // 실패한 항목은 undefined로 돌려 저장할 때 이전 값을 유지한다 (App의 handleSyncAcademic)
    const extrasTask = Promise.allSettled([
      when('tuition', () => this.getTuitionPayments(activeUser)),
      when('tuition', () => this.getScholarships()),
      when('tuition', () => this.getLeaveRequests()),
      when('tuition', () => this.getReturnRequestsWith(nextTerm)),
      when('tuition', () => this.getRecordChanges()),
      when('periods', () => this.getApplicationPeriods()),
      when('grades', () => this.getCurrentTermGrades(activeUser), true),
      when('seasonal', async () => (seasonalTerm ? this.getTimetable(activeUser, seasonalTerm.year, seasonalTerm.semester) : undefined)),
      when('grades', async () => (seasonalGradesTerm ? this.getCurrentTermGrades(activeUser, seasonalGradesTerm.year, seasonalGradesTerm.semester) : undefined), true),
      when('grades', async () => (transfer ? this.getTransferCredits() : undefined), true),
    ]);

    // 둘 다 끝난 뒤에 판단: 세션이 끊겨 다시 로그인하는 동안 이전 세션의 요청이 남아 있지 않게
    const [[gradesResult, timetableResult, graduationResult, chapelResult], extras] = await Promise.all([coreTask, extrasTask]);
    for (const r of [gradesResult, timetableResult, graduationResult, chapelResult]) {
      if (r.status === 'rejected' && this.isSessionError(r.reason)) throw r.reason;
    }
    // 세션이 끊겼으면 빈 데이터로 덮어쓰지 않고 호출한 쪽(syncAcademic)이 다시 로그인하게 한다.
    // 단, 1483 공시 성적(인덱스 6 정규·8 계절)과 편입 인정학점(9, 응답을 확인하지 못한 조회)은 기간/권한에 따라 단독 -7을 줄 수 있어 핵심·다른 부가가 살아 있으면 재로그인을 유발하지 않는다.
    for (let i = 0; i < extras.length; i++) {
      if (i === 6 || i === 8 || i === 9) continue;
      const r = extras[i];
      if (r.status === 'rejected' && this.isSessionError(r.reason)) throw r.reason;
    }
    const extraNames = ['tuition', 'scholarships', 'leave', 'return', 'record', 'periods', 'currentTermGrades', 'seasonalTimetable', 'seasonalGrades', 'transferCredits'];
    extras.forEach((r, i) => {
      if (r.status === 'rejected') debugLog('academic', `학사 부가 정보 조회 실패: ${extraNames[i]}`, { error: String(r.reason?.message || r.reason) });
    });
    const ok = <T,>(r: PromiseSettledResult<T>): T | undefined => (r.status === 'fulfilled' ? r.value : undefined);
    const [tuitionR, scholarshipR, leaveR, returnR, recordR, periodsR, currentGradesR, seasonalR, seasonalGradesR, transferR] = extras;
    const leave = ok(leaveR as PromiseSettledResult<LeaveRequest[]>);
    const ret = ok(returnR as PromiseSettledResult<LeaveRequest[]>);
    const record = ok(recordR as PromiseSettledResult<{ changes: RecordChange[]; majors: MajorRequest[] }>);
    const periods = ok(periodsR as PromiseSettledResult<ApplicationPeriod[]>);

    const seasonalItems = ok(seasonalR as PromiseSettledResult<TimetableItem[] | undefined>);

    const gradeSummary = gradesResult.status === 'fulfilled' ? gradesResult.value : null;
    // 실패하면 undefined → 저장할 때 이전 시간표를 유지
    const timetable = ok(timetableResult);
    // 졸업 기준(서버) + 이수구분별 취득학점(성적 데이터) 합산
    const graduation =
      graduationResult.status === 'fulfilled' && graduationResult.value
        ? this.applyGradesToGraduation(graduationResult.value, gradeSummary)
        : null;

    if (gradesResult.status === 'rejected') console.warn('Failed to fetch grades', gradesResult.reason);
    if (timetableResult.status === 'rejected') console.warn('Failed to fetch timetable', timetableResult.reason);
    if (graduationResult.status === 'rejected') console.warn('Failed to fetch graduation', graduationResult.reason);
    if (chapelResult.status === 'rejected') console.warn('Failed to fetch chapel seat', chapelResult.reason);
    const chapel = chapelResult.status === 'fulfilled' ? chapelResult.value : null;

    // 전부 실패한 경우 에러를 throw하여 기존 데이터 보존
    if (!opts.parts && !gradeSummary && !timetable?.length && !graduation) {
      throw new Error('종합정보시스템 데이터를 조회할 수 없습니다. 네트워크 또는 인증 상태를 확인해주세요.');
    }

    const now = new Date();
    const timeStr = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(
      now.getDate()
    ).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
      2,
      '0'
    )}`;

    const failedParts = [
      [gradesResult, '성적'],
      [timetableResult, '시간표'],
      [graduationResult, '졸업 진단'],
      [chapelResult, '채플'],
      [tuitionR, '등록금'],
      [scholarshipR, '장학'],
      [leaveR, '휴학'],
      [returnR, '복학'],
      [recordR, '학적'],
      [periodsR, '신청 기간'],
      [seasonalR, '계절학기 시간표'],
      [transferR, '편입 인정학점'],
    ]
      .filter(([r]) => (r as PromiseSettledResult<unknown>).status === 'rejected')
      .map(([, name]) => name as string);
    if (opts.parts && failedParts.length && !gradeSummary && !timetable && !periods && !seasonalItems && !ok(tuitionR) && !ok(scholarshipR)) {
      throw new Error('종합정보시스템 데이터를 조회할 수 없습니다.');
    }

    return {
      failedParts,
      lastUpdated: opts.parts ? undefined : timeStr,
      gradeSummary: gradeSummary || undefined,
      timetable,
      seasonalTimetable: seasonalTerm && seasonalItems ? { ...seasonalTerm, items: seasonalItems } : undefined,
      graduation: graduation || undefined,
      chapel,
      // 로그인 응답에서 받은 학적 요약 (추가 요청 없음). 세션을 재사용했으면 null → 저장할 때 이전 값 유지
      studentRecord: HsctisAuthService.getStudentRecord(),
      tuition: ok(tuitionR as PromiseSettledResult<TuitionInfo>),
      scholarships: ok(scholarshipR as PromiseSettledResult<ScholarshipPayment[]>),
      // 휴학·복학 둘 다 받았을 때만 바꿈 (한쪽만 실패해도 그쪽 이전 기록을 지우지 않게 통째로 이전 값 유지)
      leaveRequests: leave && ret ? [...leave, ...ret] : undefined,
      recordChanges: record?.changes,
      majorRequests: record?.majors,
      transferCredits: ok(transferR as PromiseSettledResult<TransferCredit[] | undefined>),
      applicationPeriods: periods ? filterStudentPeriods(periods) : undefined,
      classPeriods: periods ? filterRegistrationPeriods(periods) : undefined,
      currentTermGrades: ok(currentGradesR as PromiseSettledResult<CurrentTermGrades>),
      seasonalGrades: ok(seasonalGradesR as PromiseSettledResult<CurrentTermGrades | undefined>),
    };
  }

  /**
   * 성적 응답 데이터셋 파싱
   */
  private static parseGradesData(result: NexacroResult): GradeSummary {
    const dsNames = Object.keys(result.datasets);
    const emptySummary: GradeSummary = {
      totalAppliedCredits: 0,
      totalAcquiredCredits: 0,
      totalGpa: 0,
      totalPercentile: 0,
      semesters: [],
    };

    if (dsNames.length === 0) {
      return emptySummary;
    }

    // 과목 상세 행인지 확인 (COURSE_NM, SUBJ_NM 등의 과목명 컬럼 포함 여부)
    const isSubjectRow = (row: any) =>
      Boolean(row && (row['COURSE_NM'] || row['SUBJ_NM'] || row['SUBJECT_NM'] || row['GWAMOK_NM']));

    // 1. 총괄 요약 데이터셋 탐색 (output4, ds_sub, ds_toal, ds_main, ds_summary 등)
    let totalAppliedCredits = 0;
    let totalAcquiredCredits = 0;
    let totalGpa = 0;
    let totalPercentile = 0;

    const hasSummaryColumns = (row: any) =>
      Boolean(
        row &&
          (row['RQST_PNT'] ||
            row['COPL_PNT'] ||
            row['REQ_PNT'] ||
            row['GET_PNT'] ||
            row['GRDTN_GENE_RAT_AVRG'] ||
            row['GPA'] ||
            row['TOT_GPA'])
      );

    const summaryCandidates = ['output4', 'ds_sub', 'ds_toal', 'ds_summary', 'ds_tot', 'ds_score'];
    let summaryDs: Array<Record<string, string>> | undefined;
    for (const name of summaryCandidates) {
      if (
        result.datasets[name] &&
        result.datasets[name].length > 0 &&
        !isSubjectRow(result.datasets[name][0]) &&
        hasSummaryColumns(result.datasets[name][0])
      ) {
        summaryDs = result.datasets[name];
        break;
      }
    }
    if (!summaryDs && dsNames.length > 0) {
      for (const name of dsNames) {
        if (
          name !== 'ds_main' &&
          name !== 'output1' &&
          result.datasets[name] &&
          result.datasets[name].length > 0 &&
          !isSubjectRow(result.datasets[name][0]) &&
          hasSummaryColumns(result.datasets[name][0])
        ) {
          summaryDs = result.datasets[name];
          break;
        }
      }
    }

    if (summaryDs && summaryDs.length > 0) {
      const row = summaryDs[0];
      totalAppliedCredits = parseCredits(
        row['RQST_PNT'] || row['REQ_PNT'] || row['APP_PNT'] || row['TOT_APP_PNT'] || 0
      );
      totalAcquiredCredits = parseCredits(
        row['COPL_PNT'] || row['GET_PNT'] || row['ACQ_PNT'] || row['TOT_GET_PNT'] || 0
      );
      totalGpa = Number(
        row['GRDTN_GENE_RAT_AVRG'] || row['GPA'] || row['AVG_MARK'] || row['TOT_GPA'] || 0
      );
      // 한신대 학사시스템에서 TOAL_SCOR는 백분율이 아닌 평점 총점(예: 164)이므로 제외
      const rawPercentile = Number(
        row['SCORE_100'] || row['AVG_SCORE'] || row['PERCENTILE'] || 0
      );
      if (rawPercentile > 0 && rawPercentile <= 100) {
        totalPercentile = rawPercentile;
      }
    }

    // 2. 학기별 평점 데이터셋 탐색 (output2, ds_smst)
    const semesterGradeMap = new Map<
      string,
      { applied: number; acquired: number; gpa: number; name: string; adjustedGpa?: number; warning?: boolean }
    >();
    const smstCandidates = ['output2', 'ds_smst'];
    let smstDs: Array<Record<string, string>> | undefined;
    for (const name of smstCandidates) {
      if (result.datasets[name] && result.datasets[name].length > 0) {
        smstDs = result.datasets[name];
        break;
      }
    }

    if (smstDs) {
      for (const row of smstDs) {
        const year = row['SHYR'] || row['YEAR'] || '';
        const smstGb = row['SMST_GBCD'] || row['SMTR'] || '1';
        const semName = row['SHYR_SMST'] || `${year}-${smstGb}학기`;

        // 전체학기('Z') 또는 전체/총계/합계 요약 행인 경우 학기 목록에서 제외하되 요약 fallback으로 사용
        if (
          smstGb === 'Z' ||
          year === 'Z' ||
          semName.includes('전체') ||
          semName.includes('총계') ||
          semName.includes('합계')
        ) {
          if (totalAcquiredCredits === 0) {
            totalAppliedCredits = parseCredits(row['RQST_PNT'] || row['REQ_PNT'] || 0);
            totalAcquiredCredits = parseCredits(row['COPL_PNT'] || row['GET_PNT'] || 0);
            totalGpa = Number(row['COPL_RAT_AVRG'] || row['SMST_RAT_AVRG'] || 0);
          }
          continue;
        }

        const semKey = `${year}-${smstGb}`;
        if (year) {
          semesterGradeMap.set(semKey, {
            applied: parseCredits(row['RQST_PNT'] || row['SEM_REQ_PNT'] || 0),
            acquired: parseCredits(row['COPL_PNT'] || row['SEM_GET_PNT'] || 0),
            gpa: Number(row['SMST_RAT_AVRG'] || row['COPL_RAT_AVRG'] || row['SEM_GPA'] || 0),
            name: semName,
            // 성적 화면 열: COPL_RAT_AVRG=평점평균, SMST_RAT_AVRG=최초평점평균(F·포기·재수강 포함, 학사경고 기준), SCHA_WARN_YN=학사경고
            adjustedGpa: row['COPL_RAT_AVRG'] != null && row['COPL_RAT_AVRG'] !== '' ? Number(row['COPL_RAT_AVRG']) : undefined,
            // 경고가 없으면 빈 값으로 옴(2026-10 HAR). 열 자체가 없을 때만 undefined
            warning: 'SCHA_WARN_YN' in row ? /^(Y|1)$|경고/i.test(String(row['SCHA_WARN_YN'] ?? '').trim()) : undefined,
          });
        }
      }
    }

    // 3. 학기별 과목 상세 목록 탐색 (output3, ds_subj, ds_detail, ds_grade 등)
    let detailDs: Array<Record<string, string>> | undefined;
    const detailCandidates = ['output3', 'ds_subj', 'ds_detail', 'ds_grade', 'ds_list', 'ds_output'];
    for (const name of detailCandidates) {
      if (result.datasets[name] && result.datasets[name].length > 0 && isSubjectRow(result.datasets[name][0])) {
        detailDs = result.datasets[name];
        break;
      }
    }
    if (!detailDs) {
      for (const name of dsNames) {
        if (result.datasets[name] && result.datasets[name].length > 0 && isSubjectRow(result.datasets[name][0])) {
          detailDs = result.datasets[name];
          break;
        }
      }
    }

    const semesterMap = new Map<string, SemesterGrade>();

    if (detailDs) {
      for (const row of detailDs) {
        const year = row['SHYR'] || row['YEAR'] || row['SCH_YEAR'] || '';
        const smstGb = row['SMST_GBCD'] || row['SMTR'] || '1';
        const semester = row['SHYR_SMST'] || row['SMTR_NM'] || `${smstGb}학기`;
        const semKey = `${year}-${smstGb}`;

        if (!year) continue;

        if (!semesterMap.has(semKey)) {
          const semMeta = semesterGradeMap.get(semKey);
          semesterMap.set(semKey, {
            year,
            semester,
            semesterCode: smstGb,
            appliedCredits: semMeta?.applied || parseCredits(row['SEM_REQ_PNT'] || 0),
            acquiredCredits: semMeta?.acquired || parseCredits(row['SEM_GET_PNT'] || 0),
            semesterGpa: semMeta?.gpa || Number(row['SEM_GPA'] || 0),
            percentile: Number(row['SEM_SCORE_100'] || 0),
            ...(semMeta?.adjustedGpa != null ? { adjustedGpa: semMeta.adjustedGpa } : {}),
            ...(semMeta?.warning != null ? { academicWarning: semMeta.warning } : {}),
            subjects: [],
          });
        }

        const semEntry = semesterMap.get(semKey)!;
        const rawSubjNm = row['COURSE_NM'] || row['SUBJ_NM'] || row['SUBJECT_NM'] || row['GWAMOK_NM'];
        const subjNm = unescapeXml(rawSubjNm || '');
        if (subjNm) {
          const rawPnt = row['PNT'] || row['POINT'] || row['CREDIT'] || '3';
          const credits = parseCredits(rawPnt);
          const rawGrade = unescapeXml(row['SCRE_GRAD_GBCD'] || row['GRD'] || row['GRADE'] || ''); // 비어 있으면 미확정 성적
          const grade = rawGrade.trim();
          const gpaPoint = Number(row['GPA_POINT'] || row['MARK'] || this.gradeToGpa(grade));
          const rawComp = row['COPL_GBNM'] || row['COMP_DIV'] || row['CMPT_DIV_NM'] || row['COPL_GBCD'] || '전공';
          const compDiv = mapCompDiv(rawComp);

          // 재수강 대상(COPL_CNFI_GBCD="재수강")은 서버 총 취득학점에서 제외됨 (HAR: 과목합 50.5 vs COPL_PNT 47.5)
          const confirmFlag = unescapeXml(row['COPL_CNFI_GBCD'] || '').trim();
          semEntry.subjects.push({
            subjCode: unescapeXml(row['COURSE_CD'] || row['SUBJ_CD'] || row['SUBJECT_CD'] || ''),
            subjNm,
            compDiv,
            credits,
            grade,
            gpaPoint,
            retake: /재수강|포기|삭제/.test(confirmFlag),
            parenthesizedCredit: String(rawPnt).trim().startsWith('('),
          });
        }
      }
    }

    const semesters = Array.from(semesterMap.values());
    if (semesters.length === 0 && totalAcquiredCredits === 0) {
      return emptySummary;
    }

    // 학기별 취득학점 및 평점 보정
    for (const sem of semesters) {
      if (sem.subjects.length > 0) {
        let sumApplied = 0;
        let sumAcquired = 0;
        let sumGpaCredits = 0;
        let sumGradePoints = 0;

        for (const sub of sem.subjects) {
          sumApplied += sub.credits;
          if (this.isAcquiredGrade(sub.grade)) {
            sumAcquired += sub.credits;
          }
          if (sub.credits > 0 && this.isGpaBearingGrade(sub.grade)) {
            sumGpaCredits += sub.credits;
            sumGradePoints += (sub.gpaPoint || 0) * sub.credits;
          }
        }

        if (sem.appliedCredits === 0) sem.appliedCredits = sumApplied;
        if (sem.acquiredCredits === 0) sem.acquiredCredits = sumAcquired;
        if (sem.semesterGpa === 0 && sumGpaCredits > 0) {
          sem.semesterGpa = Number((sumGradePoints / sumGpaCredits).toFixed(2));
        }
      }
    }

    if (totalAcquiredCredits === 0 && semesters.length > 0) {
      totalAppliedCredits = semesters.reduce((acc, s) => acc + s.appliedCredits, 0);
      totalAcquiredCredits = semesters.reduce((acc, s) => acc + s.acquiredCredits, 0);

      let totalGpaPoints = 0;
      let totalGpaCredits = 0;
      for (const sem of semesters) {
        for (const sub of sem.subjects) {
          // 재수강·포기로 대체된 예전 기록은 전체 평점에 넣지 않음 (서버 합계와 같은 기준)
          if (!sub.retake && sub.credits > 0 && this.isGpaBearingGrade(sub.grade)) {
            totalGpaCredits += sub.credits;
            totalGpaPoints += (sub.gpaPoint || 0) * sub.credits;
          }
        }
      }
      totalGpa = totalGpaCredits > 0 ? Number((totalGpaPoints / totalGpaCredits).toFixed(2)) : 0;
    }

    // 학적 정보 (output1: STD_NM, GRADE_GBCD "2학년", SBJT_CD "AI·SW학")
    const infoRow = (result.datasets['output1'] || []).find(r => r['GRADE_GBCD'] || r['SBJT_CD']);
    const student = infoRow
      ? {
          name: unescapeXml(infoRow['STD_NM'] || '').trim(),
          gradeYear: unescapeXml(infoRow['GRADE_GBCD'] || '').trim(),
          major: unescapeXml(infoRow['SBJT_CD'] || '').trim(),
        }
      : undefined;

    return {
      student,
      totalAppliedCredits,
      totalAcquiredCredits,
      totalGpa,
      totalPercentile:
        totalPercentile && totalPercentile <= 100
          ? totalPercentile
          : totalGpa > 0
          ? Number((totalGpa * 20 + 10).toFixed(1))
          : 0,
      semesters: semesters.sort((a, b) => (b.year + b.semester).localeCompare(a.year + a.semester)),
    };
  }

  /**
   * 시작 시간(HH:mm) 기반 한신대 75분 교시 산출
   */
  public static getTimeSlotPeriod(startTime: string): number {
    const [hStr, mStr] = startTime.split(':');
    const totalMinutes = (parseInt(hStr, 10) || 0) * 60 + (parseInt(mStr, 10) || 0);

    if (totalMinutes < 615) return 1;       // < 10:15 -> 1교시 (09:30 - 10:45)
    if (totalMinutes < 720) return 2;       // 10:15 ~ 12:00 -> 2교시 (11:00 - 12:15)
    if (totalMinutes < 825) return 3;       // 12:00 ~ 13:45 -> 3교시 (13:00 - 14:15)
    if (totalMinutes < 915) return 4;       // 13:45 ~ 15:15 -> 4교시 (14:30 - 15:45)
    if (totalMinutes < 1005) return 5;      // 15:15 ~ 16:45 -> 5교시 (16:00 - 17:15)
    if (totalMinutes < 1095) return 6;      // 16:45 ~ 18:15 -> 6교시 (17:30 - 18:45)
    if (totalMinutes < 1185) return 7;      // 18:15 ~ 19:45 -> 7교시 (19:00 - 20:15)
    if (totalMinutes < 1275) return 8;      // 19:45 ~ 21:15 -> 8교시 (20:30 - 21:45)
    return 9;                               // >= 21:15 -> 9교시 (22:00 - 23:15)
  }

  /**
   * 한신대학교 시간표 요일 및 교시 ("화1,2,목3,4" 또는 "월요일(11:00~12:15)") 분해 파서
   */
  public static parseHanshinScheduleSlots(
    scheduleStr: string
  ): ScheduleSlot[] {
    const slots: ScheduleSlot[] = [];
    if (!scheduleStr || typeof scheduleStr !== 'string') return slots;

    const dayMap: Record<string, number> = {
      '월': 1,
      '화': 2,
      '수': 3,
      '목': 4,
      '금': 5,
      '토': 6,
    };

    // 1. 시간 기반 포맷: "월요일(11:00~12:15),수요일(09:30~10:45)", "월(11:00-12:15)", "월 11:00~12:15", "월[11:00 – 12:15]"
    const timeFormatRegex = /([월화수목금토])(?:요일)?\s*[\(\[]?\s*(\d{1,2}:\d{2})\s*[~–—\-∼〜]\s*(\d{1,2}:\d{2})\s*[\)\]]?/g;
    let timeMatch: RegExpExecArray | null;
    let hasTimeMatch = false;

    while ((timeMatch = timeFormatRegex.exec(scheduleStr)) !== null) {
      hasTimeMatch = true;
      const dayName = timeMatch[1];
      const dayOfWeek = dayMap[dayName] || 0;
      const startTime = timeMatch[2];
      const endTime = timeMatch[3];
      const timeFields = resolveTimeFields(`${startTime}~${endTime}`);
      const period = this.getTimeSlotPeriod(timeFields.startTime);

      slots.push({
        dayOfWeek,
        dayName,
        period,
        ...timeFields,
      });
    }

    if (hasTimeMatch) {
      return slots;
    }

    // 1-b. 요일 없이 시간만 있는 경우: "09:30~10:45" 또는 "11:00 - 12:15"
    const bareTimeMatch = /^\s*(\d{1,2}:\d{2})\s*[~–—\-∼〜]\s*(\d{1,2}:\d{2})\s*$/.exec(scheduleStr);
    if (bareTimeMatch) {
      const timeFields = resolveTimeFields(`${bareTimeMatch[1]}~${bareTimeMatch[2]}`);
      const period = this.getTimeSlotPeriod(timeFields.startTime);
      return [{ dayOfWeek: 0, dayName: '', period, ...timeFields }];
    }

    // 2. 교시 기반 포맷: "화1,2,목3,4", "월1~2", "목3-4", "월1교시,2교시", "화 1, 2"
    const periodRegex = /([월화수목금토])(?:요일)?\s*([0-9,\s~–—\-∼〜교시]+)/g;
    let match: RegExpExecArray | null;

    while ((match = periodRegex.exec(scheduleStr)) !== null) {
      const dayName = match[1];
      const dayOfWeek = dayMap[dayName] || 0;
      const rawTokens = match[2].replace(/교시/g, '').split(',');

      for (const token of rawTokens) {
        const trimmed = token.trim();
        if (!trimmed) continue;

        const rangeMatch = /^(\d{1,2})\s*[~–—\-∼〜]\s*(\d{1,2})$/.exec(trimmed);
        if (rangeMatch) {
          const startP = parseInt(rangeMatch[1], 10);
          const endP = parseInt(rangeMatch[2], 10);
          if (!isNaN(startP) && !isNaN(endP) && startP <= endP) {
            for (let p = startP; p <= endP; p++) {
              if (p >= 1 && p <= 14) {
                const timeFields = resolveTimeFields(PERIOD_TIMES[p], p);
                slots.push({
                  dayOfWeek,
                  dayName,
                  period: p,
                  ...timeFields,
                });
              }
            }
          }
        } else {
          const p = parseInt(trimmed, 10);
          if (!isNaN(p) && p >= 1 && p <= 14) {
            const timeFields = resolveTimeFields(PERIOD_TIMES[p], p);
            slots.push({
              dayOfWeek,
              dayName,
              period: p,
              ...timeFields,
            });
          }
        }
      }
    }

    if (slots.length > 0) {
      return slots;
    }

    // 2-b. 요일 없이 교시만 있는 경우 (e.g. "1,2", "1~2", "3-4", "1,2교시")
    const barePeriodMatch = /^[0-9,\s~–—\-∼〜교시]+$/.test(scheduleStr);
    if (barePeriodMatch) {
      const rawTokens = scheduleStr.replace(/교시/g, '').split(',');
      for (const token of rawTokens) {
        const trimmed = token.trim();
        if (!trimmed) continue;

        const rangeMatch = /^(\d{1,2})\s*[~–—\-∼〜]\s*(\d{1,2})$/.exec(trimmed);
        if (rangeMatch) {
          const startP = parseInt(rangeMatch[1], 10);
          const endP = parseInt(rangeMatch[2], 10);
          if (!isNaN(startP) && !isNaN(endP) && startP <= endP) {
            for (let p = startP; p <= endP; p++) {
              if (p >= 1 && p <= 14) {
                const timeFields = resolveTimeFields(PERIOD_TIMES[p], p);
                slots.push({
                  dayOfWeek: 0,
                  dayName: '',
                  period: p,
                  ...timeFields,
                });
              }
            }
          }
        } else {
          const p = parseInt(trimmed, 10);
          if (!isNaN(p) && p >= 1 && p <= 14) {
            const timeFields = resolveTimeFields(PERIOD_TIMES[p], p);
            slots.push({
              dayOfWeek: 0,
              dayName: '',
              period: p,
              ...timeFields,
            });
          }
        }
      }
    }

    return slots;
  }

  /**
   * 시간표 응답 데이터셋 파싱
   */
  private static parseTimetableData(result: NexacroResult): TimetableItem[] {
    const dsNames = Object.keys(result.datasets);
    if (dsNames.length === 0) {
      return [];
    }

    const ds =
      result.datasets['ds_main'] ||
      result.datasets['output1'] ||
      result.datasets['ds_timetable'] ||
      result.datasets['ds_list'] ||
      result.datasets['ds_output'] ||
      result.datasets[dsNames[0]];

    if (!ds || ds.length === 0) {
      return [];
    }

    const timetable: TimetableItem[] = [];
    let itemIdx = 0;

    for (const row of ds) {
      const subjectNm = (row['COURSE_NM'] || row['SUBJ_NM'] || row['SUBJECT_NM'] || '').trim();
      const profNm = (row['PESN_GEND_NM'] || row['PROF_NM'] || row['PROFESSOR_NM'] || '').trim();
      const classroom = (row['CLAS_ROOM_CD'] || row['CLAS_ROOM_NM'] || row['ROOM_NM'] || row['CLASS_ROOM'] || '').trim();
      const scheduleRaw = (row['LESS_DYWEK_GBCD'] || row['TIME_STR'] || '').trim();

      if (!subjectNm) continue;

      const colorIndex = getSubjectColorIndex(subjectNm, 8);

      // 1. "화1,2,목3,4" 또는 "월요일(11:00~12:15)" 형태의 복합 교시 파싱
      const slots = this.parseHanshinScheduleSlots(scheduleRaw);
      if (slots.length > 0) {
        for (const slot of slots) {
          const slotDayOfWeek = slot.dayOfWeek || Number(row['DAY_CD'] || row['DAY_OF_WEEK'] || 0);
          const slotDayName = slot.dayName || DAY_NAMES[slotDayOfWeek] || '';

          if (slotDayOfWeek >= 1 && slotDayOfWeek <= 6) {
            timetable.push({
              id: `tt_${itemIdx++}_d${slotDayOfWeek}_p${slot.period}`,
              dayOfWeek: slotDayOfWeek,
              dayName: slotDayName,
              period: slot.period,
              startTime: slot.startTime,
              endTime: slot.endTime,
              startMinutes: slot.startMinutes,
              endMinutes: slot.endMinutes,
              durationMinutes: slot.durationMinutes,
              timeStr: slot.timeStr,
              subjectNm,
              profNm,
              classroom,
              colorIndex,
            });
          }
        }
        continue;
      }

      // 2. 단일 요일/교시 컬럼 파싱 (Fallback)
      let dayOfWeek = Number(row['DAY_CD'] || row['DAY_OF_WEEK'] || 0);
      let dayName = row['DAY_NM'] || '';
      if (!dayOfWeek && dayName) {
        dayOfWeek = DAY_NAMES.indexOf(dayName);
      }
      if (dayOfWeek >= 1 && dayOfWeek <= 6 && !dayName) {
        dayName = DAY_NAMES[dayOfWeek];
      }

      const period = Number(row['PRD'] || row['PERIOD'] || row['LESSON_TIME'] || 1);
      const timeFields = resolveTimeFields(row['TIME_STR'] || PERIOD_TIMES[period], period);

      if (dayOfWeek >= 1 && dayOfWeek <= 6) {
        timetable.push({
          id: `tt_${itemIdx++}`,
          dayOfWeek,
          dayName,
          period,
          startTime: timeFields.startTime,
          endTime: timeFields.endTime,
          startMinutes: timeFields.startMinutes,
          endMinutes: timeFields.endMinutes,
          durationMinutes: timeFields.durationMinutes,
          timeStr: timeFields.timeStr,
          subjectNm,
          profNm,
          classroom,
          colorIndex,
        });
      } else {
        // 수업 시간이 지정되지 않은 과목 (예: 진로와상담 "(:~:)") — 시간표 하단 목록에 표시
        timetable.push({
          id: `tt_${itemIdx++}_unscheduled`,
          dayOfWeek: 0,
          dayName: '',
          startTime: '',
          endTime: '',
          startMinutes: 0,
          endMinutes: 0,
          durationMinutes: 0,
          timeStr: '시간 미지정',
          subjectNm,
          profNm,
          classroom,
          colorIndex,
          unscheduled: true,
        });
      }
    }

    return assignDistinctSubjectColors(timetable, 8);
  }

  /**
   * 졸업사정 응답 데이터셋 파싱
   */
  /**
   * 졸업 기준 파싱 (um72_0272004 교양및전공필수이수현황, HAR 확인)
   * - output1: 학번·학과별 졸업 기준 (교양 최소/최대, 전공, 졸업학점, 안내문 DAN/BOK)
   * - output2: 교양필수·주전공필수·비교과 이수 현황
   * 서버는 취득학점을 주지 않으므로 applyGradesToGraduation()으로 성적 데이터와 합산한다.
   */
  public static parseGraduationData(result: NexacroResult): GraduationDiagnosis {
    const emptyGrad: GraduationDiagnosis = {
      totalRequiredCredits: 130,
      totalAcquiredCredits: 0,
      majorRequiredCredits: 0,
      majorAcquiredCredits: 0,
      generalRequiredCredits: 0,
      generalAcquiredCredits: 0,
      otherAcquiredCredits: 0,
      completionPercent: 0,
      status: 'in_progress',
      note: '종합정보시스템 졸업사정 데이터를 동기화해주세요.',
    };

    const ds = result.datasets['output1'] || result.datasets['ds_grdtnPnt'];
    if (!ds || ds.length === 0) {
      return { ...emptyGrad, criteriaMissing: true };
    }

    const row = ds[0];
    const ruleText = unescapeXml(row['DAN'] || '').trim();
    const multiMajorText = unescapeXml(row['BOK'] || '').trim();

    // 안내문 "교양(최소35이상~최대45까지만 인정) + 계열공통(36) + 전공(24) + 타전공학점 = 총(130이상)"
    // CPNO_MAJR_PNT 컬럼의 의미가 학번별로 다를 수 있어 계열공통 기준은 안내문에서만 추출
    const commonMatch = ruleText.match(/계열공통\s*\(\s*([\d.]+)\s*\)/);
    const commonRequiredCredits = commonMatch ? parseCredits(commonMatch[1]) : 0;

    const requiredCourses = (result.datasets['output2'] || result.datasets['ds_cltrEsse'] || [])
      .filter(r => r['COURSE_NM'])
      .map(r => {
        const tot = (r['TOT'] || '').trim();
        return {
          name: unescapeXml(r['COURSE_NM']).trim(),
          category: unescapeXml(r['CONF_GBCD'] || '').trim(),
          completedCount: tot === '' || isNaN(Number(tot)) ? null : Number(tot),
          earned: unescapeXml(r['PNT'] || '').trim(),
          unit: unescapeXml(r['UNIT'] || '').trim(),
          note: unescapeXml(r['NOTE'] || '').trim(),
        };
      });

    return {
      ...emptyGrad,
      totalRequiredCredits: parseCredits(row['GRDTN_PNT']) || 130,
      majorRequiredCredits: parseCredits(row['MAJR_PNT']),
      generalRequiredCredits: parseCredits(row['CLTR_MINM_ADMIT_PNT']),
      generalMaxCredits: parseCredits(row['CLTR_MXMM_ADMIT_PNT']) || undefined,
      commonRequiredCredits,
      commonAcquiredCredits: 0,
      ruleText,
      multiMajorText,
      requiredCourses,
      creditsComputed: false,
      note: ruleText || emptyGrad.note,
    };
  }

  /**
   * 성적 데이터(전체성적조회)로 이수구분별 취득학점을 계산하여 졸업 기준과 합산
   * 서버 총 취득학점(COPL_PNT)과 동일하게 F/NP, 미확정 성적, 재수강 대상, 괄호 학점은 제외
   */
  public static applyGradesToGraduation(
    graduation: GraduationDiagnosis,
    grades: GradeSummary | null | undefined
  ): GraduationDiagnosis {
    if (!grades || grades.semesters.length === 0) {
      return {
        ...graduation,
        creditsComputed: false,
        note: '성적 데이터를 불러오지 못해 취득학점을 계산하지 못했습니다.',
      };
    }

    const { general, common, major, other } = sumDivisions(countedSubjects(grades));

    const round = (n: number) => Math.round(n * 10) / 10;
    const generalCounted =
      graduation.generalMaxCredits && graduation.generalMaxCredits > 0
        ? Math.min(general, graduation.generalMaxCredits)
        : general;
    const total = round(generalCounted + common + major + other);
    const commonReq = graduation.commonRequiredCredits || 0;

    const areasMet =
      general >= graduation.generalRequiredCredits &&
      major >= graduation.majorRequiredCredits &&
      common >= commonReq;
    const totalMet = !graduation.criteriaMissing && total >= graduation.totalRequiredCredits;
    const status: GraduationDiagnosis['status'] = totalMet && areasMet ? 'satisfied' : totalMet ? 'insufficient' : 'in_progress';

    return {
      ...graduation,
      totalAcquiredCredits: total,
      generalAcquiredCredits: round(general),
      commonAcquiredCredits: round(common),
      majorAcquiredCredits: round(major),
      otherAcquiredCredits: round(other),
      completionPercent:
        graduation.totalRequiredCredits > 0
          ? Math.min(100, Number(((total / graduation.totalRequiredCredits) * 100).toFixed(1)))
          : 0,
      status,
      creditsComputed: true,
      note:
        status === 'satisfied'
          ? '졸업 기준 학점을 모두 충족하였습니다.'
          : `잔여 필요학점: ${round(Math.max(0, graduation.totalRequiredCredits - total))}학점`,
    };
  }

  private static isGpaBearingGrade(grade: string): boolean {
    const g = grade.toUpperCase().trim();
    return ['A+', 'A0', 'A', 'B+', 'B0', 'B', 'C+', 'C0', 'C', 'D+', 'D0', 'D', 'F'].includes(g);
  }

  private static isAcquiredGrade(grade: string): boolean {
    const g = grade.toUpperCase().trim();
    return !!g && !['F', 'NP', 'FAIL', 'U'].includes(g);
  }

  private static gradeToGpa(grade: string): number {
    switch (grade.toUpperCase().trim()) {
      case 'A+':
        return 4.5;
      case 'A0':
      case 'A':
        return 4.0;
      case 'B+':
        return 3.5;
      case 'B0':
      case 'B':
        return 3.0;
      case 'C+':
        return 2.5;
      case 'C0':
      case 'C':
        return 2.0;
      case 'D+':
        return 1.5;
      case 'D0':
      case 'D':
        return 1.0;
      case 'F':
      default:
        return 0.0;
    }
  }

  /**
   * 한신대학교 실제 교과과정 기준 기본/샘플 학사 데이터 제공 (오프라인 및 데모용)
   */
  public static getSampleAcademicData(): AcademicData {
    return {
      lastUpdated: '동기화 대기 중',
      gradeSummary: {
        totalAppliedCredits: 74,
        totalAcquiredCredits: 74,
        totalGpa: 4.18,
        totalPercentile: 96.5,
        semesters: [
          {
            year: '2026',
            semester: '1학기',
            appliedCredits: 18,
            acquiredCredits: 18,
            semesterGpa: 4.33,
            percentile: 98.0,
            subjects: [
              { subjCode: 'AI201', subjNm: '인공지능개론', compDiv: '전공선택', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'CS302', subjNm: '운영체제', compDiv: '전공필수', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'CS204', subjNm: '알고리즘응용', compDiv: '전공선택', credits: 3, grade: 'A0', gpaPoint: 4.0 },
              { subjCode: 'CS305', subjNm: '데이터베이스시스템', compDiv: '전공필수', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'GE103', subjNm: '공학윤리와사회', compDiv: '교양필수', credits: 3, grade: 'A0', gpaPoint: 4.0 },
              { subjCode: 'GE205', subjNm: '비판적사고와토론', compDiv: '교양선택', credits: 3, grade: 'A+', gpaPoint: 4.5 },
            ],
          },
          {
            year: '2025',
            semester: '2학기',
            appliedCredits: 19,
            acquiredCredits: 19,
            semesterGpa: 4.21,
            percentile: 96.8,
            subjects: [
              { subjCode: 'CS201', subjNm: '자료구조및실습', compDiv: '전공필수', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'CS202', subjNm: '객체지향프로그래밍', compDiv: '전공선택', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'CS203', subjNm: '컴퓨터구조', compDiv: '전공필수', credits: 3, grade: 'A0', gpaPoint: 4.0 },
              { subjCode: 'GE102', subjNm: '대학영어회화', compDiv: '교양필수', credits: 2, grade: 'A0', gpaPoint: 4.0 },
              { subjCode: 'GE105', subjNm: '현대사회와철학', compDiv: '교양선택', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'SW101', subjNm: '오픈소스SW입문', compDiv: '전공선택', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'SD001', subjNm: '사회봉사', compDiv: '일반선택', credits: 2, grade: 'P', gpaPoint: 0.0 },
            ],
          },
          {
            year: '2025',
            semester: '1학기',
            appliedCredits: 19,
            acquiredCredits: 19,
            semesterGpa: 4.05,
            percentile: 94.2,
            subjects: [
              { subjCode: 'CS101', subjNm: '컴퓨터과학입문', compDiv: '전공필수', credits: 3, grade: 'A0', gpaPoint: 4.0 },
              { subjCode: 'CS102', subjNm: 'C프로그래밍기초', compDiv: '전공필수', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'MA101', subjNm: '이산수학', compDiv: '전공선택', credits: 3, grade: 'B+', gpaPoint: 3.5 },
              { subjCode: 'MA102', subjNm: '공업선형대수', compDiv: '전공선택', credits: 3, grade: 'A0', gpaPoint: 4.0 },
              { subjCode: 'GE101', subjNm: '글쓰기와소통', compDiv: '교양필수', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'GE104', subjNm: '한신정신과평화', compDiv: '교양필수', credits: 2, grade: 'A0', gpaPoint: 4.0 },
              { subjCode: 'CC001', subjNm: '채플(1)', compDiv: '교양필수', credits: 2, grade: 'P', gpaPoint: 0.0 },
            ],
          },
          {
            year: '2024',
            semester: '2학기',
            appliedCredits: 18,
            acquiredCredits: 18,
            semesterGpa: 4.11,
            percentile: 95.0,
            subjects: [
              { subjCode: 'PY101', subjNm: '파이썬프로그래밍', compDiv: '전공기초', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'PY102', subjNm: '컴퓨팅사고와SW코딩', compDiv: '전공기초', credits: 3, grade: 'A+', gpaPoint: 4.5 },
              { subjCode: 'GE106', subjNm: '인간과환경', compDiv: '교양선택', credits: 3, grade: 'A0', gpaPoint: 4.0 },
              { subjCode: 'GE107', subjNm: '심리학의이해', compDiv: '교양선택', credits: 3, grade: 'A0', gpaPoint: 4.0 },
              { subjCode: 'GE108', subjNm: '세계문화의이해', compDiv: '교양선택', credits: 3, grade: 'A0', gpaPoint: 4.0 },
              { subjCode: 'CC002', subjNm: '채플(2)', compDiv: '교양필수', credits: 3, grade: 'P', gpaPoint: 0.0 },
            ],
          },
        ],
      },
      timetable: [
        // 월요일 (Monday)
        {
          id: 'tt_1',
          dayOfWeek: 1,
          dayName: '월',
          period: 1,
          startTime: '09:30',
          endTime: '10:45',
          startMinutes: 570,
          endMinutes: 645,
          durationMinutes: 75,
          timeStr: '09:30 - 10:45',
          subjectNm: '자율지능IoT시스템',
          profNm: '이교수',
          classroom: '18424()',
          colorIndex: 0,
        },
        {
          id: 'tt_2',
          dayOfWeek: 1,
          dayName: '월',
          period: 2,
          startTime: '11:00',
          endTime: '12:15',
          startMinutes: 660,
          endMinutes: 735,
          durationMinutes: 75,
          timeStr: '11:00 - 12:15',
          subjectNm: '데이터베이스',
          profNm: '박교수',
          classroom: '18308()',
          colorIndex: 1,
        },
        {
          id: 'tt_3',
          dayOfWeek: 1,
          dayName: '월',
          period: 3,
          startTime: '13:00',
          endTime: '14:15',
          startMinutes: 780,
          endMinutes: 855,
          durationMinutes: 75,
          timeStr: '13:00 - 14:15',
          subjectNm: '논리회로',
          profNm: '정교수',
          classroom: '18417()',
          colorIndex: 2,
        },
        {
          id: 'tt_4',
          dayOfWeek: 1,
          dayName: '월',
          period: 4,
          startTime: '14:30',
          endTime: '15:45',
          startMinutes: 870,
          endMinutes: 945,
          durationMinutes: 75,
          timeStr: '14:30 - 15:45',
          subjectNm: '인지감성AI에이전트',
          profNm: '김교수',
          classroom: '18314()',
          colorIndex: 3,
        },
        {
          id: 'tt_5',
          dayOfWeek: 1,
          dayName: '월',
          period: 5,
          startTime: '16:00',
          endTime: '17:15',
          startMinutes: 960,
          endMinutes: 1035,
          durationMinutes: 75,
          timeStr: '16:00 - 17:15',
          subjectNm: '채플',
          profNm: '교목실',
          classroom: '채플실()',
          colorIndex: 5,
        },
        // 수요일 (Wednesday)
        {
          id: 'tt_6',
          dayOfWeek: 3,
          dayName: '수',
          period: 1,
          startTime: '09:30',
          endTime: '10:45',
          startMinutes: 570,
          endMinutes: 645,
          durationMinutes: 75,
          timeStr: '09:30 - 10:45',
          subjectNm: '데이터베이스',
          profNm: '박교수',
          classroom: '18308()',
          colorIndex: 1,
        },
        {
          id: 'tt_7',
          dayOfWeek: 3,
          dayName: '수',
          period: 2,
          startTime: '11:00',
          endTime: '12:15',
          startMinutes: 660,
          endMinutes: 735,
          durationMinutes: 75,
          timeStr: '11:00 - 12:15',
          subjectNm: '자율지능IoT시스템',
          profNm: '이교수',
          classroom: '18424()',
          colorIndex: 0,
        },
        {
          id: 'tt_8',
          dayOfWeek: 3,
          dayName: '수',
          period: 3,
          startTime: '13:00',
          endTime: '14:15',
          startMinutes: 780,
          endMinutes: 855,
          durationMinutes: 75,
          timeStr: '13:00 - 14:15',
          subjectNm: '논리회로',
          profNm: '정교수',
          classroom: '18417()',
          colorIndex: 2,
        },
        {
          id: 'tt_9',
          dayOfWeek: 3,
          dayName: '수',
          period: 4,
          startTime: '14:30',
          endTime: '15:45',
          startMinutes: 870,
          endMinutes: 945,
          durationMinutes: 75,
          timeStr: '14:30 - 15:45',
          subjectNm: '인지감성AI에이전트',
          profNm: '김교수',
          classroom: '18314()',
          colorIndex: 3,
        },
        {
          id: 'tt_10',
          dayOfWeek: 3,
          dayName: '수',
          period: 5,
          startTime: '16:00',
          endTime: '17:15',
          startMinutes: 960,
          endMinutes: 1035,
          durationMinutes: 75,
          timeStr: '16:00 - 17:15',
          subjectNm: '1인미디어만들기',
          profNm: '최교수',
          classroom: '20404()',
          colorIndex: 6,
        },
        // 목요일 (Thursday) - 연속 수업 (13:00 ~ 15:45)
        {
          id: 'tt_11',
          dayOfWeek: 4,
          dayName: '목',
          period: 3,
          startTime: '13:00',
          endTime: '14:15',
          startMinutes: 780,
          endMinutes: 855,
          durationMinutes: 75,
          timeStr: '13:00 - 14:15',
          subjectNm: '운영체제',
          profNm: '강교수',
          classroom: '18521()',
          colorIndex: 4,
        },
        {
          id: 'tt_12',
          dayOfWeek: 4,
          dayName: '목',
          period: 4,
          startTime: '14:30',
          endTime: '15:45',
          startMinutes: 870,
          endMinutes: 945,
          durationMinutes: 75,
          timeStr: '14:30 - 15:45',
          subjectNm: '운영체제',
          profNm: '강교수',
          classroom: '18521()',
          colorIndex: 4,
        },
      ],
      graduation: {
        totalRequiredCredits: 130,
        totalAcquiredCredits: 74,
        majorRequiredCredits: 66,
        majorAcquiredCredits: 39,
        generalRequiredCredits: 36,
        generalAcquiredCredits: 30,
        otherAcquiredCredits: 5,
        status: 'in_progress',
        completionPercent: 56.9,
      },
    };
  }
}
