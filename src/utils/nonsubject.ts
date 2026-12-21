import type { AppStateData, NonsubjectProgram } from '../types';

export const EROOM_BASE = 'https://result.hs.ac.kr';
/** 교내비교과 상세 (이룸 로그인 필요) */
export const programDetailUrl = (id: string) =>
  `${EROOM_BASE}/ptfol/imng/icmpNsbjtPgm/findIcmpNsbjtPgmInfo.do?encSddpbSeq=${encodeURIComponent(id)}`;

/**
 * 이룸 교내비교과 중 내가 신청할 수 있는 것 (9c, 2026-12-12 사용자 결정: 학교 일정에는 신청할 수 있는 것만).
 *
 * 신청대상 칸은 띄어쓰기로 이어진 조직 이름 목록이다 (12-12 2026년 80개: '한신대학교' 58, '학부' 9,
 * 그 밖에 "철학 철학과 인문융합대학", "재활학과 재활상담학과 재활학 재활상담학" 같은 학과·전공·단과대학 묶음).
 * - '한신대학교'가 있거나 '학부'만 있으면 모두
 * - 그 밖에는 내 학과·전공 이름(학적, LMS 프로필)과 같은 이름이 있을 때만. '과'·'부'·'전공' 끝말은 떼고 비교
 *   ("철학과" = "철학"). 비슷한 이름("사회학" ↔ "사회복지학")은 같지 않음
 * - 내 학과를 모르면 학과 한정 프로그램은 보이지 않음
 */
/** "YYYY-MM-DD HH:MM" → 기기 현지 시각 ms ("…12.21 00:00" 마감은 21일이 시작되는 자정) */
export function programTimeMs(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(s || '');
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
}

const norm = (s: string) => s.replace(/\s+/g, '').replace(/(전공|과|부)$/, '');

export function isProgramForMe(p: NonsubjectProgram, myNames: Array<string | undefined>): boolean {
  const tokens = (p.target || '').split(/\s+/).filter(Boolean);
  // 대상 칸을 못 읽었으면(빈 칸) 신청할 수 있는지 모르므로 숨김
  if (tokens.length === 0) return false;
  if (tokens.includes('한신대학교')) return true;
  const named = tokens.filter(t => t !== '학부');
  if (named.length === 0) return true;
  const mine = new Set(myNames.filter((n): n is string => !!n && !!n.trim()).map(norm).filter(Boolean));
  return named.some(t => mine.has(norm(t)));
}

/** 신청 마감 전이고 나에게 해당하는 것 */
export function myOpenPrograms(programs: NonsubjectProgram[] | undefined, myNames: Array<string | undefined>, nowMs: number): NonsubjectProgram[] {
  return (programs || []).filter(p => programTimeMs(p.applyEnd) > nowMs && isProgramForMe(p, myNames));
}

/**
 * 새 비교과 알림 대상: 아직 본 적 없는 프로그램. seen이 없으면(처음 받음) 알리지 않고 기록만 하도록 빈 목록.
 * 돌려주는 seen은 이번에 본 것까지 더해 뒤에서 500개만
 */
export function findNewPrograms(
  mine: NonsubjectProgram[],
  seen: string[] | undefined
): { fresh: NonsubjectProgram[]; seen: string[] } {
  const before = new Set(seen || []);
  const fresh = seen ? mine.filter(p => !before.has(p.id)) : [];
  // 지금 보이는 것은 뒤로 옮겨 오래 열려 있어도 500개 밖으로 밀려나 다시 알리지 않게
  const current = new Set(mine.map(p => p.id));
  return { fresh, seen: [...(seen || []).filter(id => !current.has(id)), ...current].slice(-500) };
}

/** "2026-12-21 00:00" → "12.21 00:00" */
export const shortProgramTime = (s: string) => (s ? `${s.slice(5, 7)}.${s.slice(8, 10)} ${s.slice(11)}` : '');

/**
 * 마감 표시용: 자정(00:00) 마감은 전날 24:00으로 ("12.21 00:00 마감"이면 21일 낮에도 되는 것처럼 읽힘).
 * 목록(…20일까지)·상세·알림이 같은 날짜를 말하게
 */
export function displayEnd(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2}) 00:00$/.exec(s || '');
  if (!m) return s;
  const d = new Date(+m[1], +m[2] - 1, +m[3] - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} 24:00`;
}

/** 저장된 상태에서 학교 일정·알림에 넣을 비교과 (학적 학과·전공, LMS 프로필 학과 기준) */
export function schedulePrograms(st: Pick<AppStateData, 'academicData' | 'profile'> | undefined, nowMs: number = Date.now()): NonsubjectProgram[] {
  const rec = st?.academicData?.studentRecord;
  return myOpenPrograms(st?.academicData?.nonsubject?.programs, [rec?.dept, rec?.major, st?.profile?.dept], nowMs);
}
