# 세션 인수인계 (`HANDOFF.md`)

> 새 세션은 이 파일부터 읽는다. 문서가 더 필요하면 [`docs/README.md`](docs/README.md)에서 골라 연다.
> 작업 단위가 끝나면 이 파일을 갱신한다(규칙: [`.claude/rules/handoff.md`](.claude/rules/handoff.md)). 학번·비밀번호·쿠키·API 키·키스토어 정보는 적지 않는다.

## 1. 현재 위치

- **한신대 앱 배포본**: `v2.0.1`(`versionCode 13`, 태그 `de92b76`, 2027-01-01). `main`이 기준 브랜치
- **구 LMS 앱 배포본**: `v1.4.1`(`versionCode 12`, 태그 `ad90c58`, 2027-01-01). 브랜치 `release/v1.4.1`은 **`main`에 병합하지 않음**
- **소개 페이지**: <https://xyzw0128-debug.github.io/hanshin-campus-app/> (`gh-pages` 브랜치, 원본 `site/`). 카드뉴스·포스터는 `promo/out/`
  - 다시 만들기: 화면 캡처 `node promo/capture/shoot.mjs`(가상 데이터, 학교 서버 접속 없음) → 카드·포스터 `node promo/render.mjs` → 배포 `bash promo/deploy.sh "메시지"`

## 2. 다음 할 일

1. 실기기·실계정 확인 (4절, `v1.4.1`은 [`v1.4.1-plan.md`](docs/archive/v1-lms/v1.4.1-plan.md) 7절)
2. 홍보 시작 전: 인쇄본 포스터 QR로 설치까지 해 보기, 카카오톡 링크 미리보기 확인
3. 후속 개선 후보: 인앱 LMS 브라우저([`계획`](docs/plans/in-app-browser-plan.md)), 식단표 서버 연동, `src/App.tsx` 나누기와 `components/v2` 폴더 정리(학기 초가 지나 안정된 뒤 별도 PR)
4. 특수 학적 대응(규정은 2027-01-01 학교 홈페이지·졸업학점 PDF와 대조, 2023학번부터 다전공은 제1전공 기준이 단일전공보다 낮음: 예 AI·SW학 계열공통 36→15. `fix/special-student-cases`) PR 확인 후 병합. 제2전공 학점 막대는 복수전공 학생의 전체성적조회 이수구분 표기를 받은 뒤 구현. 종합정보 성적 메뉴에 `편입인정학점 조회`가 있어 편입 학점 반영에 쓸 수 있는지 확인. Galaxy S8(Android 9) Chrome 101에서 가짜 데이터로 7가지 경우 화면 확인함(설치한 앱으로는 미확인)

## 3. 확정 결정

| # | 결정 | 핵심 내용 |
| --- | --- | --- |
| D1 | `minSdkVersion` | `22 → 26` (Android 8.0+, 0단계 반영) |
| D2 | 계정 격리 | 계정별 SQLite `hs_app_<tag>.db`(정규화 아이디 SHA-256 앞 8자리, `meta.account_hash` 64자리 확인, `_2`..`_16`) + 게스트 `hs_app_guest.db`. 명시적 로그아웃 시 계정 파일 삭제·게스트 유지 |
| D3 | 비-K2Web 7개 출처 | **`도서관(서울)`(`lib/academic`)만 제외**, 나머지 6개(`lib/notice`, `sw/notice`, `sw/program`, `job/board`, `job/posting`, `him`)는 7단계에서 백그라운드 확인 유지 |
| D4 | v1→v2 저장소 구분 (A안) | 단일 저장소 유지: `v1.x` = LMS 전용(**`v1.4.1`까지 유지보수**, 2027-01-01 변경. `legacy/v1-lms`·`v1.4.0` 태그는 그대로 둠) / **`v2.0.0+` = `한신대 앱`**(GitHub `xyzw0128-debug/hanshin-campus-app`). `applicationId`(`kr.ac.hs.lmsnotifier`)·Java 패키지·`hs-lms.keystore`·알림 채널 ID 고정. 8단계에서 버전 `2.0.0`(`versionCode 12`)·표시명·문구·`updateCheck.ts` 일괄 반영 |
| D5 | v2.0.0 UI 기준·수집 범위 | 조합 시안 수정판 기준 5탭(`오늘·학습·수업·캠퍼스·나`) + 게스트/온보딩. **로그인 입력은 학번이 아니라 통합 ID/PW**. **식단표 이미지는 앱에 미포함**(추후 사용자 서버 텍스트 추출 검토). HSCTIS 포털 공지(`ds_notice`) 제외, 생활관(`1516/1531`)·졸업사정(`1990`) 보류. `schoolBoardSubscribed` 토글 UI 및 신규 수집기 화면 연결은 2단계 UI 재구성에서 구현 |
| 불변 | AI·서버·백업·스키마 | Gemini AI 완전 제외(기기 안 규칙 요약도 2027-01-01 삭제) · 서버 DB 미도입 · `allowBackup="false"` + `dataExtractionRules` 전체 제외 · `001_init.sql` 동결(변경은 `002_*.sql`부터, `v_agenda` 참조 열 변경 시 DROP→변경→CREATE) · 6단계 추천안 A(`SchoolNoticeChecker` 전환은 7단계) |

## 4. 아직 확인하지 못한 것

- API 26(Android 8.0) 실기기/에뮬레이터 (`lmsTest36` API 36에서는 `LocalDbInstrumentedTest` 13/13 · `bmgr backupnow` 백업 차단 · 게스트 `hs_lms_state` 자동 이관·삭제 · 첫 부팅 `68ms` 확인 완료)
- 실계정: 새 강의가 열렸을 때 백그라운드 알림이 한 번 오는지 (`all`에 안 열린 강의가 있다는 근거는 HAR 2026-10-02 분석. 원본 HAR은 Linux PC에만 있음)
- 로그인 실계정 실흐름: `v1.4.0` 릴리스 APK 위에 `v2.0.0` 릴리스 APK 덮어쓰기 업데이트 설치 → 읽음·알림 이력 유지·중복 알림 0건, 앱 종료→워커→앱 중복 알림 0건, 알람 발화·재부팅 재예약·위젯, 로그아웃 뒤 파일/알람 0건
- 가로·태블릿: 실제 태블릿·폴더블 기기, 가로에서 키보드를 올린 입력 화면 (브라우저 크기 6종과 `lmsTest36` 폰 회전만 확인)
- 학기 전환(`src/utils/academicTerm.ts`, 날짜를 바꾼 단위 테스트만 확인): 계절학기를 실제로 듣는 계정의 시간표·전자출결, 여름 계절학기 코드 `3`(겨울 `4`에서 짐작), 수강신청 기간 카드와 새 학기 시간표 전환(2027-01-25~), 성적·등록 기간의 하루 1번 자동 조회
- 동시에 받기: 첫 로그인(저장된 학사일정이 없을 때), 전자출결·이룸 세션만 끊긴 상태, 느린 이동통신망은 단위 테스트만 확인
- 캘린더 종일 일정: 삼성 캘린더만 확인, 구글 캘린더 미확인
- 복수·부전공, 편입, 외국인, 신학대학, 대학원 계정의 실제 응답(이수구분 이름, 인정학점, 입학구분, 졸업기준 행)
- 계절학기 공시 성적(수강 기록이 없어 응답 0건까지만 확인)·다음 학기 복학 신청 상태(신청 기록이 없음)

## 5. 지켜야 할 제약 · 검증 환경

- **SQLite 3.8.x 강제**: `ON CONFLICT DO UPDATE`, `INSERT OR REPLACE`/`REPLACE INTO`, `RETURNING`, `STRICT`, `GENERATED`, `json_*`/`->`/`->>`, 윈도 함수, `FILTER`, `IIF`, `format`, `RENAME/DROP COLUMN` 금지. Upsert는 한 `batch` 안 `INSERT OR IGNORE` + `UPDATE`. (`check_sql_dialect.mjs`로 TS/SQL/Java 전수 검사)
- **경계·네이티브 규칙**: `src/sync/**`·`src/sources/**` → `userState`/`userStateStore`·`.batch(`·`us_*` DML 금지(`check_import_boundaries.mjs`) · Java DB는 반드시 싱글턴 `LocalDbHelper.get(ctx)`(`exists`/`queryIfExists`/`batchIfExists`) 경유 · 계정 해시는 `userId.trim().toLowerCase()` SHA-256 64자리(`DebugLog.sessionTag` 금지) · `us_read` 판정은 `COALESCE(is_read, 0) = 1` · 앱 프로세스 실행 중 `HttpURLConnection` `Cookie` 헤더 직접 주입 금지.
- **실행 환경 및 오프라인 검증**:
  - Windows(현재): Node `v26.14.0`, Temurin JDK `17.0.21.1`, Android SDK `C:/Users/xyzw0/AppData/Local/Android/Sdk` → PowerShell에서 `npm.cmd run build`, `npm.cmd test`, `android\gradlew.bat :app:testDebugUnitTest --rerun`.
  - Linux: Node `v26.8.1`, OpenJDK 17, AVD `lmsTest`(API 34)·`lmsTest36`(API 36).
  - 계측 테스트는 클래스 지정 필수: `-Pandroid.testInstrumentationRunnerArguments.class=kr.ac.hs.lmsnotifier.LocalDbInstrumentedTest`.
- **커밋·푸시**: 사용자 확인 후 대상 경로를 지정해 스테이징. 에이전트 분업과 교차 리뷰는 [`.agents/rules/agent-workflow.md`](.agents/rules/agent-workflow.md)

## 6. 최근 이력 (최근 5건, 한 줄씩 · 자세한 기록: [`history.md`](docs/archive/db-redesign/history.md))

| 날짜 | 작업 | 커밋·PR |
| --- | --- | --- |
| 2027-01-01 | 소개 페이지 배포, 카드뉴스·포스터 | PR #22 |
| 2027-01-01 | 구 LMS 앱 `v1.4.1` 릴리스 | PR #23, `release/v1.4.1` |
| 2027-01-01 | README·문서 구조·에이전트 설정 정리 | PR #24 |
| 2027-01-01 | 없앤 공지 요약 기능의 남은 문구 정리 (로그인 전 화면, `AGENTS.md`) | `fix/stale-wording` |
| 2027-01-01 | 졸업 진단 필수 요건 판정 수정, 다전공·편입·외국인 등 특수 학적 대응 | `fix/special-student-cases` |
