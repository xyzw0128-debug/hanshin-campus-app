# 한신대 종합 앱 DB 재설계 — 세션 인수인계 (`HANDOFF.md`)

> **새 세션 시작 시 읽는 순서**: `HANDOFF.md`(이 파일) → [`docs/db-redesign.md`](docs/db-redesign.md)
>
> **자동 업데이트 규칙**:
> - 작업 단위 하나(단계 구현 · 코드 리뷰/수정 · 검증 · 커밋 · 확정 결정 변경)가 끝날 때마다 이 파일의 **1. 현재 위치**, **4. 단계별 로드맵**, **5. 미검증 잔여 항목**, **7. 업데이트 이력**을 반드시 최신 상태로 갱신한다.
> - **충돌 방지**: 오케스트레이터(지휘자) 아래에서 실행되는 위임 워커(Opus / Carbon)는 브리프에 별도 지시가 없으면 이 파일을 수정하지 않고, 지휘자(Neon)가 리뷰·검증을 마친 뒤 일괄 갱신한다. 단독 세션이면 작업자가 직접 갱신한다.
> - **보안**: 학번·비밀번호·쿠키·API 키·키스토어 정보는 절대 이 파일에 적지 않는다.

---

## 1. 현재 위치 (스냅샷)

- **현재 브랜치**: `feature/db-redesign` (원격 `origin/feature/db-redesign` 동기화됨 · 베이스: `origin/claude/progress-md-9c-c33787` `00022b6`)
- **주요 커밋**:
  - `3387aa7`: DB 재설계 0단계 (안전망 테스트, `minSdk 26`, 백업 차단, Gemini AI 제거)
  - `66e3553`: DB 재설계 1단계 (`LocalDb` 뼈대, `001_init.sql` 동결, 계정별 DB 파일, 테스트, Carbon·Opus 리뷰 및 B안 보완 완료)
  - `4f7e78d`: `"DB 재설계 1단계: 개발 가이드와 디자인 도구 추가"` *(외부 실수 푸시로 2단계 초기 구현 코드가 함께 혼입됨; 히스토리 유지 결정)*
  - `af3ed44`: **DB 재설계 2단계 마무리** (Neon 1차 리뷰 + Claude Opus 2차 리뷰 수정, 회귀 테스트 15건, `docs/db-redesign.md` 5절 반영)
  - `bdd30c2`: 세션 인수인계(`HANDOFF.md`) 문서·규칙 추가 및 2단계 완료 기록
  - `a27426a`: **DB 재설계 3단계** (`us_read`·`us_read_from`·`us_alert_override`·`us_course_link`, 1회 멱등 import, `userStateStore`, Neon 1차 + Carbon 교차 리뷰 보완, `test_user_state` 16건)
- **현재 워킹트리 상태**: 3단계 커밋 완료 후 **4단계(일정 물질화 `rc_event` + `v_agenda` + `useLive`)** 착수

### 지금 바로 이어갈 작업 (4단계: 일정 물질화 + `v_agenda` + `useLive`)

1. **3단계 완료**: Opus 구현 + Neon 1차 리뷰 + Gemini 4 Carbon 독립 교차 리뷰·수정·직접 검증 완료 후 커밋(`a27426a`)까지 마쳤다.
   - 검증 통과: `npm run build`(`dist/` 내 `node:sqlite`·`DatabaseSync`·`/api/localdb` 0건, 메인 번들 `462.42 kB`), `npm test`(8개 스크립트 전체 통과, `test_user_state` 16/16), `test_remote_cache` 5회 연속 통과, `./gradlew testDebugUnitTest --rerun`(18/18).
2. **다음 절차 (4단계)**:
   1. **4단계(일정 물질화 `rc_event` + 로직 없는 `v_agenda` + `useLive` 64 LRU, 오늘·일정 화면 연동)** 설계·구현을 Claude Code Opus(`delegate_task`)에 위임.
   2. 구현 완료 후 Neon 코드 리뷰·필요 시 Carbon 교차 리뷰·직접 검증 → `docs/db-redesign.md` & `HANDOFF.md` 갱신 → 사용자 확인 후 4단계 커밋.

---

## 2. 작업 방식 · 역할 분담 (오케스트레이터 규칙)

- **지휘 · 코드 리뷰**: **Neon** (`gemini-pro-orchestrator-neon`)
- **상세 설계 · 구현**: **Claude Code Opus** (`providerInstanceId: "claudeAgent"`, `model: "claude-opus-5-5"`) — `delegate_task`로 위임
- **필요 시 교차 독립 리뷰**: **Gemini 4 Carbon** (`providerInstanceId: "antigravity_2"`, `model: "gemini-4-carbon"`)
- **운영 원칙**:
  - 작은 리뷰 수정은 지휘자(Neon)가 직접 처리하고, 새 델리게이트는 띄우지 않는다.
  - 매 단계마다 **구현(Opus) → 코드 리뷰(Neon / 필요 시 Carbon) → 수정 및 전체 검증 → `docs/db-redesign.md` & `HANDOFF.md` 갱신 → 사용자 승인 후 단계별 커밋**(푸시는 별도 요청 시) 순서를 지킨다.

---

## 3. 확정된 사용자 결정

| # | 결정 | 내용 |
| --- | --- | --- |
| D1 | `minSdkVersion` 상향 | `22 → 26` (Android 8.0+, 0단계 반영 완료) |
| D2 | 계정 격리 방식 | 계정별 SQLite 파일 `hs_app_<accountTag>.db` (`userId.trim().toLowerCase()` SHA-256 앞 8자리, `meta.account_hash` 전체 64자리 확인 + `_2`..`_16` 충돌 회피) + 로그아웃·게스트 `hs_app_guest.db`. 명시적 로그아웃 시 계정 파일 삭제·게스트 파일 유지 |
| D3 | 비-K2Web 7개 출처 백그라운드 유지 | **`도서관(서울)`(`lib/academic`)만 제외**, 나머지 6개(`lib/notice`, `sw/notice`, `sw/program`, `job/board`, `job/posting`, `him`)는 7단계에서 백그라운드 확인 유지 |
| — | Gemini AI 완전 제외 | `src/services/gemini.ts`·API 키·설정·UI 모두 제거(0단계). DB `derived` 계층 미도입. 공지 3줄 요약·긴급 판정은 기기 안 규칙(`src/utils/noticeSummary.ts`, `isEmergencyNotice`)만 사용 |
| — | 서버 DB 미도입 | 개인 데이터는 100% 기기 내장 SQLite에 저장 (공식화 시 공용 카탈로그 피드만 추후 검토) |
| — | 백업 차단 | `allowBackup="false"` + `dataExtractionRules.xml`로 Android 12+ 클라우드 백업·기기 이전에서 모든 영역(`root`, `file`, `database`, `sharedpref`, `device_*`) 제외 |
| — | `001_init.sql` 동결 | 1단계(`66e3553`)로 동결. 이후 스키마 변경은 `002_*.sql`부터 작성(`v_agenda` 참조 열 변경 시 `DROP VIEW IF EXISTS v_agenda;` → 변경 → `CREATE VIEW v_agenda AS …` 순서) |

---

## 4. 단계별 로드맵 및 진행 현황 (0~8단계)

상태 표기: `[x]` 완료·검증·커밋 / `[-]` 구현 완료·리뷰 및 마무리 커밋 대기 / `[ ]` 예정

| 단계 | 상태 | 내용 | 커밋 | 핵심 산출물 · 남은 확인 · 추후 주의점 |
| --- | --- | --- | --- | --- |
| **0** 안전망 | `[x]` | 설계 문서, minSdk 26, 백업 차단, Gemini 제거, 공용 fixture, SQL 방언/import 경계 검사기 | `3387aa7` | `docs/db-redesign.md`, `tests/fixtures/`, `check_sql_dialect.mjs`, `check_import_boundaries.mjs`, `FixtureParityTest` |
| **1** LocalDb 뼈대 | `[x]` | Java `LocalDbPlugin`/`LocalDbHelper`/`LocalDbSql`, `001_init.sql`(20테이블+`v_agenda`), TS/Node/웹 드라이버, 계정별 파일·삭제 | `66e3553` | API 34(`45ms`)·API 36(`11ms`) 핫 프리페치 150ms 기준 통과. *(미검증: API 26 기기, 실제 `adb backup`/이전 제외)* |
| **2** 원격 캐시 1차 (LMS) | `[x]` | `CacheTx`, `rc_course`·`rc_todo`·`rc_course_notice`·`rc_course_notice_body`·`rc_material` 그림자 쓰기 (`hs_lms_state` 병행 유지) | `4f7e78d`, `af3ed44` | Opus 구현 + Neon 1차 리뷰 + Opus 2차 리뷰·수정·직접 검증·커밋 완료(`build`·`test` 15건·`testDebugUnitTest` 18/18 통과). *(미검증: 에뮬레이터 실동기화 확인)* |
| **3** 사용자 상태 이전 | `[x]` | `us_read`·`us_read_from`·`us_alert_override`·`us_course_link`, 기존 상태 1회 멱등 import, 읽음/오버라이드 DB 읽기·쓰기 | `a27426a` | Opus 구현 + Neon 1차 리뷰 + Carbon 독립 교차 리뷰·수정·직접 검증·커밋 완료(`build`·`test` 8스크립트/`test_user_state` 16건·`test_remote_cache` 5회 연속·`testDebugUnitTest` 18/18 통과). *(미검증: 에뮬레이터 실흐름 확인)* |
| **4** 일정 물질화 | `[-]` | `rc_event` 물질화(`categorizeSchedule`·`dedup_key`·`eligible`·`alert_on`) + `v_agenda`, `useLive`(64 LRU)로 오늘·일정 화면 전환 | — | **진행 중(Opus 위임)**. 기존 `parseLectureDeadline`·`schedule.ts`·Java `parseDeadlineMs`와 패리티 테스트. **`rc_event`의 `(src_kind, src_id)`는 반드시 `scheduleAlertKey(ScheduleItem.id)` 사용** |
| **5** 학교·학사 데이터 | `[ ]` | `rc_school_notice`·`rc_academic`·`rc_event`, 게스트 DB(`hs_app_guest.db`), 로그인 시 게스트 → 계정 import | — | K2Web fixture 일치 테스트, 로그인 전 읽기 → 로그인 후 기준 유지 |
| **6** 공용 장부 | `[ ]` | `lg_seen`·`lg_sent_reminder`·`lg_school_baseline`·`lg_notification_log`, Java 워커/알람/위젯 직접 DB 읽기·쓰기, `syncNativeReminders` 제거 | — | **주의**: 6단계 전 `AccountOpenHelper`에 `.corrupt` 백업 핸들러 적용, `CursorWindow` 2MB 한도 준수, Java 워커 `rc_todo` 동시 쓰기 시 `sync_gen` 잠금/조건부 갱신 |
| **7** 백그라운드 학교 새 글 | `[ ]` | D3 적용(`lib/academic` 제외, 나머지 비-K2Web 6개 유지), `SchoolNoticeChecker`를 DB 장부로 이전 | — | **주의**: 워커 기준 번호 `MAX(last_seen_no, worker_notified_no)`, 첫 기준 설정 시 `worker_notified_no`에만 기록 |
| **8** 정리 · 릴리스 | `[ ]` | `hs_lms_state` 제거(1회 이전 뒤 삭제), 미사용 코드·`Build.VERSION_CODES.M`/`O` 분기 정리, 크기·속도 측정 | — | 구버전 앱 위 업데이트 설치 시 읽음·알림 이력 유지 및 중복 알림 0건 확인 |

---

## 5. 핵심 기술 제약 · 환경 · 검증 명령

### 아키텍처 · SQLite 제약
- **SQLite 3.8.x 방언 강제**: UPSERT(`ON CONFLICT DO UPDATE`), `INSERT OR REPLACE`/`REPLACE INTO`, `RETURNING`, `STRICT`, `GENERATED ALWAYS`, `json_*`/`->`/`->>`, 윈도 함수(`OVER`), `FILTER`, `IIF()`, `format()`, `RENAME/DROP COLUMN` 금지.
  - Upsert는 반드시 한 `batch` 안의 **`INSERT OR IGNORE` + `UPDATE`** 2문장으로 작성한다.
  - 검사기 `tests/check_sql_dialect.mjs`가 `src/**`(`.sql`·`.ts`·`.tsx`)와 `android/app/src/main/java/kr/ac/hs/lmsnotifier/**`(`.java`) 전체를 검증한다.
- **import 경계**: `src/sync/**`·`src/sources/**` → `src/db/repos/userState` 금지, `src/features/**` → `src/sources/**` 직접 import 금지 (`tests/check_import_boundaries.mjs`).
- **Java 단일 진입점**: WAL·`PRAGMA busy_timeout = 5000`은 연결마다 걸리므로, Java(플러그인·워커·알람·위젯)는 반드시 프로세스 싱글턴 `LocalDbHelper.get(ctx)`를 거친다.
- **계정 해시**: DB 파일명·`account` 키는 `userId.trim().toLowerCase()`의 SHA-256 64자리(`DebugLog.sessionTag` 사용 금지).
- **`us_read` 판정**: '안 읽음으로 되돌리기'는 `is_read = 0`으로 저장하므로 `COALESCE(r.is_read, 0) = 1`로 판정한다.
- **네이티브 `HttpURLConnection` Cookie 주의**: 앱 프로세스가 떠 있을 때 `Cookie` 헤더를 직접 넣지 않는다(Capacitor `CookieHandler` 중복 → LMS HTTP 500).

### 실행 환경 및 표준 검증 명령
- **도구 버전**: Node `v26.8.1`(`node:sqlite` 내장), Java 17 (`/usr/lib/jvm/java-17-openjdk-amd64`), Android SDK (`/home/lael/Android/Sdk`), AVD `lmsTest`(API 34)·`lmsTest36`(API 36).
- **표준 오프라인 검증**:
  ```bash
  npm run build
  npm test
  cd android && JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 ANDROID_HOME=/home/lael/Android/Sdk ./gradlew testDebugUnitTest
  ```
- **에뮬레이터 계측 테스트** *(전체 무필터 `connectedDebugAndroidTest`는 기존 템플릿 `com.getcapacitor.myapp.ExampleInstrumentedTest`가 패키지명 불일치로 실패하므로 클래스 지정 필수)*:
  ```bash
  cd android && JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 ANDROID_HOME=/home/lael/Android/Sdk ./gradlew connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=kr.ac.hs.lmsnotifier.LocalDbInstrumentedTest
  ```
- **미검증 잔여 항목**:
  - API 26(Android 8.0) 실기기/에뮬레이터 검증 (현재 AVD 미보유)
  - 실제 `adb backup` 및 D2D 기기 이전 제외 동작 검증
  - 에뮬레이터 실제 동기화 이후 2단계 SQLite DB 행 확인
  - 에뮬레이터 업데이트 설치 → 3단계 첫 실행 1회 import → 읽음·알림 유지 및 로그아웃·재로그인·계정 전환 실제 흐름 확인

---

## 6. 안전 · Git 규칙

- **열람·수정 절대 금지**: `.env`, `android/app/hs-lms.keystore`.
- **실서버 접속 테스트 금지**: `tests/test_lms_connection.mjs`, `tests/test_all_courses.mjs`는 실제 계정으로 학교 서버에 로그인하므로(SSO 재로그인 시 PC 세션 끊김) **사용자 명시 승인 없이 실행 금지**.
- **커밋 · 푸시**: 사용자 확인 후에만 수행한다. 의도치 않은 파일이 섞이지 않도록 `git add -A`/`.` 대신 **대상 파일 경로를 명시해 스테이징**한다.

---

## 7. 업데이트 이력

| 일시 (KST) | 작업 | 커밋 | 검증 결과 | 다음 할 일 |
| --- | --- | --- | --- | --- |
| 2026-12-17 | **0단계 완료**: 설계 확정, `minSdk 26`, 백업 차단, Gemini AI 제거, 공용 fixture 및 검사기 구축 | `3387aa7` | `npm run build` · `npm test`(68건) · `testDebugUnitTest`(10/10) 통과 | 1단계 착수 |
| 2026-12-17 18:17 | **1단계 완료**: `LocalDb` 뼈대, `001_init.sql` 동결, 계정별 파일, Carbon 리뷰 + Opus 재리뷰 B안 보완 | `66e3553` | `npm run build` · `npm test` · `testDebugUnitTest`(18/18) · API 34(`45ms`)/API 36(`11ms`) 통과 | 2단계 착수 |
| 2026-12-17 18:28~29 | **2단계 Opus 구현 완료** + `HANDOFF.md` 인수인계 체계 최초 구축 *(개발 가이드 커밋 `4f7e78d`에 2단계 코드 혼입, `docs/db-redesign.md` 5절 워킹트리 반영)* | `4f7e78d` *(혼입, 미검증)* | Opus 보고: `build` · `test`(7개 스크립트, `test_remote_cache` 11건 포함) · `testDebugUnitTest`(18/18) 통과 *(Neon 미검증)* | **Neon 2단계 코드 리뷰·검증 → `4f7e78d` 정리/마무리 커밋 → 3단계** |
| 2026-12-17 22:07 | **2단계 Neon 코드 리뷰·수정·직접 검증 완료** (`getPortalNotices` 오류 전파, `CacheTx`/`recordSyncFailure`/`lmsShadow` 동시성·중단 가드, 목록 재동기화 시 공지 상세 메타 보존, `App`/`useLmsSync` `authEpoch` 경합 차단, 회귀 테스트 추가) | *(워킹트리, 커밋 대기)* | `npm run build`(`451.32 kB`, `dist/` 격리 확인) · `npm test`(7개 스크립트, `test_remote_cache` 14/14) · `testDebugUnitTest --rerun`(18/18) 통과 | **`4f7e78d` 정리/마무리 커밋 승인 → 3단계(Opus)** |
| 2026-12-18 08:50 | **2단계 완료**: Claude Opus 2차 심층 리뷰·수정·직접 검증 후 2단계 마무리 커밋 + `HANDOFF.md` 인수인계 규칙 커밋 정리 | `af3ed44`, `bdd30c2` | `npm run build`(`451.97 kB`, `dist/` 격리 확인) · `npm test`(7개 스크립트, `test_remote_cache` 15/15) · `testDebugUnitTest --rerun`(18/18) 통과 | **3단계(사용자 상태 이전) Opus 위임 착수** |
| 2026-12-18 09:08 | **3단계 Opus 구현 + Neon 1차 리뷰·수정·직접 검증 완료** (`userState.ts`, `userStateStore.ts`, `enqueueAccountTask`, `App.tsx`/`useLmsSync.ts` 연동, `test_user_state.mjs` 15건, `docs/db-redesign.md` 6절) | *(워킹트리, 커밋 대기)* | `npm run build`(`461.05 kB`, `dist/` 격리 확인) · `npm test`(8개 스크립트, `test_user_state` 15/15) · `testDebugUnitTest --rerun`(18/18) 통과 | Carbon 독립 교차 리뷰 |
| 2026-12-18 09:26 | **3단계 완료**: Gemini 4 Carbon 독립 교차 리뷰·수정·직접 검증 및 커밋 (Critical 0 · High 1 · Medium 5 · Low 2 · Nit 3 전부 반영) | `a27426a` | `npm run build`(`462.42 kB`, `dist/` 격리 확인) · `npm test`(8개 스크립트, `test_user_state` 16/16) · `test_remote_cache` 5연속 · `testDebugUnitTest --rerun`(18/18) 통과 | **4단계(일정 물질화 + `useLive`) Opus 위임 착수** |
