/**
 * 마감 단계 판정 (docs/archive/v2-ui/design-tokens.md 3.2 "마감 단계 규칙"). 과제·퀴즈·강의·학교 일정 공통.
 * 문구(D-3, 남은 시간)는 utils/date.ts 의 deadlineStatus 가 정하고, 여기서는 그 결과를 색 단계로 바꾼다.
 * 급함 기준은 deadlineStatus 와 같은 달력 날짜 기준(오늘·내일 마감 = urgent, 3일 안 = soon)이라
 * 'D-1' 표시와 색이 어긋나지 않는다.
 */
import { deadlineStatus } from './date';

export type Urgency = 'urgent' | 'soon' | 'normal' | 'done' | 'overdue' | 'none';

export function urgencyOf(deadlineMs: number, isDone: boolean, nowMs: number = Date.now()): Urgency {
  if (isDone) return 'done';
  if (!Number.isFinite(deadlineMs)) return 'none';
  if (deadlineMs <= nowMs) return 'overdue';
  const { badgeType } = deadlineStatus(deadlineMs, false, new Date(nowMs));
  return badgeType === 'urgent' ? 'urgent' : badgeType === 'warning' ? 'soon' : 'normal';
}

/** 남은 시간 글자색 */
export const URGENCY_TEXT: Record<Urgency, string> = {
  urgent: 'text-urgent font-bold',
  soon: 'text-soon font-bold',
  normal: 'text-on-surface-variant font-semibold',
  done: 'text-done font-semibold',
  overdue: 'text-urgent font-semibold',
  none: 'text-on-surface-muted',
};

/** D-day 꼬리표: 화면의 강한 요소는 24시간 안(urgent)만 채운 색, 나머지는 차분하게 */
export const URGENCY_BADGE: Record<Urgency, string> = {
  urgent: 'bg-urgent text-on-urgent',
  soon: 'bg-soon-container text-soon',
  normal: 'bg-surface-container-high text-on-surface-variant',
  done: 'bg-surface-container-high text-on-surface-muted',
  overdue: 'bg-urgent-container text-urgent',
  none: 'bg-surface-container-high text-on-surface-muted',
};

/** 카드 테두리: urgent 는 왼쪽 강조선 */
export const URGENCY_CARD: Record<Urgency, string> = {
  urgent: 'border border-outline-variant border-l-4 border-l-urgent',
  soon: 'border border-outline-variant',
  normal: 'border border-outline-variant',
  done: 'border border-outline-variant',
  overdue: 'border border-outline-variant',
  none: 'border border-outline-variant',
};
