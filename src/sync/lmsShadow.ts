// LMS 동기화 결과를 SQLite 원격 캐시에 쓰기 (docs/db-redesign.md 5절)
// 화면은 메모리 상태를 그리고, 앱을 다시 켜면 이 DB에서 되살린다(services/appStateDb). 쓰기는 best-effort로 하고 호출하는 쪽은 기다리지 않는다.
// 이 폴더는 사용자 상태(db/repos/userState)를 import할 수 없다 (tests/check_import_boundaries.mjs). rc_*·sync_state만 쓴다.
import type { AssignmentItem, Course, LectureItem, MaterialItem, NoticeItem } from '../types';
import { getLocalDb } from '../db';
import { accountScopeFor, GUEST_SCOPE, normalizeUserId, type AccountScope, type LocalDbClient } from '../db/types';
import { recordSyncFailure, runSync, SyncAbortedError, waitForPendingSyncs, type CacheTx } from '../db/cacheTx';
import { LMS_SCOPES, LMS_SOURCES, writeCourseNotices, writeCourses, writeLmsTodo, writeMaterials, writeNoticeDetails } from '../db/repos/remoteCache';

export interface ShadowDeps {
  /** 테스트에서 nodeDriver를 넘긴다. 없으면 getLocalDb() */
  db?: LocalDbClient;
  /** batch 직전에 확인: false면 기록하지 않음 (동기화 도중 로그아웃·계정 전환) */
  isCurrent?: () => boolean;
  now?: () => number;
}

export interface LmsShadowInput {
  courses: Course[];
  coursesOk: boolean;
  /** 포털 공지(scope 'portal'). 받은 목록에 캐시된 본문을 합친 값 */
  portalNotices: NoticeItem[];
  portalOk: boolean;
  /** 할 일 목록에서 온 과제·퀴즈·강의·과목 공지·자료실 */
  assignments: AssignmentItem[];
  lectures: LectureItem[];
  todoNotices: NoticeItem[];
  materials: MaterialItem[];
  todoOk: boolean;
  /** 완료 목록까지 받아 제출 여부가 확실함: 미제출로도 고침. 아니면 이미 확인한 제출 완료를 보존 */
  submittedKnown?: boolean;
  /** doTodoList 요청을 보낸 시각(ms). 워커 부분 갱신과 fetched_at 비교 기준을 맞추기 위해 사용 */
  todoFetchedAt?: number;
}

export interface LmsShadowResult {
  written: string[];
  failed: string[];
  skipped?: 'guest' | 'not_current';
}

/**
 * 지금 파일을 지우는 중인 계정(정규화 아이디). 그동안 끝나는 그림자 쓰기는 기록하지 않는다.
 * 삭제가 끝난 뒤 늦게 도착한 쓰기는 호출하는 쪽의 isCurrent(로그인 상태 확인)가 막는다.
 */
const deleting = new Map<string, number>();

/**
 * 계정별 로그아웃 삭제 세대 번호(정규화 아이디 기준, 동기 증가).
 * shadowWrite* 진입 직후(await resolveAccount 이전)에 이 번호를 캡처해 두면,
 * WebCrypto 해시 완료 순서가 역전되어 삭제가 먼저 끝난 뒤 쓰기가 뒤늦게 진행돼도
 * 삭제된 계정 DB 파일을 다시 만들지 않는다.
 */
const deleteGen = new Map<string, number>();

function currentDeleteGen(userId: string | null | undefined): number {
  const norm = userId ? normalizeUserId(userId) : '';
  return norm ? (deleteGen.get(norm) ?? 0) : 0;
}

/**
 * 진행 중인 목록 그림자 쓰기(계정별). 공지 상세 열기(shadowWriteNoticeDetails)가
 * 목록 행이 아직 DB에 들어가기 전에 먼저 실행돼 WHERE EXISTS로 버려지지 않도록 기다린다.
 */
const inFlightListWrites = new Map<AccountScope, Set<Promise<unknown>>>();

function trackListWrite<T>(account: AccountScope, p: Promise<T>): Promise<T> {
  let set = inFlightListWrites.get(account);
  if (!set) {
    set = new Set();
    inFlightListWrites.set(account, set);
  }
  set.add(p);
  p.finally(() => {
    set!.delete(p);
    if (set!.size === 0 && inFlightListWrites.get(account) === set) inFlightListWrites.delete(account);
  }).catch(() => undefined);
  return p;
}

async function waitForInFlightListWrites(account: AccountScope): Promise<void> {
  const awaited = new Set<Promise<unknown>>();
  while (true) {
    const set = inFlightListWrites.get(account);
    const pending = set ? [...set].filter(p => !awaited.has(p)) : [];
    if (pending.length === 0) return;
    for (const p of pending) awaited.add(p);
    await Promise.allSettled(pending);
  }
}

function allowed(userId: string, deps: ShadowDeps, genAtStart?: number): boolean {
  const norm = normalizeUserId(userId);
  if (genAtStart !== undefined && (deleteGen.get(norm) ?? 0) !== genAtStart) return false;
  return !deleting.has(norm) && (deps.isCurrent ? deps.isCurrent() : true);
}

/**
 * 다른 그림자 쓰기(sync/eventShadow 등)용 쓰기 허용 확인. **호출 즉시(첫 await 전)** 삭제 세대를 잡아 두고,
 * 돌려준 함수는 그 뒤 로그아웃 삭제가 시작·완료됐거나 isCurrent()가 false면 false.
 * userId가 없으면(게스트) 삭제 세대와 무관하게 isCurrent만 본다.
 */
export function shadowWriteGuard(userId: string | null | undefined, isCurrent?: () => boolean): () => boolean {
  const norm = userId ? normalizeUserId(userId) : '';
  if (!norm) return () => (isCurrent ? isCurrent() : true);
  const genAtStart = currentDeleteGen(userId);
  return () => allowed(norm, { isCurrent }, genAtStart);
}

async function resolveAccount(userId: string | null | undefined): Promise<AccountScope> {
  return accountScopeFor(userId);
}

/**
 * 출처별로 따로 기록한다. 실패한 출처는 sync_state에 실패만 남기고 이전 rc_* 행을 그대로 둔다.
 * 게스트(로그인 안 함)는 건너뛴다: LMS는 개인 데이터.
 */
export async function shadowWriteLmsSync(userId: string | null | undefined, input: LmsShadowInput, deps: ShadowDeps = {}): Promise<LmsShadowResult> {
  const genAtStart = currentDeleteGen(userId);
  const account = await resolveAccount(userId);
  if (account === GUEST_SCOPE) return { written: [], failed: [], skipped: 'guest' };
  if (!allowed(userId!, deps, genAtStart)) return { written: [], failed: [], skipped: 'not_current' };
  const db = deps.db ?? getLocalDb();
  const opts = { now: deps.now, shouldCommit: () => allowed(userId!, deps, genAtStart) };
  const written: string[] = [];
  const failed: string[] = [];

  const one = async (source: string, ok: boolean, write: Parameters<typeof runSync>[3], customNow?: () => number) => {
    const runOpts = customNow ? { ...opts, now: customNow } : opts;
    if (!ok) {
      await recordSyncFailure(db, account, source, 'fetch_failed', (runOpts.now ?? Date.now)(), { shouldCommit: opts.shouldCommit });
      failed.push(source);
      return;
    }
    await runSync(db, account, source, write, runOpts);
    written.push(source);
  };

  // 세 출처는 서로 다른 행을 쓰므로 하나가 실패해도 나머지는 기록한다
  const todoClock = input.todoFetchedAt !== undefined ? () => input.todoFetchedAt! : undefined;
  const settledPromise = trackListWrite(
    account,
    Promise.allSettled([
      one(LMS_SOURCES.courses, input.coursesOk, tx => writeCourses(tx, input.courses)),
      one(LMS_SOURCES.portal, input.portalOk, tx => writeCourseNotices(tx, input.portalNotices, LMS_SCOPES.portal)),
      one(
        LMS_SOURCES.todo,
        input.todoOk,
        tx => {
          writeLmsTodo(tx, input.assignments, input.lectures, input.submittedKnown);
          writeCourseNotices(tx, input.todoNotices, LMS_SCOPES.todo);
          writeMaterials(tx, input.materials);
        },
        todoClock
      ),
    ])
  );
  const results = await settledPromise;
  const errors = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map(r => r.reason);
  const real = errors.filter(e => !(e instanceof SyncAbortedError));
  if (real.length) throw real[0];
  return errors.length ? { written, failed, skipped: 'not_current' } : { written, failed };
}

/** seedLmsFromState에 넘기는 옛 저장 상태(hs_lms_state)의 LMS 부분 */
export interface LmsSeedState {
  courses?: Course[];
  assignments?: AssignmentItem[];
  lectures?: LectureItem[];
  notices?: NoticeItem[];
  materials?: MaterialItem[];
  /** 그 목록을 받은 시각(lastSyncAt). 모르면 0: 행만 넣고 동기화 성공 시각은 남기지 않는다 */
  fetchedAt?: number;
}

export const isPortalNotice = (n: NoticeItem) => n?.courseId === 'PORTAL_LMS' || String(n?.id || '').startsWith('PORTAL_LMS_');

/**
 * DB가 없던 버전에서 업데이트한 계정의 LMS 캐시를 DB에 넣는다 (services/appStateDb migrateLegacyStateIfNeeded가 부름).
 * - 출처별로 한 번도 동기화한 적이 없을 때만, 그중에서도 비어 있는 테이블만 채운다 → 최신 동기화·워커가 넣은 행을 옛 값으로 덮지 않음
 * - fetched_at은 그 목록을 받은 시각(fetchedAt)이라 다음 동기화·워커 갱신이 언제나 이긴다
 * - 로그아웃·계정 전환으로 멈추면 SyncAbortedError, DB 오류면 그 오류를 던진다 (옛 상태를 지우면 안 된다는 뜻)
 * @returns 실제로 채운 출처
 */
export async function seedLmsFromState(userId: string | null | undefined, state: LmsSeedState, deps: ShadowDeps = {}): Promise<string[]> {
  const genAtStart = currentDeleteGen(userId);
  const account = await resolveAccount(userId);
  if (account === GUEST_SCOPE) return [];
  const shouldCommit = () => allowed(userId!, deps, genAtStart);
  if (!shouldCommit()) throw new SyncAbortedError();
  const db = deps.db ?? getLocalDb();
  const fetchedAt = Number(state.fetchedAt) > 0 ? Number(state.fetchedAt) : 0;
  const isEmpty = async (sql: string) => (await db.query(account, sql)).length === 0;
  const seeded: string[] = [];

  /** write가 false를 돌려주면(채울 것이 없음) 아무것도 기록하지 않는다 */
  const one = async (source: string, write: (tx: CacheTx) => Promise<boolean>) => {
    let nothing = false;
    try {
      await runSync(
        db,
        account,
        source,
        async tx => {
          if (tx.gen === 1 && (await write(tx))) return;
          nothing = true;
          throw new SyncAbortedError();
        },
        { now: () => fetchedAt, okAt: fetchedAt || null, shouldCommit }
      );
      seeded.push(source);
    } catch (e) {
      if (!nothing) throw e;
    }
  };

  const courses = state.courses || [];
  const notices = state.notices || [];
  const portal = notices.filter(isPortalNotice);
  const courseNotices = notices.filter(n => !isPortalNotice(n));
  const materials = state.materials || [];
  const hasTodo = !!(state.assignments?.length || state.lectures?.length);

  await one(LMS_SOURCES.courses, async tx => {
    if (!courses.length || !(await isEmpty('SELECT 1 AS hit FROM rc_course LIMIT 1'))) return false;
    writeCourses(tx, courses);
    return true;
  });
  await one(LMS_SOURCES.portal, async tx => {
    if (!portal.length || !(await isEmpty("SELECT 1 AS hit FROM rc_course_notice WHERE scope = 'portal' LIMIT 1"))) return false;
    writeCourseNotices(tx, portal, LMS_SCOPES.portal);
    return true;
  });
  await one(LMS_SOURCES.todo, async tx => {
    let any = false;
    // 워커가 먼저 rc_todo를 채웠으면(sync_gen 0인 행) 그대로 둔다
    if (hasTodo && (await isEmpty('SELECT 1 AS hit FROM rc_todo LIMIT 1'))) {
      writeLmsTodo(tx, state.assignments || [], state.lectures || []);
      any = true;
    }
    if (courseNotices.length && (await isEmpty("SELECT 1 AS hit FROM rc_course_notice WHERE scope = 'lms_todo' LIMIT 1"))) {
      writeCourseNotices(tx, courseNotices, LMS_SCOPES.todo);
      any = true;
    }
    if (materials.length && (await isEmpty('SELECT 1 AS hit FROM rc_material LIMIT 1'))) {
      writeMaterials(tx, materials);
      any = true;
    }
    return any;
  });
  return seeded;
}

/** 공지 본문을 받았거나(상세 열기) 기기 안 요약을 마쳤을 때. 목록에 있는 공지만 갱신 */
export async function shadowWriteNoticeDetails(userId: string | null | undefined, notices: NoticeItem[], deps: ShadowDeps = {}): Promise<boolean> {
  if (!notices.length) return false;
  const genAtStart = currentDeleteGen(userId);
  const account = await resolveAccount(userId);
  if (account === GUEST_SCOPE || !allowed(userId!, deps, genAtStart)) return false;
  // 목록 그림자 쓰기가 진행 중이면 먼저 끝나길 기다린 뒤 상세를 기록한다 (첫 동기화와 겹쳐도 WHERE EXISTS 통과)
  await waitForInFlightListWrites(account);
  if (!allowed(userId!, deps, genAtStart)) return false;
  const db = deps.db ?? getLocalDb();
  try {
    await runSync(db, account, LMS_SOURCES.noticeDetail, tx => writeNoticeDetails(tx, notices), {
      now: deps.now,
      shouldCommit: () => allowed(userId!, deps, genAtStart),
    });
  } catch (e) {
    if (e instanceof SyncAbortedError) return false;
    throw e;
  }
  return true;
}

/**
 * 로그아웃: 그 계정 DB 파일을 지운다. 진행 중인 그림자 쓰기를 먼저 막고 기다린 뒤 지운다
 * (늦게 끝난 동기화가 파일을 다시 만들지 않게). 아이디가 비었으면 아무것도 안 함. 게스트 파일은 남긴다.
 * beforeDelete: 파일을 지우기 직전에 기다릴 일 (네이티브 활성 계정 해제·알람 취소). 실패해도 삭제는 한다
 */
export async function shadowDeleteAccountOnLogout(
  userId: string | null | undefined,
  deps: Pick<ShadowDeps, 'db'> & { beforeDelete?: () => Promise<unknown> } = {}
): Promise<boolean> {
  const norm = userId ? normalizeUserId(userId) : '';
  if (!norm) return false;
  deleteGen.set(norm, (deleteGen.get(norm) ?? 0) + 1);
  deleting.set(norm, (deleting.get(norm) ?? 0) + 1);
  try {
    const account = await resolveAccount(userId);
    if (account === GUEST_SCOPE) return false;
    await waitForPendingSyncs(account);
    if (deps.beforeDelete) await deps.beforeDelete().catch(() => undefined);
    const db = deps.db ?? getLocalDb();
    const { deleted } = await db.deleteAccount(account);
    return deleted;
  } finally {
    const left = (deleting.get(norm) ?? 1) - 1;
    if (left <= 0) deleting.delete(norm);
    else deleting.set(norm, left);
  }
}
