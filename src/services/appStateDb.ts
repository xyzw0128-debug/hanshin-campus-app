// 화면 상태(AppStateData) ↔ 계정별 SQLite (8단계, docs/db-redesign.md)
// - DB가 유일한 저장소다. 앱을 켜거나 로그인하면 loadAppStateFromDb로 화면 상태를 조립한다.
// - v1.x가 남긴 화면 상태(hs_lms_state)는 migrateLegacyStateIfNeeded가 한 번만 DB로 옮기고 지운다.
//   모든 단계가 성공했을 때만 지우고, 오류·계정 전환으로 멈추면 그대로 남겨 다음에 다시 시도한다(각 단계는 여러 번 해도 같음).
import type { AppStateData, HomepageData, UserConfig } from '../types';
import { getLocalDb } from '../db';
import { accountScopeFor, GUEST_SCOPE, type AccountScope, type LocalDbClient } from '../db/types';
import { enqueueAccountTask, SyncAbortedError, waitForPendingSyncs } from '../db/cacheTx';
import { readLmsLastSyncAt, readLmsSnapshot } from '../db/repos/remoteCache';
import { readAcademicSnapshot } from '../db/repos/academic';
import { readHomepageSnapshot } from '../db/repos/school';
import { HOMEPAGE_SCHEDULE_SOURCE } from '../db/repos/events';
import { importLegacyLedger, readSeenList, SEEN_KINDS } from '../db/repos/ledger';
import { importLegacyUserState, readUserStateSnapshot } from '../db/repos/userState';
import { seedLmsFromState, shadowWriteGuard } from '../sync/lmsShadow';
import { shadowWriteEvents } from '../sync/eventShadow';
import { shadowWriteAcademic, shadowWriteSchoolNotices } from '../sync/schoolShadow';
import { initialSchoolReadFrom } from '../utils/schoolRead';
import { LEDGER_LANE } from './ledgerStore';
import { USER_STATE_LANE } from './userStateStore';
import { readLegacyAppState, removeLegacyAppState } from './storage';

/** 로그인 전에 학교 소식을 보던 화면 상태에도 있는 공개 값 말고, 이 계정만의 데이터가 들어 있는지 */
export function hasPrivateState(s: AppStateData | null | undefined): boolean {
  if (!s) return false;
  const lists = [s.courses, s.assignments, s.lectures, s.notices, s.materials, s.readNoticeIds, s.seenItemKeys, s.seenProgramIds, s.notifiedPeriodIds];
  return lists.some(l => Array.isArray(l) && l.length > 0) || !!s.academicData || !!s.profile || Object.keys(s.sentReminders || {}).length > 0;
}

/** 예전에 넣어 두던 예시 학사 데이터는 실제 데이터와 헷갈리지 않게 버린다 */
const realAcademic = (s: AppStateData) => (s.academicData?.lastUpdated === '동기화 대기 중' ? undefined : s.academicData);

// ---------- 1회 이관 ----------

export interface MigrateOptions {
  userId?: string | null;
  loggedIn: boolean;
  config: Pick<UserConfig, 'scheduleAlertOverrides' | 'scheduleAlertCategories' | 'backgroundSyncEnabled' | 'pushNotificationsEnabled'> | null;
  /**
   * 옛 상태의 개인 데이터가 userId의 것이 확실한지 (기본 true: 앱을 켤 때 이미 로그인돼 있던 계정).
   * false면 개인 데이터를 이 계정에 넣지 않고 버린다: 옛 상태에는 누구 것인지 적혀 있지 않아, 다른 계정으로 로그인했을 때 섞이지 않게.
   * 공개 값은 앱을 켤 때 게스트 DB로 옮겨 두었고 로그인할 때 계정으로 넘어온다.
   */
  privateOwner?: boolean;
  /** 백그라운드 확인이 켜져 있는지 (새 항목 알림의 기준 목록 표시를 남길지). 생략하면 config로 판단 */
  allowSeed?: boolean;
  isCurrent?: () => boolean;
  db?: LocalDbClient;
  now?: () => number;
  /** 테스트용 */
  readLegacy?: () => Promise<AppStateData | null>;
  removeLegacy?: () => Promise<void>;
}

export interface MigrateResult {
  /** 옮길 것을 모두 옮겼는지 */
  migrated: boolean;
  /** hs_lms_state를 지웠는지 */
  removed: boolean;
  /** 로그인 전인데 개인 데이터가 남아 있어 지우지 않음 (다음 로그인 때 그 계정으로 옮김) */
  keptPrivate?: boolean;
  /** 실패한 까닭(오류 이름만). 이때 legacy는 옮기지 못한 옛 상태: 이번 실행 동안 화면에 쓴다 */
  error?: string;
  legacy?: AppStateData;
}

const has = async (db: LocalDbClient, account: AccountScope, sql: string, params: string[] = []) => (await db.query(account, sql, params)).length > 0;

/** 학교 공지·학사일정·신청 기간·비교과를 DB에 없을 때만 채운다. 게스트면 공개 정보(homepage)만 */
async function seedSchool(
  db: LocalDbClient,
  account: AccountScope,
  userId: string | null,
  legacy: AppStateData,
  config: MigrateOptions['config'],
  deps: { db: LocalDbClient; isCurrent: () => boolean; now: () => number }
): Promise<void> {
  const hp = legacy.homepage;
  const check = (r: { skipped?: string }) => {
    if (r.skipped === 'not_current') throw new SyncAbortedError();
  };
  if (hp && !(await has(db, account, 'SELECT 1 AS hit FROM rc_school_notice LIMIT 1'))) check(await shadowWriteSchoolNotices(userId, hp, deps));

  const academic = userId ? realAcademic(legacy) : undefined;
  const scheduleKnown = await has(db, account, 'SELECT 1 AS hit FROM sync_state WHERE source = ? AND last_ok_at IS NOT NULL', [HOMEPAGE_SCHEDULE_SOURCE]);
  // 받은 시각 표시가 없고, 행이 비었거나(처음) 옛 상태가 그 시각을 알고 있으면(표시가 생기기 전 버전이 쓴 행) 쓴다
  const fill = !scheduleKnown && (!!hp?.scheduleFetchedAt || !(await has(db, account, 'SELECT 1 AS hit FROM rc_event LIMIT 1')));
  if (fill && (hp || academic)) {
    const rec = academic?.studentRecord;
    check(
      await shadowWriteEvents(
        userId,
        {
          homepage: hp,
          periods: academic?.applicationPeriods,
          programs: academic?.nonsubject?.programs,
          myNames: userId ? [rec?.dept, rec?.major, legacy.profile?.dept] : undefined,
          scheduleAlertCategories: config?.scheduleAlertCategories,
        },
        deps
      )
    );
  }
}

/**
 * hs_lms_state → SQLite 1회 이관. 옛 상태가 없으면 아무것도 하지 않는다. 예외를 던지지 않는다.
 * - 로그인: 읽음·일정 알림(us_*) → 알림 장부(lg_*) → 원격 캐시(rc_*, 비어 있는 곳만) → 모두 성공하면 옛 상태를 지움
 * - 게스트: 공개 값만 게스트 DB로. 개인 데이터가 남아 있으면(비밀번호 거부로 로그인 화면에 있을 때) 지우지 않고 다음 로그인을 기다림
 */
export async function migrateLegacyStateIfNeeded(opts: MigrateOptions): Promise<MigrateResult> {
  const read = opts.readLegacy ?? readLegacyAppState;
  const remove = opts.removeLegacy ?? removeLegacyAppState;
  const now = opts.now ?? Date.now;
  const userId = opts.loggedIn && opts.userId ? opts.userId : null;
  // 첫 await 전에 로그아웃 삭제 세대를 잡아 둔다: 지운 계정 DB 파일을 다시 만들지 않게
  const guard = shadowWriteGuard(userId, opts.isCurrent);
  let legacy: AppStateData | null = null;
  try {
    legacy = await read();
    if (!legacy) return { migrated: false, removed: false };
    const st = legacy;
    if (userId && opts.privateOwner === false) {
      if (!guard()) throw new SyncAbortedError();
      await remove();
      return { migrated: false, removed: true };
    }
    const account = await accountScopeFor(userId);
    const db = opts.db ?? getLocalDb();
    const deps = { db, isCurrent: guard, now };
    const step = <T>(lane: string, task: () => Promise<T>) =>
      enqueueAccountTask(account, lane, async () => {
        if (!guard()) throw new SyncAbortedError();
        return task();
      });

    // ① 사용자가 직접 만든 상태. 게스트 DB에는 LMS 공지 읽음을 넣지 않는다(importLegacyUserState가 거름)
    await step(USER_STATE_LANE, () =>
      importLegacyUserState(
        db,
        account,
        {
          readNoticeIds: st.readNoticeIds,
          schoolReads: st.schoolReads,
          schoolReadFrom: st.schoolReadFrom,
          scheduleAlertOverrides: opts.config?.scheduleAlertOverrides,
        },
        now()
      )
    );
    if (userId) {
      // ② 이미 본·알린 기록
      const allowSeed = opts.allowSeed ?? (opts.config?.backgroundSyncEnabled !== false && opts.config?.pushNotificationsEnabled !== false);
      await step(LEDGER_LANE, () =>
        importLegacyLedger(
          db,
          account,
          {
            seenItemKeys: st.seenItemKeys,
            todoIds: [...(st.assignments || []).map(a => a.id), ...(st.lectures || []).map(l => l.id)],
            noticeIds: (st.notices || []).map(n => n.id),
            seenProgramIds: st.seenProgramIds,
            notifiedPeriodIds: st.notifiedPeriodIds,
            sentReminders: st.sentReminders,
            allowSeed,
          },
          now()
        )
      );
      // ③ 학교 서버에서 받은 값 (다시 받을 수 있지만, 업데이트 직후 오프라인이어도 화면·알람이 비지 않게)
      await seedLmsFromState(
        userId,
        { courses: st.courses, assignments: st.assignments, lectures: st.lectures, notices: st.notices, materials: st.materials, fetchedAt: st.lastSyncAt },
        { db, isCurrent: guard }
      );
      const academicEmpty = !(await has(db, account, 'SELECT 1 AS hit FROM rc_academic LIMIT 1'));
      const profileEmpty = !(await has(db, account, 'SELECT 1 AS hit FROM rc_profile LIMIT 1'));
      const r = await shadowWriteAcademic(userId, academicEmpty ? realAcademic(st) : undefined, profileEmpty ? st.profile : undefined, deps);
      if (r.skipped === 'not_current') throw new SyncAbortedError();
    }
    if (!guard()) throw new SyncAbortedError();
    await seedSchool(db, account, userId, st, opts.config, deps);

    // ④ 여기까지 왔으면 모두 기록됨
    if (!guard()) throw new SyncAbortedError();
    if (!userId && hasPrivateState(st)) return { migrated: true, removed: false, keptPrivate: true };
    await remove();
    return { migrated: true, removed: true };
  } catch (e: any) {
    return { migrated: false, removed: false, error: e?.name || 'error', legacy: legacy ? { ...legacy, academicData: realAcademic(legacy) } : undefined };
  }
}

// ---------- 화면 상태 조립 ----------

export interface LoadAppStateOptions {
  db?: LocalDbClient;
  now?: () => number;
  /** 지금 받는 학교 공지 출처 id (followedSources). 끈 출처의 글·기준 번호는 되살리지 않는다 */
  followedIds?: Iterable<string>;
  /** false면 DB 파일을 열지 않고 SyncAbortedError (로그아웃·계정 전환) */
  isCurrent?: () => boolean;
}

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 계정(또는 게스트) DB → 화면 상태. DB를 쓸 수 없으면 예외 */
export async function loadAppStateFromDb(scope: AccountScope, opts: LoadAppStateOptions = {}): Promise<AppStateData> {
  const now = (opts.now ?? Date.now)();
  // 같은 계정에 아직 쓰는 중인 것(비밀번호 거부 직전의 동기화 등)이 있으면 끝난 뒤의 값을 읽는다
  await waitForPendingSyncs(scope);
  return enqueueAccountTask(scope, '#load', async () => {
    if (opts.isCurrent && !opts.isCurrent()) throw new SyncAbortedError();
    const db = opts.db ?? getLocalDb();
    const isGuest = scope === GUEST_SCOPE;
    const [homepage, user, lms, lastSyncAt, academic, seenProgramIds, notifiedPeriodIds] = await Promise.all([
      readHomepageSnapshot(db, scope, { followedIds: opts.followedIds }),
      readUserStateSnapshot(db, scope),
      isGuest ? null : readLmsSnapshot(db, scope, now),
      isGuest ? null : readLmsLastSyncAt(db, scope),
      isGuest ? null : readAcademicSnapshot(db, scope),
      isGuest ? undefined : readSeenList(db, scope, SEEN_KINDS.program),
      isGuest ? undefined : readSeenList(db, scope, SEEN_KINDS.period),
    ]);
    const state: AppStateData = {
      lastSyncTime: lastSyncAt ? hhmm(lastSyncAt) : null,
      courses: lms?.courses ?? [],
      assignments: lms?.assignments ?? [],
      lectures: lms?.lectures ?? [],
      notices: lms?.notices ?? [],
      materials: lms?.materials ?? [],
      readNoticeIds: isGuest ? [] : user.lmsReadIds,
      schoolReads: user.schoolReads,
      schoolReadFrom: user.schoolReadFrom ?? initialSchoolReadFrom(now),
      // 과제·공지의 '이미 본 항목'은 lg_seen을 직접 본다 (useLmsSync loadSeen)
      seenItemKeys: [],
      sentReminders: {},
    };
    if (lastSyncAt) state.lastSyncAt = lastSyncAt;
    if (homepage) state.homepage = homepage;
    if (academic?.profile) state.profile = academic.profile;
    if (academic?.academicData) state.academicData = academic.academicData;
    if (seenProgramIds) state.seenProgramIds = seenProgramIds;
    if (notifiedPeriodIds) state.notifiedPeriodIds = notifiedPeriodIds;
    return state;
  });
}

/**
 * 계정 DB의 학교 소식(a)과 지금 화면(로그인 전 보기 등, b)의 학교 소식 합치기:
 * - 공지·학사일정은 출처·연도별로 병합하되 겹치는 키는 나중에 받은 쪽을 쓴다(한쪽에만 있는 추가 출처·연도가 떨어지지 않게)
 * - 새 글 기준 번호는 큰 값(이미 본 글을 새 글로 알리지 않게)
 * - 읽음 기준 번호(readBaseline)는 계정 값(a)을 우선한다(writeGuestImport의 COALESCE(baseline_no, ?) 규약과 일치)
 */
export function mergeHomepage(a: HomepageData | undefined, b: HomepageData | undefined): HomepageData | undefined {
  if (!a || !b) return a || b;
  const [n, nOther] = (b.noticesFetchedAt || 0) > (a.noticesFetchedAt || 0) ? [b, a] : [a, b];
  const [s, sOther] = (b.scheduleFetchedAt || 0) > (a.scheduleFetchedAt || 0) ? [b, a] : [a, b];
  const notices = { ...(nOther.notices || {}), ...(n.notices || {}) };
  const schedules = { ...(sOther.schedules || {}), ...(s.schedules || {}) };
  const lastSeenArtclNo: Record<string, number> = {};
  const readBaseline: Record<string, number> = {};
  for (const id of Object.keys(notices)) {
    const last = Math.max(a.lastSeenArtclNo?.[id] ?? 0, b.lastSeenArtclNo?.[id] ?? 0);
    if (last > 0) lastSeenArtclNo[id] = last;
    const base = a.readBaseline?.[id] ?? b.readBaseline?.[id];
    if (base !== undefined) readBaseline[id] = base;
  }
  return {
    schedules,
    ...(s.scheduleFetchedAt ? { scheduleFetchedAt: s.scheduleFetchedAt } : {}),
    notices,
    ...(n.noticesFetchedAt ? { noticesFetchedAt: n.noticesFetchedAt } : {}),
    lastSeenArtclNo,
    readBaseline,
  };
}
