# DB 재설계 단계별 계획 (2절)

> 상위 목차: [`docs/db-redesign.md`](../../db-redesign.md)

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

## 완료 기록 (0~8단계, 2026-12-21 완료)

상태: `[x]` 완료·커밋 / `[-]` 구현·리뷰·검증 완료(커밋 대기) / `[ ]` 예정

| 단계 | 상태 | 내용 | 커밋 | 요약 · 남은 주의점 |
| --- | --- | --- | --- | --- |
| **0** 안전망 | `[x]` | 설계 문서, minSdk 26, 백업 차단, Gemini 제거, fixture, SQL/import 검사기 | `3387aa7` | `tests/fixtures/`, `check_sql_dialect.mjs`, `check_import_boundaries.mjs` |
| **1** LocalDb | `[x]` | `LocalDbPlugin`/`LocalDbHelper`/`LocalDbSql`, `001_init.sql`(20테이블+`v_agenda`), TS/Node/웹 드라이버 | `66e3553` | API 34 `45ms`·API 36 `11ms` (기준 150ms 통과) |
| **2** LMS 캐시 | `[x]` | `CacheTx`, `rc_course`·`rc_todo`·`rc_course_notice(_body)`·`rc_material` 그림자 쓰기 | `4f7e78d`, `af3ed44` | `test_remote_cache` 15건, Neon+Opus 리뷰 완료 |
| **3** 사용자 상태 | `[x]` | `us_read`·`us_read_from`·`us_alert_override`·`us_course_link`, 1회 멱등 import | `a27426a` | `test_user_state` 16건, Neon+Carbon 리뷰 완료 |
| **4** 일정 물질화 | `[x]` | `rc_event` 물질화 + `v_agenda`, `useLive`(64 LRU) 오늘·일정 화면 DB 전환 | `6239898` | `test_events_agenda` 9건 + `test_use_live` 10건 |
| **5** 학교·학사 | `[x]` | `rc_school_notice`·`lg_school_baseline`(앱 열)·`rc_academic`·`rc_profile`, 게스트→계정 import | `8247e09` | `test_school_academic` 10건, 1~4단계 재검증 H1·Neon 리뷰 반영 |
| **6** 공용 장부 | `[x]` | `lg_seen`·`lg_sent_reminder`·`lg_notification_log`·`lg_school_baseline`(워커 헬퍼, A안), Java 워커/알람/위젯 `v_agenda` 직접 조회, `syncNativeReminders` 제거, L2·L3·N1·`.corrupt` 백업·`CursorWindow` 가드 | `f97b7a7` | Opus 구현 + Neon 1차 + Carbon 독립 교차 리뷰(C0·H3·M4·L4·N2) 전부 반영·검증 완료(`test_ledger` 27건, JUnit 30/30, `build`·`cap sync` 통과) |
| **7** 백그라운드 학교 | `[x]` | D3 적용(`lib/academic` 제외, 비-K2Web 6개 유지), `SchoolNoticeChecker` → `lg_school_baseline` + `lg_notification_log` 이전 | `8a26dda` | Neon 구현 + Opus 독립 교차 리뷰(C0·H0·M1·L5·N4) 반영 완료(M1 재시딩·L1 `appSeen` 폴백·L3 선점 예외 발송·L4/L5 레거시 가드·N1·N4). `test_school_background` 6건, JUnit 40/40 통과 |
| **8** 정리 · v2.0.0 | `[x]` | `hs_lms_state` 제거(1회 이관 뒤 삭제), DB 정본 로드(`appStateDb`), 워커 `rc_todo` 정규 열 복원, `minSdk 26`·레거시·CSP 정리, **v2.0.0 `한신대 앱` 전환**(D4) | `dae7618` | Opus 구현 + Neon 1차 + Carbon 독립 교차 리뷰(C0·H1·M3·L2·N2) 반영·검증 완료(`test_state_migration` 17건, JUnit 40/40, `build` `501.79 kB`·`cap sync` 통과). PC 실측: 이관 `54.6ms`, 시작 로드 `2.9ms`(열린 연결 `0.9ms`), DB `400 KB` |
