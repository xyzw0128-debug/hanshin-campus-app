// 공용 fixture(tests/fixtures/)로 TS 파서 결과를 확인한다. 같은 파일을 Java JUnit(FixtureParityTest)도 읽는다.
// 네트워크 접속 없음. 실행: npx tsx tests/test_fixtures.mjs
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { LmsScraperService, parseLectureDeadline } from '../src/services/lmsScraper.ts';
import { parseBoardList, findNewNotices } from '../src/services/homepageScraper.ts';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = rel => fs.readFileSync(path.join(FIXTURES, rel), 'utf8');
const readJson = rel => JSON.parse(read(rel));

/** ms → 기기 현지 시각 'YYYY-MM-DDTHH:mm:ss' (마감 없음 → null). Java 쪽도 같은 형식으로 비교 */
export function localStamp(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** fixture 폴더의 *.html 마다 같은 이름의 *.expected.json 이 있어야 한다 */
function cases(dir) {
  const files = fs.readdirSync(path.join(FIXTURES, dir)).filter(f => f.endsWith('.html')).sort();
  assert.ok(files.length > 0, `${dir} fixture가 비어 있음`);
  return files.map(f => {
    const expected = `${dir}/${f.replace(/\.html$/, '.expected.json')}`;
    assert.ok(fs.existsSync(path.join(FIXTURES, expected)), `${expected} 없음`);
    return { name: `${dir}/${f}`, html: read(`${dir}/${f}`), expected: readJson(expected) };
  });
}

// 합성 샘플에 실제 개인정보 흔적이 없는지 (학번 9자리 숫자, 쿠키 이름)
function assertAnonymous(name, text) {
  assert.ok(!/JSESSIONID|SSO_SESSION|Set-Cookie/i.test(text), `${name}: 쿠키 흔적`);
  assert.ok(!/(?<!\d)20\d{7}(?!\d)/.test(text), `${name}: 학번처럼 보이는 숫자`);
}

let count = 0;

console.log('Fixture 1: LMS todo (TS parseTodoListHtml)...');
for (const c of cases('lms_todo')) {
  assertAnonymous(c.name, c.html);
  const r = LmsScraperService.parseTodoListHtml(c.html);
  const rows = [
    ...r.assignments.map(a => ({ id: a.id, kind: 'assignment', deadline: localStamp(a.deadlineDate ? new Date(a.deadlineDate).getTime() : null) })),
    ...r.lectures.map(l => ({ id: l.id, kind: 'lecture', deadline: localStamp(parseLectureDeadline(l.periodStr)) })),
    ...r.quizzes.map(q => ({ id: q.id, kind: 'quiz', deadline: localStamp(q.deadlineDate ? new Date(q.deadlineDate).getTime() : null) })),
    ...r.notices.map(n => ({ id: n.id, kind: 'board', deadline: null })),
  ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  assert.deepStrictEqual(rows, c.expected.items, `${c.name}: TS 결과가 expected.json과 다름`);
  count += rows.length;
}

console.log('Fixture 2: K2Web board (TS parseBoardList / findNewNotices)...');
for (const c of cases('k2web_board')) {
  assertAnonymous(c.name, c.html);
  const list = parseBoardList(c.html, c.expected.sourceId);
  assert.deepStrictEqual(
    list.map(n => ({ no: n.artclNo, title: n.title })),
    c.expected.items,
    `${c.name}: TS 번호·제목이 expected.json과 다름`
  );
  assert.deepStrictEqual(
    findNewNotices(list, c.expected.lastSeen).map(n => n.artclNo),
    c.expected.newNos,
    `${c.name}: TS 새 글 판단이 expected.json과 다름`
  );
  count += list.length;
}

console.log(`  -> fixtures PASSED (${count} rows; Java 쪽은 ./gradlew testDebugUnitTest 의 FixtureParityTest)`);
