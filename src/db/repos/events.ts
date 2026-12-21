// 학교 일정 물질화 rc_event + v_agenda 읽기 (4단계, docs/db-redesign.md 1.6·7절)
// 홈페이지 학사일정·종합정보 신청 기간·이룸 비교과를 쓰는 시점에 한 번 해석해 rc_event 열(category·dedup_key·starts_at·due_at·
// eligible·alert_on)에 넣는다. v_agenda는 이 열을 조인·필터만 한다(SQL에 분류·날짜 해석 로직 없음).
// 해석 규칙은 지금 화면·알림 코드(utils/schedule.ts buildScheduleItems·buildScheduleAlertReminders, applicationPeriods.ts,
// nonsubject.ts, homepageScraper.scheduleDeadlineMs)를 그대로 불러 쓴다 → 화면 결과가 같다(tests/test_events_agenda.mjs).
// 이 파일은 사용자 상태(us_*)에 쓰지 않는다. 일정 하나씩 바꾼 알림(us_alert_override)은 v_agenda 조인이 우선 적용한다.
import type { AcademicEvent, ApplicationPeriod, HomepageData, NonsubjectProgram } from '../../types';
import { scheduleDeadlineMs } from '../../services/homepageScraper';
import { filterStudentPeriods, isOpenAlertName, isShortPeriod, matchingHomepageEvent, periodDeadlineMs } from '../../utils/applicationPeriods';
import { isProgramForMe, programTimeMs } from '../../utils/nonsubject';
import {
  buildScheduleAlertReminders,
  buildScheduleItems,
  categorizeSchedule,
  periodItemId,
  SCHEDULE_CATEGORIES,
  upcomingForHome,
  type ScheduleItem,
} from '../../utils/schedule';
import { scheduleAlertKey, scheduleIdFromAlertKey } from '../../utils/alertKey';
import { raiseLastOkAt, type CacheTx } from '../cacheTx';
import type { AccountScope, LocalDbClient, SqlValue } from '../types';

/** sync_state.source 와 rc_event.scope. 입력 전체를 매번 다시 계산해 쓰므로 scope 하나로 쓸어낸다 */
export const EVENT_SOURCE = 'school_events';
export const EVENT_SCOPE = 'school_events';
/** sync_state.source: 홈페이지 학사일정을 실제로 받은 시각(HomepageData.scheduleFetchedAt). rc_event와 같은 batch에서만 쓴다 */
export const HOMEPAGE_SCHEDULE_SOURCE = 'homepage_schedule';

export interface EventMaterializeInput {
  homepage?: HomepageData;
  /** 종합정보 신청 기간 (AcademicData.applicationPeriods, 거르기 전 전체) */
  periods?: ApplicationPeriod[];
  /** 이룸 교내비교과 전체 (AcademicData.nonsubject.programs, 대상·마감으로 거르기 전) */
  programs?: NonsubjectProgram[];
  /** 비교과 대상 판단용 내 학과·전공 이름 (utils/nonsubject.ts schedulePrograms와 같은 값) */
  myNames?: Array<string | undefined>;
  /** UserConfig.scheduleAlertCategories */
  scheduleAlertCategories?: string[];
  /** fetched_at */
  nowMs: number;
}

/** meta_json 안의 화면 항목 복원 정보 (ScheduleItem에서 id·title·deadlineMs를 뺀 것) */
export type EventMetaItem = Omit<ScheduleItem, 'id' | 'title' | 'deadlineMs'>;

export interface EventMeta {
  /** buildScheduleItems 순서 (대표 행만). 복원할 때 같은 순서로 */
  ord?: number;
  item?: EventMetaItem;
  /** 마감 알림 후보(카테고리를 켜면 알림이 가는 일정, 시간 조건 제외) */
  candidate: boolean;
  /** 열림 알림 후보 (scheduleAlertCandidateIds의 열림 쪽) */
  openCandidate?: boolean;
  /** eligible = 0 인 까닭 */
  reason?: 'dup_homepage' | 'bad_date' | 'not_for_me';
  /** hp_schedule 행만: HomepageData.schedules를 그대로 되돌리기 위한 원본 (readHomepageSchedules) */
  schedules?: ScheduleOrigin[];
}

/** 학사일정 원본이 어느 연도 목록의 몇 번째였는지. 해가 걸친 일정은 두 연도 목록에 함께 나와 등장마다 하나씩 남긴다 */
export interface ScheduleOrigin {
  scheduleYear: string;
  ord: number;
  scheduleEvent: AcademicEvent;
}

export interface EventRow {
  src_kind: string;
  src_id: string;
  title: string;
  category: string | null;
  dedup_key: string | null;
  starts_at: number | null;
  due_at: number | null;
  eligible: 0 | 1;
  alert_on: 0 | 1;
  meta_json: string;
}

const finiteOrNull = (ms: number): number | null => (typeof ms === 'number' && Number.isFinite(ms) ? ms : null);

const localDayStart = (iso: string): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : NaN;
};

const ALL_CATEGORIES: string[] = SCHEDULE_CATEGORIES.map(c => c.id);

/** 물질화 alert_on 규칙: 마감 알림 후보이고 그 카테고리를 켰을 때만 (isScheduleAlertOn에서 개별 설정을 뺀 것) */
export function eventAlertOn(candidate: boolean, category: string | null | undefined, categories: string[] | undefined): 0 | 1 {
  return candidate && !!category && (categories || []).includes(category) ? 1 : 0;
}

/** 비교과 중 일정 목록에 넣을 수 있는 것 (나에게 해당 + 마감 시각을 읽을 수 있음). 마감 지남은 읽을 때 due_at으로 거른다 */
export function eligiblePrograms(programs: NonsubjectProgram[] | undefined, myNames: Array<string | undefined> | undefined): NonsubjectProgram[] {
  return (programs || []).filter(p => Number.isFinite(programTimeMs(p.applyEnd)) && isProgramForMe(p, myNames || []));
}

/**
 * 입력 → rc_event 행 (결정적, 시각과 무관: nowMs는 fetched_at에만 씀).
 * - 대표 행(eligible 1) = buildScheduleItems(학사일정, 신청 기간, 나에게 해당하는 비교과)와 같은 항목·같은 순서
 * - eligible 0: 홈페이지 일정과 겹쳐 빠진 신청 기간(dedup_key = 그 홈페이지 일정 id), 날짜를 못 읽는 항목, 대상 아닌 비교과
 * - (src_kind, src_id) = scheduleAlertKey(ScheduleItem.id) → us_alert_override와 그대로 조인
 * - 비교과의 '마감 전' 조건과 알림의 '마감 전' 조건은 시간에 따라 바뀌므로 저장하지 않고 읽을 때 due_at > now로 본다
 */
export function materializeEvents(input: EventMaterializeInput): EventRow[] {
  const { homepage, periods, programs, myNames, scheduleAlertCategories } = input;
  const mine = eligiblePrograms(programs, myNames);
  const items = buildScheduleItems(homepage, periods, mine);
  // 마감 알림 후보: 모든 카테고리를 켜고 시간 조건 없이(-Infinity) 본 알림 목록
  const candidateIds = new Set(buildScheduleAlertReminders(homepage, periods, { scheduleAlertCategories: ALL_CATEGORIES }, -Infinity, mine).map(r => r.id));
  const events: AcademicEvent[] = Object.values(homepage?.schedules || {}).flat();
  const openIds = new Set<string>();
  for (const p of filterStudentPeriods(periods || [])) {
    if (isOpenAlertName(p.name) && isShortPeriod(p)) openIds.add(periodItemId(p, events));
  }

  const origins = new Map<string, ScheduleOrigin[]>();
  for (const [scheduleYear, list] of Object.entries(homepage?.schedules || {})) {
    (list || []).forEach((scheduleEvent, ord) => {
      const id = `hp_schedule_${scheduleEvent.id}`;
      if (!origins.has(id)) origins.set(id, []);
      origins.get(id)!.push({ scheduleYear, ord, scheduleEvent });
    });
  }

  const out: EventRow[] = [];
  const seenKeys = new Set<string>();
  const push = (id: string, row: Omit<EventRow, 'src_kind' | 'src_id'>) => {
    const k = scheduleAlertKey(id);
    const pk = `${k.srcKind}\u0000${k.srcId}`;
    if (seenKeys.has(pk)) return;
    seenKeys.add(pk);
    out.push({ src_kind: k.srcKind, src_id: k.srcId, ...row });
  };

  // ① 대표 행
  const programById = new Map(mine.map(p => [p.id, p]));
  items.forEach((i, ord) => {
    const { id, title, deadlineMs, ...item } = i;
    const category = i.category ?? categorizeSchedule(title);
    const candidate = candidateIds.has(id);
    let startsAt: number;
    if (i.source === 'eroom') startsAt = programTimeMs(i.program?.applyStart ?? programById.get(id.slice(3))?.applyStart ?? '');
    else startsAt = localDayStart(i.startDate);
    const meta: EventMeta = { ord, item, candidate };
    if (openIds.has(id)) meta.openCandidate = true;
    if (origins.has(id)) meta.schedules = origins.get(id);
    push(id, {
      title,
      category,
      dedup_key: id,
      starts_at: finiteOrNull(startsAt),
      due_at: finiteOrNull(deadlineMs),
      eligible: 1,
      alert_on: eventAlertOn(candidate, category, scheduleAlertCategories),
      meta_json: JSON.stringify(meta),
    });
  });

  // ② 일정 목록에서 빠진 행 (eligible 0): 중복 제거 관계·대상 여부를 남겨 둔다
  for (const e of events) {
    const id = `hp_schedule_${e.id}`;
    push(id, {
      title: e.title,
      category: categorizeSchedule(e.title),
      dedup_key: id,
      starts_at: finiteOrNull(localDayStart(e.startDate)),
      due_at: finiteOrNull(scheduleDeadlineMs(e)),
      eligible: 0,
      alert_on: 0,
      meta_json: JSON.stringify({ candidate: false, reason: 'bad_date', schedules: origins.get(id) } as EventMeta),
    });
  }
  for (const p of periods || []) {
    const id = `hs_period_${p.id}`;
    const hp = matchingHomepageEvent(p, events);
    push(id, {
      title: p.name,
      category: categorizeSchedule(p.name),
      dedup_key: hp ? `hp_schedule_${hp.id}` : id,
      starts_at: finiteOrNull(localDayStart(p.startDate)),
      due_at: finiteOrNull(periodDeadlineMs(p)),
      eligible: 0,
      alert_on: 0,
      meta_json: JSON.stringify({ candidate: false, reason: hp ? 'dup_homepage' : 'bad_date' } as EventMeta),
    });
  }
  for (const p of programs || []) {
    const id = `er_${p.id}`;
    push(id, {
      title: p.title,
      category: 'nonsubject',
      dedup_key: id,
      starts_at: finiteOrNull(programTimeMs(p.applyStart)),
      due_at: finiteOrNull(programTimeMs(p.applyEnd)),
      eligible: 0,
      alert_on: 0,
      meta_json: JSON.stringify({ candidate: false, reason: programById.has(p.id) || !Number.isFinite(programTimeMs(p.applyEnd)) ? 'bad_date' : 'not_for_me' } as EventMeta),
    });
  }
  return out;
}

/** 같은 입력이면 같은 문자열 (fetched_at 제외). 변화가 없으면 다시 쓰지 않으려고 */
export function eventRowsSignature(rows: EventRow[]): string {
  return JSON.stringify(rows);
}

/** rc_event 쓰기: INSERT OR IGNORE + UPDATE 뒤 이번에 쓰지 않은 행을 쓸어낸다 */
export function writeEvents(tx: CacheTx, rows: EventRow[]): void {
  for (const r of rows) {
    const row: Record<string, SqlValue> = { ...r, scope: EVENT_SCOPE, sync_gen: tx.gen, fetched_at: tx.now };
    tx.upsert('rc_event', ['src_kind', 'src_id'], row);
  }
  tx.sweepScope('rc_event', EVENT_SCOPE);
}

/**
 * 학사일정을 받은 시각 + 받은 연도 목록. scheduleFetchedAt이 있을 때만 쓴다
 * (신청 기간·비교과만 바뀐 갱신이 학사일정을 방금 받은 것처럼 보이게 하지 않으려고).
 * content_hash에는 받은 연도를 'years:2026,2027'로 둔다: 일정이 하나도 없는 해는 rc_event 행이 없어 여기서만 알 수 있다.
 */
export function writeHomepageScheduleState(tx: CacheTx, homepage: HomepageData | undefined): void {
  const at = homepage?.scheduleFetchedAt;
  if (!at || !homepage?.schedules) return;
  tx.exec('INSERT OR IGNORE INTO sync_state (source, updated_at) VALUES (?, ?)', [HOMEPAGE_SCHEDULE_SOURCE, tx.now]);
  tx.exec('UPDATE sync_state SET sync_gen = sync_gen + 1, content_hash = ?, error_code = NULL, updated_at = ? WHERE source = ?', [
    `years:${Object.keys(homepage.schedules).join(',')}`,
    tx.now,
    HOMEPAGE_SCHEDULE_SOURCE,
  ]);
  raiseLastOkAt(tx, HOMEPAGE_SCHEDULE_SOURCE, at);
}

const HP_SCHEDULE_ROWS_SQL = "SELECT src_id, title, meta_json FROM rc_event WHERE src_kind = 'hp_schedule' ORDER BY src_id";
const HP_SCHEDULE_STATE_SQL = 'SELECT last_ok_at, content_hash FROM sync_state WHERE source = ?';

export interface HomepageScheduleSnapshot {
  schedules: Record<string, AcademicEvent[]>;
  /** 일정이 하나도 없으면 undefined: 다음 확인 때 바로 다시 받게 */
  scheduleFetchedAt?: number;
}

export async function readHomepageScheduleSnapshot(db: LocalDbClient, account: AccountScope): Promise<HomepageScheduleSnapshot> {
  const [rows, states] = await Promise.all([
    db.query<{ src_id: string; title: string; meta_json: string | null }>(account, HP_SCHEDULE_ROWS_SQL),
    db.query<{ last_ok_at: number | null; content_hash: string | null }>(account, HP_SCHEDULE_STATE_SQL, [HOMEPAGE_SCHEDULE_SOURCE]),
  ]);
  const byYear: Record<string, { ord: number; e: AcademicEvent }[]> = {};
  for (const r of rows) {
    const meta = parseEventMeta(r.meta_json);
    if (Array.isArray(meta?.schedules) && meta!.schedules.length) {
      for (const o of meta!.schedules) (byYear[o.scheduleYear] ||= []).push({ ord: Number(o.ord) || 0, e: o.scheduleEvent });
      continue;
    }
    // 원본을 남기기 전(7단계까지)에 쓴 행: 화면 항목으로 되살린다. 날짜를 못 읽던 행은 버림(다음에 받으면 채워짐)
    const item = meta?.item;
    if (!item?.startDate) continue;
    (byYear[item.startDate.slice(0, 4)] ||= []).push({
      ord: Number(meta?.ord ?? 0),
      e: { id: String(r.src_id), title: String(r.title ?? ''), startDate: item.startDate, endDate: item.endDate || item.startDate, rawDate: item.rawDate || '' },
    });
  }
  const schedules: Record<string, AcademicEvent[]> = {};
  const state = states[0];
  const hasRows = Object.keys(byYear).length > 0;
  if (hasRows) {
    for (const y of (/^years:(.*)$/.exec(state?.content_hash || '')?.[1] || '').split(',')) if (y) schedules[y] = [];
  }
  for (const [y, list] of Object.entries(byYear)) schedules[y] = list.sort((a, b) => a.ord - b.ord).map(x => x.e);
  const at = Number(state?.last_ok_at ?? 0);
  return hasRows && at > 0 ? { schedules, scheduleFetchedAt: at } : { schedules };
}

/** 연도별 학사일정(HomepageData.schedules)을 rc_event에서 그대로 되살린다 */
export async function readHomepageSchedules(db: LocalDbClient, account: AccountScope): Promise<Record<string, AcademicEvent[]>> {
  return (await readHomepageScheduleSnapshot(db, account)).schedules;
}

export function parseEventMeta(json: unknown): EventMeta | null {
  if (typeof json !== 'string' || !json) return null;
  try {
    const m = JSON.parse(json);
    return m && typeof m === 'object' ? (m as EventMeta) : null;
  } catch {
    return null;
  }
}

export interface EventAlertRow {
  src_kind: string;
  src_id: string;
  category: string | null;
  alert_on: number;
  meta_json: string | null;
}

/** 카테고리 설정이 바뀌었을 때: alert_on이 달라지는 행만 UPDATE (CacheTx에 담음). 바꾼 행 수 */
export function writeEventAlertUpdates(tx: CacheTx, rows: EventAlertRow[], categories: string[] | undefined): number {
  let n = 0;
  for (const r of rows) {
    const want = eventAlertOn(!!parseEventMeta(r.meta_json)?.candidate, r.category, categories);
    if (Number(r.alert_on) === want) continue;
    tx.exec('UPDATE rc_event SET alert_on = ? WHERE src_kind = ? AND src_id = ?', [want, r.src_kind, r.src_id]);
    n++;
  }
  return n;
}

export const EVENT_ALERT_ROWS_SQL = 'SELECT src_kind, src_id, category, alert_on, meta_json FROM rc_event';

// ---------- 읽기 (화면) ----------

/** 일정 목록(대표 행). 화면이 useLive로 구독한다 */
export const SCHEDULE_EVENTS_SQL = 'SELECT src_kind, src_id, title, category, starts_at, due_at, alert_on, meta_json FROM rc_event WHERE eligible = 1';
export const SCHEDULE_EVENTS_TABLES = ['rc_event'];

/** v_agenda의 일정 행 (개별 알림 설정·숨김 반영). 시각 조건은 화면이 nowMs로 거른다(키가 매분 바뀌지 않게) */
export const AGENDA_EVENTS_SQL =
  "SELECT src_kind, src_id, title, category, starts_at, due_at, alert_on, user_done FROM v_agenda WHERE entry_kind = 'event'";
/** v_agenda가 읽는 테이블 전부 */
export const AGENDA_TABLES = ['rc_todo', 'rc_event', 'us_item_flag', 'us_alert_override'];

export interface ScheduleEventDbRow {
  src_kind: string;
  src_id: string;
  title: string;
  category: string | null;
  starts_at: number | null;
  due_at: number | null;
  alert_on: number;
  meta_json: string | null;
}

export interface AgendaDbRow {
  entry_kind?: string;
  src_kind: string;
  src_id: string;
  title: string;
  category: string | null;
  starts_at: number | null;
  due_at: number | null;
  alert_on: number;
  user_done: number;
  sub_kind?: string | null;
  course_id?: string | null;
  course_name?: string | null;
  progress?: number | null;
}

export function readScheduleEventRows(db: LocalDbClient, account: AccountScope): Promise<ScheduleEventDbRow[]> {
  return db.query<ScheduleEventDbRow>(account, SCHEDULE_EVENTS_SQL);
}

/** v_agenda 전체(할 일 + 일정), 마감 순. from·to가 있으면 그 사이(포함) */
export function readAgendaRows(db: LocalDbClient, account: AccountScope, range: { from?: number; to?: number } = {}): Promise<AgendaDbRow[]> {
  const where: string[] = [];
  const params: SqlValue[] = [];
  if (range.from !== undefined) {
    where.push('due_at >= ?');
    params.push(range.from);
  }
  if (range.to !== undefined) {
    where.push('due_at <= ?');
    params.push(range.to);
  }
  const sql = `SELECT * FROM v_agenda${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY due_at, entry_kind, src_kind, src_id`;
  return db.query<AgendaDbRow>(account, sql, params);
}

/**
 * rc_event 대표 행 → 화면 일정 목록 (buildScheduleItems와 같은 항목·순서).
 * 비교과는 지금처럼 마감 전인 것만(App의 schedulePrograms(state, nowMs)와 같은 조건)
 */
export function scheduleItemsFromEventRows(rows: ScheduleEventDbRow[] | undefined, nowMs: number): ScheduleItem[] {
  const out: { ord: number; item: ScheduleItem }[] = [];
  for (const r of rows || []) {
    const id = scheduleIdFromAlertKey(String(r.src_kind), String(r.src_id));
    const meta = parseEventMeta(r.meta_json);
    if (!id || !meta?.item) continue;
    const deadlineMs = r.due_at === null || r.due_at === undefined ? NaN : Number(r.due_at);
    if (meta.item.source === 'eroom' && !(deadlineMs > nowMs)) continue;
    out.push({ ord: Number(meta.ord ?? 0), item: { id, title: String(r.title ?? ''), ...meta.item, deadlineMs } });
  }
  return out.sort((a, b) => a.ord - b.ord).map(x => x.item);
}

/** v_agenda 일정 행 중 알림이 켜져 있고(개별 설정 우선) 마감 전인 일정 id */
export function alertOnScheduleIds(rows: AgendaDbRow[] | undefined, nowMs: number): Set<string> {
  const ids = new Set<string>();
  for (const r of rows || []) {
    if (r.entry_kind !== undefined && r.entry_kind !== 'event') continue;
    if (Number(r.alert_on) !== 1 || !(Number(r.due_at) > nowMs)) continue;
    const id = scheduleIdFromAlertKey(String(r.src_kind), String(r.src_id));
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * 오늘 화면의 학교 일정 두 목록. 메모리 계산과 DB 읽기가 같은 함수를 쓴다.
 * - schoolDeadlines: 알림을 켠 일정(일정 목록 순서 그대로)
 * - upcomingSchedule: 그 밖 일정 중 7일 안 (upcomingForHome)
 */
export function todaySchoolLists(items: ScheduleItem[], alertOnIds: Set<string> | null, nowMs: number): { schoolDeadlines: ScheduleItem[]; upcomingSchedule: ScheduleItem[] } {
  const schoolDeadlines = alertOnIds ? items.filter(i => alertOnIds.has(i.id)) : [];
  const mixed = new Set(schoolDeadlines.map(i => i.id));
  return { schoolDeadlines, upcomingSchedule: upcomingForHome(items.filter(i => !mixed.has(i.id)), nowMs) };
}
