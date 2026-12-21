import { LectureItem } from '../types';
import { parseLectureDeadline } from '../services/lmsScraper';

/**
 * 온라인 강의 출석 요약 (9b-1). 요청을 더 하지 않고 동기화 때 받은 LMS 할 일 목록(`to_do_type=all`)으로만 센다.
 * - 들음: 진도 100% (LMS가 '출석'으로 보는 기준. 늦게 들은 것도 목록에선 구분되지 않음)
 * - 놓침: 종료시한이 지났는데 100%가 아님
 * - 남음: 종료시한 전이고 100%가 아님 (아직 열리지 않은 강의도 여기에 들어감: 목록에 시작일이 없음)
 * 실제 출석 인정(교수 출석부·출석 인정 기간)과는 다를 수 있다.
 */
export interface LectureAttendance {
  total: number;
  attended: number;
  missed: number;
  remaining: number;
  /** 종료시한이 지난 강의 중 다 들은 비율(0~100, 내림: 놓친 게 있으면 100이 되지 않게). 지난 강의가 없으면 null */
  rate: number | null;
}

export function lectureAttendance(lectures: LectureItem[], nowMs: number = Date.now()): LectureAttendance {
  let attended = 0;
  let missed = 0;
  let remaining = 0;
  let due = 0;
  let dueAttended = 0;
  for (const l of lectures) {
    const end = parseLectureDeadline(l.periodStr);
    const past = Number.isFinite(end) && end <= nowMs;
    if (past) due++;
    if (l.isAttended) {
      attended++;
      if (past) dueAttended++;
    } else if (past) missed++;
    else remaining++;
  }
  return {
    total: lectures.length,
    attended,
    missed,
    remaining,
    rate: due > 0 ? Math.floor((dueAttended / due) * 100) : null,
  };
}
