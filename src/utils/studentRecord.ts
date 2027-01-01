import type { LeaveRequest, MajorRequest, RecordChange, StudentRecord, TransferCredit } from '../types';
import { multiMajorKind } from './compDiv';
import type { NexacroResult } from '../services/nexacroClient';

/**
 * 학적 요약·휴복학 처리 상태·학적변동 해석. 응답에는 주민번호·전화번호·주소 같은 열이 함께 올 수 있으므로
 * 여기서 정한 열만 꺼내고 나머지는 버린다. (데이터셋 이름 대신 열 이름으로 찾음)
 */

type Row = Record<string, string>;

const cell = (r: Row, k: string) =>
  String(r?.[k] ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();

const isoDate = (v: string) => {
  const d = v.replace(/\D/g, '');
  return d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '';
};

const term = (y: string, s: string) => (y ? (s ? `${y}-${s}` : y) : '');
const yes = (v: string) => v === '1' || v === 'Y' || v === 'y';

function findRows(result: NexacroResult | null | undefined, column: string): Row[] {
  return Object.values(result?.datasets || {}).find(rows => rows.length > 0 && column in rows[0]) || [];
}

/** 로그인 응답(gds_sessionScope) → 학적 요약. 학적상태 열이 없으면 null */
export function parseStudentRecord(result: NexacroResult | null | undefined): StudentRecord | null {
  const r = findRows(result, 'SCRG_ST_GBNM')[0];
  if (!r) return null;
  const status = cell(r, 'SCRG_ST_GBNM');
  if (!status) return null;
  return {
    status,
    statusCode: cell(r, 'SCRG_ST_GBCD'),
    grade: cell(r, 'GRADE_GBCD'),
    completedSemesters: Number(cell(r, 'COPL_SMST_CNT')) || 0,
    dept: cell(r, 'SBJT_NM'),
    major: cell(r, 'MAJR_NM'),
    admissionType: cell(r, 'ENTSCH_GBNM'),
    admissionCode: cell(r, 'ENTSCH_GBCD'),
    userType: cell(r, 'USER_GBNM'),
  };
}

/** 휴학(1510)·복학(1523) 결과조회 → 처리 상태 목록 (최근 신청 먼저) */
export function parseLeaveRequests(result: NexacroResult | null | undefined, kind: 'leave' | 'return'): LeaveRequest[] {
  return findRows(result, 'PROC_STATE_GBCD')
    .map(r => ({
      kind,
      year: cell(r, 'RQST_YEAR'),
      semester: cell(r, 'RQST_SMST_GBCD'),
      requestDate: isoDate(cell(r, 'RQST_DT')),
      type: cell(r, 'SRCH_DETL_GBNM'),
      returnYear: cell(r, 'BKSC_PRAR_YEAR'),
      returnSemester: cell(r, 'BKSC_PRAR_SMST_GBCD'),
      stateCode: cell(r, 'PROC_STATE_GBCD'),
      state: cell(r, 'PROC_STATE_GBNM'),
      rejectReason: cell(r, 'PROC_RSLT_CONT'),
    }))
    .filter(x => x.year || x.requestDate)
    .sort((a, b) => b.requestDate.localeCompare(a.requestDate));
}

/** 학적변동 이력(1508 selectChg) → 최근 변동 먼저 */
export function parseRecordChanges(result: NexacroResult | null | undefined): RecordChange[] {
  return findRows(result, 'SRCH_GBNM')
    .map(r => ({
      date: isoDate(cell(r, 'SRCH_DT')),
      type: cell(r, 'SRCH_GBNM'),
      detail: cell(r, 'SRCH_DETL_GBNM'),
      leaveStart: term(cell(r, 'LVAS_STRT_YEAR'), cell(r, 'LVAS_STRT_SMST_GBCD')),
      leaveEnd: term(cell(r, 'LVAS_END_YEAR'), cell(r, 'LVAS_END_SMST_GBCD')),
      leaveSemesters: Number(cell(r, 'LVAS_SMST_CNT')) || 0,
      plannedReturn: term(cell(r, 'BKSC_PRAR_YEAR'), cell(r, 'BKSC_PRAR_SMST_GBCD')),
    }))
    .filter(x => x.date || x.type)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** 다전공 신청·이수(1508 selectMajr) */
export function parseMajorRequests(result: NexacroResult | null | undefined): MajorRequest[] {
  return findRows(result, 'MAJR_GBNM').map(r => ({
    type: cell(r, 'MAJR_GBNM'),
    code: cell(r, 'MAJR_GBCD'),
    dept: cell(r, 'SBJT_NM'),
    requested: yes(cell(r, 'RQST_YN')),
    confirmed: yes(cell(r, 'COFI_YN')),
    confirmedDate: isoDate(cell(r, 'COFI_DT')),
    curriculumYear: cell(r, 'CRCLM_APPL_YEAR'),
    cancelled: yes(cell(r, 'ABAN_YN')),
  }));
}

/** 편입 인정학점(2605). 학점이 없는 행(채플 등)은 뺌 */
export function parseTransferCredits(result: NexacroResult | null | undefined): TransferCredit[] {
  return findRows(result, 'COPL_GBNM')
    .map(r => ({
      compDiv: cell(r, 'COPL_GBNM'),
      courseNm: cell(r, 'COURSE_NM'),
      credits: /^\(/.test(cell(r, 'PNT')) ? 0 : Number(cell(r, 'PNT')) || 0, // "(0)" 괄호 학점은 졸업학점 미산입
    }))
    .filter(x => x.credits > 0);
}

/** 편입생인지. 입학구분을 모르면 null */
export const isTransferStudent = (record: StudentRecord | null | undefined): boolean | null =>
  record?.admissionCode === '2' || /편입/.test(record?.admissionType || '') ? true : record?.admissionType ? false : null;

/** 포기하지 않은 다전공. 주전공·학석사연계 행이 섞여 와도 뺌 */
export const activeMultiMajors = (majors: MajorRequest[] | undefined): MajorRequest[] =>
  (majors || []).filter(m => !m.cancelled && !['main', 'none'].includes(multiMajorKind(m) || ''));

/** v2.0.1까지 저장한 다전공 자료인지. 그때는 포기 여부를 잘못 읽어 늘 '포기 안 함'이었고 전공구분 코드가 없음 */
export const isOldMajorRequest = (m: MajorRequest): boolean => m.code === undefined;

/** 제2전공이 되는 것(복수·융합·연계전공). 이때는 제1전공 최소 학점이 단일전공보다 낮아짐. 부전공·마이크로전공 등은 아님 */
export const hasSecondMajor = (majors: MajorRequest[] | undefined): boolean =>
  activeMultiMajors(majors).some(m => multiMajorKind(m) === 'second');

/** 확정된 다전공 학과 이름 (학과 게시판 자동 추적). 옛 자료는 포기한 전공일 수 있어 다시 받을 때까지 뺌 */
export const confirmedMultiMajorDepts = (majors: MajorRequest[] | undefined): string[] =>
  activeMultiMajors(majors).filter(m => m.confirmed && m.dept && !isOldMajorRequest(m)).map(m => m.dept);

/**
 * 일반휴학 누적 학기 (학칙: 통산 6학기, 편입 3학기. 창업·임신출산육아·군휴학은 제외, 특별휴학은 통산과 별도).
 * 학적변동의 휴학 학기 수를 더함. 학기마다 휴학 행이 따로 옴(2026-11-26 실제 이력: 연속 2학기 휴학 → 1학기짜리 2행)
 */
export function countGeneralLeaveSemesters(changes: RecordChange[]): number {
  return changes
    .filter(c => {
      const t = `${c.type} ${c.detail}`;
      return /휴학/.test(t) && !/군|입대|병역|창업|임신|출산|육아|특별|취소/.test(t);
    })
    .reduce((s, c) => s + c.leaveSemesters, 0);
}
