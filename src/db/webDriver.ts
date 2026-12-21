// 브라우저 개발(npm run dev)용 LocalDbClient: 개발 서버의 /api/localdb 로 보내고, 서버가 nodeDriver(node:sqlite)로 실행한다.
// 앱 번들에 SQLite(WASM 등)를 넣지 않으려는 선택이다. 개발 서버가 없으면(정적 배포·vite preview) 모든 호출이 실패한다.
// 파일은 저장소 루트 .localdb/ 에 생긴다 (git 제외).
import type { AccountScope, BatchResult, ChangesResult, LocalDbChangeEvent, LocalDbClient, SqlStatement, SqlValue } from './types';
import { sanitizeSqlParams, sanitizeStatements } from './types';

const ENDPOINT = '/api/localdb';

async function call<T>(method: string, args: unknown): Promise<T> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, args }),
  });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* 아래에서 오류 처리 */
  }
  if (!res.ok || !body || body.error) throw new Error(body?.error || `LocalDb 개발 서버 오류 (HTTP ${res.status})`);
  return body.result as T;
}

export function createWebLocalDb(): LocalDbClient {
  const listeners = new Set<(e: LocalDbChangeEvent) => void>();
  // 같은 탭 안에서만 변경을 알린다 (다른 탭·워커는 없음: 개발용)
  // 리스너 하나의 오류가 batch() Promise를 reject하거나 다른 리스너를 막지 않게 격리
  const emit = (e: LocalDbChangeEvent) =>
    listeners.forEach(l => {
      try {
        l(e);
      } catch {
        /* 듣는 쪽 오류는 무시 */
      }
    });
  return {
    query<T>(account: AccountScope, sql: string, params?: SqlValue[]) {
      // JSON.stringify 전에 검사: NaN·Infinity가 null로 바뀌어 저장되는 것을 막음
      return Promise.resolve().then(() => call<T[]>('query', { account, sql, params: sanitizeSqlParams(params) }));
    },
    async batch(account: AccountScope, statements: SqlStatement[]) {
      const r = await call<BatchResult>('batch', { account, statements: sanitizeStatements(statements) });
      if (r.tables.length) emit({ seq: r.seq, tables: r.tables, account });
      return r;
    },
    changes(since: number) {
      return call<ChangesResult>('changes', { since });
    },
    async deleteAccount(account: AccountScope) {
      const r = await call<{ deleted: boolean; seq?: number }>('deleteAccount', { account });
      if (r.deleted) {
        const seq = typeof r.seq === 'number' ? r.seq : (await call<ChangesResult>('changes', { since: 0 })).seq;
        emit({ seq, tables: ['*'], account, deleted: true });
      }
      return { deleted: r.deleted };
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
