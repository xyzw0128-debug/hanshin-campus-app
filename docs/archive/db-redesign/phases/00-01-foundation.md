# 0~1단계 구현 기록 (안전망 · LocalDb 뼈대)

> 상위 목차: [`docs/db-redesign.md`](../../../db-redesign.md)

## 3. 0단계에서 만든 것

- `android/variables.gradle`: `minSdkVersion = 26`
- `android/app/src/main/res/xml/data_extraction_rules.xml`, `AndroidManifest.xml`의 `android:dataExtractionRules`
- Gemini 제거: `src/services/gemini.ts` 삭제. 기기 안 요약은 `src/utils/noticeSummary.ts`로 분리(지금 동작 그대로). 설정 타입·저장소·배포 정책·로그인·설정·앱 정보 화면에서 키와 토글 삭제. `loadConfig`는 예전 필드를 버리고 다시 저장하며, 보안 저장소의 `sec_gemini_api_key`를 지운다
- `tests/fixtures/` (README 참고), `tests/test_fixtures.mjs`, `android/app/src/test/java/kr/ac/hs/lmsnotifier/FixtureParityTest.java`(테스트 전용 `org.json:json` 추가)
- `tests/check_sql_dialect.mjs`, `tests/check_import_boundaries.mjs`, 자기 검증 `tests/test_safety_checks.mjs`
- `npm test` = 기존 Test 1~62 + fixture + 검사기 자기 검증 + 두 검사기 실행 (네트워크 접속 없음)

minSdk 26이 되어 `Build.VERSION_CODES.M`·`O` 분기 일부가 항상 참이 되지만, 0단계에서는 동작을 바꾸지 않으려고 그대로 두었다(8단계 정리 대상).


## 4. 1단계에서 만든 것

- `src/db/migrations/001_init.sql`: 세 계층 빈 테이블 20개(`rc_*` 9, `us_*` 5, `lg_*` 4, `sync_state`, `meta`) + 인덱스 + `v_agenda`. `v_agenda` 열: `entry_kind`('todo'|'event'), `src_kind`(할 일은 `'todo'`), `src_id`, `sub_kind`, `course_id`, `course_name`, `title`, `category`, `starts_at`, `due_at`, `progress`, `alert_on`(`us_alert_override` 우선, 없으면 할 일 1·일정 `rc_event.alert_on`), `user_done`(`us_item_flag.flag='done'`). `us_item_flag.flag='hidden'`은 뺀다. 일정 중복 제거는 TS가 진 행을 `eligible = 0`으로 물질화한다(뷰는 고르지 않음)
- TS: `src/db/types.ts`, `sqlUtils.ts`, `migrations.ts`, `nodeDriver.ts`, `nativeDriver.ts`, `webDriver.ts`, `index.ts`(`getLocalDb()`). 아직 어떤 화면도 쓰지 않는다(`hs_lms_state` 그대로)
- Java: `LocalDbSql`(순수 규칙), `LocalDbHelper`(WAL, `busy_timeout` 5000, `foreign_keys` OFF, assets 마이그레이션), `LocalDbPlugin`(`localDbChange` 이벤트), `MainActivity`에 등록
- **WAL·`busy_timeout`은 연결마다 걸린다**: `AccountOpenHelper.onConfigure`의 `PRAGMA busy_timeout = 5000`은 주 연결에만 걸리고 WAL 읽기 연결은 Android 기본값으로 남는다. 따라서 앱(플러그인)·워커·알람·위젯 등 Java 쪽은 모두 프로세스 싱글턴 `LocalDbHelper.get(ctx)`(`synchronized` 직렬화)를 거쳐 연다. `SQLiteDatabase.openDatabase`나 별도 `SQLiteOpenHelper`로 같은 파일을 직접 열면 `busy_timeout`이 없어 워커와 겹칠 때 바로 `SQLITE_BUSY`가 나고, WAL 설정 없이 쓰기 연결을 열면 저널 모드가 풀릴 수 있다
- 자리표시자 값은 세 드라이버 모두 `types.ts`의 `sanitizeSqlParams`·`sanitizeStatements`로 직렬화 전에 검사한다: `undefined`→`null`, `NaN`·`±Infinity`와 문자열·숫자·boolean·null 밖의 값(객체·배열·bigint 등)은 거부(JSON이 조용히 `null`로 바꾸는 것을 막음). BLOB 조회 결과는 네이티브·Node 모두 base64 문자열
- 1단계 리뷰 보완(12-17): `us_read.is_read`, `lg_school_baseline`의 `baseline_no` NULL 허용·`last_seen_no`·`worker_notified_no`, `rc_course_notice`·`rc_material.course_name`, 손상 파일 자동 삭제 차단, 주인 없는 파일 인수 금지, `INSERT/UPDATE OR ROLLBACK` batch 차단, 리스너 오류 격리, 개발 서버 본문 16MB 상한(`Content-Length` 선검사 + `Connection: close`)·UTF-8 디코딩, 소스 zip에서 `.localdb/` 제외, SQL 방언 검사기 `src/**` + Java 소스 확장
- 추후 단계 주의점: 6단계 전에 자기 DB(`AccountOpenHelper`)가 손상되면 `us_*`까지 지우는 기본 `DefaultDatabaseErrorHandler` 대신 `.corrupt` 백업(이름 변경) 핸들러를 넘길 것. 또한 `rc_academic.json`·`rc_course_notice_body.body_html`은 API 28+ `CursorWindow` 한 행 2MB 한도 안에서 유지할 것
- Gradle `copyDbMigrations`, 단위 테스트 입력에 `src/db/migrations` 추가
- 테스트: `tests/test_local_db.mjs`(`npm test`), `LocalDbUtilsTest`(JUnit), `LocalDbInstrumentedTest`(기기, `./gradlew connectedDebugAndroidTest`). 기기 테스트는 테스트 전용 계정 해시만 쓰고 지우며 게스트 파일에는 쓰지 않는다
- 기기 측정(12-17, `LocalDbInstrumentedTest.hotPrefetchTiming`, 할 일 300·일정 200·과목 공지 300·학교 공지 200·과목 20 → 1231행 읽기): API 34 에뮬레이터(`lmsTest`) 42ms → 보완 후 7개 테스트 45ms, API 36(`lmsTest36`) 11ms. 기준 150ms 통과. API 26 실기기·에뮬레이터는 아직 없음
- 남은 1단계 검증: API 26 기기, `adb backup`·기기 이전 제외 확인(0단계 `dataExtractionRules`로 설정만 됨)
