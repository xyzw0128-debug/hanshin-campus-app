// Android LocalDbPlugin.java 브리지. 플러그인 메서드를 바꾸면 LocalDbPlugin의 @PluginMethod도 함께 고칠 것.
import { registerPlugin } from '@capacitor/core';
import type {
  AccountScope,
  BatchResult,
  ChangesResult,
  LocalDbChangeEvent,
  LocalDbClient,
  SqlStatement,
  SqlValue,
} from './types';
import { sanitizeSqlParams, sanitizeStatements } from './types';

export interface LocalDbPluginInterface {
  query(options: { account: AccountScope; sql: string; params: SqlValue[] }): Promise<{ rows: Record<string, unknown>[] }>;
  batch(options: { account: AccountScope; statements: { sql: string; params: SqlValue[] }[] }): Promise<BatchResult>;
  changes(options: { since: number }): Promise<ChangesResult>;
  deleteAccount(options: { account: AccountScope }): Promise<{ deleted: boolean }>;
  addListener(eventName: 'localDbChange', listener: (e: LocalDbChangeEvent) => void): Promise<{ remove: () => Promise<void> }>;
}

const LocalDb = registerPlugin<LocalDbPluginInterface>('LocalDb');

export function createNativeLocalDb(): LocalDbClient {
  return {
    async query<T>(account: AccountScope, sql: string, params?: SqlValue[]) {
      // 브리지(JSON) 직렬화 전에 검사: NaN·Infinity·객체 등은 여기서 거부
      const res = await LocalDb.query({ account, sql, params: sanitizeSqlParams(params) });
      return (res.rows ?? []) as T[];
    },
    async batch(account: AccountScope, statements: SqlStatement[]) {
      return LocalDb.batch({ account, statements: sanitizeStatements(statements) });
    },
    changes(since: number) {
      return LocalDb.changes({ since });
    },
    deleteAccount(account: AccountScope) {
      return LocalDb.deleteAccount({ account });
    },
    onChange(listener) {
      let handle: { remove: () => Promise<void> } | null = null;
      let removed = false;
      // 리스너 오류가 브리지 이벤트 처리로 번지지 않게 격리, 해제 뒤 늦게 온 이벤트는 무시
      const wrapped = (e: LocalDbChangeEvent) => {
        if (removed) return;
        try {
          listener(e);
        } catch {
          /* 듣는 쪽 오류는 무시 */
        }
      };
      LocalDb.addListener('localDbChange', wrapped)
        .then(h => {
          if (removed) h.remove().catch(() => {});
          else handle = h;
        })
        .catch(() => {});
      return () => {
        removed = true;
        if (handle) handle.remove().catch(() => {});
      };
    },
  };
}
