// LocalDb 공용 타입과 계정 파일 규칙 (docs/db-redesign.md 1.1·1.3)
// 네이티브(LocalDbPlugin.java), Node 테스트(nodeDriver.ts), 개발 서버(webDriver.ts)가 같은 인터페이스를 구현한다.

/** SQL 자리표시자(?)에 넣는 값. boolean은 1/0으로, undefined는 NULL로 저장된다 */
export type SqlValue = string | number | boolean | null | undefined;

/** 직렬화·바인딩 직전 값 (undefined는 null로 바뀐 뒤) */
export type CleanSqlValue = string | number | boolean | null;

/**
 * 자리표시자 값 검사·정규화. 세 드라이버(native·web·node)가 JSON 직렬화·브리지 전달 **전에** 부른다.
 * - undefined → null
 * - NaN·Infinity·-Infinity는 거부 (JSON.stringify가 조용히 null로 바꾸는 것을 막음)
 * - string·number·boolean·null 밖의 값(객체·배열·Date·bigint·symbol·함수 등)은 거부
 */
export function sanitizeSqlParams(params: unknown): CleanSqlValue[] {
  if (params === undefined || params === null) return [];
  if (!Array.isArray(params)) throw new Error('params는 배열이어야 합니다');
  return params.map((v, i) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new Error(`${i + 1}번째 값: 숫자가 아닌 값은 넣을 수 없습니다: ${String(v)}`);
      return v;
    }
    if (typeof v === 'string' || typeof v === 'boolean') return v;
    throw new Error(`${i + 1}번째 값 형식을 넣을 수 없습니다: ${Array.isArray(v) ? 'array' : typeof v}`);
  });
}

/** batch 문장 목록 검사·정규화 (sql은 문자열이어야 하고 params는 sanitizeSqlParams 규칙) */
export function sanitizeStatements(statements: unknown): { sql: string; params: CleanSqlValue[] }[] {
  if (!Array.isArray(statements)) throw new Error('statements는 배열이어야 합니다');
  return statements.map((s, i) => {
    if (!s || typeof s !== 'object' || typeof (s as SqlStatement).sql !== 'string') throw new Error(`${i}번 문장: sql이 문자열이 아닙니다`);
    try {
      return { sql: (s as SqlStatement).sql, params: sanitizeSqlParams((s as SqlStatement).params) };
    } catch (e: any) {
      throw new Error(`${i}번 문장: ${e?.message || e}`);
    }
  });
}

export interface SqlStatement {
  sql: string;
  params?: SqlValue[];
}

/**
 * 어느 DB 파일을 쓸지: 'guest'(로그아웃·로그인 전 학교 소식) 또는 계정 아이디 SHA-256 전체(64자리 소문자 hex).
 * 아이디 원문은 플러그인으로 넘기지 않는다. 만들 때는 accountScopeFor()를 쓴다.
 */
export type AccountScope = 'guest' | string;

export const GUEST_SCOPE: AccountScope = 'guest';

export interface BatchResult {
  /** 문장들이 바꾼 행 수 합계 */
  changes: number;
  /** 이 batch 뒤의 변경 번호 */
  seq: number;
  /** 바뀐 테이블(정렬). 모르는 문장이 있으면 ['*'] */
  tables: string[];
}

export interface ChangesResult {
  seq: number;
  /** since 이후 바뀐 테이블. 기록이 모자라거나(프로세스 재시작 등) 모르는 문장이 있었으면 ['*'] */
  tables: string[];
}

export interface LocalDbChangeEvent {
  seq: number;
  tables: string[];
  account: AccountScope;
  /** 계정 파일을 지운 뒤의 알림(deleteAccount). 듣는 쪽은 다시 읽지 말 것: query가 빈 파일을 새로 만든다 */
  deleted?: boolean;
}

export interface LocalDbClient {
  /** 읽기 전용(SELECT·WITH·읽기 PRAGMA 한 문장). 그 밖은 거부 */
  query<T = Record<string, unknown>>(account: AccountScope, sql: string, params?: SqlValue[]): Promise<T[]>;
  /** 트랜잭션 하나로 실행. 하나라도 실패하면 모두 취소하고 오류 */
  batch(account: AccountScope, statements: SqlStatement[]): Promise<BatchResult>;
  changes(since: number): Promise<ChangesResult>;
  /** 계정 DB 파일(.db, -wal, -shm)을 지운다. 게스트 파일은 지우지 않는다 */
  deleteAccount(account: AccountScope): Promise<{ deleted: boolean }>;
  /** batch·deleteAccount 뒤에 불린다. 해제 함수를 돌려준다 */
  onChange(listener: (e: LocalDbChangeEvent) => void): () => void;
}

const HEX64 = /^[0-9a-f]{64}$/;

export function isValidAccountScope(account: unknown): account is AccountScope {
  return account === GUEST_SCOPE || (typeof account === 'string' && HEX64.test(account));
}

/** 계정 아이디 정규화: 앞뒤 공백 제거 + 소문자 */
export function normalizeUserId(userId: string): string {
  return String(userId ?? '').trim().toLowerCase();
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

/** 정규화한 계정 아이디의 SHA-256(64자리 소문자 hex). 브라우저·Node 모두 Web Crypto 사용 */
export async function computeAccountHash(userId: string): Promise<string> {
  const norm = normalizeUserId(userId);
  if (!norm) throw new Error('계정 아이디가 비어 있습니다');
  const subtle = (globalThis as any).crypto?.subtle;
  if (!subtle) throw new Error('이 환경에는 Web Crypto(SHA-256)가 없습니다');
  return toHex(await subtle.digest('SHA-256', new TextEncoder().encode(norm)));
}

/** 파일 이름에 쓰는 앞 8자리 */
export function accountTag(hash: string): string {
  return hash.slice(0, 8);
}

/** 로그인 상태면 계정 해시, 아니면 게스트 */
export async function accountScopeFor(userId: string | null | undefined): Promise<AccountScope> {
  return userId && normalizeUserId(userId) ? computeAccountHash(userId) : GUEST_SCOPE;
}

/** DB 파일 이름. index 1 = hs_app_<tag>.db, 2 이상 = 앞 8자리가 겹친 다른 계정용 hs_app_<tag>_<index>.db */
export function accountFileName(account: AccountScope, index = 1): string {
  if (account === GUEST_SCOPE) return 'hs_app_guest.db';
  return index <= 1 ? `hs_app_${accountTag(account)}.db` : `hs_app_${accountTag(account)}_${index}.db`;
}

/** 앞 8자리 충돌 시 살펴볼 최대 파일 수 */
export const MAX_ACCOUNT_FILE_INDEX = 16;
