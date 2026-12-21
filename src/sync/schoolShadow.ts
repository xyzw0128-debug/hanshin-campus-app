// 학교 공지·학사 데이터를 SQLite에 쓰기 (docs/db-redesign.md 8절)
// - 학교 공지(rc_school_notice)·기준 번호(lg_school_baseline): 공개 정보. 로그인 상태면 계정 DB, 아니면 게스트 DB
// - 학사(rc_academic)·학생 정보(rc_profile): 개인 정보. 계정 DB에만, 게스트면 쓰지 않는다
// - 로그인할 때 게스트 DB의 학교 공지 캐시·기준 번호를 계정 DB로 옮긴다(importGuestSchoolData). 읽음은 3단계 carryPublicUserState 몫
// 2~4단계와 같게 isCurrent(로그인 세대)와 로그아웃 삭제 세대(shadowWriteGuard)를 지킨다.
// 이 폴더는 사용자 상태(db/repos/userState, services/userStateStore)를 import할 수 없다.
import type { AcademicData, HomepageData, StudentProfile } from '../types';
import { getLocalDb } from '../db';
import { accountScopeFor, GUEST_SCOPE, type AccountScope } from '../db/types';
import { runSync, SyncAbortedError, type CacheTx } from '../db/cacheTx';
import {
  SCHOOL_BASELINES_SQL,
  SCHOOL_IMPORT_ROWS_SQL,
  SCHOOL_LAST_OK_SQL,
  SCHOOL_NOTICE_SOURCE,
  schoolInputSignature,
  schoolWriteInput,
  writeGuestImport,
  writeSchoolNotices,
  type SchoolBaselineRow,
  type SchoolNoticeRow,
  type SchoolWriteInput,
} from '../db/repos/school';
import { ACADEMIC_SOURCE, academicInputSignature, academicWriteInput, writeAcademic } from '../db/repos/academic';
import { shadowWriteGuard, type ShadowDeps } from './lmsShadow';

export interface SchoolShadowResult {
  written: boolean;
  skipped?: 'not_current' | 'unchanged' | 'empty' | 'guest';
  rows?: number;
}

/** 계정별·출처별 마지막으로 쓴 값. 같은 값을 같은 sync_gen 위에 다시 쓰지 않는다 (eventShadow와 같은 방식) */
const lastWritten = new Map<string, { sig: string; gen: number; okAt?: number | null }>();
const memoKey = (account: AccountScope, source: string) => `${account}\u0000${source}`;

/** 테스트용 */
export function resetSchoolShadowMemo(): void {
  lastWritten.clear();
}

class SkipWrite extends SyncAbortedError {}

async function writeOnce(
  account: AccountScope,
  source: string,
  sig: string,
  write: (tx: CacheTx) => void,
  guard: () => boolean,
  deps: ShadowDeps
): Promise<'written' | 'unchanged' | 'not_current'> {
  const db = deps.db ?? getLocalDb();
  const key = memoKey(account, source);
  let skipped = false;
  let writtenGen: number | null = null;
  try {
    await runSync(
      db,
      account,
      source,
      tx => {
        const memo = lastWritten.get(key);
        if (memo && memo.sig === sig && memo.gen === tx.gen - 1) {
          skipped = true;
          throw new SkipWrite();
        }
        write(tx);
        writtenGen = tx.gen;
      },
      { now: deps.now, shouldCommit: guard }
    );
  } catch (e) {
    if (skipped) return 'unchanged';
    if (e instanceof SyncAbortedError) return 'not_current';
    throw e;
  }
  if (writtenGen !== null) lastWritten.set(key, { sig, gen: writtenGen });
  return 'written';
}

/**
 * 학교 공지 줄((계정, SCHOOL_NOTICE_SOURCE)) 한 번: 필요하면 게스트 DB를 읽어 import하고, 화면 값이 있으면 이어서 쓴다.
 * 게스트 DB 읽기도 줄 안(runSync 콜백)에서 하므로, 먼저 부른 import가 뒤에 부른 화면 값 쓰기를 늦게 덮어쓰지 않는다.
 * 같은 batch에서 import(sync_gen 0) 뒤 화면 값 쓰기가 쓸어내므로 화면에 없는 게스트 글은 남지 않는다.
 * 가드는 호출한 쪽이 첫 await 전에 잡은 것을 그대로 쓴다 (늦게 잡으면 그 사이 끝난 로그아웃 삭제를 놓쳐 파일을 다시 만듦).
 */
async function writeSchoolLane(
  account: AccountScope,
  guard: () => boolean,
  deps: ShadowDeps,
  opts: { importGuest: boolean; input: SchoolWriteInput | null; fetchedAt?: number }
): Promise<SchoolShadowResult> {
  const { importGuest, input } = opts;
  if (!importGuest && !input) return { written: false, skipped: 'empty' };
  const db = deps.db ?? getLocalDb();
  const key = memoKey(account, SCHOOL_NOTICE_SOURCE);
  const sig = input ? schoolInputSignature(input) : '';
  let skipped: 'unchanged' | 'empty' | null = null;
  let writtenGen: number | null = null;
  let rows = 0;
  // sync_state.last_ok_at = 학교 서버에서 실제로 받은 시각(noticesFetchedAt). 모르면 남기지 않는다: 2시간 간격이 엉뚱하게 미뤄지지 않게
  let okAt: number | null = input ? opts.fetchedAt ?? null : null;
  try {
    await runSync(
      db,
      account,
      SCHOOL_NOTICE_SOURCE,
      async tx => {
        let imported = false;
        if (importGuest) {
          const [notices, baselines, guestState] = await Promise.all([
            db.query<SchoolNoticeRow>(GUEST_SCOPE, SCHOOL_IMPORT_ROWS_SQL),
            db.query<SchoolBaselineRow>(GUEST_SCOPE, SCHOOL_BASELINES_SQL),
            db.query<{ last_ok_at: number | null }>(GUEST_SCOPE, SCHOOL_LAST_OK_SQL, [SCHOOL_NOTICE_SOURCE]),
          ]);
          if (notices.length || baselines.length) {
            writeGuestImport(tx, notices, baselines);
            imported = true;
            rows = notices.length;
            const guestAt = Number(guestState[0]?.last_ok_at ?? 0);
            if (notices.length && guestAt > (okAt ?? 0)) okAt = guestAt;
          }
        }
        if (!imported) {
          if (!input) {
            skipped = 'empty';
            throw new SkipWrite();
          }
          const memo = lastWritten.get(key);
          if (memo && memo.sig === sig && memo.gen === tx.gen - 1) {
            if ((memo.okAt ?? null) === okAt) {
              skipped = 'unchanged';
              throw new SkipWrite();
            }
            writtenGen = tx.gen; // 내용은 그대로고 받은 시각만 새로움: sync_state만 갱신
            return;
          }
        }
        if (input) {
          writeSchoolNotices(tx, input);
          writtenGen = tx.gen;
          rows = input.notices.length;
        }
      },
      { now: deps.now, shouldCommit: guard, okAt: () => okAt }
    );
  } catch (e) {
    if (skipped) return { written: false, skipped };
    if (e instanceof SyncAbortedError) return { written: false, skipped: 'not_current' };
    throw e;
  }
  if (writtenGen !== null) lastWritten.set(key, { sig, gen: writtenGen, okAt });
  return { written: true, rows };
}

/**
 * 게스트 DB → 계정 DB: 학교 공지 캐시·기준 번호를 옮긴다 (로그인할 때 한 번, 두 번 해도 같은 결과).
 * 계정 DB의 학교 공지 줄에서 게스트 DB를 읽고 쓰므로, 뒤에 부른 shadowWriteSchoolNotices보다 먼저 끝난다.
 * 게스트 DB가 비어 있으면 쓰지 않는다.
 */
export async function importGuestSchoolData(userId: string | null | undefined, deps: ShadowDeps = {}): Promise<SchoolShadowResult> {
  const guard = shadowWriteGuard(userId, deps.isCurrent);
  const account = await accountScopeFor(userId);
  if (account === GUEST_SCOPE) return { written: false, skipped: 'guest' };
  if (!guard()) return { written: false, skipped: 'not_current' };
  return writeSchoolLane(account, guard, deps, { importGuest: true, input: null });
}

/**
 * 화면의 homepage(공지 목록·새 글 기준·읽음 기준 번호)를 대상 DB에 쓴다. userId가 비었으면 게스트 DB.
 * importFromGuest면 같은 batch에서 게스트 DB 값을 먼저 옮긴 뒤 쓴다(로그인 직후).
 */
export async function shadowWriteSchoolNotices(
  userId: string | null | undefined,
  homepage: HomepageData | undefined,
  deps: ShadowDeps & { importFromGuest?: boolean } = {}
): Promise<SchoolShadowResult> {
  const guard = shadowWriteGuard(userId, deps.isCurrent);
  const account = await accountScopeFor(userId);
  if (!guard()) return { written: false, skipped: 'not_current' };
  return writeSchoolLane(account, guard, deps, {
    importGuest: !!deps.importFromGuest && account !== GUEST_SCOPE,
    input: schoolWriteInput(homepage),
    fetchedAt: homepage?.noticesFetchedAt,
  });
}

/** 학사·학생 정보: 로그인한 계정 DB에만. 게스트면 쓰지 않는다 */
export async function shadowWriteAcademic(
  userId: string | null | undefined,
  academic: AcademicData | undefined,
  profile: StudentProfile | undefined,
  deps: ShadowDeps = {}
): Promise<SchoolShadowResult> {
  const guard = shadowWriteGuard(userId, deps.isCurrent);
  const account = await accountScopeFor(userId);
  if (account === GUEST_SCOPE) return { written: false, skipped: 'guest' };
  if (!guard()) return { written: false, skipped: 'not_current' };
  const input = academicWriteInput(academic, profile);
  if (!input) return { written: false, skipped: 'empty' };
  const r = await writeOnce(account, ACADEMIC_SOURCE, academicInputSignature(input), tx => writeAcademic(tx, input), guard, deps);
  return r === 'written' ? { written: true, rows: input.datasets.length } : { written: false, skipped: r };
}
