// 앱 알림 ↔ 공용 장부(lg_*) 연결 (6단계, docs/db-redesign.md 9절)
// - 로그인한 계정 DB에만 쓴다. 게스트는 장부를 쓰지 않는다 (LMS·비교과·신청 기간은 개인 데이터)
// - DB를 쓸 수 없으면(배포 웹 등) 막지 않는다: 선점은 "모두 보내도 됨"으로 돌려줘 화면 상태(메모리)의 기록만으로 판단한다
// - 작업 직전에 isCurrent()를 확인해 로그아웃·계정 전환 뒤에는 보내지도 쓰지도 않는다
import { getLocalDb } from '../db';
import { GUEST_SCOPE, type AccountScope, type LocalDbClient } from '../db/types';
import { enqueueAccountTask } from '../db/cacheTx';
import {
  ENTITY_SCHOOL_NOTICE,
  claimNotification,
  getSeenKeys,
  hasAppBaseline,
  importLegacyLedger,
  markSeen,
  newItemNotifKey,
  pruneLedger,
  readAllWorkerNotifiedNos,
  schoolNoticeNotifKey,
  type LegacyLedger,
  type SeenKind,
} from '../db/repos/ledger';
import type { UserStateTarget } from './userStateStore';
import { debugLog } from './debugLog';

export const LEDGER_LANE = '#ledger';

/** 대상 DB와 로그인 세대 확인 (사용자 상태 DB와 같은 모양) */
export type LedgerTarget = UserStateTarget;

type Outcome<T> = { ok: true; value: T } | { ok: false; reason: 'not_current' | 'guest' | 'error' };

let loggedFailure = false;

async function run<T>(t: LedgerTarget, task: (db: LocalDbClient, account: AccountScope, now: number) => Promise<T>): Promise<Outcome<T>> {
  try {
    if (!t.isCurrent()) return { ok: false, reason: 'not_current' };
    const account = await t.scope;
    if (account === GUEST_SCOPE) return { ok: false, reason: 'guest' };
    return await enqueueAccountTask<Outcome<T>>(account, LEDGER_LANE, async () => {
      // 줄을 기다리는 사이 로그아웃했을 수 있음: DB 파일을 열기(없으면 새로 만듦) 전에 다시 확인
      if (!t.isCurrent()) return { ok: false, reason: 'not_current' };
      return { ok: true, value: await task(t.db ?? getLocalDb(), account, (t.now ?? Date.now)()) };
    });
  } catch (e: any) {
    // DB가 아예 없는 환경에서 같은 오류를 계속 남기지 않게 한 번만
    if (!loggedFailure) debugLog('db', '알림 장부 사용 실패', { error: e?.name || 'error' });
    loggedFailure = true;
    return { ok: false, reason: 'error' };
  }
}

/** 옛 기록(AppStateData) 1회 이전 + 오래된 장부 정리. 로그인 상태의 앱 시작·로그인 직후에 부른다 */
export async function prepareLedger(t: LedgerTarget, legacy: LegacyLedger): Promise<boolean> {
  const r = await run(t, async (db, account, now) => {
    await importLegacyLedger(db, account, legacy, now);
    await pruneLedger(db, account, now);
  });
  return r.ok;
}

/** 이미 본(앱이 봤거나 워커가 알린) 항목들. 못 읽으면 빈 집합 */
export async function loadSeen(t: LedgerTarget, kinds: SeenKind[]): Promise<Set<string>> {
  const r = await run(t, async (db, account) => {
    const out = new Set<string>();
    for (const kind of kinds) for (const k of await getSeenKeys(db, account, kind)) out.add(k);
    return out;
  });
  return r.ok ? r.value : new Set();
}

/** 앱이 목록을 온전히 받아 본 적이 있는 종류들. 못 읽으면 빈 집합 */
export async function loadBaselines(t: LedgerTarget, kinds: SeenKind[]): Promise<Set<SeenKind>> {
  const r = await run(t, async (db, account) => {
    const out = new Set<SeenKind>();
    for (const kind of kinds) if (await hasAppBaseline(db, account, kind)) out.add(kind);
    return out;
  });
  return r.ok ? r.value : new Set();
}

/**
 * 새 항목 알림 선점: 지금 보내도 되는 항목만 돌려준다 (워커가 먼저 알린 것은 빠짐).
 * DB를 못 쓰면 모두 돌려주고, 로그아웃·계정 전환 뒤면 빈 목록.
 */
export async function claimNewItems<T>(t: LedgerTarget, kind: SeenKind, items: T[], keyOf: (item: T) => string, channel: string): Promise<T[]> {
  if (!items.length) return [];
  const r = await run(t, async (db, account, now) => {
    const mine: T[] = [];
    for (const item of items) {
      if (await claimNotification(db, account, newItemNotifKey(kind, keyOf(item)), kind, channel, now)) mine.push(item);
    }
    return mine;
  });
  if (r.ok) return r.value;
  return (r as { reason: string }).reason === 'not_current' ? [] : items;
}

/** 본 것으로 기록. seeded: 온전한 기준 목록이면 true (워커가 다음부터 새 항목을 알림). baseline: 앱이 다음부터 알림 (LMS 목록) */
export async function recordSeen(t: LedgerTarget, kind: SeenKind, keys: string[], seeded = false, baseline = false): Promise<boolean> {
  return (await run(t, (db, account, now) => markSeen(db, account, kind, keys, now, seeded, baseline))).ok;
}

/** 워커가 이미 알린 학교 공지 출처별 최대 글 번호 맵. DB를 못 쓰면 null */
export async function loadWorkerSchoolNotified(t: LedgerTarget): Promise<Record<string, number> | null> {
  const r = await run(t, (db, account) => readAllWorkerNotifiedNos(db, account));
  return r.ok ? r.value : null;
}

/**
 * 학교 새 글 알림 선점: 지금 보내도 되는 글만 돌려준다 (워커가 먼저 알린 글은 빠짐).
 * DB를 못 쓰면 모두 돌려주고, 로그아웃·계정 전환 뒤면 빈 목록.
 */
export async function claimSchoolNotices<T>(
  t: LedgerTarget,
  items: T[],
  sourceOf: (item: T) => string,
  noOf: (item: T) => string,
  channel: string
): Promise<T[]> {
  if (!items.length) return [];
  const r = await run(t, async (db, account, now) => {
    const mine: T[] = [];
    for (const item of items) {
      const key = schoolNoticeNotifKey(sourceOf(item), noOf(item));
      if (await claimNotification(db, account, key, ENTITY_SCHOOL_NOTICE, channel, now)) mine.push(item);
    }
    return mine;
  });
  if (r.ok) return r.value;
  return (r as { reason: string }).reason === 'not_current' ? [] : items;
}
