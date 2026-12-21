# 공용 파서 fixture

TS 테스트(`tests/test_fixtures.mjs`, `npm test`)와 Java JUnit 테스트(`android/app/src/test/java/kr/ac/hs/lmsnotifier/FixtureParityTest.java`, `./gradlew testDebugUnitTest`)가 **같은 파일**을 읽어 같은 결과를 내는지 확인한다.

- 모든 HTML은 **손으로 만든 합성 샘플**이다. 실제 학번·이름·쿠키·과목 코드를 넣지 않는다.
- 실제 응답 구조(클래스 이름, `fnGoContent`·`jf_viewArtcl` 인자 순서)만 따른다.
- 각 폴더: `*.html` + 같은 이름의 `*.expected.json`.
- 마감 시각은 시간대에 따라 ms가 달라지므로 **기기 현지 시각 문자열**(`YYYY-MM-DDTHH:mm:ss`)로 적는다. 마감이 없으면 `null`.

| 폴더 | TS 파서 | Java 파서 |
| --- | --- | --- |
| `lms_todo/` | `LmsScraperService.parseTodoListHtml` (+ `parseLectureDeadline`) | `TodoListParser.parse` / `parseDeadlineMs` |
| `k2web_board/` | `homepageScraper.parseBoardList` / `findNewNotices` | `SchoolNoticeParser.parse("k2", …)` / `findNew` |
| `local_db/sql_cases.json` | `src/db/sqlUtils.ts`·`migrations.ts`·`types.ts` (`tests/test_local_db.mjs`) | `LocalDbSql` (`LocalDbUtilsTest`) — SQL 문장 분할·읽기 가드·바뀐 테이블·마이그레이션 정렬·계정 파일 이름 |
