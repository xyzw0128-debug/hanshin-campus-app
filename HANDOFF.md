# 한신대 종합 앱 DB 재설계 — 세션 인수인계 (`HANDOFF.md`)

> **새 세션 시작 시**: 이 파일 먼저 확인 → 필요한 문서만 트리 목차([`docs/db-redesign.md`](docs/db-redesign.md))에서 골라 열람.
>
> **갱신 규칙**: 작업 단위 종료 시 **1·4·5·6절**을 갱신한다. 위임 워커(Opus/Carbon)는 별도 지시 없으면 직접 수정하지 않고 지휘자(Neon)가 리뷰 후 일괄 갱신. 이력 표는 **최근 5건만 유지**하고 과거 이력은 [`docs/db-redesign/history.md`](docs/db-redesign/history.md)로 옮긴다. 학번·비밀번호·쿠키·API 키·키스토어 기록 금지.

---

## 1. 현재 위치

- **브랜치**: `feat/v2.0.1-improvements` (`main` `bd7235a`에서 분기, PR 검토 대기). PR #17(알림·공지 버그)·PR #18(가로·태블릿)은 `main`에 병합됨
- **최근 작업**: 실사용 점검 7건 개선(PR #20) → 동기화 시간 단축·자동 조회 주기·공지 화면 정리(둘 다 PR #20). 6절 2027-01-01 두 행. 실기기(Android 9)에서 확인함
- **배포본**: `v2.0.0`(`versionCode 12`, 서명 APK, GitHub Release 게시). 병합된 PR #17·#18과 이번 작업은 아직 배포하지 않음
- **다음 할 일**: PR 병합 → 버전 `2.0.1`(`versionCode 13`) 릴리스 빌드 → 실기기 설치·`v1.4.0 → v2` 덮어쓰기 확인 → 후속 개선(인앱 LMS WebView 브라우저[`docs/in-app-browser-plan.md`], 식단표 서버 연동 등)

---

## 2. 역할 분담 · 문서 트리

- **역할 분담 (상시 규칙: [`.agents/rules/agent-workflow.md`](.agents/rules/agent-workflow.md), `작성자 ≠ 리뷰어` Cross-family 원칙)**:
  - **소형 작업**(1~3파일, 단순 수정): Neon 단독 구현 + 검증
  - **중형 작업**(5~10파일, 스키마 변경 없음 — 예: 7단계): Neon 구현 → Opus (`claudeAgent`) 독립 교차 리뷰 → Neon 반영·검증
  - **대형 · 고위험 작업**(이관·삭제·대규모 전환 — 예: 8단계): Neon 설계·명세 → Opus 구현 → Neon 1차 리뷰 → Carbon (`antigravity`) 독립 교차 리뷰
- **커밋 · 푸시**: 사용자 확인 후 대상 파일 경로 명시 스테이징(`git add -- <paths>`).
- **문서 트리** (내용 손실 없이 선택 열람):
  - [`docs/README.md`](docs/README.md) — 현행 한신대 종합 앱(`v2.0+`) 문서 vs 구 `v1.x` 아카이브(`docs/legacy-v1-lms/`) 전체 지도
  - [`docs/db-redesign.md`](docs/db-redesign.md) — DB 재설계 경량 목차(절 번호 → 파일 매핑)
  - [`docs/db-redesign/architecture.md`](docs/db-redesign/architecture.md) — 1절 아키텍처·규칙 / [`roadmap.md`](docs/db-redesign/roadmap.md) — 2절 로드맵
  - `docs/db-redesign/phases/` — `00-01` ~ `08-cleanup-v2.md` 단계별 원문 상세 / [`history.md`](docs/db-redesign/history.md) — 과거 전체 이력

---

## 3. 확정 결정

| # | 결정 | 핵심 내용 |
| --- | --- | --- |
| D1 | `minSdkVersion` | `22 → 26` (Android 8.0+, 0단계 반영) |
| D2 | 계정 격리 | 계정별 SQLite `hs_app_<tag>.db`(정규화 아이디 SHA-256 앞 8자리, `meta.account_hash` 64자리 확인, `_2`..`_16`) + 게스트 `hs_app_guest.db`. 명시적 로그아웃 시 계정 파일 삭제·게스트 유지 |
| D3 | 비-K2Web 7개 출처 | **`도서관(서울)`(`lib/academic`)만 제외**, 나머지 6개(`lib/notice`, `sw/notice`, `sw/program`, `job/board`, `job/posting`, `him`)는 7단계에서 백그라운드 확인 유지 |
| D4 | v1→v2 저장소 구분 (A안) | 단일 저장소 유지: `v1.x` = LMS 전용(`legacy/v1-lms`·`v1.4.0` 태그 동결) / **`v2.0.0+` = `한신대 앱`**(GitHub `xyzw0128-debug/hanshin-campus-app`). `applicationId`(`kr.ac.hs.lmsnotifier`)·Java 패키지·`hs-lms.keystore`·알림 채널 ID 고정. 8단계에서 버전 `2.0.0`(`versionCode 12`)·표시명·문구·`updateCheck.ts` 일괄 반영 |
| D5 | v2.0.0 UI 기준·수집 범위 | 조합 시안 수정판 기준 5탭(`오늘·학습·수업·캠퍼스·나`) + 게스트/온보딩. **로그인 입력은 학번이 아니라 통합 ID/PW**. **식단표 이미지는 앱에 미포함**(추후 사용자 서버 텍스트 추출 검토). HSCTIS 포털 공지(`ds_notice`) 제외, 생활관(`1516/1531`)·졸업사정(`1990`) 보류. `schoolBoardSubscribed` 토글 UI 및 신규 수집기 화면 연결은 2단계 UI 재구성에서 구현 |
| 불변 | AI·서버·백업·스키마 | Gemini AI 완전 제외(기기 안 규칙 요약도 2027-01-01 삭제) · 서버 DB 미도입 · `allowBackup="false"` + `dataExtractionRules` 전체 제외 · `001_init.sql` 동결(변경은 `002_*.sql`부터, `v_agenda` 참조 열 변경 시 DROP→변경→CREATE) · 6단계 추천안 A(`SchoolNoticeChecker` 전환은 7단계) |

---

## 4. 단계별 로드맵 (0~8)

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

---

## 5. 핵심 DB 제약 · 검증 · 미검증 잔여 항목

- **SQLite 3.8.x 강제**: `ON CONFLICT DO UPDATE`, `INSERT OR REPLACE`/`REPLACE INTO`, `RETURNING`, `STRICT`, `GENERATED`, `json_*`/`->`/`->>`, 윈도 함수, `FILTER`, `IIF`, `format`, `RENAME/DROP COLUMN` 금지. Upsert는 한 `batch` 안 `INSERT OR IGNORE` + `UPDATE`. (`check_sql_dialect.mjs`로 TS/SQL/Java 전수 검사)
- **경계·네이티브 규칙**: `src/sync/**`·`src/sources/**` → `userState`/`userStateStore`·`.batch(`·`us_*` DML 금지(`check_import_boundaries.mjs`) · Java DB는 반드시 싱글턴 `LocalDbHelper.get(ctx)`(`exists`/`queryIfExists`/`batchIfExists`) 경유 · 계정 해시는 `userId.trim().toLowerCase()` SHA-256 64자리(`DebugLog.sessionTag` 금지) · `us_read` 판정은 `COALESCE(is_read, 0) = 1` · 앱 프로세스 실행 중 `HttpURLConnection` `Cookie` 헤더 직접 주입 금지.
- **실행 환경 및 오프라인 검증**:
  - Windows(현재): Node `v26.14.0`, Temurin JDK `17.0.21.1`, Android SDK `C:/Users/xyzw0/AppData/Local/Android/Sdk` → PowerShell에서 `npm.cmd run build`, `npm.cmd test`, `android\gradlew.bat :app:testDebugUnitTest --rerun`.
  - Linux: Node `v26.8.1`, OpenJDK 17, AVD `lmsTest`(API 34)·`lmsTest36`(API 36).
  - 계측 테스트는 클래스 지정 필수: `-Pandroid.testInstrumentationRunnerArguments.class=kr.ac.hs.lmsnotifier.LocalDbInstrumentedTest`.
- **미검증 잔여 항목 (에뮬레이터/기기)**:
  - API 26(Android 8.0) 실기기/에뮬레이터 (`lmsTest36` API 36에서는 `LocalDbInstrumentedTest` 13/13 · `bmgr backupnow` 백업 차단 · 게스트 `hs_lms_state` 자동 이관·삭제 · 첫 부팅 `68ms` 확인 완료)
  - 실계정: 새 강의가 열렸을 때 백그라운드 알림이 한 번 오는지 (`all`에 안 열린 강의가 있다는 근거는 HAR 2026-10-02 분석. 원본 HAR은 Linux PC에만 있음)
  - 로그인 실계정 실흐름: `v1.4.0` 릴리스 APK 위에 `v2.0.0` 릴리스 APK 덮어쓰기 업데이트 설치 → 읽음·알림 이력 유지·중복 알림 0건, 앱 종료→워커→앱 중복 알림 0건, 알람 발화·재부팅 재예약·위젯, 로그아웃 뒤 파일/알람 0건
  - 가로·태블릿: 실제 태블릿·폴더블 기기, 가로에서 키보드를 올린 입력 화면 (브라우저 크기 6종과 `lmsTest36` 폰 회전만 확인)
  - 학기 전환(`src/utils/academicTerm.ts`, 날짜를 바꾼 단위 테스트만 확인): 계절학기를 실제로 듣는 계정의 시간표·전자출결, 여름 계절학기 코드 `3`(겨울 `4`에서 짐작), 수강신청 기간 카드와 새 학기 시간표 전환(2027-01-25~), 성적·등록 기간의 하루 1번 자동 조회
  - 동시에 받기: 첫 로그인(저장된 학사일정이 없을 때), 전자출결·이룸 세션만 끊긴 상태, 느린 이동통신망은 단위 테스트만 확인
  - 캘린더 종일 일정: 삼성 캘린더만 확인, 구글 캘린더 미확인
  - 계절학기 공시 성적(수강 기록이 없어 응답 0건까지만 확인)·다음 학기 복학 신청 상태(신청 기록이 없음)

---

## 6. 최근 업데이트 이력 (최근 5건 · 전체: [`history.md`](docs/db-redesign/history.md))

| 일시 (KST) | 작업 | 커밋 | 검증 결과 | 다음 할 일 |
| --- | --- | --- | --- | --- |
| 2026-12-22 | **HTML 시안 1:1 UI 정합성 전면 반영(Opus) + 인앱 브라우저 검토 메모 + `v2.0.0` APK·릴리스 갱신**: 비로그인 게스트 첫 화면, 공용 헤더·알림함(`AlertsScreen`)·동기화 시트(`SyncSheet`)·`나` 테마 토글, 구 `ClassesView` 제거→`CourseScreen`·`AttendanceScreen`·`ScheduleCalendar`·`AcademicScreens`·`SettingsView` v2 전환, `학습` 탭 시안 일치, `나` 3×2 대칭, `Highlight` 검색 강조, [`docs/in-app-browser-plan.md`](docs/in-app-browser-plan.md) 저장 | *(main 최신)* | `build`(`327.64 kB`) · `test`(17스위트) · `cap sync` · JUnit(44/44) · `lintVitalRelease` · **`assembleRelease` (`lms-notifier-v2.0.0.apk`, `2.63 MB`, `apksigner` 통과) · 태그·Release `v2.0.0` 갱신 완료** | **실기기 확인 및 인앱 브라우저 등 후속 개선** |
| 2026-12-23 | **알림·공지 버그 5건 + 로그인 직후 동기화 표시 1건 수정**: ① 새 강의 알림 누락(앱이 안 열린 강의까지 본 것으로 기록 → `lms_lecture`로 분리, 워커만 기록) ② 마감 지난 과제를 새 과제로 알림 ③ 첫 동기화 일부 실패 뒤 기존 항목을 몰아 알림(`newItemChecker`·`lg_app_baseline_*`) ④ 포털 공지가 다음 로그인까지 안 바뀜(`takeMainViewHtml`) ⑤ v2 UI에서 다시 붙은 옛 긴급 규칙 제거(`isUrgent`·`isEmergencyNotice` 삭제, `noticeReason`만 사용. DB `is_urgent` 열은 남겨 두되 쓰지 않음) ⑥ 로그인 직후 안내 화면이 첫 동기화에 성공해도 항상 실패 문구를 띄움(`App`과 `useLmsSync`의 `stateRef`가 따로라 옛 값을 읽음 → `performSync`가 성공 여부를 돌려줌) | `fix/alert-and-notice-bugs` PR | `npm test`(새 `test_sync_alerts` 8건, 수정별로 되돌리면 실패함을 확인) · `build`(`326.89 kB`) · JUnit(45/45) · `lmsTest36` `LocalDbInstrumentedTest` 14/14 · 앱 실행 확인 · 실기기(Android 17) 시험판에 실계정 로그인: 동기화 2회 정상, 시험·`[중요]` 공지에 "긴급" 안 붙음, 오류 0건(알림 권한을 허용하지 않아 알림 발송은 미확인). ⑥은 실제 `App`을 headless 브라우저에서 가짜 서버로 로그인해 전후 확인, 폰 재확인 전 | **PR 병합 → `2.0.1` 릴리스 → 실기기 확인** |
| 2026-12-24 | **가로 화면·태블릿 대응**: 448px 고정 폭 제거, 폭 600px(`rail`)부터 왼쪽 세로 메뉴, 840px(`wide`)부터 오늘·나·일정 2단, 본문 최대 960px·하위 화면 720px·시트 560px(`index.css` `.app-frame`/`.app-overlay`/`.page-col`/`.page-bar`). 키보드가 올라온 세로 폰이 가로로 잡히지 않게 방향이 아닌 폭으로만 구분. 카메라 구멍 옆 회색 띠는 `AppShell.setWindowTheme`으로 창 배경을 앱 테마에 맞춤 | `feat/landscape-layout` | 세로 360×800 화면 28개 수정 전과 픽셀 동일, 640×360~1280×800 넘침 0건, `npm test` 18스크립트·JUnit 45건·`vite build`·`tsc` 통과, API 36 에뮬레이터 회전 확인 | PR #17 병합 후 이 PR 병합 |
| 2027-01-01 | **실사용 점검 7건**: ① 계절학기 조회, 방학이면 안내와 다음 수강신청일을 보이고 지난 시간표는 접음, 수강신청 기간에 앱 열기 카드 ② 이의신청이 끝나고 과목별 성적에 들어온 공시 성적 카드 숨김·접기 ③ 재수강 태그(서버 평점은 이미 제외, 대체 계산도 제외) ④ 일정 카테고리 8→5개(알림 설정 자동 이전)·공휴일 분리 ⑤ `color-mix()` 제거(Chrome 111 미만에서 시간표 네모가 안 보임 → `Tint`) ⑥ 공지를 과목·LMS 안내·학습지원으로 구분, '긴급' 대신 이유 표시, 직접 중요 표시(`us_item_flag` `lms_notice`) ⑦ 첫 로그인·'지금 동기화'가 전부 받고 못 받은 항목 표시, 학사일정에 맞춘 자동 조회(앱을 열 때만), 도서관 SSO 마지막 이동 누락 수정. **추가 요청분**: 지난 학기 시간표·전자출결 보기(`PastTerms.tsx`, 학기를 누를 때 한 번 받아 `rc_academic`의 `pastTimetables`·`pastAttendance`에 보관), 출결도 계절학기·방학 구분(학기는 전자출결 서버의 `yearterms` 기간으로 고름), 학사일정 캘린더 추가를 마지막 날 17~18시가 아니라 시작일~마지막 날 종일로. 방학에 지난 학기 채플·시간 미지정 과목 숨김, 계절학기 공시 성적 카드(`GradeNoticeCard`), 방학에는 다음 학기 복학 신청도 조회, 과목 연결에 계절학기 과목 추가, 도서관 반납은 3일 전부터 '마감 임박'에 표시 | `feat/v2.0.1-improvements` | `npm test`(19스크립트, 새 `test_academic_term` 16건) · JUnit · `build` · `assembleDebug` · 실기기(Android 9, WebView 101): 시간표 네모, 방학 안내, 공시 카드 숨김, 재수강 태그, 카테고리, 중요 표시, 전체 동기화, 도서관 대출, 자동 조회가 필요한 항목만 받는 것, 지난 시간표·출결, 삼성 캘린더 종일 일정 확인 | PR 병합 → `2.0.1` 릴리스 |
| 2027-01-01 | **동기화 시간 단축 + 자동 조회 주기 조정 + 공지 화면 정리**: ① LMS를 받은 뒤 학교 소식·종합정보·전화번호부를 함께, 종합정보 뒤에 이룸·전자출결·도서관을 함께 받음. SSO 세션 열기만 `services/ssoQueue.ts`로 하나씩(동시 `checkSession` 충돌), 동시 요청 수는 `utils/limiter.ts`(종합정보 8, 출결 주차 4) ② 화면 상태의 최신 값 `stateRef`를 App과 `useLmsSync`가 함께 쓰고 그릴 때 되돌리지 않음(동시에 끝난 결과가 서로 지우지 않게) ③ 주기: 학사일정 1주(빈 응답이면 이전 일정 유지), 시간표는 수강신청 날 + 개강~취소 기간 끝 1주일 뒤, 이룸 3일, 도서관 하루 1번(새로 추가), '지금 동기화'의 전화번호부는 하루 지났을 때만 ④ 그림뿐인 공지는 `noTextBody`로 기억해 매번 다시 받지 않음 ⑤ 공지의 '핵심 요약'·'3줄 요약' 삭제, LMS 공지 X 옆에 중요 표시 아이콘 | PR #20 | 테스트 스크립트 20개·JUnit·`assembleDebug` 통과. 실기기 실측: 켜진 상태 8.2초 → 2.7~3.5초, 새로 켠 직후 13.6초 → 5.3~5.5초, 5회 반복 실패 요청 0건·받은 항목 수 동일 | PR #20 병합 → `2.0.1` 릴리스 |
