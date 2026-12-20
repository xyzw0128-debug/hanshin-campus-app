// import 경계 검사기 (docs/db-redesign.md "import 경계").
//  - src/sync/**, src/sources/** 는 사용자 영구 상태 저장소(src/db/repos/userState)를 import할 수 없다
//    (원격 동기화가 사용자가 만든 상태를 덮어쓰지 못하게)
//  - 같은 이유로 src/sync/**, src/sources/** 의 코드에는 db.batch() 직접 호출(구조 분해 포함)과 us_* 테이블을 바꾸는 SQL이 있으면 안 된다
//    (쓰기는 us_*를 거부하는 CacheTx·runSync로만)
//  - src/features/** 는 src/sources/** 를 직접 import할 수 없다 (화면은 DB·repo를 통해서만 읽음)
// 실행: node tests/check_import_boundaries.mjs. 네트워크 접속 없음.
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

/** [이름, 이 폴더 안의 파일이(src 기준), 이 대상을 import하면 위반(src 기준, 확장자·index 없이)] */
const isUserStateTarget = target => /^db\/repos\/userState(?:\/|$)/.test(target) || /^services\/userStateStore(?:\/|$)/.test(target);

export const BOUNDARY_RULES = [
  ['sync는 userState repo/store 금지', /^sync\//, isUserStateTarget],
  ['sources는 userState repo/store 금지', /^sources\//, isUserStateTarget],
  ['features는 sources 직접 import 금지', /^features\//, target => /^sources(?:\/|$)/.test(target)],
];

const SPEC_PATTERNS = [
  /\bimport\s+(?:type\s+)?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g, // import x from '…'
  /\bimport\s*['"]([^'"]+)['"]/g, // import '…'
  /\bexport\s+(?:type\s+)?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g, // export … from '…'
  /\bimport\s*\(\s*['"`]([^'"`$]+)['"`]\s*\)/g, // import('…') / import(`…`)
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g, // require('…')
];

/**
 * 문자열(' " `)과 정규식 리터럴 안의 //·/* 를 건드리지 않고 JS/TS 주석만 공백으로 치환.
 * 주석 제거 때문에 정규식 뒤 코드나 문자열 내부 코드가 지워지거나 오탐되는 일을 막는다.
 */
export function stripComments(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  let prevSig = ''; // 직전 의미 있는 문자(정규식 리터럴 시작 판별용)
  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];
    // 줄 주석
    if (ch === '/' && next === '/') {
      out += ' ';
      i += 2;
      while (i < n && code[i] !== '\n') i++;
      continue;
    }
    // 블록 주석
    if (ch === '/' && next === '*') {
      out += ' ';
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    // 문자열 리터럴 (' " `)
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch;
      out += ch;
      i++;
      while (i < n) {
        const c = code[i];
        out += c;
        i++;
        if (c === '\\' && i < n) {
          out += code[i];
          i++;
        } else if (c === q) {
          break;
        }
      }
      prevSig = q;
      continue;
    }
    // 정규식 리터럴 (연산자·구분자·키워드 직후의 /)
    if (ch === '/' && (prevSig === '' || '([{:;,=!?&|+-*%^~<>'.includes(prevSig))) {
      out += ch;
      i++;
      let inClass = false;
      while (i < n && code[i] !== '\n') {
        const c = code[i];
        out += c;
        i++;
        if (c === '\\' && i < n && code[i] !== '\n') {
          out += code[i];
          i++;
        } else if (c === '[') {
          inClass = true;
        } else if (c === ']') {
          inClass = false;
        } else if (c === '/' && !inClass) {
          break;
        }
      }
      prevSig = '/';
      continue;
    }
    out += ch;
    if (!/\s/.test(ch)) prevSig = ch;
    i++;
  }
  return out;
}

/** 사용자 상태 테이블 (001_init.sql의 us_* 전부) */
export const USER_STATE_TABLES = ['us_read', 'us_read_from', 'us_item_flag', 'us_alert_override', 'us_course_link'];

/** [이름, 이 폴더 안의 파일이(src 기준), 주석을 뺀 코드에 이 모양이 있으면 위반] */
export const CODE_RULES = [
  [
    'sync·sources는 db.batch 직접 호출 금지 (CacheTx·runSync 사용)',
    /^(?:sync|sources)\//,
    /(?:\.\s*batch|\[\s*['"`]batch['"`]\s*\])\s*(?:\?\.\s*)?\(|\{\s*(?:[^}]*,\s*)?batch\b(?:\s*:\s*\w+)?[^}]*\}\s*=/g,
  ],
  [
    'sync·sources는 us_* 쓰기 SQL 금지',
    /^(?:sync|sources)\//,
    new RegExp(
      `\\b(?:INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO|REPLACE\\s+INTO|UPDATE(?:\\s+OR\\s+\\w+)?|DELETE\\s+FROM|(?:DROP|ALTER)\\s+TABLE(?:\\s+IF\\s+EXISTS)?)\\s+(?:main\\s*\\.\\s*)?["'\`\\[]?(?:${USER_STATE_TABLES.join('|')})\\b`,
      'gi'
    ),
  ],
];

/** 주석을 지운 코드에서 import 대상 문자열들 */
export function importSpecifiers(code) {
  const noComments = stripComments(code);
  const specs = [];
  for (const re of SPEC_PATTERNS) for (const m of noComments.matchAll(re)) specs.push(m[1]);
  return specs;
}

/** import 대상을 src 기준 경로로 (src 밖·패키지면 null). 확장자와 끝의 /index 를 뗀다 */
export function resolveToSrc(fromSrcRel, spec) {
  let target;
  if (spec.startsWith('.')) target = path.posix.normalize(path.posix.join(path.posix.dirname(fromSrcRel), spec));
  else if (spec.startsWith('src/')) target = spec.slice(4);
  else if (spec.startsWith('/src/')) target = spec.slice(5);
  else if (spec.startsWith('@/')) target = spec.slice(2);
  else return null;
  if (target.startsWith('..')) return null;
  return target.replace(/\.(?:tsx?|jsx?|mjs)$/, '').replace(/\/index$/, '');
}

/** files: [{rel: 'sync/lms.ts'(src 기준), text}] → 위반 [{file, spec, rule}] */
export function findImportViolations(files) {
  const out = [];
  for (const f of files) {
    const rel = f.rel.replace(/\\/g, '/');
    const clean = stripComments(f.text);
    for (const spec of importSpecifiers(clean)) {
      const target = resolveToSrc(rel, spec);
      if (target === null) continue;
      for (const [rule, fromRe, isBad] of BOUNDARY_RULES) {
        if (fromRe.test(rel) && isBad(target)) out.push({ file: rel, spec, rule });
      }
    }
    for (const [rule, fromRe, badRe] of CODE_RULES) {
      if (!fromRe.test(rel)) continue;
      for (const m of clean.matchAll(badRe)) out.push({ file: rel, spec: m[0].replace(/\s+/g, ' '), rule });
    }
  }
  return out;
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const files = walk(srcDir).map(p => ({ rel: path.relative(srcDir, p).split(path.sep).join('/'), text: fs.readFileSync(p, 'utf8') }));
  const problems = findImportViolations(files);
  if (problems.length) {
    console.error('import 경계 위반:');
    for (const p of problems) console.error(`  src/${p.file}: '${p.spec}' — ${p.rule}`);
    process.exit(1);
  }
  console.log(`Import boundary check PASSED (${files.length} files under src/)`);
}
