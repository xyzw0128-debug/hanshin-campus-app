// 학교 일정(학사일정·신청 기간·비교과)을 rc_event에 물질화해 쓰기 (4단계, docs/db-redesign.md 1.6·7절)
// 로그인 상태면 계정 DB, 로그아웃·게스트면 게스트 DB. 2~3단계와 같게 isCurrent(로그인 세대)와 로그아웃 삭제 세대(deleteGen)를 지킨다.
// 이 폴더는 사용자 상태(db/repos/userState, services/userStateStore)를 import할 수 없다. rc_event·sync_state만 쓴다.
import { getLocalDb } from '../db';
import { accountScopeFor, type AccountScope } from '../db/types';
import { runSync, SyncAbortedError } from '../db/cacheTx';
import {
  EVENT_ALERT_ROWS_SQL,
  EVENT_SOURCE,
  eventRowsSignature,
  materializeEvents,
  writeEventAlertUpdates,
  writeEvents,
  writeHomepageScheduleState,
  type EventAlertRow,
  type EventMaterializeInput,
} from '../db/repos/events';
import { shadowWriteGuard, type ShadowDeps } from './lmsShadow';

export interface EventShadowResult {
  written: boolean;
  skipped?: 'not_current' | 'unchanged';
  /** 기록한 rc_event 행 수 (물질화) 또는 alert_on을 바꾼 행 수 (카테고리 갱신) */
  rows?: number;
}

/**
 * 계정별 마지막으로 쓴 물질화 결과. 같은 결과를 같은 sync_gen 위에 다시 쓰려 하면 건너뛴다
 * (앱 상태가 바뀔 때마다 부르므로 변화 없는 batch·변경 이벤트를 만들지 않게).
 * gen을 함께 보므로 파일을 지웠거나(sync_gen 0부터 다시) 카테고리 갱신이 끼어들면 다시 쓴다.
 */
const lastWritten = new Map<AccountScope, { sig: string; gen: number; scheduleAt: number }>();

/** 테스트용 */
export function resetEventShadowMemo(): void {
  lastWritten.clear();
}

class SkipWrite extends SyncAbortedError {}

/**
 * 입력 전체로 rc_event를 다시 계산해 쓴다. userId가 비었으면 게스트 DB.
 * 실패(DB 없음 등)는 호출하는 쪽에서 잡는다. 로그아웃·계정 전환 뒤 늦게 끝난 호출은 쓰지 않는다.
 */
export async function shadowWriteEvents(
  userId: string | null | undefined,
  input: Omit<EventMaterializeInput, 'nowMs'> & { nowMs?: number },
  deps: ShadowDeps = {}
): Promise<EventShadowResult> {
  const guard = shadowWriteGuard(userId, deps.isCurrent);
  const account = await accountScopeFor(userId);
  if (!guard()) return { written: false, skipped: 'not_current' };
  const db = deps.db ?? getLocalDb();
  const nowMs = input.nowMs ?? (deps.now ?? Date.now)();
  const rows = materializeEvents({ ...input, nowMs });
  const sig = eventRowsSignature(rows);
  // 내용이 같아도 학사일정을 다시 받았으면 받은 시각은 남긴다 (24시간 간격 판단을 앱을 다시 켠 뒤에도 잇게)
  const scheduleAt = input.homepage?.scheduleFetchedAt ?? 0;
  let skipped = false;
  let writtenGen: number | null = null;
  try {
    await runSync(
      db,
      account,
      EVENT_SOURCE,
      tx => {
        const memo = lastWritten.get(account);
        const same = !!memo && memo.sig === sig && memo.gen === tx.gen - 1;
        if (same && memo!.scheduleAt === scheduleAt) {
          skipped = true;
          throw new SkipWrite();
        }
        if (!same) writeEvents(tx, rows);
        writeHomepageScheduleState(tx, input.homepage);
        writtenGen = tx.gen;
      },
      { now: deps.now, shouldCommit: guard }
    );
  } catch (e) {
    if (skipped) return { written: false, skipped: 'unchanged' };
    if (e instanceof SyncAbortedError) return { written: false, skipped: 'not_current' };
    throw e;
  }
  if (writtenGen !== null) lastWritten.set(account, { sig, gen: writtenGen, scheduleAt });
  return { written: true, rows: rows.length };
}

/**
 * 알림 카테고리 설정(scheduleAlertCategories)이 바뀌었을 때: rc_event.alert_on만 다시 계산해 바뀐 행만 고친다.
 * 물질화와 같은 (계정, 출처) 줄에 서므로 앞서 줄 선 물질화가 끝난 뒤의 행을 기준으로 한다.
 */
export async function shadowUpdateEventAlerts(
  userId: string | null | undefined,
  categories: string[] | undefined,
  deps: ShadowDeps = {}
): Promise<EventShadowResult> {
  const guard = shadowWriteGuard(userId, deps.isCurrent);
  const account = await accountScopeFor(userId);
  if (!guard()) return { written: false, skipped: 'not_current' };
  const db = deps.db ?? getLocalDb();
  let skipped = false;
  let changed = 0;
  try {
    await runSync(
      db,
      account,
      EVENT_SOURCE,
      async tx => {
        const rows = await db.query<EventAlertRow>(account, EVENT_ALERT_ROWS_SQL);
        changed = writeEventAlertUpdates(tx, rows, categories);
        if (changed === 0) {
          skipped = true;
          throw new SkipWrite();
        }
      },
      { now: deps.now, shouldCommit: guard }
    );
  } catch (e) {
    if (skipped) return { written: false, skipped: 'unchanged', rows: 0 };
    if (e instanceof SyncAbortedError) return { written: false, skipped: 'not_current' };
    throw e;
  }
  return { written: true, rows: changed };
}
