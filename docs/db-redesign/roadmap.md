# DB 재설계 단계별 계획 (2절)

> 상위 목차: [`docs/db-redesign.md`](../db-redesign.md)

## 2. 단계별 계획 (0~8)

각 단계는 따로 커밋·리뷰한다. "검증"은 그 단계를 끝냈다고 말하기 전에 실행할 것이다. 모든 단계에서 `npm run build`, `npm test`, `cd android && ./gradlew testDebugUnitTest`를 통과해야 한다.

| 단계 | 내용 | 검증 기준 |
| --- | --- | --- |
| **0** 안전망 | 이 문서, minSdk 26, `dataExtractionRules`, Gemini 제거(구 설정 하위 호환), 공용 fixture(`tests/fixtures/` LMS todo·K2Web 목록, TS·Java 같은 파일), SQL 방언 검사기, import 경계 검사기 | 세 명령 통과. 검사기 자기 검증(위반 샘플 실패·정상 샘플 통과). 구 `geminiApiKey`·`useGeminiSummary`·`sec_gemini_api_key`가 남은 설정을 불러와도 오류 없이 지워짐(Test 41) |
| **1** LocalDb 뼈대 | Java `LocalDbPlugin`(query/batch/changes/deleteAccount) + `LocalDbHelper` assets 마이그레이션 러너, TS 브리지, Node(`node:sqlite`) 구현, `001_init.sql`(세 계층 빈 테이블), 계정별 파일 열기·전환·로그아웃 삭제 | Node 테스트: 마이그레이션 0→N, 재실행해도 변화 없음, `batch` 중간 실패 시 전부 취소, `changes` 테이블 목록. 에뮬레이터(API 26·36): 계정 A/B 전환 시 서로 데이터가 안 보임, 로그아웃 후 파일 없음, `adb backup`·기기 이전 대상 아님, Hot 프리페치 150ms 기준 실측 |
| **2** 원격 캐시 1차 (LMS) | `CacheTx`, `rc_course`·`rc_todo`·`rc_course_notice`·`rc_material`. 기존 `AppStateData` 저장은 유지하고 DB에 함께 쓴다(그림자 쓰기) | 같은 동기화 결과로 DB 행과 `AppStateData`가 같음(fixture 기반 비교 테스트). ID가 Java `TodoListParser`와 같음(fixture). 부분 실패 시 이전 행 유지 |
| **3** 사용자 상태 이전 | `us_read`·`us_read_from`·`us_alert_override`·`us_course_link`, 기존 `readNoticeIds`·`schoolReads`·`scheduleAlertOverrides` 1회 import(멱등), 읽음 표시를 DB에서 읽고 쓰기 | import 두 번 해도 같은 결과. 동기화 뒤에도 읽음 유지(동기화 코드가 `us_*`를 못 씀: 경계 검사 + CacheTx 거부 테스트) |
| **4** 일정 물질화 | `rc_event` 물질화(학교 일정·신청 기간·비교과) + 로직 없는 `v_agenda` 뷰(`rc_todo` + `rc_event`), 오늘·일정 화면을 `useLive`로 | 변환 함수 단위 테스트(마감 계산·카테고리 분류·중복 제거가 지금 `parseLectureDeadline`·`schedule.ts`·Java `parseDeadlineMs`와 같음). 화면 결과가 이전 구현과 같음(오프라인 미리보기) |
| **5** 학교·학사 데이터 | `rc_school_notice`·`rc_academic`·`rc_profile`(+ 앱 쪽 `lg_school_baseline`), 게스트 DB, 로그인 때 게스트 → 계정 import | K2Web fixture로 번호·제목·새 글 판단이 같음. 로그인 전 소식 보기 → 로그인 뒤 읽음 기준 유지 |
| **6** 공용 장부 | `lg_seen`·`lg_sent_reminder`·`lg_school_baseline`·`lg_notification_log`, Java 워커·알람·위젯이 같은 DB(`rc_todo`·`v_agenda`·장부)를 직접 읽고 씀(WAL), `syncNativeReminders` 제거 | 앱과 워커가 `lg_notification_log`(`INSERT OR IGNORE`)로 같은 항목을 두 번 알리지 않음(에뮬레이터: 앱 종료 → 워커 실행 → 앱 실행). 구버전 DB에서 화면을 열기 전에 워커가 먼저 실행돼도 `LocalDbHelper`가 스키마를 올려 정상 동작 |
| **7** 백그라운드 학교 새 글 | 사용자 결정(비-K2Web 7개 출처를 백그라운드에서 계속 확인할지)에 따라 `SchoolNoticeChecker`를 DB 장부로 옮기거나 범위 조정 | fixture로 TS/Java 일치. 결정한 출처만 워커가 요청함 |
| **8** 정리 | `hs_lms_state` 덩어리 저장 제거(1회 이전 뒤 삭제), 쓰지 않는 코드·필드 삭제, 크기·속도 측정, **v2.0.0 종합 앱 전환**(D4: 버전 `2.0.0`·앱 표시명·레포 리네임 시 `updateCheck.ts` 일괄 반영, `applicationId`·키스토어 유지), 릴리스 | 이전 버전(`v1.x`) 설치본 위에 업데이트 설치 → 읽음·알림 기록 유지, 중복 알림 없음. 시작 시간·DB 크기 기록 |
