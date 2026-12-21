// SQLite 3.8.x 방언 검사기 (docs/db-redesign.md "SQL 방언 규칙").
// 오래된 기기의 내장 SQLite에서 안 되는 문법이 src/**(.sql·.ts·.tsx) 또는 Java 문자열에 들어오면 실패한다.
// 실행: node tests/check_sql_dialect.mjs [폴더…]   (기본 src, android/app/src/main/java/kr/ac/hs/lmsnotifier). 네트워크 접속 없음.
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

/** [규칙 이름, 정규식, 대신 쓸 것] — 정규식은 주석을 지운 SQL 텍스트에 적용 */
export const SQL_RULES = [
  ['UPSERT (ON CONFLICT … DO UPDATE/NOTHING, 3.24+)', /\bON\s+CONFLICT\b[^;]*?\bDO\s+(?:UPDATE|NOTHING)\b/i, 'INSERT OR IGNORE 후 UPDATE'],
  ['INSERT OR REPLACE / REPLACE INTO', /\b(?:INSERT\s+OR\s+REPLACE|REPLACE\s+INTO)\b/i, 'INSERT OR IGNORE 후 UPDATE (REPLACE는 행을 지웠다 다시 넣어 rowid·트리거·외래키가 바뀜)'],
  ['RETURNING (3.35+)', /\bRETURNING\b/i, '같은 batch 안에서 SELECT로 다시 읽기'],
  ['STRICT 테이블 (3.37+)', /\)\s*(?:WITHOUT\s+ROWID\s*,\s*)?STRICT\b/i, '앱 코드에서 타입 확인'],
  ['생성 열 GENERATED ALWAYS (3.31+)', /\bGENERATED\s+ALWAYS\b/i, '쓰는 시점에 값을 계산해 일반 열에 저장'],
  ['JSON1 함수 (json_*, 기기 SQLite에 없을 수 있음)', /\bjson(?:_[a-z_]+)?\s*\(/i, 'JSON은 TEXT로 저장하고 앱 코드에서 파싱'],
  ['JSON 연산자 ->, ->> (3.38+)', /->>?/, 'JSON은 앱 코드에서 파싱'],
  ['윈도 함수 OVER ( (3.25+)', /\bOVER\s*\(/i, '앱 코드에서 순위·누적 계산'],
  ['WINDOW 절 (3.25+)', /\bWINDOW\s+\w+\s+AS\b/i, '앱 코드에서 계산'],
  ['FILTER (WHERE …) 집계 (3.30+)', /\bFILTER\s*\(\s*WHERE\b/i, 'SUM(CASE WHEN … THEN 1 ELSE 0 END)'],
  ['NULLS FIRST/LAST (3.30+)', /\bNULLS\s+(?:FIRST|LAST)\b/i, 'ORDER BY (col IS NULL), col'],
  ['IIF() (3.32+)', /\bIIF\s*\(/i, 'CASE WHEN … THEN … ELSE … END'],
  ['ALTER TABLE … RENAME COLUMN (3.25+)', /\bALTER\s+TABLE\b[^;]*\bRENAME\s+COLUMN\b/i, '새 테이블을 만들어 옮기기'],
  ['ALTER TABLE … DROP COLUMN (3.35+)', /\bALTER\s+TABLE\b[^;]*\bDROP\s+COLUMN\b/i, '새 테이블을 만들어 옮기기'],
  ['format() (3.38+)', /\bformat\s*\(/i, 'printf()'],
];

/** SQL 텍스트에서 -- 와 /* *\/ 주석을 지우고, 문자열 리터럴 '…' 의 내용은 비운다 (안의 문구는 SQL이 아님). "식별자"는 그대로 */
export function stripSqlComments(sql) {
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      const end = j < sql.length ? j : sql.length - 1;
      out += c === "'" ? "''" : sql.slice(i, end + 1);
      i = end;
    } else if (c === '-' && sql[i + 1] === '-') {
      const nl = sql.indexOf('\n', i);
      i = nl < 0 ? sql.length : nl - 1;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 1;
      out += ' ';
    } else {
      out += c;
    }
  }
  return out;
}

/** TS/JS 코드에서 문자열·템플릿 리터럴 내용만 꺼낸다 (주석 안의 설명 문구는 검사하지 않음) */
export function extractTsStrings(code) {
  const parts = [];
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i);
      i = nl < 0 ? code.length : nl;
    } else if (c === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end < 0 ? code.length : end + 1;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      let s = '';
      while (j < code.length && code[j] !== c) {
        if (code[j] === '\\') {
          s += code[j + 1] ?? '';
          j += 2;
          continue;
        }
        if (c === '`' && code[j] === '$' && code[j + 1] === '{') {
          // ${…} 자리는 값이 들어가는 곳: 공백으로 둔다
          let depth = 1;
          j += 2;
          while (j < code.length && depth > 0) {
            if (code[j] === '{') depth++;
            else if (code[j] === '}') depth--;
            j++;
          }
          s += ' ? ';
          continue;
        }
        s += code[j];
        j++;
      }
      parts.push(s);
      i = j;
    }
  }
  return parts;
}

function skipJavaWsAndComments(code, start) {
  let i = start;
  while (i < code.length) {
    if (/\s/.test(code[i])) {
      i++;
    } else if (code[i] === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i);
      i = nl < 0 ? code.length : nl + 1;
    } else if (code[i] === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end < 0 ? code.length : end + 2;
    } else {
      break;
    }
  }
  return i;
}

function decodeJavaEscape(ch) {
  if (ch === 'n') return '\n';
  if (ch === 'r') return '\r';
  if (ch === 't') return '\t';
  return ch ?? '';
}

/** Java 코드에서 문자열 리터럴("…" 및 + 로 이어진 여러 줄 문자열)만 꺼낸다 (주석·char 리터럴은 건너뜀) */
export function extractJavaStrings(code) {
  const parts = [];
  const n = code.length;
  let i = 0;
  let cur = null;
  const flush = () => {
    if (cur !== null) {
      parts.push(cur);
      cur = null;
    }
  };
  while (i < n) {
    const c = code[i];
    if (c === '/' && code[i + 1] === '/') {
      flush();
      const nl = code.indexOf('\n', i);
      i = nl < 0 ? n : nl + 1;
    } else if (c === '/' && code[i + 1] === '*') {
      flush();
      const end = code.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else if (c === "'") {
      flush();
      i++;
      while (i < n && code[i] !== "'") {
        i += code[i] === '\\' ? 2 : 1;
      }
      i++;
    } else if (code.startsWith('"""', i)) {
      flush();
      let j = i + 3;
      let s = '';
      while (j < n && !code.startsWith('"""', j)) {
        if (code[j] === '\\') {
          s += decodeJavaEscape(code[j + 1]);
          j += 2;
        } else {
          s += code[j++];
        }
      }
      parts.push(s);
      i = j < n ? j + 3 : n;
    } else if (c === '"') {
      let j = i + 1;
      let s = '';
      while (j < n && code[j] !== '"') {
        if (code[j] === '\\') {
          s += decodeJavaEscape(code[j + 1]);
          j += 2;
        } else {
          s += code[j++];
        }
      }
      cur = cur === null ? s : cur + s;
      i = j < n ? j + 1 : n;
      const k = skipJavaWsAndComments(code, i);
      if (code[k] === '+') {
        const m = skipJavaWsAndComments(code, k + 1);
        if (code[m] === '"' && !code.startsWith('"""', m)) {
          i = m;
          continue;
        }
      }
      flush();
    } else {
      flush();
      i++;
    }
  }
  flush();
  return parts;
}

const SQL_STMT_RE = /\b(?:SELECT|INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|WITH|PRAGMA)\b/i;

/** 위반 목록 [{rule, hint, line, snippet}]. kind: 'sql' | 'ts' | 'java' */
export function findSqlViolations(text, kind = 'sql') {
  const chunks =
    kind === 'ts'
      ? extractTsStrings(text).map(stripSqlComments)
      : kind === 'java'
        ? extractJavaStrings(text).map(stripSqlComments)
        : [stripSqlComments(text)];
  const found = [];
  for (const chunk of chunks) {
    // TS·Java 문자열은 실제 SQL 문장으로 보이는 조각만 검사해 로그·에러 메시지의 '->', 'returning', 'format(' 오탐을 피한다
    if (kind !== 'sql' && !SQL_STMT_RE.test(chunk)) continue;
    for (const [rule, re, hint] of SQL_RULES) {
      const m = chunk.match(re);
      if (m) {
        const lineInChunk = chunk.slice(0, m.index).split('\n').length;
        found.push({ rule, hint, line: lineInChunk, snippet: m[0].replace(/\s+/g, ' ').slice(0, 80) });
      }
    }
  }
  return found;
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(sql|ts|tsx|java)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

export function checkDirs(dirs) {
  const files = dirs.flatMap(d => walk(d));
  const problems = [];
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const kind = f.endsWith('.sql') ? 'sql' : f.endsWith('.java') ? 'java' : 'ts';
    for (const v of findSqlViolations(text, kind)) problems.push({ file: f, ...v });
  }
  return { files, problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dirs =
    process.argv.length > 2
      ? process.argv.slice(2).map(d => path.resolve(d))
      : [path.join(root, 'src'), path.join(root, 'android/app/src/main/java/kr/ac/hs/lmsnotifier')];
  const { files, problems } = checkDirs(dirs);
  if (problems.length) {
    console.error('SQLite 3.8.x 금지 문법 발견:');
    for (const p of problems) console.error(`  ${path.relative(root, p.file)} (조각 ${p.line}행): ${p.rule} — "${p.snippet}" → ${p.hint}`);
    process.exit(1);
  }
  console.log(`SQL dialect check PASSED (${files.length} files in ${dirs.map(d => path.relative(root, d) || '.').join(', ')})`);
}
