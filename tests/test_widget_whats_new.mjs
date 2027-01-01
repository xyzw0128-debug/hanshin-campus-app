// 시간표 위젯에 넘기는 날짜별 수업(src/utils/widgetTimetable.ts)과 업데이트 뒤 바뀐 점(src/utils/whatsNew.ts). 네트워크 접속 없음
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { buildWidgetDays, WIDGET_DAYS } from '../src/utils/widgetTimetable.ts';
import { unseenNotes } from '../src/utils/whatsNew.ts';
import { WHATS_NEW, WHATS_NEW_BASELINE } from '../src/data/whatsNew.ts';
import { resolveV2OpenTarget } from '../src/utils/v2Nav.ts';

const test = (name, fn) => {
  fn();
  console.log(`  ok ${name}`);
};
const ms = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const ev = (title, startDate, endDate = startDate) => ({ id: title + startDate, title, startDate, endDate, rawDate: '' });
const slot = (dayOfWeek, startMinutes, endMinutes, subjectNm, period, extra = {}) => ({
  id: `${dayOfWeek}-${startMinutes}`, dayOfWeek, dayName: '', startMinutes, endMinutes, startTime: '', endTime: '',
  durationMinutes: endMinutes - startMinutes, timeStr: '', subjectNm, profNm: '', classroom: '18404', period, ...extra,
});
const EVENTS = [ev('수업시작일', '2027-03-02'), ev('기말고사기간', '2027-06-08', '2027-06-14')];
const ITEMS = [slot(2, 570, 645, '자료구조', 1), slot(2, 660, 735, '자료구조', 2), slot(2, 840, 915, '운영체제', 4), slot(0, 0, 0, '현장실습', 0, { unscheduled: true })];
const academic = (year, semester, items = ITEMS) => ({ timetable: items, timetableTerm: { year, semester } });
const build = (a, now, holidays = [], color = () => 3) => buildWidgetDays(a, EVENTS, holidays, color, now);
const on = (days, date) => days.find(d => d.date === date);

test('28일치를 날짜 순서대로, 시각과 무관하게', () => {
  const days = build(academic('2027', '1'), ms(2027, 3, 30, 23, 59));
  assert.equal(days.length, WIDGET_DAYS);
  assert.equal(days[0].date, '2027-03-30');
  assert.equal(days[27].date, '2027-04-26');
  assert.deepEqual(days, build(academic('2027', '1'), ms(2027, 3, 30, 0, 0)));
});
test('연강은 한 줄로, 시간 미정 과목은 빼고, 수업 없는 날은 none', () => {
  const days = build(academic('2027', '1'), ms(2027, 3, 9));
  assert.equal(days[0].state, 'class');
  assert.deepEqual(days[0].lessons.map(l => [l.name, l.start, l.end, l.room, l.color]), [['자료구조', 570, 735, '18404', 3], ['운영체제', 840, 915, '18404', 3]]);
  assert.equal(on(days, '2027-03-10').state, 'none');
});
test('방학이면 vacation, 미리 받은 다음 학기는 개강일부터', () => {
  const days = build(academic('2027', '1'), ms(2027, 2, 20));
  assert.equal(on(days, '2027-02-23').state, 'vacation');
  assert.equal(on(days, '2027-03-01').state, 'vacation');
  assert.equal(on(days, '2027-03-02').state, 'class');
});
test('개강했는데 지난 학기 시간표뿐이면 unknown, 종강 뒤는 vacation', () => {
  assert.equal(on(build(academic('2026', '2'), ms(2027, 2, 20)), '2027-03-02').state, 'unknown');
  const end = build(academic('2027', '1'), ms(2027, 6, 1));
  assert.equal(on(end, '2027-06-08').state, 'class');
  assert.equal(on(end, '2027-06-15').state, 'vacation');
  assert.equal(build(academic('2027', '1', []), ms(2027, 3, 9))[0].state, 'unknown');
});
test('공휴일이면 수업 대신 이름', () => {
  const d = build(academic('2027', '1'), ms(2027, 3, 9), [{ name: '임시공휴일', startDate: '2027-03-08', endDate: '2027-03-09' }])[0];
  assert.deepEqual(d, { date: '2027-03-09', state: 'holiday', holiday: '임시공휴일', lessons: [] });
});
test('색을 안 쓰는 테마는 -1', () => assert.equal(build(academic('2027', '1'), ms(2027, 3, 9), [], () => undefined)[0].lessons[0].color, -1));
test('위젯을 누르면 수업 탭 시간표', () => assert.deepEqual(resolveV2OpenTarget('class:timetable').view, { tab: 'class', classSeg: 'timetable' }));

const notes = ['2.2.0', '2.1.1', '2.1.0'].map(version => ({ version, items: [] }));
const vs = (...a) => unseenNotes(...a, notes).map(n => n.version);
test('바뀐 점: 새로 설치하면 없음, 2.0.1에서 올라오면 있음', () => {
  assert.deepEqual(vs(null, false, '2.1.0'), []);
  assert.deepEqual(vs(null, true, '2.1.0'), ['2.1.0']);
});
test('바뀐 점: 본 뒤에는 없음, 건너뛴 버전은 모두, 아직 안 나온 버전은 빼고', () => {
  assert.deepEqual(vs('2.1.0', true, '2.1.0'), []);
  assert.deepEqual(vs('2.1.0', true, '2.2.0'), ['2.2.0', '2.1.1']);
  assert.deepEqual(vs('2.0.1', true, '2.1.1'), ['2.1.1', '2.1.0']);
});
test('지금 버전의 바뀐 점이 적혀 있음 (버전을 올리면 꼭 적을 것)', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(version === WHATS_NEW_BASELINE || WHATS_NEW.some(n => n.version === version), `src/data/whatsNew.ts에 ${version} 항목이 없습니다`);
});
console.log('위젯 시간표·바뀐 점 테스트 통과');
