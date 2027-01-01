import assert from 'assert';
import {
  RS,
  US,
  buildSsvPayload,
  parseDatasets,
} from '../src/services/nexacroClient.js';
import fs from 'fs';
import { fileURLToPath } from 'url';

// HAR 캡처 폴더 (토큰·개인정보가 있어 저장소에 넣지 않음). 폴더를 옮겨도 찾도록 후보를 차례로 확인 (HS_HAR_DIR로 지정 가능)
const HAR_DIRS = [
  process.env.HS_HAR_DIR,
  '/home/lael/Downloads/개발/LMS알림봇/HAR캡처/hsackr',
  '/home/lael/Downloads/hsackr',
].filter(Boolean);
const harFile = name => {
  for (const dir of HAR_DIRS) {
    if (fs.existsSync(`${dir}/${name}`)) return `${dir}/${name}`;
  }
  return `${HAR_DIRS[0]}/${name}`;
};
import {
  HsctisScraperService,
  getSubjectColorIndex,
  PERIOD_TIMES,
  resolveTimeFields,
} from '../src/services/hsctisScraper.js';
import {
  mergeDayTimetable,
  SUBJECT_PALETTE,
} from '../src/utils/timetable.ts';
// window를 흉내 내기 전에 불러와 둠 (브라우저면 뒤로가기 이벤트를 등록하는 모듈)
import '../src/services/backNav.ts';
import {
  LmsScraperService,
  cleanLecName,
  parseLectureDeadline,
} from '../src/services/lmsScraper.js';
import {
  CAMPUS_APPS,
  buildIntentUri,
} from '../src/utils/campusLauncher.js';
import {
  SSO_CLIENT_ID,
  SSO_BASE,
  HSCTIS_BASE,
  HsctisAuthError,
  HsctisAuthService,
} from '../src/services/hsctisAuth.js';
import {
  hashNotificationId,
  toNotificationNumericId,
  NotificationService,
} from '../src/services/notifications.js';

// Node.js test mock for Web storage fallbacks
if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(String(key)) ?? null,
    setItem: (key, val) => store.set(String(key), String(val)),
    removeItem: (key) => store.delete(String(key)),
    clear: () => store.clear(),
  };
}

console.log('=== STARTING HSCTIS & NEXACRO & CAMPUS LAUNCHER TEST SUITE ===\n');

// -------------------------------------------------------------
// Test 1: buildSsvPayload (Nexacro 17 SSV Builder)
// -------------------------------------------------------------
console.log('Test 1: buildSsvPayload basic & complex payloads...');
{
  // 1-1. Header and variables only
  const ssv1 = buildSsvPayload({
    variables: {
      gv_userId: '20240001',
      ErrorCode: 0,
      emptyVar: '',
    },
  });

  assert(ssv1.startsWith(`SSV:utf-8${RS}`), 'SSV payload must start with SSV:utf-8 + RS');
  assert(ssv1.includes(`gv_userId=20240001${RS}`), 'Payload must include gv_userId variable');
  assert(ssv1.includes(`ErrorCode=0${RS}`), 'Payload must include ErrorCode variable');
  assert(ssv1.includes(`emptyVar=${RS}`), 'Payload must handle empty variable');

  // 1-2. Datasets with multiple rows and columns
  const ssv2 = buildSsvPayload({
    variables: { YEAR: '2026', SMTR: '1' },
    datasets: [
      {
        id: 'ds_input',
        columns: ['COL_A', 'COL_B'],
        rows: [
          { COL_A: 'val1', COL_B: 'val2' },
          { COL_A: 'val3', COL_B: '' },
        ],
      },
    ],
  });

  assert(ssv2.includes(`Dataset:ds_input${RS}`), 'Payload must have Dataset header');
  assert(ssv2.includes(`_RowType_${US}COL_A:String(256)${US}COL_B:String(256)${RS}`), 'Column header format check');
  assert(ssv2.includes(`N${US}val1${US}val2${RS}`), 'Data row 1 check');
  assert(ssv2.includes(`N${US}val3${US}${RS}`), 'Data row 2 with empty string check');

  console.log('  -> buildSsvPayload PASSED');
}

// -------------------------------------------------------------
// Test 2: parseDatasets (XML Dataset format)
// -------------------------------------------------------------
console.log('\nTest 2: parseDatasets with XML Datasets...');
{
  const mockXml = `<?xml version="1.0" encoding="UTF-8"?>
<Root xmlns="http://www.nexacroplatform.com/platform/dataset">
  <Parameters>
    <Parameter id="ErrorCode">0</Parameter>
    <Parameter id="ErrorMsg">SUCCESS</Parameter>
  </Parameters>
  <Dataset id="ds_summary">
    <ColumnInfo>
      <Column id="REQ_PNT" type="BIGDECIMAL" size="10"/>
      <Column id="GET_PNT" type="BIGDECIMAL" size="10"/>
      <Column id="GPA" type="BIGDECIMAL" size="10"/>
      <Column id="SCORE_100" type="BIGDECIMAL" size="10"/>
    </ColumnInfo>
    <Rows>
      <Row>
        <Col id="REQ_PNT">74</Col>
        <Col id="GET_PNT">74</Col>
        <Col id="GPA">4.18</Col>
        <Col id="SCORE_100">96.5</Col>
      </Row>
    </Rows>
  </Dataset>
  <Dataset id="ds_detail">
    <Rows>
      <Row>
        <Col id="YEAR">2026</Col>
        <Col id="SMTR_NM">1학기</Col>
        <Col id="SUBJ_CD">AI201</Col>
        <Col id="SUBJ_NM"><![CDATA[인공지능개론 & 머신러닝]]></Col>
        <Col id="COMP_DIV">전공선택</Col>
        <Col id="PNT">3</Col>
        <Col id="GRD">A+</Col>
      </Row>
      <Row>
        <Col id="YEAR">2026</Col>
        <Col id="SMTR_NM">1학기</Col>
        <Col id="SUBJ_CD">CS302</Col>
        <Col id="SUBJ_NM">운영체제</Col>
        <Col id="COMP_DIV">전공필수</Col>
        <Col id="PNT">3</Col>
        <Col id="GRD">A0</Col>
      </Row>
    </Rows>
  </Dataset>
</Root>`;

  const parsed = parseDatasets(mockXml);

  assert.strictEqual(parsed.errorCode, '0', 'ErrorCode should be 0');
  assert.strictEqual(parsed.errorMsg, 'SUCCESS', 'ErrorMsg should be SUCCESS');

  // Verify ds_summary
  assert(parsed.datasets['ds_summary'], 'ds_summary should exist');
  assert.strictEqual(parsed.datasets['ds_summary'].length, 1);
  assert.strictEqual(parsed.datasets['ds_summary'][0]['GPA'], '4.18');
  assert.strictEqual(parsed.datasets['ds_summary'][0]['GET_PNT'], '74');

  // Verify ds_detail with CDATA and entities
  assert(parsed.datasets['ds_detail'], 'ds_detail should exist');
  assert.strictEqual(parsed.datasets['ds_detail'].length, 2);
  assert.strictEqual(parsed.datasets['ds_detail'][0]['SUBJ_NM'], '인공지능개론 & 머신러닝');
  assert.strictEqual(parsed.datasets['ds_detail'][0]['GRD'], 'A+');
  assert.strictEqual(parsed.datasets['ds_detail'][1]['SUBJ_NM'], '운영체제');

  console.log('  -> parseDatasets XML PASSED');
}

// -------------------------------------------------------------
// Test 3: parseDatasets (SSV format response)
// -------------------------------------------------------------
console.log('\nTest 3: parseDatasets with SSV response...');
{
  const mockSsv = `SSV:utf-8${RS}ErrorCode=0${RS}ErrorMsg=NORMAL${RS}Dataset:ds_timetable${RS}_RowType_${US}DAY_CD:String(10)${US}PRD:String(10)${US}SUBJ_NM:String(100)${US}ROOM_NM:String(100)${RS}N${US}1${US}2${US}운영체제${US}만우관 201호${RS}N${US}2${US}4${US}인공지능개론${US}임마누엘관 B102호${RS}`;

  const parsed = parseDatasets(mockSsv);

  assert.strictEqual(parsed.errorCode, '0');
  assert.strictEqual(parsed.errorMsg, 'NORMAL');
  assert(parsed.datasets['ds_timetable']);
  assert.strictEqual(parsed.datasets['ds_timetable'].length, 2);
  assert.strictEqual(parsed.datasets['ds_timetable'][0]['SUBJ_NM'], '운영체제');
  assert.strictEqual(parsed.datasets['ds_timetable'][0]['ROOM_NM'], '만우관 201호');
  assert.strictEqual(parsed.datasets['ds_timetable'][1]['SUBJ_NM'], '인공지능개론');
  assert.strictEqual(parsed.datasets['ds_timetable'][1]['PRD'], '4');

  console.log('  -> parseDatasets SSV PASSED');
}

// -------------------------------------------------------------
// Test 4: parseDatasets edge cases (empty, malformed, null)
// -------------------------------------------------------------
console.log('\nTest 4: parseDatasets edge cases...');
{
  const emptyRes = parseDatasets('');
  assert.strictEqual(emptyRes.errorCode, '0');
  assert.deepStrictEqual(emptyRes.datasets, {});

  const nullRes = parseDatasets(null);
  assert.strictEqual(nullRes.errorCode, '0');

  const malformed = parseDatasets('<not xml');
  assert.strictEqual(malformed.errorCode, '0');

  console.log('  -> parseDatasets edge cases PASSED');
}

// -------------------------------------------------------------
// Test 5: HsctisScraperService dataset mapping
// -------------------------------------------------------------
console.log('\nTest 5: HsctisScraperService dataset mapping & calculation...');
{
  // 5-1. Sample Academic Data
  const sample = HsctisScraperService.getSampleAcademicData();
  assert(sample.gradeSummary !== null, 'Sample gradeSummary must not be null');
  assert.strictEqual(sample.gradeSummary.totalGpa, 4.18, 'GPA check');
  assert.strictEqual(sample.gradeSummary.totalAcquiredCredits, 74, 'Credits check');
  assert(sample.gradeSummary.semesters.length >= 4, 'Semesters count check');
  assert(sample.timetable.length >= 5, 'Timetable count check');
  assert(sample.graduation !== null, 'Graduation diagnosis check');
  assert.strictEqual(sample.graduation.completionPercent, 56.9, 'Graduation completion % check');

  // 5-2. Internal parser methods with custom dataset result
  const customResult = {
    parameters: { ErrorCode: '0' },
    datasets: {
      ds_summary: [
        { TOT_APP_PNT: '80', TOT_GET_PNT: '80', TOT_GPA: '4.25', SCORE_100: '97.2' },
      ],
      ds_detail: [
        {
          YEAR: '2026',
          SMTR: '1',
          SUBJ_CD: 'CS100',
          SUBJ_NM: '자료구조',
          COMP_DIV: '전필',
          PNT: '3',
          GRD: 'A+',
          GPA_POINT: '4.5',
        },
      ],
      ds_timetable: [
        {
          DAY_CD: '3', // 수요일
          PRD: '2',
          SUBJ_NM: '자료구조',
          PROF_NM: '이교수',
          ROOM_NM: '만우관 101호',
        },
      ],
      ds_grad: [
        {
          REQ_TOT_PNT: '130',
          GET_TOT_PNT: '80',
          MJR_REQ_PNT: '66',
          MJR_GET_PNT: '45',
          GEN_REQ_PNT: '36',
          GEN_GET_PNT: '30',
        },
      ],
    },
    errorCode: '0',
    errorMsg: '',
  };

  const gradeSummary = HsctisScraperService['parseGradesData'](customResult);
  assert.strictEqual(gradeSummary.totalGpa, 4.25);
  assert.strictEqual(gradeSummary.totalAcquiredCredits, 80);
  assert.strictEqual(gradeSummary.semesters[0].subjects[0].subjNm, '자료구조');

  const timetable = HsctisScraperService['parseTimetableData'](customResult);
  assert.strictEqual(timetable.length, 1);
  assert.strictEqual(timetable[0].dayName, '수');
  assert.strictEqual(timetable[0].period, 2);
  assert.strictEqual(timetable[0].subjectNm, '자료구조');
  assert.strictEqual(timetable[0].classroom, '만우관 101호');

  // 졸업 기준은 실제 스키마(um72_0272004 output1), 취득학점은 성적 데이터에서 이수구분별로 계산
  const gradReq = HsctisScraperService.parseGraduationData({
    parameters: {}, errorCode: '0', errorMsg: '',
    datasets: { ds_grdtnPnt: [{ GRDTN_PNT: '130', MAJR_PNT: '24', CLTR_MINM_ADMIT_PNT: '35', CLTR_MXMM_ADMIT_PNT: '45',
      DAN: '교양(최소35이상~최대45까지만 인정) + 계열공통(36) + 전공(24) + 타전공학점 = 총(130이상)' }] },
  });
  const grad = HsctisScraperService.applyGradesToGraduation(gradReq, gradeSummary);
  assert.strictEqual(grad.majorAcquiredCredits, 3); // 자료구조(전필) 3학점
  assert.strictEqual(grad.totalAcquiredCredits, 3);
  assert.strictEqual(grad.commonRequiredCredits, 36);
  assert.strictEqual(grad.completionPercent, 2.3); // 3 / 130

  console.log('  -> HsctisScraperService mapping PASSED');
}

// -------------------------------------------------------------
// Test 6: Campus Launcher & Intent URI
// -------------------------------------------------------------
console.log('\nTest 6: Campus Launcher utilities & Intent URI...');
{
  // 6-1. Check official packages registered
  assert(CAMPUS_APPS.attendance, 'Attendance app must be configured');
  assert.strictEqual(
    CAMPUS_APPS.attendance.packageName,
    'kr.ac.hanshin.attendance',
    'Hanshin attendance package match'
  );
  assert(CAMPUS_APPS.attendance.fallbackPackages.includes('kr.ac.hs.ucheck'));

  assert(CAMPUS_APPS.sugang, 'Course registration app must be configured');
  assert.strictEqual(CAMPUS_APPS.sugang.packageName, 'kr.ac.hanshin.sugang', 'Hanshin sugang package match');
  assert(CAMPUS_APPS.sugang.fallbackPackages.includes('kr.ac.hs.sugang'));

  assert(CAMPUS_APPS.library, 'Hanshin Library membership app must be configured');
  assert.strictEqual(CAMPUS_APPS.library.packageName, 'liberty.hslib', 'Library package match');
  assert.deepStrictEqual(CAMPUS_APPS.library.fallbackPackages, []);
  assert.strictEqual(CAMPUS_APPS.library.name, '한신대 도서관 회원증');
  assert.strictEqual(CAMPUS_APPS.library.shortName, '도서관 회원증');
  assert.strictEqual(CAMPUS_APPS.library.description, '중앙도서관 모바일 출입 및 열람증');
  assert.strictEqual(CAMPUS_APPS.library.badgeText, '모바일 이용증');
  assert.strictEqual(CAMPUS_APPS.library.actionText, '도서관 회원증 실행');
  assert.strictEqual(CAMPUS_APPS.library.storeUrl, 'https://play.google.com/store/apps/details?id=liberty.hslib');

  // 6-2. Intent URI format verification
  const intentUri = buildIntentUri(
    'kr.ac.hanshin.ucheck',
    'https://play.google.com/store/apps/details?id=kr.ac.hanshin.ucheck'
  );
  assert(intentUri.startsWith('intent:#Intent;package=kr.ac.hanshin.ucheck;'));
  assert(intentUri.includes('S.browser_fallback_url=https%3A%2F%2Fplay.google.com'));
  assert(intentUri.endsWith(';end'));

  const libIntentUri = buildIntentUri(CAMPUS_APPS.library.packageName, CAMPUS_APPS.library.storeUrl);
  assert(libIntentUri.startsWith('intent:#Intent;package=liberty.hslib;'));
  assert(libIntentUri.includes('S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dliberty.hslib'));

  console.log('  -> Campus Launcher PASSED');
}

// -------------------------------------------------------------
// Test 7: HsctisAuthService configuration & errors
// -------------------------------------------------------------
console.log('\nTest 7: HsctisAuthService configuration...');
{
  assert.strictEqual(SSO_BASE, 'https://sso2.hs.ac.kr');
  assert.strictEqual(HSCTIS_BASE, 'https://hsctis.hs.ac.kr');
  assert.strictEqual(SSO_CLIENT_ID, '5f0869ab6c0f4178874754fbd6c5bf64');

  const err = new HsctisAuthError('테스트 오류');
  assert.strictEqual(err.name, 'HsctisAuthError');
  assert.strictEqual(err.message, '테스트 오류');

  assert.strictEqual(HsctisAuthService.isLoggedIn(), false);
  console.log('  -> HsctisAuthService PASSED');
}

// -------------------------------------------------------------
// Test 8: Graduation Satisfied Edge Case & Fallbacks
// -------------------------------------------------------------
console.log('\nTest 8: Graduation Satisfied & Timetable Saturday Edge Cases...');
{
  const gradSatisfiedResult = {
    parameters: { ErrorCode: '0' },
    datasets: {
      ds_grad: [
        {
          REQ_TOT_PNT: '130',
          GET_TOT_PNT: '135',
          MJR_REQ_PNT: '66',
          MJR_GET_PNT: '70',
          GEN_REQ_PNT: '36',
          GEN_GET_PNT: '40',
        },
      ],
      ds_timetable: [
        {
          DAY_NM: '토',
          PRD: '1',
          SUBJ_NM: '특별토요세미나',
          ROOM_NM: '만우관 대강당',
          PROF_NM: '초빙교수',
        },
      ],
    },
    errorCode: '0',
    errorMsg: '',
  };

  const toSummary = (subjects) => ({ totalAppliedCredits: 0, totalAcquiredCredits: 0, totalGpa: 0,
    semesters: [{ year: '2026', semester: '1', appliedCredits: 0, acquiredCredits: 0, semesterGpa: 0,
      subjects: subjects.map(([compDiv, credits]) => ({ subjCode: '', subjNm: 'x', compDiv, credits, grade: 'A0' })) }] });
  const grad = HsctisScraperService.applyGradesToGraduation(
    HsctisScraperService.parseGraduationData({
    parameters: {}, errorCode: '0', errorMsg: '',
    datasets: { ds_grdtnPnt: [{ GRDTN_PNT: '130', MAJR_PNT: '24', CLTR_MINM_ADMIT_PNT: '35', CLTR_MXMM_ADMIT_PNT: '45',
      DAN: '교양(최소35이상~최대45까지만 인정) + 계열공통(36) + 전공(24) + 타전공학점 = 총(130이상)' }] },
  }),
    toSummary([['교선', 40], ['계공', 36], ['전선', 59]])
  );
  assert.strictEqual(grad.totalAcquiredCredits, 135);
  assert.strictEqual(grad.status, 'satisfied', 'Graduation status should be satisfied');
  assert.strictEqual(grad.completionPercent, 100, 'Completion % capped at 100%');

  const tt = HsctisScraperService['parseTimetableData'](gradSatisfiedResult);
  assert.strictEqual(tt.length, 1);
  assert.strictEqual(tt[0].dayOfWeek, 6, 'Saturday is day 6');
  assert.strictEqual(tt[0].dayName, '토');

  console.log('  -> Edge cases PASSED');
}

// -------------------------------------------------------------
// Test 9: SSV parameters appearing AFTER a Dataset
// -------------------------------------------------------------
console.log('\nTest 9: SSV parameters following a dataset (error codes & messages)...');
{
  const ssvWithTrailingParams =
    'SSV:utf-8' +
    RS +
    'Dataset:ds_test' +
    RS +
    '_RowType_' +
    US +
    'COL_1:String(10)' +
    RS +
    'N' +
    US +
    'val1' +
    RS +
    'ErrorCode=-100' +
    RS +
    'ErrorMsg=Session Expired' +
    RS;

  const parsed = parseDatasets(ssvWithTrailingParams);
  assert.strictEqual(parsed.errorCode, '-100', 'Should extract ErrorCode after dataset');
  assert.strictEqual(parsed.errorMsg, 'Session Expired', 'Should extract ErrorMsg after dataset');
  assert.strictEqual(parsed.parameters['ErrorCode'], '-100');
  assert.strictEqual(parsed.parameters['ErrorMsg'], 'Session Expired');
  assert.strictEqual(parsed.datasets['ds_test'].length, 1);
  assert.strictEqual(parsed.datasets['ds_test'][0]['COL_1'], 'val1');

  console.log('  -> SSV trailing parameters PASSED');
}

// -------------------------------------------------------------
// Test 10: Accurate GPA calculation with Pass/Fail (P) and F grades
// -------------------------------------------------------------
console.log('\nTest 10: Accurate GPA calculation with Pass/Fail (P) and F grades...');
{
  // 학생: 3학점 A+ (4.5), 2학점 채플 P (취득은 되나 GPA 분모/분자 제외), 3학점 전공 F (0점, GPA 분모에 포함, 취득학점 미포함)
  const gpaResult = {
    parameters: { ErrorCode: '0' },
    datasets: {
      ds_detail: [
        { YEAR: '2026', SMTR: '1', SUBJ_NM: '인공지능', PNT: '3', GRD: 'A+', GPA_POINT: '4.5' },
        { YEAR: '2026', SMTR: '1', SUBJ_NM: '채플', PNT: '2', GRD: 'P', GPA_POINT: '0.0' },
        { YEAR: '2026', SMTR: '1', SUBJ_NM: '어려운과목', PNT: '3', GRD: 'F', GPA_POINT: '0.0' },
      ],
    },
    errorCode: '0',
    errorMsg: '',
  };

  const grades = HsctisScraperService['parseGradesData'](gpaResult);
  const sem = grades.semesters[0];

  // 총 신청학점: 3 + 2 + 3 = 8
  assert.strictEqual(sem.appliedCredits, 8, 'Applied credits should be 8');
  // 총 취득학점: 3 (A+) + 2 (P) = 5 (F는 취득학점 제외)
  assert.strictEqual(sem.acquiredCredits, 5, 'Acquired credits should be 5 (excluding F)');

  // GPA 계산:
  // GPA 대상 과목: A+ (3학점 * 4.5 = 13.5), F (3학점 * 0.0 = 0.0) -> 총 6학점, 총 13.5점
  // 채플 P는 GPA 계산에서 분모/분자 모두 제외되어야 함
  // 예상 GPA = 13.5 / 6 = 2.25
  assert.strictEqual(sem.semesterGpa, 2.25, 'Semester GPA should be 2.25 (not distorted by P)');
  assert.strictEqual(grades.totalGpa, 2.25, 'Total GPA should match 2.25');
  assert.strictEqual(grades.totalAcquiredCredits, 5, 'Total acquired credits should be 5');

  console.log('  -> Accurate GPA & Pass/Fail handling PASSED');
}

// -------------------------------------------------------------
// Test 11: Graduation Diagnosis with 'insufficient' status
// -------------------------------------------------------------
console.log('\nTest 11: Graduation diagnosis insufficient status...');
{
  const insufficientGradResult = {
    parameters: { ErrorCode: '0' },
    datasets: {
      ds_grad: [
        {
          REQ_TOT_PNT: '130',
          GET_TOT_PNT: '132', // 전체 이수학점은 130 초과
          MJR_REQ_PNT: '66',
          MJR_GET_PNT: '50', // 전공 이수학점 66 미달
          GEN_REQ_PNT: '36',
          GEN_GET_PNT: '36',
        },
      ],
    },
    errorCode: '0',
    errorMsg: '',
  };

  const toSummary = (subjects) => ({ totalAppliedCredits: 0, totalAcquiredCredits: 0, totalGpa: 0,
    semesters: [{ year: '2026', semester: '1', appliedCredits: 0, acquiredCredits: 0, semesterGpa: 0,
      subjects: subjects.map(([compDiv, credits]) => ({ subjCode: '', subjNm: 'x', compDiv, credits, grade: 'A0' })) }] });
  const grad = HsctisScraperService.applyGradesToGraduation(
    HsctisScraperService.parseGraduationData({
    parameters: {}, errorCode: '0', errorMsg: '',
    datasets: { ds_grdtnPnt: [{ GRDTN_PNT: '130', MAJR_PNT: '24', CLTR_MINM_ADMIT_PNT: '35', CLTR_MXMM_ADMIT_PNT: '45',
      DAN: '교양(최소35이상~최대45까지만 인정) + 계열공통(36) + 전공(24) + 타전공학점 = 총(130이상)' }] },
  }),
    toSummary([['교선', 45], ['계공', 60], ['전선', 20], ['일선', 7]]) // 전체 132 / 전공 20 < 24
  );
  assert.strictEqual(grad.status, 'insufficient', 'Status should be insufficient when major credits are lacking');
  assert.strictEqual(grad.totalAcquiredCredits, 132);
  assert.strictEqual(grad.majorAcquiredCredits, 20);

  console.log('  -> Graduation insufficient status PASSED');
}

// -------------------------------------------------------------
// Test 12: Timetable Night Classes (> 9교시)
// -------------------------------------------------------------
console.log('\nTest 12: Timetable night classes (> 9교시)...');
{
  const nightResult = {
    parameters: { ErrorCode: '0' },
    datasets: {
      ds_timetable: [
        {
          DAY_CD: '1',
          PRD: '10',
          SUBJ_NM: '야간캡스톤',
          PROF_NM: '홍교수',
          ROOM_NM: '만우관 501호',
        },
      ],
    },
    errorCode: '0',
    errorMsg: '',
  };

  const tt = HsctisScraperService['parseTimetableData'](nightResult);
  assert.strictEqual(tt.length, 1);
  assert.strictEqual(tt[0].period, 10);
  assert.strictEqual(tt[0].timeStr, '18:00 - 19:15', '10교시 야간 시간 매핑 확인');
  assert.strictEqual(tt[0].startTime, '18:00');
  assert.strictEqual(tt[0].endTime, '19:15');
  assert.strictEqual(tt[0].startMinutes, 18 * 60);
  assert.strictEqual(tt[0].endMinutes, 19 * 60 + 15);
  assert.strictEqual(tt[0].durationMinutes, 75);

  console.log('  -> Timetable night classes PASSED');
}

// -------------------------------------------------------------
// Test 13: Single dataset fallback with course details
// -------------------------------------------------------------
console.log('\nTest 13: Single dataset fallback with course detail rows...');
{
  const singleDsResult = {
    parameters: { ErrorCode: '0' },
    datasets: {
      ds_grade: [
        { YEAR: '2026', SMTR: '1', SUBJ_NM: '소프트웨어공학', PNT: '3', GRD: 'A0', GPA_POINT: '4.0', GET_PNT: '3' },
        { YEAR: '2026', SMTR: '1', SUBJ_NM: '컴퓨터네트워크', PNT: '3', GRD: 'A+', GPA_POINT: '4.5', GET_PNT: '3' },
      ],
    },
    errorCode: '0',
    errorMsg: '',
  };

  const grades = HsctisScraperService['parseGradesData'](singleDsResult);
  // 총 취득학점은 첫 번째 행의 GET_PNT(3)가 아닌 전체 과목 합(6)이어야 함
  assert.strictEqual(grades.totalAcquiredCredits, 6, 'Total credits should sum up all courses (6)');
  assert.strictEqual(grades.totalGpa, 4.25, 'Total GPA should be (4.0 + 4.5) / 2 = 4.25');

  console.log('  -> Single dataset fallback PASSED');
}

// -------------------------------------------------------------
// Test 14: XML self-closing tags and attributes for Parameter & Col
// -------------------------------------------------------------
console.log('\nTest 14: XML self-closing tags for Parameter and Col...');
{
  const xmlWithAttrs = `<?xml version="1.0" encoding="UTF-8"?>
<Root>
  <Parameters>
    <Parameter id="ErrorCode" value="0"/>
    <Parameter id="ErrorMsg" value="OK_STATUS"/>
  </Parameters>
  <Dataset id="ds_sample">
    <Rows>
      <Row>
        <Col id="NAME" value="테스트과목"/>
        <Col id="SCORE" value="95"/>
      </Row>
    </Rows>
  </Dataset>
</Root>`;

  const parsed = parseDatasets(xmlWithAttrs);
  assert.strictEqual(parsed.errorCode, '0');
  assert.strictEqual(parsed.errorMsg, 'OK_STATUS');
  assert.strictEqual(parsed.parameters['ErrorCode'], '0');
  assert.strictEqual(parsed.datasets['ds_sample'].length, 1);
  assert.strictEqual(parsed.datasets['ds_sample'][0]['NAME'], '테스트과목');
  assert.strictEqual(parsed.datasets['ds_sample'][0]['SCORE'], '95');

  console.log('  -> XML self-closing tags PASSED');
}

// -------------------------------------------------------------
// Test 15: LMS Portal Notices (MainView.dunet HAR & urgent parsing)
// -------------------------------------------------------------
console.log('\nTest 15: LMS Portal Notices parsing from real HAR data...');
{
  const harPath = harFile('lms.hs.ac.kr_Archive [26-10-01 00-55-40].har');
  if (fs.existsSync(harPath)) {
    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const entry = har.log.entries.find(e => e.request.url.includes('MainView.dunet'));
    assert(entry, 'MainView.dunet entry must exist in HAR file');
    const html = entry.response.content.text;

    const notices = LmsScraperService.parsePortalNotices(html);
    assert(notices.length >= 10, 'Should parse at least 10 portal notices');

    // 15-1. Check first urgent notice: [긴급] LMS 기능 업데이트를 위한 서버 작업
    const urgentNotice = notices.find(n => n.boardItemNo === '576567');
    assert(urgentNotice, 'Urgent notice 576567 must exist');
    assert.strictEqual(urgentNotice.boardNo, '14');
    assert.strictEqual(urgentNotice.courseId, 'PORTAL_LMS');
    assert.strictEqual(urgentNotice.courseNm, '이러닝 공지');
    assert.strictEqual(urgentNotice.dateStr, '2026-09-21');

    // 15-2. Check CTL notice: board 140
    const ctlNotice = notices.find(n => n.boardNo === '140');
    assert(ctlNotice, 'CTL notice must exist');
    assert.strictEqual(ctlNotice.courseNm, '교수학습 공지');

    console.log('  -> LMS Portal Notices (HAR data) PASSED');
  } else {
    // Fallback HTML string test
    const sampleHtml = `
      <div class="learn_pds">
        <div class="top"><h3>이러닝 공지사항</h3></div>
        <div class="cont_list">
          <ul>
            <li>
              <a href="/" class="boardlist" id="board14_576567">[긴급] LMS 기능 업데이트를 위한 서버 작업</a>
              <span class="date">2026-09-21</span>
            </li>
          </ul>
        </div>
      </div>
    `;
    const notices = LmsScraperService.parsePortalNotices(sampleHtml);
    assert.strictEqual(notices.length, 1);
    assert.strictEqual(notices[0].title, '[긴급] LMS 기능 업데이트를 위한 서버 작업');
    console.log('  -> LMS Portal Notices (Mock fallback) PASSED');
  }
}

// -------------------------------------------------------------
// Test 16: LMS Board Item Detail HTML parser
// -------------------------------------------------------------
console.log('\nTest 16: LMS Board Item Detail HTML parser...');
{
  const mockDetailHtml = `
    <table class="table_view_basic">
      <tr><th>[긴급] 서버 점검 작업 안내</th></tr>
      <tr><td>작성자 : 관리자 | 등록일 : 2026-09-21 14:00 | 조회수 : 520</td></tr>
      <tr><td>LMS 시스템 업데이트 작업으로 인해 서비스가 일시 중단됩니다.</td></tr>
      <tr><td>첨부파일 : <a href="/download">update_manual.pdf</a></td></tr>
    </table>
  `;

  const detail = LmsScraperService.parseBoardItemDetailHtml(mockDetailHtml);
  assert.strictEqual(detail.title, '[긴급] 서버 점검 작업 안내');
  assert.strictEqual(detail.author, '관리자');
  assert.strictEqual(detail.date, '2026-09-21 14:00');
  assert(detail.body.includes('LMS 시스템 업데이트'));
  assert(detail.attachments.includes('update_manual.pdf'));

  console.log('  -> LMS Board Item Detail HTML parser PASSED');
}

// -------------------------------------------------------------
// Test 17: Hsctis Grades Edge Cases ((0) credit, .5 credit, 'Z' row, TOAL_SCOR 164, XML entities)
// -------------------------------------------------------------
console.log('\nTest 17: Hsctis Grades Edge Cases...');
{
  const complexGradeResult = {
    parameters: { ErrorCode: '0' },
    datasets: {
      ds_sub: [
        {
          RQST_PNT: '40',
          COPL_PNT: '40',
          TOAL_SCOR: '164', // 평점 총합 164 (백분율 아님)
          GRDTN_GENE_RAT_AVRG: '4.10',
        },
      ],
      ds_smst: [
        {
          SHYR: '1',
          SMST_GBCD: '1',
          SHYR_SMST: '1학년 1학기',
          COPL_PNT: '20',
          COPL_RAT_AVRG: '4.15',
          SMST_RAT_AVRG: '4.15',
          SCHA_WARN_YN: 'N',
        },
        {
          SHYR: 'Z',
          SMST_GBCD: 'Z',
          SHYR_SMST: '전체학기',
          COPL_PNT: '40',
          COPL_RAT_AVRG: '4.10',
          SMST_RAT_AVRG: '4.10',
          SCHA_WARN_YN: 'N',
        },
      ],
      ds_subj: [
        {
          SHYR: '1',
          SMST_GBCD: '1',
          SHYR_SMST: '1학년 1학기',
          COPL_GBCD: '11', // 교필
          COURSE_CD: 'GE101',
          COURSE_NM: '진로와&#32;상담',
          PNT: '(0)', // 괄호 0학점
          SCRE_GRAD_GBCD: 'P',
          COPL_CNFI_GBCD: '이수',
        },
        {
          SHYR: '1',
          SMST_GBCD: '1',
          SHYR_SMST: '1학년 1학기',
          COPL_GBCD: '21', // 전필
          COURSE_CD: 'CS101',
          COURSE_NM: '소프트웨어&#32;&amp;&#32;인공지능',
          PNT: '3',
          SCRE_GRAD_GBCD: 'A+',
          COPL_CNFI_GBCD: '이수',
        },
        {
          SHYR: '1',
          SMST_GBCD: '1',
          SHYR_SMST: '1학년 1학기',
          COPL_GBCD: '11', // 교필
          COURSE_CD: 'GE102',
          COURSE_NM: '채플',
          PNT: '.5', // 0.5학점
          SCRE_GRAD_GBCD: 'P',
          COPL_CNFI_GBCD: '이수',
        },
      ],
    },
    errorCode: '0',
    errorMsg: '',
  };

  const grades = HsctisScraperService['parseGradesData'](complexGradeResult);

  // 17-1. Z 행 제외 확인 (개별 학기 목록에 전체학기가 포함되지 않아야 함)
  assert.strictEqual(grades.semesters.length, 1, 'Only individual semester (Z excluded)');

  // 17-2. 백분율 164 방지 확인
  assert(grades.totalPercentile <= 100, 'totalPercentile must not exceed 100 (TOAL_SCOR 164 excluded)');

  // 17-3. 과목별 파싱 확인
  const subjs = grades.semesters[0].subjects;
  assert.strictEqual(subjs.length, 3);

  // 진로와 상담 (0학점, 교필, XML entity decoding)
  assert.strictEqual(subjs[0].subjNm, '진로와 상담');
  assert.strictEqual(subjs[0].compDiv, '교필');
  assert.strictEqual(subjs[0].credits, 0);

  // 소프트웨어 & 인공지능 (3학점, 전필)
  assert.strictEqual(subjs[1].subjNm, '소프트웨어 & 인공지능');
  assert.strictEqual(subjs[1].compDiv, '전필');
  assert.strictEqual(subjs[1].credits, 3);

  // 채플 (.5 -> 0.5학점)
  assert.strictEqual(subjs[2].credits, 0.5);

  console.log('  -> Hsctis Grades Edge Cases PASSED');
}

// -------------------------------------------------------------
// Test 18: Timetable time-based slots & Graduation criteria mapping
// -------------------------------------------------------------
console.log('\nTest 18: Timetable time slots & Graduation criteria mapping...');
{
  // 18-1. 시간 기반 시간표 파싱
  const timeSlots = HsctisScraperService['parseHanshinScheduleSlots']('월요일(11:00~12:15),수요일(09:30~10:45)');
  assert.strictEqual(timeSlots.length, 2);
  assert.strictEqual(timeSlots[0].dayName, '월');
  assert.strictEqual(timeSlots[0].period, 2); // 11:00은 75분 체계 2교시
  assert.strictEqual(timeSlots[0].timeStr, '11:00 - 12:15');
  assert.strictEqual(timeSlots[1].dayName, '수');
  assert.strictEqual(timeSlots[1].period, 1); // 09:30은 75분 체계 1교시
  assert.strictEqual(timeSlots[1].timeStr, '09:30 - 10:45');

  // 18-2. 종합 시간표 데이터셋
  const ttResult = {
    parameters: { ErrorCode: '0' },
    datasets: {
      ds_main: [
        {
          COURSE_NM: '모바일프로그래밍',
          PROF_NM: '김교수',
          CLAS_ROOM_NM: '만우관 301호',
          LESS_DYWEK_GBCD: '화요일(13:30~15:00)',
        },
      ],
    },
    errorCode: '0',
    errorMsg: '',
  };
  const timetable = HsctisScraperService['parseTimetableData'](ttResult);
  assert.strictEqual(timetable.length, 1);
  assert.strictEqual(timetable[0].dayName, '화');
  assert.strictEqual(timetable[0].period, 3); // 13:30은 3교시 블록
  assert.strictEqual(timetable[0].timeStr, '13:30 - 15:00');

  // 18-3. 졸업 기준 매핑 (CPNO_MAJR_PNT, CLTR_MINM_ADMIT_PNT)
  const gradResult = {
    parameters: { ErrorCode: '0' },
    datasets: {
      ds_grdtnPnt: [
        {
          GRDTN_PNT: '130',
          COPL_PNT: '90',
          MAJR_PNT: '66',
          CPNO_MAJR_PNT: '50', // 계열공통/전공 취득
          CLTR_MINM_ADMIT_PNT: '36', // 교양 최소
          CLTR_GET_PNT: '32',
        },
      ],
    },
    errorCode: '0',
    errorMsg: '',
  };
  // 서버 응답은 기준 학점만 제공 (취득학점은 성적 데이터로 별도 계산)
  const grad = HsctisScraperService['parseGraduationData'](gradResult);
  assert.strictEqual(grad.totalRequiredCredits, 130);
  assert.strictEqual(grad.majorRequiredCredits, 66);
  assert.strictEqual(grad.generalRequiredCredits, 36);
  assert.strictEqual(grad.totalAcquiredCredits, 0);
  assert.strictEqual(grad.creditsComputed, false);

  console.log('  -> Timetable time slots & Graduation criteria mapping PASSED');
}

// -------------------------------------------------------------
// Test 19: Real HAR hsctis um72_0272005 (Entry 241) dataset parsing
// -------------------------------------------------------------
console.log('\nTest 19: Real HAR hsctis um72_0272005 (Entry 241) dataset parsing...');
{
  const harPath = harFile('hsctis.hs.ac.kr_Archive [26-10-01 00-54-54].har');
  if (fs.existsSync(harPath)) {
    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const entry241 = har.log.entries[241];
    assert(entry241, 'Entry 241 must exist in HAR file');
    const xml = entry241.response.content.text;

    const nexaRes = parseDatasets(xml);
    assert(nexaRes.datasets['output1'], 'output1 must exist');
    assert(nexaRes.datasets['output2'], 'output2 must exist');
    assert(nexaRes.datasets['output3'], 'output3 must exist');
    assert(nexaRes.datasets['output4'], 'output4 must exist');

    const grades = HsctisScraperService['parseGradesData'](nexaRes);
    assert.strictEqual(grades.totalAppliedCredits, 56.5, 'Total applied credits must be 56.5');
    assert.strictEqual(grades.totalAcquiredCredits, 47.5, 'Total acquired credits must be 47.5');
    assert.strictEqual(grades.totalGpa, 3.07, 'Total GPA must be 3.07');
    assert.strictEqual(grades.semesters.length, 3, 'Must have 3 semesters');

    const totalSubjCount = grades.semesters.reduce((acc, s) => acc + s.subjects.length, 0);
    assert.strictEqual(totalSubjCount, 24, 'Must have 24 total subjects');

    console.log('  -> Real HAR Entry 241 dataset parsing PASSED');
  } else {
    console.log('  -> Real HAR file not present, skipping Test 19');
  }
}

// -------------------------------------------------------------
// Test 20: 공지 표시 규칙은 noticeReason 하나 (제목만 봄)
// 예전에는 '중요'·'시험' 같은 단어가 제목·본문에 있으면 모두 긴급이라 표시를 믿을 수 없었음 → 옛 규칙이 다시 붙지 않게 확인
// -------------------------------------------------------------
console.log('\nTest 20: notice reason replaces the broad urgent rule...');
{
  const { noticeReason } = await import('../src/utils/noticeReason.ts');
  const why = (title, courseId = 'C1') => noticeReason({ title, courseId });
  // 이유를 못 찾으면 교수가 직접 단 [긴급] 말머리만 '확인 필요'
  for (const t of ['[긴급] 내일 수업 안내', '(긴급) 확인 바랍니다', '[ 긴급 ] 공지']) assert.strictEqual(why(t), '확인 필요', t);
  assert.strictEqual(why('[긴급] 10/5 휴강 안내'), '휴강·수업 변경', '무엇이 바뀌었는지를 보여 줌');
  // 수업·일정이 바뀌는 공지는 구체적인 이유로
  assert.strictEqual(why('[휴강] 10월 5일 데이터베이스 휴강 안내'), '휴강·수업 변경');
  assert.strictEqual(why('과제 마감 연장 공지'), '마감 변경');
  assert.strictEqual(why('(중요) 강의실 변경 안내'), '장소·시간 변경');
  assert.strictEqual(why('2학기 중간고사 시험 안내'), '시험');
  // 흔한 단어만으로는 표시하지 않음
  for (const t of ['[중요] 1인 미디어 만들기 패들렛 주소', '중요 용어 정리 파일', '3주차 퀴즈 풀이 자료', '[필독] 조별 과제 명단', '[자료] 4주차 강의자료 업로드', '', '   ']) {
    assert.strictEqual(why(t), null, t);
  }
  // LMS 전체(포털) 공지는 해당 없음
  assert.strictEqual(why('[긴급] LMS 기능 업데이트를 위한 서버 작업', 'PORTAL_LMS'), null);
  // 옛 판정과 필드가 남아 있지 않음
  const scraper = await import('../src/services/lmsScraper.ts');
  assert.strictEqual(scraper.isEmergencyNotice, undefined);
  const todo = '<div class="todolist_pop"><ul><li class="tab tab9"><a href="javascript:fnGoContent(\'B\',\'C1\',\'A\',\'7\');"><span class="subject">[중요] 시험 자료</span></a></li></ul></div>';
  assert.strictEqual('isUrgent' in scraper.LmsScraperService.parseTodoListHtml(todo).notices[0], false);
  console.log('  -> notice reason rule PASSED');
}

// -------------------------------------------------------------
// Test 21: LmsScraperService.calculateDDay (Accurate Deadline & Seconds)
// -------------------------------------------------------------
console.log('\nTest 21: LmsScraperService.calculateDDay parsing and precise calculation...');
{
  // 21-1. Submitted status
  const submittedRes = LmsScraperService.calculateDDay('(종료시한 : 2026.10.15 14:20:30)', true);
  assert.strictEqual(submittedRes.badgeText, '제출완료');
  assert.strictEqual(submittedRes.badgeType, 'done');
  assert.strictEqual(submittedRes.timeLeftText, '제출완료됨');
  assert(submittedRes.deadlineDate !== null, 'Deadline date should be preserved');

  // 21-2. Past deadline
  const pastRes = LmsScraperService.calculateDDay('(종료시한 : 2020.01.01 00:00:00)', false);
  assert.strictEqual(pastRes.badgeText, '마감 지남');
  assert.strictEqual(pastRes.badgeType, 'normal');
  assert.strictEqual(pastRes.timeLeftText, '기한 만료');

  // 21-3. Far future deadline (> 3 days)
  const futureYear = new Date().getFullYear() + 2;
  const farFutureRes = LmsScraperService.calculateDDay(`(종료시한 : ${futureYear}.12.31 23:59:59)`, false);
  assert(farFutureRes.badgeText.startsWith('D-'), 'Far future should start with D-');
  assert.strictEqual(farFutureRes.badgeType, 'normal');

  // 21-4. Missing / invalid date
  const invalidRes = LmsScraperService.calculateDDay('마감일 없음', false);
  assert.strictEqual(invalidRes.badgeText, '마감일 미지정');
  assert.strictEqual(invalidRes.badgeType, 'normal');
  assert.strictEqual(invalidRes.deadlineDate, null);

  // 21-5. Seconds-level precision verification
  const exactDateStr = '(종료시한 : 2026.10.15 14:20:45)';
  const exactRes = LmsScraperService.calculateDDay(exactDateStr, false);
  const parsedD = new Date(exactRes.deadlineDate);
  assert.strictEqual(parsedD.getSeconds(), 45, 'Seconds must be parsed accurately');

  console.log('  -> calculateDDay PASSED');
}

// -------------------------------------------------------------
// Test 22: Real HAR doTodoList.dunet parsing (to_do_type=all)
// -------------------------------------------------------------
console.log('\nTest 22: Real HAR doTodoList.dunet parsing with to_do_type=all...');
{
  const harPath = harFile('lms.hs.ac.kr_Archive [26-10-02 18-36-01].har');
  if (fs.existsSync(harPath)) {
    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const entryAll = har.log.entries.filter(e => e.request.url.includes('doTodoList.dunet'))[3];
    assert(entryAll, 'doTodoList to_do_type=all entry must exist');
    const html = entryAll.response.content.text;

    const mockCourses = [
      { course_id: '202620HS00AS012A', class_no: 'A', course_nm: '데이터베이스' },
      { course_id: '202620HS00AS009C', class_no: 'C', course_nm: '논리회로' },
      { course_id: '202620HS00AS011D', class_no: 'D', course_nm: '운영체제' },
      { course_id: '202620HS00SH352A', class_no: 'A', course_nm: '자율지능IoT시스템' },
      { course_id: '202620HS00SH351A', class_no: 'A', course_nm: '인지감성AI에이전트' },
      { course_id: '202620HS00KY508A', class_no: 'A', course_nm: '1인미디어만들기' },
    ];

    const result = LmsScraperService.parseTodoListHtml(html, mockCourses);
    assert.strictEqual(result.assignments.length, 9, 'Must parse exactly 9 assignments');
    assert.strictEqual(result.lectures.length, 40, 'Must parse exactly 40 lectures');
    assert.strictEqual(result.quizzes.length, 1, 'Must parse exactly 1 quiz');
    assert.strictEqual(result.notices.length, 9, 'Must parse exactly 9 notices');

    // Verify Quiz details
    const quiz = result.quizzes[0];
    assert.strictEqual(quiz.courseId, '202620HS00AS011D');
    assert.strictEqual(quiz.courseNm, '운영체제');
    assert.strictEqual(quiz.id, '202620HS00AS011D_quiz_4008');
    assert(quiz.title.includes('운영체제 퀴즈1'), 'Quiz title must match');

    // Verify Lectures progress parsing
    const attendedLecture = result.lectures.find(l => l.progressPercent === 100);
    assert(attendedLecture, 'Must find 100% attended lecture');
    assert.strictEqual(attendedLecture.isAttended, true);

    const unattendedLecture = result.lectures.find(l => l.progressPercent === 0);
    assert(unattendedLecture, 'Must find 0% lecture');
    assert.strictEqual(unattendedLecture.isAttended, false);

    console.log('  -> Real HAR doTodoList.dunet parsing PASSED');
  } else {
    console.log('  -> Real HAR file not present, skipping Test 22');
  }
}

// -------------------------------------------------------------
// Test 23: parseCompletedItemIds and Submitted Matching
// -------------------------------------------------------------
console.log('\nTest 23: parseCompletedItemIds and submission state integration...');
{
  const harPath = harFile('lms.hs.ac.kr_Archive [26-10-02 18-36-01].har');
  if (fs.existsSync(harPath)) {
    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const entryComplete = har.log.entries.filter(e => e.request.url.includes('doTodoList.dunet'))[1];
    const entryAll = har.log.entries.filter(e => e.request.url.includes('doTodoList.dunet'))[3];
    assert(entryComplete && entryAll, 'Both complete and all entries must exist');

    const completeHtml = entryComplete.response.content.text;
    const allHtml = entryAll.response.content.text;

    const completedIds = LmsScraperService.parseCompletedItemIds(completeHtml);
    const completed = no => [...completedIds].some(id => id.endsWith(`_assignment_${no}`));
    assert(completed('55435'), 'Assignment 55435 must be completed');
    assert(completed('55800'), 'Assignment 55800 must be completed');
    assert(completed('55565'), 'Assignment 55565 must be completed');
    assert(completed('55420'), 'Assignment 55420 must be completed');
    assert(!completed('56040'), 'Assignment 56040 must NOT be in completed list');

    const result = LmsScraperService.parseTodoListHtml(allHtml, [], completedIds);
    const submittedItems = result.assignments.filter(a => a.isSubmitted);
    const unsubmittedItems = result.assignments.filter(a => !a.isSubmitted);

    assert.strictEqual(submittedItems.length, 4, 'Must have 4 submitted assignments');
    assert.strictEqual(unsubmittedItems.length, 5, 'Must have 5 unsubmitted assignments');

    console.log('  -> Completed ID extraction & submission matching PASSED');
  } else {
    console.log('  -> Real HAR file not present, skipping Test 23');
  }
}

// -------------------------------------------------------------
// Test 24: cleanLecName & parseLectureDeadline & Lecture Sorting
// -------------------------------------------------------------
console.log('\nTest 24: cleanLecName, parseLectureDeadline & Lecture sorting...');
{
  // 24-1. cleanLecName bracket variations
  assert.strictEqual(cleanLecName('[2026-2학기)데이터베이스(A반)]'), '데이터베이스(A반)');
  assert.strictEqual(cleanLecName('[2026-1학기] 컴퓨터구조'), '컴퓨터구조');
  assert.strictEqual(cleanLecName('(2026-2학기) 운영체제'), '운영체제');
  assert.strictEqual(cleanLecName('자율지능IoT시스템'), '자율지능IoT시스템');

  // 24-2. parseLectureDeadline
  const dl1 = parseLectureDeadline('(종료시한 : 2026.09.07 23:59:59)');
  const d1 = new Date(dl1);
  assert.strictEqual(d1.getFullYear(), 2026);
  assert.strictEqual(d1.getMonth(), 8); // September (0-indexed)
  assert.strictEqual(d1.getDate(), 7);
  assert.strictEqual(d1.getHours(), 23);
  assert.strictEqual(d1.getMinutes(), 59);
  assert.strictEqual(d1.getSeconds(), 59);

  const dl2 = parseLectureDeadline('2026.09.01 ~ 2026.09.14');
  const d2 = new Date(dl2);
  assert.strictEqual(d2.getFullYear(), 2026);
  assert.strictEqual(d2.getMonth(), 8);
  assert.strictEqual(d2.getDate(), 14);

  const dl3 = parseLectureDeadline('출석 기간');
  assert.strictEqual(dl3, Infinity);

  // 24-3. Lecture sorting (unattended sorted by earliest deadline first)
  const mockLectures = [
    { id: '1', courseNm: 'B', title: '강의2', periodStr: '(종료시한 : 2026.09.14 23:59:59)', isAttended: false },
    { id: '2', courseNm: 'A', title: '강의1', periodStr: '(종료시한 : 2026.09.07 23:59:59)', isAttended: false },
    { id: '3', courseNm: 'C', title: '강의3', periodStr: '(종료시한 : 2026.09.01 23:59:59)', isAttended: true },
  ];

  mockLectures.sort((a, b) => {
    if (a.isAttended !== b.isAttended) return a.isAttended ? 1 : -1;
    const aDl = parseLectureDeadline(a.periodStr);
    const bDl = parseLectureDeadline(b.periodStr);
    if (aDl !== bDl) return aDl - bDl;
    return a.title.localeCompare(b.title);
  });

  assert.strictEqual(mockLectures[0].title, '강의1', 'Earliest unattended deadline must come first');
  assert.strictEqual(mockLectures[1].title, '강의2', 'Later unattended deadline must come second');
  assert.strictEqual(mockLectures[2].title, '강의3', 'Attended lecture must come last');

  console.log('  -> cleanLecName, parseLectureDeadline & Lecture sorting PASSED');
}

// -------------------------------------------------------------
// Test 25: Tab 9 clean notice date & Assignment active vs expired sorting
// -------------------------------------------------------------
console.log('\nTest 25: Tab 9 clean notice date & Assignment active/expired sorting...');
{
  const harPath = harFile('lms.hs.ac.kr_Archive [26-10-02 18-36-01].har');
  if (fs.existsSync(harPath)) {
    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const entryAll = har.log.entries.filter(e => e.request.url.includes('doTodoList.dunet'))[3];
    const html = entryAll.response.content.text;
    const result = LmsScraperService.parseTodoListHtml(html);

    // Verify Tab 9 notices dateStr does not have redundant (등록일 : ...) wrapper
    assert(result.notices.length > 0, 'Must have parsed notices');
    for (const n of result.notices) {
      assert(!n.dateStr.includes('등록일 :'), 'dateStr must not contain raw "등록일 :" prefix');
      assert(!n.dateStr.startsWith('(') && !n.dateStr.endsWith(')'), 'dateStr must not have surrounding parens');
    }
  }

  // Verify Assignment sorting: active upcoming before expired
  const now = new Date('2026-10-04T12:00:00Z');
  const nowMs = now.getTime();
  const mockAssignments = [
    { id: '1', title: '만료된 과제', deadlineDate: new Date('2026-09-01T23:59:00Z').toISOString(), isSubmitted: false },
    { id: '2', title: '오늘 마감 과제', deadlineDate: new Date('2026-10-04T18:00:00Z').toISOString(), isSubmitted: false },
    { id: '3', title: '내일 마감 과제', deadlineDate: new Date('2026-10-05T23:59:00Z').toISOString(), isSubmitted: false },
    { id: '4', title: '제출완료된 과제', deadlineDate: new Date('2026-10-01T23:59:00Z').toISOString(), isSubmitted: true },
  ];

  mockAssignments.sort((a, b) => {
    if (a.isSubmitted !== b.isSubmitted) return a.isSubmitted ? 1 : -1;
    if (a.deadlineDate && b.deadlineDate) {
      const aTime = new Date(a.deadlineDate).getTime();
      const bTime = new Date(b.deadlineDate).getTime();
      const aExpired = aTime < nowMs;
      const bExpired = bTime < nowMs;
      if (aExpired !== bExpired) return aExpired ? 1 : -1;
      if (!aExpired) return aTime - bTime;
      return bTime - aTime;
    }
    if (!a.deadlineDate) return 1;
    if (!b.deadlineDate) return -1;
    return 0;
  });

  assert.strictEqual(mockAssignments[0].title, '오늘 마감 과제', 'Active soonest deadline must be first');
  assert.strictEqual(mockAssignments[1].title, '내일 마감 과제', 'Active later deadline must be second');
  assert.strictEqual(mockAssignments[2].title, '만료된 과제', 'Expired unsubmitted must be placed after active');
  assert.strictEqual(mockAssignments[3].title, '제출완료된 과제', 'Submitted assignment must be last');

  console.log('  -> Tab 9 clean notice date & Assignment active/expired sorting PASSED');
}

// -------------------------------------------------------------
// Test 26: Edge Cases - 2-digit years, robust date parsing, parenthesized urgent notices, lecture sorting
// -------------------------------------------------------------
console.log('\nTest 26: Phase 3 Edge Cases (2-digit years, hyphens/no-time DDay, paren/body urgent notices, lecture sorting, regex fallback)...');
{
  // 26-1. cleanLecName with 2-digit years
  assert.strictEqual(cleanLecName('[26-2학기] 운영체제'), '운영체제');
  assert.strictEqual(cleanLecName('(26-1) 논리회로'), '논리회로');
  assert.strictEqual(cleanLecName('[26/2학기) 데이터베이스(B반)]'), '데이터베이스(B반)');

  // 26-2. parseLectureDeadline with hyphens, slashes, and no time
  const dlHyphen = parseLectureDeadline('2026-10-15 14:20');
  const dHyphen = new Date(dlHyphen);
  assert.strictEqual(dHyphen.getFullYear(), 2026);
  assert.strictEqual(dHyphen.getMonth(), 9);
  assert.strictEqual(dHyphen.getDate(), 15);
  assert.strictEqual(dHyphen.getHours(), 14);
  assert.strictEqual(dHyphen.getMinutes(), 20);

  const dlNoTime = parseLectureDeadline('2026.10.15');
  const dNoTime = new Date(dlNoTime);
  assert.strictEqual(dNoTime.getFullYear(), 2026);
  assert.strictEqual(dNoTime.getMonth(), 9);
  assert.strictEqual(dNoTime.getDate(), 15);
  assert.strictEqual(dNoTime.getHours(), 23);
  assert.strictEqual(dNoTime.getMinutes(), 59);

  // 26-3. calculateDDay with hyphen and no-time
  const ddayHyphen = LmsScraperService.calculateDDay('2026-10-15 14:20:00', false);
  assert(ddayHyphen.deadlineDate !== null, 'Hyphen date must produce deadlineDate');
  assert(ddayHyphen.deadlineDate.startsWith('2026-10-15'), 'Deadline date string match');

  const ddaySubmittedHyphen = LmsScraperService.calculateDDay('2026-10-15 14:20:00', true);
  assert.strictEqual(ddaySubmittedHyphen.badgeText, '제출완료');
  assert(ddaySubmittedHyphen.deadlineDate !== null);

  const ddayNoTime = LmsScraperService.calculateDDay('2026.10.15', false);
  assert(ddayNoTime.deadlineDate !== null, 'Date without time must produce deadlineDate');

  // 26-5. Lecture sorting: active unattended before expired unattended
  const nowMs = new Date(2026, 9, 4, 12, 0, 0).getTime();
  const testLectures = [
    { id: '1', title: '지난 강의 (만료)', periodStr: '(종료시한 : 2026.09.07 23:59:59)', isAttended: false },
    { id: '2', title: '오늘 마감 강의 (활성)', periodStr: '(종료시한 : 2026.10.04 18:00:00)', isAttended: false },
    { id: '3', title: '내일 마감 강의 (활성)', periodStr: '(종료시한 : 2026.10.05 23:59:59)', isAttended: false },
    { id: '4', title: '출석 완료 강의', periodStr: '(종료시한 : 2026.09.01 23:59:59)', isAttended: true },
  ];

  testLectures.sort((a, b) => {
    if (a.isAttended !== b.isAttended) return a.isAttended ? 1 : -1;
    const aDeadline = parseLectureDeadline(a.periodStr);
    const bDeadline = parseLectureDeadline(b.periodStr);
    const aHasDeadline = aDeadline !== Infinity;
    const bHasDeadline = bDeadline !== Infinity;

    if (aHasDeadline && bHasDeadline) {
      const aExpired = aDeadline < nowMs;
      const bExpired = bDeadline < nowMs;
      if (aExpired !== bExpired) return aExpired ? 1 : -1;
      if (!aExpired) return aDeadline - bDeadline;
      return bDeadline - aDeadline;
    }
    if (!aHasDeadline && bHasDeadline) return 1;
    if (aHasDeadline && !bHasDeadline) return -1;
    return a.title.localeCompare(b.title);
  });

  assert.strictEqual(testLectures[0].title, '오늘 마감 강의 (활성)', 'Active upcoming lecture must be first');
  assert.strictEqual(testLectures[1].title, '내일 마감 강의 (활성)', 'Active later lecture must be second');
  assert.strictEqual(testLectures[2].title, '지난 강의 (만료)', 'Expired unattended lecture must come after active');
  assert.strictEqual(testLectures[3].title, '출석 완료 강의', 'Attended lecture must come last');

  // 26-6. Fallback regex with multiple classes on li and onclick attribute
  const multiClassHtml = `
    <li class="tab tab5 active on">
      <a href="#" onclick="fnGoContent('3', '202620HS00AS012A', 'A', '56040', 'S')">
        <div class="info">
          <span class="cata cata_task">과제</span>
          <span class="lec_name">[26-2학기] 데이터베이스(A반)</span>
          <span class="subject">실습 1 새 글이 등록되었습니다.</span>
        </div>
        <div class="date">
          <span>(종료시한 : 2026-10-15 23:59:00)</span>
        </div>
      </a>
    </li>
  `;
  const parsedMulti = LmsScraperService.parseTodoListHtml(multiClassHtml, [], new Set(['202620HS00AS012A_assignment_56040']));
  assert.strictEqual(parsedMulti.assignments.length, 1);
  assert.strictEqual(parsedMulti.assignments[0].courseId, '202620HS00AS012A');
  assert.strictEqual(parsedMulti.assignments[0].courseNm, '데이터베이스(A반)');
  assert.strictEqual(parsedMulti.assignments[0].title, '실습 1');
  assert.strictEqual(parsedMulti.assignments[0].isSubmitted, true);
  assert.strictEqual(parsedMulti.assignments[0].statusInfo, '제출완료');

  console.log('  -> Test 26 Edge Cases PASSED');
}

// -------------------------------------------------------------
// Test 27: Notification deterministic 1:1 ID mapping & scheduling (Phase 1)
// -------------------------------------------------------------
console.log('\nTest 27: Notification deterministic 1:1 ID mapping & scheduling & cancellation...');
{
  // 27-1. Deterministic hashing properties
  const h1 = hashNotificationId('tab5_56040');
  const h2 = hashNotificationId('tab5_56040');
  assert.strictEqual(h1, h2, 'Hashing the same assignment ID must be strictly deterministic');
  assert(h1 >= 1 && h1 <= 2147483647, 'Hash must be a positive 31-bit integer');

  const hDiff = hashNotificationId('tab5_56041');
  assert.notStrictEqual(h1, hDiff, 'Different assignment IDs must yield different notification IDs');

  // Fallbacks & edge cases
  assert.strictEqual(hashNotificationId(''), 1, 'Empty string must return safe fallback 1');
  assert.strictEqual(hashNotificationId(null), 1, 'Null must return safe fallback 1');
  assert.strictEqual(hashNotificationId(undefined), 1, 'Undefined must return safe fallback 1');
  assert.strictEqual(hashNotificationId(12345), 1, 'Non-string must return safe fallback 1');
  assert.strictEqual(toNotificationNumericId(undefined), hashNotificationId('hs_lms_notification'));
  assert.strictEqual(toNotificationNumericId(100), 100);
  assert.strictEqual(toNotificationNumericId(-100), 100);
  assert.strictEqual(toNotificationNumericId(NaN), hashNotificationId('hs_lms_notification'));
  assert.strictEqual(toNotificationNumericId(Infinity), hashNotificationId('hs_lms_notification'));
  assert.strictEqual(toNotificationNumericId(-Infinity), hashNotificationId('hs_lms_notification'));

  // NotificationService.getNotificationId
  assert.strictEqual(NotificationService.getNotificationId('tab5_56040'), h1);

  // Setup mock for LocalNotifications
  class MockNotification {
    static permission = 'granted';
    static async requestPermission() { return 'granted'; }
    constructor(title, opts) {
      this.title = title;
      this.body = opts?.body;
      this.tag = opts?.tag;
    }
    addEventListener() {}
    removeEventListener() {}
  }
  globalThis.window = globalThis;
  globalThis.Notification = MockNotification;

  const origSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, delay, ...args) => {
    const timer = origSetTimeout(fn, Math.min(delay || 0, 10), ...args);
    timer.unref?.();
    return timer;
  };

  try {
    // 27-2. Future reminder scheduling (deterministic ID & overwrite support)
    const futureTime = Date.now() + 60 * 60 * 1000;
    const scheduledId = await NotificationService.scheduleReminderNotification({
      id: 'tab5_56040',
      title: '데이터베이스 과제 1',
      body: '마감 1시간 전입니다.',
      scheduleAt: futureTime,
    });
    assert.strictEqual(scheduledId, h1, 'Scheduled notification ID must match deterministic hash of assignment ID');

    // Overwrite test with positional parameters
    const overwriteId = await NotificationService.scheduleReminderNotification(
      'tab5_56040',
      '데이터베이스 과제 1 [수정]',
      '마감 30분 전입니다.',
      futureTime + 1000
    );
    assert.strictEqual(overwriteId, h1, 'Overwriting notification with the same ID must keep identical numeric ID');

    // Scheduling with ISO string date
    const isoStringDate = new Date(futureTime + 2000).toISOString();
    const isoScheduledId = await NotificationService.scheduleReminderNotification({
      id: 'tab5_56040',
      title: '데이터베이스 과제 1 [ISO]',
      body: '마감 25분 전입니다.',
      scheduleAt: isoStringDate,
    });
    assert.strictEqual(isoScheduledId, h1, 'ISO string date scheduling must succeed with matching deterministic ID');

    // 27-3. Past reminder time or invalid ID should not schedule (returns null)
    const pastId = await NotificationService.scheduleReminderNotification({
      id: 'tab5_56040',
      title: '지난 과제',
      body: '과거 마감',
      scheduleAt: Date.now() - 1000,
    });
    assert.strictEqual(pastId, null, 'Past reminder time must return null without scheduling');

    const emptyIdRes = await NotificationService.scheduleReminderNotification({
      id: '',
      title: '과제',
      body: '내용',
      scheduleAt: futureTime,
    });
    assert.strictEqual(emptyIdRes, null, 'Empty string ID must return null without scheduling');

    const nullIdRes = await NotificationService.scheduleReminderNotification({
      id: null,
      title: '과제',
      body: '내용',
      scheduleAt: futureTime,
    });
    assert.strictEqual(nullIdRes, null, 'Null ID must return null without scheduling');

    const invalidDateRes = await NotificationService.scheduleReminderNotification({
      id: 'tab5_56040',
      title: '과제',
      body: '내용',
      scheduleAt: 'not-a-valid-date-str',
    });
    assert.strictEqual(invalidDateRes, null, 'Invalid schedule date must return null without scheduling');

    // 27-4. Cancellation of specific assignment notification & invalid input safety
    const cancelResult = await NotificationService.cancelAssignmentNotification('tab5_56040');
    assert.strictEqual(cancelResult, true, 'Cancellation of assignment notification must succeed');

    const cancelEmpty = await NotificationService.cancelAssignmentNotification('');
    assert.strictEqual(cancelEmpty, false, 'Cancellation with empty ID must safely return false');

    const cancelNull = await NotificationService.cancelAssignmentNotification(null);
    assert.strictEqual(cancelNull, false, 'Cancellation with null ID must safely return false');

    const cancelUndefined = await NotificationService.cancelAssignmentNotification(undefined);
    assert.strictEqual(cancelUndefined, false, 'Cancellation with undefined ID must safely return false');

    const cancelNaN = await NotificationService.cancelAssignmentNotification(NaN);
    assert.strictEqual(cancelNaN, false, 'Cancellation with NaN ID must safely return false');

    // 27-5. sendLocalNotification deterministic fallback ID (no Math.random())
    const idA = await NotificationService.sendLocalNotification('과제 알림', '내용');
    const idB = await NotificationService.sendLocalNotification('과제 알림', '내용');
    assert.strictEqual(idA, idB, 'sendLocalNotification without ID must deterministically hash title and body');
    assert(idA >= 1 && idA <= 2147483647);
  } finally {
    globalThis.setTimeout = origSetTimeout;
  }

  console.log('  -> Test 27 Notification deterministic 1:1 ID mapping & scheduling PASSED');
}

// -------------------------------------------------------------
// Test 28: Phase 2 - BackgroundSync & Session Policy
// -------------------------------------------------------------
console.log('\nTest 28: Phase 2 - BackgroundSync & Session Policy Verification...');
{
  const { LmsAuthService } = await import('../src/services/lmsAuth.js');
  const { configureBackgroundSync, getBackgroundSyncStatus } = await import('../src/services/backgroundSync.js');
  const { HttpClient } = await import('../src/services/httpClient.js');

  // 28-1. configureBackgroundSync and getBackgroundSyncStatus (Web fallback)
  const conf1 = await configureBackgroundSync(true, 15);
  assert.strictEqual(conf1, true, 'configureBackgroundSync(true, 15) must succeed');
  const st1 = await getBackgroundSyncStatus();
  assert.strictEqual(st1.enabled, true, 'Status enabled must be true');
  assert.strictEqual(st1.intervalMinutes, 15, 'Status interval must be 15');

  const conf2 = await configureBackgroundSync(false, 60);
  assert.strictEqual(conf2, true, 'configureBackgroundSync(false, 60) must succeed');
  const st2 = await getBackgroundSyncStatus();
  assert.strictEqual(st2.enabled, false, 'Status enabled must be false');
  assert.strictEqual(st2.intervalMinutes, 60, 'Status interval must be 60');

  // 28-2. LmsAuthService.isSessionValid with mock responses
  const origPost = HttpClient.post;
  try {
    // Valid session test
    HttpClient.post = async () => ({
      data: { data: { user_no: '20240001', user_name: '테스트' } },
      status: 200,
      headers: {},
      url: '',
    });
    const isValid1 = await LmsAuthService.isSessionValid();
    assert.strictEqual(isValid1, true, 'isSessionValid must be true for valid user_no');
    assert.strictEqual(LmsAuthService.getUserNo(), '20240001');
    assert.strictEqual(LmsAuthService.getUserName(), '테스트');
    assert.strictEqual(LmsAuthService.isLoggedIn(), true);

    // Invalidate session
    LmsAuthService.invalidateSession();
    assert.strictEqual(LmsAuthService.isLoggedIn(), false);

    // Expired session test (empty user_no)
    HttpClient.post = async () => ({
      data: { data: {} },
      status: 200,
      headers: {},
      url: '',
    });
    const isValid2 = await LmsAuthService.isSessionValid();
    assert.strictEqual(isValid2, false, 'isSessionValid must be false for empty user_no');
    assert.strictEqual(LmsAuthService.isLoggedIn(), false);

    // Redirect HTML response (session expired / login page)
    HttpClient.post = async () => ({
      data: '<html><script>location.href="https://sso2.hs.ac.kr/login";</script></html>',
      status: 200,
      headers: {},
      url: '',
    });
    const isValid3 = await LmsAuthService.isSessionValid();
    assert.strictEqual(isValid3, false, 'isSessionValid must be false when response is HTML redirect');

    // Network error test (must return false without throwing disruptive errors)
    HttpClient.post = async () => {
      throw new Error('Network timeout');
    };
    const isValid4 = await LmsAuthService.isSessionValid();
    assert.strictEqual(isValid4, false, 'isSessionValid must safely return false on network failure');

    // 28-3. Login with force = false reuses valid session (protects PC session)
    let ssoCallCount = 0;
    HttpClient.post = async (opts) => {
      if (opts.url.includes('select/getSessionInfo.dunet')) {
        return {
          data: { data: { user_no: '20240001', user_name: '홍길동' } },
          status: 200,
          headers: {},
          url: '',
        };
      }
      if (opts.url.includes('authoriza.do')) {
        ssoCallCount++;
        return { data: { error: '0000', code: 'test_code' }, status: 200, headers: {}, url: '' };
      }
      return { data: 'name="access_token" value="dummy"', status: 200, headers: {}, url: '' };
    };

    const loginRes = await LmsAuthService.login('20240001', 'password123', false);
    assert.strictEqual(loginRes, true, 'login with valid session must succeed');
    assert.strictEqual(ssoCallCount, 0, 'Must NOT invoke SSO login when session is already valid');

    // 28-3b. Login with force = false WHEN session is EXPIRED must silently invoke SSO re-auth
    let ssoReauthCount = 0;
    const origGet = HttpClient.get;
    try {
      HttpClient.get = async () => ({
        data: '<input type="hidden" id="loginIp" value="127.0.0.1" />',
        status: 200,
        headers: {},
        url: '',
      });
      HttpClient.post = async (opts) => {
        if (opts.url.includes('select/getSessionInfo.dunet')) {
          // First check returns expired session
          return { data: { data: {} }, status: 200, headers: {}, url: '' };
        }
        if (opts.url.includes('authoriza.do')) {
          ssoReauthCount++;
          return { data: { error: '0000', code: 'reauth_code' }, status: 200, headers: {}, url: '' };
        }
        if (opts.url.includes('token2.do')) {
          return { data: 'name="access_token" value="reauth_token"', status: 200, headers: {}, url: '' };
        }
        if (opts.url.includes('MainView.dunet')) {
          return { data: '<div class="learn_pds"></div>', status: 200, headers: {}, url: '' };
        }
        return { data: {}, status: 200, headers: {}, url: '' };
      };

      const reauthRes = await LmsAuthService.login('20240001', 'password123', false);
      assert.strictEqual(reauthRes, true, 'Silent re-auth must succeed');
      assert.strictEqual(ssoReauthCount, 1, 'Must invoke SSO re-auth when session was expired');
    } finally {
      HttpClient.get = origGet;
    }
  } finally {
    HttpClient.post = origPost;
  }

  // 28-4. Background sync worker HTML session expiry detection rules
  const validTodoListHtml = `
    <div class="todolist_pop">
      <ul class="todolist_list">
        <li class="tab tab5">
          <a href="javascript:fnGoContent('1', '202620HS00AS012A', 'A', '56040');">
            <span class="lec_name">데이터베이스</span>
            <span class="subject">SQL 과제 1 새로운 글이 등록되었습니다.</span>
          </a>
          <div class="date"><span>(종료시한 : 2026.10.15 14:20:00)</span></div>
        </li>
      </ul>
    </div>
  `;
  const isExpired1 = !validTodoListHtml.includes('todolist_pop') || validTodoListHtml.includes('sso2.hs.ac.kr');
  assert.strictEqual(isExpired1, false, 'Valid todolist HTML must not be expired');

  const expiredHtml = `
    <html>
      <head><title>SSO Login</title></head>
      <body><a href="https://sso2.hs.ac.kr/login">로그인이 필요합니다</a></body>
    </html>
  `;
  const isExpired2 = !expiredHtml.includes('todolist_pop') || expiredHtml.includes('sso2.hs.ac.kr') || expiredHtml.includes('로그인이 필요합니다');
  assert.strictEqual(isExpired2, true, 'SSO / Login page must be flagged as expired session');

  // 28-5. Course name cleaning with mismatched brackets (protect against empty courseNm in background notifications)
  const cleanWorkerLecName = (raw) => {
    return raw
      .replace(/<[^>]+>/g, ' ')
      .replace(/^[\(\[]\d{2,4}[^\]\)]*[\]\)]\s*/, '')
      .replace(/^\[/, '')
      .replace(/\]$/, '')
      .trim();
  };
  assert.strictEqual(cleanWorkerLecName('[2026-2학기)데이터베이스(A반)]'), '데이터베이스(A반)');
  assert.strictEqual(cleanWorkerLecName('[2026-1학기] 컴퓨터구조'), '컴퓨터구조');
  assert.strictEqual(cleanWorkerLecName('(26-1) 논리회로'), '논리회로');

  console.log('  -> Test 28 Phase 2 BackgroundSync & Session Policy PASSED');
}

// -------------------------------------------------------------
// Test 29: Phase 4 - 75-minute class schedule, deterministic color index & block parsing
// -------------------------------------------------------------
console.log('\nTest 29: Phase 4 - 75-minute class schedule, deterministic color index & block parsing...');
{
  // 29-1. 75-minute period blocks verification
  assert.strictEqual(PERIOD_TIMES[1], '09:30 - 10:45', '1교시: 09:30 - 10:45');
  assert.strictEqual(PERIOD_TIMES[2], '11:00 - 12:15', '2교시: 11:00 - 12:15');
  assert.strictEqual(PERIOD_TIMES[3], '13:00 - 14:15', '3교시: 13:00 - 14:15');
  assert.strictEqual(PERIOD_TIMES[4], '14:30 - 15:45', '4교시: 14:30 - 15:45');
  assert.strictEqual(PERIOD_TIMES[5], '16:00 - 17:15', '5교시: 16:00 - 17:15');
  assert.strictEqual(PERIOD_TIMES[6], '17:30 - 18:45', '6교시 (야간): 17:30 - 18:45');
  assert.strictEqual(PERIOD_TIMES[7], '19:00 - 20:15', '7교시 (야간): 19:00 - 20:15');
  assert.strictEqual(PERIOD_TIMES[8], '20:30 - 21:45', '8교시 (야간): 20:30 - 21:45');

  // 29-2. Consistent deterministic hash coloring across days
  const dbMon = getSubjectColorIndex('데이터베이스');
  const dbWed = getSubjectColorIndex('데이터베이스');
  assert.strictEqual(dbMon, dbWed, 'Identical subjects on different days must yield identical color index');

  const iotMon = getSubjectColorIndex('자율지능IoT시스템');
  const iotWed = getSubjectColorIndex('자율지능IoT시스템');
  assert.strictEqual(iotMon, iotWed);

  const logicMon = getSubjectColorIndex('논리회로');
  const logicWed = getSubjectColorIndex('논리회로');
  assert.strictEqual(logicMon, logicWed);

  const osThu = getSubjectColorIndex('운영체제');
  assert.notStrictEqual(dbMon, iotMon, 'Different subjects must have distinct colors in palette');

  // Any arbitrary subject hash validity
  const testSubjColor = getSubjectColorIndex('임의의 신설 교양 과목');
  assert(testSubjColor >= 0 && testSubjColor < 8, 'Color index must be within 0..7 palette range');

  // 29-3. Period-based parsing (월1,2,목3,4)
  const periodSlots = HsctisScraperService.parseHanshinScheduleSlots('월1,2,목3,4');
  assert.strictEqual(periodSlots.length, 4);
  assert.strictEqual(periodSlots[0].dayName, '월');
  assert.strictEqual(periodSlots[0].period, 1);
  assert.strictEqual(periodSlots[0].timeStr, '09:30 - 10:45');
  assert.strictEqual(periodSlots[1].dayName, '월');
  assert.strictEqual(periodSlots[1].period, 2);
  assert.strictEqual(periodSlots[1].timeStr, '11:00 - 12:15');
  assert.strictEqual(periodSlots[2].dayName, '목');
  assert.strictEqual(periodSlots[2].period, 3);
  assert.strictEqual(periodSlots[2].timeStr, '13:00 - 14:15');
  assert.strictEqual(periodSlots[3].dayName, '목');
  assert.strictEqual(periodSlots[3].period, 4);
  assert.strictEqual(periodSlots[3].timeStr, '14:30 - 15:45');

  // 29-4. Sample timetable consistency
  const sample = HsctisScraperService.getSampleAcademicData();
  const monDb = sample.timetable.find(t => t.dayName === '월' && t.subjectNm === '데이터베이스');
  const wedDb = sample.timetable.find(t => t.dayName === '수' && t.subjectNm === '데이터베이스');
  assert(monDb && wedDb, 'Both Monday and Wednesday Database classes must exist');
  assert.strictEqual(monDb.colorIndex, wedDb.colorIndex, 'Sample DB colorIndex must match on Mon and Wed');
  assert.strictEqual(monDb.timeStr, '11:00 - 12:15');
  assert.strictEqual(wedDb.timeStr, '09:30 - 10:45');

  // 29-5. Contiguous block merging on the same day
  const thuItems = [
    {
      id: 'tt_11',
      dayOfWeek: 4,
      dayName: '목',
      period: 3,
      timeStr: '13:00 - 14:15',
      subjectNm: '운영체제',
      profNm: '강교수',
      classroom: '18521()',
      colorIndex: 4,
    },
    {
      id: 'tt_12',
      dayOfWeek: 4,
      dayName: '목',
      period: 4,
      timeStr: '14:30 - 15:45',
      subjectNm: '운영체제',
      profNm: '강교수',
      classroom: '18521()',
      colorIndex: 4,
    },
  ];

  const mergedThu = mergeDayTimetable(thuItems);
  assert.strictEqual(mergedThu.length, 1, 'Consecutive periods of the same subject on Thursday must merge into 1 card');
  assert.strictEqual(mergedThu[0].subjectNm, '운영체제');
  assert.strictEqual(mergedThu[0].periodStart, 3);
  assert.strictEqual(mergedThu[0].periodEnd, 4);
  assert.strictEqual(mergedThu[0].startMinutes, 13 * 60); // 780
  assert.strictEqual(mergedThu[0].endMinutes, 15 * 60 + 45); // 945
  assert.strictEqual(mergedThu[0].timeStr, '13:00 - 15:45');
  assert.strictEqual(mergedThu[0].rawItems.length, 2);

  // Non-consecutive or different subjects must NOT merge
  const mixedItems = [
    {
      id: 'm1',
      dayOfWeek: 1,
      dayName: '월',
      period: 1,
      timeStr: '09:30 - 10:45',
      subjectNm: '자율지능IoT시스템',
      profNm: '',
      classroom: '18424()',
    },
    {
      id: 'm2',
      dayOfWeek: 1,
      dayName: '월',
      period: 2,
      timeStr: '11:00 - 12:15',
      subjectNm: '데이터베이스',
      profNm: '',
      classroom: '18308()',
    },
  ];
  const mergedMixed = mergeDayTimetable(mixedItems);
  assert.strictEqual(mergedMixed.length, 2, 'Different subjects must not merge');

  // 29-6. 8-color palette properties
  assert.strictEqual(SUBJECT_PALETTE.length, 8, 'Palette must have exactly 8 colors');
  for (const c of SUBJECT_PALETTE) {
    assert(c.bg.startsWith('#'), 'Palette color bg must be a valid hex code');
    assert(c.name.length > 0, 'Palette color must have a name');
    assert(c.cardClass.includes('text-white'), 'Palette card text must be crisp white');
  }

  // 29-7. Empty / Malformed schedule slot edge cases
  assert.deepStrictEqual(HsctisScraperService.parseHanshinScheduleSlots(''), []);
  assert.deepStrictEqual(HsctisScraperService.parseHanshinScheduleSlots(null), []);
  assert.deepStrictEqual(HsctisScraperService.parseHanshinScheduleSlots(undefined), []);
  assert.deepStrictEqual(HsctisScraperService.parseHanshinScheduleSlots('   '), []);

  // Single bare time string
  const bareSlots = HsctisScraperService.parseHanshinScheduleSlots('09:30~10:45');
  assert.strictEqual(bareSlots.length, 1);
  assert.strictEqual(bareSlots[0].period, 1);
  assert.strictEqual(bareSlots[0].timeStr, '09:30 - 10:45');

  // 29-8. Period ranges (~, -) and '교시' suffix tests
  const rangeTilde = HsctisScraperService.parseHanshinScheduleSlots('월1~2');
  assert.strictEqual(rangeTilde.length, 2, '월1~2 must parse into 2 periods');
  assert.strictEqual(rangeTilde[0].period, 1);
  assert.strictEqual(rangeTilde[1].period, 2);

  const rangeHyphen = HsctisScraperService.parseHanshinScheduleSlots('목3-4');
  assert.strictEqual(rangeHyphen.length, 2, '목3-4 must parse into 2 periods');
  assert.strictEqual(rangeHyphen[0].period, 3);
  assert.strictEqual(rangeHyphen[1].period, 4);

  const suffixKyoshi = HsctisScraperService.parseHanshinScheduleSlots('월1교시,2교시');
  assert.strictEqual(suffixKyoshi.length, 2, '월1교시,2교시 must parse into 2 periods');
  assert.strictEqual(suffixKyoshi[0].period, 1);
  assert.strictEqual(suffixKyoshi[1].period, 2);

  const suffixRangeKyoshi = HsctisScraperService.parseHanshinScheduleSlots('화1~3교시');
  assert.strictEqual(suffixRangeKyoshi.length, 3, '화1~3교시 must parse into 3 periods');
  assert.strictEqual(suffixRangeKyoshi[0].period, 1);
  assert.strictEqual(suffixRangeKyoshi[1].period, 2);
  assert.strictEqual(suffixRangeKyoshi[2].period, 3);

  // Bare period string without day name
  const barePeriods = HsctisScraperService.parseHanshinScheduleSlots('1,2');
  assert.strictEqual(barePeriods.length, 2, 'Bare 1,2 must parse into 2 periods');
  assert.strictEqual(barePeriods[0].period, 1);
  assert.strictEqual(barePeriods[1].period, 2);

  // 29-9. Merge boundary check: same subject on different days must NEVER merge
  const multiDayItems = [
    {
      id: 'm_mon',
      dayOfWeek: 1,
      dayName: '월',
      period: 1,
      timeStr: '09:30 - 10:45',
      subjectNm: '데이터베이스',
      classroom: '18308()',
    },
    {
      id: 'm_wed',
      dayOfWeek: 3,
      dayName: '수',
      period: 1,
      timeStr: '09:30 - 10:45',
      subjectNm: '데이터베이스',
      classroom: '18308()',
    },
  ];
  const mergedMultiDay = mergeDayTimetable(multiDayItems);
  assert.strictEqual(mergedMultiDay.length, 2, 'Same subject across different days must not merge');

  // Large time gap between consecutive periods must not merge
  const gapItems = [
    {
      id: 'g1',
      dayOfWeek: 1,
      dayName: '월',
      period: 1,
      timeStr: '09:30 - 10:45',
      subjectNm: '데이터베이스',
      classroom: '18308()',
    },
    {
      id: 'g2',
      dayOfWeek: 1,
      dayName: '월',
      period: 2,
      timeStr: '15:00 - 16:15', // gap of > 4 hours despite period numbers
      subjectNm: '데이터베이스',
      classroom: '18308()',
    },
  ];
  const mergedGap = mergeDayTimetable(gapItems);
  assert.strictEqual(mergedGap.length, 2, 'Periods separated by > 30 minutes must not merge');

  console.log('  -> Test 29 Phase 4 - 75-minute class schedule, deterministic color index & block parsing PASSED');
}

// -------------------------------------------------------------
// Test 30: Time-based Timetable (Pure Time Table Architecture)
// -------------------------------------------------------------
console.log('\nTest 30: Time-based Timetable (Pure Time Table Architecture)...');
{
  // 30-1. Direct resolveTimeFields unit test
  const tf1 = resolveTimeFields('11:00~12:15');
  assert.strictEqual(tf1.startTime, '11:00');
  assert.strictEqual(tf1.endTime, '12:15');
  assert.strictEqual(tf1.startMinutes, 660);
  assert.strictEqual(tf1.endMinutes, 735);
  assert.strictEqual(tf1.durationMinutes, 75);
  assert.strictEqual(tf1.timeStr, '11:00 - 12:15');

  // Non-standard duration test (e.g. 90-minute lecture: 13:30 ~ 15:00)
  const tf2 = resolveTimeFields('13:30 - 15:00');
  assert.strictEqual(tf2.startTime, '13:30');
  assert.strictEqual(tf2.endTime, '15:00');
  assert.strictEqual(tf2.startMinutes, 810);
  assert.strictEqual(tf2.endMinutes, 900);
  assert.strictEqual(tf2.durationMinutes, 90);

  // Period-based fallback to clean 75-minute block
  const tf3 = resolveTimeFields(undefined, 1);
  assert.strictEqual(tf3.startTime, '09:30');
  assert.strictEqual(tf3.endTime, '10:45');
  assert.strictEqual(tf3.startMinutes, 570);
  assert.strictEqual(tf3.endMinutes, 645);
  assert.strictEqual(tf3.durationMinutes, 75);

  // 30-2. parseHanshinScheduleSlots time format parsing
  const timeSlots = HsctisScraperService.parseHanshinScheduleSlots('월(11:00~12:15),수(09:30~10:45)');
  assert.strictEqual(timeSlots.length, 2);
  assert.strictEqual(timeSlots[0].startTime, '11:00');
  assert.strictEqual(timeSlots[0].endTime, '12:15');
  assert.strictEqual(timeSlots[0].durationMinutes, 75);
  assert.strictEqual(timeSlots[0].startMinutes, 660);
  assert.strictEqual(timeSlots[0].endMinutes, 735);
  assert.strictEqual(timeSlots[0].timeStr, '11:00 - 12:15');
  assert.strictEqual(timeSlots[1].startTime, '09:30');
  assert.strictEqual(timeSlots[1].endTime, '10:45');
  assert.strictEqual(timeSlots[1].durationMinutes, 75);

  // 30-3. parseHanshinScheduleSlots period number parsing
  const periodSlots = HsctisScraperService.parseHanshinScheduleSlots('월1,2');
  assert.strictEqual(periodSlots.length, 2);
  assert.strictEqual(periodSlots[0].startTime, '09:30');
  assert.strictEqual(periodSlots[0].endTime, '10:45');
  assert.strictEqual(periodSlots[0].durationMinutes, 75);
  assert.strictEqual(periodSlots[1].startTime, '11:00');
  assert.strictEqual(periodSlots[1].endTime, '12:15');
  assert.strictEqual(periodSlots[1].durationMinutes, 75);

  // 30-4. parseTimetableData dataset verification
  const mockTimetableDs = {
    parameters: { ErrorCode: '0' },
    datasets: {
      ds_main: [
        {
          COURSE_NM: '모바일프로그래밍',
          PROF_NM: '김교수',
          CLAS_ROOM_NM: '만우관 301호',
          LESS_DYWEK_GBCD: '화요일(13:30~15:00)',
        },
        {
          COURSE_NM: '웹서버보안',
          PROF_NM: '이교수',
          CLAS_ROOM_NM: '만우관 202호',
          DAY_CD: '4',
          PRD: '2',
        },
      ],
    },
    errorCode: '0',
    errorMsg: '',
  };
  const parsedTt = HsctisScraperService['parseTimetableData'](mockTimetableDs);
  assert.strictEqual(parsedTt.length, 2);
  // Item 0: Time-based format
  assert.strictEqual(parsedTt[0].startTime, '13:30');
  assert.strictEqual(parsedTt[0].endTime, '15:00');
  assert.strictEqual(parsedTt[0].durationMinutes, 90);
  assert.strictEqual(parsedTt[0].startMinutes, 810);
  assert.strictEqual(parsedTt[0].endMinutes, 900);
  // Item 1: Period-based fallback format
  assert.strictEqual(parsedTt[1].startTime, '11:00');
  assert.strictEqual(parsedTt[1].endTime, '12:15');
  assert.strictEqual(parsedTt[1].durationMinutes, 75);
  assert.strictEqual(parsedTt[1].startMinutes, 660);
  assert.strictEqual(parsedTt[1].endMinutes, 735);

  // 30-5. mergeDayTimetable time calculation verification
  const mergedCards = mergeDayTimetable([
    {
      id: 'c1',
      dayOfWeek: 4,
      dayName: '목',
      period: 3,
      startTime: '13:00',
      endTime: '14:15',
      startMinutes: 780,
      endMinutes: 855,
      durationMinutes: 75,
      timeStr: '13:00 - 14:15',
      subjectNm: '운영체제',
      profNm: '강교수',
      classroom: '18521()',
      colorIndex: 4,
    },
    {
      id: 'c2',
      dayOfWeek: 4,
      dayName: '목',
      period: 4,
      startTime: '14:30',
      endTime: '15:45',
      startMinutes: 870,
      endMinutes: 945,
      durationMinutes: 75,
      timeStr: '14:30 - 15:45',
      subjectNm: '운영체제',
      profNm: '강교수',
      classroom: '18521()',
      colorIndex: 4,
    },
  ]);
  assert.strictEqual(mergedCards.length, 1);
  assert.strictEqual(mergedCards[0].startTime, '13:00');
  assert.strictEqual(mergedCards[0].endTime, '15:45');
  assert.strictEqual(mergedCards[0].durationMinutes, 165); // 75 + 15 + 75 = 165 min
  assert.strictEqual(mergedCards[0].timeStr, '13:00 - 15:45');

  // 30-6. getSampleAcademicData validation
  const sampleData = HsctisScraperService.getSampleAcademicData();
  for (const item of sampleData.timetable) {
    assert(item.startTime && item.startTime.length === 5, 'Sample item must have valid startTime');
    assert(item.endTime && item.endTime.length === 5, 'Sample item must have valid endTime');
    assert(typeof item.startMinutes === 'number' && item.startMinutes > 0, 'Sample item startMinutes must be > 0');
    assert(typeof item.endMinutes === 'number' && item.endMinutes > item.startMinutes, 'endMinutes must be > startMinutes');
    assert.strictEqual(item.durationMinutes, item.endMinutes - item.startMinutes, 'durationMinutes check');
    assert.strictEqual(item.timeStr, `${item.startTime} - ${item.endTime}`, 'timeStr format check');
  }

  console.log('  -> Test 30 Time-based Timetable (Pure Time Table Architecture) PASSED');
}

// -------------------------------------------------------------
// Test 31: Phase 5 - 4-Tab Navigation & Login Options Separation
// -------------------------------------------------------------
console.log('\nTest 31: Phase 5 - 4-Tab Architecture & Login Options Separation...');
{
  const { DEFAULT_CONFIG, saveConfig, loadConfig } = await import('../src/services/storage.js');

  // 31-1. DEFAULT_CONFIG default properties
  assert.strictEqual(DEFAULT_CONFIG.rememberId, true, 'DEFAULT_CONFIG.rememberId must default to true');
  assert.strictEqual(DEFAULT_CONFIG.autoLogin, true, 'DEFAULT_CONFIG.autoLogin must default to true');

  // 31-2. saveConfig with rememberId and autoLogin permutations
  // Case A: rememberId=false, autoLogin=false -> both userId and userPw cleared
  await saveConfig({
    ...DEFAULT_CONFIG,
    userId: 'testuser1',
    userPw: 'testpass1',
    rememberId: false,
    autoLogin: false,
  });
  const loadedA = await loadConfig();
  assert.strictEqual(loadedA.userId, '', 'userId must be cleared when rememberId=false');
  assert.strictEqual(loadedA.userPw, '', 'userPw must be cleared when autoLogin=false');
  assert.strictEqual(loadedA.rememberId, false);
  assert.strictEqual(loadedA.autoLogin, false);

  // Case B: rememberId=true, autoLogin=false -> userId saved, userPw cleared
  await saveConfig({
    ...DEFAULT_CONFIG,
    userId: 'testuser2',
    userPw: 'testpass2',
    rememberId: true,
    autoLogin: false,
  });
  const loadedB = await loadConfig();
  assert.strictEqual(loadedB.userId, 'testuser2', 'userId must be preserved when rememberId=true');
  assert.strictEqual(loadedB.userPw, '', 'userPw must be cleared when autoLogin=false');
  assert.strictEqual(loadedB.rememberId, true);
  assert.strictEqual(loadedB.autoLogin, false);

  // Case C: rememberId=true, autoLogin=true -> both userId and userPw saved
  await saveConfig({
    ...DEFAULT_CONFIG,
    userId: 'testuser3',
    userPw: 'testpass3',
    rememberId: true,
    autoLogin: true,
  });
  const loadedC = await loadConfig();
  assert.strictEqual(loadedC.userId, 'testuser3');
  assert.strictEqual(loadedC.userPw, 'testpass3');
  assert.strictEqual(loadedC.rememberId, true);
  assert.strictEqual(loadedC.autoLogin, true);

  console.log('  -> Test 31 Phase 5 - 4-Tab Architecture & Login Options Separation PASSED');
}

// -------------------------------------------------------------
// Test 32: HAR 기반 회귀 테스트 (강의 ID 안정성, 세션 만료 감지, 색상 중복, 로그인 옵션)
// -------------------------------------------------------------
console.log('\nTest 32: HAR-based regressions (lecture ID, todo session expiry, colors, login options)...');
{
  const { LmsScraperService, stripLectureProgress } = await import('../src/services/lmsScraper.js');
  const { HttpClient } = await import('../src/services/httpClient.js');
  const { assignDistinctSubjectColors, getSubjectColorIndex } = await import('../src/services/hsctisScraper.js');
  const { DEFAULT_CONFIG, saveConfig, loadConfig } = await import('../src/services/storage.js');

  // 32-1. 진도율이 바뀌어도 강의 ID 유지 (HAR: '4주 1(2%)' 형식)
  assert.strictEqual(stripLectureProgress('4주 1(2%)'), '4주 1');
  assert.strictEqual(stripLectureProgress('sql실습보조동영상(10/5수업보강) (0%)'), 'sql실습보조동영상(10/5수업보강)');
  const lectureLi = pct => `<div class="todolist_pop"><ul><li class="tab tab2"><a href="javascript:fnGoContent('8','C1','A','C1_W','S');"><div class="info"><span class="cata cata_content">콘텐츠</span><span class="lec_name">[2026-2학기)운영체제(D반)]</span><span class="subject">5주 1회차(${pct}%)</span></div><div class="date"><span>(종료시한 : 2026.10.09 23:59:59)</span></div></a></li></ul></div>`;
  const l0 = LmsScraperService.parseTodoListHtml(lectureLi(0)).lectures[0];
  const l50 = LmsScraperService.parseTodoListHtml(lectureLi(50)).lectures[0];
  assert.strictEqual(l0.id, l50.id, 'lecture id must not change with progress');
  assert.strictEqual(l50.progressPercent, 50);

  // 32-2. doTodoList 응답에 todolist_pop이 없으면(로그인 페이지) 세션 만료로 throw
  const origPost = HttpClient.post;
  try {
    HttpClient.post = async () => ({ data: '<html>login</html>', status: 200, headers: {}, url: '' });
    await assert.rejects(() => LmsScraperService.getTodoListHtml('all'), /세션 만료/);
    HttpClient.post = async () => ({ data: '<div class="todolist_pop"></div>', status: 200, headers: {}, url: '' });
    assert.ok((await LmsScraperService.getTodoListHtml('all')).includes('todolist_pop'));
  } finally {
    HttpClient.post = origPost;
  }

  // 32-4. 시간표 과목 색상은 서로 겹치지 않고, 고정 매핑 과목은 지정 색 유지
  const names = ['운영체제', '데이터베이스', '논리회로', '자율지능IoT시스템', '인지감성AI에이전트', '1인 미디어 만들기', '채플', '알고리즘'];
  const colored = assignDistinctSubjectColors(names.map(n => ({ subjectNm: n, colorIndex: getSubjectColorIndex(n) })));
  assert.strictEqual(new Set(colored.map(c => c.colorIndex)).size, names.length, 'colors must be distinct');
  assert.strictEqual(colored.find(c => c.subjectNm === '운영체제').colorIndex, 4);
  assert.strictEqual(colored.find(c => c.subjectNm === '데이터베이스').colorIndex, 1);

  // 32-5. 아이디 저장 끔 + 자동 로그인 켬 → 아이디 유지 (비밀번호만 남는 상태 방지)
  await saveConfig({ ...DEFAULT_CONFIG, userId: 'testuser4', userPw: 'testpass4', rememberId: false, autoLogin: true });
  const loadedD = await loadConfig();
  assert.strictEqual(loadedD.userId, 'testuser4');
  assert.strictEqual(loadedD.userPw, 'testpass4');

  console.log('  -> Test 32 HAR-based regressions PASSED');
}

// -------------------------------------------------------------
// Test 33: 실제 시간표 HAR (ul72_0272017, 2026-2학기) 파싱 및 메뉴 코드 검증
// -------------------------------------------------------------
console.log('\nTest 33: Real timetable HAR parsing (ul72_0272017) & menu codes...');
{
  const { HsctisScraperService } = await import('../src/services/hsctisScraper.js');
  const { NexacroClient, parseDatasets } = await import('../src/services/nexacroClient.js');
  const { mergeDayTimetable } = await import('../src/utils/timetable.ts');

  const harPath = harFile('hsctis.hs.ac.kr_Archive [26-10-04 19-00-00].har');
  if (fs.existsSync(harPath)) {
    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const entry = har.log.entries.find(e => e.request.method === 'POST' && e.request.url.endsWith('/ul/ul72_0272017'));
    const tt = HsctisScraperService['parseTimetableData'](parseDatasets(entry.response.content.text));

    const scheduled = tt.filter(t => !t.unscheduled);
    const find = (nm, day) => mergeDayTimetable(scheduled.filter(t => t.dayOfWeek === day)).find(m => m.subjectNm === nm);

    // 강의실은 CLAS_ROOM_CD 컬럼에서 추출
    assert.strictEqual(find('데이터베이스', 1).classroom, '18308');
    assert.strictEqual(find('데이터베이스', 1).timeStr, '11:00 - 12:15');
    assert.strictEqual(find('자율지능IoT시스템', 1).timeStr, '09:30 - 10:45');
    // 채플은 50분 수업
    assert.strictEqual(find('채플', 1).timeStr, '16:00 - 16:50');
    assert.strictEqual(find('채플', 1).classroom, '채플실');
    // 목요일 운영체제 13:00~15:45 단일 블록
    assert.strictEqual(find('운영체제', 4).durationMinutes, 165);
    assert.strictEqual(find('1인미디어만들기', 3).timeStr, '16:00 - 17:15');
    // "(:~:)" 진로와상담은 시간 미지정 과목으로 분리
    const unscheduled = tt.filter(t => t.unscheduled);
    assert.deepStrictEqual(unscheduled.map(t => t.subjectNm), ['진로와상담']);
    // 과목별 색상 중복 없음
    const colorBySubject = new Map(tt.map(t => [t.subjectNm, t.colorIndex]));
    assert.strictEqual(new Set(colorBySubject.values()).size, colorBySubject.size);
  } else {
    console.log('  (timetable HAR not found, skipping HAR assertions)');
  }

  // 실제 브라우저와 동일한 메뉴 코드로 요청 (2430: 수강신청및시간표조회, 1486: 교양및전공필수이수현황)
  const origPost = NexacroClient.postService;
  const origInit = NexacroClient.initMenu;
  const sent = {};
  try {
    NexacroClient.initMenu = async () => {};
    NexacroClient.postService = async (svc, opts) => {
      sent[svc] = opts.variables.SYSTEM_MENU_CD;
      return { parameters: {}, datasets: {}, errorCode: '0', errorMsg: '' };
    };
    await HsctisScraperService.getTimetable('202400001');
    await HsctisScraperService.getGraduationDiagnosis('202400001');
    assert.strictEqual(sent['ul72_0272017'], '2430');
    assert.strictEqual(sent['um72_0272004'], '1486');
  } finally {
    NexacroClient.postService = origPost;
    NexacroClient.initMenu = origInit;
  }

  console.log('  -> Test 33 Real timetable HAR parsing & menu codes PASSED');
}

// -------------------------------------------------------------
// Test 34: 졸업 기준(um72_0272004) + 성적 기반 이수구분별 취득학점 계산 (실제 HAR)
// -------------------------------------------------------------
console.log('\nTest 34: Graduation requirements (um72_0272004) + credits computed from grades...');
{
  const { HsctisScraperService } = await import('../src/services/hsctisScraper.js');
  const { parseDatasets } = await import('../src/services/nexacroClient.js');
  const gradHar = harFile('hsctis.hs.ac.kr_Archive [26-10-04 19-14-16].har');
  const gradesHar = harFile('hsctis.hs.ac.kr_Archive [26-10-01 00-54-54].har');
  const postText = (file, path) =>
    JSON.parse(fs.readFileSync(file, 'utf8')).log.entries.find(
      e => e.request.method === 'POST' && e.request.url.endsWith(path)
    ).response.content.text;

  if (fs.existsSync(gradHar) && fs.existsSync(gradesHar)) {
    const req = HsctisScraperService.parseGraduationData(parseDatasets(postText(gradHar, '/um/um72_0272004')));
    assert.strictEqual(req.totalRequiredCredits, 130);
    assert.strictEqual(req.generalRequiredCredits, 35);
    assert.strictEqual(req.generalMaxCredits, 45);
    assert.strictEqual(req.majorRequiredCredits, 24);
    assert.strictEqual(req.commonRequiredCredits, 36, '계열공통 기준은 안내문(DAN)에서 추출');
    assert.ok(req.requiredCourses.some(c => c.name === '글쓰기의기초' && c.completedCount === 0));
    assert.ok(req.requiredCourses.some(c => c.name === '채플' && c.completedCount === 3));
    assert.ok(req.requiredCourses.some(c => c.category === '비교과필수' && c.completedCount === null));

    const grades = HsctisScraperService['parseGradesData'](parseDatasets(postText(gradesHar, '/um/um72_0272005')));
    const g = HsctisScraperService.applyGradesToGraduation(req, grades);
    // 재수강 대상·F·괄호학점 제외 시 서버 총 취득학점(COPL_PNT 47.5)과 일치해야 함
    assert.strictEqual(g.totalAcquiredCredits, grades.totalAcquiredCredits);
    assert.strictEqual(g.totalAcquiredCredits, 47.5);
    assert.strictEqual(g.commonAcquiredCredits, 24);
    assert.strictEqual(g.majorAcquiredCredits, 6);
    assert.strictEqual(g.generalAcquiredCredits, 17.5);
    assert.strictEqual(g.status, 'in_progress');
    assert.strictEqual(g.creditsComputed, true);
  } else {
    console.log('  (graduation/grades HAR not found, skipping HAR assertions)');
  }

  // 교양 최대 인정학점 초과분은 총 학점에서 제외
  const base = {
    totalRequiredCredits: 130, totalAcquiredCredits: 0, majorRequiredCredits: 24, majorAcquiredCredits: 0,
    generalRequiredCredits: 35, generalAcquiredCredits: 0, otherAcquiredCredits: 0, completionPercent: 0,
    status: 'in_progress', generalMaxCredits: 45, commonRequiredCredits: 36,
  };
  const subj = (compDiv, credits, grade = 'A0') => ({ subjCode: '', subjNm: 'x', compDiv, credits, grade });
  const capped = HsctisScraperService.applyGradesToGraduation(base, {
    totalAppliedCredits: 0, totalAcquiredCredits: 0, totalGpa: 0,
    semesters: [{ year: '2024', semester: '1', appliedCredits: 0, acquiredCredits: 0, semesterGpa: 0,
      subjects: [subj('교선', 50), subj('계공', 36), subj('전선', 30), subj('일선', 3), subj('전선', 3, 'F')] }],
  });
  assert.strictEqual(capped.generalAcquiredCredits, 50);
  assert.strictEqual(capped.totalAcquiredCredits, 45 + 36 + 30 + 3);
  assert.strictEqual(capped.otherAcquiredCredits, 3);
  assert.strictEqual(capped.status, 'in_progress');

  console.log('  -> Test 34 Graduation requirements + computed credits PASSED');
}

// -------------------------------------------------------------
// Test 35: 디버그 로그 민감정보 마스킹
// -------------------------------------------------------------
console.log('\nTest 35: Debug log redaction...');
{
  const { redactSensitive } = await import('../src/services/debugLog.js');
  const masked = redactSensitive(
    'Cookie: JSESSIONID=abc123; access_token=tok_456&user_pwd=secret {"userPw":"pw!"} ' +
      'https://discord.com/api/webhooks/123/xyz name="access_token" value="zzz"'
  );
  for (const secret of ['abc123', 'tok_456', 'secret', 'pw!', '123/xyz', 'zzz']) {
    assert.ok(!masked.includes(secret), `secret "${secret}" must be masked: ${masked}`);
  }
  assert.ok(masked.includes('JSESSIONID=***'));
  assert.strictEqual(redactSensitive('동기화 완료 {"assignments":9}'), '동기화 완료 {"assignments":9}');
  console.log('  -> Test 35 Debug log redaction PASSED');
}

// -------------------------------------------------------------
// Test 36: 자료실(tab4) 수집
// -------------------------------------------------------------
console.log('\nTest 36: Materials (tab4) parsing...');
{
  const { LmsScraperService } = await import('../src/services/lmsScraper.js');

  const harPath = harFile('lms.hs.ac.kr_Archive [26-10-02 18-36-01].har');
  if (fs.existsSync(harPath)) {
    const entries = JSON.parse(fs.readFileSync(harPath, 'utf8')).log.entries.filter(e => e.request.url.includes('doTodoList'));
    const allHtml = entries.find(e => e.request.postData.text.includes('=all')).response.content.text;
    const todo = LmsScraperService.parseTodoListHtml(allHtml);
    assert.strictEqual(todo.materials.length, 59, 'HAR 전체 목록의 자료실 59건');
    assert.ok(todo.materials.some(m => m.title.includes('억지기법과 탐욕적전략')));
    assert.ok(todo.materials.every(m => m.id.includes('_material_')));
  }

  console.log('  -> Test 36 Materials PASSED');
}

// -------------------------------------------------------------
// Test 37: 다른 곳 로그인으로 끊긴 세션의 안내 페이지 판별 (EUC-KR 페이지가 UTF-8로 깨져도 감지)
// -------------------------------------------------------------
console.log('\nTest 37: Kicked-session page detection (incl. EUC-KR mojibake)...');
{
  const { isKickedResponse } = await import('../src/services/sessionGuard.ts');

  // 기기 로그와 같은 형태: EUC-KR 바이트를 UTF-8로 읽어 한글이 깨진 짧은 안내 페이지
  const eucKr = hex => new TextDecoder('utf-8').decode(Buffer.from(hex, 'hex'));
  const page = msg =>
    `<html><head><title>x</title><SCRIPT type=text/javascript>alert('${msg}'); top.location='/main/MainView.dunet'; </SCRIPT></head></html>`;
  const kickedMojibake = page(eucKr('b4d9b8a520504320bfa1bcad20b7ceb1d7c0ce20b5c7befabdc0b4cfb4d92e'));
  const loginRequiredMojibake = page(eucKr('b7ceb1d7c0ce20c8c420c0ccbfebc7cfbdc720bcf620c0d6bdc0b4cfb4d92e'));

  assert.ok(!kickedMojibake.includes('다른'), '테스트 전제: 한글이 깨져 있어야 함');
  assert.strictEqual(isKickedResponse(kickedMojibake), true, '깨진 "다른 PC 에서 로그인" 페이지 감지');
  assert.strictEqual(isKickedResponse(loginRequiredMojibake), false, '"로그인 후 이용" 페이지는 다른 곳 로그인이 아님');
  assert.strictEqual(isKickedResponse(page('다른 PC 에서 로그인 되었습니다.')), true, '정상 디코딩된 안내 페이지 감지');
  assert.strictEqual(isKickedResponse({ data: {} }), false);
  // 일반 페이지에 같은 문장이 들어 있을 뿐이면 감지하지 않음 (공지 본문 등)
  const noticeBody = `<html><body><div class="view_cont">시험 중 다른 PC 에서 로그인 되었습니다 라는 안내가 뜨면 감독관에게 알리세요.</div>${'<p>본문</p>'.repeat(400)}</body></html>`;
  assert.strictEqual(isKickedResponse(noticeBody), false, '긴 일반 페이지의 문장은 무시');
  assert.strictEqual(isKickedResponse('<p>다른 PC 에서 로그인 되었습니다.</p>'), false, 'alert·이동 구조가 없으면 무시');
  assert.strictEqual(isKickedResponse("<script>alert('PC 버전에서만 됩니다');</script>"), false, 'PC가 든 다른 alert는 무시');

  const harPath = harFile('lms.hs.ac.kr_Archive [26-10-04 22-31-46].har');
  if (fs.existsSync(harPath)) {
    const entries = JSON.parse(fs.readFileSync(harPath, 'utf8')).log.entries;
    const mainViews = entries.filter(e => e.request.url.includes('/main/MainView.dunet'));
    assert.strictEqual(isKickedResponse(mainViews[0].response.content.text), true, 'HAR의 실제 안내 페이지 감지');
    const normal = mainViews.find(e => (e.response.content.text || '').length > 10000);
    assert.strictEqual(isKickedResponse(normal.response.content.text), false, '정상 메인 페이지는 감지하지 않음');
  } else {
    console.log('  (HAR 없음: HAR 기반 검증 생략)');
  }

  console.log('  -> Test 37 Kicked-session detection PASSED');
}

// -------------------------------------------------------------
// Test 38: 백그라운드 워커(Java TodoListParser)와 앱(TS)의 할일 항목 ID·마감 시각 일치
//   ID가 다르면 워커가 앱이 이미 본 항목을 새 항목으로 보고 중복 알림 (예: 제목의 &middot;)
//   마감이 다르면 워커가 앱이 넘긴 마감 알림 시각을 매번 고침
// -------------------------------------------------------------
console.log('\nTest 38: Java TodoListParser IDs match TS parseTodoListHtml (과제·강의·퀴즈·과목 공지)...');
{
  const { execFileSync } = await import('child_process');
  const os = await import('os');
  const path = await import('path');
  const { LmsScraperService } = await import('../src/services/lmsScraper.js');

  const harPath = harFile('lms.hs.ac.kr_Archive [26-10-02 18-36-01].har');
  let hasJdk = true;
  try {
    execFileSync('javac', ['-version'], { stdio: 'ignore' });
  } catch {
    hasJdk = false;
  }

  // 기기(DOM textContent)와 같은 값을 내야 하는 까다로운 경우. 기대 ID는 브라우저 textContent 기준으로 손으로 계산한 값
  const synthetic = `<div class="todolist_pop"><ul>
    <li class="tab tab2"><a href="javascript:fnGoContent('L','202620HS00openclass0201','01','C1');"><span class="subject">심리&middot;아동학 &#39;특강&#39; &amp; Q&amp;A (45%)</span><span class="lec_name">[2026] 열린강좌</span><div class="date"><span>2099.12.31 23:59</span></div></a></li>
    <li class="tab tab5"><a href="javascript:fnGoContent('R','C2','01','');"><span class="subject">보고서&nbsp;제출 (학습시간/기준시간 : 1/2 )</span><span class="lec_name">과목</span><div class="date"><span>2099.12.31 23:59</span></div></a></li>
    <li class="tab tab2"><a href="javascript:fnGoContent('L','C3','01','');"><span class="subject">강의 <b>A</b>B<span class="badge">C</span> 끝 (30%)</span><div class="date"><span>2099.12.31</span></div></a></li>
    <li class="tab tab5"><a href="javascript:fnGoContent('R','C4','01','');"><span class="subject">　과제　제출&hellip;&#x2F;끝&rsquo;　</span></a></li>
    <li class="tab tab7"><a href="javascript:fnGoContent('Q','C5','01','');"><span data-class="subject">미끼1</span><span class="subject-title">미끼2</span><div class="subject">진짜 퀴즈 새 글이 등록되었습니다.</div></a></li>
    <li class="tab tab9"><a href="javascript:fnGoContent('B','C6','01','777');"><span class="subject">휴강 안내 새 글이 등록되었습니다.</span><span class="lec_name">[2026] 과목</span><div class="date"><span>(등록일 : 2026.10.05)</span></div></a></li>
    <li class="tab tab9"><a href="javascript:fnGoContent('B','C7','01','');"><span class="subject">[공지] 시험&middot;범위 &amp; 일정</span></a></li>
  </ul></div>`;
  const expectedSyntheticIds = [
    "202620HS00openclass0201_lecture_심리·아동학 '특강' & Q&A",
    'C2_assignment_보고서 제출 (1/2)',
    'C3_lecture_강의 ABC 끝',
    'C4_assignment_과제 제출…/끝’',
    'C5_quiz_진짜 퀴즈',
    'C6_board_7_777',
    'C7_board_7_[공지] 시험·범위 & 일정',
  ];
  {
    const r = LmsScraperService.parseTodoListHtml(synthetic);
    const tsIds = [...r.assignments, ...r.lectures, ...r.quizzes, ...r.notices].map(x => x.id).sort();
    assert.deepStrictEqual(tsIds, [...expectedSyntheticIds].sort(), 'TS(정규식 경로)가 DOM textContent와 같은 ID를 내야 함');
  }

  if (!hasJdk) {
    console.log('  (javac 없음: Java/TS ID 일치 검증 생략)');
  } else {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-xcheck-'));
    const pages = [synthetic];
    if (fs.existsSync(harPath)) {
      for (const e of JSON.parse(fs.readFileSync(harPath, 'utf8')).log.entries) {
        const t = e.response?.content?.text || '';
        if (e.request.url.includes('doTodoList') && t.includes('todolist_pop')) pages.push(t);
      }
    }
    pages.forEach((html, i) => fs.writeFileSync(path.join(tmp, `${String(i).padStart(2, '0')}.html`), html));
    fs.writeFileSync(
      path.join(tmp, 'Main.java'),
      `import java.nio.file.*; import java.util.*;
public class Main { public static void main(String[] a) throws Exception {
  Path[] files = Files.list(Paths.get(a[0])).filter(p -> p.toString().endsWith(".html")).sorted().toArray(Path[]::new);
  for (Path p : files) for (kr.ac.hs.lmsnotifier.TodoListParser.TodoItem it :
      kr.ac.hs.lmsnotifier.TodoListParser.parse(new String(Files.readAllBytes(p), "UTF-8"), 0L))
    System.out.write((p.getFileName() + "\\t" + it.id + "\\t" + kr.ac.hs.lmsnotifier.TodoListParser.parseDeadlineMs(it.dateStr) + "\\n").getBytes("UTF-8"));
  System.out.flush();
}}`
    );
    const parserSrc = fileURLToPath(new URL('../android/app/src/main/java/kr/ac/hs/lmsnotifier/TodoListParser.java', import.meta.url));
    execFileSync('javac', ['-encoding', 'UTF-8', '-d', tmp, parserSrc, path.join(tmp, 'Main.java')]);
    // 줄마다 "파일\t항목 ID\t마감(ms, 없으면 Long.MAX_VALUE)"
    const javaRows = execFileSync('java', ['-cp', tmp, 'Main', tmp], { encoding: 'utf8' })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map(line => line.split('\t'));
    const javaIds = new Set(javaRows.map(([file, id]) => `${file}\t${id}`));
    const javaDeadlines = new Map(javaRows.map(([file, id, ms]) => [`${file}\t${id}`, ms]));

    const tsIds = new Set();
    const tsDeadlines = new Map();
    pages.forEach((html, i) => {
      const r = LmsScraperService.parseTodoListHtml(html);
      const file = `${String(i).padStart(2, '0')}.html`;
      for (const it of [...r.assignments, ...r.lectures, ...r.quizzes, ...r.notices]) tsIds.add(`${file}\t${it.id}`);
      for (const a of [...r.assignments, ...r.quizzes]) {
        tsDeadlines.set(`${file}\t${a.id}`, a.deadlineDate ? new Date(a.deadlineDate).getTime() : null);
      }
      for (const l of r.lectures) tsDeadlines.set(`${file}\t${l.id}`, parseLectureDeadline(l.periodStr));
    });

    const onlyJava = [...javaIds].filter(x => !tsIds.has(x));
    const onlyTs = [...tsIds].filter(x => !javaIds.has(x));
    assert.deepStrictEqual({ onlyJava, onlyTs }, { onlyJava: [], onlyTs: [] }, 'Java/TS 항목 ID가 달라 중복 알림 발생');
    for (const id of expectedSyntheticIds) {
      assert.ok(javaIds.has(`00.html\t${id}`), `Java가 DOM 기준 ID를 내야 함: ${id}`);
    }
    // 마감 시각도 같아야 함: 다르면 워커가 rc_todo.due_at을 매번 바꿔 같은 마감 알림이 두 번 감 (reminder_key에 마감이 들어감)
    const deadlineKey = v => (v === null || v === undefined || v === Infinity || v === '9223372036854775807' ? 'none' : String(v));
    const deadlineDiffs = [...tsDeadlines]
      .filter(([key, ms]) => deadlineKey(ms) !== deadlineKey(javaDeadlines.get(key)))
      .map(([key, ms]) => `${key}: ts=${deadlineKey(ms)} java=${deadlineKey(javaDeadlines.get(key))}`);
    assert.deepStrictEqual(deadlineDiffs, [], 'Java/TS 마감 시각이 달라 워커가 매번 마감 변경으로 처리');
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`  ${javaIds.size} IDs, ${tsDeadlines.size} deadlines identical (${pages.length} pages)`);
  }
  console.log('  -> Test 38 Java/TS todo ID parity PASSED');
}

// -------------------------------------------------------------
// Test 39: PC 세션 보호 판단 (다른 곳 로그인 vs 자연 만료). 시나리오는 기기 로그의 실제 순서 기준
// -------------------------------------------------------------
console.log('\nTest 39: Session guard decisions (kicked / natural expiry / recent-ok heuristic)...');
{
  const guard = await import('../src/services/sessionGuard.ts');
  const { judgeInvalidSession, KICK_WINDOW_MS } = guard;
  const T = 1_800_000_000_000;
  const MIN = 60_000;
  const judge = o => judgeInvalidSession({ okAt: 0, kickedAt: 0, expiredAt: 0, paused: false, now: T, ...o });

  // 기기 로그 02:05:43: 세션 확인 정상(okAt) 직후 과목 목록이 "다른 PC" 응답 → 확정
  assert.deepStrictEqual(judge({ okAt: T - 10, kickedAt: T - 5 }), { kicked: true, naturalExpiry: false, suspected: true });
  // 끊김을 본 뒤 사용자가 다시 로그인(okAt 갱신) → 예전 끊김 기록은 무시. 마지막 정상이 오래전이면 재로그인 허용
  assert.strictEqual(judge({ okAt: T - 40 * MIN, kickedAt: T - 50 * MIN }).suspected, false);
  // 워커가 마지막 정상 이후 "다른 PC" 응답 없이 만료를 봄 → 자연 만료 (최근까지 정상이어도 재로그인 허용)
  assert.deepStrictEqual(judge({ okAt: T - 10 * MIN, expiredAt: T - 2 * MIN }), { kicked: false, naturalExpiry: true, suspected: false });
  // 앱이 "다른 PC" 응답을 받은 뒤 워커가 302를 봄 → 끊김이 우선
  assert.strictEqual(judge({ okAt: T - 10 * MIN, kickedAt: T - 9 * MIN, expiredAt: T - 2 * MIN }).suspected, true);
  // 아무 응답도 못 봤고 최근까지 정상 → 응답을 놓쳤을 수 있으므로 추정
  assert.strictEqual(judge({ okAt: T - 5 * MIN }).suspected, true);
  assert.strictEqual(judge({ okAt: T - KICK_WINDOW_MS - 1 }).suspected, false);
  // 기록이 전혀 없음(첫 실행) → 재로그인 허용
  assert.strictEqual(judge({}).suspected, false);
  // 이미 멈춘 상태는 사용자가 풀 때까지 유지
  assert.strictEqual(judge({ okAt: T - 5 * 60 * MIN, expiredAt: T - MIN, paused: true }).suspected, true);

  // 저장 상태까지 포함한 흐름: 정상 → 끊김 응답 → 자동 판단은 멈춤 → 다시 로그인(정상 확인)하면 해제
  guard.resumeSync();
  guard.markSessionOk();
  guard.markKicked();
  assert.strictEqual(await guard.canRelogin({ enabled: true, interactive: false }), false, '끊김 확인 시 자동 재로그인 금지');
  assert.strictEqual(guard.isSyncPaused(), true);
  await new Promise(r => setTimeout(r, 2));
  guard.markSessionOk();
  assert.strictEqual(guard.isSyncPaused(), false, '다시 정상 확인되면 멈춤 해제');
  // 보호 기능을 끈 경우: 항상 재로그인 허용 + 멈춤 해제
  guard.markKicked();
  assert.strictEqual(await guard.canRelogin({ enabled: false, interactive: false }), true);
  assert.strictEqual(guard.isSyncPaused(), false);

  console.log('  -> Test 39 Session guard PASSED');
}

// -------------------------------------------------------------
// Test 40: 본 항목 기록 상한 + 비밀번호 오류 판별
// -------------------------------------------------------------
console.log('\nTest 40: Seen-key cap & credentials error detection...');
{
  const { mergeSeenKeys } = await import('../src/hooks/useLmsSync.ts');
  const { isCredentialsError, LmsAuthCredentialsError } = await import('../src/services/lmsAuth.ts');

  // 상한(3000)을 넘으면 오래된 것부터 정리하되, 지금 목록에 있는 항목은 아무리 오래됐어도 남김(지우면 중복 알림)
  const old = Array.from({ length: 3500 }, (_, i) => `old_${i}`);
  const current = ['old_0', 'new_1', 'new_2'];
  const merged = mergeSeenKeys(old, current);
  assert.strictEqual(merged.length, 3000);
  for (const k of current) assert.ok(merged.includes(k), `현재 항목 유지: ${k}`);
  assert.ok(merged.includes('old_3499') && !merged.includes('old_1'), '오래된 기록부터 정리');
  assert.strictEqual(new Set(merged).size, merged.length, '중복 없음');
  // 상한 이내면 그대로 합침
  assert.deepStrictEqual(mergeSeenKeys(['a', 'b'], ['b', 'c']), ['a', 'b', 'c']);

  // LMS 오류 클래스, 종합정보(HsctisAuthError) 문구 모두 비밀번호 오류로 판별. 네트워크 오류는 아님
  assert.strictEqual(isCredentialsError(new LmsAuthCredentialsError()), true);
  assert.strictEqual(isCredentialsError(new Error('아이디 또는 비밀번호가 올바르지 않습니다.')), true);
  assert.strictEqual(isCredentialsError(new Error('LMS 서버에 연결할 수 없습니다. 인터넷 네트워크 연결을 확인해주세요.')), false);
  assert.strictEqual(isCredentialsError(undefined), false);

  console.log('  -> Test 40 Seen-key cap & credentials detection PASSED');
}

// -------------------------------------------------------------
// Test 41: 배포 앱 전용 정리 (디스코드 끔, PC 보호·자동 로그인 고정) + 문제 신고용 로그 기본 꺼짐
//   + 예전 기기에 남은 Gemini 설정(geminiApiKey·useGeminiSummary·sec_gemini_api_key)은 무시하고 지움
// -------------------------------------------------------------
console.log('\nTest 41: Release build policy & report log...');
{
  const dbg = await import('../src/services/debugLog.ts');
  const { isReleaseBuild, applyReleasePolicy } = await import('../src/services/buildPolicy.ts');
  await dbg.initDebugLog(); // Node에서는 네이티브 플러그인이 없어 "디버그 빌드 아님" = 배포 앱으로 동작

  assert.strictEqual(isReleaseBuild(), true);
  const cfg = applyReleasePolicy({
    userId: 'u', userPw: 'p', discordWebhookUrl: 'https://discord.com/api/webhooks/x',
    protectPcSession: false, autoLogin: false, rememberId: false, syncIntervalMinutes: 30,
  });
  assert.strictEqual(cfg.discordWebhookUrl, '', '디스코드 전송 안 함');
  assert.strictEqual(cfg.protectPcSession, true, 'PC 로그인 보호 항상 켬');
  assert.strictEqual(cfg.autoLogin, true);
  assert.strictEqual(cfg.rememberId, true);
  assert.strictEqual(cfg.userId, 'u');
  assert.strictEqual(cfg.syncIntervalMinutes, 30, '나머지 설정은 그대로');

  // Gemini 제거 하위 호환: 예전 설정 JSON·보안 저장소 키가 남아 있어도 오류 없이 무시하고 정리
  {
    const { Preferences } = await import('@capacitor/preferences');
    const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
    const { loadConfig, DEFAULT_CONFIG } = await import('../src/services/storage.ts');
    assert.ok(!('geminiApiKey' in DEFAULT_CONFIG) && !('useGeminiSummary' in DEFAULT_CONFIG), '기본 설정에 Gemini 필드 없음');
    await SecureStorage.set('sec_gemini_api_key', 'OLD-KEY');
    await Preferences.set({ key: 'hs_lms_config', value: JSON.stringify({ userId: 'legacy', geminiApiKey: 'OLD-PLAIN', useGeminiSummary: true, syncIntervalMinutes: 60 }) });
    const legacy = await loadConfig();
    assert.strictEqual(legacy.userId, 'legacy');
    assert.strictEqual(legacy.syncIntervalMinutes, 60, '나머지 설정은 그대로');
    assert.ok(!('geminiApiKey' in legacy) && !('useGeminiSummary' in legacy), '불러온 설정에 Gemini 필드가 남지 않음');
    const resaved = JSON.parse((await Preferences.get({ key: 'hs_lms_config' })).value);
    assert.ok(!('geminiApiKey' in resaved) && !('useGeminiSummary' in resaved), '저장된 설정 JSON에서도 지움');
    assert.strictEqual(await SecureStorage.get('sec_gemini_api_key'), null, '예전 Gemini 키를 보안 저장소에서 지움');
    await Preferences.remove({ key: 'hs_lms_config' });
  }

  // 문제 신고용 로그: 기본 꺼짐 → 켜면 기록, 끄면 다시 기록 안 함
  assert.strictEqual(dbg.isDebugLogEnabled(), false, '배포 앱은 기본으로 로그를 남기지 않음');
  assert.strictEqual(await dbg.setReportLogEnabled(true), true);
  dbg.debugLog('test', '신고용 로그 기록 확인');
  assert.ok((await dbg.getCombinedDebugLog()).includes('신고용 로그 기록 확인'));
  assert.strictEqual(await dbg.setReportLogEnabled(false), false);
  await dbg.clearDebugLogs();
  dbg.debugLog('test', '꺼진 뒤 기록');
  assert.ok(!(await dbg.getCombinedDebugLog()).includes('꺼진 뒤 기록'), '끈 뒤에는 기록 안 함');

  console.log('  -> Test 41 Release policy & report log PASSED');
}

// -------------------------------------------------------------
// Test 42: 기본 기능 — 새 버전 비교, 마감 알림 대상, 뒤로가기 순서·화면 기록, LMS 검색
// -------------------------------------------------------------
console.log('\nTest 42: Update check, reminders, back navigation, search...');
{
  const { compareVersions } = await import('../src/services/updateCheck.ts');
  assert.ok(compareVersions('1.3.0', '1.2.0') > 0);
  assert.ok(compareVersions('v1.10.0', '1.9.9') > 0, '두 자리 버전도 숫자로 비교');
  assert.strictEqual(compareVersions('v1.2.0', '1.2'), 0, 'v 접두사·생략된 0 무시');
  assert.ok(compareVersions('1.2.0', '1.2.1') < 0);

  // 마감 알림 대상: 미제출 과제·퀴즈 + 미수강 강의 중 마감이 남은 것 (강의 제목의 진도율은 뺌)
  const { buildReminderItems } = await import('../src/utils/lmsItems.ts');
  const now = new Date(2026, 9, 5, 12, 0).getTime();
  const iso = (d, h = 23, m = 59) => new Date(2026, 9, d, h, m).toISOString();
  const items = buildReminderItems(
    [
      { id: 'a1', courseNm: '과목A', title: '보고서', deadlineStr: '2026.10.07 23:59', deadlineDate: iso(7), isSubmitted: false },
      { id: 'a2', courseNm: '과목A', title: '제출함', deadlineStr: '', deadlineDate: iso(7), isSubmitted: true },
      { id: 'a3', courseNm: '과목B', title: '지난 과제', deadlineStr: '', deadlineDate: iso(4), isSubmitted: false },
      { id: 'q1', courseNm: '과목B', title: '[퀴즈] 1주차', deadlineStr: '', deadlineDate: iso(6), isSubmitted: false },
      { id: 'a4', courseNm: '과목C', title: '기한 없음', deadlineStr: '', deadlineDate: null, isSubmitted: false },
    ],
    [
      { id: 'l1', courseNm: '과목A', title: '3주차 강의 (45%)', periodStr: '2026.10.01 00:00 ~ 2026.10.08 23:59', isAttended: false },
      { id: 'l2', courseNm: '과목A', title: '2주차 강의 (100%)', periodStr: '2026.10.01 ~ 2026.10.08', isAttended: true },
      { id: 'l3', courseNm: '과목A', title: '1주차 강의', periodStr: '2026.09.01 ~ 2026.09.08', isAttended: false },
    ],
    now
  );
  assert.deepStrictEqual(
    items.map(i => [i.id, i.kind]),
    [['a1', 'assignment'], ['q1', 'quiz'], ['l1', 'lecture']]
  );
  assert.strictEqual(items.find(i => i.id === 'l1').title, '3주차 강의', '강의 진도율은 제목에서 뺌');
  assert.strictEqual(items.find(i => i.id === 'l1').deadlineMs, new Date(2026, 9, 8, 23, 59).getTime());

  // 화면 기록: 홈으로 가면 비움, 같은 화면은 한 번만, 이전 화면부터 거슬러 올라감
  const { nextNavHistory, resolveOpenTarget } = await import('../src/utils/navHistory.ts');
  const v = (tab, todoSub = 'assignments', academic = 'grades', classesSub = 'timetable', courseId = null, newsSub = 'notices') => ({ tab, todoSub, newsSub, academic, classesSub, courseId });
  let h = [];
  h = nextNavHistory(h, v('home'), v('todo'));
  h = nextNavHistory(h, v('todo'), v('todo', 'lectures'));
  h = nextNavHistory(h, v('todo', 'lectures'), v('academics'));
  assert.deepStrictEqual(h, [v('home'), v('todo'), v('todo', 'lectures')]);
  h = nextNavHistory(h, v('academics'), v('todo'));
  assert.deepStrictEqual(h, [v('home'), v('todo', 'lectures'), v('academics')], '할 일로 돌아오면 기록의 할 일은 빠짐');
  assert.deepStrictEqual(nextNavHistory(h, v('todo'), v('todo')), h, '같은 화면이면 그대로');
  assert.deepStrictEqual(nextNavHistory(h, v('todo'), v('home')), [], '홈 탭으로 가면 비움');
  // 수업 > 과목 → 과목 상세: 뒤로가기로 과목 목록에 돌아옴
  const courses = v('classes', 'all', 'grades', 'courses');
  const detail = v('classes', 'all', 'grades', 'courses', 'C1');
  assert.deepStrictEqual(nextNavHistory([], courses, detail), [courses], '과목 상세 아래에 과목 목록');
  // 다른 탭의 하위 상태가 달라도 같은 화면 (소식 → 할 일 하위 탭 바꿈 → 소식: 기록에 소식이 두 번 남지 않음)
  h = nextNavHistory([], v('home'), v('news'));
  h = nextNavHistory(h, v('news'), v('todo'));
  h = nextNavHistory(h, v('todo'), v('todo', 'lectures'));
  h = nextNavHistory(h, v('todo', 'lectures'), v('news', 'lectures'));
  assert.deepStrictEqual(h.map(x => x.tab), ['home', 'todo', 'todo'], '소식은 한 번만');

  // 탭 안에서 위로: 과목 상세를 닫은 뒤 뒤로가기가 그 상세를 다시 열지 않음
  const { upNavHistory, parentView, restoreView } = await import('../src/utils/navHistory.ts');
  const tt = v('classes', 'all', 'grades', 'timetable');
  assert.deepStrictEqual(parentView(detail), tt, '과목 상세의 위는 시간표');
  assert.strictEqual(parentView(tt), null, '시간표는 수업 탭의 루트');
  assert.strictEqual(parentView(v('academics', 'all', 'schedule')), null, '학사 일정은 루트');
  assert.strictEqual(parentView(v('academics', 'all', 'hub')), null, '내 학사도 루트');
  assert.deepStrictEqual(upNavHistory([v('home'), tt, courses], detail, courses), [v('home'), tt], '기록 끝의 과목 목록을 꺼냄');
  assert.deepStrictEqual(upNavHistory([v('home')], detail, courses), [v('home')], '홈을 거쳐 왔으면 기록 그대로');
  // 뒤로가기는 돌아갈 탭의 화면만 되돌리고 다른 탭이 기억하는 과목 상세는 유지
  assert.deepStrictEqual(restoreView(v('news', 'all', 'grades', 'courses', 'C1'), v('todo', 'lectures')), v('todo', 'lectures', 'grades', 'courses', 'C1'));

  // 알림·위젯 화면 지정: 새 이름과, 업데이트 전에 떠 있던 알림의 옛 이름 (docs/archive/v2-ui/ia-redesign.md 4.1)
  const rt = resolveOpenTarget;
  assert.deepStrictEqual(rt('todo:assignments', 'a1'), { view: { tab: 'todo', todoSub: 'assignments' }, item: 'assignment' });
  assert.deepStrictEqual(rt('lms:assignments', 'a1'), rt('todo:assignments', 'a1'), '옛 이름 lms:assignments');
  assert.deepStrictEqual(rt('lms:lectures', 'l1'), { view: { tab: 'todo', todoSub: 'lectures' } }, '강의는 상세를 열지 않음');
  assert.deepStrictEqual(rt('todo:assignments'), { view: { tab: 'todo', todoSub: 'assignments' } }, 'itemId 없으면 목록만');
  assert.deepStrictEqual(rt('lms:notices', 'n1'), { view: { tab: 'news', newsSub: 'notices' }, item: 'notice' });
  assert.deepStrictEqual(rt('news:notices', 'n1'), rt('lms:notices', 'n1'));
  assert.deepStrictEqual(rt('academics:schedule', 'hp_schedule_9'), { view: { tab: 'academics', academic: 'schedule' }, item: 'schedule' }, '학사일정 알림 → 학사 > 일정');
  assert.deepStrictEqual(rt('news:schedule', 'hp_schedule_9'), rt('academics:schedule', 'hp_schedule_9'), '예약돼 있는 마감 알림의 옛 이름');
  assert.deepStrictEqual(rt('academics:record'), { view: { tab: 'academics', academic: 'record' } });
  assert.deepStrictEqual(rt('academics:nope'), { view: { tab: 'academics', academic: 'schedule' } }, '모르는 학사 화면은 일정');
  assert.deepStrictEqual(rt('academics'), { view: { tab: 'academics', academic: 'schedule' } }, '하위 없으면 일정');
  assert.deepStrictEqual(rt('news:school', 'hp_274_1'), { view: { tab: 'news', newsSub: 'school' }, item: 'school' });
  assert.deepStrictEqual(rt('home', 'hp_274_1'), rt('news:school', 'hp_274_1'), '옛 홈페이지 새 글 알림(home + hp_*)');
  assert.deepStrictEqual(rt('classes:timetable'), { view: { tab: 'classes', classesSub: 'timetable', courseId: null } });
  assert.deepStrictEqual(rt('academics:graduation'), { view: { tab: 'academics', academic: 'graduation' } });
  assert.strictEqual(rt('lms:materials'), null, '자료실은 없앰');
  assert.deepStrictEqual(rt('todo'), { view: { tab: 'todo', todoSub: 'all' } }, '하위 없이 할 일 → 전체');
  assert.deepStrictEqual(rt('news'), { view: { tab: 'news', newsSub: 'all' } });
  assert.strictEqual(rt(''), null);

  // 뒤로가기: 가장 나중에 연 창 → 먼저 연 창 → 이전 화면(root) → 없으면 false(종료 안내)
  const backNav = await import('../src/services/backNav.ts');
  const calls = [];
  let rootLeft = 1;
  backNav.setRootBack(true, () => {
    if (rootLeft === 0) return false;
    rootLeft--;
    calls.push('root');
    return true;
  });
  const offSubpage = backNav.pushBackHandler(() => calls.push('subpage'));
  const offSheet = backNav.pushBackHandler(() => calls.push('sheet'));
  assert.strictEqual(backNav.canGoBack(), true);
  assert.strictEqual(backNav.handleBack(), true);
  offSheet();
  assert.strictEqual(backNav.handleBack(), true);
  offSubpage();
  assert.strictEqual(backNav.handleBack(), true);
  assert.strictEqual(backNav.handleBack(), false, '돌아갈 곳이 없으면 종료 안내');
  assert.deepStrictEqual(calls, ['sheet', 'subpage', 'root']);
  backNav.setRootBack(false, () => false);
  assert.strictEqual(backNav.canGoBack(), false, '홈에서는 네이티브가 두 번 눌러 종료');

  // LMS 검색: 띄어 쓴 낱말이 모두 제목·과목명에 있으면 일치 (대소문자·띄어쓰기 무시)
  const { matchesQuery } = await import('../src/components/LmsView.tsx');
  // 할 일 묶음: 오늘 / 7일 안 / 그 뒤·마감 없음 / 마감 지난 일(최근 순) / 끝낸 일
  {
    const { buildJobs, groupJobs } = await import('../src/components/TodoAgenda.tsx');
    const at = (d, h = 23) => new Date(2026, 11, 11 + d, h, 0).toISOString();
    const a = (id, d, isSubmitted = false) => ({ id, type: 'assignment', courseId: 'C', courseNm: '과목', title: id, deadlineStr: '', deadlineDate: d === null ? null : at(d), isSubmitted });
    const now = new Date(2026, 11, 11, 9).getTime();
    const g = groupJobs(buildJobs([a('week', 6), a('past2', -5), a('later', 7), a('none', null), a('today', 0), a('tomorrow', 1), a('past1', -1), a('done', -2, true)], [], now), now);
    assert.deepStrictEqual(Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.map(j => j.id)])), {
      today: ['today'], week: ['tomorrow', 'week'], later: ['later', 'none'], overdue: ['past1', 'past2'], done: ['done'],
    });
  }
  const it = { title: 'Python 프로그래밍 과제 2', courseNm: '컴퓨터 개론' };
  assert.ok(matchesQuery(it, 'python 과제'));
  assert.ok(matchesQuery(it, '컴퓨터개론'), '과목명 띄어쓰기 무시');
  assert.ok(matchesQuery(it, '과제 컴퓨터'), '제목과 과목명에 나뉘어 있어도 일치');
  assert.ok(matchesQuery(it, '  '), '빈 검색어는 모두 일치');
  assert.ok(!matchesQuery(it, '과제 자바'), '낱말 하나라도 없으면 불일치');

  console.log('  -> Test 42 Basic features PASSED');
}

// -------------------------------------------------------------
// Test 43: HSCTIS 조회는 /cs/init 없이 1회 요청, 실패 코드일 때만 메뉴 초기화 후 1회 재시도
// -------------------------------------------------------------
console.log('\nTest 43: HSCTIS service calls skip /cs/init (fallback on error)...');
{
  const { HsctisScraperService } = await import('../src/services/hsctisScraper.js');
  const { NexacroClient } = await import('../src/services/nexacroClient.js');
  const origPost = NexacroClient.postService;
  const origInit = NexacroClient.initMenu;
  const log = [];
  try {
    NexacroClient.initMenu = async (menuCd, force) => { log.push(`init:${menuCd}:${force}`); };
    // 정상: init 없이 서비스당 1회
    NexacroClient.postService = async (svc) => {
      log.push(`post:${svc}`);
      return { parameters: {}, datasets: {}, errorCode: '0', errorMsg: '' };
    };
    await HsctisScraperService.getAllAcademicData('202400001');
    assert.deepStrictEqual(log.filter(l => l.startsWith('init')), [], '정상 응답이면 /cs/init을 보내지 않음');
    assert.deepStrictEqual(log.filter(l => l.startsWith('post')).sort(),
      // 성적·시간표·졸업·채플 + 학사 하위 화면용(신청 기간 /cs/main, 장학, 등록금 조회 기간, 당해학기 성적, 학적, 휴학, 복학)
      ['post:/cs/main', 'post:ue61_0261006', 'post:ul72_0272013', 'post:ul72_0272017', 'post:um72_0272001', 'post:um72_0272004', 'post:um72_0272005',
        'post:ur61_0261002', 'post:us99_0299001', 'post:us99_0299006', 'post:us99_0299008']);

    // 실패 코드: 해당 메뉴만 초기화하고 1회만 재시도
    log.length = 0;
    let n = 0;
    NexacroClient.postService = async (svc) => {
      log.push(`post:${svc}`);
      n++;
      return n === 1
        ? { parameters: {}, datasets: {}, errorCode: '-2', errorMsg: '세션과 무관한 오류' }
        : { parameters: {}, datasets: {}, errorCode: '0', errorMsg: '' };
    };
    await HsctisScraperService.getTimetable('202400001');
    assert.deepStrictEqual(log, ['post:ul72_0272017', 'init:2430:true', 'post:ul72_0272017']);

    // 세션 만료 판별: 로그인 페이지(HTML)·sso_login 이동은 만료, 정상 XML/SSV는 아님
    const nx = await import('../src/services/nexacroClient.js');
    assert.ok(nx.isSessionExpiredResponse('<!DOCTYPE html><html><script>location.href="/html/main/sso_login.html"</script></html>'));
    assert.ok(nx.isSessionExpiredResponse('', 'https://hsctis.hs.ac.kr/html/main/sso_login.html'));
    assert.ok(!nx.isSessionExpiredResponse('<?xml version="1.0"?><Root><Parameters><Parameter id="ErrorCode">0</Parameter></Parameters><Dataset id="output1"></Dataset></Root>'));
    assert.ok(!nx.isSessionExpiredResponse('SSV:utf-8\x1eErrorCode=0\x1e'));
    assert.ok(nx.isSessionErrorCode('-8') && nx.isSessionErrorCode('SESSION_EXPIRED') && !nx.isSessionErrorCode('-2'));

    // 세션 오류 코드면 /cs/init 재시도 없이 세션 오류를 던짐
    log.length = 0;
    NexacroClient.postService = async (svc) => {
      log.push(`post:${svc}`);
      return { parameters: {}, datasets: {}, errorCode: 'SESSION_EXPIRED', errorMsg: '' };
    };
    await assert.rejects(HsctisScraperService.getTimetable('202400001'), e => HsctisScraperService.isSessionError(e));
    assert.deepStrictEqual(log, ['post:ul72_0272017'], '세션 만료면 메뉴 초기화로 재시도하지 않음');
  } finally {
    NexacroClient.postService = origPost;
    NexacroClient.initMenu = origInit;
  }
  console.log('  -> Test 43 HSCTIS no-init calls PASSED');
}

// -------------------------------------------------------------
// Test 44: 학사 동기화는 세션을 재사용(SSO 재로그인 없음)하고, 만료가 확인될 때만 다시 로그인해 1회 재시도
// -------------------------------------------------------------
console.log('\nTest 44: Academic sync reuses HSCTIS session, re-login only on expiry...');
{
  const { HsctisScraperService } = await import('../src/services/hsctisScraper.js');
  const { NexacroClient } = await import('../src/services/nexacroClient.js');
  const { HsctisAuthService } = await import('../src/services/hsctisAuth.js');
  const origPost = NexacroClient.postService;
  const origLogin = HsctisAuthService.login;
  const logins = [];
  let posts = 0;
  try {
    HsctisAuthService.login = async (_id, _pw, force = false) => { logins.push(force); return true; };

    // 세션이 살아 있으면 강제 로그인 없이 조회 11건 (성적·시간표·졸업진단·채플 + 학사 하위 화면용 7건)
    NexacroClient.postService = async () => { posts++; return { parameters: {}, datasets: {}, errorCode: '0', errorMsg: '' }; };
    await HsctisScraperService.syncAcademic('202400001', 'pw');
    assert.deepStrictEqual(logins, [false], '세션 재사용: force 로그인 없음');
    assert.strictEqual(posts, 11, '성적·시간표·졸업진단·채플 + 부가 7건');

    // 첫 조회가 로그인 페이지(만료)면 강제 로그인 후 한 번만 재시도
    logins.length = 0; posts = 0;
    let expired = true;
    NexacroClient.postService = async () => {
      posts++;
      return expired
        ? { parameters: {}, datasets: {}, errorCode: 'SESSION_EXPIRED', errorMsg: '' }
        : { parameters: {}, datasets: {}, errorCode: '0', errorMsg: '' };
    };
    HsctisAuthService.login = async (_id, _pw, force = false) => { logins.push(force); if (force) expired = false; return true; };
    await HsctisScraperService.syncAcademic('202400001', 'pw');
    assert.deepStrictEqual(logins, [false, true], '만료 확인 뒤에만 SSO 재로그인');
    assert.strictEqual(posts, 19, '만료 8건(한 번에 보낸 만큼, 나머지는 보내지 않음) + 재시도 11건');

    // 재로그인 뒤에도 만료면 무한 반복하지 않고 오류
    logins.length = 0;
    expired = true;
    HsctisAuthService.login = async (_id, _pw, force = false) => { logins.push(force); return true; };
    await assert.rejects(HsctisScraperService.syncAcademic('202400001', 'pw'), e => HsctisScraperService.isSessionError(e));
    assert.deepStrictEqual(logins, [false, true]);
  } finally {
    NexacroClient.postService = origPost;
    HsctisAuthService.login = origLogin;
  }
  console.log('  -> Test 44 Academic session reuse PASSED');
}

// -------------------------------------------------------------
// Test 45: 채플 좌석 (ul72_0272013, 메뉴 1474) 요청·파싱
// -------------------------------------------------------------
console.log('\nTest 45: Chapel seat request & parsing...');
{
  const { HsctisScraperService } = await import('../src/services/hsctisScraper.js');
  const { NexacroClient, parseDatasets } = await import('../src/services/nexacroClient.js');
  const origPost = NexacroClient.postService;
  // 실제 응답 형식(XML, output1=수강 여부, output2=좌석)을 본뜬 샘플 (값은 가짜)
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Root xmlns="http://www.nexacroplatform.com/platform/dataset">
<Parameters><Parameter id="ErrorCode" type="int">0</Parameter><Parameter id="ErrorMsg" type="string">정상</Parameter></Parameters>
<Dataset id="output1"><ColumnInfo><Column id="CNT" type="string" size="256"/></ColumnInfo><Rows><Row><Col id="CNT">1</Col></Row></Rows></Dataset>
<Dataset id="output2"><ColumnInfo><Column id="SHYR" type="string" size="256"/><Column id="SMST_GBCD" type="string" size="256"/><Column id="SEAT_CD" type="string" size="256"/><Column id="SEAT_NM" type="string" size="256"/><Column id="FLOOR" type="string" size="256"/><Column id="COURSE_NM" type="string" size="256"/><Column id="CLAS" type="string" size="256"/><Column id="LESS_DYWEK_GBNM" type="string" size="256"/><Column id="TEHIN_GBNM" type="string" size="256"/><Column id="NOTE" type="string" size="256"/></ColumnInfo>
<Rows><Row><Col id="SHYR">2026</Col><Col id="SMST_GBCD">2</Col><Col id="SEAT_CD">B12</Col><Col id="SEAT_NM">B-12</Col><Col id="FLOOR">2층</Col><Col id="COURSE_NM">채플</Col><Col id="CLAS">03</Col><Col id="LESS_DYWEK_GBNM">수</Col><Col id="TEHIN_GBNM">재학</Col><Col id="NOTE"></Col></Row></Rows></Dataset>
</Root>`;
  try {
    let sent = null;
    NexacroClient.postService = async (svc, opts) => { sent = { svc, vars: opts.variables }; return parseDatasets(xml); };
    const info = await HsctisScraperService.getChapelSeat('2026', '2');
    assert.strictEqual(sent.svc, 'ul72_0272013');
    assert.strictEqual(sent.vars.SYSTEM_MENU_CD, '1474');
    assert.strictEqual(sent.vars.crypto_SHYR, Buffer.from('2026').toString('base64'));
    assert.strictEqual(sent.vars.crypto_SMST_GBCD, Buffer.from('2').toString('base64'));
    assert.ok(!('crypto_STD_NO' in sent.vars), '학번은 보내지 않음(세션 기준)');
    assert.deepStrictEqual(JSON.parse(sent.vars.TRANS_INFO).map(t => t.id), ['selectAtnlc', 'select'], '한 요청으로 묶음');
    assert.strictEqual(info.enrolled, true);
    assert.strictEqual(info.seats.length, 1);
    assert.deepStrictEqual(
      { seat: info.seats[0].seatName, floor: info.seats[0].floor, day: info.seats[0].dayOfWeek, cls: info.seats[0].classNo },
      { seat: 'B-12', floor: '2층', day: '수', cls: '03' }
    );

    // 미수강: CNT 0, 좌석 없음
    const none = HsctisScraperService.parseChapelData(
      { parameters: {}, datasets: { output1: [{ CNT: '0' }], output2: [] }, errorCode: '0', errorMsg: '' }, '2026', '2');
    assert.deepStrictEqual(none, { year: '2026', semester: '2', enrolled: false, seats: [] });

    // 채플 조회가 실패해도 나머지 학사 데이터는 갱신
    NexacroClient.postService = async (svc) => {
      if (svc === 'ul72_0272013') throw new Error('network');
      return { parameters: {}, datasets: {}, errorCode: '0', errorMsg: '' };
    };
    const data = await HsctisScraperService.getAllAcademicData('202400001').catch(e => e);
    // 다른 조회도 빈 데이터라 '전부 실패' 오류가 날 수 있으나, 채플 실패가 세션 오류로 오인되지는 않아야 함
    assert.ok(!HsctisScraperService.isSessionError(data));
  } finally {
    NexacroClient.postService = origPost;
  }
  console.log('  -> Test 45 Chapel seat PASSED');
}

// -------------------------------------------------------------
// Test 46: 홈페이지 학사일정·게시판 공지 해석, 요청 간격, 새 글 판단, 학사일정 마감 알림
// -------------------------------------------------------------
console.log('\nTest 46: Homepage schedule & board notices...');
{
  const hp = await import('../src/services/homepageScraper.ts');
  const { buildScheduleReminderItems } = await import('../src/utils/lmsItems.ts');
  const { HttpClient } = await import('../src/services/httpClient.js');

  // yearSchdul 응답 형식 (실제 구조, 값은 일부)
  const yearHtml = (year) => `<input type="hidden" name="year" id="year" value='${year}'/>
  <div id="timeTableList" class="listDay yearSchdul yearList"><ul>
  <li><h3> 1월</h3><dl>
    <dt> <span class=""> 01-01 (목) </span> </dt>
    <dd> <a href="#" onclick="javascript:set_layer('2860', 'kor', '101');" class="onDate"> 신정 </a> </dd>
    <dt> <span class=""> 01-06 (화) ~ 01-08 (목) </span> </dt>
    <dd> <a href="#" onclick="javascript:set_layer('2861', 'kor', '101');" class="onDate"> 복학,휴학기간 </a> </dd>
  </dl></li>
  <li><h3> 12월</h3><dl>
    <dt> <span class=""> 12-22 (화) ~ 01-12 (화) </span> </dt>
    <dd> <a href="#" onclick="javascript:set_layer('2900', 'kor', '101');" class="onDate"> 겨울 계절학기 수강신청 &amp; 등록기간 </a> </dd>
  </dl></li></ul></div>`;
  const ev = hp.parseYearSchedule(yearHtml(2026), 2026);
  assert.strictEqual(ev.length, 3);
  assert.deepStrictEqual(ev[0], { id: '2860', title: '신정', startDate: '2026-01-01', endDate: '2026-01-01', rawDate: '01-01 (목)' });
  assert.deepStrictEqual([ev[1].startDate, ev[1].endDate, ev[1].title], ['2026-01-06', '2026-01-08', '복학,휴학기간']);
  // 종료 월이 작으면 다음 해
  assert.deepStrictEqual([ev[2].startDate, ev[2].endDate], ['2026-12-22', '2027-01-12']);
  assert.strictEqual(ev[2].title, '겨울 계절학기 수강신청 & 등록기간');
  assert.deepStrictEqual(hp.parseYearSchedule('<html>오류</html>', 2026), []);

  // artclList 응답 형식: 고정 공지(_artclNotice) + 일반 글
  const row = (no, title, { pinned = false, date = '2026.11.17' } = {}) => `<tr class="${pinned ? 'headline ' : ''}">
    <td class="_artclTdNum">${pinned ? '<span class="_artclNotice _artclNnotice">일반공지</span>' : '1615'}</td>
    <td class="_artclTdTitle"> <a href="/bbs/kor/274/${no}/artclView.do?layout=unknown" onclick="jf_viewArtcl('kor', '274', '${no}')" class="artclLinkView">
      ${pinned ? '[ 일반공지 ] ' : ''}<strong>${title}</strong> <span class="newArtcl">새글</span> </a> </td>
    <td class="_artclTdWriter"> 홍길동 </td> <td class="_artclTdRdate">${date}</td> <td class="_artclTdAccess"> 706 </td> </tr>`;
  const listHtml = (rows) => `<table><thead><tr><th>번호</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  const list = hp.parseBoardList(listHtml([row('330025', '[수업] 공결 신청 안내', { pinned: true, date: '2026.08.26' }), row('338555', '[계절학기] 개설 &amp; 폐강 안내'), row('338531', '분납 안내')]), '274');
  assert.strictEqual(list.length, 3);
  assert.deepStrictEqual(list[0], {
    boardId: '274', artclNo: '330025', title: '[수업] 공결 신청 안내', author: '홍길동', dateStr: '2026.08.26', pinned: true,
    url: 'https://www.hs.ac.kr/kor/4956/subview.do?enc=Zm5jdDF8QEB8JTJGYmJzJTJGa29yJTJGMjc0JTJGMzMwMDI1JTJGYXJ0Y2xWaWV3LmRvJTNG',
  });
  assert.strictEqual(list[1].title, '[계절학기] 개설 & 폐강 안내');
  assert.ok(!list[1].pinned && !list[1].url.includes('layout'));
  // 열 주소: 홈페이지 목록에서 누를 때 서버가 보내는 반응형 화면과 같아야 함 (2026-11 artclView.do?layout=unknown의 302 Location)
  assert.strictEqual(
    hp.noticeViewUrl({ boardId: '24', artclNo: '338704' }),
    'https://www.hs.ac.kr/kor/4953/subview.do?enc=Zm5jdDF8QEB8JTJGYmJzJTJGa29yJTJGMjQlMkYzMzg3MDQlMkZhcnRjbFZpZXcuZG8lM0Y%3D'
  );
  // 모르는 게시판은 서버가 알맞은 화면으로 보내도록
  assert.strictEqual(hp.noticeViewUrl({ boardId: '999', artclNo: '1' }), 'https://www.hs.ac.kr/bbs/kor/999/1/artclView.do?layout=unknown');
  assert.deepStrictEqual(hp.parseBoardList('<html></html>', '274'), []);

  // 새 글 판단: 기록이 없으면 알리지 않고, 이전 최대 번호보다 큰 글만
  assert.deepStrictEqual(hp.findNewNotices(list, undefined), []);
  assert.deepStrictEqual(hp.findNewNotices(list, 338531).map(n => n.artclNo), ['338555']);
  assert.deepStrictEqual(hp.findNewNotices(list, 338555), []);

  // 11~12월엔 다음 해 일정도
  assert.deepStrictEqual(hp.scheduleYears(new Date(2026, 5, 1)), [2026]);
  assert.deepStrictEqual(hp.scheduleYears(new Date(2026, 10, 26)), [2026, 2027]);

  // syncHomepage: 요청 간격, 새 글, 실패 시 이전 데이터 유지
  const origGet = HttpClient.get;
  const calls = [];
  let boardRows = { '274': [row('338531', '분납 안내')], '275': [row('338000', '장학 안내')] };
  let failBoards = false;
  HttpClient.get = async (opts) => {
    calls.push(opts.url.replace('https://www.hs.ac.kr', '') + (opts.params?.year ? `?year=${opts.params.year}` : ''));
    if (opts.url.includes('yearSchdul')) return { status: 200, data: yearHtml(Number(opts.params.year)), headers: {}, url: opts.url };
    const id = opts.url.match(/bbs\/kor\/(\d+)\//)[1];
    if (failBoards) throw new Error('network');
    assert.deepStrictEqual(opts.params, { page: '1', row: '5' });
    return { status: 200, data: listHtml(boardRows[id] || [row('100', '기타')]), headers: {}, url: opts.url };
  };
  try {
    const t0 = new Date(2026, 10, 26, 10, 0);
    const r1 = await hp.syncHomepage(undefined, t0);
    assert.ok(r1.changed);
    assert.strictEqual(calls.length, 2 + 5); // 2026·2027 학사일정 + 게시판 5개
    assert.deepStrictEqual(Object.keys(r1.data.schedules).sort(), ['2026', '2027']);
    assert.deepStrictEqual(r1.newNotices, []); // 첫 동기화는 기준만 잡음
    assert.strictEqual(r1.data.lastSeenArtclNo['274'], 338531);

    // 1시간 뒤: 둘 다 기한 전 → 요청 없음
    calls.length = 0;
    const r2 = await hp.syncHomepage(r1.data, new Date(t0.getTime() + 60 * 60 * 1000));
    assert.strictEqual(calls.length, 0);
    assert.ok(!r2.changed);

    // 3시간 뒤: 공지만 다시. 새 글은 게시판 구분 없이 모두 돌려주고, 알릴지는 게시판별 설정(schoolBoardAlerts)으로 호출한 쪽이 거름
    boardRows = { '274': [row('338555', '새 학사 글'), row('338531', '분납 안내')], '275': [row('338000', '장학 안내')], '24': [row('999999', '일반 새 글')] };
    const r3 = await hp.syncHomepage(r1.data, new Date(t0.getTime() + 3 * 60 * 60 * 1000));
    assert.strictEqual(calls.length, 5);
    assert.ok(calls.every(c => c.includes('artclList')));
    assert.deepStrictEqual(r3.newNotices.map(n => n.artclNo), ['999999', '338555']);
    assert.strictEqual(r3.data.lastSeenArtclNo['274'], 338555);

    // 게시판 요청이 모두 실패하면 이전 공지·시각 유지
    calls.length = 0;
    failBoards = true;
    const r4 = await hp.syncHomepage(r3.data, new Date(t0.getTime() + 6 * 60 * 60 * 1000));
    assert.ok(!r4.changed);
    assert.strictEqual(r4.data.notices['274'].length, 2);
    assert.strictEqual(r4.data.noticesFetchedAt, r3.data.noticesFetchedAt);

    // force는 간격 무시
    failBoards = false;
    calls.length = 0;
    await hp.syncHomepage(r3.data, new Date(t0.getTime() + 3 * 60 * 60 * 1000 + 1000), true);
    assert.strictEqual(calls.length, 7);
  } finally {
    HttpClient.get = origGet;
  }

  // 학사일정 마감 알림: 신청·등록·납부·기간 일정만, 종료일 18:00, 지난 일정 제외
  const data = { schedules: { '2026': ev }, notices: {}, lastSeenArtclNo: {} };
  const now = new Date(2026, 0, 7, 9, 0).getTime();
  const items = buildScheduleReminderItems(data, now);
  assert.deepStrictEqual(items.map(i => i.id), ['hp_schedule_2861', 'hp_schedule_2900']); // 신정 제외
  assert.strictEqual(items[0].kind, 'schedule');
  assert.strictEqual(items[0].deadlineMs, new Date(2026, 0, 8, 18, 0).getTime());
  assert.strictEqual(items[0].deadlineStr, '01-06 (화) ~ 01-08 (목)');
  assert.deepStrictEqual(buildScheduleReminderItems(data, new Date(2026, 0, 8, 18, 0).getTime()).map(i => i.id), ['hp_schedule_2900']);
  assert.deepStrictEqual(buildScheduleReminderItems(undefined, now), []);
  console.log('  -> Test 46 Homepage schedule & notices PASSED');
}

// -------------------------------------------------------------
// Test 47: 종합정보 신청·조회 기간 (cs.main selectSchedule) 해석·알림 판단 — 앱 동기화에는 아직 연결 안 함
// -------------------------------------------------------------
console.log('\nTest 47: HSCTIS application periods...');
{
  const ap = await import('../src/utils/applicationPeriods.ts');
  const { HsctisScraperService } = await import('../src/services/hsctisScraper.js');
  const { NexacroClient, parseDatasets } = await import('../src/services/nexacroClient.js');

  // 2026-11-26 실제 응답에서 고른 행 (지난 학기, 상시, 종료일 오타, 대학원·교수, 학기 전체 기간 포함)
  const R = (YEAR, SMST, SCHE_GBCD, SCHE_GBNM, FRDT, TODT, WORK_GB, SCHE_MENU_CD = '') => ({ YEAR, SMST, SCHE_GBCD, SCHE_GBNM, FRDT, TODT, WORK_GB, SCHE_MENU_CD });
  const rows = [
    R('2018', '1', '0151', '[학부생서비스] 등록금납부결과기간(학부)', '20200101', '22031231', 'IS', '868'),
    R('2026', '2', '0215', '[] 특화전공신청기간', '20261126', '20261204', ''),
    R('2026', '2', '0066', '[학부생서비스] 강의평가(기말)', '20261202', '20261223', 'IS', '181'),
    R('2026', '2', '0218', '[학부생서비스] SW중심대학-포인트장학신청기간', '20261204', '20261211', 'IS', '278'),
    R('2026', '2', '0040', '[학부생서비스] 성적이의신청(학부)', '20261224', '20261228', 'IS', '306'),
    R('2026', '2', '0206', '[대학원생서비스] 성적이의신청(대학원)', '20261224', '20261228', 'IG'),
    R('2026', '2', '0047', '[교수서비스] 성적입력(학부)', '20261215', '20261223', 'IP', '306'),
    R('2026', '2', '0204', '[학부생서비스] 포인트장학신청기간', '20261226', '20260102', 'IS', '278'),
    R('2026', '2', '0091', '[학부생서비스] 복수전공결과조회기간', '20261117', '20261130', 'IS', '142'),
    R('2026', '2', '0116', '[학부생서비스] 휴학결과조회기간', '20260901', '20270228', 'IS', '142'),
    R('2026', '2', '0013', '[학적] 개강일', '20260901', '20270228', 'US', '142'),
    R('2026', '1', '0040', '[학부생서비스] 성적이의신청(학부)', '20260620', '20260624', 'IS', '306'),
    R('2026', '2', '0214', '[학부생서비스] 성적이의신청결과조회기간', '20261224', '20261229', 'IS', '306'),
    R('2026', '2', '0230', '[] 학부-강의평가총괄표(하위10%공개)', '20261230', '20260106', ''),
  ];
  const result = { parameters: {}, datasets: { output1: rows }, errorCode: '0', errorMsg: '' };
  const periods = ap.parseApplicationPeriods(result);
  assert.strictEqual(periods.length, rows.length);
  const by = (code, y = '2026', s = '2') => periods.find(p => p.code === code && p.year === y && p.semester === s);
  assert.deepStrictEqual(by('0215'), {
    id: '0215_2026_2_20261126', code: '0215', name: '특화전공신청기간', group: '', target: '', year: '2026', semester: '2',
    startDate: '2026-11-26', endDate: '2026-12-04', menuCd: '', always: false, endDateFixed: false,
  });
  assert.strictEqual(by('0151', '2018', '1').always, true);
  assert.strictEqual(by('0066').group, '학부생서비스');
  // 종료일 오타: 20261226 ~ 20260102 → 2027-01-02
  assert.deepStrictEqual([by('0204').endDate, by('0204').endDateFixed], ['2027-01-02', true]);
  assert.deepStrictEqual(ap.fixEndDate('20261223', '20260112'), { endDate: '20270112', fixed: true });
  assert.deepStrictEqual(ap.fixEndDate('20260301', '20261231'), { endDate: '20261231', fixed: false });

  // 학부생 대상만: 대학원(IG)·교수(IP)·학사 기준일(US) 제외
  const student = ap.filterStudentPeriods(periods).map(p => p.code + '_' + p.semester);
  assert.ok(!student.includes('0206_2') && !student.includes('0047_2') && !student.includes('0013_2'));
  assert.ok(student.includes('0215_2'), '대상이 빈칸인 학생 일정은 포함');
  assert.ok(!student.includes('0230_2'), '대상이 빈칸이어도 교수·행정용(학부-…총괄표)은 제외');

  // 마감 알림 (2026-11-26 09:00 기준): 신청·이의·평가·납부, 60일 이하, 마감 전, 상시·학기 전체 기간 제외
  const now = new Date(2026, 10, 26, 9, 0).getTime();
  const items = ap.buildPeriodReminderItems(periods, now);
  assert.deepStrictEqual(items.map(i => i.title), [
    '특화전공신청기간', 'SW중심대학-포인트장학신청기간', '강의평가(기말)', '성적이의신청(학부)', '포인트장학신청기간',
  ]);
  assert.strictEqual(items[0].kind, 'schedule');
  assert.strictEqual(items[0].id, 'hs_period_0215_2026_2_20261126');
  assert.strictEqual(items[0].deadlineMs, new Date(2026, 11, 4, 18, 0).getTime());
  assert.strictEqual(items[0].deadlineStr, '11.26 ~ 12.04');
  // 홈페이지 학사일정과 같은 날 끝나는 비슷한 일정은 빼기
  const hpEvents = [{ id: '1', title: '성적조회·이의신청 및 정정기간', startDate: '2026-12-24', endDate: '2026-12-28', rawDate: '' }];
  assert.ok(!ap.buildPeriodReminderItems(periods, now, hpEvents).some(i => i.title === '성적이의신청(학부)'));
  assert.ok(ap.duplicatesHomepageEvent(by('0040'), hpEvents));
  assert.ok(!ap.duplicatesHomepageEvent(by('0066'), [{ ...hpEvents[0], endDate: '2026-12-23' , title: '기말고사기간' }]));
  assert.deepStrictEqual(ap.buildPeriodReminderItems(undefined, now), []);

  // 시작 알림: 오늘 열려 있는 것 중 안 알린 것만 (복수전공결과조회·특화전공신청), 학기 전체 휴학결과조회 제외
  const opened = ap.findNewlyOpenedPeriods(periods, [], now).map(p => p.name);
  assert.deepStrictEqual(opened.sort(), ['복수전공결과조회기간', '특화전공신청기간']);
  assert.deepStrictEqual(ap.findNewlyOpenedPeriods(periods, ['0215_2026_2_20261126', '0091_2026_2_20261117'], now), []);
  assert.deepStrictEqual(ap.findNewlyOpenedPeriods(periods, [], new Date(2026, 11, 2, 9).getTime()).map(p => p.name).sort(),
    ['강의평가(기말)', '특화전공신청기간']);

  // 조회 요청: /cs/main 한 번, XML 응답 해석, 세션 오류는 HsctisSessionError
  const origPost = NexacroClient.postService;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Root xmlns="http://www.nexacroplatform.com/platform/dataset">
<Parameters><Parameter id="ErrorCode" type="int">0</Parameter><Parameter id="ErrorMsg" type="string">정상</Parameter></Parameters>
<Dataset id="ds_schedule"><ColumnInfo><Column id="YEAR" type="string" size="256"/><Column id="SMST" type="string" size="256"/><Column id="SCHE_GBCD" type="string" size="256"/><Column id="SCHE_GBNM" type="string" size="256"/><Column id="FRDT" type="string" size="256"/><Column id="TODT" type="string" size="256"/><Column id="WORK_GB" type="string" size="256"/><Column id="SCHE_MENU_CD" type="string" size="256"/></ColumnInfo>
<Rows><Row><Col id="YEAR">2026</Col><Col id="SMST">2</Col><Col id="SCHE_GBCD">0066</Col><Col id="SCHE_GBNM">[학부생서비스] 강의평가(기말)</Col><Col id="FRDT">20261202</Col><Col id="TODT">20261223</Col><Col id="WORK_GB">IS</Col><Col id="SCHE_MENU_CD">181</Col></Row></Rows></Dataset>
</Root>`;
  try {
    let sent = null;
    NexacroClient.postService = async (svc, opts) => { sent = { svc, vars: opts.variables }; return parseDatasets(xml); };
    const live = await HsctisScraperService.getApplicationPeriods();
    assert.strictEqual(sent.svc, '/cs/main');
    assert.deepStrictEqual(JSON.parse(sent.vars.TRANS_INFO).map(t => t.sqlId), ['kr.co.codefarm.svcm.cs.main.selectSchedule']);
    assert.deepStrictEqual(live.map(p => [p.name, p.startDate, p.endDate]), [['강의평가(기말)', '2026-12-02', '2026-12-23']]);

    NexacroClient.postService = async () => ({ parameters: {}, datasets: {}, errorCode: 'SESSION_EXPIRED', errorMsg: '' });
    const err = await HsctisScraperService.getApplicationPeriods().catch(e => e);
    assert.ok(HsctisScraperService.isSessionError(err));
    NexacroClient.postService = async () => ({ parameters: {}, datasets: {}, errorCode: '-1', errorMsg: 'x' });
    const err2 = await HsctisScraperService.getApplicationPeriods().catch(e => e);
    assert.ok(err2 instanceof Error && !HsctisScraperService.isSessionError(err2));

    // 학사 동기화에서 함께 부름 (화면 개편 4단계: 소식 > 일정, 학사 하위 화면). 실패해도 나머지 학사 데이터는 갱신
    const calls = [];
    NexacroClient.postService = async (svc) => {
      calls.push(svc);
      if (svc === '/cs/main') throw new Error('network');
      return { parameters: {}, datasets: {}, errorCode: '0', errorMsg: '' };
    };
    const synced = await HsctisScraperService.getAllAcademicData('202400001').catch(e => e);
    assert.ok(calls.includes('/cs/main'), '학사 동기화에서 신청 기간도 조회');
    assert.ok(!HsctisScraperService.isSessionError(synced), '신청 기간 실패는 세션 오류가 아님');
  } finally {
    NexacroClient.postService = origPost;
  }
  console.log('  -> Test 47 Application periods PASSED');
}

// -------------------------------------------------------------
// Test 48: 등록금 납부 결과(1919)·장학 수혜 내역(2066) 요청·해석 (학사 동기화에서 함께 조회)
// -------------------------------------------------------------
console.log('\nTest 48: Tuition payments & scholarships...');
{
  const { HsctisScraperService } = await import('../src/services/hsctisScraper.js');
  const { NexacroClient } = await import('../src/services/nexacroClient.js');
  const { HsctisAuthService } = await import('../src/services/hsctisAuth.js');
  const origPost = NexacroClient.postService;
  const ok = (datasets) => ({ parameters: {}, datasets, errorCode: '0', errorMsg: '' });
  const b64 = (v) => Buffer.from(v).toString('base64');
  try {
    // 조회 기간: select_dt → DT_YN 1 이면 select
    const sent = [];
    NexacroClient.postService = async (svc, opts) => {
      const ti = JSON.parse(opts.variables.TRANS_INFO);
      sent.push({ svc, id: ti[0].id, vars: opts.variables });
      if (ti[0].id === 'select_dt') return ok({ output1: [{ DT_YN: '1' }] });
      return ok({ output1: [
        { REGI_YEAR: '2026', REGI_SMST_GBCD: '1', REGI_KN_GBCD: '1', REGI_GRADE_GBCD: '2', STD_NO: '202400001', STD_NM: '홍길동', SBJT_NM: '학과',
          SUM_ETRNCF: '0', SUM_TUTF: '3,500,000', STD_ASSC_AMT: '20000', GNR_STD_ASSC_AMT: '15000', OT_AMT: '0', DONGMOON_AMT: '5000',
          SCGR_SCHLSHIP_AMT: '700000', SUBR_SCHLSHIP_AMT: '300000', SUM_SCHLSHIP_AMT: '1000000.0', SUM_FREE_AMT: '0', REGI_AMT: '3540000', PMNT_AMT: '2540000', PMNT_DT: '20260215' },
        { REGI_YEAR: '2026', REGI_SMST_GBCD: '2', STD_NO: '202400001', STD_NM: '홍길동', SBJT_NM: '학과', SUM_TUTF: '3500000', SUM_SCHLSHIP_AMT: '0', PMNT_AMT: '3500000', PMNT_DT: '' },
      ] });
    };
    // 학번은 종합정보 로그인이 준 값이 먼저 → 앞 테스트에서 남은 값을 비우고 넘긴 값으로 확인
    const { LmsAuthService } = await import('../src/services/lmsAuth.js');
    const origStudentNo = HsctisAuthService.getStudentNo;
    const origLmsNo = LmsAuthService.getUserNo;
    HsctisAuthService.getStudentNo = () => '';
    LmsAuthService.getUserNo = () => '';
    const info = await HsctisScraperService.getTuitionPayments('202400001').finally(() => {
      HsctisAuthService.getStudentNo = origStudentNo;
      LmsAuthService.getUserNo = origLmsNo;
    });
    assert.deepStrictEqual(sent.map(x => [x.svc, x.id, x.vars.SYSTEM_MENU_CD]), [
      ['ur61_0261002', 'select_dt', '1919'], ['ur61_0261002', 'select', '1919'],
    ]);
    const v = sent[1].vars;
    assert.strictEqual(v.crypto_STD_NO, b64('202400001'));
    assert.strictEqual(v.crypto_SBJT_CD, b64('000001'));
    assert.strictEqual(v.crypto_AUTH_APPL_YN, b64('0'));
    assert.strictEqual(v.crypto_ORGN_GBCD, b64('30'), '소속구분이 비면 0행이 옴');
    assert.strictEqual(info.available, true);
    // 최신 학기 먼저, 필요한 열만 (이름·학번 없음)
    const zero = { regiKindCode: '', gradeCode: '', entranceFee: 0, deptFee: 0, studentUnionFee: 0, orientationFee: 0, alumniFee: 0,
      innerScholarship: 0, outerScholarship: 0, freeAmount: 0, registrationAmount: 0 };
    assert.deepStrictEqual(info.payments, [
      { ...zero, year: '2026', semester: '2', paidDate: '', tuition: 3500000, scholarship: 0, paid: 3500000 },
      { year: '2026', semester: '1', paidDate: '2026-02-15', regiKindCode: '1', gradeCode: '2', entranceFee: 0, tuition: 3500000,
        deptFee: 20000, studentUnionFee: 15000, orientationFee: 0, alumniFee: 5000, innerScholarship: 700000, outerScholarship: 300000,
        scholarship: 1000000, freeAmount: 0, registrationAmount: 3540000, paid: 2540000 },
    ]);
    assert.ok(!JSON.stringify(info).includes('홍길동') && !JSON.stringify(info).includes('202400001'));

    // 조회 기간 밖: select를 보내지 않음
    sent.length = 0;
    NexacroClient.postService = async (svc, opts) => {
      sent.push(JSON.parse(opts.variables.TRANS_INFO)[0].id);
      return ok({ output1: [{ DT_YN: '0' }] });
    };
    assert.deepStrictEqual(await HsctisScraperService.getTuitionPayments('202400001'), { available: false, payments: [] });
    assert.deepStrictEqual(sent, ['select_dt']);

    // 세션 만료는 HsctisSessionError
    NexacroClient.postService = async () => ({ parameters: {}, datasets: {}, errorCode: 'SESSION_EXPIRED', errorMsg: '' });
    assert.ok(HsctisScraperService.isSessionError(await HsctisScraperService.getTuitionPayments('202400001').catch(e => e)));

    // 장학 수혜 내역: 조건 없이 select, 후보 열 이름으로 해석
    let schSent = null;
    NexacroClient.postService = async (svc, opts) => {
      schSent = { svc, vars: opts.variables, ti: JSON.parse(opts.variables.TRANS_INFO) };
      return ok({ output1: [
        { EFLN_YEAR: '2025', SMST_GBCD: '2', EFLN_CD: 'A01', EFLN_NM: '성적장학금', PAYM_ETRNCF: '0', PAYM_TUTF: '1200000', TOTAL_PAYM_AMT: '1,200,000', PAYM_DT: '2025-08-20', NOTE: '' },
        { EFLN_YEAR: '2026', SMST_GBCD: '1', EFLN_NM: '국가장학금 &amp; 교내', TOTAL_PAYM_AMT: '500000', PAYM_DT: '20260301', NOTE: '1차' },
      ] });
    };
    const sch = await HsctisScraperService.getScholarships();
    assert.strictEqual(schSent.svc, 'ue61_0261006');
    assert.strictEqual(schSent.vars.SYSTEM_MENU_CD, '2066');
    assert.deepStrictEqual(schSent.ti.map(t => t.sqlId), ['kr.co.codefarm.svcm.ue.ue61_0261006.select']);
    assert.deepStrictEqual(sch, [
      { year: '2026', semester: '1', code: '', name: '국가장학금 & 교내', entranceFee: 0, tuition: 0, amount: 500000, paidDate: '2026-03-01', note: '1차' },
      { year: '2025', semester: '2', code: 'A01', name: '성적장학금', entranceFee: 0, tuition: 1200000, amount: 1200000, paidDate: '2025-08-20', note: '' },
    ]);
    assert.deepStrictEqual(HsctisScraperService.parseScholarshipData(ok({})), []);

    // 학사 동기화에서 함께 부름 (화면 개편 4단계)
    const calls = [];
    NexacroClient.postService = async (svc) => { calls.push(svc); return ok({}); };
    await HsctisScraperService.getAllAcademicData('202400001').catch(() => {});
    assert.ok(calls.includes('ur61_0261002') && calls.includes('ue61_0261006'), '등록금·장학도 학사 동기화에서 조회');

    // 재시도 뒤에도 실패 코드면 빈 목록이 아니라 오류 → 저장할 때 이전 값 유지
    const origInit = NexacroClient.initMenu;
    NexacroClient.initMenu = async () => {};
    NexacroClient.postService = async () => ({ parameters: {}, datasets: {}, errorCode: '-1', errorMsg: 'x' });
    try {
      const se = await HsctisScraperService.getScholarships().catch(e => e);
      assert.ok(se instanceof Error && !HsctisScraperService.isSessionError(se), '장학 조회 실패는 오류');
      const te = await HsctisScraperService.getTuitionPayments('202400001').catch(e => e);
      assert.ok(te instanceof Error, '등록금 조회 기간 확인 실패도 오류 (조회 기간 아님으로 오인하지 않음)');
    } finally {
      NexacroClient.initMenu = origInit;
    }
  } finally {
    NexacroClient.postService = origPost;
  }
  console.log('  -> Test 48 Tuition & scholarships PASSED');
}

// -------------------------------------------------------------
// Test 49: 학적 요약(로그인 응답)·휴학/복학 처리 상태·학적변동 — 개인정보 열은 저장하지 않음
// -------------------------------------------------------------
console.log('\nTest 49: Student record, leave/return requests, record changes...');
{
  const sr = await import('../src/utils/studentRecord.ts');
  const { HsctisScraperService } = await import('../src/services/hsctisScraper.js');
  const { HsctisAuthService } = await import('../src/services/hsctisAuth.js');
  const { NexacroClient, parseDatasets } = await import('../src/services/nexacroClient.js');
  const ok = (datasets) => ({ parameters: {}, datasets, errorCode: '0', errorMsg: '' });
  const b64 = (v) => Buffer.from(v).toString('base64');

  // 로그인 응답(gds_sessionScope) 형식: 전화번호·주소·생년월일이 함께 옴 (값은 가짜)
  const cols = ['USER_GBCD', 'USER_GBNM', 'USER_ID', 'USER_NM', 'BIRTH_DT', 'GRADE_GBCD', 'SCRG_ST_GBCD', 'SCRG_ST_GBNM', 'COPL_SMST_CNT', 'ENTSCH_GBCD', 'ENTSCH_GBNM', 'CELL_NO', 'EMAIL', 'BASS_ADRES', 'SBJT_NM', 'MAJR_NM'];
  const vals = ['50', '학부생', '202400001', '홍길동', '20050101', '2', '10', '재학', '3', '1', '신입학', '010-0000-0000', 'a@b.c', '경기도 어딘가', 'AI·SW학', 'AI·SW학전공'];
  const userXml = `<?xml version="1.0" encoding="UTF-8"?>
<Root xmlns="http://www.nexacroplatform.com/platform/dataset">
<Parameters><Parameter id="ErrorCode" type="int">0</Parameter></Parameters>
<Dataset id="gds_sessionScope"><ColumnInfo>${cols.map(c => `<Column id="${c}" type="string" size="256"/>`).join('')}</ColumnInfo>
<Rows><Row>${cols.map((c, i) => `<Col id="${c}">${vals[i]}</Col>`).join('')}</Row></Rows></Dataset>
</Root>`;
  const rec = sr.parseStudentRecord(parseDatasets(userXml));
  assert.deepStrictEqual(rec, {
    status: '재학', statusCode: '10', grade: '2', completedSemesters: 3, dept: 'AI·SW학', major: 'AI·SW학전공', admissionType: '신입학', admissionCode: '1', userType: '학부생',
  });
  const recJson = JSON.stringify(rec);
  for (const secret of ['010-0000-0000', 'a@b.c', '경기도', '20050101', '홍길동', '202400001']) assert.ok(!recJson.includes(secret), `학적 요약에 ${secret} 없음`);
  assert.strictEqual(sr.parseStudentRecord(ok({})), null);

  // 학사 데이터에 로그인 때 받은 학적 요약이 들어감 (추가 요청 없음)
  const origPost = NexacroClient.postService;
  const origRec = HsctisAuthService.getStudentRecord;
  try {
    HsctisAuthService.getStudentRecord = () => rec;
    const calls = [];
    NexacroClient.postService = async (svc) => {
      calls.push(svc);
      return ok({});
    };
    const origTt = HsctisScraperService.getTimetable;
    HsctisScraperService.getTimetable = async () => [{ id: 't1' }]; // '전부 실패' 오류가 나지 않도록
    let data;
    try { data = await HsctisScraperService.getAllAcademicData('202400001'); } finally { HsctisScraperService.getTimetable = origTt; }
    assert.deepStrictEqual(data.studentRecord, rec);
    assert.ok(['us99_0299001', 'us99_0299006', 'us99_0299008'].every(c => calls.includes(c)), '학적·휴복학도 학사 동기화에서 조회 (4단계)');

    // 휴학 결과: SRCH_GBCD 02, 기준 학기 YYYY+S
    let sent = null;
    NexacroClient.postService = async (svc, opts) => {
      sent = { svc, vars: opts.variables, ti: JSON.parse(opts.variables.TRANS_INFO) };
      return ok({ output1: [
        { STD_NO: '202400001', RQST_YEAR: '2026', RQST_SMST_GBCD: '2', RQST_SEQ: '1', RQST_DT: '20260810', SRCH_DETL_GBCD: '21', SRCH_DETL_GBNM: '일반휴학',
          BKSC_PRAR_YEAR: '2027', BKSC_PRAR_SMST_GBCD: '1', PROC_STATE_GBCD: '3', PROC_STATE_GBNM: '승인', FILE_PATH: '/x/y', FILE_ORIG_NM: '증빙.pdf', PROC_RSLT_CONT: '' },
      ] });
    };
    const leaves = await HsctisScraperService.getLeaveRequests('2026', '2');
    assert.strictEqual(sent.svc, 'us99_0299006');
    assert.strictEqual(sent.vars.SYSTEM_MENU_CD, '1510');
    assert.strictEqual(sent.vars.crypto_SRCH_GBCD, b64('02'));
    assert.strictEqual(sent.vars.crypto_STND_YEAR, b64('20262'));
    assert.deepStrictEqual(leaves, [{
      kind: 'leave', year: '2026', semester: '2', requestDate: '2026-08-10', type: '일반휴학', returnYear: '2027', returnSemester: '1',
      stateCode: '3', state: '승인', rejectReason: '',
    }]);
    assert.ok(!JSON.stringify(leaves).includes('증빙') && !JSON.stringify(leaves).includes('202400001'));

    // 복학 결과: 복학신청 서비스(us99_0299008)의 selectSrchRqst, SRCH_GBCD 03
    NexacroClient.postService = async (svc, opts) => {
      sent = { svc, vars: opts.variables, ti: JSON.parse(opts.variables.TRANS_INFO) };
      return ok({ output1: [{ RQST_YEAR: '2027', RQST_SMST_GBCD: '1', RQST_DT: '2027-01-06', SRCH_DETL_GBNM: '일반복학', PROC_STATE_GBCD: '4', PROC_STATE_GBNM: '불가', PROC_RSLT_CONT: '등록금 미납' }] });
    };
    const returns = await HsctisScraperService.getReturnRequests('2027', '1');
    assert.strictEqual(sent.svc, 'us99_0299008');
    assert.strictEqual(sent.vars.SYSTEM_MENU_CD, '1523');
    assert.deepStrictEqual(sent.ti.map(t => t.id), ['selectSrchRqst']);
    assert.deepStrictEqual([sent.vars.crypto_RQST_YEAR, sent.vars.crypto_RQST_SMST_GBCD, sent.vars.crypto_SRCH_GBCD], [b64('2027'), b64('1'), b64('03')]);
    assert.deepStrictEqual([returns[0].kind, returns[0].state, returns[0].rejectReason, returns[0].requestDate], ['return', '불가', '등록금 미납', '2027-01-06']);

    // 학적조회: 기본 정보(select, 주민번호 포함)는 요청하지 않고 변동·전공만
    NexacroClient.postService = async (svc, opts) => {
      sent = { svc, vars: opts.variables, ti: JSON.parse(opts.variables.TRANS_INFO) };
      return ok({
        // 실제 칸 이름(2027-01-01 확인): 취소 칸은 없고 포기(ABAN_YN)가 있음
        output1: [
          { STD_NO: '202400001', MAJR_GBCD: '2', MAJR_GBNM: '복수전공', SBJT_NM: '경영학', RQST_YN: '1', COFI_YN: '0', COFI_DT: '', CRCLM_APPL_YEAR: '2026', ABAN_YN: '0' },
          { STD_NO: '202400001', MAJR_GBCD: '3', MAJR_GBNM: '부전공', SBJT_NM: '철학', RQST_YN: '1', COFI_YN: '1', COFI_DT: '', CRCLM_APPL_YEAR: '2026', ABAN_YN: '1' },
        ],
        output2: [
          { STD_NO: '202400001', SRCH_GBNM: '휴학', SRCH_DT: '20250825', SRCH_DETL_GBNM: '일반휴학', LVAS_SMST_CNT: '1', LVAS_STRT_YEAR: '2025', LVAS_STRT_SMST_GBCD: '2', LVAS_END_YEAR: '2025', LVAS_END_SMST_GBCD: '2', BKSC_PRAR_YEAR: '2026', BKSC_PRAR_SMST_GBCD: '1', MTRS_GBNM: '현역', ENST_DT: '20250901' },
          { STD_NO: '202400001', SRCH_GBNM: '복학', SRCH_DT: '20260202', SRCH_DETL_GBNM: '일반복학', LVAS_SMST_CNT: '0' },
          { STD_NO: '202400001', SRCH_GBNM: '휴학', SRCH_DT: '20240301', SRCH_DETL_GBNM: '군휴학', LVAS_SMST_CNT: '4' },
        ],
      });
    };
    const rc = await HsctisScraperService.getRecordChanges();
    assert.strictEqual(sent.svc, 'us99_0299001');
    assert.strictEqual(sent.vars.SYSTEM_MENU_CD, '1508');
    assert.deepStrictEqual(sent.ti.map(t => t.id), ['selectMajr', 'selectChg'], '주민번호가 든 select는 요청하지 않음');
    assert.deepStrictEqual(rc.changes.map(c => [c.date, c.type, c.detail]), [['2026-02-02', '복학', '일반복학'], ['2025-08-25', '휴학', '일반휴학'], ['2024-03-01', '휴학', '군휴학']]);
    assert.deepStrictEqual(rc.changes[1], { date: '2025-08-25', type: '휴학', detail: '일반휴학', leaveStart: '2025-2', leaveEnd: '2025-2', leaveSemesters: 1, plannedReturn: '2026-1' });
    assert.ok(!JSON.stringify(rc).includes('현역'), '병무 구분은 버림');
    assert.deepStrictEqual(rc.majors, [{ type: '복수전공', code: '2', dept: '경영학', requested: true, confirmed: false, confirmedDate: '', curriculumYear: '2026', cancelled: false },
      { type: '부전공', code: '3', dept: '철학', requested: true, confirmed: true, confirmedDate: '', curriculumYear: '2026', cancelled: true }]);
    assert.deepStrictEqual([sr.activeMultiMajors(rc.majors).length, sr.confirmedMultiMajorDepts(rc.majors)], [1, []], '포기한 전공은 빼고 게시판도 추적하지 않음');
    // 일반휴학 누적: 군휴학 제외
    assert.strictEqual(sr.countGeneralLeaveSemesters(rc.changes), 1);
  } finally {
    NexacroClient.postService = origPost;
    HsctisAuthService.getStudentRecord = origRec;
  }
  console.log('  -> Test 49 Student record & leave PASSED');
}

// -------------------------------------------------------------
// Test 50: 기존 성적으로 하는 학사 규정 점검 — 재수강 가능 과목·학사경고·평점 기준·계절학기 (새 요청 없음)
// -------------------------------------------------------------
console.log('\nTest 50: Grade checks (retake, academic warning, GPA standing, seasonal)...');
{
  const { HsctisScraperService } = await import('../src/services/hsctisScraper.js');
  const { parseDatasets } = await import('../src/services/nexacroClient.js');
  const gc = await import('../src/utils/gradeChecks.ts');

  // 실제 HAR: 학사경고 열은 경고 없을 때 빈 값 → false, 평점평균·학기 코드 저장
  const gradesHar = harFile('hsctis.hs.ac.kr_Archive [26-10-01 00-54-54].har');
  if (fs.existsSync(gradesHar)) {
    const text = JSON.parse(fs.readFileSync(gradesHar, 'utf8')).log.entries.find(
      e => e.request.method === 'POST' && e.request.url.endsWith('/um/um72_0272005')
    ).response.content.text;
    const grades = HsctisScraperService['parseGradesData'](parseDatasets(text));
    assert.ok(grades.semesters.length > 0);
    for (const sem of grades.semesters) {
      assert.strictEqual(sem.academicWarning, false);
      assert.strictEqual(typeof sem.adjustedGpa, 'number');
      assert.ok(['1', '2'].includes(sem.semesterCode));
      assert.strictEqual(gc.isSeasonalSemester(sem), false);
    }
    const w = gc.checkAcademicWarnings(grades);
    assert.deepStrictEqual([w.warnedTerms, w.consecutive, w.fromServer], [[], 0, true]);
    assert.strictEqual(gc.summarizeSeasonal(grades).totalCredits, 0);
    // 재수강해서 B+로 올린 Essential English(2024-1 KYC54-C3 C+ '재수강' → 2025-2 KYC54-A1 B+)는 후보가 아님
    const names = gc.findRetakeCandidates(grades).map(c => c.subjNm);
    assert.ok(!names.includes('Essential English'), names.join(','));
    assert.ok(names.includes('기독교와인문학'));
  } else {
    console.log('  (성적 HAR 없음 — 실제 응답 확인 건너뜀)');
  }

  const sub = (subjCode, subjNm, grade, compDiv = '전공선택', credits = 3) => ({ subjCode, subjNm, compDiv, credits, grade });
  const sem = (year, semester, semesterCode, semesterGpa, subjects, extra = {}) => ({
    year, semester, semesterCode, semesterGpa, appliedCredits: subjects.reduce((a, s) => a + s.credits, 0), acquiredCredits: 0, subjects, ...extra,
  });
  const summary = {
    totalAppliedCredits: 0, totalAcquiredCredits: 0, totalGpa: 2.6,
    semesters: [
      sem('2023', '2023-1학기', '1', 1.2, [sub('A1', '자료구조', 'F'), sub('B1', '경영학원론', 'D+'), sub('R1', '채플', 'F', '교양필수', 0.5)]),
      sem('2023', '2023-여름계절학기', '3', 2.0, [sub('A1', '자료구조', 'D0'), sub('C1', '통계', 'C0')]),
      sem('2023', '2023-2학기', '2', 1.4, [sub('A1', '자료구조', 'C+'), sub('R1', '채플', 'F', '교양필수', 0.5), sub('D1', '회계', 'B+')]),
      sem('2024', '2024-1학기', '1', 1.3, [sub('E1', '마케팅', 'C+'), sub('R1', '채플', 'F', '교양필수', 0.5)]),
      sem('2024', '2024-겨울학기', '4', 0, [sub('F1', '글쓰기', 'A0'), sub('G1', '영어', 'B0'), sub('H1', '수학', 'B0', '교양선택', 1)]),
      sem('2024', '2024-2학기', '2', 0, [sub('I1', '재무관리', '')]), // 성적 미확정 학기
    ],
  };

  // 재수강: A1은 3번 들어 횟수 소진(제외), R1은 필수라 제한 없음, B1·C1·E1 가능
  const rc = gc.findRetakeCandidates(summary);
  assert.deepStrictEqual(rc.map(c => c.subjCode), ['R1', 'B1', 'C1', 'E1']);
  assert.deepStrictEqual(rc.find(c => c.subjCode === 'R1'), { subjCode: 'R1', subjNm: '채플', compDiv: '교양필수', credits: 0.5, grade: 'F', term: '2024 2024-1학기', timesTaken: 3, retakesLeft: null });
  assert.strictEqual(rc.find(c => c.subjCode === 'B1').retakesLeft, 2);
  assert.ok(!rc.some(c => c.subjCode === 'D1' || c.subjCode === 'F1'), 'B+ 이상은 대상 아님');
  // 분반이 다른 같은 과목은 한 과목으로 (C+ → 다른 분반에서 B+)
  const bySection = { ...summary, semesters: [
    sem('2024', '2024-1학기', '1', 3, [sub('KYC54-C3', '영어', 'C+'), sub('KY879-B', '인문학', 'C+')]),
    sem('2025', '2025-2학기', '2', 3, [sub('KYC54-A1', '영어', 'B+')]),
  ] };
  assert.deepStrictEqual(gc.findRetakeCandidates(bySection).map(c => c.subjNm), ['인문학']);
  // 종합정보가 재수강 처리한 기록(retake)은 새 기록과 묶이지 않아도 후보에서 뺌
  const flagged = { ...summary, semesters: [sem('2024', '2024-1학기', '1', 3, [{ ...sub('X1', '옛과목', 'C+'), retake: true }])] };
  assert.deepStrictEqual(gc.findRetakeCandidates(flagged), []);

  // 학사경고: 서버 열이 없으면 평점(1.50 미만)으로, 계절학기·미확정 학기 제외 → 정규 3학기 연속
  const w = gc.checkAcademicWarnings(summary);
  assert.deepStrictEqual(w, { warnedTerms: ['2023 2023-1학기', '2023 2023-2학기', '2024 2024-1학기'], consecutive: 3, dismissalRisk: false, fromServer: false });
  // 서버 판정이 있으면 평점보다 우선
  const withServer = { ...summary, semesters: summary.semesters.map((s, i) => (i === 3 ? { ...s, academicWarning: false } : i === 2 ? { ...s, academicWarning: true } : s)) };
  assert.deepStrictEqual([gc.checkAcademicWarnings(withServer).consecutive, gc.checkAcademicWarnings(withServer).fromServer], [0, true]);
  // 저장된 성적은 최신 학기 먼저(parseGradesData) → 순서를 뒤집어도 결과가 같아야 함
  const newestFirst = { ...summary, semesters: [...summary.semesters].reverse() };
  assert.deepStrictEqual(gc.findRetakeCandidates(newestFirst), rc, '최신 학기 먼저여도 재수강 같음');
  assert.deepStrictEqual(gc.checkAcademicWarnings(newestFirst), w, '최신 학기 먼저여도 학사경고 같음');
  // 평점 0: 전 과목 F면 경고, 아직 안 나온 성적이 섞였거나 평점만 못 받은 학기는 경고로 보지 않음
  const zero = (...gs) => gc.checkAcademicWarnings({ ...summary, semesters: [sem('2025', '2025-1학기', '1', 0, gs.map((g, i) => sub(`Z${i}`, `z${i}`, g)))] }).consecutive;
  assert.deepStrictEqual([zero('F', 'F'), zero('F', 'P'), zero('F', ''), zero('A0', 'F'), zero('P')], [1, 1, 0, 0, 0]);
  const two = { ...summary, semesters: summary.semesters.slice(0, 3) };
  assert.deepStrictEqual([gc.checkAcademicWarnings(two).consecutive, gc.checkAcademicWarnings(two).dismissalRisk], [2, true]);

  // 평점 기준
  const st = gc.checkGpaStanding(summary, { completedSemesters: 6 });
  assert.deepStrictEqual(st, { gpa: 2.6, transferEligible: true, earlyGraduation: { allowed: null, minGpa: 4.2, gpaOk: false, inWindow: true } });
  assert.strictEqual(gc.checkGpaStanding(summary, { completedSemesters: 6, admissionType: '일반편입' }).earlyGraduation.allowed, false, '편입학자는 조기졸업 불가');
  assert.strictEqual(gc.checkGpaStanding({ ...summary, totalGpa: 4.1 }, null, 2015).earlyGraduation.minGpa, 4.0, '2015년도 이전 입학(2015 포함)');
  assert.strictEqual(gc.checkGpaStanding({ ...summary, totalGpa: 4.1 }, null, 2014).earlyGraduation.gpaOk, true, '2015 이전 입학은 4.0');
  assert.strictEqual(gc.checkGpaStanding(summary).earlyGraduation.inWindow, null);

  // 계절학기: 여름(코드 3, 이름) 6학점 + 겨울(코드 4) 7학점 → 한 학기 한도 초과 표시, 누적 13
  const se = gc.summarizeSeasonal(summary, { completedSemesters: 1 });
  assert.deepStrictEqual(se, {
    terms: [{ term: '2023 2023-여름계절학기', credits: 6, overTermLimit: false }, { term: '2024 2024-겨울학기', credits: 7, overTermLimit: true }],
    totalCredits: 13, remaining: 8, eligible: false,
  });
  assert.strictEqual(gc.isSeasonalSemester({ semester: '2학기', semesterCode: 'Z' }), false);
  console.log('  -> Test 50 Grade checks PASSED');
}

// -------------------------------------------------------------
// Test 51: 졸업 요건 점검 — 교양필수 비고로 해당 여부·필요 과목 수, 비교과, 남은 학점·학기 (새 요청 없음)
// -------------------------------------------------------------
console.log('\nTest 51: Graduation review...');
{
  const { HsctisScraperService } = await import('../src/services/hsctisScraper.js');
  const { parseDatasets } = await import('../src/services/nexacroClient.js');
  const gr = await import('../src/utils/graduationCheck.ts');

  // 학번·학적 → 판단 기준
  const rec = { status: '재학', statusCode: '10', grade: '2', completedSemesters: 3, dept: 'AI·SW학', major: 'AI·SW학전공', admissionType: '신입', userType: '학부생' };
  assert.deepStrictEqual(gr.buildStudentContext('202400001', rec), { admissionYear: 2024, transfer: false, theology: false });
  assert.deepStrictEqual(gr.buildStudentContext('', null), { admissionYear: null, transfer: null, theology: null });
  assert.strictEqual(gr.buildStudentContext('201500001', { ...rec, dept: '신학과', admissionType: '일반편입' }).theology, true);

  const gradHar = harFile('hsctis.hs.ac.kr_Archive [26-10-04 19-14-16].har');
  const gradesHar = harFile('hsctis.hs.ac.kr_Archive [26-10-01 00-54-54].har');
  if (fs.existsSync(gradHar) && fs.existsSync(gradesHar)) {
    const postText = (file, path) =>
      JSON.parse(fs.readFileSync(file, 'utf8')).log.entries.find(e => e.request.method === 'POST' && e.request.url.endsWith(path)).response.content.text;
    const grades = HsctisScraperService['parseGradesData'](parseDatasets(postText(gradesHar, '/um/um72_0272005')));
    const grad = HsctisScraperService.applyGradesToGraduation(
      HsctisScraperService.parseGraduationData(parseDatasets(postText(gradHar, '/um/um72_0272004'))), grades);
    const ctx = { admissionYear: 2024, transfer: false, theology: false };
    const rv = gr.reviewGraduation(grad, grades, rec, ctx);
    const byName = Object.fromEntries(rv.requiredCourses.map(c => [c.name, c]));
    assert.strictEqual(byName['성서입문'].applies, false, '신학대학 전용');
    assert.strictEqual(byName['성서관련'].applies, true, '신학대학 제외 → 해당');
    assert.deepStrictEqual([byName['채플'].requiredCount, byName['채플'].remaining], [4, 1]);
    assert.deepStrictEqual([byName['진로와상담'].requiredCount, byName['진로와상담'].remaining], [4, 3]);
    assert.strictEqual(byName['글쓰기의기초'].applies, true, '2023학번부터');
    assert.ok(byName['졸업논문 (SG401)'], '주전공필수는 비고의 과목명으로');
    assert.deepStrictEqual(rv.missingCourses.map(c => c.name).sort(), ['글쓰기의기초', '사회생활길잡이', '졸업논문 (SG401)', '진로와상담', '채플'].sort());
    assert.ok(!rv.requiredCourses.some(c => c.name === '비교과프로그램'));
    assert.deepStrictEqual(rv.extraCurricular, { applies: true, semesters: 2, points: 125, met: false, pointsLeft: 175 });
    assert.deepStrictEqual(rv.credits.map(c => c.key), ['total', 'general', 'common', 'major']);
    assert.strictEqual(rv.credits[0].remaining, Math.round((130 - grad.totalAcquiredCredits) * 10) / 10);
    assert.strictEqual(rv.credits[1].max, 45);
    assert.strictEqual(rv.creditsComputed, true);
    assert.strictEqual(rv.semesters.left, 5);
    assert.strictEqual(rv.semesters.neededPerSemester, Math.round((rv.credits[0].remaining / 5) * 10) / 10);
    assert.ok(rv.semesters.averageCredits > 0);

    // 신학대학·편입생·2015학번: 채플 신학대학 편입 4과목, 2023학번부터 과목은 해당 없음, 진로와상담(2016학번부터)도 해당 없음
    const t = gr.checkRequiredCourses(grad.requiredCourses, { admissionYear: 2015, transfer: true, theology: true });
    const tb = Object.fromEntries(t.map(c => [c.name, c]));
    assert.strictEqual(tb['채플'].requiredCount, 4);
    assert.strictEqual(tb['성서입문'].applies, true);
    assert.strictEqual(tb['성서관련'].applies, false);
    assert.strictEqual(tb['글쓰기의기초'].applies, false);
    assert.strictEqual(tb['진로와상담'].applies, false);
    // 학번을 모르면 학번 조건 과목은 판단 보류
    const u = gr.checkRequiredCourses(grad.requiredCourses, { admissionYear: null, transfer: false, theology: false });
    assert.strictEqual(u.find(c => c.name === '글쓰기의기초').applies, null);
    assert.strictEqual(u.find(c => c.name === '글쓰기의기초').remaining, null);
    // 편입생은 비교과 예외, 8학기 기준 미적용
    const rt = gr.reviewGraduation(grad, grades, rec, { admissionYear: 2024, transfer: true, theology: false });
    assert.strictEqual(rt.extraCurricular.applies, false);
    assert.strictEqual(rt.semesters.left, null);
  } else {
    console.log('  (졸업진단 HAR 없음 — 실제 응답 확인 건너뜀)');
  }

  // 2017~2019학번: 비교과 3학기 이수로도 충족, 교양 상한 초과분
  const courses = [{ name: '비교과프로그램', category: '비교과필수', completedCount: null, earned: '3학기120', unit: '점', note: '' }];
  assert.strictEqual(gr.checkExtraCurricular(courses, { admissionYear: 2018, transfer: false, theology: false }).met, true);
  assert.strictEqual(gr.checkExtraCurricular(courses, { admissionYear: 2021, transfer: false, theology: false }).met, false);
  assert.strictEqual(gr.checkExtraCurricular(courses, { admissionYear: 2016, transfer: false, theology: false }).applies, false);
  const over = gr.reviewGraduation({ totalRequiredCredits: 130, totalAcquiredCredits: 100, generalRequiredCredits: 35, generalAcquiredCredits: 50, generalMaxCredits: 45, majorRequiredCredits: 24, majorAcquiredCredits: 30, otherAcquiredCredits: 0, status: 'in_progress', completionPercent: 0 }, null, null, { admissionYear: 2020, transfer: false, theology: false });
  assert.deepStrictEqual(over.credits[1], { key: 'general', label: '교양', required: 35, acquired: 50, remaining: 0, max: 45, excess: 5 });
  assert.strictEqual(over.credits.some(c => c.key === 'common'), false);
  assert.strictEqual(gr.reviewGraduation(null, null, null, { admissionYear: null, transfer: null, theology: null }), null);
  console.log('  -> Test 51 Graduation review PASSED');
}

// -------------------------------------------------------------
// Test 51-2: 특수 학적 (다전공·교직·편입·외국인·아노덴·휴학) — 가상 데이터
// -------------------------------------------------------------
console.log('\nTest 51-2: Special student cases...');
{
  const gr = await import('../src/utils/graduationCheck.ts');
  const gc = await import('../src/utils/gradeChecks.ts');
  const sr = await import('../src/utils/studentRecord.ts');
  const ar = await import('../src/data/academicRules.ts');
  const rec = o => ({ status: '재학', statusCode: '10', grade: '2', completedSemesters: 3, dept: 'AI·SW학', major: '', admissionType: '신입', userType: '학부생', ...o });
  const ctxOf = (o, no = '202400001') => gr.buildStudentContext(no, rec(o));
  const row = (name, note, completedCount = 1) => ({ name, category: '교양필수', completedCount, earned: '', unit: '과목', note });
  const chapel = row('채플', '신학대학 8개 과목, 그외대학 4개 과목(일반편입생_신학대학 4개/그외대학 2개 과목)');
  const one = (c, ctx) => gr.checkRequiredCourses([c], ctx)[0];

  // 1과목만 들은 채플은 충족이 아님, 편입은 2과목
  assert.strictEqual(one(chapel, ctxOf({})).remaining, 3);
  assert.strictEqual(one(chapel, ctxOf({ admissionType: '일반편입' })).remaining, 1);
  // 학사편입은 교양 이수 불필요, 외국인은 면제 과목만 해당 없음
  assert.strictEqual(one(chapel, ctxOf({ admissionType: '학사편입' })).applies, false);
  assert.strictEqual(one({ ...row('SG401', '졸업논문'), category: '주전공필수' }, ctxOf({ admissionType: '학사편입' })).applies, true, '전공필수는 해당');
  assert.strictEqual(one(chapel, ctxOf({ admissionType: '외국인특별전형' })).applies, false);
  assert.strictEqual(one(row('진로와상담', '2016학번부터 4개 과목(편입생 2개 과목)'), ctxOf({ admissionType: '외국인특별전형' })).applies, true);
  assert.strictEqual(one(row('성서입문', '신학대학'), ctxOf({ dept: '신학', admissionType: '외국인특별전형' })).applies, true, '홈페이지 면제 목록에 없음');
  // 신학대학: 기독교교육학 포함, 모집단위 이름(신학·인문융합계열)만으로는 단정하지 않음
  assert.deepStrictEqual(['기독교교육학과', '신학부', '신학·인문융합계열', '신학·인문융합계열 철학', '신학·인문융합계열 신학', '철학'].map(d => ctxOf({ dept: d }).theology),
    [true, true, null, false, true, false]);
  // 교양 상한 없음: 외국인, 컴퓨터공학부 2007~2015학번
  const capG = { totalRequiredCredits: 130, totalAcquiredCredits: 100, generalAcquiredCredits: 50, generalMaxCredits: 45, creditsComputed: true, completionPercent: 76.9 };
  const uncap = (o, no) => { const g = gr.withoutGeneralCap(capG, rec(o), ctxOf(o, no)); return [g.totalAcquiredCredits, g.generalMaxCredits]; };
  assert.deepStrictEqual(uncap({ admissionType: '외국인특별전형' }), [105, undefined]);
  assert.deepStrictEqual(uncap({ dept: '컴퓨터공학부' }, '201500001'), [105, undefined]);
  assert.deepStrictEqual(uncap({ dept: '컴퓨터공학부' }, '201600001'), [100, 45]);
  assert.strictEqual(gr.withoutGeneralCap(undefined, null, ctxOf({})), null);

  // 비교과 졸업인증 예외
  const exempt = (o, no) => ar.isExtraCurricularExempt(ctxOf(o, no));
  assert.deepStrictEqual(
    [exempt({}), exempt({ admissionType: '재외국민' }), exempt({ admissionType: '' }, ''), exempt({}, '201600001'), exempt({ admissionType: '일반편입' }), exempt({ admissionType: '외국인특별전형' }), exempt({ dept: '아노덴인재대학' })],
    [false, false, false, true, true, true, true]);

  // 교직은 교양이 아님, 졸업 기준이 없으면 충족으로 보지 않음
  const sub = (compDiv, credits, grade = 'A0') => ({ subjCode: compDiv, subjNm: compDiv, compDiv, credits, grade });
  const sum = (subjects, total = 0) => ({ totalAppliedCredits: total, totalAcquiredCredits: total, totalGpa: 3.5,
    semesters: [{ year: '2026', semester: '2026-1학기', semesterCode: '1', appliedCredits: 0, acquiredCredits: 0, semesterGpa: 3.5, subjects }] });
  const base = { totalRequiredCredits: 130, totalAcquiredCredits: 0, majorRequiredCredits: 24, majorAcquiredCredits: 0, generalRequiredCredits: 35,
    generalAcquiredCredits: 0, otherAcquiredCredits: 0, completionPercent: 0, status: 'in_progress', generalMaxCredits: 45, commonRequiredCredits: 36 };
  const teach = HsctisScraperService.applyGradesToGraduation(base, sum([sub('교직', 6), sub('교선', 45)]));
  assert.deepStrictEqual([teach.generalAcquiredCredits, teach.otherAcquiredCredits, teach.totalAcquiredCredits], [45, 6, 51]);
  const none = HsctisScraperService.parseGraduationData({ parameters: {}, datasets: {}, errorCode: '0', errorMsg: '' });
  assert.strictEqual(none.criteriaMissing, true);
  assert.notStrictEqual(HsctisScraperService.applyGradesToGraduation(none, sum([sub('전선', 130)])).status, 'satisfied');

  // 편입 인정학점: 영역을 모르는 학점을 따로 알림. 교양 상한 초과분은 누락이 아님, 신입은 0
  const g30 = sum([sub('전선', 30)], 95);
  const unlisted = (grades, o) => gr.reviewGraduation(HsctisScraperService.applyGradesToGraduation(base, grades), grades, rec(o), ctxOf(o)).unlistedCredits;
  assert.strictEqual(unlisted(g30, { admissionType: '일반편입' }), 65);
  assert.strictEqual(unlisted(g30, {}), 0);
  assert.strictEqual(unlisted(sum([sub('교선', 50)], 50), { admissionType: '일반편입' }), 0);

  // 빈 성적은 미확정: 취득·평점에 넣지 않음
  const pend = HsctisScraperService['parseGradesData']({ parameters: {}, errorCode: '0', errorMsg: '', datasets: { output3: [
    { SHYR: '2026', SMST_GBCD: '2', COURSE_NM: 'ㄱ', COURSE_CD: 'A-1', PNT: '3', SCRE_GRAD_GBCD: '', COPL_GBNM: '전선' },
    { SHYR: '2026', SMST_GBCD: '2', COURSE_NM: 'ㄴ', COURSE_CD: 'B-1', PNT: '3', SCRE_GRAD_GBCD: 'B0', COPL_GBNM: '전선' }] } });
  assert.deepStrictEqual([pend.semesters[0].subjects[0].grade, pend.semesters[0].acquiredCredits, pend.totalGpa], ['', 3, 3]);

  // 줄인 필수 이름은 재수강 횟수 제한 없음, 아노덴 기준
  assert.deepStrictEqual(['전필', '교필', '전선'].map(d => gc.findRetakeCandidates(sum([sub(d, 3, 'D0')]))[0].retakesLeft), [null, null, 2]);
  const ano = rec({ dept: '아노덴인재대학' });
  assert.deepStrictEqual([gc.checkGpaStanding(sum([]), ano, 2024).earlyGraduation.minGpa, gc.summarizeSeasonal(sum([]), ano).remaining], [3.0, null]);

  // 일반휴학만 셈
  const lv = (type, detail, leaveSemesters) => ({ type, detail, leaveSemesters });
  assert.strictEqual(sr.countGeneralLeaveSemesters([lv('휴학', '일반휴학', 2), lv('휴학', '입대휴학', 4), lv('휴학', '특별휴학', 1), lv('휴학취소', '', 1)]), 2);

  // 다전공: 취소·주전공 행 제외, 확정된 학과만 게시판 추적
  const mj = (type, dept, confirmed, cancelled = false) => ({ type, dept, requested: true, confirmed, confirmedDate: '', curriculumYear: '', cancelled });
  const majors = [mj('주전공', 'AI·SW학', true), mj('복수전공', '경영학', true), mj('부전공', '철학', false), mj('복수전공', '한국사학', true, true)];
  assert.deepStrictEqual(sr.activeMultiMajors(majors).map(m => m.dept), ['경영학', '철학']);
  assert.deepStrictEqual(sr.confirmedMultiMajorDepts(majors.map(m => ({ ...m, code: '' }))), ['경영학']);
  assert.deepStrictEqual(sr.confirmedMultiMajorDepts(majors), [], 'v2.0.1이 저장한 자료(코드 없음)는 포기했을 수 있어 게시판을 켜지 않음');
  // 코드 없는 주전공 행의 이름은 '전공', 학·석사연계는 다전공이 아님
  assert.deepStrictEqual(sr.activeMultiMajors([mj('전공', 'AI·SW학', true), mj('학석사연계', 'AI·SW학', true), mj('학·석사연계과정', 'x', true), mj('연계전공', 'c', true)]).map(m => m.dept), ['c']);
  assert.deepStrictEqual(sr.confirmedMultiMajorDepts(undefined), []);
  assert.deepStrictEqual([sr.hasSecondMajor(majors), sr.hasSecondMajor([mj('부전공', '철학', true)])], [true, false]);
  assert.strictEqual(gc.summarizeSeasonal(sum([]), { ...ano, completedSemesters: 1 }).eligible, true, '아노덴은 1학년도 계절학기 가능');

  // 실제 입학구분은 신입학(1)·편입(2)만 나뉨: 학사편입은 학적변동, 외국인·장애는 설정에서
  const entry = (type, detail) => ({ changes: [{ type, detail }] });
  const real = (code, extra, name = code === '2' ? '편입학' : '신입학') => gr.buildStudentContext('202500001', rec({ admissionType: name, admissionCode: code }), extra);
  assert.deepStrictEqual(real('1', entry('입학', '신입학')), { admissionYear: 2025, transfer: false, theology: false });
  assert.deepStrictEqual([real('2').transfer, real('2', {}, '').transfer, real('2', entry('입학', '일반편입학')).bachelorTransfer, real('2', entry('입학', '학사편입학')).bachelorTransfer], [true, true, undefined, true]);
  assert.strictEqual(ar.isExtraCurricularExempt(real('1', { disabled: true })), true);
  assert.strictEqual(one(chapel, gr.studentContextOf('202500001', { studentRecord: rec({}) }, { foreignStudent: true })).applies, false);

  // 학교 이수구분 코드표 전체가 맞는 영역으로 감
  const cd = await import('../src/utils/compDiv.ts');
  const codes = ['교필', '교선', '기초', '전필', '전선', '교직', '부전', '일선', '마전', '복필', '복선', '학석', '평생', '연계', '공필', '공선', '계공', '융합', '특화'];
  const areaOf = a => codes.filter(c => cd.divisionOf(c) === a).join();
  assert.deepStrictEqual([areaOf('general'), areaOf('major'), areaOf('common')], ['교필,교선', '전필,전선', '계공']);

  // 다전공 학점: 종류별로 세고, F·포기한 전공은 빼고, 같은 종류 둘이면 기준을 합침
  const mk = (code, type, dept, cancelled = false) => ({ ...mj(type, dept, false, cancelled), code });
  const mg = sum([sub('복필', 6), sub('복선', 12), sub('융합', 3), sub('복선', 3, 'F'), sub('부전', 21), sub('마전', 9), sub('전선', 30)]);
  const areas = ms => gr.multiMajorAreas(ms, mg).map(a => [a.label, a.acquired, a.required, a.remaining]);
  assert.deepStrictEqual(areas([mk('2', '복수전공', '경영학'), mk('3', '부전공', '철학'), mk('7', '특화전공', 'x', true), mk('5', '마이크로전공', '빅데이터분석')]),
    [['제2전공', 21, 36, 15], ['부전공', 21, 21, 0], ['마이크로전공', 9, 9, 0]]);
  assert.deepStrictEqual(areas([mk('2', '복수전공', 'a'), mk('2', '복수전공', 'b')]), [['제2전공', 21, 72, 51]]);
  assert.deepStrictEqual(areas([mk('1', '전공', 'AI·SW학'), mj('융합전공', 'c', false)]), [['제2전공', 21, 36, 15]], '코드 없는 옛 저장값은 이름으로');
  assert.deepStrictEqual(areas(undefined), []);

  // 다전공 필수: 2025학번부터, 외국인·편입 제외
  const duty = (ctx, ms) => gr.multiMajorDuty(ctx, ms, gr.multiMajorAreas(ms, mg));
  assert.deepStrictEqual(
    [duty(ctxOf({}), []), duty(real('1'), undefined), duty(real('1'), []), duty(real('1'), [mk('2', '복수전공', 'a')]), duty(real('1'), [mk('3', '부전공', 'a')]), duty(real('1', { foreign: true }), []), duty(real('2'), [])],
    [null, 'unknown', 'none', 'progress', 'met', null, null]);

  const noAdmission = { ...real('1'), transfer: null };
  assert.deepStrictEqual(
    [duty(noAdmission, []), duty(noAdmission, [mk('3', '부전공', 'a')]), duty(real('1'), [mj('전공', 'a', true)]), duty(real('1'), [mk('9', '학석사연계', 'a')]), duty(real('1'), [mk('9', '새 과정', 'a')])],
    ['unknown', 'met', 'none', 'none', 'unknown'], '편입 여부나 전공 종류를 모르면 신청 필요로 단정하지 않음');

  // 편입 여부를 모르면 과목 수가 다른 과목은 보류, 같은 과목은 그대로. 비고에 면제 표시가 없고 표에서만 면제면 보류
  const need = (c, ctx) => { const s = one(c, ctx); return [s.applies, s.remaining]; };
  assert.deepStrictEqual(need(chapel, noAdmission), [null, null]);
  assert.deepStrictEqual(need(row('진로와상담', '2016학번부터 4개 과목(편입생 2개 과목)'), noAdmission), [null, null]);
  assert.deepStrictEqual(need(row('대학생활길잡이', '2011학번부터', 0), noAdmission), [true, 1]);
  assert.deepStrictEqual(need(row('글쓰기의기초', '2023학번부터', 0), real('2')), [null, null]);
  assert.deepStrictEqual(need(row('글쓰기의기초', '2023학번부터(편입생 면제)', 0), real('2')), [false, null]);
  assert.deepStrictEqual(need(row('글쓰기의기초', '2023학번부터(편입생 면제)', 0), real('1')), [true, 1]);

  // 로그아웃·계정 전환: 자동으로 켠 학과 게시판은 여러 개여도 모두 지우고, 직접 켠 것은 남김
  const { deptSourcesToEnable } = await import('../src/data/schoolSources.ts');
  const { stripPrivateConfig } = await import('../src/utils/privateConfig.ts');
  for (const names of [['철학'], ['경제금융'], ['AI·SW학', '철학']]) {
    const auto = deptSourcesToEnable(undefined, ...names);
    const cfg = stripPrivateConfig({ userId: 'a', userPw: '', schoolDeptAuto: auto.key, schoolBoardAlerts: ['lib/notice', ...auto.add], schoolBoardSubscribed: auto.add, disabledStudent: true }, true);
    assert.deepStrictEqual([cfg.schoolBoardAlerts, cfg.schoolBoardSubscribed, cfg.schoolDeptAuto, cfg.disabledStudent, cfg.userId], [['lib/notice'], [], undefined, undefined, ''], names.join());
  }
  assert.ok(deptSourcesToEnable(undefined, '경제금융').add.length > 1, '학과 이름 하나로 게시판 두 개');
  // 자동으로 켠 학과의 글·기준 번호·읽음도 게스트로 넘기지 않음 (id에 '/'가 있어도)
  const { stripPrivateSchool } = await import('../src/utils/privateConfig.ts');
  const hp = { schedules: {}, notices: { 24: [1], 'dept/9': [2] }, lastSeenArtclNo: { 24: 5, 'dept/9': 7 }, readBaseline: { 'dept/9': 3 } };
  const schoolSt = { homepage: hp, schoolReads: { '24_5': true, 'dept/9_7': true } };
  assert.deepStrictEqual(stripPrivateSchool({ schoolDeptAuto: 'dept/9' }, schoolSt), {
    homepage: { schedules: {}, notices: { 24: [1] }, lastSeenArtclNo: { 24: 5 }, readBaseline: {} }, schoolReads: { '24_5': true } });
  assert.deepStrictEqual(stripPrivateSchool({}, schoolSt), schoolSt);

  // 할 일 순서: 마감 전(빠른 순, 마감 없음은 뒤) → 마감 지남(최근 순) → 끝냄
  const { compareDue } = await import('../src/utils/lmsItems.ts');
  const due = [['doneNone', true, Infinity], ['done', true, 9], ['old', false, 1], ['none', false, Infinity], ['past', false, 4], ['soon', false, 6], ['later', false, 8]].map(([id, done, ms]) => ({ id, done, ms }));
  assert.deepStrictEqual(due.sort((a, b) => compareDue(a, b, 5)).map(x => x.id), ['soon', 'later', 'none', 'past', 'old', 'done', 'doneNone']);
  // 21일 00:00 마감은 20일까지: 20일에는 오늘, 19일에는 1일 전
  const { dueDayGap } = await import('../src/components/TodoAgenda.tsx');
  const midnight = new Date(2026, 11, 21).getTime();
  assert.deepStrictEqual([dueDayGap(midnight, new Date(2026, 11, 20, 13).getTime()), dueDayGap(midnight, new Date(2026, 11, 19, 13).getTime()), dueDayGap(NaN, 0)], [0, 1, Infinity]);

  // 편입 인정학점: 과목 목록에 없는 만큼 있을 때만 더함. 계열공통 기준은 전공으로
  const tc = [{ compDiv: '교선', courseNm: 'a', credits: 40 }, { compDiv: '전선', courseNm: 'b', credits: 15 }, { compDiv: '일선', courseNm: 'c', credits: 10 }];
  const adj = (total, ctx, credits = tc) => {
    const gs = sum([sub('전선', 30), sub('교선', 10)], total);
    const r = gr.adjustGraduation(HsctisScraperService.applyGradesToGraduation(base, gs), gs, rec({}), ctx, credits);
    return [r.transfer?.state, r.grad.totalAcquiredCredits, r.grad.majorAcquiredCredits, r.grad.majorRequiredCredits, r.grad.commonRequiredCredits, r.grad.generalRequiredCredits];
  };
  assert.deepStrictEqual(adj(105, real('2')), ['added', 100, 45, 60, 0, 35], '교양 50 중 45까지만');
  assert.deepStrictEqual(adj(40, real('2')), ['separate', 40, 30, 60, 0, 35], '총 취득학점에 없으면 더하지 않음');
  assert.deepStrictEqual(adj(105, real('1')), [undefined, 40, 30, 24, 36, 35], '신입은 그대로');
  assert.deepStrictEqual(adj(40, real('2', entry('입학', '학사편입학')), undefined).slice(0, 1).concat(adj(40, real('2', entry('입학', '학사편입학')), [])[5]), ['separate', 0]);
  assert.deepStrictEqual(sr.parseTransferCredits({ datasets: { output1: [{ COPL_GBNM: '교필', COURSE_NM: '채플', PNT: '(0)' }, { COPL_GBNM: '교선', COURSE_NM: 'x', PNT: '30' }] } }), [{ compDiv: '교선', courseNm: 'x', credits: 30 }]);
  console.log('  -> Test 51-2 Special student cases PASSED');
}

// -------------------------------------------------------------
// Test 52: 학사 규정 고정 데이터 — 학번 구간별 기준, 학생별 기준, 교양필수 표, 원문 주소
// -------------------------------------------------------------
console.log('\nTest 52: Academic rules by admission year...');
{
  const ar = await import('../src/data/academicRules.ts');
  const gr = await import('../src/utils/graduationCheck.ts');

  // 학번 구간 경계
  assert.deepStrictEqual([2014, 2015, 2026].map(y => ar.pickByYear(ar.GRADUATION_CREDITS, y)), [140, 130, 130]);
  assert.deepStrictEqual([2016, 2017, 2022, 2023, 2026].map(y => ar.pickByYear(ar.GENERAL_CREDITS, y).max), [45, 49, 49, 45, 45]);
  assert.strictEqual(ar.pickByYear(ar.GENERAL_CREDITS, null), null);
  assert.strictEqual(ar.pickByYear(ar.EXTRA_CURRICULAR, 2016), null, '2016학번까지 비교과 졸업인증 없음');
  assert.deepStrictEqual(ar.pickByYear(ar.EXTRA_CURRICULAR, 2018), { points: 300, semesters: 3 });
  assert.ok(ar.pickByYear(ar.GRADUATION_CREDIT_PDFS, 2021).includes('2019~2022'));
  assert.ok(ar.pickByYear(ar.GRADUATION_CREDIT_PDFS, 2026).includes('2023~2025'), '2026학번은 마지막 구간 적용');

  // 2017학번부터 매년 모든 학번 기준이 비지 않음
  for (let y = 2017; y <= 2026; y++) {
    const r = ar.rulesFor({ admissionYear: y, transfer: false, theology: false });
    assert.ok(r.graduationCredits && r.generalCredits && r.graduationCreditPdf && r.extraCurricular && r.earlyGraduation.minGpa, `${y}학번 기준`);
  }
  assert.deepStrictEqual(ar.rulesFor({ admissionYear: 2015, transfer: true, theology: false }), {
    graduationCredits: 130, generalCredits: { min: 35, max: 45 }, graduationCreditPdf: ar.pickByYear(ar.GRADUATION_CREDIT_PDFS, 2015),
    extraCurricular: null, earlyGraduation: { allowed: false, minGpa: 4.0 }, deptTransferMinSemesters: 1, generalLeaveMax: 3,
  });
  const unknown = ar.rulesFor({ admissionYear: null, transfer: null, theology: null });
  assert.deepStrictEqual([unknown.graduationCredits, unknown.earlyGraduation.allowed, unknown.generalLeaveMax], [null, null, null]);

  // 교양필수 표
  const ctx = (admissionYear, transfer, theology) => ({ admissionYear, transfer, theology });
  assert.strictEqual(ar.requiredCourseCount('채플', ctx(2024, false, false)), 4);
  assert.strictEqual(ar.requiredCourseCount('채플', ctx(2024, false, true)), 8);
  assert.strictEqual(ar.requiredCourseCount('채플', ctx(2024, true, true)), 4);
  assert.strictEqual(ar.requiredCourseCount('채플', ctx(2024, false, null)), null, '소속을 모르면 판단 보류');
  assert.strictEqual(ar.requiredCourseCount('진로와상담', ctx(2015, false, false)), 0);
  assert.strictEqual(ar.requiredCourseCount('진로와상담', ctx(2016, true, false)), 2);
  assert.strictEqual(ar.requiredCourseCount('글쓰기의기초', ctx(2023, true, false)), 0, '편입생 면제');
  assert.strictEqual(ar.requiredCourseCount('글쓰기의기초', ctx(null, false, false)), null);
  assert.strictEqual(ar.requiredCourseCount('성서입문', ctx(2020, false, false)), 0);
  assert.strictEqual(ar.requiredCourseCount('없는과목', ctx(2020, false, false)), null);

  // 비고를 해석하지 못하면 표로 보충 (비고가 비어 있는 채플)
  const st = gr.checkRequiredCourses([{ name: '채플', category: '교양필수', completedCount: 1, earned: '', unit: '과목', note: '' }], ctx(2024, false, true));
  assert.deepStrictEqual([st[0].applies, st[0].requiredCount, st[0].remaining], [true, 8, 7], '비고에 과목 수가 없으면 표(신학대학 8과목)로');
  const st3 = gr.checkRequiredCourses([{ name: '채플', category: '교양필수', completedCount: 1, earned: '', unit: '과목', note: '' }], ctx(2024, false, null));
  assert.deepStrictEqual([st3[0].applies, st3[0].remaining], [null, null], '소속을 모르면 보류');
  const st4 = gr.checkRequiredCourses([{ name: '새교양필수', category: '교양필수', completedCount: 0, earned: '', unit: '과목', note: '' }], ctx(2024, false, false));
  assert.deepStrictEqual([st4[0].applies, st4[0].requiredCount, st4[0].remaining], [true, 1, 1], '표에 없는 과목은 1과목');
  const st2 = gr.checkRequiredCourses([{ name: '진로와상담', category: '교양필수', completedCount: 1, earned: '', unit: '과목', note: '2016학번부터 4개 과목(편입생 2개 과목)' }], ctx(null, false, false));
  assert.deepStrictEqual([st2[0].applies, st2[0].remaining], [null, null], '학번을 모르면 표로도 판단 보류');

  // 주제별 안내: 모두 홈페이지 원문 주소와 요약이 있음
  assert.strictEqual(ar.RULE_TOPICS.length, 11);
  assert.strictEqual(new Set(ar.RULE_TOPICS.map(t => t.id)).size, 11);
  for (const t of ar.RULE_TOPICS) {
    assert.ok(/^https:\/\/www\.hs\.ac\.kr\/kor\/49\d\d\/subview\.do$/.test(t.url), t.id);
    assert.ok(t.points.length >= 2 && t.regulation, t.id);
  }
  assert.ok(ar.RULES_DISCLAIMER.includes('교무팀'));
  console.log('  -> Test 52 Academic rules PASSED');
}

// -------------------------------------------------------------
// Test 53: 학교 일정 알림 — 카테고리 분류, 기본 모두 꺼짐, 일정별로 켜고 끄기 (화면 개편 5단계)
// -------------------------------------------------------------
console.log('\nTest 53: School schedule alerts by category...');
{
  const sch = await import('../src/utils/schedule.ts');
  const c = sch.categorizeSchedule;
  assert.strictEqual(c('2027-1학기 휴학 신청'), 'record');
  assert.strictEqual(c('특화전공결과조회'), 'record', "'공결'(수업)에 걸리지 않음");
  assert.strictEqual(c('복수전공 신청'), 'record');
  assert.strictEqual(c('생활관비 납부'), 'other', '생활관은 등록금이 아니라 기타');
  assert.strictEqual(c('국가장학금 2차 신청'), 'tuition');
  assert.strictEqual(c('1학기 등록금 납부'), 'tuition');
  assert.strictEqual(c('수강신청'), 'class', "'수강신청'의 '등록'이 아님");
  assert.strictEqual(c('성적 이의신청'), 'class');
  assert.strictEqual(c('개교기념일'), 'other');
  // 2027-01-01 실제 일정에서 잘못 분류되던 제목 (5개 분류로 바꾸며 고침)
  for (const [t, want] of [
    ['수강신청기간(재학,복학)', 'class'], ['예비수강신청기간(재학,복학)', 'class'], ['수업일수 1/4선', 'class'], ['이수구분 변경신청', 'class'],
    ['2학기 개강일, 수업시작일', 'class'], ['3.1절, 1학기 개강일', 'class'], ['복학,휴학기간', 'record'], ['다전공, 재입학 신청기간', 'record'],
    ['2026학년도 전기학위수여식', 'record'], ['성빈학사 입사비납부조회', 'other'], ['신입생 입학식 및 오리엔테이션', 'other'],
    ['교육비납입증명서(연말정산학부)', 'tuition'], ['국가근로장학신청기간', 'tuition'], ['등록기간', 'tuition'],
    ['근로자의 날', 'holiday'], ['대체휴일(2.9)', 'holiday'], ['설연휴(2.6~8)', 'holiday'], ['한글날(10.9)', 'holiday'], ['신정(1.1)', 'holiday'], ['추석 연휴 보강', 'class'],
  ]) assert.strictEqual(c(t), want, t);
  assert.ok(!sch.SCHEDULE_CATEGORIES.some(x => x.id === 'holiday') && sch.SCHEDULE_CATEGORIES.length === 5);
  assert.deepStrictEqual(sch.migrateAlertCategories(['class', 'scholarship', 'tuition', 'major', 'dorm']), ['class', 'tuition', 'record', 'other'], '합쳐진 카테고리로 옮김');
  const same = ['class', 'record'];
  assert.strictEqual(sch.migrateAlertCategories(same), same, '바꿀 것이 없으면 그대로');
  assert.strictEqual(sch.migrateAlertCategories(undefined), undefined);
  assert.strictEqual(sch.scheduleCategoryOf({ title: 'x', category: 'major' }), 'record', '예전 DB 행의 카테고리');
  const hol = (title, startDate, endDate) => ({ id: title, title, startDate, endDate, source: 'homepage', deadlineMs: 0, long: false });
  assert.deepStrictEqual(sch.holidaysOf([hol('설연휴(2.6~8)', '2027-02-06', '2027-02-08'), hol('3.1절, 1학기 개강일', '2026-03-01', '2026-03-31'), hol('중간고사기간', '2026-04-21', '2026-04-27')]),
    [{ name: '설연휴', startDate: '2027-02-06', endDate: '2027-02-08' }, { name: '3.1절', startDate: '2026-03-01', endDate: '2026-03-01' }]);

  const day = 864e5;
  const now = new Date(2026, 10, 28, 12).getTime();
  const iso = d => { const x = new Date(now + d * day); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const homepage = { lastSeenArtclNo: {}, notices: {}, schedules: { 2026: [
    { id: 'e1', title: '2027-1학기 휴학 신청', startDate: iso(-1), endDate: iso(3), rawDate: '' },
    { id: 'e2', title: '중간고사', startDate: iso(5), endDate: iso(9), rawDate: '' },
  ] } };
  const periods = [{ id: 'p1', code: 'X', name: '복수전공 신청', group: '학부생서비스', target: 'IS', year: '2026', semester: '2', startDate: iso(-1), endDate: iso(4), menuCd: '', always: false, endDateFixed: false }];
  const ids = prefs => sch.buildScheduleAlertReminders(homepage, periods, prefs, now).map(r => r.id);
  assert.deepStrictEqual(ids({}), [], '기본은 모두 꺼짐');
  assert.deepStrictEqual(ids({ scheduleAlertCategories: ['record'] }), ['hp_schedule_e1', 'hs_period_p1']);
  assert.deepStrictEqual(ids({ scheduleAlertCategories: ['tuition', 'class'] }), []);
  assert.deepStrictEqual(ids({ scheduleAlertCategories: ['record'], scheduleAlertOverrides: { hp_schedule_e1: false } }), ['hs_period_p1'], '일정별로 끈 값이 카테고리보다 우선');
  assert.deepStrictEqual(ids({ scheduleAlertOverrides: { hp_schedule_e2: true } }), ['hp_schedule_e2'], '후보가 아닌 일정(시험)도 직접 켜면 마감 알림');
  const forced = sch.buildScheduleAlertReminders(homepage, periods, { scheduleAlertOverrides: { hp_schedule_e2: true } }, now)[0];
  assert.strictEqual(forced.deadlineMs, new Date(now + 9 * day).setHours(18, 0, 0, 0), '종료일 18시');
  assert.deepStrictEqual(ids({ scheduleAlertOverrides: { hp_schedule_gone: true } }), [], '없는 일정은 무시');
  // 상세 화면 토글: 후보가 아닌 일정(시험)은 카테고리를 켜도 꺼짐으로 보여야 실제 예약과 같음
  const cand = sch.scheduleAlertCandidateIds(homepage, periods, now);
  assert.ok(cand.has('hp_schedule_e1') && cand.has('hs_period_p1') && !cand.has('hp_schedule_e2'));
  assert.strictEqual(sch.isScheduleAlertOn({ id: 'hp_schedule_e2', title: '중간고사' }, { scheduleAlertCategories: ['class'] }, cand.has('hp_schedule_e2')), false);
  // 홈페이지 강의평가와 겹치는 종합정보 강의평가: 홈페이지 쪽이 후보로 알림 (양쪽 다 빠지지 않음)
  const hp2 = { lastSeenArtclNo: {}, notices: {}, schedules: { 2026: [{ id: 'e3', title: '강의평가', startDate: iso(-1), endDate: iso(4), rawDate: '' }] } };
  const p2 = [{ ...periods[0], id: 'p2', name: '강의평가(학부)' }];
  assert.deepStrictEqual(sch.buildScheduleAlertReminders(hp2, p2, { scheduleAlertCategories: ['class'] }, now).map(r => r.id), ['hp_schedule_e3']);
  assert.strictEqual(sch.periodItemId(p2[0], hp2.schedules[2026]), 'hp_schedule_e3', '열림 알림 id도 화면 항목 id');
  const ap = await import('../src/utils/applicationPeriods.ts');
  assert.ok(ap.isOpenAlertName('등록금 분납 신청') && ap.isOpenAlertName('1학기 등록금 납부'));
  const late = new Date(now + 4 * day).setHours(19, 0, 0, 0);
  assert.deepStrictEqual(ap.findNewlyOpenedPeriods(periods, [], late), [], '마감(18시) 뒤에는 열림 알림 안 함');
  console.log('  -> Test 53 School schedule alerts PASSED');
}

// -------------------------------------------------------------
// Test 54: 오늘 화면의 다가오는 학교 일정 (화면 개편 7단계)
// -------------------------------------------------------------
console.log('\nTest 54: Upcoming schedule...');
{
  const sch = await import('../src/utils/schedule.ts');
  const now = new Date(2026, 10, 28, 12).getTime();
  const it = (id, s, e, long = false) => ({ id, title: id, startDate: s, endDate: e, source: 'homepage', deadlineMs: new Date(e + 'T18:00:00').getTime(), long });
  const items = [
    it('far', '2026-12-10', '2026-12-12'),
    it('soon', '2026-12-02', '2026-12-04'),
    it('ending', '2026-11-20', '2026-11-30'),
    it('ongoingLong', '2026-11-01', '2026-12-20'),
    it('always', '2026-11-25', '2026-11-29', true),
    it('past', '2026-11-20', '2026-11-27'),
  ];
  assert.deepStrictEqual(sch.upcomingForHome(items, now).map(i => i.id), ['ending', 'soon']);
  console.log('  -> Test 54 Upcoming schedule PASSED');
}

// -------------------------------------------------------------
// Test 56: 먼저 볼 것 판정, 학교 공지 읽음, 시간표–LMS 과목 연결, 다음 수업, 달력 줄
// -------------------------------------------------------------
console.log('\nTest 56: New screens rules...');
{
  const { noticeReason, needsConfirm } = await import('../src/utils/noticeReason.ts');
  const why = (title, courseId = 'C1') => noticeReason({ title, courseId });
  assert.strictEqual(why('12월 14일 휴강 안내'), '휴강·수업 변경');
  assert.strictEqual(why('이번 주 ZOOM 수업으로 진행합니다'), '휴강·수업 변경');
  assert.strictEqual(why('과제 3 제출기한 연장'), '마감 변경');
  assert.strictEqual(why('기말고사 범위'), '시험');
  assert.strictEqual(why('강의실 변경 공지'), '장소·시간 변경');
  assert.strictEqual(why('[긴급] 확인 바랍니다'), '확인 필요');
  assert.strictEqual(why('중요한 자료 올립니다'), null);
  assert.strictEqual(why('과제 2 제출 안내'), null);
  assert.strictEqual(why('온라인 강의 시스템 휴강 안내', 'PORTAL_LMS'), null, 'LMS 전체 공지는 해당 없음');
  const nowMs = new Date(2026, 11, 11, 9).getTime();
  const n = { id: 'n1', courseId: 'C1', title: '휴강 안내', dateStr: '2026.12.10' };
  assert.strictEqual(needsConfirm(n, new Set(), nowMs), true);
  assert.strictEqual(needsConfirm(n, new Set(['n1']), nowMs), false, '확인하면 빠짐');
  assert.strictEqual(needsConfirm({ ...n, dateStr: '2026.10.01' }, new Set(), nowMs), false, '오래된 공지는 올리지 않음');
  const { noticeBoard, noticeTag } = await import('../src/utils/noticeReason.ts');
  assert.strictEqual(needsConfirm({ ...n, mark: false }, new Set(), nowMs), false, '직접 해제');
  assert.strictEqual(needsConfirm({ ...n, title: '자료', dateStr: '2026.09.01', mark: true }, new Set(['n1']), nowMs), true, '직접 표시하면 읽어도 남음');
  assert.deepStrictEqual([noticeTag({ ...n, title: '자료', mark: true }), noticeTag({ ...n, mark: false }), noticeTag(n)], ['중요', null, '휴강·수업 변경']);
  assert.deepStrictEqual(
    [['C1', '운영체제'], ['PORTAL_LMS', '이러닝 공지'], ['PORTAL_LMS', '교수학습 공지']].map(([courseId, courseNm]) => noticeBoard({ courseId, courseNm })),
    ['과목', 'LMS 안내', '학습지원']
  );

  const sr = await import('../src/utils/schoolRead.ts');
  const from = sr.initialSchoolReadFrom(nowMs);
  assert.strictEqual(from, '20261208');
  const sn = (artclNo, dateStr) => ({ boardId: '274', artclNo, title: 't', dateStr });
  const st = { schoolReadFrom: from, schoolReads: { '274_3': true, '274_1': false } };
  assert.strictEqual(sr.isSchoolRead(sn('0', '2026.12.07'), st), true, '기준일 전 글은 읽음');
  assert.strictEqual(sr.isSchoolRead(sn('1', '2026.12.07'), st), false, '직접 안 읽음으로 돌린 글');
  assert.strictEqual(sr.isSchoolRead(sn('2', '2026.12.10'), st), false);
  assert.strictEqual(sr.isSchoolRead(sn('3', '2026.12.10'), st), true);
  assert.deepStrictEqual(sr.pruneSchoolReads(st.schoolReads, [sn('3', '')]), { '274_3': true });

  const { matchCourse } = await import('../src/utils/courseMatch.ts');
  const c = (course_id, course_nm, prof_nm = '') => ({ course_id, course_nm, prof_nm, class_no: '1' });
  const cs = [c('1', '운영체제', '김'), c('2', '데이터베이스 (01분반)', '이'), c('3', '영어회화', '박'), c('4', '영어회화', '최'), c('5', '컴퓨터구조및설계', '정')];
  const m = (subjectNm, profNm = '') => matchCourse({ subjectNm, profNm }, cs)?.course_id ?? null;
  assert.strictEqual(m('운영 체제'), '1');
  assert.strictEqual(m('데이터베이스'), '2');
  assert.strictEqual(m('영어회화', '최'), '4', '같은 이름이면 교수로');
  assert.strictEqual(m('영어회화'), null, '어느 분반인지 모르면 잇지 않음');
  assert.strictEqual(m('컴퓨터구조'), '5');
  assert.strictEqual(m('채플'), null);

  const { subjectColors } = await import('../src/utils/subjectTheme.ts');
  const col = subjectColors(cs, ['운영체제', '데이터베이스', '컴퓨터구조', '자료구조', '채플'].map(subjectNm => ({ subjectNm, profNm: '' })));
  assert.strictEqual(new Set(col.bySubject.values()).size, 5, '과목 색이 겹치지 않음');
  assert.strictEqual(col.bySubject.get('채플'), 8);
  assert.strictEqual(col.byCourse.get('1'), col.bySubject.get('운영체제'), '이어진 LMS 과목은 같은 색');
  assert.strictEqual(new Set(col.byCourse.values()).size, 5);

  const { nextClass } = await import('../src/components/TimetableBoard.tsx');
  const slot = (dayOfWeek, startMinutes, endMinutes, subjectNm) => ({ id: subjectNm, dayOfWeek, startMinutes, endMinutes, subjectNm, profNm: '', classroom: '', timeStr: '', period: 1, startTime: '', endTime: '' });
  const tt = [slot(5, 600, 675, '금요일'), slot(1, 540, 615, '월요일')];
  const nx = (h, mi) => { const r = nextClass(tt, new Date(2026, 11, 11, h, mi)); return [r.item.subjectNm, r.inDays, r.ongoing]; };
  assert.deepStrictEqual(nx(9, 0), ['금요일', 0, false]);
  assert.deepStrictEqual(nx(10, 30), ['금요일', 0, true]);
  assert.deepStrictEqual(nx(12, 0), ['월요일', 3, false]);
  assert.strictEqual(nextClass([], new Date()), null);

  const { assignLanes } = await import('../src/components/ScheduleCalendar.tsx');
  assert.deepStrictEqual(assignLanes([{ from: 1, to: 5 }, { from: 2, to: 3 }, { from: 4, to: 6 }, { from: 6, to: 7 }]).map(r => r.lane), [0, 1, 1, 0]);

  const { buildNewsRows } = await import('../src/components/NewsInbox.tsx');
  const state = { notices: [n, { ...n, id: 'n2', title: '자료', courseNm: '과목' }], homepage: { notices: { 274: [sn('2', '2026.12.10')] } }, ...st };
  assert.deepStrictEqual(buildNewsRows(state, new Set(['n2']), 'all', nowMs).map(r => [r.key, r.read, r.pinned]), [['n1', false, true], ['n2', true, false], ['school_274_2', false, false]]);
  assert.strictEqual(buildNewsRows(state, new Set(), 'school', nowMs).length, 1);
  assert.strictEqual(buildNewsRows(state, new Set(), 'notices', nowMs).length, 2);
  console.log('  -> Test 56 New screens rules PASSED');
}

// ============================================================================
// Test 55: 디자인 토큰 — 색 역할 짝 명도 대비 (라이트·다크), 마감 단계 판정
// ============================================================================
console.log('\nTest 55: Design token contrast & urgency...');
{
  const css = fs.readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  const block = sel => {
    const m = css.match(new RegExp(`(^|\\n)${sel.replace('.', '\\.')}\\s*\\{([^}]*)\\}`));
    assert.ok(m, `index.css 에 ${sel} 블록 없음`);
    return Object.fromEntries([...m[2].matchAll(/--([\w-]+):\s*([^;]+);/g)].map(x => [x[1], x[2].trim()]));
  };
  const rootVars = block(':root');
  const darkVars = block('.dark');
  const lum = ([r, g, b]) => {
    const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

  // 글자/배경 짝과 최소 대비 (v2 --rgb-* 시맨틱 토큰, 라이트·다크)
  const PAIRS = [
    ['rgb-ink', 'rgb-bg', 4.5], ['rgb-ink', 'rgb-surface', 4.5], ['rgb-ink', 'rgb-surface-2', 4.5],
    ['rgb-ink-2', 'rgb-bg', 4.5], ['rgb-ink-2', 'rgb-surface', 4.5], ['rgb-ink-2', 'rgb-surface-2', 4.5],
    ['rgb-ink-3', 'rgb-bg', 4.5], ['rgb-ink-3', 'rgb-surface', 4.5], ['rgb-ink-3', 'rgb-surface-2', 3],
    ['rgb-on-accent', 'rgb-accent', 4.5], ['rgb-accent-ink', 'rgb-accent-soft', 4.5],
    ['rgb-accent', 'rgb-bg', 4.5], ['rgb-accent', 'rgb-surface', 4.5],
    ['rgb-urgent', 'rgb-bg', 4.5], ['rgb-urgent', 'rgb-urgent-soft', 4.5],
    ['rgb-soon-ink', 'rgb-bg', 4.5], ['rgb-soon-ink', 'rgb-soon-soft', 4.5],
    ['rgb-ok', 'rgb-bg', 4.5], ['rgb-ok', 'rgb-ok-soft', 4.5],
    ['rgb-info', 'rgb-bg', 4.5], ['rgb-info', 'rgb-info-soft', 4.5],
  ];
  const failures = [];
  for (const [mode, vars] of [['light', rootVars], ['dark', { ...rootVars, ...darkVars }]]) {
    const resolve = name => {
      const v = vars[name];
      assert.ok(v, `${mode}: --${name} 정의 없음`);
      const nums = v.replace(/\/\*.*?\*\//g, '').trim().split(/\s+/).map(Number);
      assert.ok(nums.length === 3 && nums.every(n => n >= 0 && n <= 255), `${mode}: --${name} 값 '${v}'`);
      return nums;
    };
    for (const [fg, bg, min] of PAIRS) {
      const r = ratio(resolve(fg), resolve(bg));
      if (r < min) failures.push(`${mode}: ${fg} on ${bg} = ${r.toFixed(2)} (< ${min})`);
    }
  }
  assert.deepStrictEqual(failures, [], '대비 부족:\n' + failures.join('\n'));

  const { urgencyOf } = await import('../src/utils/urgency.ts');
  const now = new Date(2026, 10, 29, 9).getTime();
  const at = (d, h) => new Date(2026, 10, 29 + d, h).getTime();
  assert.strictEqual(urgencyOf(at(0, 23), false, now), 'urgent', '오늘 마감');
  assert.strictEqual(urgencyOf(at(1, 23), false, now), 'urgent', '내일 마감 (달력 기준, 38시간 남음)');
  assert.strictEqual(urgencyOf(at(3, 12), false, now), 'soon');
  assert.strictEqual(urgencyOf(at(5, 12), false, now), 'normal');
  assert.strictEqual(urgencyOf(at(0, 8), false, now), 'overdue');
  assert.strictEqual(urgencyOf(at(0, 8), true, now), 'done', '완료가 마감 지남보다 우선');
  assert.strictEqual(urgencyOf(NaN, false, now), 'none');
  console.log('  -> Test 55 Design tokens PASSED');
}

// -------------------------------------------------------------
// Test 57: 학교 새 글 출처 — K2Web 카드형·언론 보도, 도서관, SW사업단, 일자리센터, 학보 RSS, 학과 자동 추적
// (HTML 모양은 2026-12-12 실제 사이트에서 확인한 것, 사람 이름만 바꿈)
// -------------------------------------------------------------
console.log('\nTest 57: School sources...');
{
  const hp = await import('../src/services/homepageScraper.ts');
  const ss = await import('../src/services/schoolSources.ts');
  const { SCHOOL_SOURCES, sourceById, deptSourcesFor, BASE_SOURCES } = await import('../src/data/schoolSources.ts');

  // 출처 id는 겹치지 않고, 처음부터 있던 5개는 번호 그대로
  assert.strictEqual(new Set(SCHOOL_SOURCES.map(s => s.id)).size, SCHOOL_SOURCES.length);
  assert.deepStrictEqual(BASE_SOURCES.map(s => s.id), ['24', '273', '274', '275', '276']);
  assert.deepStrictEqual(hp.HOMEPAGE_BOARDS[2], { id: '274', name: '학사', menuId: '4956' });
  for (const s of SCHOOL_SOURCES.filter(s => s.kind === 'k2')) assert.ok(s.site && s.bbs && s.menuId, `${s.id} K2Web 정보`);

  // 카드형 게시판 (학과): 날짜 없음, 제목은 말머리 포함
  const cardHtml = `<ul class="_wizOdr artclList artclHorNum1">
    <li class=""> <a href="/bbs/aisw/3140/338632/artclView.do" onclick="jf_viewArtcl('aisw', '3140', '338632')" class="artclLinkView">
      <div class="thumbnail"> </div> <div class="artclInfo"> <div class="artclTitle"> <strong>졸업요건(학적) 설명회 (11/24~25, 점심 제공)</strong> </div>
      <dl> <dt>작성자</dt> <dd> 김조교 </dd> </dl> <dl> <dt>조회수</dt> <dd> 115 </dd> </dl> </div>
      <div class="artclContent"> 본문 미리보기 <ul><li>목록</li></ul> </div> </a> </li>
    <li class=""> <a href="/bbs/sis/3060/318632/artclView.do" onclick="jf_viewArtcl('sis', '3060', '318632')" class="artclLinkView">
      <div class="artclInfo"> <div class="artclTitle"> [자전학생회] <strong>2026 봄 사진 콘테스트</strong> </div> </div> </a> </li></ul>`;
  const card = hp.parseBoardList(cardHtml, 'aisw/3140');
  assert.strictEqual(card.length, 2, '본문 안의 <li>는 글이 아님');
  assert.deepStrictEqual([card[0].artclNo, card[0].title, card[0].author, card[0].dateStr, card[0].pinned], ['338632', '졸업요건(학적) 설명회 (11/24~25, 점심 제공)', '김조교', '', false]);
  assert.strictEqual(card[1].title, '[자전학생회] 2026 봄 사진 콘테스트');
  // 휴대폰 화면 주소: 그 사이트의 메뉴 화면 (2026-12-12 이 주소로 글이 열리는 것 확인)
  assert.strictEqual(card[0].url, 'https://www.hs.ac.kr/aisw/16921/subview.do?enc=' + encodeURIComponent(btoa('fnct1|@@|' + encodeURIComponent('/bbs/aisw/3140/338632/artclView.do?'))));

  // 표형 다른 사이트 (생활관) + 언론 보도(href '#', 넷째 인자가 바깥 기사)
  const tr = (site, bbs, no, title, extra = '') => `<tr> <td class="_artclTdNum">1</td> <td class="_artclTdTitle"> <a href="${extra ? '#' : `/bbs/${site}/${bbs}/${no}/artclView.do`}" onclick="jf_viewArtcl('${site}', '${bbs}', '${no}'${extra ? `, '${extra}'` : ''})" class="artclLinkView"> <strong>${title}</strong> </a> </td>
    <td class="_artclTdWriter"> 담당자 </td> <td class="_artclTdRdate">2026.12.04</td> </tr>`;
  const dorm = hp.parseBoardList(`<table><tbody>${tr('domitory', '1371', '338785', '[공지] 동계방학 단기입사 환불')}</tbody></table>`, 'domitory/1371');
  assert.deepStrictEqual([dorm[0].artclNo, dorm[0].dateStr], ['338785', '2026.12.04']);
  assert.ok(dorm[0].url.startsWith('https://www.hs.ac.kr/domitory/8191/subview.do?enc='));
  const press = hp.parseBoardList(`<table><tbody>${tr('kor', '278', '338859', '[뉴스1] 피해자 구제 논의', 'https://www.news1.kr/local/6382311')}</tbody></table>`, '278');
  assert.deepStrictEqual([press[0].artclNo, press[0].extUrl, press[0].url], ['338859', 'https://www.news1.kr/local/6382311', 'https://www.news1.kr/local/6382311']);
  // 모르는 다른 사이트 게시판은 서버가 알맞은 화면으로 보내도록
  assert.strictEqual(hp.noticeViewUrl({ boardId: 'foo/12', artclNo: '9' }), 'https://www.hs.ac.kr/bbs/foo/12/9/artclView.do?layout=unknown');

  // 도서관
  const lib = ss.parseHslibList(`<table><tbody>
    <tr onclick="go_view('4976','default_notice_view');"> <th>157</th> <td class="text-left"> <a href="#link"> <span class="socialHSLIB">공지</span>2027년&nbsp;2월&nbsp;학위논문&nbsp;제출&nbsp;안내<span class="icon_list_new">N</span> </a>
      <ul class="mobile_board_info visible-xs-block visible-sm-block"> <li>2026-12-10</li> </ul> </td> <td class="hidden-xs hidden-sm">2026-12-10</td> <td class="hidden-xs hidden-sm">27</td> </tr>
    <tr onclick="go_view('4700','default_academicnotice_view');"> <th><img alt="공지"></th> <td class="text-left"> <a href="#link">이용 안내</a> </td> <td class="hidden-xs hidden-sm">2026-03-02</td> </tr>
  </tbody></table>`, 'lib/notice');
  assert.deepStrictEqual(lib.map(n => [n.artclNo, n.title, n.dateStr, n.pinned]), [['4976', '2027년 2월 학위논문 제출 안내', '2026.12.10', false], ['4700', '이용 안내', '2026.03.02', true]]);
  assert.strictEqual(lib[0].url, 'https://hslib.hs.ac.kr/sb/default_notice_view.mir?sb_no=4976');
  assert.strictEqual(lib[1].url, 'https://hslib.hs.ac.kr/sb/default_academicnotice_view.mir?sb_no=4700');
  assert.strictEqual(hp.noticeViewUrl(lib[0]), lib[0].url, 'K2Web이 아니면 목록에서 만든 주소 그대로');
  // 실제 응답은 class='socialHSLIB'(작은따옴표), 제목에 &apos;
  const lib2 = ss.parseHslibList(`<tr onclick="go_view('4975','default_notice_view');"> <th>1</th> <td class="text-left"> <a href="#link" > <span class='socialHSLIB'>공지</span>&apos;서가&apos; 근로&#8231;장학생 </a> </td> </tr>`, 'lib/notice');
  assert.strictEqual(lib2[0].title, "'서가' 근로‧장학생");
  assert.strictEqual(hp.parseBoardList(`<table><tbody>${tr('kor', '278', '1', '경기언론인클럽, &apos;경기도형&apos;', 'https://x.kr/1')}</tbody></table>`, '278')[0].title, "경기언론인클럽, '경기도형'");

  // SW사업단 공지 (고정 글 bo_notice)
  const swRow = (no, title, pinned) => `<tr class="${pinned ? 'bo_notice' : ''}"> <td class="td_num2"> ${pinned ? '<strong class="notice_icon"><span>공지</span></strong>' : '283'} </td> <td class="td_subject"> <div class="bo_tit"> <a href="https://swuniv.hs.ac.kr/07_01/${no}"> <span class="ti">${title}</span> </a> </div> </td> <td class="td_name sv_use"><span class="sv_member">SW중심대학사업단</span></td> <td class="td_num">60</td> <td class="td_datetime">2026-12-10</td> </tr>`;
  const sw = ss.parseSwNoticeList(`<table><tbody>${swRow('329', '[공지] 장학금 신청 안내', true)}${swRow('326', '[홍보] 해커톤 &amp; 캠프', false)}</tbody></table>`, 'sw/notice');
  assert.deepStrictEqual(sw.map(n => [n.artclNo, n.title, n.pinned, n.dateStr]), [['329', '[공지] 장학금 신청 안내', true, '2026.12.10'], ['326', '[홍보] 해커톤 & 캠프', false, '2026.12.10']]);
  assert.strictEqual(sw[0].url, 'https://swuniv.hs.ac.kr/07_01/329');

  // SW사업단 프로그램 (카드 안의 <li>에 모집기간)
  const prog = ss.parseSwProgramList(`<ul><li><a href="?wr_id=1667&amp;cate=7&amp;page="> <div class="imgW"> <span class="tag register">접수중</span> <img src="x.png" alt=""> </div>
    <div class="txtW"> <p class="tag"></p> <p class="ti">「2026-2학기 SW포인트 장학금 신청」</p> <ul class="infoW"> <li class="register"> <p class="ti">모집기간</p> <p class="date">2026-12-01 09:00 ~ <br>2026-12-15 23:50</p> </li> </ul> </div> </a> </li></ul>`, 'sw/program');
  assert.deepStrictEqual(prog, [{ boardId: 'sw/program', artclNo: '1667', title: '「2026-2학기 SW포인트 장학금 신청」', author: '접수중', dateStr: '2026.12.01', pinned: false,
    url: 'https://swuniv.hs.ac.kr/06/01.php?wr_id=1667', period: '2026-12-01 09:00 ~ 2026-12-15 23:50' }]);

  // 일자리센터 (JSON, 문자열로 와도)
  const jb = ss.parseJobBoard(JSON.stringify({ code: 1, body: { total_count: 1, list: [{ id: '5647', board_id: '1000', title: '[홍보] 아카데미 모집 ', registered_date: '2026-12-07 10:50:08' }] } }), 'job/board');
  assert.deepStrictEqual([jb[0].artclNo, jb[0].title, jb[0].dateStr, jb[0].url], ['5647', '[홍보] 아카데미 모집', '2026.12.07', 'https://job.hs.ac.kr/?m1=board&m2=board_detail&menu_id=1029&board_content_id=5647&board_id=1000']);
  const jp = ss.parseJobPosting({ body: { list: [
    { id: 1305, title: '인턴십 채용', company_name: '회사', posting_start_date: '2026-12-01 00:00:00', posting_end_date: '2026-12-20 23:59:59', registered_date: '2026-12-01 09:00:00' },
    { id: 1306, title: '상시 채용', posting_start_date: '2026-12-02 00:00:00', posting_end_date: '9999-12-30 00:00:00' },
  ] } }, 'job/posting');
  assert.deepStrictEqual(jp.map(n => [n.artclNo, n.author, n.period, n.dateStr]), [['1305', '회사', '2026.12.01 ~ 2026.12.20', '2026.12.01'], ['1306', '', '2026.12.02 ~ 상시', '2026.12.02']]);
  assert.strictEqual(jp[0].url, 'https://job.hs.ac.kr/?m1=recruitment&m2=recruitment_info&menu_id=1012&id=1305');
  assert.deepStrictEqual(ss.parseJobBoard('오류', 'job/board'), []);

  // 한신학보 RSS (http 링크 → https)
  const rss = ss.parseRss(`<rss><channel><title>한신학보</title><item><title><![CDATA[[633호] "엄마의 정성" 테리로제]]></title><link>http://him.hs.ac.kr/news/articleView.html?idxno=1547</link>
    <description>설명</description><author>기자</author><pubDate>2026-12-11 11:54:10</pubDate></item></channel></rss>`, 'him');
  assert.deepStrictEqual([rss[0].artclNo, rss[0].title, rss[0].dateStr, rss[0].url], ['1547', '[633호] "엄마의 정성" 테리로제', '2026.12.11', 'https://him.hs.ac.kr/news/articleView.html?idxno=1547']);


  // 리뷰 반영 (Gemini Neon): 카드형 본문 미리보기의 <table>, 바깥 주소의 &amp;, 태그가 아닌 <…>, 그누보드 변형, 이모지·16진수 엔티티
  const cardWithTable = cardHtml.replace('본문 미리보기', '<table><tbody><tr><td>졸업 학점</td></tr></tbody></table>');
  assert.strictEqual(hp.parseBoardList(cardWithTable, 'aisw/3140').length, 2, '미리보기 표 때문에 표형으로 잘못 보지 않음');
  assert.strictEqual(hp.parseBoardList(`<table><tbody>${tr('kor', '278', '2', '기사', 'https://n.kr/v?idx=1&amp;sec=2')}</tbody></table>`, '278')[0].url, 'https://n.kr/v?idx=1&sec=2');
  assert.strictEqual(ss.parseRss('<item><title><![CDATA[<기획> 학사 개편 &amp; 일정]]></title><link>http://him.hs.ac.kr/news/articleView.html?idxno=9</link></item>', 'him')[0].title, '<기획> 학사 개편 & 일정');
  assert.deepStrictEqual(ss.parseJobPosting({ body: { list: [{ id: 1, title: '<추천채용> 인턴', company_name: '<주>한신' }] } }, 'job/posting').map(n => [n.title, n.author]), [['<추천채용> 인턴', '<주>한신']]);
  assert.strictEqual(ss.parseJobBoard({ body: { list: [{ id: 5646, title: '고정', is_always_on_top: '1' }] } }, 'job/board')[0].pinned, true);
  const swOdd = ss.parseSwNoticeList(`<table><tbody>
    <tr class="even bo_notice"><td><a href="https://swuniv.hs.ac.kr/07_01/330?page=1"><span class="ti">새 고정 공지</span></a></td><td class="td_datetime">2026-12-12</td></tr>
    <tr class="odd"><td><a href="/07_01/330"><span class="ti">새 고정 공지</span></a></td></tr></tbody></table>`, 'sw/notice');
  assert.deepStrictEqual(swOdd.map(n => [n.artclNo, n.pinned]), [['330', true]], '여러 클래스·주소 뒤 파라미터·중복 행');
  const progOdd = ss.parseSwProgramList(`<div class="banner"><a href="?wr_id=1667"><p class="ti">모집기간</p></a></div>
    <ul><li><a class="card" href="?wr_id=1667&amp;cate=7" target="_self"><div class="txtW"><p class="ti">진짜 제목</p></div></a></li></ul>`, 'sw/program');
  assert.deepStrictEqual(progOdd.map(n => n.title), ['진짜 제목'], '카드가 아닌 링크는 건너뛰고, 다른 속성이 붙은 <a>도 읽음');
  assert.strictEqual(ss.parseRss('<item><title>&#128226; 장학 &#x27;안내&#x27;</title><link>https://him.hs.ac.kr/news/articleView.html?idxno=3</link></item>', 'him')[0].title, "📢 장학 '안내'");
  assert.strictEqual(hp.noticeViewUrl({ boardId: 'lib/notice', artclNo: '4976' }), '', 'K2Web이 아닌데 주소가 없으면 없는 K2Web 주소를 만들지 않음');

  // 새 글 판단은 출처 종류와 상관없이 같은 규칙
  assert.deepStrictEqual(hp.findNewNotices(sw, 327).map(n => n.artclNo), ['329']);

  // 학과 자동 추적: 학적의 학과·전공 이름으로
  assert.deepStrictEqual(deptSourcesFor('AI·SW학').map(s => s.id), ['aisw/3140']);
  assert.deepStrictEqual(deptSourcesFor('AI·SW계열', '인공지능').map(s => s.id), ['aisw/3140', 'aisw/3151']);
  assert.deepStrictEqual(deptSourcesFor('경영학과').map(s => s.id), ['inno/1615']);
  assert.deepStrictEqual(deptSourcesFor('국제관계학'), [], '없는 학과는 직접 고르기');
  assert.deepStrictEqual(deptSourcesFor(undefined, ''), []);
  assert.strictEqual(sourceById('lib/notice').kind, 'hslib');
  console.log('  -> Test 57 School sources PASSED');
}

// -------------------------------------------------------------
// Test 58: 켠 출처 받기 — 기본 5개 + 켠 출처, 새로 켠 출처는 바로, 끈 출처 지우기,
// 날짜 없는 카드형 글의 읽음 기준·처음 본 날, 학과 자동 켜기
// -------------------------------------------------------------
console.log('\nTest 58: Followed school sources...');
{
  const hp = await import('../src/services/homepageScraper.ts');
  const sr = await import('../src/utils/schoolRead.ts');
  const { followedSources, deptSourcesToEnable, sourceName } = await import('../src/data/schoolSources.ts');
  const { HttpClient } = await import('../src/services/httpClient.js');

  assert.deepStrictEqual(followedSources(undefined).map(s => s.id), ['24', '273', '274', '275', '276']);
  assert.deepStrictEqual(followedSources(['274', 'aisw/3140', 'gone/1']).map(s => s.id), ['24', '273', '274', '275', '276', 'aisw/3140'], '모르는 id는 버림');
  assert.strictEqual(sourceName('domitory/1371'), '생활관');
  assert.strictEqual(sourceName('gone/1'), '학교');

  // 학과 자동 켜기: 찾은 게시판만, 한 번 켠 것은 다시 켜지 않음, 전공이 늘면 그것만
  assert.strictEqual(deptSourcesToEnable(undefined, '국제관계학'), null);
  assert.deepStrictEqual(deptSourcesToEnable(undefined, 'AI·SW학'), { add: ['aisw/3140'], key: 'aisw/3140' });
  assert.strictEqual(deptSourcesToEnable('aisw/3140', 'AI·SW학'), null, '학생이 끈 뒤에도 다시 켜지 않음');
  assert.deepStrictEqual(deptSourcesToEnable('aisw/3140', 'AI·SW계열', '인공지능'), { add: ['aisw/3151'], key: 'aisw/3140,aisw/3151' });

  const card = (nos) => `<ul class="_wizOdr artclList">${nos.map(no => `<li> <a href="/bbs/aisw/3140/${no}/artclView.do" onclick="jf_viewArtcl('aisw', '3140', '${no}')" class="artclLinkView">
    <div class="artclInfo"> <div class="artclTitle"> <strong>글 ${no}</strong> </div> </div> </a> </li>`).join('')}</ul>`;
  const table = (no) => `<table><tbody><tr> <td class="_artclTdNum">1</td> <td class="_artclTdTitle"> <a href="/bbs/kor/274/${no}/artclView.do" onclick="jf_viewArtcl('kor', '274', '${no}')"><strong>학사 ${no}</strong></a> </td>
    <td class="_artclTdWriter"> 담당자 </td> <td class="_artclTdRdate">2026.12.10</td> </tr></tbody></table>`;
  let aiswNos = ['500', '400'];
  const calls = [];
  const origGet = HttpClient.get;
  HttpClient.get = async (opts) => {
    const m = opts.url.match(/bbs\/(\w+)\/(\d+)\/artclList/);
    if (!m) return { status: 200, data: '', headers: {}, url: opts.url }; // 학사일정
    calls.push(`${m[1]}/${m[2]}`);
    return { status: 200, data: m[1] === 'aisw' ? card(aiswNos) : table('100'), headers: {}, url: opts.url };
  };
  try {
    const t0 = new Date(2026, 11, 12, 10, 0);
    const base = (await hp.syncHomepage(undefined, t0)).data;
    assert.strictEqual(calls.length, 5, '기본은 5개만');

    // 1시간 뒤 학과 게시판을 켬: 기한 전이어도 그 출처만 받고, 공지 받은 시각은 그대로
    calls.length = 0;
    const src = followedSources(['aisw/3140']);
    const r1 = await hp.syncHomepage(base, new Date(t0.getTime() + 3600_000), false, src);
    assert.deepStrictEqual(calls, ['aisw/3140']);
    assert.ok(r1.changed);
    assert.strictEqual(r1.data.noticesFetchedAt, base.noticesFetchedAt);
    assert.deepStrictEqual(r1.newNotices, [], '처음 받는 출처는 알리지 않음');
    assert.strictEqual(r1.data.readBaseline['aisw/3140'], 500);
    assert.strictEqual(r1.data.readBaseline['274'], undefined, '기본 5개는 예전처럼 날짜 기준');
    assert.ok(r1.data.notices['aisw/3140'].every(n => !n.seenDate), '처음 받을 때 있던 글은 처음 본 날이 없음');

    // 3시간 뒤: 새 카드형 글은 알리고 처음 본 날을 남김, 이전 글은 그대로
    aiswNos = ['510', '500', '400'];
    calls.length = 0;
    const r2 = await hp.syncHomepage(r1.data, new Date(t0.getTime() + 3 * 3600_000), false, src);
    assert.strictEqual(calls.length, 6);
    assert.deepStrictEqual(r2.newNotices.map(n => n.artclNo), ['510']);
    const [n510, n500] = r2.data.notices['aisw/3140'];
    assert.deepStrictEqual([n510.seenDate, n500.seenDate], ['2026.12.12', undefined]);

    // 읽음: 날짜 없는 글은 처음 받을 때의 번호까지 읽음, 그 뒤 글은 안 읽음
    const st = { schoolReadFrom: '20261101', schoolReads: {}, homepage: r2.data };
    assert.strictEqual(sr.isSchoolRead(n500, st), true);
    assert.strictEqual(sr.isSchoolRead(n510, st), false);
    assert.strictEqual(sr.isSchoolRead({ ...n510, boardId: 'x/1' }, st), true, '기준이 없는 날짜 없는 글은 읽음');
    assert.strictEqual(sr.schoolDate(n510), '2026.12.12');

    // 끄면 그 출처의 글·기준을 지움 (기본 5개는 남김), 요청은 기한 전이라 없음
    calls.length = 0;
    const r3 = await hp.syncHomepage(r2.data, new Date(t0.getTime() + 3.5 * 3600_000), false, followedSources([]));
    assert.deepStrictEqual(calls, []);
    assert.ok(r3.changed);
    assert.ok(!('aisw/3140' in r3.data.notices) && !('aisw/3140' in r3.data.lastSeenArtclNo) && !('aisw/3140' in r3.data.readBaseline));
    assert.ok('274' in r3.data.notices);

    // 출처를 켤 때(onlyMissing): 기한이 지났어도 새로 켠 출처만 받음 (다른 출처의 새 글 기준을 올리지 않게)
    calls.length = 0;
    const r4 = await hp.syncHomepage(r3.data, new Date(t0.getTime() + 30 * 3600_000), false, src, true);
    assert.deepStrictEqual(calls, ['aisw/3140']);
    assert.strictEqual(r4.data.noticesFetchedAt, r3.data.noticesFetchedAt);
    assert.strictEqual(r4.data.scheduleFetchedAt, r3.data.scheduleFetchedAt);

    // 글이 지워져 2쪽의 옛 글이 올라와도 오늘 날짜를 붙이지 않음 (새 글만)
    aiswNos = ['510', '390'];
    const r5 = await hp.syncHomepage(r4.data, new Date(t0.getTime() + 40 * 3600_000), false, src);
    assert.strictEqual(r5.data.notices['aisw/3140'].find(n => n.artclNo === '390').seenDate, undefined);
    assert.deepStrictEqual(r5.newNotices, []);

    // 끈 출처가 읽음 기준에만 남아 있어도 지움
    const left = hp.dropUnfollowed({ ...r3.data, readBaseline: { 'aisw/3140': 1 } }, followedSources([]));
    assert.deepStrictEqual(left.readBaseline, {});
  } finally {
    HttpClient.get = origGet;
  }
  console.log('  -> Test 58 Followed school sources PASSED');
}

// -------------------------------------------------------------
// Test 59: 백그라운드 워커(Java SchoolNoticeParser)와 앱(TS)의 학교 새 글 번호·제목·새 글 판단 일치
//   번호가 다르면 앱이 꺼져 있을 때 워커가 알린 글을 앱이 다시 알리거나, 새 글을 놓침
// -------------------------------------------------------------
console.log('\nTest 59: Java SchoolNoticeParser matches TS school source parsers...');
{
  const { execFileSync } = await import('child_process');
  const os = await import('os');
  const path = await import('path');
  const hp = await import('../src/services/homepageScraper.ts');
  const ss = await import('../src/services/schoolSources.ts');
  const { sourceById } = await import('../src/data/schoolSources.ts');
  const { HttpClient } = await import('../src/services/httpClient.ts');

  const tr = (site, bbs, no, title, extra = '') => `<tr class="${extra === 'pin' ? '_artclNotice' : ''}"> <td class="_artclTdNum">1</td> <td class="_artclTdTitle"> <a href="/bbs/${site}/${bbs}/${no}/artclView.do" onclick="jf_viewArtcl('${site}', '${bbs}', '${no}')" class="artclLinkView"> <strong>${title}</strong> </a> </td>
    <td class="_artclTdWriter"> 담당자 </td> <td class="_artclTdRdate">2026.12.04</td> </tr>`;
  const cases = [
    // K2Web 표형: 고정 글, 엔티티, 유니코드 공백(NBSP·전각 공백), 이모지
    { kind: 'k2', id: '274', body: `<table><tbody>${tr('kor', '274', '338900', '[학사]&nbsp;2027-1 수강신청 &amp; 정정', 'pin')}${tr('kor', '274', '338901', '　휴학 신청 &#128226; &#x27;안내&#x27;　')}${tr('kor', '274', '338899', '&lt;중요&gt; 졸업 &quot;사정&quot;')}</tbody></table>` },
    // 언론 보도 (href '#', 넷째 인자) · 제목 칸에 <strong>이 없는 행 · 글이 아닌 행
    { kind: 'k2', id: '278', body: `<table><tbody><tr><td>목록 없음</td></tr><tr><td class="_artclTdTitle"><a href="#" onclick="jf_viewArtcl('kor', '278', '338859', 'https://n.kr/v?a=1&amp;b=2')">[뉴스1] <span class="new">N</span>기사 제목</a></td></tr></tbody></table>` },
    // 카드형 (미리보기 안의 표·li)
    { kind: 'k2', id: 'aisw/3140', body: `<ul class="artclList"><li class=""> <a href="/bbs/aisw/3140/338632/artclView.do" onclick="jf_viewArtcl('aisw', '3140', '338632')" class="artclLinkView"> <div class="artclInfo"> <div class="artclTitle"> [학생회] <strong>졸업요건 설명회 (11/24~25)</strong> </div> </div> <div class="artclContent"><table><tbody><tr><td>졸업</td></tr></tbody></table><ul><li>목록</li></ul></div></a></li>
      <li><a href="/bbs/aisw/3140/338640/artclView.do" class="artclLinkView"><div class="artclTitle">href만 있는 글</div></a></li></ul>` },
    // 맨 앞이 바로 행으로 시작 (JS split은 빈 앞조각이 생기고 Java split은 안 생김)
    { kind: 'hslib', id: 'lib/notice', body: `<tr onclick="go_view('4976','default_notice_view');"> <th>157</th> <td class="text-left"> <a href="#link"> <span class='socialHSLIB'>공지</span>2027년&nbsp;2월 학위논문<br/>제출 안내<span class="icon_list_new">N</span> </a></td></tr>
      <tr onclick="go_view('4700', 'default_notice_view');"> <th><img alt="공지"></th> <td class="text-left"> <a href="#link">&apos;서가&apos; 근로&#8231;장학생</a> </td></tr>` },
    { kind: 'swNotice', id: 'sw/notice', body: `<table><tbody><tr class="even bo_notice"><td><a href="https://swuniv.hs.ac.kr/07_01/330?page=1"><span class="ti">새 고정 공지</span></a></td></tr>
      <tr class="odd"><td><a href="/07_01/330"><span class="ti">새 고정 공지</span></a></td></tr><tr><td><a href="/07_01/326"><span class="ti">[홍보] 해커톤 &amp; 캠프</span></a></td></tr></tbody></table>` },
    { kind: 'swProgram', id: 'sw/program', body: `<div class="banner"><a href="?wr_id=1667"><p class="ti">모집기간</p></a></div>
      <ul><li><a class="card" href="?wr_id=1667&amp;cate=7" target="_self"><div class="txtW"><p class="ti">「2026-2학기 SW포인트 장학금 신청」</p><ul><li><p class="ti">모집기간</p></li></ul></div></a></li>
      <li><a href="?wr_id=1670&amp;page="><div class="txtW"><p class="tag"></p><p class="ti">AI 캠프</p></div></a></li></ul>` },
    // JSON: 문자열·숫자 id, \u 이스케이프, 빈 제목·id 없는 항목, 엔티티
    { kind: 'jobBoard', id: 'job/board', body: JSON.stringify({ code: 1, body: { total_count: 4, list: [
      { id: '5647', board_id: '1000', title: '[홍보] 아카데미 &amp; 모집 ', registered_date: '2026-12-07 10:50:08' },
      { id: 5646, title: '고정 "공지"\n안내', is_always_on_top: '1', extra: { nested: [1, 2, { a: null }] } },
      { id: 5645, title: '' },
      { title: 'id 없음' },
      { id: ' 5650 ', title: '번호 앞뒤 공백' },
    ] } }).replace('아카데미', '\\uc544\\uce74\\ub370\\ubbf8') },
    { kind: 'jobBoard', id: 'job/board', body: '오류' },
    { kind: 'rss', id: 'him', body: `<rss><channel><item><title><![CDATA[<기획> 학사 개편 &amp; 일정]]></title><link>http://him.hs.ac.kr/news/articleView.html?idxno=1547</link></item>
      <item><title>&#128226; 장학 &#x27;안내&#x27;</title><link>https://him.hs.ac.kr/news/articleView.html?idxno=1548</link></item><item><title>번호 없음</title><link>https://him.hs.ac.kr/</link></item></channel></rss>` },
  ];
  const tsParse = c => {
    switch (c.kind) {
      case 'k2': return hp.parseBoardList(c.body, c.id);
      case 'hslib': return ss.parseHslibList(c.body, c.id);
      case 'swNotice': return ss.parseSwNoticeList(c.body, c.id);
      case 'swProgram': return ss.parseSwProgramList(c.body, c.id);
      case 'jobBoard': return ss.parseJobBoard(c.body, c.id);
      case 'rss': return ss.parseRss(c.body, c.id);
    }
  };
  const tsRows = [];
  cases.forEach((c, i) => {
    const list = tsParse(c);
    assert.ok(c.body === '오류' || list.length > 0, `TS 파서가 예시 ${i}(${c.kind})를 읽어야 함`);
    for (const n of list) tsRows.push(`${i}\t${n.artclNo}\t${n.title}`);
    // 새 글 판단: 둘째로 큰 번호를 본 것으로 → 가장 큰 번호의 글만 새 글
    const nums = [...new Set(list.map(n => Number(n.artclNo)))].sort((a, b) => b - a);
    const lastSeen = nums[1] || 0;
    for (const n of hp.findNewNotices(list, lastSeen)) tsRows.push(`${i}\tnew>${lastSeen}\t${n.artclNo}`);
  });

  // 일자리센터 채용: 추천채용과 일반 목록 합치기 (TS는 fetchSource 안에서)
  const plain = JSON.stringify({ body: { list: [{ id: 1305, title: '인턴십 채용' }, { id: 1301, title: '상시 채용' }] } });
  const picked = JSON.stringify({ body: { list: [{ id: 1310, title: '<추천채용> 인턴' }, { id: 1305, title: '추천 쪽 제목' }] } });
  const origPost = HttpClient.post;
  let tsPostings;
  try {
    HttpClient.post = async req => ({ status: 200, data: /isRecommended=1/.test(req.data) ? picked : plain });
    tsPostings = await ss.fetchSource(sourceById('job/posting'));
  } finally {
    HttpClient.post = origPost;
  }
  for (const n of tsPostings) tsRows.push(`P\t${n.artclNo}\t${n.title}`);

  let hasJdk = true;
  try {
    execFileSync('javac', ['-version'], { stdio: 'ignore' });
  } catch {
    hasJdk = false;
  }
  if (!hasJdk) {
    console.log('  (javac 없음: Java/TS 일치 검증 생략)');
  } else {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'school-xcheck-'));
    cases.forEach((c, i) => fs.writeFileSync(path.join(tmp, `${i}.${c.kind}.${c.id.replace('/', '~')}.txt`), c.body));
    fs.writeFileSync(path.join(tmp, 'plain.json'), plain);
    fs.writeFileSync(path.join(tmp, 'picked.json'), picked);
    fs.writeFileSync(
      path.join(tmp, 'Main.java'),
      `import java.nio.file.*; import java.util.*; import kr.ac.hs.lmsnotifier.SchoolNoticeParser;
public class Main {
  static String read(Path p) throws Exception { return new String(Files.readAllBytes(p), "UTF-8"); }
  public static void main(String[] a) throws Exception {
    Path dir = Paths.get(a[0]);
    Path[] files = Files.list(dir).filter(p -> p.toString().endsWith(".txt")).toArray(Path[]::new);
    Arrays.sort(files, Comparator.comparingInt(p -> Integer.parseInt(p.getFileName().toString().split("\\\\.")[0])));
    StringBuilder out = new StringBuilder();
    for (Path p : files) {
      String[] parts = p.getFileName().toString().split("\\\\.");
      List<SchoolNoticeParser.Notice> list = SchoolNoticeParser.parse(parts[1], read(p), parts[2].replace('~', '/'));
      for (SchoolNoticeParser.Notice n : list) out.append(parts[0]).append('\\t').append(n.no).append('\\t').append(n.title).append('\\n');
      TreeSet<Long> nums = new TreeSet<>(Collections.reverseOrder());
      for (SchoolNoticeParser.Notice n : list) nums.add(Long.parseLong(n.no.trim()));
      Iterator<Long> it = nums.iterator(); if (it.hasNext()) it.next();
      long lastSeen = it.hasNext() ? it.next() : 0;
      for (SchoolNoticeParser.Notice n : SchoolNoticeParser.findNew(list, lastSeen)) out.append(parts[0]).append("\\tnew>").append(lastSeen).append('\\t').append(n.no).append('\\n');
    }
    for (SchoolNoticeParser.Notice n : SchoolNoticeParser.parseJobPostings("job/posting", read(dir.resolve("plain.json")), read(dir.resolve("picked.json"))))
      out.append("P\\t").append(n.no).append('\\t').append(n.title).append('\\n');
    System.out.write(out.toString().getBytes("UTF-8")); System.out.flush();
  }
}`
    );
    const parserSrc = fileURLToPath(new URL('../android/app/src/main/java/kr/ac/hs/lmsnotifier/SchoolNoticeParser.java', import.meta.url));
    execFileSync('javac', ['-encoding', 'UTF-8', '-d', tmp, parserSrc, path.join(tmp, 'Main.java')]);
    const javaRows = execFileSync('java', ['-cp', tmp, 'Main', tmp], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
    fs.rmSync(tmp, { recursive: true, force: true });
    assert.deepStrictEqual(javaRows, tsRows, 'Java/TS 학교 새 글 번호·제목·새 글 판단이 같아야 함');
    console.log(`  ${tsRows.length} rows identical (${cases.length + 1} lists)`);
  }
  // 손으로 확인한 값 (두 쪽이 함께 틀리는 것 방지)
  assert.ok(tsRows.includes('0\t338901\t휴학 신청 📢 \'안내\''), '유니코드 공백·엔티티');
  assert.ok(tsRows.includes('3\t4976\t2027년 2월 학위논문 제출 안내'), '맨 앞 행, <br>');
  assert.ok(tsRows.includes('6\t5647\t[홍보] 아카데미 & 모집'), 'JSON \\u 이스케이프');
  assert.deepStrictEqual(tsRows.filter(r => r.startsWith('P\t')), ['P\t1310\t<추천채용> 인턴', 'P\t1305\t인턴십 채용', 'P\t1301\t상시 채용']);
  console.log('  -> Test 59 Java/TS school notice parity PASSED');
}

// -------------------------------------------------------------
// Test 60: 온라인 강의 출석 요약 (과목 상세). 진도 100% = 들음, 종료시한 지남 + 100% 아님 = 놓침, 나머지 = 남음
// -------------------------------------------------------------
console.log('\nTest 60: Online lecture attendance summary...');
{
  const { lectureAttendance } = await import('../src/utils/lectureAttendance.ts');
  const { LmsScraperService } = await import('../src/services/lmsScraper.ts');
  const lec = (title, end, pct) => ({
    id: title, courseId: 'C', courseNm: '과목', title: `${title}(${pct}%)`, periodStr: end ? `(종료시한 : ${end})` : '',
    statusInfo: '', isAttended: pct >= 100, timeStr: `${pct}%`, progressPercent: pct,
  });
  const now = new Date(2026, 9, 2, 18, 0).getTime(); // 10월 2일 18:00
  const list = [
    lec('1주', '2026.09.07 23:59:59', 0), // 놓침
    lec('2주', '2026.09.14 23:59:59', 100), // 들음(지난 강의)
    lec('3주', '2026.10.02 17:59:59', 40), // 방금 지남 → 놓침
    lec('4주', '2026.10.02 18:00:01', 40), // 아직 → 남음
    lec('5주', '2026.10.20 23:59:59', 100), // 미리 다 들음 → 들음, 비율엔 안 셈
    lec('보충', '', 0), // 마감 없음 → 남음
  ];
  assert.deepStrictEqual(lectureAttendance(list, now), { total: 6, attended: 2, missed: 2, remaining: 2, rate: 33 });
  // 비율은 내림: 놓친 강의가 있으면 100%가 되지 않음
  const many = Array.from({ length: 300 }, (_, i) => lec(`w${i}`, '2026.09.01 23:59:59', i === 0 ? 0 : 100));
  assert.strictEqual(lectureAttendance(many, now).rate, 99);
  assert.deepStrictEqual(lectureAttendance([], now), { total: 0, attended: 0, missed: 0, remaining: 0, rate: null });
  assert.strictEqual(lectureAttendance([list[3], list[4]], now).rate, null, '마감 지난 강의가 없으면 비율 없음');

  // 실제 todo 'all' 응답(HAR 2026-10-02)으로: 과목별 합이 전체와 맞고, 미완료(incomplete) 목록의 강의가 모두 '놓침'
  const harPath = harFile('lms.hs.ac.kr_Archive [26-10-02 18-36-01].har');
  if (fs.existsSync(harPath)) {
    const har = JSON.parse(fs.readFileSync(harPath, 'utf8'));
    const todos = har.log.entries.filter(e => e.request.url.includes('doTodoList.dunet'));
    const entry = type => todos.find(e => (e.request.postData?.text || '').includes(`to_do_type=${type}`));
    const pick = type => entry(type).response.content.text;
    const harNow = new Date(entry('all').startedDateTime).getTime(); // all 요청 시각 기준
    const all = LmsScraperService.parseTodoListHtml(pick('all'), [], new Set()).lectures;
    const missedIds = new Set(LmsScraperService.parseTodoListHtml(pick('incomplete'), [], new Set()).lectures.map(l => l.id));
    assert.ok(all.length > 0 && missedIds.size > 0);
    const s = lectureAttendance(all, harNow);
    assert.strictEqual(s.attended + s.missed + s.remaining, all.length);
    const byCourse = [...new Set(all.map(l => l.courseId))].map(c => lectureAttendance(all.filter(l => l.courseId === c), harNow));
    assert.ok(byCourse.length > 1, '과목이 여러 개로 나뉨');
    assert.strictEqual(byCourse.reduce((n, x) => n + x.missed, 0), s.missed);
    assert.strictEqual(new Set(all.map(l => l.id)).size, all.length, 'all 목록에 같은 id 없음');
    // 양방향: 놓침으로 센 강의 = 서버의 기한 지난 미완료(incomplete) 목록
    assert.deepStrictEqual(all.filter(l => lectureAttendance([l], harNow).missed).map(l => l.id).sort(), [...missedIds].sort());
    for (const id of missedIds) {
      const l = all.find(x => x.id === id);
      assert.ok(l, `incomplete 강의가 all에도 있음: ${id}`);
      assert.strictEqual(lectureAttendance([l], harNow).missed, 1, `incomplete 강의는 놓침: ${id}`);
    }
  } else {
    console.log('  (HAR 없음 → 실제 응답 확인 건너뜀)');
  }
  console.log('  -> Test 60 Online lecture attendance PASSED');
}

// -------------------------------------------------------------
// Test 61: 전자출결(강의실 출석) — 내 기록만 남기기, 민감값 버리기, 걸러지지 않은 응답 버리기, 세션 열기 흐름, LMS 과목 연결
//   요청 모양과, 받은 줄을 내 기록으로 다시 거르는지 함께 확인
// -------------------------------------------------------------
console.log('\nTest 61: U-Check class attendance...');
{
  const ua = await import('../src/services/ucheckAuth.ts');
  const us = await import('../src/services/ucheckScraper.ts');
  const { matchClassAttendance } = await import('../src/utils/classAttendance.ts');
  const { HttpClient } = await import('../src/services/httpClient.ts');
  const ME = '20990001';
  const acc = { studentNo: ME, year: 2026, term: 2 };
  const SECRET = { mobile_phone: '010-0000-0000', mobile_model: 'SM-X', mobile_os: 'android', app_version: '9', mobile_addr: 'aa:bb', photo_url: '/p.jpg', student_nm: '홍길동', user_id: 'u' };
  const lecRow = (o) => ({ rnum: 1, page_count: 3, lecture_year: 2026, lecture_term: 2, student_no: ME, lecture_no: 15876, curriculum_cd: 'AS012', curdetail_cd: 'A', curriculum_nm: '데이터베이스',
    attend_cnt: 12, tardiness_cnt: 1, early_leave_cnt: 0, absence_cnt: 2, ...SECRET, ...o });

  // 과목별: 다른 학기·같은 과목 중복은 버리고, 민감값은 결과에 없음
  const lec = us.parseLectureRows({ data: [lecRow({}), lecRow({ lecture_term: 1, lecture_no: 2 }), lecRow({})] }, acc);
  assert.strictEqual(lec.length, 1);
  assert.deepStrictEqual(lec[0], { lectureNo: '15876', code: 'AS012', section: 'A', name: '데이터베이스', year: 2026, term: 2, attend: 12, late: 1, early: 0, absent: 2, weeks: null });
  assert.ok(!/010-|SM-X|홍길동|p\.jpg|20990001/.test(JSON.stringify(lec)), '휴대폰·기기·사진·이름·학번은 남기지 않음');

  // 내 것이 아닌 응답은 통째로 버림: 건수가 크거나(쉼표 문자열 포함), 내 학번이 아닌 줄이 하나라도 있으면
  assert.throws(() => us.parseLectureRows({ data: [lecRow({ page_count: 999999 })] }, acc), us.UcheckUnfilteredError);
  assert.throws(() => us.parseLectureRows({ data: [lecRow({ page_count: '999,999' })] }, acc), us.UcheckUnfilteredError);
  assert.throws(() => us.parseLectureRows({ data: [lecRow({}), lecRow({ student_no: '20990002', lecture_no: 1 })] }, acc), us.UcheckUnfilteredError);
  assert.throws(() => us.parseWeekRows({ data: Array.from({ length: 301 }, () => ({ student_no: ME, lecture_no: 1 })) }, ME, '1'), us.UcheckUnfilteredError);

  // 주차별: 내 그 과목만, 출결 코드, 휴강 수업, 아직 안 한 수업(null), 주차·차시 순
  const w = (o) => ({ page_count: 5, student_no: ME, lecture_no: 15876, lecture_week: 1, class_no: 1, lecture_date: '20260907', start_time: '1600', end_time: '1650', room_nm: '18105(강의실)', attend_type: '1', lecture_type: '1', ...SECRET, ...o });
  const weeks = us.parseWeekRows({ data: [
    w({ lecture_week: 3, attend_type: null }),
    w({ lecture_week: 2, class_no: 2, attend_type: '4' }),
    w({ lecture_week: 2, class_no: 1, attend_type: '2' }),
    w({ attend_type: '1' }),
    w({ lecture_week: 4, attend_type: null, lecture_type: '3' }),
    w({ lecture_week: 5, attend_type: '9' }),
    w({ lecture_week: 6, attend_type: '0' }),
    w({ lecture_no: 999, attend_type: '4' }),
  ] }, ME, '15876');
  assert.deepStrictEqual(weeks.map(x => `${x.week}-${x.cls}:${x.status}`), ['1-1:attend', '2-1:late', '2-2:absent', '3-1:null', '4-1:cancel', '5-1:other', '6-1:null']);
  assert.throws(() => us.parseWeekRows({ data: [w({}), w({ student_no: '20990002' })] }, ME, '15876'), us.UcheckUnfilteredError);
  assert.deepStrictEqual(Object.keys(weeks[0]).sort(), ['cls', 'date', 'end', 'room', 'start', 'status', 'week']);

  // 요청 모양: 학번·과목 번호가 조건에 들어감
  const wq = us.weekQuery(ME, '15876');
  assert.deepStrictEqual(wq.sel.search_conditions, [{ table: 'sac_attend', column: 'lecture_no', keyword: '15876' }, { table: 'sac_attend', column: 'student_no', keyword: ME }]);
  assert.deepStrictEqual(us.lectureQuery(acc).sel.search_conditions.map(c => `${c.column}=${c.keyword}`), ['lecture_year=2026', 'lecture_term=2', `student_no=${ME}`]);

  // accountInfo·토큰 파싱
  assert.deepStrictEqual(ua.parseAccountInfo({ data: { student_no: ` ${ME} `, target_yearterm: { lecture_year: 2026, lecture_term: 2 } } }), acc);
  assert.deepStrictEqual(ua.parseAccountInfo({ data: { student_no: Number(ME), target_yearterm: {}, base_yearterm: { lecture_year: 2026, lecture_term: 2 } } }), acc, '숫자 학번, 빈 target');
  assert.strictEqual(ua.parseAccountInfo({ result_code: 'fail', data: null }), null);
  // 기준 학기는 계절학기 중에도 2학기로 오므로, 학기 목록의 수업 기간으로 지금 학기를 고름
  const yt = (lecture_year, lecture_term, start_date, end_date) => ({ lecture_year, lecture_term, start_date, end_date });
  const withTerms = ua.parseAccountInfo({ data: { student_no: ME, target_yearterm: { lecture_year: 2026, lecture_term: 2 }, yearterms: [yt(2026, 7, '20261215', '20270106'), yt(2026, 2, '20260901', '20261214'), yt(2026, 1, '20260303', '20260630')] } });
  assert.deepStrictEqual(withTerms.terms[1], { year: '2026', semester: '2', start: '2026-09-01', end: '2026-12-14' });
  assert.deepStrictEqual([us.attendanceTermNow(withTerms, '2027-01-04').term, us.attendanceTermNow(withTerms, '2026-12-14').term, us.attendanceTermNow(withTerms, '2027-01-20').term], [7, 2, 2]);
  assert.deepStrictEqual(us.attendanceTermNow(acc, '2027-01-04'), { year: 2026, term: 2 }, '목록이 없으면 기준 학기');
  assert.strictEqual(ua.extractAccessToken('<form><input type="hidden" name="access_token" value="TOK123"/></form>'), 'TOK123');
  assert.strictEqual(ua.extractAccessToken('<html>login</html>'), '');

  // 세션 열기 흐름: 세션 없음 → checkSession(전자출결 client_id) → checkRefreshToken(토큰) → hsSso.do → GET https 첫 화면 → accountInfo
  //   (12-12 에뮬레이터: 마지막 첫 화면 GET에서 서버가 로그인을 마무리함. 빼면 session_expired)
  //   리다이렉트는 따라가지 않음(http로 가므로), 비밀번호 로그인(authoriza.do)은 하지 않음
  const origGet = HttpClient.get, origPost = HttpClient.post;
  const calls = [];
  let opened = false, tokenSent = false, hsSsoDone = false;
  const accountResp = () => ({ status: 200, headers: {}, url: '', data: opened ? { data: { student_no: ME, target_yearterm: { lecture_year: 2026, lecture_term: 2 } } } : '<html>로그인</html>' });
  try {
    HttpClient.get = async (o) => {
      calls.push(`GET ${o.url.replace(/^https:\/\/[^/]+/, '')}${o.disableRedirects ? ' noredir' : ''}`);
      if (o.url.includes('checkSession.do')) {
        assert.strictEqual(o.params.client_id, 'c8c37debce43483088c9dc7524feeaca');
        assert.strictEqual(o.params.redirect_uri, 'https://ucheck.hs.ac.kr/sso/main/checkRefreshToken.jsp');
        return { status: 200, headers: {}, url: '', data: '<input type="hidden" name="access_token" value="TOK"/>' };
      }
      if (o.url.endsWith('/hsSso.do') && tokenSent) hsSsoDone = true;
      if (o.url === 'https://ucheck.hs.ac.kr/' && hsSsoDone) opened = true; // 세션은 hsSso.do 뒤 https 첫 화면에서 열림
      return { status: 302, headers: { Location: 'http://ucheck.hs.ac.kr/' }, url: '', data: '' };
    };
    HttpClient.post = async (o) => {
      const path = o.url.replace(/^https:\/\/[^/]+/, '');
      calls.push(`POST ${path}${o.disableRedirects ? ' noredir' : ''}`);
      assert.ok(!path.includes('authoriza') && !path.includes('token2'), '비밀번호 로그인 안 함');
      if (path.includes('checkRefreshToken')) { assert.ok(o.data.includes('access_token=TOK')); tokenSent = true; return { status: 302, headers: {}, url: '', data: '' }; }
      if (path.includes('accountInfo')) return accountResp();
      if (path.includes('/lecture/lecture/student/page/select.json')) {
        assert.ok(JSON.stringify(o.data).includes(ME));
        return { status: 200, headers: {}, url: '', data: { data: [lecRow({}), lecRow({ lecture_no: 16213, curriculum_cd: 'KY201', curriculum_nm: '채플' })] } };
      }
      if (path.includes('/attend/attend/lecture/student/page/select.json')) {
        const lno = o.data.sel.search_conditions[0].keyword;
        if (lno === '16213') return { status: 500, headers: {}, url: '', data: 'err' }; // 한 과목 주차별 실패 → 그 과목만 weeks null
        return { status: 200, headers: {}, url: '', data: { data: [w({}), w({ lecture_week: 2, attend_type: '4' })] } };
      }
      throw new Error('unexpected ' + path);
    };
    const { courses: got } = await us.fetchClassAttendance(ME, '2026-10-05');
    assert.deepStrictEqual(calls.slice(0, 6), [
      'POST /common/account/ajax/accountInfo.json noredir',
      'GET /oauth2/checkSession.do',
      'POST /sso/main/checkRefreshToken.jsp noredir',
      'GET /hsSso.do noredir',
      'GET / noredir',
      'POST /common/account/ajax/accountInfo.json noredir',
    ]);
    assert.strictEqual(got.length, 2);
    assert.deepStrictEqual(got[0].weeks.map(x => x.status), ['attend', 'absent']);
    assert.strictEqual(got[1].weeks, null);

    // 열린 세션이 다른 계정이면 쓰지 않고 새로 열려 하며, 새로 연 것도 다르면 실패
    calls.length = 0;
    await assert.rejects(() => us.fetchClassAttendance('20990009', '2026-10-05'), /계정/);
    assert.ok(calls.includes('GET /oauth2/checkSession.do'), '다른 계정 세션은 재사용하지 않음');
    await assert.rejects(() => us.fetchClassAttendance('', '2026-10-05'), /학번/);

    // 주차별 응답에 내 학번이 아닌 줄이 섞이면 남은 과목 요청을 멈추고 전체 실패
    calls.length = 0;
    const postOk = HttpClient.post;
    let weekCalls = 0;
    HttpClient.post = async (o) => (o.url.includes('/attend/attend/') ? (weekCalls++, { status: 200, headers: {}, url: '', data: { data: [w({ student_no: '20990002' })] } }) : postOk(o));
    await assert.rejects(() => us.fetchClassAttendance(ME, '2026-10-05'), us.UcheckUnfilteredError);
    assert.strictEqual(weekCalls, 1, '두 과목 중 첫 과목에서 멈춤');
    HttpClient.post = postOk;

    // SSO 세션이 없으면(토큰 없음) 실패 → 호출한 쪽이 이전 값 유지
    opened = false; tokenSent = false; hsSsoDone = false; calls.length = 0;
    HttpClient.get = async (o) => ({ status: 200, headers: {}, url: '', data: o.url.includes('checkSession') ? '<html>login</html>' : '' });
    await assert.rejects(() => us.fetchClassAttendance(ME, '2026-10-05'), /SSO/);
  } finally {
    HttpClient.get = origGet;
    HttpClient.post = origPost;
  }

  // LMS 과목 연결: 연도·학기 + HS00 + 코드 + 분반, 코드가 안 맞으면 이름이 하나만 같을 때
  const list = [
    { lectureNo: '1', code: 'AS012', section: 'A', name: '데이터베이스', year: 2026, term: 2 },
    { lectureNo: '2', code: 'AS012', section: 'B', name: '데이터베이스', year: 2026, term: 2 },
    { lectureNo: '3', code: 'KY410', section: 'AE', name: '진로와상담', year: 2026, term: 2 },
  ];
  assert.strictEqual(matchClassAttendance({ course_id: '202620HS00AS012B', course_nm: '데이터베이스' }, list).lectureNo, '2');
  assert.strictEqual(matchClassAttendance({ course_id: '202620HS00KY410AE', course_nm: '진로와 상담' }, list).lectureNo, '3');
  assert.strictEqual(matchClassAttendance({ course_id: 'X', course_nm: '데이터베이스' }, list), undefined, '이름이 둘 이상이면 연결 안 함');
  assert.strictEqual(matchClassAttendance({ course_id: 'X', course_nm: '진로와상담(AE반)' }, list).lectureNo, '3');
  assert.strictEqual(matchClassAttendance({ course_id: '202510HS00AS012A', course_nm: '?' }, list), undefined, '다른 연도');
  assert.strictEqual(matchClassAttendance({ course_id: '202610HS00KY410AE', course_nm: '?' }, list), undefined, '같은 연도 다른 학기');
  assert.strictEqual(matchClassAttendance({ course_id: 'X', course_nm: '(특강)' }, [...list, { lectureNo: '9', code: 'Z', section: 'A', name: '(특강)', year: 2026, term: 2 }]), undefined, '이름이 비면 연결 안 함');
  console.log('  -> Test 61 U-Check class attendance PASSED');
}

// -------------------------------------------------------------
// Test 62: 이룸 교내비교과 (9c) — 목록 카드 파싱(12-12 실제 카드 구조), 나에게 해당하는지, 새 프로그램, 학교 일정·알림, 세션 열기
// -------------------------------------------------------------
console.log('\nTest 62: e-Room non-subject programs...');
{
  const es = await import('../src/services/eroomScraper.ts');
  const ns = await import('../src/utils/nonsubject.ts');
  const sc = await import('../src/utils/schedule.ts');
  const { HttpClient } = await import('../src/services/httpClient.ts');
  // 12-12 이룸 목록 카드 구조 그대로 (이미지·썸네일 주소만 줄임)
  const card = (o) => `<li class="first"><!-- cont_box --><div class="cont_box"><!-- img_wrap --><div class="img_wrap"><a href="#" class="detailBtn" data-params="{&quot;encSddpbSeq&quot;:&quot;${o.id}&quot;,&quot;paginationInfo.currentPageNo&quot;:&quot;1&quot;}"><img src="/t.do" id="repnImg" alt=".."></a></div><!-- //img_wrap --><div class="desc_wrap"><!-- text_wrap --><div class="text_wrap"><!-- label_box --><div class="label_box"><a href="#" class="btn01 col08 detailBtn" data-params="{&quot;encSddpbSeq&quot;:&quot;${o.id}&quot;}"><span>${o.label || '모집중'}</span></a></div><!-- //label_box --><ul class="major_type"><li class="first">학생상담센터</li><li>진로심리상담프로그램</li><li>상담</li><li class="last">상담/컨설팅</li></ul><a href="#" class="tit ellipsis detailBtn" data-params="{&quot;encSddpbSeq&quot;:&quot;${o.id}&quot;,&quot;paginationInfo.currentPageNo&quot;:&quot;1&quot;}">${o.title || '[학생상담센터] 자존감 향상 집단상담 &#39;나답게 살기&#39;'}</a><p class="desc ellipsis">설명</p></div><!-- //text_wrap --><!-- info_wrap --><div class="info_wrap"><dl><dt>신청기간</dt><dd>${o.apply}</dd></dl><dl><dt>교육기간</dt><dd>2026.12.22 10:00~2027.01.06 13:00</dd></dl><dl><!-- 2019-07-11 김형섭 신청대상 표시 학과로 변경--><dt>신청대상</dt><dd> ${o.target || '학부'}&nbsp; </dd></dl><dl><dt>신청신분</dt><dd><div class="cdDiv">학생</div></dd></dl></div><!-- //info_wrap --></div></div><!-- //cont_box --><div class="etc_cont"><ul class="rq_desc"><li class="info first"><dl><dt>마일리지</dt><dd>75</dd></dl></li><li class="cnt"><dl><dt>신청자</dt><dd>6</dd></dl><dl><dt>대기자</dt><dd>3</dd></dl><dl><dt>모집정원</dt><dd>6</dd></dl><p class="cnt_desc">모집이 마감된 프로그램입니다.</p></li></ul></div></li>`;
  const page = (cards) => `<html><form id="sppiinpSearch" action="/ptfol/imng/icmpNsbjtPgm/findIcmpNsbjtPgmList.do"></form><ul>${cards.join('')}</ul><div class="pageList"></div></html>`;

  const list = es.parseProgramList(page([
    card({ id: 'ac0a1014df13bb9fe7349db4ab4724a8', apply: '2026.11.30 00:00~2026.12.21 00:00' }),
    card({ id: 'bb01', apply: '2026.11.13 00:00~ 2026.11.17 18:00', title: '[사회복지학] 나눔제 &amp; 축제', target: '사회복지학' }),
    card({ id: 'bb01', apply: '2026.11.13 00:00~2026.11.17 18:00' }), // 같은 id 두 번
    card({ id: 'bad', apply: '미정' }), // 신청기간 없음 → 뺌
    card({ id: 'staff', apply: '2026.12.01 00:00~2026.12.30 18:00' }).replace('<div class="cdDiv">학생</div>', '<div class="cdDiv">교직원</div>'), // 학생 신청 불가 → 뺌
    card({ id: 'notitle', apply: '2026.12.01 00:00~2026.12.30 18:00', title: ' ' }), // 제목 없음 → 뺌
  ]));
  assert.strictEqual(list.length, 2);
  assert.strictEqual(es.splitCards(page([card({ id: 'a', apply: 'x' }), card({ id: 'b', apply: 'x' })])).length, 2, '걸러지기 전 카드 수');
  // 마지막 카드에 교육기간이 없어도 쪽 아래 다른 글을 읽지 않음, dt 속성·주석이 끼어도 읽음
  const tail = es.parseProgramList(page([card({ id: 'z', apply: '2026.12.01 00:00~2026.12.30 18:00' }).replace(/<dl><dt>교육기간<\/dt><dd>[^<]*<\/dd><\/dl>/, '').replace('<dt>신청대상</dt>', '<dt class="x">신청대상</dt><!-- c -->')]).replace('<div class="pageList"></div>', '<div class="pageList"><dl><dt>교육기간</dt><dd>2020.01.01 00:00~2020.01.02 00:00</dd></dl></div>'));
  assert.strictEqual(tail[0].eduStart, '');
  assert.strictEqual(tail[0].target, '학부');
  assert.deepStrictEqual(list[0], {
    id: 'ac0a1014df13bb9fe7349db4ab4724a8', title: "[학생상담센터] 자존감 향상 집단상담 '나답게 살기'", org: '학생상담센터',
    kinds: ['진로심리상담프로그램', '상담', '상담/컨설팅'], applyStart: '2026-11-30 00:00', applyEnd: '2026-12-21 00:00',
    eduStart: '2026-12-22 10:00', eduEnd: '2027-01-06 13:00', target: '학부', mileage: 75, applicants: 6, capacity: 6,
  });
  assert.strictEqual(list[1].title, '[사회복지학] 나눔제 & 축제');
  assert.strictEqual(list[1].applyEnd, '2026-11-17 18:00', '물결 뒤 공백');
  assert.deepStrictEqual(es.parseRange('2026.3.2~2026.3.9'), ['2026-03-02 00:00', '2026-03-09 23:59'], '시각 없으면 끝은 23:59');

  // 나에게 해당하는지: 한신대학교·학부만은 모두, 학과 묶음은 이름이 같을 때만 ('과' 끝말 무시, 비슷한 이름은 아님)
  const P = (target) => ({ ...list[0], target });
  const me = ['사회학', undefined, ''];
  assert.ok(ns.isProgramForMe(P('한신대학교'), []));
  assert.ok(ns.isProgramForMe(P('학부'), []));
  assert.ok(!ns.isProgramForMe(P(''), ['사회학']), '대상 칸을 못 읽으면 숨김');
  assert.ok(ns.isProgramForMe(P('철학 철학과 인문융합대학'), ['철학과']));
  assert.ok(ns.isProgramForMe(P('재활학과 재활상담학과 재활학 재활상담학'), ['재활상담학']));
  assert.ok(!ns.isProgramForMe(P('사회복지학'), me), '사회학 ↔ 사회복지학은 다름');
  assert.ok(ns.isProgramForMe(P('사회학'), me));
  assert.ok(!ns.isProgramForMe(P('인문융합대학 중국어문화콘텐츠학 학부'), me), '학과 묶음에 학부가 섞여도 학과 기준');
  assert.ok(!ns.isProgramForMe(P('AI·SW계열'), []), '내 학과를 모르면 학과 한정은 숨김');

  // 마감 전 + 나에게 해당
  const NOW = new Date(2026, 11, 12, 12, 0).getTime();
  const mine = ns.myOpenPrograms([...list, { ...list[0], id: 'late', applyEnd: '2026-12-12 11:59' }], ['국어국문학'], NOW);
  assert.deepStrictEqual(mine.map(p => p.id), ['ac0a1014df13bb9fe7349db4ab4724a8']);
  assert.deepStrictEqual(ns.schedulePrograms({ academicData: { nonsubject: { fetchedAt: 0, programs: list }, studentRecord: { dept: '사회복지학', major: '' } } }, NOW).map(p => p.id),
    ['ac0a1014df13bb9fe7349db4ab4724a8'], '마감 지난 사회복지학 프로그램은 빠짐');

  // 새 프로그램: 처음은 기록만, 그다음부터 처음 보는 것
  const first = ns.findNewPrograms(mine, undefined);
  assert.deepStrictEqual(first.fresh, []);
  assert.deepStrictEqual(first.seen, ['ac0a1014df13bb9fe7349db4ab4724a8']);
  const second = ns.findNewPrograms([...mine, { ...list[0], id: 'new1' }], first.seen);
  assert.deepStrictEqual(second.fresh.map(p => p.id), ['new1']);
  assert.deepStrictEqual(second.seen, ['ac0a1014df13bb9fe7349db4ab4724a8', 'new1']);
  // 지금 보이는 것은 뒤로 옮겨 500개 밖으로 밀려나지 않음
  const kept = ns.findNewPrograms(mine, ['ac0a1014df13bb9fe7349db4ab4724a8', ...Array.from({ length: 600 }, (_, i) => `x${i}`)]);
  assert.strictEqual(kept.seen[kept.seen.length - 1], 'ac0a1014df13bb9fe7349db4ab4724a8');
  assert.deepStrictEqual(kept.fresh, []);
  assert.strictEqual(ns.findNewPrograms(mine, Array.from({ length: 600 }, (_, i) => `x${i}`)).seen.length, 500);

  // 학교 일정: 'er_' id, 자정 마감은 전날까지, 이룸이 준 마감 시각 그대로, 카테고리 '비교과'
  const items = sc.buildScheduleItems(undefined, undefined, mine);
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].id, 'er_ac0a1014df13bb9fe7349db4ab4724a8');
  assert.strictEqual(items[0].startDate, '2026-11-30');
  assert.strictEqual(items[0].endDate, '2026-12-20', '12.21 00:00 마감 = 20일까지');
  assert.strictEqual(items[0].deadlineMs, new Date(2026, 11, 21, 0, 0).getTime());
  assert.strictEqual(items[0].rawDate, '11.30 00:00 ~ 12.20 24:00', '자정 마감은 전날 24:00으로 표시');
  assert.strictEqual(ns.displayEnd('2027-01-01 00:00'), '2026-12-31 24:00');
  assert.strictEqual(ns.displayEnd('2026-12-21 18:00'), '2026-12-21 18:00');
  // 알림: 기본 꺼짐, '비교과' 카테고리나 일정 상세에서 켜면. 제목에 '수강'이 있어도 수업 카테고리로 가지 않음
  const lec = { ...mine[0], id: 'c2', title: '[교수학습지원센터] 수강 전략 특강' };
  assert.deepStrictEqual(sc.buildScheduleAlertReminders(undefined, undefined, {}, NOW, [mine[0], lec]), []);
  assert.deepStrictEqual(sc.buildScheduleAlertReminders(undefined, undefined, { scheduleAlertCategories: ['class'] }, NOW, [mine[0], lec]), []);
  const on = sc.buildScheduleAlertReminders(undefined, undefined, { scheduleAlertCategories: ['nonsubject'] }, NOW, [mine[0], lec]);
  assert.deepStrictEqual(on.map(r => r.id), ['er_ac0a1014df13bb9fe7349db4ab4724a8', 'er_c2']);
  assert.strictEqual(on[0].kind, 'schedule');
  const one = sc.buildScheduleAlertReminders(undefined, undefined, { scheduleAlertOverrides: { er_c2: true } }, NOW, [mine[0], lec]);
  assert.deepStrictEqual(one.map(r => r.id), ['er_c2']);
  assert.ok(sc.scheduleAlertCandidateIds(undefined, undefined, NOW, mine).has('er_ac0a1014df13bb9fe7349db4ab4724a8'));
  assert.ok(!sc.isScheduleAlertOn({ ...items[0] }, { scheduleAlertCategories: ['class', 'other'] }));

  // 받기: 세션 없음(로그인 화면으로 302) → checkSession(이룸 client_id) → loginProc(토큰, Referer sso2, 리다이렉트 안 따라감) → 목록
  //   한 쪽 10개가 모두 마감 전이면 다음 쪽, 마감 전이 하나도 없는 쪽에서 멈춤. 비밀번호 로그인은 하지 않음
  const origGet = HttpClient.get, origPost = HttpClient.post;
  const calls = [];
  let loggedIn = false;
  const open10 = Array.from({ length: 10 }, (_, i) => card({ id: `o${i}`, apply: '2026.12.01 00:00~2026.12.30 18:00' }));
  const pages = {
    1: page(open10),
    2: page([card({ id: 'o10', apply: '2026.12.01 00:00~2026.12.31 18:00' }), ...Array.from({ length: 9 }, (_, i) => card({ id: `c${i}`, apply: '2026.11.01 00:00~2026.11.30 18:00' }))]),
    3: page(Array.from({ length: 10 }, (_, i) => card({ id: `d${i}`, apply: '2026.10.01 00:00~2026.10.30 18:00' }))),
    4: page(open10),
  };
  try {
    HttpClient.get = async (o) => {
      const path = o.url.replace(/^https:\/\/[^/]+/, '');
      if (path.includes('checkSession.do')) {
        calls.push('GET checkSession');
        assert.strictEqual(o.params.client_id, '9942b96973b3473e9a745dcfbf0025d6');
        assert.strictEqual(o.params.redirect_uri, 'https://result.hs.ac.kr/comm/login/user/loginProc.do');
        assert.ok(o.disableRedirects, 'SSO 리다이렉트는 따라가지 않음');
        // 12-13 실제 응답 모양 (세션이 있으면 action이 redirect_uri)
        return { status: 200, headers: {}, url: '', data: '<form id="returnForm" action="https://result.hs.ac.kr/comm/login/user/loginProc.do" method="POST">\r\n\t<input type="hidden" id="access_token" name="access_token" value="TOK"/>\r\n\t<input type="hidden" id="request_redirect_uri" name="request_redirect_uri" value=""/></form>' };
      }
      assert.strictEqual(path, '/ptfol/imng/icmpNsbjtPgm/findIcmpNsbjtPgmList.do');
      assert.ok(o.disableRedirects);
      assert.strictEqual(o.params.sort, '0002');
      assert.strictEqual(o.params.operYySh, '0000');
      const n = o.params['paginationInfo.currentPageNo'];
      calls.push(`GET list ${n}`);
      if (!loggedIn) return { status: 302, headers: { Location: '/comm/login/user/login.do' }, url: '', data: '' };
      return { status: 200, headers: {}, url: '', data: pages[n] };
    };
    HttpClient.post = async (o) => {
      const path = o.url.replace(/^https:\/\/[^/]+/, '');
      calls.push(`POST ${path}${o.disableRedirects ? ' noredir' : ''}`);
      assert.ok(!/authoriza|token2/.test(path), '비밀번호 로그인 안 함');
      assert.strictEqual(path, '/comm/login/user/loginProc.do');
      assert.strictEqual(o.headers.Referer, 'https://sso2.hs.ac.kr/', 'Referer가 없으면 error_referer');
      assert.ok(o.data.includes('access_token=TOK'));
      loggedIn = true;
      return { status: 303, headers: { Location: '/index.do' }, url: '', data: '' };
    };
    const got = await es.fetchOpenPrograms(NOW);
    assert.deepStrictEqual(calls, ['GET list 1', 'GET checkSession', 'POST /comm/login/user/loginProc.do noredir', 'GET list 1', 'GET list 2', 'GET list 3']);
    assert.deepStrictEqual(got.map(p => p.id), [...Array.from({ length: 10 }, (_, i) => `o${i}`), 'o10']);

    // 세션이 있으면 바로 받음, 마감 전이 섞인 쪽(2)에서 이어서 3쪽까지 → 3쪽에서 멈춤
    calls.length = 0;
    await es.fetchOpenPrograms(NOW);
    assert.deepStrictEqual(calls, ['GET list 1', 'GET list 2', 'GET list 3']);

    // 중간 쪽에서 세션이 끊기면 일부만 돌려주지 않고 실패
    const getAll = HttpClient.get;
    HttpClient.get = async (o) => (o.params?.['paginationInfo.currentPageNo'] === '2' ? { status: 302, headers: {}, url: '', data: '' } : getAll(o));
    await assert.rejects(() => es.fetchOpenPrograms(NOW), /이룸/);
    // 첫 쪽에 카드가 없으면(화면 구조 변경) 실패 → 저장된 값을 비우지 않음
    HttpClient.get = async (o) => (o.url.includes('List.do') ? { status: 200, headers: {}, url: '', data: page([]) } : getAll(o));
    await assert.rejects(() => es.fetchOpenPrograms(NOW), /읽지 못했/);
    HttpClient.get = getAll;

    // SSO 세션이 없으면(토큰 없음) 실패 → 호출한 쪽이 이전 값 유지
    loggedIn = false;
    const getOk = HttpClient.get;
    HttpClient.get = async (o) => (o.url.includes('checkSession') ? { status: 200, headers: {}, url: '', data: '<html>login</html>' } : getOk(o));
    await assert.rejects(() => es.fetchOpenPrograms(NOW), /SSO/);
    // 세션이 없을 때 SSO 응답(12-13 실제): 빈 토큰으로 sso2 첫 화면에 보내는 폼 → 이룸에 아무것도 보내지 않고 실패
    let posted = 0;
    const postOk2 = HttpClient.post;
    HttpClient.post = async (o) => { posted++; return postOk2(o); };
    HttpClient.get = async (o) => (o.url.includes('checkSession') ? { status: 200, headers: {}, url: '', data: '<form id="returnForm" action="https://sso2.hs.ac.kr" method="POST"><input type="hidden" id="access_token" name="access_token" value=""/></form>' } : getOk(o));
    await assert.rejects(() => es.fetchOpenPrograms(NOW), /SSO/);
    // 다른 곳으로 가는 폼의 토큰은 이룸에 넘기지 않음 (다른 서비스용 토큰)
    HttpClient.get = async (o) => (o.url.includes('checkSession') ? { status: 200, headers: {}, url: '', data: '<form action="https://ucheck.hs.ac.kr/sso/main/checkRefreshToken.jsp"><input type="hidden" name="access_token" value="OTHER"/></form>' } : getOk(o));
    await assert.rejects(() => es.fetchOpenPrograms(NOW), /SSO/);
    HttpClient.get = async (o) => (o.url.includes('checkSession') ? { status: 200, headers: {}, url: '', data: '<form action="https://result.hs.ac.kr/comm/login/user/loginProc.do.evil.example/"><input type="hidden" name="access_token" value="OTHER"/></form>' } : getOk(o));
    await assert.rejects(() => es.fetchOpenPrograms(NOW), /SSO/);
    // SSO가 리다이렉트로 답하면(로그인 화면) 따라가지 않고 실패
    HttpClient.get = async (o) => (o.url.includes('checkSession') ? { status: 302, headers: { Location: 'https://sso2.hs.ac.kr/login.do' }, url: '', data: '<form action="https://result.hs.ac.kr/comm/login/user/loginProc.do"><input name="access_token" value="TOK"/></form>' } : getOk(o));
    await assert.rejects(() => es.fetchOpenPrograms(NOW), /SSO/);
    assert.strictEqual(posted, 0, '토큰을 이룸에 보내지 않음');
    HttpClient.post = postOk2;
    // 너무 큰 응답은 읽지 않음
    loggedIn = true;
    HttpClient.get = async (o) => (o.url.includes('List.do') ? { status: 200, headers: {}, url: '', data: page(open10) + ' '.repeat(2_000_001) } : getOk(o));
    await assert.rejects(() => es.fetchOpenPrograms(NOW), /너무 커서/);
    loggedIn = false;
    // 로그인했는데도 목록이 로그인 화면이면 실패
    HttpClient.get = getOk;
    HttpClient.post = async () => ({ status: 303, headers: {}, url: '', data: '' });
    await assert.rejects(() => es.fetchOpenPrograms(NOW), /이룸/);
  } finally {
    HttpClient.get = origGet;
    HttpClient.post = origPost;
  }
  console.log('  -> Test 62 e-Room non-subject programs PASSED');
}

console.log('\n======================================================');
console.log('🎉 ALL HSCTIS, NEXACRO, LMS NOTICES, TODOLIST, NOTIFICATIONS & DDAY TESTS PASSED! (62/62)');
console.log('======================================================\n');




