// 학교 공지(홈페이지 게시판) 원격 캐시 rc_school_notice + 출처별 기준 번호 lg_school_baseline (5단계, docs/db-redesign.md 8절)
// 화면의 homepage 값을 여기 쓰고, 앱을 다시 켜면 readHomepageSnapshot으로 되살린다 (8단계부터 DB가 유일한 저장소).
// - lg_school_baseline은 앱 쪽 열(baseline_no·last_seen_no)만 쓴다. worker_notified_no는 백그라운드 워커 전용(6~7단계)이라 건드리지 않는다.
// - 로그인할 때 게스트 DB의 공지 캐시·기준 번호를 계정 DB로 옮기는 import도 여기 둔다. 읽음(us_read·us_read_from)은
//   3단계 carryPublicUserState가 넘기므로 다루지 않는다(CacheTx도 us_*를 거부).
import type { HomepageData, HomepageNotice } from '../../types';
import type { CacheTx } from '../cacheTx';
import type { AccountScope, LocalDbClient, SqlValue } from '../types';
import { readHomepageScheduleSnapshot } from './events';

export const SCHOOL_NOTICE_SOURCE = 'school_notices';
export const SCHOOL_NOTICE_SCOPE = 'school_notices';

export interface SchoolNoticeRow {
  source_id: string;
  no: string;
  no_num: number | null;
  title: string;
  author: string | null;
  posted_on: string | null;
  seen_on: string | null;
  pinned: number;
  url: string | null;
  raw_json: string;
}

export interface SchoolBaselineRow {
  source_id: string;
  baseline_no: number | null;
  last_seen_no: number | null;
}

export interface SchoolWriteInput {
  notices: SchoolNoticeRow[];
  baselines: SchoolBaselineRow[];
}

/** raw_json: 목록 순서(ord)와 정규 열이 없는 값. SQL에서는 해석하지 않는다(json_* 금지) */
interface NoticeExtra {
  ord: number;
  extUrl?: string;
  period?: string;
}

const intOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null; // Number(null) = 0 이라 먼저 거름
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

/**
 * 글 번호 → 정수. 숫자가 아니면 NULL(NULL > last_seen_no는 거짓이라 새 글에서 빠짐).
 * findNewNotices는 비숫자 번호를 NaN 비교로 새 글로 통과시키지만, 파서(TS parseBoardList·Java SchoolNoticeParser)가
 * 숫자 번호만 내므로 실제 결과는 같다. DB 쪽이 더 보수적이다
 */
export function noticeNoNum(artclNo: string): number | null {
  if (!/^\d+$/.test(artclNo || '')) return null;
  const n = Number(artclNo);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * homepage → 쓸 행. 같은 출처에 같은 글 번호가 두 번 오면(고정 공지가 일반 목록에도 나옴) 처음 것만 쓴다.
 * 공지 목록이 하나도 없으면(아직 받은 적 없음) null: 쓰지 않는다(이전 행을 쓸어내지 않게).
 */
export function schoolWriteInput(hp: HomepageData | undefined): SchoolWriteInput | null {
  const lists = hp?.notices || {};
  const sources = Object.keys(lists).sort();
  if (!sources.some(s => (lists[s] || []).length > 0)) return null;
  const notices: SchoolNoticeRow[] = [];
  for (const sourceId of sources) {
    const seen = new Set<string>();
    (lists[sourceId] || []).forEach((n, ord) => {
      const no = String(n.artclNo || '');
      if (!no || seen.has(no)) return;
      seen.add(no);
      const extra: NoticeExtra = { ord };
      if (n.extUrl) extra.extUrl = n.extUrl;
      if (n.period) extra.period = n.period;
      notices.push({
        source_id: sourceId,
        no,
        no_num: noticeNoNum(no),
        title: n.title || '',
        author: n.author || null,
        posted_on: n.dateStr || null,
        seen_on: n.seenDate || null,
        pinned: n.pinned ? 1 : 0,
        url: n.url || null,
        raw_json: JSON.stringify(extra),
      });
    });
  }
  // 목록은 있는데 쓸 글이 하나도 없으면(번호가 모두 비어 있는 비정상 목록) 쓰지 않는다: 이전 행을 쓸어내지 않게
  if (!notices.length) return null;
  const ids = new Set([...Object.keys(hp?.lastSeenArtclNo || {}), ...Object.keys(hp?.readBaseline || {}), ...sources]);
  const baselines = [...ids].sort().map(id => ({
    source_id: id,
    baseline_no: intOrNull(hp?.readBaseline?.[id]),
    last_seen_no: intOrNull(hp?.lastSeenArtclNo?.[id]),
  }));
  return { notices, baselines };
}

export function schoolInputSignature(input: SchoolWriteInput): string {
  return JSON.stringify(input);
}

/** last_seen_no를 MAX로만 올리는 식 (NULL이면 새 값, 새 값이 NULL이면 그대로). 3.8.x에서 되는 CASE */
const RAISE_LAST_SEEN = 'last_seen_no = CASE WHEN last_seen_no IS NULL OR last_seen_no < ? THEN ? ELSE last_seen_no END';

/**
 * 화면 값 전체를 쓴다: 공지는 upsert 뒤 쓸어내기(화면 목록이 기준), 기준 번호는
 *  - baseline_no: 화면 값(출처를 꺼서 화면에서 지운 기준은 NULL로. 다시 켜면 처음 켠 것처럼 기준을 다시 잡는 dropUnfollowed와 같음)
 *  - last_seen_no: MAX로만 올림(high-water mark, 7단계 워커 기준 MAX(last_seen_no, worker_notified_no)가 내려가지 않게)
 */
export function writeSchoolNotices(tx: CacheTx, input: SchoolWriteInput): void {
  for (const r of input.notices) {
    const row: Record<string, SqlValue> = { ...r, scope: SCHOOL_NOTICE_SCOPE, sync_gen: tx.gen, fetched_at: tx.now };
    tx.upsert('rc_school_notice', ['source_id', 'no'], row);
  }
  tx.sweepScope('rc_school_notice', SCHOOL_NOTICE_SCOPE);
  for (const b of input.baselines) {
    tx.exec('INSERT OR IGNORE INTO lg_school_baseline (source_id, baseline_no, last_seen_no, set_at) VALUES (?, ?, ?, ?)', [
      b.source_id,
      b.baseline_no,
      b.last_seen_no,
      tx.now,
    ]);
    tx.exec(`UPDATE lg_school_baseline SET baseline_no = ?, ${RAISE_LAST_SEEN}, set_at = ? WHERE source_id = ?`, [
      b.baseline_no,
      b.last_seen_no,
      b.last_seen_no,
      tx.now,
      b.source_id,
    ]);
  }
  const ids = input.baselines.map(b => b.source_id);
  tx.exec(
    `UPDATE lg_school_baseline SET baseline_no = NULL, set_at = ? WHERE baseline_no IS NOT NULL${
      ids.length ? ` AND source_id NOT IN (${ids.map(() => '?').join(', ')})` : ''
    }`,
    [tx.now, ...ids]
  );
}

export const SCHOOL_NOTICE_COLUMNS = 'source_id, no, no_num, title, author, posted_on, seen_on, pinned, url, raw_json';
export const SCHOOL_NOTICES_SQL = `SELECT ${SCHOOL_NOTICE_COLUMNS} FROM rc_school_notice`;
export const SCHOOL_BASELINES_SQL = 'SELECT source_id, baseline_no, last_seen_no FROM lg_school_baseline';
export const SCHOOL_TABLES = ['rc_school_notice', 'lg_school_baseline'];

function parseExtra(json: unknown): NoticeExtra {
  if (typeof json !== 'string' || !json) return { ord: 0 };
  try {
    const v = JSON.parse(json);
    return v && typeof v === 'object' ? { ord: Number(v.ord) || 0, extUrl: v.extUrl, period: v.period } : { ord: 0 };
  } catch {
    return { ord: 0 };
  }
}

/** rc_school_notice 행 → HomepageNotice (목록 순서 복원용 ord 함께) */
export function noticeFromRow(r: SchoolNoticeRow): { ord: number; notice: HomepageNotice } {
  const extra = parseExtra(r.raw_json);
  const n: HomepageNotice = {
    boardId: String(r.source_id),
    artclNo: String(r.no),
    title: r.title || '',
    author: r.author || '',
    dateStr: r.posted_on || '',
    pinned: Number(r.pinned) === 1,
    url: r.url || '',
  };
  if (r.seen_on) n.seenDate = r.seen_on;
  if (extra.extUrl) n.extUrl = extra.extUrl;
  if (extra.period) n.period = extra.period;
  return { ord: extra.ord, notice: n };
}

export interface SchoolSnapshot {
  notices: Record<string, HomepageNotice[]>;
  /** last_seen_no가 있는 출처 (화면에서 끈 출처도 high-water mark가 남는다) */
  lastSeenArtclNo: Record<string, number>;
  readBaseline: Record<string, number>;
}

export async function readSchoolSnapshot(db: LocalDbClient, account: AccountScope): Promise<SchoolSnapshot> {
  const [rows, bases] = await Promise.all([
    db.query<SchoolNoticeRow>(account, SCHOOL_NOTICES_SQL),
    db.query<SchoolBaselineRow>(account, SCHOOL_BASELINES_SQL),
  ]);
  const grouped: Record<string, { ord: number; notice: HomepageNotice }[]> = {};
  for (const r of rows) (grouped[r.source_id] ||= []).push(noticeFromRow(r));
  const notices: Record<string, HomepageNotice[]> = {};
  for (const [id, list] of Object.entries(grouped)) notices[id] = list.sort((a, b) => a.ord - b.ord).map(x => x.notice);
  const lastSeenArtclNo: Record<string, number> = {};
  const readBaseline: Record<string, number> = {};
  for (const b of bases) {
    if (b.last_seen_no !== null && b.last_seen_no !== undefined) lastSeenArtclNo[b.source_id] = Number(b.last_seen_no);
    if (b.baseline_no !== null && b.baseline_no !== undefined) readBaseline[b.source_id] = Number(b.baseline_no);
  }
  return { notices, lastSeenArtclNo, readBaseline };
}

export const SCHOOL_LAST_OK_SQL = 'SELECT last_ok_at FROM sync_state WHERE source = ?';

/** 학교 공지를 마지막으로 받은 시각 (없으면 null) */
export async function readSchoolNoticesFetchedAt(db: LocalDbClient, account: AccountScope): Promise<number | null> {
  const at = Number((await db.query<{ last_ok_at: number | null }>(account, SCHOOL_LAST_OK_SQL, [SCHOOL_NOTICE_SOURCE]))[0]?.last_ok_at ?? 0);
  return at > 0 ? at : null;
}

/**
 * HomepageData 전체 복원: 공지(rc_school_notice) + 기준 번호(lg_school_baseline) + 학사일정(rc_event) + 받은 시각(sync_state).
 * 받은 적이 없으면 undefined.
 *
 * followedIds: 지금 받는 출처(followedSources). lg_school_baseline.last_seen_no는 끈 출처의 값도 남는 high-water mark라서
 * 그대로 화면에 되돌리면, 껐던 출처를 다시 켤 때 '처음 받는 출처'가 아니라 '이만큼 봤던 출처'가 되어 그 사이 글이 모두 새 글로 잡힌다.
 * 그래서 받는 출처이면서 저장된 글이 있는 출처의 번호만 되돌린다 (DB 값은 내리지 않음).
 */
export async function readHomepageSnapshot(
  db: LocalDbClient,
  account: AccountScope,
  opts: { followedIds?: Iterable<string> } = {}
): Promise<HomepageData | undefined> {
  const [school, schedule, noticesAt] = await Promise.all([
    readSchoolSnapshot(db, account),
    readHomepageScheduleSnapshot(db, account),
    readSchoolNoticesFetchedAt(db, account),
  ]);
  const followed = opts.followedIds ? new Set(opts.followedIds) : null;
  const pick = <V>(r: Record<string, V>, keep: (id: string) => boolean): Record<string, V> => Object.fromEntries(Object.entries(r).filter(([id]) => keep(id)));
  const notices = pick(school.notices, id => !followed || followed.has(id));
  const hasNotices = Object.keys(notices).length > 0;
  if (!hasNotices && !Object.keys(schedule.schedules).length) return undefined;
  const hp: HomepageData = {
    schedules: schedule.schedules,
    notices,
    lastSeenArtclNo: pick(school.lastSeenArtclNo, id => id in notices),
    readBaseline: pick(school.readBaseline, id => id in notices),
  };
  if (schedule.scheduleFetchedAt) hp.scheduleFetchedAt = schedule.scheduleFetchedAt;
  // 저장된 글이 없으면 받은 시각도 되돌리지 않는다: 다음 확인 때 바로 다시 받게
  if (hasNotices && noticesAt) hp.noticesFetchedAt = noticesAt;
  return hp;
}

/**
 * 새 글 판단(findNewNotices와 같은 규칙): 앱이 본 가장 큰 번호(last_seen_no)보다 큰 글.
 * 기준이 없거나 0이면(처음 받는 출처) 없음. 결과는 목록 순서.
 */
export const NEW_SCHOOL_NOTICES_SQL =
  `SELECT ${SCHOOL_NOTICE_COLUMNS.split(', ').map(c => `n.${c}`).join(', ')} FROM rc_school_notice n ` +
  'JOIN lg_school_baseline b ON b.source_id = n.source_id ' +
  'WHERE n.source_id = ? AND b.last_seen_no > 0 AND n.no_num > b.last_seen_no';

export async function newSchoolNotices(db: LocalDbClient, account: AccountScope, sourceId: string): Promise<HomepageNotice[]> {
  const rows = await db.query<SchoolNoticeRow>(account, NEW_SCHOOL_NOTICES_SQL, [sourceId]);
  return rows
    .map(noticeFromRow)
    .sort((a, b) => a.ord - b.ord)
    .map(x => x.notice);
}

// ---------- 게스트 → 계정 import ----------

export const SCHOOL_IMPORT_ROWS_SQL = `SELECT ${SCHOOL_NOTICE_COLUMNS} FROM rc_school_notice`;

/**
 * 게스트 DB에서 읽은 공지·기준 번호를 계정 DB에 넣는 문장 (멱등: 두 번 해도 같다).
 * - 공지: INSERT OR IGNORE (계정 DB에 이미 있는 행이 우선). sync_gen 0이라 화면 값으로 다시 쓰면 화면에 없는 글은 쓸려 나간다
 * - baseline_no: 계정 값이 없을 때만 게스트 값
 * - last_seen_no: 둘 중 큰 값, worker_notified_no는 건드리지 않음
 */
export function writeGuestImport(tx: CacheTx, notices: SchoolNoticeRow[], baselines: SchoolBaselineRow[]): void {
  for (const r of notices) {
    if (!r || typeof r.source_id !== 'string' || typeof r.no !== 'string' || !r.source_id || !r.no) continue;
    tx.exec(
      `INSERT OR IGNORE INTO rc_school_notice (${SCHOOL_NOTICE_COLUMNS}, scope, sync_gen, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        r.source_id,
        r.no,
        intOrNull(r.no_num),
        r.title || '',
        r.author ?? null,
        r.posted_on ?? null,
        r.seen_on ?? null,
        Number(r.pinned) === 1 ? 1 : 0,
        r.url ?? null,
        r.raw_json ?? null,
        SCHOOL_NOTICE_SCOPE,
        0,
        tx.now,
      ]
    );
  }
  for (const b of baselines) {
    if (!b || typeof b.source_id !== 'string' || !b.source_id) continue;
    const base = intOrNull(b.baseline_no);
    const last = intOrNull(b.last_seen_no);
    if (base === null && last === null) continue;
    tx.exec('INSERT OR IGNORE INTO lg_school_baseline (source_id, baseline_no, last_seen_no, set_at) VALUES (?, ?, ?, ?)', [
      b.source_id,
      base,
      last,
      tx.now,
    ]);
    tx.exec(`UPDATE lg_school_baseline SET baseline_no = COALESCE(baseline_no, ?), ${RAISE_LAST_SEEN} WHERE source_id = ?`, [
      base,
      last,
      last,
      b.source_id,
    ]);
  }
}
