// SQL 문장 분할·읽기 전용 가드·바뀐 테이블 추출 (docs/db-redesign.md 1.1)
// Java LocalDbSql.java 와 같은 규칙이다. 두 구현은 tests/fixtures/local_db/sql_cases.json 으로 함께 검증한다.
// SQL을 해석하지 않고 낱말 단위로만 본다: 문자열 리터럴 '…'('' 이스케이프), "식별자", `식별자`, [식별자], -- 주석, /* */ 주석을 구분한다.
// 트리거(CREATE TRIGGER … BEGIN … END)의 안쪽 세미콜론은 다루지 않는다 → 마이그레이션에 트리거를 쓰지 않는다.

const SQ = "'";
const DQ = '"';
const BQ = '`';

/** 주석을 공백 하나로 바꾸고 세미콜론으로 나눈 문장들 (앞뒤 공백 제거, 빈 문장 제외). 문자열·식별자 안의 ; 와 주석 표시는 그대로 둔다 */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let cur = '';
  const n = sql.length;
  let i = 0;
  while (i < n) {
    const c = sql[i];
    if (c === SQ || c === DQ || c === BQ) {
      // 같은 따옴표 두 개는 이스케이프
      let j = i + 1;
      while (j < n) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      cur += sql.slice(i, Math.min(j + 1, n));
      i = j + 1;
    } else if (c === '[') {
      const end = sql.indexOf(']', i + 1);
      const stop = end < 0 ? n : end + 1;
      cur += sql.slice(i, stop);
      i = stop;
    } else if (c === '-' && sql[i + 1] === '-') {
      const nl = sql.indexOf('\n', i);
      i = nl < 0 ? n : nl;
      cur += ' ';
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      cur += ' ';
    } else if (c === ';') {
      const s = cur.trim();
      if (s) out.push(s);
      cur = '';
      i++;
    } else {
      cur += c;
      i++;
    }
  }
  const last = cur.trim();
  if (last) out.push(last);
  return out;
}

/** 낱말: kind 'word'(따옴표 없는 이름·키워드, upper에 대문자), 'ident'(따옴표 친 이름), 'string', 'punct'(한 글자) */
export interface SqlToken {
  kind: 'word' | 'ident' | 'string' | 'punct';
  text: string;
  upper: string;
}

function isWordChar(c: string): boolean {
  return /[A-Za-z0-9_$]/.test(c) || c.charCodeAt(0) > 127;
}

/** 문장 하나(주석은 splitStatements가 이미 지운 것)를 낱말로 */
export function tokenize(stmt: string): SqlToken[] {
  const toks: SqlToken[] = [];
  const n = stmt.length;
  let i = 0;
  while (i < n) {
    const c = stmt[i];
    if (c.charCodeAt(0) <= 32) {
      // 공백·제어 문자 (Java와 같은 기준)
      i++;
    } else if (c === SQ || c === DQ || c === BQ) {
      let j = i + 1;
      let text = '';
      while (j < n) {
        if (stmt[j] === c) {
          if (stmt[j + 1] === c) {
            text += c;
            j += 2;
            continue;
          }
          break;
        }
        text += stmt[j];
        j++;
      }
      toks.push({ kind: c === SQ ? 'string' : 'ident', text, upper: text.toUpperCase() });
      i = j + 1;
    } else if (c === '[') {
      const end = stmt.indexOf(']', i + 1);
      const stop = end < 0 ? n : end;
      const text = stmt.slice(i + 1, stop);
      toks.push({ kind: 'ident', text, upper: text.toUpperCase() });
      i = stop + 1;
    } else if (isWordChar(c)) {
      let j = i;
      while (j < n && isWordChar(stmt[j])) j++;
      const text = stmt.slice(i, j);
      toks.push({ kind: 'word', text, upper: text.toUpperCase() });
      i = j;
    } else {
      toks.push({ kind: 'punct', text: c, upper: c });
      i++;
    }
  }
  return toks;
}

/** SELECT·WITH 안에 있으면 쓰기로 보는 키워드 (REPLACE( 는 문자열 함수라 허용) */
const WRITE_WORDS = new Set([
  'INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'CREATE', 'DROP', 'ALTER', 'ATTACH', 'DETACH', 'VACUUM',
  'REINDEX', 'ANALYZE', 'PRAGMA', 'BEGIN', 'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'RELEASE',
]);

/** 값을 바꾸지 않고 읽기만 하는 PRAGMA (인자 없이) */
const READ_PRAGMAS = new Set([
  'user_version', 'schema_version', 'application_id', 'journal_mode', 'foreign_keys', 'busy_timeout',
  'page_count', 'page_size', 'freelist_count', 'encoding', 'auto_vacuum', 'synchronous', 'database_list',
  'collation_list', 'compile_options', 'data_version', 'integrity_check', 'quick_check', 'foreign_key_check',
]);

/** 인자(이름)를 받아 읽기만 하는 PRAGMA */
const READ_PRAGMAS_WITH_ARG = new Set([
  'table_info', 'table_xinfo', 'index_list', 'index_info', 'index_xinfo', 'foreign_key_list',
  'integrity_check', 'quick_check', 'foreign_key_check',
]);

/** query에 허용하는 SQL인지: 문장 하나, SELECT·WITH(안에 쓰기 키워드 없음) 또는 읽기 PRAGMA */
export function isReadOnlySql(sql: string): boolean {
  const stmts = splitStatements(sql);
  if (stmts.length !== 1) return false;
  const toks = tokenize(stmts[0]);
  if (toks.length === 0 || toks[0].kind !== 'word') return false;
  const first = toks[0].upper;
  if (first === 'SELECT' || first === 'WITH') {
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k];
      if (t.kind !== 'word' || !WRITE_WORDS.has(t.upper)) continue;
      if (t.upper === 'REPLACE' && toks[k + 1] && toks[k + 1].text === '(') continue;
      return false;
    }
    return true;
  }
  if (first === 'PRAGMA') {
    // PRAGMA [schema.]name [ ( arg ) ]
    let k = 1;
    if (toks[k + 1] && toks[k + 1].text === '.') k += 2;
    const nameTok = toks[k];
    if (!nameTok || (nameTok.kind !== 'word' && nameTok.kind !== 'ident')) return false;
    const name = nameTok.text.toLowerCase();
    const rest = toks.slice(k + 1);
    if (rest.length === 0) return READ_PRAGMAS.has(name);
    if (rest.some(t => t.text === '=')) return false;
    const isCall = rest.length === 3 && rest[0].text === '(' && rest[2].text === ')' && rest[1].kind !== 'punct';
    return isCall && READ_PRAGMAS_WITH_ARG.has(name);
  }
  return false;
}

/** [schema.]name 위치의 이름(소문자, schema 뗌). 없으면 null */
function nameAt(toks: SqlToken[], k: number): string | null {
  const t = toks[k];
  if (!t || (t.kind !== 'word' && t.kind !== 'ident')) return null;
  const dot = toks[k + 1];
  if (dot && dot.text === '.') {
    const t2 = toks[k + 2];
    if (!t2 || (t2.kind !== 'word' && t2.kind !== 'ident')) return null;
    return t2.text.toLowerCase();
  }
  return t.text.toLowerCase();
}

function skipWords(toks: SqlToken[], k: number, words: string[]): number {
  let j = k;
  for (const w of words) {
    if (!toks[j] || toks[j].kind !== 'word' || toks[j].upper !== w) return k;
    j++;
  }
  return j;
}

/** 문장 하나가 바꾸는 테이블 이름(소문자). 모르는 모양이면 null → 호출하는 쪽이 '*'(전체 무효화)로 */
export function extractMutatedTable(stmt: string): string | null {
  const toks = tokenize(stmt);
  const w = (k: number) => (toks[k] && toks[k].kind === 'word' ? toks[k].upper : '');
  const OR_ACTIONS = ['ROLLBACK', 'ABORT', 'REPLACE', 'FAIL', 'IGNORE'];
  let k = 0;
  switch (w(0)) {
    case 'INSERT':
      k = 1;
      if (w(k) === 'OR' && OR_ACTIONS.includes(w(k + 1))) k += 2;
      return w(k) === 'INTO' ? nameAt(toks, k + 1) : null;
    case 'REPLACE':
      return w(1) === 'INTO' ? nameAt(toks, 2) : null;
    case 'UPDATE':
      k = 1;
      if (w(k) === 'OR' && OR_ACTIONS.includes(w(k + 1))) k += 2;
      return nameAt(toks, k);
    case 'DELETE':
      return w(1) === 'FROM' ? nameAt(toks, 2) : null;
    case 'CREATE': {
      k = 1;
      if (w(k) === 'TEMP' || w(k) === 'TEMPORARY') k++;
      if (w(k) === 'TABLE') return nameAt(toks, skipWords(toks, k + 1, ['IF', 'NOT', 'EXISTS']));
      if (w(k) === 'UNIQUE') k++;
      if (w(k) === 'INDEX') {
        // CREATE INDEX [IF NOT EXISTS] idx ON table
        const at = toks.findIndex((t, j) => j > k && t.kind === 'word' && t.upper === 'ON');
        return at < 0 ? null : nameAt(toks, at + 1);
      }
      return null;
    }
    case 'DROP':
      if (w(1) === 'TABLE') return nameAt(toks, skipWords(toks, 2, ['IF', 'EXISTS']));
      return null;
    case 'ALTER':
      return w(1) === 'TABLE' ? nameAt(toks, 2) : null;
    default:
      return null;
  }
}

/** batch 문장들이 바꾸는 테이블 목록(정렬, 중복 없음). 하나라도 모르면 ['*'] */
export function extractMutatedTables(statements: string[]): string[] {
  const set = new Set<string>();
  for (const sql of statements) {
    for (const stmt of splitStatements(sql)) {
      const t = extractMutatedTable(stmt);
      if (t === null) return ['*'];
      set.add(t);
    }
  }
  return Array.from(set).sort();
}

/** batch 항목으로 받을 수 없는 문장이면 이유, 받을 수 있으면 null */
export function batchStatementError(sql: string): string | null {
  const stmts = splitStatements(sql);
  if (stmts.length !== 1) return 'batch 항목 하나에는 SQL 문장 하나만 넣을 수 있습니다';
  const toks = tokenize(stmts[0]);
  const first = toks[0] && toks[0].kind === 'word' ? toks[0].upper : '';
  if (!['INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'CREATE', 'DROP', 'ALTER'].includes(first)) {
    return `batch에서 실행할 수 없는 문장입니다: ${first || '?'}`;
  }
  if ((first === 'INSERT' || first === 'UPDATE') && toks[1]?.kind === 'word' && toks[1].upper === 'OR' && toks[2]?.kind === 'word' && toks[2].upper === 'ROLLBACK') {
    return 'batch 안에서는 OR ROLLBACK을 쓸 수 없습니다 (오류 시 batch 전체가 취소됩니다)';
  }
  return null;
}
