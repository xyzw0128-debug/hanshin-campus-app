// useLive 코어: 앱 전역 읽기 캐시(LRU 64) + 변경 이벤트로 무효화 (docs/db-redesign.md 1.8, 7절)
// React와 분리해 Node 테스트에서 그대로 검사한다(tests/test_use_live.mjs). React 훅은 db/useLive.ts.
// - 캐시 키 = 계정 + key + JSON(params). 계정이 키에 들어가므로 계정을 바꿔도 이전 계정 결과가 나오지 않는다
// - localDbChange 이벤트(계정 일치) 또는 앱 복귀 때 changes(lastSeq)(모든 계정)의 tables와 겹치는 항목만 다시 읽는다. '*'면 모두
// - seq 역순 도착: 이벤트의 tables는 seq가 이미 본 값보다 작아도 항상 무효화에 쓰고, lastSeq는 Math.max로만 올린다
// - 다시 읽은 결과가 이전과 같으면(행마다 값 비교) 스냅샷을 바꾸지 않아 리렌더하지 않는다
// - 계정 파일을 지운 이벤트(deleted)는 다시 읽지 않는다: query가 지운 파일을 빈 파일로 되살리기 때문
// - DB를 쓸 수 없으면(배포 웹 등) 오류를 삼키고 status 'error' → 호출하는 쪽이 fallback 값을 쓴다
import type { AccountScope, LocalDbChangeEvent, LocalDbClient, SqlValue } from './types';

export const LIVE_CACHE_SIZE = 64;

export interface LiveSpec {
  account: AccountScope;
  /** 사람이 읽는 이름 (예: 'agenda:events'). 같은 key·params면 결과를 공유한다 */
  key: string;
  sql: string;
  params?: SqlValue[];
  /** 이 읽기가 의존하는 테이블. 변경 이벤트의 tables와 겹치면 다시 읽는다 */
  tables: string[];
}

export type LiveStatus = 'loading' | 'ok' | 'error';

export interface LiveSnapshot<T = Record<string, unknown>> {
  status: LiveStatus;
  /** status 'ok'일 때만 있음 */
  rows: T[] | undefined;
}

interface Entry {
  cacheKey: string;
  spec: LiveSpec;
  tables: Set<string>;
  snapshot: LiveSnapshot<any>;
  listeners: Set<() => void>;
  /** 마지막으로 시작한 읽기 번호. 늦게 끝난 이전 읽기 결과는 버린다 */
  token: number;
  /** 구독자가 없는 동안 무효화됨 (다음 구독 때 어차피 다시 읽음) */
  stale: boolean;
}

export function liveCacheKey(account: AccountScope, key: string, params?: SqlValue[]): string {
  return `${account}\u0000${key}\u0000${JSON.stringify(params ?? [])}`;
}

/** 행 배열 값 비교 (행 순서·열 이름·값이 모두 같으면 true). 값은 원시값이라 Object.is로 충분 */
export function sameRows(a: readonly Record<string, unknown>[] | undefined, b: readonly Record<string, unknown>[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (!x || !y || typeof x !== 'object' || typeof y !== 'object') return false;
    const kx = Object.keys(x);
    if (kx.length !== Object.keys(y).length) return false;
    for (const k of kx) {
      if (!Object.prototype.hasOwnProperty.call(y, k) || !Object.is(x[k], y[k])) return false;
    }
  }
  return true;
}

const LOADING: LiveSnapshot<any> = Object.freeze({ status: 'loading', rows: undefined }) as LiveSnapshot<any>;
const ERROR: LiveSnapshot<any> = Object.freeze({ status: 'error', rows: undefined }) as LiveSnapshot<any>;

export class LiveStore {
  /** Map 삽입 순서 = LRU 순서 (앞이 가장 오래 안 쓴 것) */
  private readonly entries = new Map<string, Entry>();
  private seqSeen = 0;
  /** 파일을 지운 계정. 그 계정에 새로 쓴 이벤트가 오거나 화면이 새로 구독하기 전에는 다시 읽지 않는다 */
  private readonly deletedAccounts = new Set<AccountScope>();
  private detach: (() => void) | null = null;

  constructor(
    private readonly getDb: () => LocalDbClient,
    readonly capacity: number = LIVE_CACHE_SIZE
  ) {}

  /** 지금까지 본 가장 큰 변경 번호 */
  get lastSeq(): number {
    return this.seqSeen;
  }

  get size(): number {
    return this.entries.size;
  }

  /** LRU 순서(오래된 것부터)의 캐시 키 (테스트·디버그용) */
  keys(): string[] {
    return Array.from(this.entries.keys());
  }

  has(spec: Pick<LiveSpec, 'account' | 'key' | 'params'>): boolean {
    return this.entries.has(liveCacheKey(spec.account, spec.key, spec.params));
  }

  /** DB 변경 이벤트 구독 (한 번만). 해제 함수를 돌려준다 */
  attach(): () => void {
    if (!this.detach) {
      let off: () => void = () => undefined;
      try {
        off = this.getDb().onChange(e => this.handleChange(e));
      } catch {
        /* DB 없음: 이벤트 없이 동작 */
      }
      this.detach = () => {
        off();
        this.detach = null;
      };
    }
    return this.detach;
  }

  private touch(entry: Entry) {
    this.entries.delete(entry.cacheKey);
    this.entries.set(entry.cacheKey, entry);
  }

  private ensure(spec: LiveSpec): Entry {
    const cacheKey = liveCacheKey(spec.account, spec.key, spec.params);
    let entry = this.entries.get(cacheKey);
    if (entry) {
      // 같은 키에 SQL·테이블이 바뀌었으면 (코드 변경 등) 새로 만든다
      if (entry.spec.sql !== spec.sql || entry.spec.tables.join('\u0000') !== spec.tables.join('\u0000')) {
        entry.spec = spec;
        entry.tables = new Set(spec.tables);
        entry.stale = true;
      }
      this.touch(entry);
      return entry;
    }
    entry = { cacheKey, spec, tables: new Set(spec.tables), snapshot: LOADING, listeners: new Set(), token: 0, stale: true };
    this.entries.set(cacheKey, entry);
    this.evict(entry);
    return entry;
  }

  /** 64개를 넘으면 오래 안 쓴 것부터 버린다. 지금 화면이 구독 중인 항목은 버리지 않는다 */
  private evict(keep: Entry) {
    if (this.entries.size <= this.capacity) return;
    for (const e of this.entries.values()) {
      if (this.entries.size <= this.capacity) break;
      if (e === keep || e.listeners.size > 0) continue;
      this.entries.delete(e.cacheKey);
      e.token++; // 진행 중인 읽기 결과도 버림
    }
  }

  /** 지금 스냅샷 (없으면 만들고 'loading'). React useSyncExternalStore의 getSnapshot */
  getSnapshot<T>(spec: LiveSpec): LiveSnapshot<T> {
    return this.ensure(spec).snapshot as LiveSnapshot<T>;
  }

  /** 구독. 첫 구독자면(화면을 다시 열면) 캐시 값을 그대로 둔 채 새로 읽는다 */
  subscribe(spec: LiveSpec, listener: () => void): () => void {
    const entry = this.ensure(spec);
    entry.listeners.add(listener);
    // 새로 여는 화면은 의도한 읽기(다시 로그인 등)이므로 지운 계정 표시를 푼다
    if (entry.listeners.size === 1) this.deletedAccounts.delete(spec.account);
    if (entry.listeners.size === 1 || (entry.stale && !this.deletedAccounts.has(spec.account))) this.refresh(entry);
    return () => {
      entry.listeners.delete(listener);
    };
  }

  /** 다시 읽기. 결과가 이전과 같으면 알리지 않는다 */
  private refresh(entry: Entry): Promise<void> {
    const token = ++entry.token;
    entry.stale = false;
    const { account, sql, params } = entry.spec;
    let p: Promise<any[]>;
    try {
      p = Promise.resolve(this.getDb().query(account, sql, params ?? []));
    } catch (e) {
      p = Promise.reject(e);
    }
    return p.then(
      rows => {
        if (token !== entry.token || this.entries.get(entry.cacheKey) !== entry) return;
        const prev = entry.snapshot;
        const next = Array.isArray(rows) ? rows : [];
        if (prev.status === 'ok' && sameRows(prev.rows, next)) return;
        entry.snapshot = { status: 'ok', rows: next };
        this.notify(entry);
      },
      () => {
        if (token !== entry.token || this.entries.get(entry.cacheKey) !== entry) return;
        if (entry.snapshot.status === 'error') return;
        entry.snapshot = ERROR;
        this.notify(entry);
      }
    );
  }

  private notify(entry: Entry) {
    for (const l of Array.from(entry.listeners)) {
      try {
        l();
      } catch {
        /* 듣는 쪽 오류는 무시 */
      }
    }
  }

  private invalidate(entry: Entry) {
    if (entry.listeners.size > 0) void this.refresh(entry);
    else {
      entry.token++;
      entry.stale = true;
    }
  }

  /**
   * 변경 알림. account가 있으면 그 계정 항목만, 없으면(changes() 결과) 모든 계정.
   * seq가 이미 본 값보다 작아도(역순 도착) 무효화는 항상 한다. lastSeq는 Math.max로만.
   */
  handleChange(e: { seq: number; tables: string[]; account?: AccountScope; deleted?: boolean }): void {
    const seq = Number(e?.seq);
    if (Number.isFinite(seq)) this.seqSeen = Math.max(this.seqSeen, seq);
    if (e?.deleted === true) {
      if (e.account !== undefined) {
        this.deletedAccounts.add(e.account);
        this.clearAccount(e.account);
      }
      return;
    }
    if (e?.account !== undefined) this.deletedAccounts.delete(e.account);
    const tables = Array.isArray(e?.tables) ? e.tables : ['*'];
    if (tables.length === 0) return;
    const all = tables.includes('*');
    for (const entry of Array.from(this.entries.values())) {
      if (e.account !== undefined && entry.spec.account !== e.account) continue;
      if (this.deletedAccounts.has(entry.spec.account)) continue; // resync(계정 없음)가 지운 파일을 되살리지 않게
      if (all || tables.some(t => entry.tables.has(t))) this.invalidate(entry);
    }
  }

  /** 앱 복귀: 놓친 변경을 changes(lastSeq)로 받아 무효화. 실패하면 조용히 넘어간다 */
  async resync(): Promise<void> {
    try {
      const r = await this.getDb().changes(this.seqSeen);
      this.handleChange({ seq: r.seq, tables: r.tables });
    } catch {
      /* DB 없음 */
    }
  }

  /**
   * 특정 계정의 캐시만 비움 (로그아웃으로 계정 DB 파일을 지울 때 낡은 스냅샷 잔류 방지).
   * 구독 중인 항목은 맵에 남겨 'loading'으로 되돌리고 알린다: 지우면 화면이 이후 변경 이벤트를 못 받는다
   */
  clearAccount(account: AccountScope): void {
    for (const [k, e] of Array.from(this.entries.entries())) {
      if (e.spec.account !== account) continue;
      e.token++; // 진행 중인 읽기 결과도 버림
      if (e.listeners.size === 0) {
        this.entries.delete(k);
        continue;
      }
      e.stale = true;
      e.snapshot = LOADING;
      this.notify(e);
    }
  }

  /** 모든 캐시를 비움 (테스트용) */
  clear(): void {
    for (const e of this.entries.values()) e.token++;
    this.entries.clear();
    this.deletedAccounts.clear();
  }
}

export type { LocalDbChangeEvent };
