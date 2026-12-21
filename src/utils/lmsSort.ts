// LMS 목록 정렬 규칙. 동기화 직후(useLmsSync)와 DB에서 되살릴 때(readLmsSnapshot)가 같은 함수를 쓴다.
import type { AssignmentItem, LectureItem, NoticeItem } from '../types';
import { parseLectureDeadline } from '../services/lmsScraper';
import { parseNoticeDate } from './date';

/** 과제·퀴즈: 미제출 우선 + 마감 전인 것을 마감 빠른 순, 지난 것은 최근에 지난 순, 마감 없는 것은 뒤로 */
export function sortAssignments(list: AssignmentItem[], nowMs: number): AssignmentItem[] {
  return list.sort((a, b) => {
    if (a.isSubmitted !== b.isSubmitted) return a.isSubmitted ? 1 : -1;
    if (a.deadlineDate && b.deadlineDate) {
      const aTime = new Date(a.deadlineDate).getTime();
      const bTime = new Date(b.deadlineDate).getTime();
      const aExpired = aTime < nowMs;
      const bExpired = bTime < nowMs;
      if (aExpired !== bExpired) return aExpired ? 1 : -1;
      return aExpired ? bTime - aTime : aTime - bTime;
    }
    if (!a.deadlineDate && !b.deadlineDate) return 0;
    return a.deadlineDate ? -1 : 1;
  });
}

/** 온라인 강의: 미수강 우선 + 학습 기간이 남은 강의를 마감 빠른 순, 지난 강의는 최근에 끝난 순 */
export function sortLectures(list: LectureItem[], nowMs: number): LectureItem[] {
  return list.sort((a, b) => {
    if (a.isAttended !== b.isAttended) return a.isAttended ? 1 : -1;
    const aDeadline = parseLectureDeadline(a.periodStr);
    const bDeadline = parseLectureDeadline(b.periodStr);
    const aHas = aDeadline !== Infinity;
    const bHas = bDeadline !== Infinity;
    if (aHas && bHas) {
      const aExpired = aDeadline < nowMs;
      const bExpired = bDeadline < nowMs;
      if (aExpired !== bExpired) return aExpired ? 1 : -1;
      return aExpired ? bDeadline - aDeadline : aDeadline - bDeadline;
    }
    if (aHas !== bHas) return aHas ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
}

/** 공지: 등록일 최신순 */
export function sortNotices(list: NoticeItem[]): NoticeItem[] {
  return list.sort((a, b) => parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr));
}
