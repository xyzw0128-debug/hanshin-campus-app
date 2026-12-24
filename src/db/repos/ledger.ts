// 공용 장부 lg_* 읽기·쓰기 (6단계, docs/db-redesign.md 9절)
// 앱과 백그라운드 워커(LedgerDb.java)가 같은 계정 DB의 같은 키를 쓴다. 키 모양·kind·meta 이름을 바꾸면 Java도 함께 고칠 것
// (tests/test_ledger.mjs가 두 쪽을 실제 SQLite로 맞춰 본다).
// 보내기 전에 INSERT OR IGNORE로 선점하고 바뀐 행 수가 1인 쪽만 보낸다 → 앱과 워커가 같은 알림을 두 번 보내지 않는다.
import type { AccountScope, LocalDbClient, SqlStatement } from '../types';

/** lg_seen.kind */
export const SEEN_KINDS = {
  /** 과제·퀴즈. item_key = rc_todo.item_id (2.0.0까지는 온라인 강의도 섞여 있음) */
  todo: 'lms_todo',
  /**
   * 열린 온라인 강의. 워커만 쓴다: 앱이 받는 전체 목록(all)에는 아직 열리지 않은 강의도 있어,
   * 앱이 '본 것'으로 적으면 나중에 열렸을 때 알림이 가지 않는다 (목록에 시작일이 없어 앱은 구분하지 못함)
   */
  lecture: 'lms_lecture',
  /** LMS 과목·포털 공지. item_key = NoticeItem.id */
  notice: 'lms_notice',
  /** 이룸 교내비교과. item_key = NonsubjectProgram.id */
  program: 'eroom_program',
  /** 종합정보 신청 기간 열림. item_key = ApplicationPeriod.id */
  period: 'hs_period',
} as const;
export type SeenKind = (typeof SEEN_KINDS)[keyof typeof SEEN_KINDS];

/** 옛 저장 위치(AppStateData)를 옮겼다는 meta 표시. 값 바꾸지 말 것. 워커 쪽 표시는 lg_worker_seen_import_v1 */
export const LEDGER_IMPORT_META_KEY = 'lg_legacy_import_v1';

/** 이 종류의 기준 목록을 한 번 기록했다는 meta 키. 없으면 워커의 첫 회차는 기록만 하고 알리지 않는다 */
export const seededMetaKey = (kind: SeenKind) => `lg_seeded_${kind}`;

/**
 * 앱이 이 종류의 LMS 목록을 온전히 받아 본 적이 있다는 meta 키 (목록이 비어 있었어도 남김).
 * lg_seeded_*는 백그라운드 확인·푸시 설정에 따라 없을 수 있어 앱의 판단에는 쓰지 않는다.
 */
export const appBaselineMetaKey = (kind: SeenKind) => `lg_app_baseline_${kind}`;

const DAY_MS = 24 * 60 * 60 * 1000;
/** 발송 기록·보낸 마감 알림을 남겨 두는 기간 */
export const LOG_TTL_MS = 60 * DAY_MS;
/** 마지막으로 본 지 이만큼 지난 항목은 지운다. 목록에 남아 있는 항목은 동기화마다 last_seen_at이 갱신돼 지워지지 않는다 */
export const SEEN_TTL_MS = 180 * DAY_MS;

// ---------- 키 ----------

/** 마감이 연장되면 dueAt이 달라져 새 키가 된다 → 새 마감으로 다시 알림 */
export function reminderKey(srcKind: string, srcId: string, slot: string, dueAt: number): string {
  return `${srcKind}:${srcId}:${slot}:${dueAt}`;
}

/** 학교 공지 새 글 발송 장부 entity (LedgerDb.java ENTITY_SCHOOL_NOTICE와 같음) */
export const ENTITY_SCHOOL_NOTICE = 'school_notice';

/** 새 항목(과제·공지·비교과) 알림의 notif_key */
export function newItemNotifKey(kind: SeenKind, itemKey: string): string {
  return `new:${kind}:${itemKey}`;
}

/** 학교 공지 새 글 알림의 notif_key (LedgerDb.java schoolNoticeNotifKey와 같음) */
export function schoolNoticeNotifKey(sourceId: string, no: string): string {
  return `new:${ENTITY_SCHOOL_NOTICE}:${sourceId}:${no}`;
}

/** 종류가 섞인 옛 기록(seenItemKeys)의 id → kind. LedgerDb.java seenKindOfLegacyId와 같은 규칙 */
export function seenKindOfLegacyId(id: string): SeenKind {
  const type = /_(assignment|lecture|quiz|material|board|notice)_/.exec(id)?.[1];
  return type === 'assignment' || type === 'lecture' || type === 'quiz' ? SEEN_KINDS.todo : SEEN_KINDS.notice;
}

const isCourseNoticeId = (id: string) => !id.startsWith('PORTAL_LMS_');

/**
 * 앱이 알릴 새 항목인지 판단하는 함수를 만든다: 같은 묶음을 전에 받은 적이 있고, 그때 없던 항목만 새것.
 * 과제·퀴즈 / 과목 공지 / 포털 공지는 요청이 따로 실패할 수 있어 기준도 따로 본다
 * (첫 동기화에서 포털 공지만 받았다고 다음에 받은 과제를 모두 새것으로 알리지 않게).
 */
export function newItemChecker(seen: ReadonlySet<string>, baselines: ReadonlySet<SeenKind>): (id: string) => boolean {
  const groupOf = (id: string) => (isCourseNoticeId(id) ? seenKindOfLegacyId(id) : 'portal');
  const known = new Set<string>(baselines);
  for (const id of seen) known.add(groupOf(id));
  return id => !seen.has(id) && known.has(groupOf(id));
}

const validKeys = (keys: readonly unknown[] | undefined): string[] => [
  ...new Set((Array.isArray(keys) ? keys : []).filter((k): k is string => typeof k === 'string' && k !== '')),
];

const SEEN_INSERT = 'INSERT OR IGNORE INTO lg_seen (kind, item_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)';
const META_INSERT = 'INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)';

// ---------- lg_seen ----------

/** 오래전에 본 것부터 (목록 길이를 뒤에서부터 자르는 쪽이 최근 것을 남기게) */
export async function getSeenKeys(db: LocalDbClient, account: AccountScope, kind: SeenKind): Promise<Set<string>> {
  const rows = await db.query<{ item_key: string }>(account, 'SELECT item_key FROM lg_seen WHERE kind = ? ORDER BY last_seen_at, item_key', [kind]);
  return new Set(rows.map(r => r.item_key));
}

export async function hasSeen(db: LocalDbClient, account: AccountScope, kind: SeenKind, itemKey: string): Promise<boolean> {
  return (await db.query(account, 'SELECT 1 AS hit FROM lg_seen WHERE kind = ? AND item_key = ?', [kind, itemKey])).length > 0;
}

/**
 * 본 것으로 기록 (처음 본 시각은 그대로, 마지막 본 시각만 갱신).
 * seeded: 이번 목록이 온전한 기준 목록이면 true → 워커가 다음부터 새 항목을 알린다.
 * baseline: 앱이 LMS 목록을 온전히 받았으면 true → 앱이 다음부터 새 항목을 알린다 (newItemChecker).
 */
export async function markSeen(
  db: LocalDbClient,
  account: AccountScope,
  kind: SeenKind,
  keys: readonly string[],
  now: number,
  seeded = false,
  baseline = false
): Promise<void> {
  const st: SqlStatement[] = [];
  for (const key of validKeys(keys)) {
    st.push({ sql: SEEN_INSERT, params: [kind, key, now, now] });
    st.push({ sql: 'UPDATE lg_seen SET last_seen_at = ? WHERE kind = ? AND item_key = ?', params: [now, kind, key] });
  }
  if (seeded) st.push({ sql: META_INSERT, params: [seededMetaKey(kind), String(now)] });
  if (baseline) st.push({ sql: META_INSERT, params: [appBaselineMetaKey(kind), String(now)] });
  if (st.length) await db.batch(account, st);
}

export async function isSeeded(db: LocalDbClient, account: AccountScope, kind: SeenKind): Promise<boolean> {
  return (await db.query(account, 'SELECT value FROM meta WHERE key = ?', [seededMetaKey(kind)])).length > 0;
}

export async function hasAppBaseline(db: LocalDbClient, account: AccountScope, kind: SeenKind): Promise<boolean> {
  return (await db.query(account, 'SELECT value FROM meta WHERE key = ?', [appBaselineMetaKey(kind)])).length > 0;
}

/**
 * 화면 상태의 '이미 본 id' 목록(seenProgramIds·notifiedPeriodIds)으로 되살린다.
 * undefined = 아직 한 번도 기준을 잡지 않음 → 다음에 받을 때는 알리지 않고 기록만. 빈 배열 = 기준은 잡았고 본 것이 없음.
 */
export async function readSeenList(db: LocalDbClient, account: AccountScope, kind: SeenKind): Promise<string[] | undefined> {
  const [keys, seeded] = await Promise.all([getSeenKeys(db, account, kind), isSeeded(db, account, kind)]);
  return seeded || keys.size ? [...keys] : undefined;
}

// ---------- 발송 선점 ----------

/** 이 마감 알림을 보내도 되는지. 처음 선점했을 때만 true */
export async function claimSentReminder(
  db: LocalDbClient,
  account: AccountScope,
  key: string,
  itemKey: string,
  dueAt: number | null,
  now: number
): Promise<boolean> {
  const r = await db.batch(account, [
    { sql: 'INSERT OR IGNORE INTO lg_sent_reminder (reminder_key, item_key, due_at, sent_at) VALUES (?, ?, ?, ?)', params: [key, itemKey, dueAt, now] },
  ]);
  return r.changes === 1;
}

/** 이 알림을 보내도 되는지. 처음 선점했을 때만 true (앱·워커 중 한쪽만) */
export async function claimNotification(
  db: LocalDbClient,
  account: AccountScope,
  notifKey: string,
  entity: string,
  channel: string,
  now: number,
  sentBy: 'app' | 'worker' = 'app'
): Promise<boolean> {
  const r = await db.batch(account, [
    {
      sql: 'INSERT OR IGNORE INTO lg_notification_log (notif_key, entity, channel, sent_at, sent_by) VALUES (?, ?, ?, ?, ?)',
      params: [notifKey, entity, channel, now, sentBy],
    },
  ]);
  return r.changes === 1;
}

/** 오래된 장부 정리 */
export async function pruneLedger(db: LocalDbClient, account: AccountScope, now: number): Promise<number> {
  const r = await db.batch(account, [
    { sql: 'DELETE FROM lg_notification_log WHERE sent_at < ?', params: [now - LOG_TTL_MS] },
    // 마감이 아직 남은 기록은 보낸 지 오래됐어도 남긴다
    { sql: 'DELETE FROM lg_sent_reminder WHERE sent_at < ? AND (due_at IS NULL OR due_at < ?)', params: [now - LOG_TTL_MS, now] },
    { sql: 'DELETE FROM lg_seen WHERE last_seen_at < ?', params: [now - SEEN_TTL_MS] },
  ]);
  return r.changes;
}

// ---------- lg_school_baseline 워커 열 (7단계) ----------

export async function readWorkerNotifiedNo(db: LocalDbClient, account: AccountScope, sourceId: string): Promise<number | null> {
  const rows = await db.query<{ worker_notified_no: number | null }>(
    account,
    'SELECT worker_notified_no FROM lg_school_baseline WHERE source_id = ?',
    [sourceId]
  );
  return rows[0]?.worker_notified_no ?? null;
}

/** 워커가 알린 출처별 최대 글 번호 맵 (LedgerDb.SQL_SCHOOL_READ와 같은 조회) */
export async function readAllWorkerNotifiedNos(db: LocalDbClient, account: AccountScope): Promise<Record<string, number>> {
  const rows = await db.query<{ source_id: string; worker_notified_no: number }>(
    account,
    'SELECT source_id, worker_notified_no FROM lg_school_baseline WHERE worker_notified_no IS NOT NULL'
  );
  const out: Record<string, number> = {};
  for (const r of rows) {
    const n = Number(r.worker_notified_no);
    if (r.source_id && Number.isFinite(n) && n > 0) out[r.source_id] = n;
  }
  return out;
}

/** 커질 때만 바꾼다. 앱이 쓰는 baseline_no·last_seen_no는 건드리지 않는다 */
export async function writeWorkerNotifiedNo(db: LocalDbClient, account: AccountScope, sourceId: string, no: number, now: number): Promise<void> {
  await db.batch(account, [
    { sql: 'INSERT OR IGNORE INTO lg_school_baseline (source_id, worker_notified_no, set_at) VALUES (?, ?, ?)', params: [sourceId, no, now] },
    {
      sql: 'UPDATE lg_school_baseline SET worker_notified_no = ?, set_at = ? WHERE source_id = ? AND (worker_notified_no IS NULL OR worker_notified_no < ?)',
      params: [no, now, sourceId, no],
    },
  ]);
}

// ---------- 옛 저장 위치 1회 이전 ----------

export interface LegacyLedger {
  seenItemKeys?: string[];
  /** 현재 캐시된 과제·퀴즈·온라인 강의 ID (v1 seenItemKeys에 온라인 강의가 빠져 있어 함께 이관) */
  todoIds?: string[];
  /** 현재 캐시된 LMS 공지 ID */
  noticeIds?: string[];
  seenProgramIds?: string[];
  notifiedPeriodIds?: string[];
  /** 항목 id → 보낸 시점들. 마감 시각이 없어 새 키(마감 포함)로는 옮길 수 없고 'legacy:' 키로 기록만 남긴다 */
  sentReminders?: Record<string, string[]>;
  /** false면 백그라운드 확인이 꺼져 있으므로 lg_seeded_* 표식을 세팅하지 않음(clearSeeded와 경합 방지) */
  allowSeed?: boolean;
}

/**
 * AppStateData → lg_* 1회 이전. meta 표시와 데이터를 batch 하나로 넣어 멱등이고, 이미 있는 행은 덮지 않는다.
 * 할 일·과목 공지 기준 목록 표시(lg_seeded_*)는 실제로 해당 종류 기록이 있고 allowSeed !== false일 때만 남긴다.
 */
export async function importLegacyLedger(
  db: LocalDbClient,
  account: AccountScope,
  legacy: LegacyLedger,
  now: number
): Promise<{ imported: boolean; rows: number }> {
  const marker = await db.query(account, 'SELECT value FROM meta WHERE key = ?', [LEDGER_IMPORT_META_KEY]);
  if (marker.length) return { imported: false, rows: 0 };
  const st: SqlStatement[] = [];
  const todoSet = new Set<string>();
  const noticeSet = new Set<string>();
  for (const id of validKeys(legacy.seenItemKeys)) {
    if (seenKindOfLegacyId(id) === SEEN_KINDS.todo) todoSet.add(id);
    else noticeSet.add(id);
  }
  for (const id of validKeys(legacy.todoIds)) todoSet.add(id);
  for (const id of validKeys(legacy.noticeIds)) noticeSet.add(id);

  const seen = (kind: SeenKind, key: string) => st.push({ sql: SEEN_INSERT, params: [kind, key, now, now] });
  for (const id of todoSet) seen(SEEN_KINDS.todo, id);
  for (const id of noticeSet) seen(SEEN_KINDS.notice, id);
  for (const id of validKeys(legacy.seenProgramIds)) seen(SEEN_KINDS.program, id);
  for (const id of validKeys(legacy.notifiedPeriodIds)) seen(SEEN_KINDS.period, id);
  const sent = legacy.sentReminders && typeof legacy.sentReminders === 'object' ? legacy.sentReminders : {};
  for (const [id, slots] of Object.entries(sent)) {
    for (const slot of validKeys(slots)) {
      st.push({
        sql: 'INSERT OR IGNORE INTO lg_sent_reminder (reminder_key, item_key, due_at, sent_at) VALUES (?, ?, NULL, ?)',
        params: [`legacy:${id}:${slot}`, id, now],
      });
    }
  }
  const rows = st.length;
  if (legacy.allowSeed !== false) {
    if (todoSet.size > 0) st.push({ sql: META_INSERT, params: [seededMetaKey(SEEN_KINDS.todo), String(now)] });
    const hasCourseNotice = Array.from(noticeSet).some(isCourseNoticeId);
    if (hasCourseNotice || todoSet.size > 0) st.push({ sql: META_INSERT, params: [seededMetaKey(SEEN_KINDS.notice), String(now)] });
  }
  // 비교과·신청 기간은 앱만 알린다: 목록이 있으면(빈 목록 포함) 기준을 잡은 것이므로 백그라운드 설정과 관계없이 표시
  if (Array.isArray(legacy.seenProgramIds)) st.push({ sql: META_INSERT, params: [seededMetaKey(SEEN_KINDS.program), String(now)] });
  if (Array.isArray(legacy.notifiedPeriodIds)) st.push({ sql: META_INSERT, params: [seededMetaKey(SEEN_KINDS.period), String(now)] });
  st.push({ sql: META_INSERT, params: [LEDGER_IMPORT_META_KEY, String(now)] });
  await db.batch(account, st);
  return { imported: true, rows };
}
