import type { AppStateData, UserConfig } from '../types';

/** 공개 학사일정(hp_schedule_*) 알림 오버라이드만 남기고 개인 일정(hs_period_*, er_*) 제거 (M-2) */
export function publicScheduleAlertOverrides(
  overrides: Record<string, boolean> | undefined
): Record<string, boolean> | undefined {
  if (!overrides) return undefined;
  const kept = Object.fromEntries(Object.entries(overrides).filter(([k]) => k.startsWith('hp_schedule_')));
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/** 학적으로 자동으로 켠 학과 게시판 id. 여러 개일 수 있음 (쉼표로 이어 저장, deptSourcesToEnable) */
const autoDeptIds = (cfg: Pick<UserConfig, 'schoolDeptAuto'>) => new Set((cfg.schoolDeptAuto || '').split(',').filter(Boolean));

/** 로그아웃·타 계정 전환 시 남길 학교 소식: 자동으로 켠 학과 게시판의 글·기준 번호·읽음 기록을 뺌 */
export function stripPrivateSchool(
  cfg: Pick<UserConfig, 'schoolDeptAuto'>,
  st: Pick<AppStateData, 'homepage' | 'schoolReads'>
): Pick<AppStateData, 'homepage' | 'schoolReads'> {
  const autoDepts = autoDeptIds(cfg);
  if (autoDepts.size === 0) return { homepage: st.homepage, schoolReads: st.schoolReads };
  const drop = <T,>(rec: Record<string, T> | undefined, idOf = (k: string) => k) =>
    rec && (Object.fromEntries(Object.entries(rec).filter(([k]) => !autoDepts.has(idOf(k)))) as Record<string, T>);
  const hp = st.homepage;
  return {
    homepage: hp && {
      ...hp,
      notices: drop(hp.notices) || {},
      lastSeenArtclNo: drop(hp.lastSeenArtclNo) || {},
      ...(hp.readBaseline ? { readBaseline: drop(hp.readBaseline) } : {}),
    },
    // 키는 `${boardId}_${artclNo}` (schoolKey)
    schoolReads: drop(st.schoolReads, k => k.slice(0, k.lastIndexOf('_'))),
  };
}

/** 로그아웃·타 계정 전환 시 이전 계정의 학과 자동 추적·과목 색·개인 일정 알림·학적 특이사항 설정을 제거 (M-2) */
export function stripPrivateConfig(cfg: UserConfig, clearUserId: boolean): UserConfig {
  const autoDepts = autoDeptIds(cfg);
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
