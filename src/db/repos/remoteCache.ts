// 원격 캐시 rc_* 매퍼·쓰기·읽기 (docs/db-redesign.md 1.5, 2단계: LMS)
// 쓰기는 CacheTx로만 한다(rc_* 밖은 CacheTx가 거부). 읽기는 LocalDbClient.query.
// 열 이름·scope는 src/db/migrations/001_init.sql과 정확히 맞춘다.
import type { AssignmentItem, Course, LectureItem, MaterialItem, NoticeItem } from '../../types';
import { parseLectureDeadline } from '../../services/lmsScraper';
import { isQuizItem } from '../../utils/lmsItems';
import { deadlineStatus, parseNoticeDate } from '../../utils/date';
import { sortAssignments, sortLectures, sortNotices } from '../../utils/lmsSort';
import type { CacheTx } from '../cacheTx';
import { guardHtmlCell, jsonCellFits, MAX_ATTACHMENTS_BYTES } from '../sizeGuard';
import type { AccountScope, LocalDbClient, SqlValue } from '../types';

/** sync_state.source 이름 */
export const LMS_SOURCES = {
  courses: 'lms_courses',
  portal: 'lms_portal_notices',
  todo: 'lms_todo',
  noticeDetail: 'lms_notice_detail',
} as const;

/** rc_*.scope 값 */
export const LMS_SCOPES = {
  courses: 'lms_courses',
  todo: 'lms_todo',
  portal: 'portal',
} as const;

export type CourseNoticeScope = typeof LMS_SCOPES.portal | typeof LMS_SCOPES.todo;

/** 사라진 할 일 표시(gone_at)를 얼마나 남겨 둘지. 지나면 행을 지운다 */
export const TODO_TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** 유한한 숫자만 정수 ms로, 아니면 null (NaN·Infinity는 자리표시자 검사에서 거부되므로) */
export function finiteMs(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null;
}

/** 'YYYY…' 문자열 시각 → ms (없거나 못 읽으면 null) */
function isoMs(s: string | null | undefined): number | null {
  return s ? finiteMs(new Date(s).getTime()) : null;
}

/** 공지·자료 게시일 → ms (못 읽으면 parseNoticeDate가 0 → null) */
function postedMs(dateStr: string | undefined): number | null {
  const ms = parseNoticeDate(dateStr || '');
  return ms ? finiteMs(ms) : null;
}

const nullIfEmpty = (s: string | undefined | null) => (s ? s : null);

// ---------- 매퍼 ----------

export function courseRow(c: Course, tx: CacheTx): Record<string, SqlValue> {
  return {
    course_id: c.course_id,
    title: c.course_nm || '',
    professor: nullIfEmpty(c.prof_nm),
    term: null,
    raw_json: JSON.stringify(c),
    scope: LMS_SCOPES.courses,
    sync_gen: tx.gen,
    fetched_at: tx.now,
  };
}

/** 과제·퀴즈의 rc_todo.kind (Java TodoListParser, tests/fixtures/lms_todo와 같음) */
export function assignmentKind(a: AssignmentItem): 'quiz' | 'assignment' {
  return isQuizItem(a) ? 'quiz' : 'assignment';
}

export function assignmentDueAt(a: AssignmentItem): number | null {
  return isoMs(a.deadlineDate);
}

export function lectureDueAt(l: LectureItem): number | null {
  return finiteMs(parseLectureDeadline(l.periodStr));
}

export function assignmentTodoRow(a: AssignmentItem, tx: CacheTx): Record<string, SqlValue> {
  return {
    item_id: a.id,
    course_id: nullIfEmpty(a.courseId),
    course_name: a.courseNm || '',
    kind: assignmentKind(a),
    title: a.title || '',
    due_at: assignmentDueAt(a),
    submitted: a.isSubmitted ? 1 : 0,
    progress: null,
    gone_at: null,
    raw_json: JSON.stringify(a),
    scope: LMS_SCOPES.todo,
    sync_gen: tx.gen,
    fetched_at: tx.now,
  };
}

export function lectureTodoRow(l: LectureItem, tx: CacheTx): Record<string, SqlValue> {
  return {
    item_id: l.id,
    course_id: nullIfEmpty(l.courseId),
    course_name: l.courseNm || '',
    kind: 'lecture',
    title: l.title || '',
    due_at: lectureDueAt(l),
    submitted: l.isAttended ? 1 : 0,
    progress: finiteMs(l.progressPercent) === null ? null : l.progressPercent,
    gone_at: null,
    raw_json: JSON.stringify(l),
    scope: LMS_SCOPES.todo,
    sync_gen: tx.gen,
    fetched_at: tx.now,
  };
}

/** 목록 raw_json: 본문·첨부·첨부 링크는 rc_course_notice_body로 (목록 읽기를 가볍게) */
function noticeListJson(n: NoticeItem): string {
  const { fullBody: _b, attachments: _a, attachmentLinks: _al, ...rest } = n;
  return JSON.stringify(rest);
}

/** 목록에서 온 기본값(fullBody = 제목) 말고 실제 본문이 있는지 */
export function hasNoticeBody(n: NoticeItem): boolean {
  return !!n.fullBody && n.fullBody !== n.title;
}

function hasAttachments(n: NoticeItem): boolean {
  return (Array.isArray(n.attachments) && n.attachments.length > 0) || (Array.isArray(n.attachmentLinks) && n.attachmentLinks.length > 0);
}

function noticeUrl(n: NoticeItem): string | null {
  const url = (n as any).url;
  return typeof url === 'string' && url ? url : null;
}

function encodeSummaryLines(lines: unknown): string | null {
  if (!Array.isArray(lines)) return null;
  return lines.map(s => String(s).replace(/\r?\n/g, ' ')).join('\n');
}

export function courseNoticeRow(n: NoticeItem, scope: CourseNoticeScope, tx: CacheTx): Record<string, SqlValue> {
  return {
    notice_id: n.id,
    course_id: nullIfEmpty(n.courseId),
    course_name: n.courseNm || '',
    title: n.title || '',
    author: nullIfEmpty(n.author),
    posted_at: postedMs(n.dateStr),
    url: noticeUrl(n),
    is_urgent: n.isUrgent ? 1 : 0,
    summary_lines: encodeSummaryLines(n.summaryLines),
    raw_json: noticeListJson(n),
    scope,
    sync_gen: tx.gen,
    fetched_at: tx.now,
  };
}

/** 본문·첨부 중 있는 열만 (없는 쪽은 이전에 받아 둔 값을 덮어쓰지 않음) */
function noticeBodyRow(n: NoticeItem, now: number): Record<string, SqlValue> | null {
  const row: Record<string, SqlValue> = { notice_id: n.id };
  if (hasNoticeBody(n)) row.body_html = guardHtmlCell(n.fullBody, 'rc_course_notice_body.body_html');
  if (hasAttachments(n)) {
    // attachmentLinks가 있으면 [{name, url}] 형식으로, 없으면 기존 string[] 형식으로 저장 (하위 호환)
    const payload = n.attachmentLinks && n.attachmentLinks.length > 0 ? n.attachmentLinks : n.attachments;
    const json = JSON.stringify(payload);
    if (jsonCellFits(json, 'rc_course_notice_body.attachments_json', MAX_ATTACHMENTS_BYTES)) row.attachments_json = json;
  }
  if (Object.keys(row).length === 1) return null;
  row.fetched_at = now;
  return row;
}

export function materialRow(m: MaterialItem, tx: CacheTx): Record<string, SqlValue> {
  return {
    material_id: m.id,
    course_id: nullIfEmpty(m.courseId),
    course_name: m.courseNm || '',
    title: m.title || '',
    posted_at: postedMs(m.dateStr),
    url: null,
    raw_json: JSON.stringify(m),
    scope: LMS_SCOPES.todo,
    sync_gen: tx.gen,
    fetched_at: tx.now,
  };
}

// ---------- 쓰기 (CacheTx) ----------

export function writeCourses(tx: CacheTx, courses: Course[]): void {
  for (const c of courses) {
    if (!c?.course_id) continue;
    tx.upsert('rc_course', ['course_id'], courseRow(c, tx));
  }
  tx.sweepScope('rc_course', LMS_SCOPES.courses);
}

/**
 * rc_todo 행 upsert: 더 최신 시각(워커 갱신 등)의 행을 오래된 응답으로 덮어쓰지 않고(fetched_at <= tx.now),
 * 이미 확인된 제출 완료(submitted = 1)는 complete 조회 부분 실패로 0으로 되돌아가지 않게 보존한다.
 */
function upsertTodoRow(tx: CacheTx, row: Record<string, SqlValue>): void {
  const cols = Object.keys(row);
  tx.exec(
    `INSERT OR IGNORE INTO rc_todo (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    cols.map(c => row[c])
  );
  tx.exec(
    'UPDATE rc_todo SET course_id = ?, course_name = ?, kind = ?, title = ?, due_at = ?, ' +
      'submitted = CASE WHEN submitted = 1 THEN 1 ELSE ? END, progress = ?, gone_at = NULL, ' +
      'raw_json = ?, scope = ?, sync_gen = ?, fetched_at = ? WHERE item_id = ? AND fetched_at <= ?',
    [
      row.course_id,
      row.course_name,
      row.kind,
      row.title,
      row.due_at,
      row.submitted,
      row.progress,
      row.raw_json,
      row.scope,
      row.sync_gen,
      row.fetched_at,
      row.item_id,
      tx.now,
    ]
  );
}

/**
 * 과제·퀴즈·강의. 다시 보인 항목은 gone_at을 지우고(복구), 이번 목록에 없는 항목은 gone_at을 남긴다.
 * 오래된 표시(TODO_TOMBSTONE_TTL_MS)는 지운다.
 */
export function writeLmsTodo(tx: CacheTx, assignments: AssignmentItem[], lectures: LectureItem[]): void {
  for (const a of assignments) if (a?.id) upsertTodoRow(tx, assignmentTodoRow(a, tx));
  for (const l of lectures) if (l?.id) upsertTodoRow(tx, lectureTodoRow(l, tx));
  tx.markGoneOutsideScope('rc_todo', LMS_SCOPES.todo);
  tx.exec('DELETE FROM rc_todo WHERE scope = ? AND gone_at IS NOT NULL AND gone_at < ?', [LMS_SCOPES.todo, tx.now - TODO_TOMBSTONE_TTL_MS]);
}

/** 본문 행이 가리키는 공지가 없으면 지운다 */
function pruneOrphanNoticeBodies(tx: CacheTx): void {
  tx.exec(
    'DELETE FROM rc_course_notice_body WHERE NOT EXISTS (SELECT 1 FROM rc_course_notice c WHERE c.notice_id = rc_course_notice_body.notice_id)'
  );
}

/**
 * 공지 목록 한 scope('portal' | 'lms_todo'). 본문·첨부는 있을 때만 쓰고(이전에 받은 본문 보존),
 * 목록에서 사라진 공지와 그 본문은 지운다.
 */
export function writeCourseNotices(tx: CacheTx, notices: NoticeItem[], scope: CourseNoticeScope): void {
  for (const n of notices) {
    if (!n?.id) continue;
    const row = courseNoticeRow(n, scope, tx);
    if (hasNoticeBody(n)) {
      // url이 비어 있으면 기존 url을 지우지 않도록 열을 생략한다 (신규 행은 테이블 기본값 NULL)
      if (row.url === null) {
        const { url: _skip, ...rowWithoutUrl } = row;
        tx.upsert('rc_course_notice', ['notice_id'], rowWithoutUrl);
      } else {
        tx.upsert('rc_course_notice', ['notice_id'], row);
      }
    } else {
      const cols = Object.keys(row);
      tx.exec(
        `INSERT OR IGNORE INTO rc_course_notice (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        cols.map(c => row[c])
      );
      tx.exec(
        'UPDATE rc_course_notice SET course_id = ?, course_name = ?, title = ?, ' +
          'author = CASE WHEN EXISTS (SELECT 1 FROM rc_course_notice_body b WHERE b.notice_id = rc_course_notice.notice_id AND b.body_html IS NOT NULL) THEN COALESCE(author, ?) ELSE ? END, ' +
          'posted_at = COALESCE(?, posted_at), ' +
          'url = COALESCE(?, url), ' +
          'is_urgent = CASE WHEN ? = 1 THEN 1 WHEN EXISTS (SELECT 1 FROM rc_course_notice_body b WHERE b.notice_id = rc_course_notice.notice_id AND b.body_html IS NOT NULL) THEN is_urgent ELSE 0 END, ' +
          'summary_lines = CASE WHEN EXISTS (SELECT 1 FROM rc_course_notice_body b WHERE b.notice_id = rc_course_notice.notice_id AND b.body_html IS NOT NULL) THEN COALESCE(summary_lines, ?) ELSE ? END, ' +
          'raw_json = ?, scope = ?, sync_gen = ?, fetched_at = ? WHERE notice_id = ?',
        [
          row.course_id,
          row.course_name,
          row.title,
          row.author,
          row.author,
          row.posted_at,
          row.url,
          row.is_urgent,
          row.summary_lines,
          row.summary_lines,
          row.raw_json,
          row.scope,
          row.sync_gen,
          row.fetched_at,
          row.notice_id,
        ]
      );
    }
    const body = noticeBodyRow(n, tx.now);
    if (body) tx.upsert('rc_course_notice_body', ['notice_id'], body);
  }
  tx.sweepScope('rc_course_notice', scope);
  pruneOrphanNoticeBodies(tx);
}

/**
 * 공지 상세(본문 받기·기기 안 요약)를 반영. 목록에 있는 공지만 갱신한다(scope·sync_gen은 유지).
 * 목록에 없는 공지는 본문도 넣지 않는다(동기화가 먼저 지웠으면 고아 본문이 남지 않게).
 */
export function writeNoticeDetails(tx: CacheTx, notices: NoticeItem[]): void {
  for (const n of notices) {
    if (!n?.id) continue;
    tx.exec(
      'UPDATE rc_course_notice SET title = ?, author = ?, posted_at = ?, is_urgent = ?, summary_lines = ?, raw_json = ?, fetched_at = ? WHERE notice_id = ?',
      [
        n.title || '',
        nullIfEmpty(n.author),
        postedMs(n.dateStr),
        n.isUrgent ? 1 : 0,
        encodeSummaryLines(n.summaryLines),
        noticeListJson(n),
        tx.now,
        n.id,
      ]
    );
    const body = noticeBodyRow(n, tx.now);
    if (!body) continue;
    const cols = Object.keys(body);
    tx.exec(
      `INSERT OR IGNORE INTO rc_course_notice_body (${cols.join(', ')}) SELECT ${cols.map(() => '?').join(', ')} WHERE EXISTS (SELECT 1 FROM rc_course_notice WHERE notice_id = ?)`,
      [...cols.map(c => body[c]), n.id]
    );
    const rest = cols.filter(c => c !== 'notice_id');
    tx.exec(`UPDATE rc_course_notice_body SET ${rest.map(c => `${c} = ?`).join(', ')} WHERE notice_id = ?`, [...rest.map(c => body[c]), n.id]);
  }
}

export function writeMaterials(tx: CacheTx, materials: MaterialItem[]): void {
  for (const m of materials) if (m?.id) tx.upsert('rc_material', ['material_id'], materialRow(m, tx));
  tx.sweepScope('rc_material', LMS_SCOPES.todo);
}

// ---------- 읽기 ----------

export interface LmsSnapshot {
  courses: Course[];
  assignments: AssignmentItem[];
  lectures: LectureItem[];
  notices: NoticeItem[];
  materials: MaterialItem[];
}

function parseJson<T>(text: unknown): T | null {
  if (typeof text !== 'string' || !text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** 공지 목록 SQL. 큰 열(rc_course_notice_body.body_html)은 넣지 않는다: 한 행이 커져 CursorWindow(2MB)를 넘지 않게 */
export const COURSE_NOTICE_LIST_SQL =
  'SELECT notice_id, raw_json, title, author, is_urgent, summary_lines FROM rc_course_notice ORDER BY (posted_at IS NULL), posted_at DESC, rowid';
const NOTICE_BODY_SQL = 'SELECT notice_id, body_html FROM rc_course_notice_body';
const NOTICE_ATTACHMENT_SQL = 'SELECT notice_id, attachments_json FROM rc_course_notice_body WHERE attachments_json IS NOT NULL';

export interface TodoDbRow {
  item_id: string;
  course_id: string | null;
  course_name: string;
  kind: string;
  title: string;
  due_at: number | null;
  submitted: number;
  progress: number | null;
  raw_json: string | null;
}

/** 할 일 목록 SQL. 정규 열이 기준이고 raw_json은 정규 열에 없는 값(배점·설명 등)만 채운다 */
export const TODO_LIST_SQL =
  'SELECT item_id, course_id, course_name, kind, title, due_at, submitted, progress, raw_json FROM rc_todo WHERE gone_at IS NULL ORDER BY rowid';

/** ms → LMS가 쓰는 현지 시각 모양 'YYYY.MM.DD HH:mm:ss' (parseLectureDeadline이 같은 ms로 되돌림) */
function lmsStamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const dueOf = (r: TodoDbRow): number | null => (r.due_at === null || r.due_at === undefined ? null : finiteMs(Number(r.due_at)));

/**
 * rc_todo 행 → 과제·퀴즈. 워커(WorkerTodoSql.java)는 정규 열만 고치므로 정규 열이 raw_json보다 최신이다:
 * 새로 넣은 행은 raw_json이 NULL이고, 제출 완료·마감 연장 행의 raw_json은 예전 값이다.
 */
export function assignmentFromTodoRow(r: TodoDbRow, nowMs: number): AssignmentItem {
  const base = parseJson<AssignmentItem>(r.raw_json);
  const isSubmitted = Number(r.submitted) === 1;
  const due = dueOf(r);
  const dueChanged = !base || (due !== null && assignmentDueAt(base) !== due);
  const title = r.title || base?.title || '';
  const item: AssignmentItem = {
    ...(base ?? { scoreText: '배점 미공개', deadlineStr: '', deadlineDate: null, description: '' }),
    id: r.item_id,
    courseId: r.course_id ?? base?.courseId ?? '',
    courseNm: r.course_name || base?.courseNm || '',
    title,
    isSubmitted,
  } as AssignmentItem;
  if (dueChanged && due !== null) {
    item.deadlineDate = new Date(due).toISOString();
    item.deadlineStr = lmsStamp(due);
  }
  if (!dueChanged && base && Boolean(base.isSubmitted) === isSubmitted) return item;
  // 제출 상태나 마감이 바뀐 행: 거기서 나온 글자(배지·남은 시간·상태·설명)를 한꺼번에 다시 만든다 (lmsScraper parseTodoListHtml과 같은 문구)
  const isQuiz = r.kind === 'quiz' || isQuizItem(item);
  const status = deadlineStatus(item.deadlineDate ? new Date(item.deadlineDate).getTime() : NaN, isSubmitted, new Date(nowMs));
  item.ddayBadgeText = status.badgeText;
  item.badgeType = status.badgeType;
  item.timeLeftText = status.timeLeftText;
  item.statusInfo = isSubmitted ? '제출완료' : isQuiz ? (status.badgeText === '마감 지남' ? '마감됨' : '미응시') : '미제출';
  item.description = isQuiz
    ? `종료 시한: ${item.deadlineStr}\n유형: ${title.startsWith('[시험]') ? '시험' : '퀴즈'}`
    : `마감 기한: ${item.deadlineStr}\n제출 상태: ${item.statusInfo}`;
  return item;
}

/** rc_todo 행 → 온라인 강의 (정규 열 우선, 위와 같은 까닭) */
export function lectureFromTodoRow(r: TodoDbRow): LectureItem {
  const base = parseJson<LectureItem>(r.raw_json);
  const isAttended = Number(r.submitted) === 1;
  const rawProgress = r.progress !== null && r.progress !== undefined ? Number(r.progress) : (base?.progressPercent ?? 0);
  // 워커 SQL_COMPLETE는 submitted = 1만 바꾸고 progress를 남길 수 있어, 출석 완료면 최소 100%로 맞춤
  const progressPercent = isAttended ? Math.max(100, rawProgress) : rawProgress;
  const due = dueOf(r);
  const item = {
    ...(base ?? { periodStr: '' }),
    id: r.item_id,
    courseId: r.course_id ?? base?.courseId ?? '',
    courseNm: r.course_name || base?.courseNm || '',
    title: r.title || base?.title || '',
    isAttended,
    progressPercent,
  } as LectureItem;
  if (due !== null && (!base || lectureDueAt(base) !== due)) item.periodStr = `~ ${lmsStamp(due)}`;
  if (!base || Boolean(base.isAttended) !== isAttended || base.progressPercent !== progressPercent) {
    item.statusInfo = isAttended ? '출석 완료' : progressPercent > 0 ? `진행중 (${progressPercent}%)` : '미수강';
    item.timeStr = `${progressPercent}%`;
  }
  return item;
}

/** 마지막으로 LMS를 성공적으로 받은 시각. 한 번도 없으면 null (워커의 부분 갱신은 sync_state를 올리지 않는다) */
export async function readLmsLastSyncAt(db: LocalDbClient, account: AccountScope): Promise<number | null> {
  const rows = await db.query<{ at: number | null }>(
    account,
    "SELECT MAX(last_ok_at) AS at FROM sync_state WHERE source IN ('lms_courses', 'lms_todo', 'lms_portal_notices')"
  );
  const at = rows[0]?.at;
  return at === null || at === undefined ? null : finiteMs(Number(at));
}

/** DB에서 LMS 화면 데이터를 되살린다 (사라진 할 일 제외). 정렬은 동기화 직후 화면과 같은 규칙 (utils/lmsSort) */
export async function readLmsSnapshot(db: LocalDbClient, account: AccountScope, nowMs: number = Date.now()): Promise<LmsSnapshot> {
  const [courseRows, todoRows, noticeRows, materialRows, bodyRows, attachmentRows] = await Promise.all([
    // 과목·자료는 처음 받은 순서(= 학교 서버가 준 순서)로
    db.query<{ raw_json: string }>(account, 'SELECT raw_json FROM rc_course ORDER BY rowid'),
    db.query<TodoDbRow>(account, TODO_LIST_SQL),
    db.query<{
      notice_id: string;
      raw_json: string;
      title: string;
      author: string | null;
      is_urgent: number;
      summary_lines: string | null;
    }>(account, COURSE_NOTICE_LIST_SQL),
    db.query<{ raw_json: string }>(account, 'SELECT raw_json FROM rc_material ORDER BY rowid'),
    db.query<{ notice_id: string; body_html: string | null }>(account, NOTICE_BODY_SQL),
    db.query<{ notice_id: string; attachments_json: string | null }>(account, NOTICE_ATTACHMENT_SQL),
  ]);
  const bodyById = new Map(bodyRows.map(r => [r.notice_id, r.body_html]));
  const attachmentsById = new Map(attachmentRows.map(r => [r.notice_id, r.attachments_json]));
  const courses = courseRows.map(r => parseJson<Course>(r.raw_json)).filter(Boolean) as Course[];
  const assignments: AssignmentItem[] = [];
  const lectures: LectureItem[] = [];
  for (const r of todoRows) {
    if (r.kind === 'lecture') lectures.push(lectureFromTodoRow(r));
    else assignments.push(assignmentFromTodoRow(r, nowMs));
  }
  const notices: NoticeItem[] = [];
  for (const r of noticeRows) {
    const base = parseJson<Omit<NoticeItem, 'fullBody' | 'attachments' | 'attachmentLinks'>>(r.raw_json);
    if (!base) continue;
    const rawAtt = parseJson<unknown[]>(attachmentsById.get(r.notice_id)) ?? [];
    const attachments: string[] = [];
    const attachmentLinks: Array<{ name: string; url: string }> = [];
    for (const item of rawAtt) {
      if (typeof item === 'string' && item) {
        if (!attachments.includes(item)) attachments.push(item);
      } else if (item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string') {
        const name = (item as { name: string }).name;
        const url = typeof (item as { url?: unknown }).url === 'string' ? (item as { url: string }).url : '';
        if (name && !attachments.includes(name)) attachments.push(name);
        if (name) attachmentLinks.push({ name, url });
      }
    }
    notices.push({
      ...base,
      title: r.title ?? base.title,
      author: r.author ?? base.author ?? '',
      isUrgent: Boolean(r.is_urgent),
      summaryLines: r.summary_lines !== null ? (r.summary_lines ? r.summary_lines.split('\n') : []) : (base.summaryLines ?? []),
      fullBody: bodyById.get(r.notice_id) ?? base.title ?? r.title,
      attachments,
      ...(attachmentLinks.length > 0 ? { attachmentLinks } : {}),
    } as NoticeItem);
  }
  const materials = materialRows.map(r => parseJson<MaterialItem>(r.raw_json)).filter(Boolean) as MaterialItem[];
  return {
    courses,
    assignments: sortAssignments(assignments, nowMs),
    lectures: sortLectures(lectures, nowMs),
    notices: sortNotices(notices),
    materials,
  };
}
