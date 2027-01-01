import type { AcademicEvent, ApplicationPeriod } from '../types';
import type { ReminderItem } from '../services/backgroundSync';
import type { NexacroResult } from '../services/nexacroClient';

/**
 * 종합정보 신청·조회 기간 (cs.main selectSchedule) 해석과 알림 판단.
 *
 * 조회는 학사 새로 고침에 연결됨(화면 개편 4단계, 소식 > 일정에 표시). 알림은 학생마다 해당 일정
 * (생활관·복수전공·장학 등)이 달라서 어떤 일정을 누구에게 알릴지 정한 뒤 연결한다. 연결할 때는
 *   - 마감 알림: buildPeriodReminderItems() → rc_event.alert_on 물질화(db/repos/events.ts)에 쓰임
 *   - 시작 알림: findNewlyOpenedPeriods() → 알린 id를 저장
 *
 * 2026-11-26 실제 응답 388건 기준 특징:
 *   - 오늘 이후 끝나는 일정은 54건뿐, 나머지 334건은 지난 학기(2025-1학기~) 기록
 *   - 대상(WORK_GB): IS 학부생 228, IG 대학원생 49, IP 교수 37, 빈칸 38, UL 25, …
 *   - 종료일 오타: 20261226 ~ 20260102 처럼 해를 잘못 적은 행이 있음 → 종료 해를 고침
 *   - 상시 메뉴: 종료일 2202·2203년 → always
 *   - 학기 전체(개강~2월 말)에 걸친 결과조회·신청 기간이 많아 알림에서는 60일 넘는 기간을 뺌
 */

const ALWAYS_AFTER = '2100-01-01';
/** 알림 대상 최대 기간. 이보다 길면 학기 내내 열려 있는 메뉴(결과조회·자퇴 신청 등)라 알릴 의미가 적음 */
export const MAX_ALERT_PERIOD_DAYS = 60;

/** 학부생에게 해당하지 않는 대상 (대학원생·교수·조교·학사 기준일) */
const EXCLUDED_TARGETS = new Set(['IG', 'IP', 'IA', 'US', 'UL', 'UR']);
const EXCLUDED_GROUP_RE = /교수|조교|대학원/;
/** 대상이 빈칸인 교수·행정용 일정 (예: "학부-강의평가총괄표(하위10%공개)", "학부-교과목(CQI)기간") */
const EXCLUDED_NAME_RE = /^학부-|총괄표|CQI|입력|출력/;

/** 마감 알림: 학생이 기한 안에 해야 하는 일. 결과조회·납부조회는 보기만 하는 메뉴라 뺌 */
const DEADLINE_NAME_RE = /신청|이의|평가|납부/;
const VIEW_ONLY_NAME_RE = /결과|조회/;
/** 시작 알림: 신청이 열리거나 결과를 볼 수 있게 된 것 */
const OPEN_NAME_RE = /신청|결과|조회|평가|합격|납부|이의/;

/** 열림 알림을 카테고리 설정만으로 보내는 이름 (그 밖은 일정 상세에서 직접 켠 것만) */
export const isOpenAlertName = (name: string) => OPEN_NAME_RE.test(name || '');

const toIso = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

/**
 * 종료일이 시작일보다 앞서면 해를 고친다: 같은 해로 바꿔 보고, 그래도 앞서면 다음 해
 * (예: 20261226 ~ 20260102 → 2027-01-02, 20261223 ~ 20260112 → 2027-01-12)
 */
export function fixEndDate(from: string, to: string): { endDate: string; fixed: boolean } {
  if (to >= from) return { endDate: to, fixed: false };
  const y = Number(from.slice(0, 4));
  let cand = `${y}${to.slice(4)}`;
  if (cand < from) cand = `${y + 1}${to.slice(4)}`;
  return { endDate: cand, fixed: true };
}

const clean = (v: unknown) =>
  String(v ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();

/** 응답 → 기간 목록. 데이터셋 이름 대신 SCHE_GBNM 열이 있는 데이터셋을 찾는다 */
export function parseApplicationPeriods(result: NexacroResult): ApplicationPeriod[] {
  const rows = Object.values(result?.datasets || {}).find(r => r.length > 0 && 'SCHE_GBNM' in r[0]) || [];
  const out: ApplicationPeriod[] = [];
  for (const r of rows) {
    const from = clean(r.FRDT).replace(/\D/g, '');
    const to = clean(r.TODT).replace(/\D/g, '');
    if (from.length !== 8 || to.length !== 8) continue;
    const full = clean(r.SCHE_GBNM);
    const m = full.match(/^\[([^\]]*)\]\s*(.*)$/);
    const group = m ? m[1].trim() : '';
    const name = (m ? m[2] : full).trim();
    if (!name) continue;
    const { endDate, fixed } = fixEndDate(from, to);
    const code = clean(r.SCHE_GBCD);
    const year = clean(r.YEAR);
    const semester = clean(r.SMST);
    out.push({
      id: `${code}_${year}_${semester}_${from}`,
      code,
      name,
      group,
      target: clean(r.WORK_GB),
      year,
      semester,
      startDate: toIso(from),
      endDate: toIso(endDate),
      menuCd: clean(r.SCHE_MENU_CD),
      always: toIso(endDate) >= ALWAYS_AFTER,
      endDateFixed: fixed,
    });
  }
  return out;
}

/** 학부생 대상 일정만 (대상 코드 IS, 또는 대상이 비어 있고 교수·대학원·행정용이 아닌 것) */
export function filterStudentPeriods(periods: ApplicationPeriod[]): ApplicationPeriod[] {
  return periods.filter(
    p => !EXCLUDED_TARGETS.has(p.target) && !EXCLUDED_GROUP_RE.test(p.group + p.name) && !EXCLUDED_NAME_RE.test(p.name)
  );
}

/** `[수업]` 기간 중 수강신청·변경·취소 일정 (대상 UL). 일정 목록에는 넣지 않고 수강신청 안내와 자동 조회 시기에만 씀 */
export function filterRegistrationPeriods(periods: ApplicationPeriod[]): ApplicationPeriod[] {
  return periods.filter(p => p.target === 'UL' && /수강\s*(신청|취소|변경|정정)|폐강/.test(p.name) && !EXCLUDED_GROUP_RE.test(p.group + p.name));
}

const dayMs = 24 * 60 * 60 * 1000;
const parseLocal = (iso: string, h = 0, min = 0) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, h, min).getTime();
};

export function periodDays(p: ApplicationPeriod): number {
  return Math.round((parseLocal(p.endDate) - parseLocal(p.startDate)) / dayMs) + 1;
}

/** 마감 시각: 시간 정보가 없어서 홈페이지 학사일정과 같이 종료일 18:00 */
export function periodDeadlineMs(p: ApplicationPeriod): number {
  return parseLocal(p.endDate, 18);
}

export const isShortPeriod = (p: ApplicationPeriod) => !p.always && periodDays(p) <= MAX_ALERT_PERIOD_DAYS;

/** 글자 두 개씩 묶어 겹치는 비율 (공백·괄호·'기간' 같은 흔한 말은 빼고) */
function similarity(a: string, b: string): number {
  const norm = (s: string) => s.replace(/\([^)]*\)|기간|및|[\s·,\-_/]/g, '');
  const grams = (s: string) => {
    const t = norm(s);
    const g = new Set<string>();
    for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2));
    return g;
  };
  const A = grams(a);
  const B = grams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let hit = 0;
  for (const g of A) if (B.has(g)) hit++;
  return hit / Math.min(A.size, B.size);
}

/** 홈페이지 학사일정에 같은 날 끝나는 비슷한 일정이 있는지 (예: 성적이의신청(학부) ↔ 성적조회·이의신청 및 정정기간) */
export function duplicatesHomepageEvent(p: ApplicationPeriod, events: AcademicEvent[]): boolean {
  return !!matchingHomepageEvent(p, events);
}

/** 겹치는 홈페이지 학사일정 (화면에는 그쪽 hp_schedule_ 항목만 보이므로 알림 id·개별 설정도 그쪽을 씀) */
export function matchingHomepageEvent(p: ApplicationPeriod, events: AcademicEvent[]): AcademicEvent | undefined {
  return events.find(e => e.endDate === p.endDate && similarity(p.name, e.title) >= 0.4);
}

/**
 * 마감 알림 (kind schedule): 학부생 일정 중 신청·이의·평가·납부, 60일 이하, 마감 전.
 * 홈페이지 학사일정과 겹치는 것은 뺀다(홈페이지 쪽이 이미 알림)
 */
export function buildPeriodReminderItems(
  periods: ApplicationPeriod[] | undefined,
  nowMs: number = Date.now(),
  homepageEvents: AcademicEvent[] = []
): ReminderItem[] {
  const seen = new Set<string>();
  const out: ReminderItem[] = [];
  for (const p of filterStudentPeriods(periods || [])) {
    if (!DEADLINE_NAME_RE.test(p.name) || VIEW_ONLY_NAME_RE.test(p.name) || !isShortPeriod(p)) continue;
    const deadline = periodDeadlineMs(p);
    if (deadline <= nowMs) continue;
    const key = `${p.name}|${p.endDate}`;
    if (seen.has(key) || duplicatesHomepageEvent(p, homepageEvents)) continue;
    seen.add(key);
    out.push({
      id: `hs_period_${p.id}`,
      kind: 'schedule',
      courseNm: '',
      title: p.name,
      deadlineStr: `${p.startDate.slice(5).replace('-', '.')} ~ ${p.endDate.slice(5).replace('-', '.')}`,
      deadlineMs: deadline,
    });
  }
  return out.sort((a, b) => a.deadlineMs - b.deadlineMs);
}

/**
 * 시작 알림 대상: 지금 열려 있는(시작일 ≤ 오늘, 마감 전) 학부생 신청·결과조회·납부 일정 중 아직 알리지 않은 것.
 * anyName이면 이름과 관계없이 (일정 상세에서 직접 켠 것을 고르려고)
 * 처음 연결할 때 이미 열려 있던 일정이 한꺼번에 알려지지 않도록, 호출하는 쪽에서 첫 회에는 id만 저장할 것
 */
export function findNewlyOpenedPeriods(
  periods: ApplicationPeriod[] | undefined,
  notifiedIds: Iterable<string>,
  nowMs: number = Date.now(),
  anyName = false
): ApplicationPeriod[] {
  const notified = new Set(notifiedIds);
  const seen = new Set<string>();
  return filterStudentPeriods(periods || []).filter(p => {
    if ((!anyName && !OPEN_NAME_RE.test(p.name)) || !isShortPeriod(p) || notified.has(p.id)) return false;
    // 끝은 마감 시각(종료일 18:00)까지: 그 뒤엔 일정 상세가 '지난 일정'으로 보여 알림을 눌러도 할 게 없음
    if (parseLocal(p.startDate) > nowMs || periodDeadlineMs(p) < nowMs) return false;
    const key = `${p.name}|${p.startDate}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
