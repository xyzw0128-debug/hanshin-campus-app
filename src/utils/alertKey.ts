// 일정 알림 키 규약 (순수 함수, DB·사용자 상태를 모름). docs/db-redesign.md 6절 "키 규약"
// 화면·알림의 일정 id(ScheduleItem.id, ReminderItem.id, UserConfig.scheduleAlertOverrides의 키)와
// us_alert_override·rc_event·v_agenda의 (src_kind, src_id)를 1:1로 바꾼다.
//   hp_schedule_<id> ↔ ('hp_schedule', <id>)   홈페이지 학사일정
//   hs_period_<id>   ↔ ('hs_period', <id>)     종합정보 신청 기간
//   er_<id>          ↔ ('eroom', <id>)         이룸 교내비교과
//   그 밖(접두사 없음) ↔ ('schedule', <id 전체>)  알 수 없는 형식도 잃지 않고 되돌릴 수 있게
// src_kind 'todo'는 v_agenda의 할 일(rc_todo.item_id) 전용이라 일정 id로 바꾸지 않는다.
// 동기화 코드(src/sync/**)도 rc_event 키를 만들 때 써야 해서 db/repos/userState 밖(여기)에 둔다. userState가 다시 내보낸다.

export const SCHEDULE_ALERT_KINDS = [
  { kind: 'hp_schedule', prefix: 'hp_schedule_' },
  { kind: 'hs_period', prefix: 'hs_period_' },
  { kind: 'eroom', prefix: 'er_' },
] as const;
export const UNKNOWN_SCHEDULE_KIND = 'schedule';
export const TODO_ALERT_KIND = 'todo';

export interface AlertKey {
  srcKind: string;
  srcId: string;
}

export function scheduleAlertKey(scheduleId: string): AlertKey {
  const id = String(scheduleId ?? '');
  for (const { kind, prefix } of SCHEDULE_ALERT_KINDS) {
    if (id.startsWith(prefix) && id.length > prefix.length) return { srcKind: kind, srcId: id.slice(prefix.length) };
  }
  return { srcKind: UNKNOWN_SCHEDULE_KIND, srcId: id };
}

/** (src_kind, src_id) → 일정 id. 일정이 아닌 종류(todo 등)는 null */
export function scheduleIdFromAlertKey(srcKind: string, srcId: string): string | null {
  const known = SCHEDULE_ALERT_KINDS.find(k => k.kind === srcKind);
  if (known) return `${known.prefix}${srcId}`;
  if (srcKind === UNKNOWN_SCHEDULE_KIND) return srcId;
  return null;
}
