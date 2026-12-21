// 앱 화면 ↔ 사용자 상태 DB(us_*) 연결 (3단계, docs/db-redesign.md 6절)
// - 어느 DB에 쓸지: 로그인(아이디 + 비밀번호) 상태면 그 계정 DB, 아니면 게스트 DB
// - 같은 계정의 읽기·쓰기는 계정 작업 줄(cacheTx enqueueAccountTask) 하나로 순서대로 → 로그아웃 파일 삭제가 이 작업들을 기다린다
// - 작업 직전에 isCurrent()(로그인 세대가 그대로인지)를 확인해 로그아웃·계정 전환 뒤 늦은 쓰기가 다른 계정·지운 파일에 닿지 않게 한다
// - DB를 쓸 수 없는 환경(배포 웹 등)에서는 실패를 삼키고 null/false: 화면은 메모리 상태·UserConfig 값으로 계속 동작
import { getLocalDb } from '../db';
import { accountScopeFor, GUEST_SCOPE, type AccountScope, type LocalDbClient } from '../db/types';
import { enqueueAccountTask } from '../db/cacheTx';
import {
  applyReadChanges,
  carryPublicUserState,
  deleteCourseLink,
  getCourseLinks,
  getItemFlags,
  importLegacyUserState,
  readFromInitStatements,
  readUserStateSnapshot,
  READ_KINDS,
  setCourseLink,
  setItemFlag,
  setScheduleAlertOverride,
  type CourseLink,
  type ItemFlagKind,
  type ItemFlags,
  type ItemFlagValue,
  type LegacyUserState,
  type PublicUserState,
  type ReadChange,
  type UserStateSnapshot,
} from '../db/repos/userState';
import { debugLog } from './debugLog';

export const USER_STATE_LANE = '#user_state';

export interface UserStateTarget {
  /** 대상 DB. 계정 해시 계산(SHA-256)이 비동기라 Promise. 같은 Promise를 공유하면 등록 순서대로 줄에 선다 */
  scope: Promise<AccountScope>;
  /** false면 아무것도 읽거나 쓰지 않는다 (로그아웃·계정 전환으로 세대가 바뀜) */
  isCurrent: () => boolean;
  /** 테스트용 */
  db?: LocalDbClient;
  now?: () => number;
}

/** 로그인 상태(아이디와 비밀번호가 모두 있음)면 그 계정, 아니면 게스트 */
export function userStateScopeFor(cfg: { userId?: string; userPw?: string } | null | undefined): Promise<AccountScope> {
  return cfg?.userId && cfg?.userPw ? accountScopeFor(cfg.userId) : Promise.resolve(GUEST_SCOPE);
}

const loggedOnce = new Set<string>();
function logFailure(op: string, e: any) {
  // 배포 웹처럼 DB가 아예 없는 환경에서 같은 오류를 계속 남기지 않게 종류별로 한 번만
  const key = `${op}:${e?.name || 'error'}`;
  if (loggedOnce.has(key)) return;
  loggedOnce.add(key);
  debugLog('db', `사용자 상태 ${op} 실패`, { error: e?.name || 'error' });
}

class NotCurrentError extends Error {
  constructor() {
    super('not current');
    this.name = 'NotCurrentError';
  }
}

async function run<T>(t: UserStateTarget, op: string, task: (db: LocalDbClient, account: AccountScope, now: number) => Promise<T>): Promise<T | null> {
  try {
    if (!t.isCurrent()) return null;
    const account = await t.scope;
    return await enqueueAccountTask(account, USER_STATE_LANE, async () => {
      // 줄을 기다리는 사이 로그아웃했을 수 있음: DB 파일을 열기(없으면 새로 만듦) 전에 다시 확인
      if (!t.isCurrent()) throw new NotCurrentError();
      return task(t.db ?? getLocalDb(), account, (t.now ?? Date.now)());
    });
  } catch (e: any) {
    if (!(e instanceof NotCurrentError)) logFailure(op, e);
    return null;
  }
}

export interface LoadUserStateOptions {
  /** 옛 저장 위치 값. 이 DB에 1회 import(meta 표시가 있으면 건너뜀, 있는 값은 덮지 않음) */
  legacy?: LegacyUserState;
  /** 공개 상태를 이 DB에 덮어써 맞춘 뒤 읽음 (로그인·계정 전환 때 지금 화면 값을 넘겨받기) */
  carry?: PublicUserState;
  /** 학교 공지 기준일이 아직 없으면 이 값으로 (YYYYMMDD) */
  initialSchoolReadFrom?: string;
}

/** import·넘겨받기·기준일 설정 뒤 DB 값을 읽는다. 실패하거나 세대가 바뀌면 null */
export function loadUserState(t: UserStateTarget, opts: LoadUserStateOptions = {}): Promise<UserStateSnapshot | null> {
  return run(t, '읽기', async (db, account, now) => {
    if (opts.legacy) await importLegacyUserState(db, account, opts.legacy, now);
    if (opts.carry) await carryPublicUserState(db, account, opts.carry, now);
    if (opts.initialSchoolReadFrom) {
      const st = readFromInitStatements(READ_KINDS.schoolNotice, opts.initialSchoolReadFrom, now);
      if (st.length) await db.batch(account, st);
    }
    const snap = await readUserStateSnapshot(db, account);
    // 읽은 사이에 세대가 바뀌었으면 쓰지 않게
    if (!t.isCurrent()) throw new NotCurrentError();
    return snap;
  });
}

export async function persistReadChanges(t: UserStateTarget, changes: ReadChange[]): Promise<boolean> {
  if (!changes.length) return true;
  return (await run(t, '읽음 쓰기', async (db, account, now) => (await applyReadChanges(db, account, changes, now), true))) === true;
}

export async function persistScheduleAlertOverride(t: UserStateTarget, scheduleId: string, on: boolean): Promise<boolean> {
  return (await run(t, '일정 알림 쓰기', async (db, account, now) => (await setScheduleAlertOverride(db, account, scheduleId, on, now), true))) === true;
}

export async function loadItemFlags(t: UserStateTarget, kind: ItemFlagKind): Promise<ItemFlags | null> {
  return run(t, '항목 표시 읽기', async (db, account) => {
    if (account === GUEST_SCOPE) return { done: [], hidden: [] };
    return getItemFlags(db, account, kind);
  });
}

export async function persistItemFlag(
  t: UserStateTarget,
  kind: ItemFlagKind,
  itemKey: string,
  flag: ItemFlagValue,
  on: boolean
): Promise<boolean> {
  return (await run(t, '항목 표시 쓰기', async (db, account, now) => (await setItemFlag(db, account, kind, itemKey, flag, on, now), true))) === true;
}

export async function loadCourseLinks(t: UserStateTarget, system?: string): Promise<CourseLink[] | null> {
  return run(t, '과목 연결 읽기', async (db, account) => {
    if (account === GUEST_SCOPE) return [];
    return getCourseLinks(db, account, system);
  });
}

export async function persistCourseLink(
  t: UserStateTarget,
  system: string,
  externalId: string,
  courseId: string
): Promise<boolean> {
  return (await run(t, '과목 연결 쓰기', async (db, account, now) => (await setCourseLink(db, account, system, externalId, courseId, now), true))) === true;
}

export async function removeCourseLink(
  t: UserStateTarget,
  system: string,
  externalId: string
): Promise<boolean> {
  return (await run(t, '과목 연결 삭제', async (db, account) => (await deleteCourseLink(db, account, system, externalId), true))) === true;
}

/** 공개 상태만 대상 DB에 맞춤 (로그아웃 때 게스트 DB로) */
export async function persistPublicUserState(t: UserStateTarget, state: PublicUserState): Promise<boolean> {
  return (await run(t, '공개 상태 옮기기', async (db, account, now) => (await carryPublicUserState(db, account, state, now), true))) === true;
}

/** 같은 값인지 (키 순서 무시) */
export function sameBoolMap(a: Record<string, boolean> | undefined, b: Record<string, boolean> | undefined): boolean {
  const ea = Object.entries(a || {});
  const eb = b || {};
  return ea.length === Object.keys(eb).length && ea.every(([k, v]) => Object.prototype.hasOwnProperty.call(eb, k) && eb[k] === v);
}

/**
 * 읽음을 바꾼 뒤의 화면 상태 + 바꾼 항목 → DB 변경 목록. 되돌리기(undo)도 되돌린 상태로 같은 계산을 한다.
 * LMS 공지: 읽음 집합에 있으면 1, 없으면 0(명시적 안 읽음). LMS 공지는 기본 읽음 규칙이 없어 0과 '기록 없음'이 같게 보인다
 * 학교 공지: 값이 있으면 그 값, 없어지면(undefined) 기록 삭제 → 기본 규칙
 */
export function diffReadState(
  after: { readNoticeIds?: string[]; schoolReads?: Record<string, boolean> },
  touched: { notices: string[]; school: string[] }
): ReadChange[] {
  const a = new Set(after.readNoticeIds || []);
  const out: ReadChange[] = [];
  for (const id of new Set(touched.notices)) out.push({ kind: READ_KINDS.lmsNotice, key: id, value: a.has(id) });
  for (const key of new Set(touched.school)) {
    const v = after.schoolReads?.[key];
    out.push({ kind: READ_KINDS.schoolNotice, key, value: v === undefined ? null : v });
  }
  return out;
}
