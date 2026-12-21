// useLive: DB 읽기 결과를 구독하는 React 훅 (docs/db-redesign.md 1.8, 7절). 캐시·무효화 로직은 db/liveStore.ts
//   const live = useLive(account, 'agenda:events', AGENDA_EVENTS_SQL, [], AGENDA_TABLES);
//   live.status === 'ok' ? live.rows : fallback
// account가 null이면(계정 해시를 아직 모름, DB를 쓰지 않음) 읽지 않고 status 'loading'.
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { getLocalDb } from './index';
import { LiveStore, type LiveSnapshot, type LiveSpec } from './liveStore';
import type { AccountScope, SqlValue } from './types';

export { LIVE_CACHE_SIZE, sameRows, type LiveSnapshot } from './liveStore';

let store: LiveStore | null = null;

/** 앱 전역 캐시 하나. 처음 부를 때 변경 이벤트와 앱 복귀(visibilitychange)를 연결한다 */
export function getLiveStore(): LiveStore {
  if (!store) {
    const s = new LiveStore(getLocalDb);
    s.attach();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void s.resync();
      });
    }
    store = s;
  }
  return store;
}

const DISABLED: LiveSnapshot<any> = Object.freeze({ status: 'loading', rows: undefined }) as LiveSnapshot<any>;
const noop = () => undefined;

export function useLive<T = Record<string, unknown>>(
  account: AccountScope | null | undefined,
  key: string,
  sql: string,
  params: SqlValue[] = [],
  tables: string[] = ['*']
): LiveSnapshot<T> {
  const paramsKey = JSON.stringify(params);
  const tablesKey = tables.join(',');
  const spec = useMemo<LiveSpec | null>(
    () => (account ? { account, key, sql, params: JSON.parse(paramsKey), tables: tablesKey ? tablesKey.split(',') : [] } : null),
    [account, key, sql, paramsKey, tablesKey]
  );
  const subscribe = useCallback((l: () => void) => (spec ? getLiveStore().subscribe(spec, l) : noop), [spec]);
  const getSnapshot = useCallback(() => (spec ? getLiveStore().getSnapshot<T>(spec) : (DISABLED as LiveSnapshot<T>)), [spec]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
