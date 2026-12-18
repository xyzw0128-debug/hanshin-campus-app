// import 경계 검사기 (docs/db-redesign.md "import 경계").
//  - src/sync/**, src/sources/** 는 사용자 영구 상태 저장소(src/db/repos/userState)를 import할 수 없다
//    (원격 동기화가 사용자가 만든 상태를 덮어쓰지 못하게)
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
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, // import('…')
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g, // require('…')
];

/** 주석을 지운 코드에서 import 대상 문자열들 */
export function importSpecifiers(code) {
  const noComments = code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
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
    for (const spec of importSpecifiers(f.text)) {
      const target = resolveToSrc(rel, spec);
      if (target === null) continue;
      for (const [rule, fromRe, isBad] of BOUNDARY_RULES) {
        if (fromRe.test(rel) && isBad(target)) out.push({ file: rel, spec, rule });
      }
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
