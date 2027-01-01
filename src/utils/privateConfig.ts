import type { UserConfig } from '../types';

/** 공개 학사일정(hp_schedule_*) 알림 오버라이드만 남기고 개인 일정(hs_period_*, er_*) 제거 (M-2) */
export function publicScheduleAlertOverrides(
  overrides: Record<string, boolean> | undefined
): Record<string, boolean> | undefined {
  if (!overrides) return undefined;
  const kept = Object.fromEntries(Object.entries(overrides).filter(([k]) => k.startsWith('hp_schedule_')));
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/** 로그아웃·타 계정 전환 시 이전 계정의 학과 자동 추적·과목 색·개인 일정 알림·학적 특이사항 설정을 제거 (M-2) */
export function stripPrivateConfig(cfg: UserConfig, clearUserId: boolean): UserConfig {
  // 자동으로 켠 게시판은 여러 개일 수 있음 (쉼표로 이어 저장, deptSourcesToEnable)
  const autoDepts = new Set((cfg.schoolDeptAuto || '').split(',').filter(Boolean));
  const dropDept = (list: string[] | undefined) => list?.filter(id => !autoDepts.has(id));
  return {
    ...cfg,
    userId: clearUserId ? '' : cfg.userId,
    schoolDeptAuto: undefined,
    schoolBoardAlerts: dropDept(cfg.schoolBoardAlerts),
    schoolBoardSubscribed: dropDept(cfg.schoolBoardSubscribed),
    courseColorOverrides: undefined,
    scheduleAlertOverrides: publicScheduleAlertOverrides(cfg.scheduleAlertOverrides),
    foreignStudent: undefined,
    disabledStudent: undefined,
  };
}
