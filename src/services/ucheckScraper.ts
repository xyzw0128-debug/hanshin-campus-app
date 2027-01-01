import { HttpResponse } from '@capacitor/core';
import { HttpClient } from './httpClient';
import { debugLog } from './debugLog';
import { createLimiter } from '../utils/limiter';
import { UCHECK_BASE, UcheckAccount, UcheckAuthService } from './ucheckAuth';
import type { AttendanceTerm, ClassAttendance, ClassAttendanceWeek, ClassAttendStatus, TermRef } from '../types';

/**
 * 전자출결 과목별 횟수와 주차별 기록 (9b-2).
 *
 * - 응답에는 휴대폰 번호·기기 정보·사진 주소가 섞여 오므로, 필요한 값만 골라 새 객체로 만들고 나머지는 바로 버린다. 로그에도 남기지 않음
 * - 조회 조건은 사이트 목록 모듈과 똑같이 보내고, 응답을 그대로 믿지 않는다: 돌아온 줄이 내 학번·그 과목·이번 학기인지 다시 거르고,
 *   내 것이 아닌 줄이 섞인 응답은 통째로 버림
 */
const STATUS: Record<string, ClassAttendStatus> = { '1': 'attend', '2': 'late', '3': 'early', '4': 'absent', '5': 'cancel', '8': 'excused' };
/** 한 과목 수업 수보다 훨씬 큰 값. 이보다 많이 오면 이상한 응답으로 보고 버림 */
const MAX_ROWS = 300;

const body = (resp: HttpResponse): any => {
  if (typeof resp.data !== 'string') return resp.data;
  try {
    return JSON.parse(resp.data);
  } catch {
    return null;
  }
};
const num = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

/** 내 기록이 아닌 줄이 섞인 응답. 이걸 받으면 그 응답은 버리고 남은 요청도 보내지 않는다 */
export class UcheckUnfilteredError extends Error {
  constructor() {
    super('전자출결 응답이 내 기록으로 걸러지지 않음');
    this.name = 'UcheckUnfilteredError';
  }
}

/** 건수가 비정상으로 크거나 내 학번이 아닌 줄이 한 줄이라도 있으면 버릴 응답 */
function assertMine(rows: any[], studentNo: string): void {
  if (rows.length > MAX_ROWS || num(rows[0]?.page_count) > MAX_ROWS || rows.some(r => str(r?.student_no) !== studentNo)) {
    throw new UcheckUnfilteredError();
  }
}

/** 과목별 응답 → 내 그 학기 과목만, 필요한 값만 */
export function parseLectureRows(data: any, acc: UcheckAccount): ClassAttendance[] {
  const rows: any[] = Array.isArray(data?.data) ? data.data : [];
  assertMine(rows, acc.studentNo);
  const out: ClassAttendance[] = [];
  for (const r of rows) {
    if (num(r?.lecture_year) !== acc.year || num(r?.lecture_term) !== acc.term) continue;
    const lectureNo = str(r.lecture_no);
    if (!lectureNo || out.some(o => o.lectureNo === lectureNo)) continue;
    out.push({
      lectureNo,
      code: str(r.curriculum_cd),
      section: str(r.curdetail_cd),
      name: str(r.curriculum_nm),
      year: acc.year,
      term: acc.term,
      attend: num(r.attend_cnt),
      late: num(r.tardiness_cnt),
      early: num(r.early_leave_cnt),
      absent: num(r.absence_cnt),
      weeks: null,
    });
  }
  return out;
}

/** 주차별 응답 → 내 그 과목 기록만, 필요한 값만, 주차·차시 순 */
export function parseWeekRows(data: any, studentNo: string, lectureNo: string): ClassAttendanceWeek[] {
  const rows: any[] = Array.isArray(data?.data) ? data.data : [];
  assertMine(rows, studentNo);
  return rows
    .filter(r => str(r?.lecture_no) === lectureNo)
    .map(
      (r): ClassAttendanceWeek => ({
        week: num(r.lecture_week),
        cls: num(r.class_no),
        date: str(r.lecture_date),
        start: str(r.start_time),
        end: str(r.end_time),
        room: str(r.room_nm),
        // 사이트 화면과 같게: 휴강 수업(lecture_type 3)은 출결 칸이 비어 있어도 휴강
        status: str(r.lecture_type) === '3' ? 'cancel' : r.attend_type == null || ['', '0'].includes(str(r.attend_type)) ? null : STATUS[str(r.attend_type)] || 'other',
      })
    )
    .sort((a, b) => a.week - b.week || a.cls - b.cls);
}

/** 과목별: 2026-12-12 Chrome에서 내 과목만 오는 것을 확인한 모양 그대로 */
export function lectureQuery(acc: UcheckAccount) {
  return {
    sel: {
      items_per_page: 100,
      current_page: 1,
      search_conditions: [
        { column: 'lecture_year', keyword: String(acc.year) },
        { column: 'lecture_term', keyword: String(acc.term) },
        { column: 'student_no', keyword: acc.studentNo },
      ],
    },
    table_info: { table: 'sac_lecture_student' },
  };
}

/** 주차별: 사이트 목록 모듈(하위 목록)이 보내는 모양 그대로 */
export function weekQuery(studentNo: string, lectureNo: string) {
  return {
    sel: {
      items_per_page: 200,
      current_page: 1,
      search_conditions: [
        { table: 'sac_attend', column: 'lecture_no', keyword: lectureNo },
        { table: 'sac_attend', column: 'student_no', keyword: studentNo },
      ],
      order_bys: [
        { column: 'lecture_week', direction: 'asc' },
        { column: 'class_no', direction: 'asc' },
      ],
    },
    table_info: { table: 'sac_attend', keys: ['lecture_no', 'lecture_week', 'class_no', 'student_no'] },
  };
}

async function postJson(path: string, data: object): Promise<any> {
  const resp = await HttpClient.post({
    url: `${UCHECK_BASE}${path}`,
    headers: UcheckAuthService.headers({ 'Content-Type': 'application/json' }),
    data,
    disableRedirects: true,
  });
  if (resp.status !== 200) throw new Error(`전자출결 응답 ${resp.status}`);
  const parsed = body(resp);
  if (!parsed || !Array.isArray(parsed.data)) throw new Error('전자출결 응답을 읽지 못함');
  return parsed;
}

/**
 * 지금 볼 학기. 서버가 알려 주는 기준 학기는 계절학기 중에도 지난 정규학기라,
 * 오늘이 수업 기간인 학기가 있으면 그 학기(겹치면 나중에 시작한 쪽 = 계절학기)를 쓴다
 */
export function attendanceTermNow(acc: UcheckAccount, today: string): { year: number; term: number } {
  const cur = (acc.terms || []).filter(t => t.start <= today && today <= t.end).sort((a, b) => b.start.localeCompare(a.start))[0];
  return cur ? { year: Number(cur.year), term: Number(cur.semester) } : { year: acc.year, term: acc.term };
}

/** 주차별 기록을 한 번에 묻는 과목 수 */
const WEEK_CONCURRENCY = 4;

export interface ClassAttendanceResult {
  courses: ClassAttendance[];
  /** 기록이 있는 학기 (서버가 주지 않으면 없음) */
  terms?: AttendanceTerm[];
}

/** 한 학기 과목별 횟수 + 주차별 기록 (term이 없으면 지금 학기). 주차별이 실패한 과목은 weeks = null. expectedStudentNo는 종합정보 로그인의 학번 */
export async function fetchClassAttendance(expectedStudentNo: string, today: string, term?: TermRef): Promise<ClassAttendanceResult> {
  const account = await UcheckAuthService.ensureSession(expectedStudentNo);
  const acc: UcheckAccount = {
    ...account,
    ...(term ? { year: Number(term.year), term: Number(term.semester) } : attendanceTermNow(account, today)),
  };
  const courses = parseLectureRows(await postJson('/lecture/lecture/student/page/select.json', lectureQuery(acc)), acc);
  let weekFailures = 0;
  let unfiltered = false;
  const loadWeeks = async (c: ClassAttendance) => {
    if (unfiltered) return;
    try {
      c.weeks = parseWeekRows(await postJson('/attend/attend/lecture/student/page/select.json', weekQuery(acc.studentNo, c.lectureNo)), acc.studentNo, c.lectureNo);
    } catch (e) {
      if (e instanceof UcheckUnfilteredError) {
        unfiltered = true;
        throw e;
      }
      weekFailures++;
    }
  };
  // 걸러지지 않은 응답이면 같은 요청을 다른 과목에 반복하지 않고 전체를 실패로: 첫 과목으로 확인한 뒤 나머지를 묶어서
  const [head, ...rest] = courses;
  if (head) await loadWeeks(head);
  const limit = createLimiter(WEEK_CONCURRENCY);
  await Promise.all(rest.map(c => limit(() => loadWeeks(c))));
  debugLog('ucheck', `전자출결 ${courses.length}과목 받음`, weekFailures ? { weekFailures } : undefined);
  return { courses, terms: account.terms };
}
