# 세션 인수인계 (`HANDOFF.md`)

> 새 세션은 이 파일부터 읽는다. 문서가 더 필요하면 [`docs/README.md`](docs/README.md)에서 골라 연다.
> 작업 단위가 끝나면 이 파일을 갱신한다(규칙: [`.claude/rules/handoff.md`](.claude/rules/handoff.md)). 학번·비밀번호·쿠키·API 키·키스토어 정보는 적지 않는다.

## 1. 현재 위치

- **한신대 앱 배포본**: `v2.0.1`(`versionCode 13`, 태그 `de92b76`, 2027-01-01). `main`이 기준 브랜치
- **구 LMS 앱 배포본**: `v1.4.1`(`versionCode 12`, 태그 `ad90c58`, 2027-01-01). 브랜치 `release/v1.4.1`은 **`main`에 병합하지 않음**
- **소개 페이지**: <https://xyzw0128-debug.github.io/hanshin-campus-app/> (`gh-pages` 브랜치, 원본 `site/`). 카드뉴스·포스터는 `promo/out/`
  - 다시 만들기: 화면 캡처 `node promo/capture/shoot.mjs`(가상 데이터, 학교 서버 접속 없음) → 카드·포스터 `node promo/render.mjs` → 배포 `bash promo/deploy.sh "메시지"`

## 2. 다음 할 일

1. **`v2.1.0` 배포 준비 끝, 사용자 확인 대기** (PR #35 `release/v2.1.0`, `versionCode 14`. PR #26·#27·#28·#31·#33 포함): 서명 APK `lms-notifier-v2.1.0.apk`(Windows PC 프로젝트 루트, SHA-256 앞 `db9d04a3`)를 에뮬레이터 API 36에서 `v2.0.1` 서명 APK 위에 덮어 설치해 확인함. 갤럭시 S8 실계정은 아이콘 변경 전 같은 코드(디버그 키로 다시 서명)로 확인. 새 아이콘의 S8 모습은 미확인. 소개 페이지 아이콘(`site/icon.png`)은 바꿨지만 배포 전이고, 홍보물 `promo/`는 그대로임 → PR 병합(사용자 확인 뒤) → GitHub Releases에 이 APK 하나만 올리고 태그 `v2.1.0`. 앱 코드를 더 고치면 APK를 다시 만들 것
2. 특수 학적 실제 응답 확인: 복수전공생·편입생 등 해당 학생의 도움이 필요 (4절 "특수 학적")
3. 그 밖의 실기기·실계정 확인 (4절, `v1.4.1`은 [`v1.4.1-plan.md`](docs/archive/v1-lms/v1.4.1-plan.md) 7절)
4. 홍보 시작 전: 인쇄본 포스터 QR로 설치까지 해 보기, 카카오톡 링크 미리보기 확인
5. 후속 개선 후보: 인앱 LMS 브라우저([`계획`](docs/plans/in-app-browser-plan.md)), 식단표 서버 연동, `src/App.tsx` 나누기와 `components/v2` 폴더 정리(학기 초가 지나 안정된 뒤 별도 PR)
6. 전체 점검(2027-01-01)에서 남은 것
   - 확인 필요: SSO의 모든 오류 코드를 비밀번호 오류로 보고 저장된 비밀번호를 지움(`lmsAuth`·`hsctisAuth`). 실제 오류 코드표를 모름
   - 작은 것: `App.updateConfig`가 `configRef.current`가 아니라 렌더 때의 `config`를 씀
7. **앱 안 업데이트** (PR #28, `main`에 병합됨): 다음 버전에 들어감. `v2.0.1` 이하는 이 기능이 없어 다음 버전 한 번은 직접 설치해야 하고, 그다음 버전부터 앱 안에서 업데이트됨. 릴리스 규칙은 [`android.md`](.claude/rules/android.md)
   - **시간표 위젯 2종·바뀐 점 안내** (PR #33, `main`에 병합됨): `src/data/whatsNew.ts`에 다음 버전을 `2.1.0`으로 적어 둠. 다른 번호로 배포하면 이 항목도 바꿀 것
8. **Android 개발자 인증** (사용자가 직접): Google이 2027년에 스토어 밖 앱까지 전 세계로 넓힐 예정(한국 날짜 미정). 시행 지역에서 등록하지 않은 앱은 일반 설정으로 새 설치와 업데이트가 안 됨. 전체 배포 계정은 등록비 25달러와 신원 확인, 기존 서명 키로 패키지 이름 등록이 필요함 (<https://developer.android.com/developer-verification>)
9. **전체 검사(2027-01-01, Neon)의 화면 문제 18건**: 모두 수정함(PR #31, `main`에 병합됨). 남은 것
   - 그대로 두기로 함(2027-01-01 사용자 확정): 저장된 비밀번호가 거부돼 로그인 전 화면으로 갈 때는 자동 추적 학과 공지가 계속 보임. 로그인 없이도 볼 수 있는 공개 글이고, 같은 계정의 재로그인을 위해 구독 설정을 남겨 둠
   - 작은 것: 새 온라인 강의 1건 알림은 `itemId`를 보내지 않아 강의 목록까지만 열림(`BackgroundSyncWorker`, 마감 알림·위젯은 상세가 열림)

## 3. 확정 결정

| # | 결정 | 핵심 내용 |
| --- | --- | --- |
| D1 | `minSdkVersion` | `22 → 26` (Android 8.0+, 0단계 반영) |
| D2 | 계정 격리 | 계정별 SQLite `hs_app_<tag>.db`(정규화 아이디 SHA-256 앞 8자리, `meta.account_hash` 64자리 확인, `_2`..`_16`) + 게스트 `hs_app_guest.db`. 명시적 로그아웃 시 계정 파일 삭제·게스트 유지 |
| D3 | 비-K2Web 7개 출처 | **`도서관(서울)`(`lib/academic`)만 제외**, 나머지 6개(`lib/notice`, `sw/notice`, `sw/program`, `job/board`, `job/posting`, `him`)는 7단계에서 백그라운드 확인 유지 |
| D4 | v1→v2 저장소 구분 (A안) | 단일 저장소 유지: `v1.x` = LMS 전용(**`v1.4.1`까지 유지보수**, 2027-01-01 변경. `legacy/v1-lms`·`v1.4.0` 태그는 그대로 둠) / **`v2.0.0+` = `한신대 앱`**(GitHub `xyzw0128-debug/hanshin-campus-app`). `applicationId`(`kr.ac.hs.lmsnotifier`)·Java 패키지·`hs-lms.keystore`·알림 채널 ID 고정. 8단계에서 버전 `2.0.0`(`versionCode 12`)·표시명·문구·`updateCheck.ts` 일괄 반영 |
| D5 | v2.0.0 UI 기준·수집 범위 | 조합 시안 수정판 기준 5탭(`오늘·학습·수업·캠퍼스·나`) + 게스트/온보딩. **로그인 입력은 학번이 아니라 통합 ID/PW**. **식단표 이미지는 앱에 미포함**(추후 사용자 서버 텍스트 추출 검토). HSCTIS 포털 공지(`ds_notice`) 제외, 생활관(`1516/1531`)·졸업사정(`1990`) 보류. `schoolBoardSubscribed` 토글 UI 및 신규 수집기 화면 연결은 2단계 UI 재구성에서 구현 |
| D6 | 다전공 학과 게시판 | 이수가 확정된 다전공 학과의 게시판 추적과 새 글 알림은 **자동으로 켬** (2027-01-01 사용자 확정) |
| 불변 | AI·서버·백업·스키마 | Gemini AI 완전 제외(기기 안 규칙 요약도 2027-01-01 삭제) · 서버 DB 미도입 · `allowBackup="false"` + `dataExtractionRules` 전체 제외 · `001_init.sql` 동결(변경은 `002_*.sql`부터, `v_agenda` 참조 열 변경 시 DROP→변경→CREATE) · 6단계 추천안 A(`SchoolNoticeChecker` 전환은 7단계) |

## 4. 아직 확인하지 못한 것

- API 26(Android 8.0) 실기기/에뮬레이터 (`lmsTest36` API 36에서는 `LocalDbInstrumentedTest` 13/13 · `bmgr backupnow` 백업 차단 · 게스트 `hs_lms_state` 자동 이관·삭제 · 첫 부팅 `68ms` 확인 완료)
- 실계정: 새 강의가 열렸을 때 백그라운드 알림이 한 번 오는지 (`all`에 안 열린 강의가 있다는 근거는 HAR 2026-10-02 분석. 원본 HAR은 Linux PC에만 있음)
- 로그인 실계정 실흐름: `v1.4.0` 릴리스 APK 위에 `v2.0.0` 릴리스 APK 덮어쓰기 업데이트 설치 → 읽음·알림 이력 유지·중복 알림 0건, 앱 종료→워커→앱 중복 알림 0건, 알람 발화·재부팅 재예약·위젯, 로그아웃 뒤 파일/알람 0건
- 가로·태블릿: 실제 태블릿·폴더블 기기, 가로에서 키보드를 올린 입력 화면 (브라우저 크기 6종과 `lmsTest36` 폰 회전만 확인)
- 학기 전환(`src/utils/academicTerm.ts`, 날짜를 바꾼 단위 테스트만 확인): 계절학기를 실제로 듣는 계정의 시간표·전자출결, 수강신청 기간 카드와 새 학기 시간표 전환(2027-01-25~), 성적·등록 기간의 하루 1번 자동 조회
- 동시에 받기: 첫 로그인(저장된 학사일정이 없을 때), 전자출결·이룸 세션만 끊긴 상태, 느린 이동통신망은 단위 테스트만 확인
- 캘린더 종일 일정: 삼성 캘린더만 확인, 구글 캘린더 미확인
- **특수 학적** (복수·부전공, 편입, 외국인, 신학대학, 대학원 계정의 실제 응답). 확인할 것:
  - 복수전공생: 졸업기준 `BOK` 문구, `COFI_YN`이 이수 중에도 확정으로 오는지(늦으면 학과 게시판 자동 추적도 늦게 켜짐), 다전공 학점이 성적 이수구분으로 맞게 세지는지
  - 편입생: 성적 목록에 인정과목이 들어 있는지와 인정학점 합산 결과, 학사편입의 학적변동 표기. 지금은 총 취득학점과 1학점만 모자라게 어긋나도 인정학점을 하나도 더하지 않음(중복 계산 방지)
  - 외국인·장애학생: 설정에서 켠 뒤 면제 과목·요건이 본인 기준과 맞는지
- 특수 학적 구현 근거. 아래는 2027-01-01 학교 화면·규정에서 확인해 구현에 쓴 것
  - 이수구분 공식 코드표(공통코드 `000041`): 교필·교선·기초·전필·전선·교직·부전·일선·마전(마이크로)·복필·복선·학석·평생·연계·공필·공선·계공·융합·특화. 2023학번부터 복수전공의 계열공통도 `계공`이라 주전공 것과 구분되지 않음
  - 편입 인정학점: 메뉴 `2605`, 서비스 `us99_0299023` `select`(매개변수 없음), 칸 `COPL_GBNM`·`COURSE_CD`·`COURSE_NM`·`NOTE`·`PNT`. 편입생 아닌 계정은 0건. 편입생만 조회하고, 총 취득학점 중 과목 목록에 없는 학점이 그만큼 있을 때만 진행률에 더함(편입생 성적 응답 미확인)
  - 졸업 화면의 "복수전공시" 기준은 `BOK`(`multiMajorText`). 단일전공 계정은 빈 값이라 실제 문구는 모름. 제2전공이 있을 때 문구 그대로 표시
  - 다전공 응답(`selectMajr`): 포기 `ABAN_YN`, 전공구분 `MAJR_GBCD` 1 주전공·2 복수·3 부전공·5 마이크로·7 특화. `COFI_YN`은 화면 제목이 "이수여부"라 이수 중에는 0일 수 있음(확정 학과 게시판 추적이 늦게 켜질 수 있음)
  - 입학구분 `ENTSCH_GBNM`은 `신입학`(`ENTSCH_GBCD` 1, 편입 2)만 나눔. 학사편입은 학적변동 입학 행 `SRCH_DETL_GBNM`에서 찾음(실제 이름 미확인). 외국인·장애는 설정 > 학적 특이사항에서 직접 선택(내국인/외국인 칸은 주민번호가 함께 오는 조회에만 있어 부르지 않음)
  - 졸업예정자는 `졸업예정자 예비사정결과 조회`(`ug99_0299003` `selectMajr`)에 전공별 이수가능여부(`MAJR_GBNM`·`COFI_YN`)가 있음. 성적 응답에는 과목 개설학과 칸이 없음
  - 새로 반영한 규정: 2025학번부터 다전공 1개 이상 필수(정원외 외국인 제외, 학칙 제33조 ⑦), 편입생은 계열공통 면제 대신 그만큼 전공 추가(편입학 시행세칙 제3조 ⑪), 외국인 2022학번부터 TOPIK 4급 등(학사내규 제12조의3). 비교과 졸업인증은 2017학번부터(같은 내규 제12조의2)
- 계절학기 공시 성적(수강 기록이 없어 응답 0건까지만 확인)·다음 학기 복학 신청 상태(신청 기록이 없음)
- 전체 점검에서 자세히 보지 않은 곳: 화면 컴포넌트 대부분(`components/`, `components/v2/`), `db/repos/{events,userState}.ts`, `utils/{timetable,schedule}.ts`, `SchoolNoticeParser.java`
- **앱 안 업데이트**: 에뮬레이터 API 36(디버그 서명)에서만 확인. 실제 릴리스끼리의 업데이트(다음 버전 → 그다음 버전), Android 8~11 기기, 갤럭시의 "보안 위험 자동 차단"이 켜진 상태는 미확인
- **화면 문제 18건**: 가상 데이터를 넣은 브라우저 화면과 단위 테스트만 확인. 강의 마감 알림·위젯을 눌러 상세가 열리는지(실기기), 실계정 로그아웃 뒤 게스트 DB에 학과 공지가 남지 않는지는 미확인
- **시간표 위젯·바뀐 점**: 에뮬레이터 API 36과 갤럭시 S8(Android 9, 삼성 홈 화면)에서 추가·크기 조절·누르기 확인. 실계정은 방학 상태까지만 봤고(수업 표시는 가짜 수업으로 확인), 개강 뒤 실제 수업 표시와 최신 갤럭시는 미확인. S8에서는 줄 높이가 낮아 위젯을 줄이면 한 줄 더 들어갈 자리가 남음(잘리지 않게 넉넉히 계산). 개별 휴강은 위젯에 반영하지 않음
- 완료 목록 비교를 항목 ID 전체로 바꾼 뒤의 실제 LMS 응답: HAR 테스트(Test 23)는 원본이 있는 Linux PC에서 한 번 돌려 볼 것. 이전에 잘못 표시된 "제출완료"가 다음 동기화에서 풀리는지도 실계정으로 확인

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
| 2027-01-01 | 앱 전체 점검, 서버 오류 응답에 성적·시간표·포털 공지가 지워지던 문제와 과제 제출 완료 오판 수정 | PR #27 |
| 2027-01-01 | 앱 안 업데이트(받기·확인·설치, 백그라운드 새 버전 알림)와 Neon 리뷰 반영, 전체 검사 | PR #28 |
| 2027-01-01 | 화면 문제 18건 수정(목록 정렬·이동·표시·학사경고 판정·로그아웃 정리)과 Neon 점검 반영 | PR #31 |
| 2027-01-01 | 홈 화면 시간표 위젯 2종(작은 것·큰 것)과 업데이트 뒤 바뀐 점 안내 | PR #33 |
| 2027-01-01 | `v2.1.0` 배포 준비: 버전 올림, 위젯 미리보기의 겹친 ID로 릴리스 빌드가 막히던 문제 수정, 새 앱 아이콘, 덮어 설치·S8 확인 | PR #35 |
