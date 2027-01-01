// 사용자 영구 상태 us_* 읽기·쓰기 (3단계, docs/db-redesign.md 1.5 ②·6절)
// 사용자 행동(읽음·안 읽음·되돌리기, 일정 알림 켜고 끄기, 과목 수동 연결)만 여기로 쓴다.
// 동기화 코드(src/sync/**, src/sources/**)는 이 파일을 import할 수 없다 (tests/check_import_boundaries.mjs),
// CacheTx도 us_* 문장을 거부한다. upsert는 SQLite 3.8 방언(INSERT OR IGNORE + UPDATE 한 batch)만 쓴다.
import { GUEST_SCOPE, type AccountScope, type LocalDbClient, type SqlStatement } from '../types';

/** us_read.kind / us_read_from.kind */
export const READ_KINDS = {
  /** LMS 과목·포털 공지. item_key = NoticeItem.id (AppStateData.readNoticeIds) */
  lmsNotice: 'lms_notice',
  /** 학교 홈페이지 게시판 글. item_key = schoolKey() = `${boardId}_${artclNo}` (AppStateData.schoolReads) */
  schoolNotice: 'school_notice',
} as const;
export type ReadKind = (typeof READ_KINDS)[keyof typeof READ_KINDS];

/** 레거시(hs_lms_state·UserConfig) 1회 import를 마쳤다는 meta 표시. 값 바꾸지 말 것 */
export const LEGACY_IMPORT_META_KEY = 'us_legacy_import_v1';

// ---------- 일정 알림 키 규약 ----------
// 순수 키 함수는 utils/alertKey.ts에 있다(동기화 코드도 rc_event 키를 만들 때 써야 해서). 여기서는 다시 내보내기만 한다.
import { scheduleAlertKey, scheduleIdFromAlertKey, type AlertKey } from '../../utils/alertKey';
export {
  SCHEDULE_ALERT_KINDS,
  UNKNOWN_SCHEDULE_KIND,
  TODO_ALERT_KIND,
  scheduleAlertKey,
  scheduleIdFromAlertKey,
  type AlertKey,
} from '../../utils/alertKey';

// ---------- 문장 만들기 (한 batch에 묶을 수 있게 SqlStatement[]를 돌려줌) ----------

const isBlank = (k: unknown) => typeof k !== 'string' || k === '';

/** 읽음 upsert: 1 읽음, 0 학생이 명시적으로 안 읽음으로 되돌림 */
export function readUpsertStatements(kind: ReadKind, keys: string[], isRead: boolean, now: number): SqlStatement[] {
  const v = isRead ? 1 : 0;
  const out: SqlStatement[] = [];
  for (const key of new Set(keys)) {
    if (isBlank(key)) continue;
    out.push({ sql: 'INSERT OR IGNORE INTO us_read (kind, item_key, is_read, read_at) VALUES (?, ?, ?, ?)', params: [kind, key, v, now] });
    out.push({ sql: 'UPDATE us_read SET is_read = ?, read_at = ? WHERE kind = ? AND item_key = ?', params: [v, now, kind, key] });
  }
  return out;
}

/** 읽음 기록 지우기 → 기본 규칙(학교 공지: 기준일·기준 번호, LMS 공지: 안 읽음)으로 돌아감 */
export function readDeleteStatements(kind: ReadKind, keys: string[]): SqlStatement[] {
  return [...new Set(keys)].filter(k => !isBlank(k)).map(key => ({ sql: 'DELETE FROM us_read WHERE kind = ? AND item_key = ?', params: [kind, key] }));
}

/** 기록이 없을 때만 넣기 (레거시 import용, 이미 있는 사용자 값은 그대로 · 중복 키 제거) */
function readInsertIgnoreStatements(kind: ReadKind, entries: [string, boolean][], now: number): SqlStatement[] {
  const dedup = new Map<string, boolean>();
  for (const [k, v] of entries) {
    if (!isBlank(k) && typeof v === 'boolean') dedup.set(k, v);
  }
  return [...dedup.entries()].map(([key, v]) => ({
    sql: 'INSERT OR IGNORE INTO us_read (kind, item_key, is_read, read_at) VALUES (?, ?, ?, ?)',
    params: [kind, key, v ? 1 : 0, now],
  }));
}

const DAY_RE = /^\d{8}$/;

export function readFromUpsertStatements(kind: ReadKind, fromDay: string, now: number): SqlStatement[] {
  if (!DAY_RE.test(fromDay)) throw new Error('기준일은 YYYYMMDD여야 합니다');
  return [
    { sql: 'INSERT OR IGNORE INTO us_read_from (kind, from_day, set_at) VALUES (?, ?, ?)', params: [kind, fromDay, now] },
    { sql: 'UPDATE us_read_from SET from_day = ?, set_at = ? WHERE kind = ?', params: [fromDay, now, kind] },
  ];
}

/** 기준일이 아직 없을 때만 (처음 한 번) */
export function readFromInitStatements(kind: ReadKind, fromDay: string, now: number): SqlStatement[] {
  if (!DAY_RE.test(fromDay)) return [];
  return [{ sql: 'INSERT OR IGNORE INTO us_read_from (kind, from_day, set_at) VALUES (?, ?, ?)', params: [kind, fromDay, now] }];
}

export function alertOverrideUpsertStatements(key: AlertKey, on: boolean, now: number): SqlStatement[] {
  if (isBlank(key.srcKind) || isBlank(key.srcId)) return [];
  const v = on ? 1 : 0;
  return [
    { sql: 'INSERT OR IGNORE INTO us_alert_override (src_kind, src_id, alert_on, set_at) VALUES (?, ?, ?, ?)', params: [key.srcKind, key.srcId, v, now] },
    { sql: 'UPDATE us_alert_override SET alert_on = ?, set_at = ? WHERE src_kind = ? AND src_id = ?', params: [v, now, key.srcKind, key.srcId] },
  ];
}

// ---------- us_read ----------

export async function setRead(db: LocalDbClient, account: AccountScope, kind: ReadKind, keys: string[], isRead: boolean, now = Date.now()): Promise<void> {
  const st = readUpsertStatements(kind, keys, isRead, now);
  if (st.length) await db.batch(account, st);
}

export async function clearRead(db: LocalDbClient, account: AccountScope, kind: ReadKind, keys: string[]): Promise<void> {
  const st = readDeleteStatements(kind, keys);
  if (st.length) await db.batch(account, st);
}

/** 한 종류의 읽음 기록 전부 지우기 */
export async function clearAllReads(db: LocalDbClient, account: AccountScope, kind: ReadKind): Promise<void> {
  await db.batch(account, [{ sql: 'DELETE FROM us_read WHERE kind = ?', params: [kind] }]);
}

/** 한 항목: true 읽음, false 명시적 안 읽음, undefined 기록 없음 */
export async function getRead(db: LocalDbClient, account: AccountScope, kind: ReadKind, key: string): Promise<boolean | undefined> {
  const rows = await db.query<{ is_read: number }>(account, 'SELECT is_read FROM us_read WHERE kind = ? AND item_key = ?', [kind, key]);
  return rows.length ? Number(rows[0].is_read) === 1 : undefined;
}

/** 기록 전부: key → true(is_read = 1) / false(is_read = 0). 기록이 없는 항목은 빠진다 */
export async function getReadMap(db: LocalDbClient, account: AccountScope, kind: ReadKind): Promise<Record<string, boolean>> {
  const rows = await db.query<{ item_key: string; is_read: number }>(account, 'SELECT item_key, is_read FROM us_read WHERE kind = ? ORDER BY item_key', [kind]);
  const out: Record<string, boolean> = {};
  for (const r of rows) out[String(r.item_key)] = Number(r.is_read) === 1;
  return out;
}

/** 읽은 것만 (is_read = 1). 행 존재가 아니라 값으로 판단 */
export async function getReadKeys(db: LocalDbClient, account: AccountScope, kind: ReadKind): Promise<string[]> {
  const rows = await db.query<{ item_key: string }>(account, 'SELECT item_key FROM us_read WHERE kind = ? AND is_read = 1 ORDER BY item_key', [kind]);
  return rows.map(r => String(r.item_key));
}

// ---------- us_read_from ----------

export async function getReadFrom(db: LocalDbClient, account: AccountScope, kind: ReadKind): Promise<string | null> {
  const rows = await db.query<{ from_day: string }>(account, 'SELECT from_day FROM us_read_from WHERE kind = ?', [kind]);
  return rows.length ? String(rows[0].from_day) : null;
}

export async function setReadFrom(db: LocalDbClient, account: AccountScope, kind: ReadKind, fromDay: string, now = Date.now()): Promise<void> {
  await db.batch(account, readFromUpsertStatements(kind, fromDay, now));
}

/** 아직 없을 때만 기록하고, 결과 기준일(이미 있던 값 또는 새 값)을 돌려준다 */
export async function initReadFrom(db: LocalDbClient, account: AccountScope, kind: ReadKind, fromDay: string, now = Date.now()): Promise<string | null> {
  const st = readFromInitStatements(kind, fromDay, now);
  if (st.length) await db.batch(account, st);
  return getReadFrom(db, account, kind);
}

// ---------- us_alert_override ----------

export async function setAlertOverride(db: LocalDbClient, account: AccountScope, key: AlertKey, on: boolean, now = Date.now()): Promise<void> {
  const st = alertOverrideUpsertStatements(key, on, now);
  if (st.length) await db.batch(account, st);
}

export async function deleteAlertOverride(db: LocalDbClient, account: AccountScope, key: AlertKey): Promise<void> {
  if (isBlank(key.srcKind) || isBlank(key.srcId)) return;
  await db.batch(account, [{ sql: 'DELETE FROM us_alert_override WHERE src_kind = ? AND src_id = ?', params: [key.srcKind, key.srcId] }]);
}

export async function getAlertOverride(db: LocalDbClient, account: AccountScope, key: AlertKey): Promise<boolean | undefined> {
  const rows = await db.query<{ alert_on: number }>(account, 'SELECT alert_on FROM us_alert_override WHERE src_kind = ? AND src_id = ?', [key.srcKind, key.srcId]);
  return rows.length ? Number(rows[0].alert_on) === 1 : undefined;
}

export const setScheduleAlertOverride = (db: LocalDbClient, account: AccountScope, scheduleId: string, on: boolean, now = Date.now()) =>
  setAlertOverride(db, account, scheduleAlertKey(scheduleId), on, now);

export const deleteScheduleAlertOverride = (db: LocalDbClient, account: AccountScope, scheduleId: string) =>
  deleteAlertOverride(db, account, scheduleAlertKey(scheduleId));

/** 일정 알림 오버라이드 전부를 UserConfig.scheduleAlertOverrides 모양(일정 id → 켬/끔)으로. todo 등 일정이 아닌 종류는 빠진다 */
export async function getScheduleAlertOverrides(db: LocalDbClient, account: AccountScope): Promise<Record<string, boolean>> {
  const rows = await db.query<{ src_kind: string; src_id: string; alert_on: number }>(
    account,
    'SELECT src_kind, src_id, alert_on FROM us_alert_override ORDER BY src_kind, src_id'
  );
  const out: Record<string, boolean> = {};
  for (const r of rows) {
    const id = scheduleIdFromAlertKey(String(r.src_kind), String(r.src_id));
    if (id !== null) out[id] = Number(r.alert_on) === 1;
  }
  return out;
}

// ---------- us_course_link ----------
// 자동 매칭이 틀린 과목만 학생이 직접 연결한 예외 (system: 'hsctis' | 'eroom' 등 외부 시스템, external_id: 그 시스템의 과목 키)

export interface CourseLink {
  system: string;
  externalId: string;
  courseId: string;
  setAt: number;
}

export async function setCourseLink(db: LocalDbClient, account: AccountScope, system: string, externalId: string, courseId: string, now = Date.now()): Promise<void> {
  if (isBlank(system) || isBlank(externalId) || isBlank(courseId)) throw new Error('system·external_id·course_id는 비어 있을 수 없습니다');
  await db.batch(account, [
    { sql: 'INSERT OR IGNORE INTO us_course_link (system, external_id, course_id, set_at) VALUES (?, ?, ?, ?)', params: [system, externalId, courseId, now] },
    { sql: 'UPDATE us_course_link SET course_id = ?, set_at = ? WHERE system = ? AND external_id = ?', params: [courseId, now, system, externalId] },
  ]);
}

export async function deleteCourseLink(db: LocalDbClient, account: AccountScope, system: string, externalId: string): Promise<void> {
  if (isBlank(system) || isBlank(externalId)) return;
  await db.batch(account, [{ sql: 'DELETE FROM us_course_link WHERE system = ? AND external_id = ?', params: [system, externalId] }]);
}

export async function getCourseLink(db: LocalDbClient, account: AccountScope, system: string, externalId: string): Promise<string | null> {
  const rows = await db.query<{ course_id: string }>(account, 'SELECT course_id FROM us_course_link WHERE system = ? AND external_id = ?', [system, externalId]);
  return rows.length ? String(rows[0].course_id) : null;
}

export async function getCourseLinks(db: LocalDbClient, account: AccountScope, system?: string): Promise<CourseLink[]> {
  const rows = await db.query<{ system: string; external_id: string; course_id: string; set_at: number }>(
    account,
    system === undefined
      ? 'SELECT system, external_id, course_id, set_at FROM us_course_link ORDER BY system, external_id'
      : 'SELECT system, external_id, course_id, set_at FROM us_course_link WHERE system = ? ORDER BY external_id',
    system === undefined ? [] : [system]
  );
  return rows.map(r => ({ system: String(r.system), externalId: String(r.external_id), courseId: String(r.course_id), setAt: Number(r.set_at) || 0 }));
}

// ---------- us_item_flag (할 일·일정 수동 완료 / 숨김) ----------

export const ITEM_FLAG_KINDS = {
  todo: 'todo',
  /** LMS 공지: 직접 중요 표시(important)·해제(normal) */
  notice: 'lms_notice',
} as const;
export type ItemFlagKind = (typeof ITEM_FLAG_KINDS)[keyof typeof ITEM_FLAG_KINDS] | string;

export type ItemFlagValue = 'done' | 'hidden' | 'important' | 'normal';

export interface ItemFlags {
  done: string[];
  hidden: string[];
  important?: string[];
  normal?: string[];
}

export function itemFlagStatements(
  kind: ItemFlagKind,
  itemKey: string,
  flag: ItemFlagValue,
  on: boolean,
  now: number
): SqlStatement[] {
  if (isBlank(kind) || isBlank(itemKey)) return [];
  if (!on) {
    return [{ sql: 'DELETE FROM us_item_flag WHERE kind = ? AND item_key = ? AND flag = ?', params: [kind, itemKey, flag] }];
  }
  return [
    { sql: 'INSERT OR IGNORE INTO us_item_flag (kind, item_key, flag, set_at) VALUES (?, ?, ?, ?)', params: [kind, itemKey, flag, now] },
    { sql: 'UPDATE us_item_flag SET set_at = ? WHERE kind = ? AND item_key = ? AND flag = ?', params: [now, kind, itemKey, flag] },
  ];
}

export async function setItemFlag(
  db: LocalDbClient,
  account: AccountScope,
  kind: ItemFlagKind,
  itemKey: string,
  flag: ItemFlagValue,
  on: boolean,
  now = Date.now()
): Promise<void> {
  const st = itemFlagStatements(kind, itemKey, flag, on, now);
  if (st.length) await db.batch(account, st);
}

export async function getItemFlags(db: LocalDbClient, account: AccountScope, kind: ItemFlagKind): Promise<ItemFlags> {
  const rows = await db.query<{ item_key: string; flag: string }>(
    account,
    'SELECT item_key, flag FROM us_item_flag WHERE kind = ? ORDER BY item_key',
    [kind]
  );
  const done: string[] = [];
  const hidden: string[] = [];
  const important: string[] = [];
  const normal: string[] = [];
  for (const r of rows) {
    if (r.flag === 'done') done.push(String(r.item_key));
    else if (r.flag === 'hidden') hidden.push(String(r.item_key));
    else if (r.flag === 'important') important.push(String(r.item_key));
    else if (r.flag === 'normal') normal.push(String(r.item_key));
  }
  return { done, hidden, ...(important.length || normal.length ? { important, normal } : {}) };
}

// ---------- 스냅샷 · 레거시 import · 공개 상태 옮기기 ----------

/** 화면 상태(AppStateData·UserConfig)에 그대로 넣을 수 있는 모양 */
export interface UserStateSnapshot {
  /** LMS 공지 중 읽은 것(is_read = 1) → readNoticeIds */
  lmsReadIds: string[];
  /** 학교 공지 직접 바꾼 값 → schoolReads (false = 명시적 안 읽음) */
  schoolReads: Record<string, boolean>;
  /** 학교 공지 읽음 기준일 → schoolReadFrom */
  schoolReadFrom: string | null;
  /** 일정 id → 켬/끔 → UserConfig.scheduleAlertOverrides */
  scheduleAlertOverrides: Record<string, boolean>;
}

export async function readUserStateSnapshot(db: LocalDbClient, account: AccountScope): Promise<UserStateSnapshot> {
  const [lmsReadIds, schoolReads, schoolReadFrom, scheduleAlertOverrides] = await Promise.all([
    getReadKeys(db, account, READ_KINDS.lmsNotice),
    getReadMap(db, account, READ_KINDS.schoolNotice),
    getReadFrom(db, account, READ_KINDS.schoolNotice),
    getScheduleAlertOverrides(db, account),
  ]);
  return { lmsReadIds, schoolReads, schoolReadFrom, scheduleAlertOverrides };
}

/** v1.x의 저장 위치(hs_lms_state·UserConfig)에 있던 값 */
export interface LegacyUserState {
  readNoticeIds?: string[];
  schoolReads?: Record<string, boolean>;
  schoolReadFrom?: string;
  scheduleAlertOverrides?: Record<string, boolean>;
}

/** 공개(계정과 상관없는) 사용자 상태: 학교 공지 읽음·기준일, 일정 알림. 로그아웃·로그인 때 게스트 ↔ 계정 DB로 옮긴다 */
export type PublicUserState = Omit<LegacyUserState, 'readNoticeIds'>;

const boolEntries = (m: Record<string, boolean> | undefined): [string, boolean][] =>
  Object.entries(m && typeof m === 'object' ? m : {}).filter((e): e is [string, boolean] => typeof e[1] === 'boolean');

/**
 * 옛 저장 위치(AppStateData·UserConfig) → us_* 1회 import. 멱등:
 * - meta(LEGACY_IMPORT_META_KEY)가 있으면 아무것도 하지 않는다 (사용자가 나중에 지운 행이 되살아나지 않게)
 * - 없더라도 모든 문장이 INSERT OR IGNORE라 이미 DB에 있는 사용자 값(명시적 안 읽음, 바꾼 알림)은 덮어쓰지 않는다
 * - 표시와 데이터를 batch 하나로 넣어 중간에 실패하면 둘 다 없다 → 다음에 다시 시도
 * 게스트 DB에는 LMS 공지 읽음(계정 데이터)을 넣지 않는다.
 */
export async function importLegacyUserState(
  db: LocalDbClient,
  account: AccountScope,
  legacy: LegacyUserState,
  now = Date.now()
): Promise<{ imported: boolean; statements: number }> {
  const marker = await db.query<{ value: string }>(account, 'SELECT value FROM meta WHERE key = ?', [LEGACY_IMPORT_META_KEY]);
  if (marker.length) return { imported: false, statements: 0 };
  const st: SqlStatement[] = [];
  if (account !== GUEST_SCOPE && Array.isArray(legacy.readNoticeIds)) {
    st.push(...readInsertIgnoreStatements(READ_KINDS.lmsNotice, legacy.readNoticeIds.filter(id => typeof id === 'string').map(id => [id, true] as [string, boolean]), now));
  }
  st.push(...readInsertIgnoreStatements(READ_KINDS.schoolNotice, boolEntries(legacy.schoolReads), now));
  if (legacy.schoolReadFrom) st.push(...readFromInitStatements(READ_KINDS.schoolNotice, legacy.schoolReadFrom, now));
  for (const [id, on] of boolEntries(legacy.scheduleAlertOverrides)) {
    const k = scheduleAlertKey(id);
    if (isBlank(k.srcId)) continue;
    st.push({ sql: 'INSERT OR IGNORE INTO us_alert_override (src_kind, src_id, alert_on, set_at) VALUES (?, ?, ?, ?)', params: [k.srcKind, k.srcId, on ? 1 : 0, now] });
  }
  const count = st.length;
  st.push({ sql: 'INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)', params: [LEGACY_IMPORT_META_KEY, String(now)] });
  await db.batch(account, st);
  return { imported: true, statements: count };
}

/**
 * 공개 상태를 대상 DB에 그대로 맞춘다(덮어쓰기). 지금 화면에 보이는 값이 기준이다:
 * 로그아웃 때 계정 → 게스트, 로그인·계정 전환 때 게스트(또는 이전 계정) → 새 계정 (기존 App.tsx가 schoolReads를 넘겨받던 동작과 같음).
 * 넘긴 키만 바꾸고 대상에만 있는 기록은 남긴다. 같은 입력이면 몇 번을 해도 결과가 같다(set_at만 바뀜).
 */
export function publicUserStateStatements(state: PublicUserState, now: number): SqlStatement[] {
  const st: SqlStatement[] = [];
  const reads = boolEntries(state.schoolReads);
  st.push(...readUpsertStatements(READ_KINDS.schoolNotice, reads.filter(([, v]) => v).map(([k]) => k), true, now));
  st.push(...readUpsertStatements(READ_KINDS.schoolNotice, reads.filter(([, v]) => !v).map(([k]) => k), false, now));
  if (state.schoolReadFrom && DAY_RE.test(state.schoolReadFrom)) st.push(...readFromUpsertStatements(READ_KINDS.schoolNotice, state.schoolReadFrom, now));
  for (const [id, on] of boolEntries(state.scheduleAlertOverrides)) st.push(...alertOverrideUpsertStatements(scheduleAlertKey(id), on, now));
  return st;
}

export async function carryPublicUserState(db: LocalDbClient, account: AccountScope, state: PublicUserState, now = Date.now()): Promise<void> {
  const st = publicUserStateStatements(state, now);
  if (st.length) await db.batch(account, st);
}

/** 읽음 변경 하나: value true/false는 기록, null은 기록 삭제(되돌리기에서 원래 '기록 없음'으로) */
export interface ReadChange {
  kind: ReadKind;
  key: string;
  value: boolean | null;
}

export function readChangeStatements(changes: ReadChange[], now: number): SqlStatement[] {
  const st: SqlStatement[] = [];
  for (const c of changes) {
    if (c.value === null) st.push(...readDeleteStatements(c.kind, [c.key]));
    else st.push(...readUpsertStatements(c.kind, [c.key], c.value, now));
  }
  return st;
}

export async function applyReadChanges(db: LocalDbClient, account: AccountScope, changes: ReadChange[], now = Date.now()): Promise<void> {
  const st = readChangeStatements(changes, now);
  if (st.length) await db.batch(account, st);
}
