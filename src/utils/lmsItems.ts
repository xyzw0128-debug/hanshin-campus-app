import { AssignmentItem, LectureItem, HomepageData } from '../types';
import { parseLectureDeadline, stripLectureProgress } from '../services/lmsScraper';
import type { ReminderItem } from '../services/backgroundSync';
import { upcomingScheduleDeadlines, scheduleDeadlineMs } from '../services/homepageScraper';

/** 진행 중인 과제·퀴즈: 미제출이면서 마감이 지나지 않았거나 마감일이 없는 항목 */
export function isActiveAssignment(a: AssignmentItem, nowMs: number = Date.now()): boolean {
  if (a.isSubmitted) return false;
  if (!a.deadlineDate) return true;
  return new Date(a.deadlineDate).getTime() > nowMs;
}

/** 진행 중인 온라인 강의: 미수강이면서 학습 기간이 끝나지 않은 항목 */
export function isActiveLecture(l: LectureItem, nowMs: number = Date.now()): boolean {
  if (l.isAttended) return false;
  return parseLectureDeadline(l.periodStr) > nowMs;
}

/** 할 일 순서: 마감 전(0) → 마감 지남(1) → 끝냄(2). 마감이 없는 항목(Infinity)은 마감 전 */
export const dueRank = (done: boolean, ms: number, nowMs: number): 0 | 1 | 2 => (done ? 2 : ms <= nowMs ? 1 : 0);

/** dueRank 순. 같은 묶음에서 마감 전은 마감 빠른 순, 지난 것과 끝낸 것은 최근 순. 마감이 없으면 늘 묶음의 맨 뒤 */
export function compareDue(x: { done: boolean; ms: number }, y: { done: boolean; ms: number }, nowMs: number): number {
  const rx = dueRank(x.done, x.ms, nowMs);
  const ry = dueRank(y.done, y.ms, nowMs);
  if (rx !== ry) return rx - ry;
  const noX = !Number.isFinite(x.ms);
  const noY = !Number.isFinite(y.ms);
  if (noX || noY) return Number(noX) - Number(noY);
  if (x.ms === y.ms) return 0;
  return (x.ms < y.ms ? -1 : 1) * (rx === 0 ? 1 : -1);
}

export function isQuizItem(a: AssignmentItem): boolean {
  return a.title.startsWith('[퀴즈]') || a.title.startsWith('[시험]');
}

/**
 * 마감 알림 대상: 미제출 과제·퀴즈와 미수강 온라인 강의 중 마감이 남은 것
 * (백그라운드 워커는 완료 목록에 오른 항목을 빼고, 새로 본 항목을 더한다)
 */
export function buildReminderItems(
  assignments: AssignmentItem[],
  lectures: LectureItem[],
  nowMs: number = Date.now()
): ReminderItem[] {
  const items: ReminderItem[] = [];
  for (const a of assignments) {
    const ms = a.deadlineDate ? new Date(a.deadlineDate).getTime() : NaN;
    if (a.isSubmitted || isNaN(ms) || ms <= nowMs) continue;
    items.push({
      id: a.id,
      kind: isQuizItem(a) ? 'quiz' : 'assignment',
      courseNm: a.courseNm,
      title: a.title,
      deadlineStr: a.deadlineStr,
      deadlineMs: ms,
    });
  }
  for (const l of lectures) {
    const ms = parseLectureDeadline(l.periodStr);
    if (l.isAttended || ms === Infinity || ms <= nowMs) continue;
    items.push({
      id: l.id,
      kind: 'lecture',
      courseNm: l.courseNm,
      title: stripLectureProgress(l.title),
      deadlineStr: l.periodStr,
      deadlineMs: ms,
    });
  }
  return items;
}

/** 학사일정 마감 알림 (신청·등록·납부 기간의 종료일 18:00 기준). ID는 LMS 항목과 겹치지 않게 접두어를 붙임 */
export function buildScheduleReminderItems(homepage: HomepageData | undefined, nowMs: number = Date.now()): ReminderItem[] {
  return upcomingScheduleDeadlines(homepage, nowMs).map(e => ({
    id: `hp_schedule_${e.id}`,
    kind: 'schedule' as const,
    courseNm: '', // 위젯에 "[학사] 제목"으로 보이도록 비워 둠
    title: e.title,
    deadlineStr: e.rawDate,
    deadlineMs: scheduleDeadlineMs(e),
  }));
}
