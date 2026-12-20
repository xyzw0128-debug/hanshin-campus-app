# DB·데이터 계층 재설계

브랜치 `feature/db-redesign`. 지금은 화면 데이터 전체(`AppStateData`)를 JSON 한 덩어리로 Capacitor Preferences(`hs_lms_state`)에 저장한다. 이 구조에는 네 가지 문제가 있다.
- 작은 변경 하나에도 전체를 다시 쓴다.
- 동기화 결과와 사용자가 한 일(읽음 등)이 한 객체에 섞여 있어 동기화가 사용자 상태를 덮어쓸 수 있다.
- 계정을 바꿀 때 지우는 일을 코드가 직접 챙겨야 한다.
- 백그라운드 워커(Java)와 앱(TS)이 같은 기록을 따로 들고 있다.

이 문서는 이를 내장 SQLite 하나로 옮기는 최종 구조와 단계별 계획이다.

## 확정된 결정

| # | 결정 | 내용 |
| --- | --- | --- |
| D1 | `minSdkVersion` 22 → 26 | Android 8.0 이상. 0단계에서 반영 |
| D2 | 계정 격리 = 계정별 DB 파일 | `hs_app_<accountTag>.db`(계정 아이디 SHA-256 앞 8자리), 로그아웃·게스트는 `hs_app_guest.db`. 1단계 (1.3) |
| — | Gemini AI 완전 제외 | 외부 AI 호출·키·설정·UI를 없앤다(0단계에서 제거). DB에도 AI 요약용 `derived` 계층을 두지 않는다. 공지 3줄 요약·긴급 판정은 기기 안 규칙(`utils/noticeSummary.ts`, `isEmergencyNotice`)만 쓴다 |
| — | 비-K2Web 7개 출처 백그라운드 유지 여부 | **확정**: `도서관(서울)`(`lib/academic`)만 백그라운드 확인에서 뺀다. 나머지 6개(`lib/notice`, `sw/notice`, `sw/program`, `job/board`, `job/posting`, `him`)는 백그라운드에서 계속 확인한다. 적용은 7단계, 그 전에는 `SchoolNoticeParser`·`SchoolNoticeChecker` 동작을 바꾸지 않는다 |
| — | 백업 차단 | `allowBackup="false"` + `dataExtractionRules`로 Android 12+ 클라우드 백업·기기 간 이전에서 모든 영역(root·file·database·sharedpref, device_* 포함)을 뺀다. DB에는 학적·성적이 들어가므로 다른 기기로 옮기지 않는다 |
| D4 | 프로젝트 버전·저장소 구분 (A안) | 단일 저장소를 유지하고 `v1.x`(LMS 전용, `legacy/v1-lms` 동결)와 `v2.0.0+`(한신대 종합 앱)로 구분한다. 기존 v1 덮어쓰기 업데이트·DB 이전 호환을 위해 `applicationId`(`kr.ac.hs.lmsnotifier`)와 `hs-lms.keystore`는 변경하지 않는다. 앱 표시명·버전(`2.0.0`)·`updateCheck.ts`(레포 리네임 시)는 8단계 릴리스에서 일괄 반영한다 |

## 1. 전체 구조

```
sources/**   학교 서버 요청 + 파싱 → 순수 객체 (DB를 모름)
   │
sync/**      sources 결과를 CacheTx 하나에 담아 한 번에 기록 (원격 캐시·장부만)
   │  CacheTx ─────────────┐
db/          LocalDb 브리지, 마이그레이션, repos/remoteCache, repos/userState, useLive
   │                       │
features/**  useLive로 읽기, 사용자 행동은 repos/userState로 쓰기 (sources 직접 import 금지)
```

### 1.1 LocalDb: 네이티브 플러그인, 메서드 4개

Java `LocalDbPlugin`(android.database.sqlite, 기기 내장 SQLite)은 SQL을 해석하지 않고 실행만 한다. 로직은 모두 TS 쪽에 둔다.

| 메서드 | 입력 | 출력 | 규칙 |
| --- | --- | --- | --- |
| `query` | `{ sql, params }` | `{ rows: object[] }` | 읽기 전용. `SELECT`·`WITH`·`PRAGMA` 읽기만 허용, 그 밖은 거부 |
| `batch` | `{ statements: { sql, params }[] }` | `{ changes: number, seq: number, tables: string[] }` | 트랜잭션 하나로 실행해 모두 성공하거나 모두 취소. 쓰기는 이 메서드로만. 항목 하나에 문장 하나, 첫 낱말은 `INSERT`·`UPDATE`·`DELETE`·`REPLACE`·`CREATE`·`DROP`·`ALTER`만(`SELECT`·`PRAGMA`·`BEGIN`/`COMMIT`·`ATTACH`·`WITH` 거부). `changes`는 DML 문장의 변경 행 수 합 |
| `changes` | `{ since: number }` | `{ seq: number, tables: string[] }` | `since` 이후 바뀐 테이블 이름. `batch`가 끝날 때 플러그인이 같은 내용으로 `localDbChange` 이벤트(`{seq, tables, account}`)도 보낸다. `seq`는 프로세스 메모리 값이라 `since`가 현재보다 크거나(재시작) 기록(최근 256개)보다 오래되면 `['*']` |
| `deleteAccount` | `{ account }` | `{ deleted: boolean }` | 그 계정 파일(`.db`·`-wal`·`-shm`·`-journal`)을 닫고 지운다. 게스트는 지우지 않는다. 끝나면 `tables: ['*']` 변경 |

- 모든 메서드는 `account`(`'guest'` 또는 계정 아이디 SHA-256 64자리)로 파일을 고른다. 아이디 원문은 플러그인으로 넘기지 않는다. `LocalDbHelper`는 프로세스 싱글턴이고 메서드가 모두 `synchronized`라 진행 중인 `batch`가 끝나야 다른 호출이 실행된다. 열린 파일은 계정별로 유지한다(앱과 워커가 같은 프로세스에서 같은 helper 사용).
- 바뀐 테이블은 플러그인이 `batch`의 문장 앞부분(`INSERT INTO x`, `UPDATE x`, `DELETE FROM x`)에서 뽑는다. 뽑지 못한 문장이 있으면 `tables: ['*']`(전체 무효화)로 보낸다.
- 큰 숫자(ms 시각)는 Java에서 `long`으로 읽는다(`call.getData().optLong`, `.claude/rules/android.md`).
- 웹 개발 서버(`npm run dev`)와 Node 테스트에서는 같은 인터페이스를 다른 엔진으로 구현한다. Node 테스트는 내장 `node:sqlite`(`src/db/nodeDriver.ts`). **브라우저 개발용(1단계 결정)**: sql.js 같은 WASM을 번들에 넣지 않고, 개발 서버 미들웨어 `/api/localdb`(`vite.config.ts`의 `localDbDevPlugin`, `apply: 'serve'`)가 같은 `nodeDriver`로 실행한다. 브라우저 쪽은 `src/db/webDriver.ts`(fetch만). DB 파일은 저장소 루트 `.localdb/`(git 제외). `src/db/index.ts`는 `nodeDriver`를 import하지 않으므로 `dist/`에 SQLite 엔진이 들어가지 않고, 개발 서버가 없는 웹(정적 배포·`vite preview`)에서는 호출이 실패한다(웹 배포는 대상이 아님). 두 엔진 모두 최신 SQLite라서 기기에서 안 되는 문법도 실행된다. 그래서 아래 방언 검사기를 반드시 통과해야 한다.
- SQL 분할·읽기 가드·바뀐 테이블 추출·파일 이름 규칙은 TS `src/db/sqlUtils.ts`·`types.ts`·`migrations.ts`와 Java `LocalDbSql.java`(Android 의존 없음)에 같은 규칙으로 두고, 공용 사례 `tests/fixtures/local_db/sql_cases.json`을 Node(`tests/test_local_db.mjs`)와 JUnit(`LocalDbUtilsTest`)이 함께 읽는다. 분할기는 트리거(`BEGIN … END` 안 세미콜론)를 다루지 않으므로 마이그레이션에 트리거를 쓰지 않는다.
- 값 바인딩: 정수(JSON에서 Integer·Long)는 `bindLong`, 실수 `bindDouble`, boolean 1/0, 문자열, null. 읽을 때 `FIELD_TYPE_INTEGER`는 `long`, FLOAT는 `double`, BLOB은 base64 문자열.

### 1.2 마이그레이션: 한 줄짜리 순서

- `src/db/migrations/NNN_설명.sql` (`001_init.sql`, `002_…`). 번호는 빈칸 없이 늘리고, 한 번 배포한 파일은 고치지 않는다.
- `src/db/migrations/`를 단일 원본으로 두고, Gradle 작업 `copyDbMigrations`(`android/app/build.gradle`)가 빌드할 때마다 생성 assets 폴더의 `db/migrations/`로 복사한다(AGP `variant.sources.assets.addGeneratedSourceDirectory`). APK 안 경로는 `assets/db/migrations/NNN_*.sql`이고 `npx cap sync` 없이도 최신 원본이 들어간다. Java 쪽에 SQL 사본을 두거나 git에 커밋하지 않는다.
- **Java `LocalDbHelper`가 DB를 열 때 assets의 마이그레이션 파일을 읽어 `PRAGMA user_version` 순서대로 직접 적용**하고, 같은 트랜잭션 안에서 `PRAGMA user_version = N`을 올린다(`SQLiteOpenHelper`의 버전 = 마이그레이션 개수, `onCreate`/`onUpgrade`가 트랜잭션 안에서 실행). 번호는 `001`부터 빈칸 없이 이어져야 하고, 아니면 열기가 실패한다. DB가 앱보다 새 버전이면(내려가기) 실패한다. 따라서 앱 업데이트 후 화면을 열기 전에 백그라운드 워커가 먼저 깨어나도 스키마가 자동으로 최신화된다.
- Node 테스트와 웹 개발 환경에서는 같은 `src/db/migrations/*.sql` 파일을 실행한다.
- **`002+`에서 `v_agenda`가 참조하는 테이블·열을 바꿀 때**: SQLite 뷰는 `ALTER`가 없고, 참조 열을 바꾸면 뷰가 깨진 채 남을 수 있다. 같은 마이그레이션 안에서 `DROP VIEW IF EXISTS v_agenda;` → 테이블 변경 → `CREATE VIEW v_agenda AS …`(전체 정의 다시) 순서로 쓴다. `001_init.sql`의 뷰 정의는 고치지 않는다.

### 1.3 계정별 DB 파일 (D2)

| 파일 | 언제 | 내용 |
| --- | --- | --- |
| `hs_app_<accountTag>.db` | 로그인한 계정 | 그 계정의 원격 캐시·사용자 상태·장부 전부 |
| `hs_app_<accountTag>_2.db`, `_3` … | 앞 8자리가 겹친 다른 계정 | 같음 |
| `hs_app_guest.db` | 로그아웃 상태, 로그인 전 학교 소식 보기 | 공개 정보(학교 공지·학사일정)만 |

- **계정 해시**: 정규화한 계정 아이디(`userId.trim().toLowerCase()`)의 SHA-256 (Java는 JS `trim()`과 같게 NBSP·BOM·전각 공백·줄 구분자까지 지우는 `LocalDbSql.trimUnicode`를 쓴다. 공용 사례 `sql_cases.json`의 `accountHash`) 64자리 소문자 hex. TS `computeAccountHash`(Web Crypto), Java `LocalDbSql.accountHash`(워커용)가 같은 값을 낸다. 플러그인에는 이 해시만 넘긴다.
- **`accountTag`** = 해시 앞 8자리. 파일 이름에 학번이 드러나지 않는다. `DebugLog.sessionTag`는 로그인마다 바뀌는 `JSESSIONID`를 해시하므로 **파일 이름에 쓰지 않는다**.
- DB 안 `meta(key='account_hash')`에 해시 전체를 둔다(게스트는 `'guest'`). 새 파일을 만드는 마이그레이션 트랜잭션 안에서 함께 기록한다.
- 파일 고르기: `hs_app_<tag>.db`, `_2`, `_3` … (최대 16)을 차례로 보며 `meta.account_hash`가 같은 파일을 쓴다. 없으면 재사용할 수 있는 첫 자리에 새로 만든다. 재사용 가능한 자리는 **없는 파일, 0바이트 파일, 테이블이 하나도 없고 `user_version = 0`인 빈 SQLite 파일뿐**이다. 테이블은 있는데 주인 기록이 없는 파일(인수하지 않음), 테이블 없이 `user_version`만 오른 파일(열어도 마이그레이션이 돌지 않아 영구 실패), 손상·비-SQLite 파일은 건드리지 않고 다음 자리로 넘어간다. 주인 기록(`meta.account_hash`)은 새 파일을 만드는 마이그레이션 트랜잭션 안에서만 쓰고, 열 때(`onOpen`) 덧붙이지 않는다. 다른 계정 파일을 살펴볼 때는 읽기 전용으로 열고, `-shm`이 없어 실패하면 `ENABLE_WRITE_AHEAD_LOGGING`을 붙인 읽기/쓰기로 한 번 더 열어 그 파일의 WAL 모드를 풀지 않는다. 두 경우 모두 파일을 지우지 않는 no-op `DatabaseErrorHandler`를 넘겨 Android 기본 처리기(`SQLITE_CORRUPT`·`NOTADB`에서 파일 삭제)를 막는다. 앞 자리 파일이 지워져 빈칸이 생겨도 뒤 자리 계정은 자기 파일을 계속 찾는다.
- 계정 전환은 파일만 바꾼다. 이전 계정 데이터를 지우는 코드가 필요 없고, 다른 계정 데이터를 볼 수 없다.
- 로그아웃하면 그 계정 파일(`-wal`·`-shm` 포함)을 지운다. 지금 "로그아웃하면 저장한 비밀번호와 화면 데이터를 지워요" 안내와 같다. 게스트 파일은 남긴다.
- 로그인할 때 게스트 DB의 공개 데이터를 새 계정 DB로 넘긴다. 지금 `App.tsx`가 `homepage`·`schoolReads`를 이어 받는 동작과 같다. 읽음·기준일·일정 알림(`us_*`)은 대상 DB가 바뀔 때마다 화면 값을 덮어써 맞추고(3단계 `carryPublicUserState`), 학교 공지 캐시·기준 번호(`rc_school_notice`·`lg_school_baseline`)는 로그인 직후 한 번 멱등 import한 뒤 화면 값으로 다시 쓴다(5단계 `importGuestSchoolData`, 8절).

### 1.4 SQL 방언 규칙 (SQLite 3.8.x 기준)

기기마다 내장 SQLite 판이 다르다. 그래서 가장 보수적인 3.8.x 문법만 쓴다. `tests/check_sql_dialect.mjs`가 `src/**`(`.sql`·`.ts`·`.tsx`)와 `android/app/src/main/java/kr/ac/hs/lmsnotifier/**`(`.java` 문자열 안 SQL)를 검사하고, `npm test`가 실패하게 한다.

| 금지 | 대신 |
| --- | --- |
| `ON CONFLICT … DO UPDATE/NOTHING` (UPSERT) | `INSERT OR IGNORE` 후 `UPDATE` (아래 패턴) |
| `INSERT OR REPLACE`, `REPLACE INTO` | 같음. REPLACE는 행을 지웠다 다시 넣어 rowid·트리거·외래키 동작이 바뀜 |
| `RETURNING` | 같은 `batch` 뒤에 `query`로 다시 읽기 |
| `STRICT` 테이블, `GENERATED ALWAYS` 열 | 앱 코드에서 타입 확인, 쓰는 시점에 계산해 일반 열에 저장 |
| `json_*()`, `->`, `->>` | JSON은 `TEXT`로 저장하고 TS에서 파싱 |
| 윈도 함수(`OVER (`, `WINDOW`), `FILTER (WHERE`, `NULLS FIRST/LAST`, `IIF()`, `format()` | 앱 코드에서 계산, `CASE WHEN`, `ORDER BY (x IS NULL), x`, `printf()` |
| `ALTER TABLE … RENAME COLUMN / DROP COLUMN` | 새 테이블을 만들어 옮기는 마이그레이션 |

검사기가 잡지 못하므로 리뷰에서 보는 것: `UPDATE … FROM`(3.33), 행 값 비교 `(a, b) = (?, ?)`(3.15), `TRUE`/`FALSE` 리터럴(3.23, 대신 1/0). 자리표시자는 `?`만 쓴다.

**upsert 패턴** (한 `batch` 안에서 두 문장):

```sql
INSERT OR IGNORE INTO rc_todo(item_id, course_id, kind, title, due_at, sync_gen) VALUES (?, ?, ?, ?, ?, ?);
UPDATE rc_todo SET course_id = ?, kind = ?, title = ?, due_at = ?, sync_gen = ? WHERE item_id = ?;
```

### 1.5 테이블 세 계층

이름 앞머리로 계층을 나눈다. 검사기와 `CacheTx`가 앞머리로 쓰기 권한을 판단한다.

**① 원격 캐시 `rc_*`**: 학교 서버가 준 것. 동기화가 통째로 덮어쓰고, 지워도 다시 받으면 복구된다.

| 테이블 | 키 | 지금 위치(AppStateData) |
| --- | --- | --- |
| `rc_course` | `course_id` | `courses` |
| `rc_todo` (과제·강의·퀴즈) | `item_id`(지금 ID 규칙 그대로, Java `TodoListParser`와 같음) | `assignments`·`lectures` |
| `rc_course_notice` | `notice_id` (`course_name` 포함) | `notices` |
| `rc_material` | `material_id` (`course_name` 포함) | `materials` |
| `rc_school_notice` | `(source_id, no)` | `homepage` 게시판 |
| `rc_event` (학사일정·신청 기간·비교과 통합, 물질화 열 포함) | `(src_kind, src_id)` | `homepage` 학사일정, `academicData.applicationPeriods`, 이룸 교내비교과 |
| `rc_academic` | `dataset`(시간표·성적·학적 등, 값은 JSON TEXT) | `academicData` |
| `rc_profile` | 한 줄 | `profile` |

모든 `rc_*`에는 `sync_gen INTEGER`(이 행을 마지막으로 쓴 동기화 번호)와 `fetched_at INTEGER`가 있다.
`rc_todo`·`rc_course_notice`·`rc_material`의 `course_name TEXT NOT NULL DEFAULT ''`은 `course_id`가 없는 항목(`PORTAL_LMS` 이러닝·교수학습 공지 등, `lmsScraper.ts`)을 화면에서 구분하는 이름이다.

**② 사용자 영구 상태 `us_*`**: 사용자만 만든다. 동기화 코드는 쓸 수 없다(import 경계 + `CacheTx` 거부).

| 테이블 | 키 | 지금 위치 |
| --- | --- | --- |
| `us_read` | `(kind, item_key)` | `readNoticeIds`, `schoolReads` |
| `us_read_from` | `kind` | `schoolReadFrom` |
| `us_item_flag` (숨김·완료 표시 등) | `(kind, item_key, flag)` | 새 기능용 |
| `us_alert_override` | `(src_kind, src_id)` | `scheduleAlertOverrides` |
| `us_course_link` | `(system, external_id)` → `course_id` | 수동 과목 매칭 예외(자동 매칭은 저장하지 않고 selector에서 계산) |

원격 항목이 사라져도 `us_*` 행은 남는다. 화면은 조인으로만 합친다.

`us_read.is_read INTEGER NOT NULL DEFAULT 1`: 1은 읽음, 0은 학생이 명시적으로 '안 읽음'으로 되돌린 것(지금 `schoolReads[key] = false`, `utils/schoolRead.ts`). 행이 없으면 기본 규칙(읽음 기준 번호·날짜)으로 판단한다. 따라서 **읽음 판정은 행 존재가 아니라 `is_read = 1`로 한다**(예: `COALESCE(r.is_read, 0) AS is_read`, 행 존재만 보는 `r.item_key IS NOT NULL`은 틀림).

**③ 공용 장부·동기화 메타 `lg_*`, `sync_*`, `meta`**: 앱과 워커가 함께 보는 기록.

| 테이블 | 용도 | 지금 위치 |
| --- | --- | --- |
| `lg_seen` | 이미 본(알린) 항목 키. 중복 알림 방지 | `seenItemKeys`, `seenProgramIds`, `notifiedPeriodIds` |
| `lg_sent_reminder` | 보낸 마감 알림 | `sentReminders` |
| `lg_notification_log` | 발송 장부(`key PK`, `entity`, `channel`, `sent_at`, `by`). `INSERT OR IGNORE`에 성공한 쪽만 알림 발송 | JS·Java 중복 알림 원자적 차단 |
| `lg_school_baseline` | 출처별 기준 번호: `baseline_no`(읽음 기준, 아직 없으면 NULL), `last_seen_no`(앱이 본 최대 글 번호, `MAX`로만 올리는 high-water mark), `worker_notified_no`(워커가 알린 최대 번호, 워커 전용). 7단계 워커 규칙: `워커 기준 번호 = MAX(last_seen_no, worker_notified_no)`이며, 워커가 처음 기준을 잡을 때는 `worker_notified_no`에 기록한다 | `homepage.readBaseline`, `homepage.lastSeenArtclNo`, Java `SchoolNoticeChecker`의 `school_seen`·`school_notified` |
| `sync_state` | 출처별 마지막 성공·실패 시각, 오류 코드 | `lastSyncAt` 등 |
| `meta` | `account_hash`, 만든 앱 버전 | — |

AI 요약 같은 `derived` 계층은 두지 않는다(Gemini 제외). 기기 안 3줄 요약은 `rc_course_notice.summary_lines`(TEXT) 열에 동기화가 함께 쓴다. 원격 본문에서 결정적으로 나오는 값이므로 원격 캐시에 속한다.

### 1.6 쓰기 시점 물질화와 로직 없는 `v_agenda`

마감 목록(오늘 화면, 일정, 위젯, 마감 알림)은 과제·강의·퀴즈(`rc_todo`)와 학사일정·신청 기간·비교과(`rc_event`)를 합쳐 만든다.

- **`rc_todo`는 별도 테이블로 복제하지 않는다.** `rc_todo` 자체의 `due_at`·`submitted`·`gone_at`을 그대로 원천으로 쓴다. 그래야 백그라운드 워커(Java)가 앱이 꺼진 상태에서 새 과제나 제출 완료를 감지해 `rc_todo`를 고쳤을 때 사본이 낡아지는 문제 없이 `v_agenda`에 즉시 반영된다.
- **일정 출처(`rc_event`)만 쓰기 시점에 물질화한다.** 한국어 제목 카테고리 분류(`categorizeSchedule`), 홈페이지↔HSCTIS 중복 제거 키(`dedup_key`), 자정 24:00 보정 `due_at`, 비교과 대상 여부(`eligible`), 카테고리 설정·오버라이드 반영 결과(`alert_on`)처럼 해석이 필요한 값은 TS `apply` 시점에 한 번 계산해 `rc_event` 열에 저장한다(알림 설정이 바뀌면 TS가 `rc_event.alert_on`만 일괄 갱신).
- **`v_agenda` 뷰는 로직 없는 `UNION ALL`이다.** 활성 `rc_todo`(미제출·`gone_at IS NULL`)와 물질화된 `rc_event` 대표 행을 합치고 `us_item_flag`·`us_alert_override`를 조인·필터링만 한다. `CASE`로 분류하거나 문자열 날짜를 해석하는 로직은 SQL에 넣지 않는다.
- 효과: 오늘·일정 화면, 알람(`DeadlineReminders`), 위젯(`DeadlineWidgetProvider`), 부팅 재예약(`BootReceiver`) 모두 `SELECT … FROM v_agenda WHERE due_at BETWEEN ? AND ? ORDER BY due_at` 하나로 최신 데이터를 읽는다(6단계).

### 1.7 CacheTx와 import 경계

```ts
await runSync('lms_todo', async tx => {          // tx: CacheTx
  const parsed = await sources.lms.fetchTodo();  // 순수 객체
  tx.replaceScope('rc_todo', { scope: 'all' }, parsed.items.map(toRow));
  tx.markSeen(parsed.items.map(i => i.id));      // lg_seen
});                                               // → LocalDb.batch 한 번
```

- `CacheTx`는 문장을 모았다가 마지막에 `batch` 한 번으로 보낸다. 중간에 실패하면 아무것도 쓰지 않는다.
- 쓸 수 있는 테이블은 `rc_*`, `lg_*`, `sync_*`뿐이다. `us_*`에 쓰는 문장이 들어오면 실행 전에 예외를 낸다.
- `replaceScope`는 표시하고 쓸어내는 방식이다. 새 `sync_gen`으로 upsert한 뒤 `DELETE FROM rc_x WHERE scope = ? AND sync_gen <> ?`. 일부 출처만 실패하면 그 출처의 scope는 건드리지 않아, 지금처럼 이전 목록이 남는다.
- 정적 경계(`tests/check_import_boundaries.mjs`, `npm test`):
  - `src/sync/**`, `src/sources/**` → `src/db/repos/userState` import 금지
  - `src/features/**` → `src/sources/**` 직접 import 금지
  - 기존 `src/services/**`·`src/components/**`는 옮기는 동안 규칙 대상이 아니다. 새 폴더로 옮긴 코드부터 적용된다.

### 1.8 `useLive`: 키 하나에 LRU 캐시 하나

```ts
const rows = useLive(account, 'agenda:week', 'SELECT * FROM v_agenda WHERE due_at BETWEEN ? AND ?', [from, to], ['rc_todo', 'rc_event', 'us_item_flag', 'us_alert_override']);
```

- 앱 전체에 캐시가 하나 있다. 키는 `key + JSON(params)`이고 최대 64개 LRU다. 같은 키를 쓰는 화면들은 결과를 공유하고, 화면을 다시 열면 캐시 값을 먼저 보여 준 뒤 새로 읽는다.
- `localDbChange` 이벤트(또는 앱 복귀 때 `changes({since})`)의 `tables`와 겹치는 항목만 다시 읽는다. `'*'`이면 모두 다시 읽는다.
- 읽기 결과가 이전과 같으면(얕은 비교) 리렌더하지 않는다.
- **`seq` 역순 도착**: 이벤트·`changes()` 응답·읽기 결과는 비동기로 와서 `seq` 순서가 뒤바뀔 수 있다. 받은 이벤트의 `tables`는 `seq`가 이미 본 값보다 작아도 **항상 무효화**에 쓰고(건너뛰면 갱신을 놓침), 마지막으로 본 번호는 `lastSeq = Math.max(lastSeq, e.seq)`로만 올린다(내려가면 `changes(since)`가 같은 변경을 다시 받거나 `['*']`로 전체 재조회).
- 쓰기 훅은 따로 두지 않는다. 사용자 행동은 `repos/userState` 함수가 `batch`로 쓰고, 변경 이벤트로 화면이 갱신된다.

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

## 5. 2단계에서 만든 것

LMS 원격 캐시 1차, **그림자 쓰기**: 화면은 여전히 `AppStateData`(`hs_lms_state`)를 읽고 저장한다. 동기화가 끝나면 같은 결과를 SQLite에도 기다리지 않고(best-effort) 쓴다. DB 쓰기가 실패해도 화면·알림 동작은 그대로이고 `debugLog('db', …)`에 오류 이름만 남긴다.

- `src/db/cacheTx.ts`
  - `CacheTx`: 문장을 모았다가 `runSync` 끝에 `batch` 한 번. 문장마다 `batchStatementError`·`sanitizeSqlParams`·`extractMutatedTables` 검사, `INSERT`·`UPDATE`·`DELETE`만, 대상이 모두 `rc_`·`lg_`·`sync_`여야 한다(`us_*`·`meta`·모르는 문장 `'*'`는 실행 전 예외). `upsert`(식별자 검사 + `INSERT OR IGNORE` 뒤 `UPDATE`), `sweepScope`, `markGoneOutsideScope`, `markSeen`(`lg_seen`, 아직 쓰는 곳 없음)
  - `runSync(db, account, source, fn, {now, shouldCommit})`: 같은 `(계정, 출처)`를 앱 안에서 줄 세움 → `sync_state.sync_gen + 1`로 `fn(tx)` → 같은 batch 끝에 `sync_state` 성공 기록. 실패하면 `rc_*`는 그대로, `recordSyncFailure`로 `last_fail_at`·`error_code`만(메시지에 학번이 섞일 수 있어 `code`·`name`만). `shouldCommit()`이 false면(로그아웃·계정 전환) DB를 열기 전과 batch 직전에 멈추고 실패 기록도 남기지 않는다(`SyncAbortedError`)
- `src/db/repos/remoteCache.ts`: 매퍼·쓰기·`readLmsSnapshot`
  - `sync_state.source` / `rc_*.scope`: `lms_courses`/`lms_courses`(`rc_course`), `lms_portal_notices`/`portal`(포털 공지), `lms_todo`/`lms_todo`(`rc_todo`·과목 공지·`rc_material`), `lms_notice_detail`(공지 상세 갱신, scope 없음)
  - `rc_todo.kind`: 과제·퀴즈는 `isQuizItem` → `quiz`/`assignment`, 강의 `lecture`. `due_at`은 유한한 ms만(없음·`Infinity` → NULL). 사라진 항목은 지우지 않고 `gone_at`(첫 시각 유지), 다시 나오면 NULL로 복구, 30일 지난 표시는 삭제(`TODO_TOMBSTONE_TTL_MS`)
  - 공지 목록 `raw_json`에서는 `fullBody`·`attachments`를 뺀다. 본문(`fullBody !== title`)·첨부가 있을 때만 그 열만 `rc_course_notice_body`에 upsert → 목록만 다시 받아도 받아 둔 본문이 남는다. scope를 쓸어낸 뒤 고아 본문 행 삭제
  - `writeNoticeDetails`: 목록에 있는 공지만 `UPDATE`(scope·sync_gen 유지), 본문은 `INSERT OR IGNORE … SELECT … WHERE EXISTS (공지)`로 목록에 없는 공지의 고아 본문을 만들지 않음
- `src/sync/lmsShadow.ts`: `shadowWriteLmsSync`(게스트 건너뜀, 출처 셋을 따로 `runSync`, `coursesOk`·`portalOk`·`todoOk`가 false인 출처는 실패만 기록), `shadowWriteNoticeDetails`, `shadowDeleteAccountOnLogout`(지우는 동안 그 계정 쓰기를 막고 줄 서 있는 `runSync`를 기다린 뒤 `deleteAccount`)
- 연결: `useLmsSync.ts`(포털 공지 실패를 `portalFailed`로 구분, 동기화 저장 뒤 그림자 쓰기, 백그라운드 요약 뒤 상세 쓰기), `App.tsx`(공지 본문 받기 뒤 상세 쓰기, `handleLogout`에서 아이디를 비우기 전에 계정 파일 삭제). 모두 `isCurrent`(지금 config의 아이디가 같고 비밀번호가 있음)로 로그아웃 뒤 늦게 끝난 쓰기를 막는다
- `src/db/index.ts`: `webDriver`(`/api/localdb`)는 `import.meta.env.DEV`일 때만. 배포 웹에서는 항상 실패하는 클라이언트 → `dist/`에 `node:sqlite`·`DatabaseSync`·`/api/localdb` 없음. 앱 번들 `index-*.js` 433.60 kB → 451.97 kB(gzip 138.95 → 145.38)
- 테스트 `tests/test_remote_cache.mjs`(`npm test`, 15개): CacheTx 거부(앞쪽 SQL 주석·`OR REPLACE` 포함)·batch 롤백·동시 `runSync` 직렬화·`recordSyncFailure` 줄 세우기/중단 가드·실제 큐 대기 작업과 동시 2회 로그아웃(`deleting` refcount) 경합, fixture(`lms_todo`)로 `item_id`·`kind`·`due_at`이 `expected.json`과 같고 `v_agenda`에 보임, `readLmsSnapshot` 패리티, 툼스톤·복구, 부분 실패, 공지 본문·상세 메타 보존·`posted_at` 일관성·첫 동기화 중 공지 상세 열기 순서 보장, `getPortalNotices` 오류/HTTP 5xx 전파, 로그아웃 파일 삭제(게스트·다른 계정 유지)
- 2단계 Neon 1차 리뷰 보완(12-17):
  - `lmsScraper.ts` `getPortalNotices()`: 예외 삼킴 제거 및 HTTP `>= 400` 예외 전파 → `useLmsSync.ts`의 `portalFailed` 분기가 정상 작동해 포털 조회 실패 시 이전 포털 캐시를 유지
  - `cacheTx.ts`: `checkCacheStatement`를 `splitStatements`+`tokenize` 기반으로 바꿔 앞쪽 SQL 주석(`--`, `/* */`) 허용·검증 일관화, `recordSyncFailure`를 `(계정, 출처)` 큐에 넣고 `shouldCommit` 가드 추가(`runSync` `catch`는 데드락 방지를 위해 비큐잉 `writeSyncFailure` 사용), `waitForPendingSyncs`가 대기 중 새로 들어온 작업까지 루프로 배출
  - `lmsShadow.ts`: `deleting`을 `Set`에서 참조 카운트 `Map`으로 변경해 겹친 로그아웃 호출 안전화, 실패 기록 전에 `shouldCommit` 확인
  - `remoteCache.ts`: 목록 전용 재동기화(`!hasNoticeBody`) 시 `rc_course_notice_body.body_html`이 있는 공지는 기존 `author`·`is_urgent`·`summary_lines`·`url`을 보존하고 `readLmsSnapshot`에서도 정규 열 값을 반영
  - `App.tsx`·`useLmsSync.ts`: `applyConfig` + `authEpochRef`로 로그아웃·계정 전환 시 `configRef`를 동기 갱신·차단하고 `handleLogout`에서 DB 삭제 완료까지 대기(`deleteDbPromise`), `performSync`·공지 본문 조회 시작 시점의 계정/세대를 고정해 교차 오염 차단, 백그라운드 요약 상세 쓰기를 `shadowWritePromise.finally` 이후로 직렬화하고 실제 요약 성공 건(`summarizedMap`)만 반영
- 2단계 Claude Opus 2차 리뷰 보완(12-18, Critical/High 0건 · Medium 2건 + Low/Nit 반영):
  - `App.tsx` `changeAccount`: `LmsAuthService.login()` 호출 **전에** `authEpochRef.current += 1`을 올려, 계정 전환 로그인 도중 쿠키 교체로 진행 중이던 이전 계정 동기화가 새 계정 응답을 이전 계정 DB/상태에 섞어 쓰는 경합(M1) 차단
  - `tests/test_remote_cache.mjs`: 로그아웃 경합 테스트가 `await resolveAccount()` 이전에 `skipped: 'not_current'`로 빠지던 빈틈(M2) 수정 — 실제 큐에 들어간 gate 기반 느린 `runSync` + 대기 중 추가 `recordSyncFailure` + 동시 2회 로그아웃(`deleting` refcount 2→1→0) 경합을 직접 검증
  - `useLmsSync.ts`: 첫 시도와 재시도의 `portalFailed` 플래그를 분리해 첫 시도의 늦은 실패가 재시도 성공을 덮어쓰지 않게 수정(L1)
  - `lmsShadow.ts`: 계정별 `inFlightListWrites`를 추적해 `shadowWriteNoticeDetails`가 진행 중인 목록 그림자 쓰기를 기다린 뒤 실행되도록 보장(L3, 첫 동기화 중 공지 상세 열기 본문 유실 방지)
  - `remoteCache.ts`: `posted_at = COALESCE(?, posted_at)`로 `raw_json.dateStr`과 정렬 기준 일치(L2, 빈 날짜일 때만 기존 `posted_at` 보존), 본문 포함 upsert에서도 `url` null 생략으로 기존 `url` 보존 일관화(N1), `summary_lines` 줄 내 개행 공백 정규화(N4)
  - `cacheTx.ts`: 런타임 가드에서도 `INSERT OR REPLACE` / `UPDATE OR REPLACE` 거부(N3)
- 설계 메모
  - 포털 공지 조회가 실패하면 화면(`AppStateData`)은 지금처럼 포털 공지가 빠지지만 DB는 이전 포털 행을 유지한다. 3단계 이후 DB를 읽기 시작하면 DB 쪽 동작이 기준이 된다. *(추후 3~4단계 전환 시 HTTP 200 응답이지만 로그인/점검 페이지로 파싱 결과가 0건인 경우 기존 행을 쓸어내지 않도록 0건 의심 가드 검토)*
  - 계정 전환(`changeAccount`) 시에는 D2 결정("명시적 로그아웃 시 삭제")에 따라 이전 계정 DB 파일을 지우지 않고 유지한다(재로그인 시 로컬 데이터 보존).
  - 같은 공지 id가 포털과 할 일 목록에 함께 오면 `AppStateData`처럼 포털을 우선(할 일 쪽에서 뺌)
  - `sync_gen` 직렬화는 앱 프로세스 안에서만이다. 6단계에서 Java 워커가 같은 `rc_todo`를 쓰기 시작하면 출처별 잠금 또는 `sync_gen` 조건부 갱신이 필요하다
  - 남은 2단계 검증: 에뮬레이터에서 실제 동기화 뒤 DB 행 확인(이번엔 Node 테스트만)

## 6. 3단계에서 만든 것

사용자 상태 이전. 공지 읽음(LMS·학교), 학교 공지 읽음 기준일, 일정 하나씩 켜고 끈 알림은 **DB(`us_*`)가 기준**이 된다. 8단계에서 `hs_lms_state`를 없애기 전까지는 화면 상태(`AppStateData`·`UserConfig`)에도 같은 값을 함께 저장한다(하위 호환). DB를 쓸 수 없으면(배포 웹 등) 실패를 삼키고 기존 상태로만 동작한다.

- `src/db/repos/userState.ts`: `us_read`·`us_read_from`·`us_alert_override`·`us_course_link` 읽기·쓰기(upsert는 `INSERT OR IGNORE` + `UPDATE`), `readUserStateSnapshot`, `importLegacyUserState`, `carryPublicUserState`, `applyReadChanges`. 동기화 폴더는 import 금지(경계 검사), `CacheTx`도 `us_*`를 거부
- `src/services/userStateStore.ts`: 앱 쪽 연결. 대상 DB 고르기(`userStateScopeFor`: 아이디+비밀번호가 있으면 계정, 아니면 게스트), `loadUserState`(import → 넘겨받기 → 기준일 → 스냅샷), `persistReadChanges`·`persistScheduleAlertOverride`·`persistPublicUserState`, `diffReadState`(화면 변경·되돌리기 → DB 변경)
- `src/db/cacheTx.ts`: `enqueueAccountTask(account, '#lane', task)` 추가. 사용자 상태 읽기·쓰기는 계정별 `#user_state` 줄에 서므로 로그아웃 삭제(`waitForPendingSyncs`)가 이 작업들도 기다린다
- `src/App.tsx`: `init`(옛 상태 1회 import 뒤 DB 값으로 맞춤, 기다리지 않음), `onLogin`·`changeAccount`(새 계정 DB로 공개 상태 넘겨받고 그 계정 읽음 불러옴), `handleLogout`(공개 상태를 게스트 DB에 맞춤), `setRead`(읽음·안 읽음·모두 읽음·되돌리기), 일정 상세 알림 토글

### 키 규약

| 테이블 | 키 | 값 |
| --- | --- | --- |
| `us_read` | `kind = 'lms_notice'`, `item_key = NoticeItem.id` | `is_read` 1 읽음 / 0 명시적 안 읽음. LMS 공지는 기본 읽음 규칙이 없어 0과 행 없음이 같게 보인다 |
| `us_read` | `kind = 'school_notice'`, `item_key = schoolKey()` (`${boardId}_${artclNo}`) | 1 / 0, 행 없음 = 기본 규칙(기준일·기준 번호, `utils/schoolRead.ts`) |
| `us_read_from` | `kind = 'school_notice'` | `from_day` `YYYYMMDD` |
| `us_alert_override` | 일정 id ↔ `(src_kind, src_id)`: `hp_schedule_<id>` ↔ `('hp_schedule', id)`, `hs_period_<id>` ↔ `('hs_period', id)`, `er_<id>` ↔ `('eroom', id)`, 그 밖 ↔ `('schedule', 전체 id)`. `'todo'`는 할 일(`rc_todo.item_id`) 전용 | `alert_on` 1/0 |
| `us_course_link` | `(system, external_id)` | `course_id` (아직 쓰는 화면 없음) |

**4단계 주의**: `rc_event`의 `(src_kind, src_id)`는 반드시 `scheduleAlertKey(ScheduleItem.id)`로 만든다. 그래야 `v_agenda`의 `us_alert_override` 조인이 지금 `scheduleAlertOverrides` 값과 맞는다(테스트로 확인).

### 설계 결정

- **1회 멱등 import**: `meta(key = 'us_legacy_import_v1')` 표시와 데이터를 batch 하나로 넣는다. 표시가 있으면 건너뛰고, 없더라도 모든 문장이 `INSERT OR IGNORE`라 DB에 이미 있는 사용자 값(명시적 안 읽음, 바꾼 알림, 바꾼 기준일)을 덮지 않는다. 표시는 사용자가 지운 행이 다시 import로 살아나는 것을 막는다. 실패하면 표시도 남지 않아 다음 실행에서 다시 시도한다.
- **계정 / 게스트 경계**: LMS 공지 읽음은 계정 DB에만(게스트 import에서 빠짐, 게스트에서 읽은 스냅샷은 화면의 LMS 읽음을 바꾸지 않음). 학교 공지 읽음·기준일·일정 알림은 기기 전체 값처럼 동작하던 기존 동작을 따라 **공개 상태**로 보고, 대상 DB가 바뀔 때 지금 화면 값을 새 DB에 덮어써 맞춘다(로그아웃: 계정 → 게스트, 로그인·계정 전환: 게스트/이전 계정 → 새 계정). 넘긴 키만 바꾸고 대상에만 있던 기록은 남긴다. `changeAccount`에서는 화면에 남은 이전 계정의 LMS 읽음을 새 계정 DB에 넣지 않고 새 계정 DB 값으로 바꾼다.
- **경합 방지**: 대상은 로그인 세대(`authEpochRef`)마다 한 번 정하고(`userStateTarget`), 세대가 바뀌면 줄에서 기다리던 읽기·쓰기는 DB를 열기 전에 멈춘다(지운 계정 파일이 다시 생기지 않음, 다른 계정에 쓰지 않음). 같은 계정의 작업은 한 줄로 순서대로 실행된다. 사용자가 바꿀 때마다 `userStateRevRef`를 올리고, DB를 읽는 사이 바뀌었으면 결과를 버리고 다시 읽는다(최대 8번). 화면 반영은 늘 `stateRef.current`에 패치만 얹으므로 동기화 결과를 덮지 않는다(`init`에서 `stateRef.current = st`를 먼저 맞춤). `setRead` 되돌리기(undo)도 시작 시점의 `target`을 고정해 세대가 바뀐 뒤 늦은 되돌리기를 무시한다.
- **동기화와의 관계**: `useLmsSync`도 DB `us_read` 정책과 맞춰 `readNoticeIds`를 매 동기화마다 잘라내지 않고 최신 상태를 유지한다(포털 일시 실패나 공지 재출현 시에도 화면과 DB 모두 읽음 보존). 학교 공지 `pruneSchoolReads`는 화면에만 적용된다.
- **3단계 Neon 1차 리뷰 보완(12-18)**:
  - `useLmsSync.ts`: 동기화 시 `readNoticeIds` 필터링 제거 → 포털 일시 실패·공지 재출현 시 화면과 DB 간 읽음 불일치 차단
  - `App.tsx`: `setRead` 되돌리기(undo) 세대 고정 가드, `applyUserStateSnapshot`에서 게스트 상태의 `syncDeadlineReminders` 호출 차단, `handleLogout`에서 게스트 DB 공개 상태 반영 완료 대기, `handleCredentialsRejected` 시 게스트 DB 공개 상태 반영, `changeAccount`에서 다른 계정 전환 시 이전 계정 LMS 상태·`readNoticeIds` 초기화, 일정 알림 토글 `configRef` 참조 및 `hydrateUserState` 재시도 상한 여유(8회)
  - `userState.ts`: 레거시 import 중복 키 제거 및 `deleteAlertOverride`/`deleteCourseLink` 빈 키 가드
- **3단계 Gemini 4 Carbon 독립 교차 리뷰 보완(12-18, Critical 0 · High 1 · Medium 5 · Low 2 · Nit 3 전부 반영)**:
  - `useLmsSync.ts`·`App.tsx`(H1/M5): `performSync`(네트워크 조회 직후·`getBackgroundSeenItems` 직후·저장/알림·백그라운드 요약·`isCredentialsError`)와 `refreshHomepage`에 `isCurrentAccount()` 가드 및 최신 `configRef.current` 적용, `EMPTY_STATE.readNoticeIds: []` 명시, `onLogin`에서 `rememberId=false`로 아이디가 비어 있거나 타 계정일 때 `switchingUser` 확실 초기화(정규화 아이디 비교)
  - `App.tsx`·`SettingsView.tsx`(M1/M2/M4/L1/N2): `changeAccount` `loginEpoch` 재검증·`configRef` 사용·동기 상태 전환·실패 시 기존 계정 수화 복구·로그아웃 버튼 `disabled={accountBusy}`, `handleLogout` 첫 `await` 전 동기 `cleared` 반영 및 `logoutPromiseRef`로 `onLogin`/`openGuestNews` 직렬화, `setRead` undo 시 최신 상태에서 `touched` 항목만 복원해 화면·DB 일치, `GuestView`에 `openSchoolNotice` 연결, `hydrateUserState`에서 `t.scope` 선해결
  - `lmsShadow.ts`(M3): 계정별 동기 `deleteGen` 카운터로 `resolveAccount`(WebCrypto) 완료 순서 역전 시 삭제된 DB 파일 재생성 차단
  - `cacheTx.ts`·`userStateStore.ts`·`check_import_boundaries.mjs`(N1/N3): `runSync`/`recordSyncFailure`에서 `#` source 거부, `sameBoolMap` `hasOwnProperty` 검사, `sync/**`·`sources/**`의 `services/userStateStore` 우회 import 정적 차단

### 테스트

`tests/test_user_state.mjs`(`npm test`, 16개): 키 매핑 양방향, `us_read` 1/0/행 없음 구분과 `isSchoolRead` 판정 일치, `us_read_from` 최초 설정·변경, `us_alert_override` + `isScheduleAlertOn` + `v_agenda` 조인(일정·할 일), `us_course_link` CRUD(빈 키 가드 포함), import 두 번(시각 포함 동일·중복 키 제거)·사용자 변경 비덮어쓰기(표시를 지워도)·게스트 제외·실패 시 표시 없음, `shadowWriteLmsSync`로 공지가 사라졌다 돌아와도 `us_*` 그대로 + `CacheTx`/`runSync`의 `us_*` 거부, `diffReadState` 되돌리기·`sameBoolMap` `undefined` 키 검사, 세대가 바뀐 대상의 읽기·쓰기 차단·DB 없는 환경 fallback, 계정 A/B 격리와 로그아웃 뒤 게스트 DB 유지, 게이트 기반 큐 대기 중 세대 변경 `NotCurrentError` 차단, `loadUserState` 읽기 도중 세대 변경 차단 + A→로그아웃→게스트(`is_read=0` 포함)→B 전환 격리 + `#` source 거부.

### 남은 확인

- 에뮬레이터에서 업데이트 설치 → 첫 실행 import → 읽음·알림 유지, 로그아웃·재로그인·계정 전환 실제 흐름(이번엔 Node 테스트와 `tsc`·빌드만)
- 오래된 `us_read` 정리 규칙은 아직 없다(8단계 전 검토)
- 화면 읽기를 `useLive`로 바꾸는 일은 4단계 이후. 지금은 시작·계정 전환 때 한 번 읽어 화면 상태에 반영한다

## 7. 4단계에서 만든 것

학교 일정(홈페이지 학사일정·종합정보 신청 기간·이룸 비교과)을 **쓰는 시점에 `rc_event`로 물질화**하고, 오늘·일정 화면이 `useLive`로 `rc_event`·`v_agenda`를 구독한다. 이번 실행에서 물질화가 한 번 성공하기 전이나 DB를 쓸 수 없는 환경(배포 웹)에서는 지금까지의 메모리 계산(`buildScheduleItems` 등)을 그대로 쓴다. 알림 예약(`syncDeadlineReminders`)·일정 상세 알림 후보(`scheduleCandidates`)·알림으로 연 일정 찾기는 아직 메모리 계산이다(6단계에서 `v_agenda`로).

- `src/utils/alertKey.ts`: 일정 id ↔ `(src_kind, src_id)` 순수 키 함수(`scheduleAlertKey`·`scheduleIdFromAlertKey`). 동기화 폴더도 써야 해서 `db/repos/userState`에서 옮겼고 `userState`가 다시 내보낸다(같은 함수 객체, 테스트로 확인)
- `src/db/repos/events.ts`
  - `materializeEvents(input)`: 입력(학사일정, 신청 기간 전체, 비교과 전체, 내 학과·전공 이름, 알림 카테고리) → `rc_event` 행. 결정적이고 시각과 무관(`nowMs`는 쓰지 않고 `fetched_at`은 `runSync` 시계). 해석은 기존 함수를 그대로 호출한다
  - `writeEvents(tx, rows)`(upsert + `sweepScope`), `writeEventAlertUpdates`(카테고리 변경 시 바뀐 행만 `UPDATE rc_event SET alert_on`), 읽기 SQL(`SCHEDULE_EVENTS_SQL`, `AGENDA_EVENTS_SQL`, `AGENDA_TABLES`), `readAgendaRows`, 복원(`scheduleItemsFromEventRows`, `alertOnScheduleIds`, `todaySchoolLists`)
- `src/sync/eventShadow.ts`: `shadowWriteEvents`, `shadowUpdateEventAlerts`. 같은 `(계정, 'school_events')` `runSync` 줄에 서므로 물질화와 카테고리 갱신 순서가 지켜진다. 로그인(아이디+비밀번호)이면 계정 DB, 아니면 게스트 DB. `lmsShadow.shadowWriteGuard`(새로 내보냄)로 **호출 즉시** 로그아웃 삭제 세대를 잡아 두고 `isCurrent`(로그인 세대·대상 키)와 함께 batch 직전까지 확인한다
- `src/db/liveStore.ts`(코어, React 없음)·`src/db/useLive.ts`(훅, `useSyncExternalStore`)
- `src/App.tsx`: 학사일정·신청 기간·비교과·학적/프로필 학과가 바뀌면 물질화(앞선 경로 `init`·`refreshHomepage`·학사/이룸 동기화·`openGuestNews`·로그인/계정 전환/로그아웃이 모두 이 상태를 바꾸므로 효과 하나로 모음), `scheduleAlertCategories`가 바뀌면 `alert_on`만 갱신. `scheduleItems`·`schoolDeadlines`·`homeUpcomingSchedule`을 DB에서 읽고, 조건이 안 맞으면 메모리 계산

### 물질화 규칙

| 열 | 값 |
| --- | --- |
| `(src_kind, src_id)` | `scheduleAlertKey(ScheduleItem.id)` (`hp_schedule`/`hs_period`/`eroom`) → `us_alert_override`와 그대로 조인 |
| `eligible` | 1 = `buildScheduleItems(학사일정, 신청 기간, 나에게 해당하고 마감 시각을 읽을 수 있는 비교과)`에 들어가는 대표 행. 0 = 홈페이지 일정과 겹쳐 빠진 신청 기간(`reason: dup_homepage`), 날짜를 못 읽는 항목(`bad_date`), 대상 아닌 비교과(`not_for_me`). 같은 id가 두 번 오면 처음 것만 |
| `dedup_key` | 대표 행은 자기 일정 id, 겹쳐 빠진 신청 기간은 이긴 홈페이지 일정 id(`periodItemId`와 같음) |
| `category` | `categorizeSchedule(title)`, 비교과는 `'nonsubject'` |
| `starts_at` / `due_at` | 학사일정·신청 기간: 시작일 00:00 / 종료일 18:00(`scheduleDeadlineMs`·`periodDeadlineMs`). 비교과: `programTimeMs(applyStart/applyEnd)`. 유한한 ms만, 아니면 NULL |
| `alert_on` | 마감 알림 후보(모든 카테고리·시간 조건 없이 본 `buildScheduleAlertReminders`의 id) **이고** 켠 카테고리면 1. 개별 설정은 넣지 않는다(`v_agenda`가 `COALESCE(us_alert_override.alert_on, rc_event.alert_on)`) |
| `meta_json` | `{ ord, item: ScheduleItem에서 id·title·deadlineMs를 뺀 것, candidate, openCandidate?, reason? }`. `ord`로 `buildScheduleItems` 순서를 복원 |

- **시간 조건은 저장하지 않는다**: 비교과 '마감 전'과 알림 '마감 전'은 시간이 지나면 바뀌므로 읽을 때 `due_at > now`로 거른다(비교과 대표 행은 마감이 지나도 `eligible = 1`로 남고 화면 복원에서 빠짐). 그래서 화면 결과가 매분 `nowMs`가 바뀌어도 다시 쓰지 않고 같다.
- **알려진 차이(실제 데이터에는 없음)**: 같은 홈페이지 일정 id가 서로 다른 내용으로 두 해 목록에 나오면, 기존 `upcomingScheduleDeadlines`는 마감이 지난 첫 항목 대신 둘째 항목을 후보로 고르지만 물질화는 처음 항목 하나만 쓴다. 해가 걸친 일정은 같은 내용으로 반복되므로 결과가 같다.
- **같은 결과를 다시 쓰지 않음**: 계정별로 마지막에 쓴 행 문자열과 `sync_gen`을 기억해, 같은 결과를 같은 `sync_gen` 위에 다시 쓰려 하면 batch를 보내지 않는다(변경 이벤트·리렌더 없음). 파일 삭제 뒤(`sync_gen` 0부터)나 카테고리 갱신 뒤에는 `gen`이 달라 다시 쓴다.

### `useLive`

- 앱 전역 `LiveStore` 하나, **64개 LRU**(Map 삽입 순서, 읽거나 구독하면 맨 뒤로). 넘치면 오래 안 쓴 것부터 버리되 **지금 구독 중인 항목은 버리지 않는다**(화면이 깨지지 않게, 이 경우 잠시 64개를 넘을 수 있음).
- 캐시 키 = `계정 \0 key \0 JSON(params)`. 계정이 키에 있어 B로 바꾸면 A 값이 아니라 `loading`부터 시작한다. App은 계정 해시를 다시 구하는 동안 `account = null`(읽지 않음 → 메모리 계산)로 둔다.
- `onChange` 이벤트는 **그 계정** 항목 중 `tables`가 겹치는 것만, 앱 복귀(`visibilitychange` → `changes(lastSeq)`, 계정 정보 없음)는 모든 계정에서 겹치는 것을 무효화. `'*'`는 전부. 구독자가 있으면 바로 다시 읽고, 없으면 표시만 해 두고 다음 구독 때(캐시 값을 먼저 보여 준 뒤) 다시 읽는다.
- `seq` 역순: 무효화는 seq와 관계없이 항상, `lastSeq = Math.max(lastSeq, seq)`. 늦게 끝난 이전 읽기는 읽기 번호(`token`)로 버린다.
- 다시 읽은 행이 같으면(`sameRows`: 행 순서·열 이름·값 `Object.is`) 스냅샷 참조를 바꾸지 않아 리렌더하지 않는다.
- 오류(DB 없음 포함)는 삼키고 `status: 'error'` → 호출하는 쪽이 fallback.

### 화면 fallback

`useEventsDb = 대상 계정 해시 확인됨 && 이번 실행에서 이 대상에 물질화 성공 && 두 구독(rc_event·v_agenda) 모두 ok && 일정 행 1개 이상`일 때만 DB 값을 쓴다. 아니면 기존 메모리 계산. 두 경로 모두 마지막 단계는 같은 `todaySchoolLists`로 계산한다. 알림을 끈 상태(`pushNotificationsEnabled === false`)면 학교 마감은 비고 모든 일정이 다가오는 일정 후보가 된다(기존과 같음).

### 테스트

- `tests/test_events_agenda.mjs`(9개): 키 재내보내기·1:1, 열별 값이 기존 함수와 같음(중복 제거·대상 아닌 비교과·날짜 오류 포함), **화면 패리티**(카테고리 6 × 개별 설정 5 × 시각 6 × 알림 켬/끔 = 360 조합에서 일정 목록·학교 마감·다가오는 일정·알림 후보가 메모리 계산과 같음), 카테고리 변경 시 `alert_on`만 바뀜·변화 없으면 쓰지 않음·batch 실패 시 메모 비오염, `v_agenda` 조인(hidden 제외·done 표시·개별 설정 우선·할 일 기본 1·마감 순·기간 조건), `CacheTx`/`runSync`의 `us_*` 거부와 물질화가 `us_*`를 건드리지 않음, 쓸어내기·`sync_state`, 게스트/계정·`isCurrent`·로그아웃 삭제 뒤 파일 재생성 없음·삭제 뒤 다시 씀, DB 없음
- `tests/test_use_live.mjs`(10개): `sameRows`, 같은 결과 알림 억제, 테이블별·`'*'` 무효화, seq 역순·`changes(lastSeq)` 재동기화, 계정 격리·`clearAccount`, 64 LRU(구독 중 항목 보존), 늦은 읽기 버림, 오류 → `error`, 구독자 없을 때 무효화, 실제 `nodeDriver` 변경 이벤트로 `v_agenda` 구독 갱신
- **4단계 Neon 코드 리뷰 보완(12-18)**:
  - `App.tsx`: `eventsScopeKey === GUEST_SCOPE`일 때 `periods`/`programs`/`myNames`를 제외해 비밀번호 거부 등으로 화면에 남은 개인 학사·비교과가 게스트 DB(`hs_app_guest.db`)로 유출되지 않도록 차단(D2), 로그아웃·타 계정 전환 시 `setEventsDbReadyKey(null)` 초기화 및 `getLiveStore().clearAccount(acc)`로 삭제된 계정 캐시 잔류 차단
  - `liveStore.ts`·`useLive.ts`: `clearAccount(account)` 메서드 추가, 빈 `tables` 배열 처리(`tablesKey ? tablesKey.split(',') : []`)
  - `eventShadow.ts`·`events.ts`: `lastWritten.set`을 `runSync` 성공 직후로 이동(중단·실패 시 직전 성공 메모 보호), 비교과 `startsAt` 계산 시 `i.program?.applyStart` 우선 참조

### 남은 확인

- 에뮬레이터에서 실제 동기화 뒤 오늘·일정 화면이 DB 경로로 같은 결과를 보이는지(이번엔 Node 패리티 테스트와 `tsc`·빌드만)
- 알림 예약·위젯·`DeadlineReminders`(Java `parseDeadlineMs`)는 아직 `syncNativeReminders` 목록을 쓴다. `v_agenda` 직접 읽기는 6단계
- 할 일(`rc_todo`) 화면 전환은 아직 아님(4단계 범위는 학교 일정)

## 8. 5단계에서 만든 것

학교 공지(홈페이지 게시판)·학사·학생 정보 **그림자 쓰기**와 로그인할 때 게스트 → 계정 import. 화면은 8단계 전까지 계속 `AppStateData`(`homepage`·`academicData`·`profile`)를 읽는다(학교 공지 화면의 DB 전환은 이번 범위가 아님, 사용자 결정 12-18). DB를 쓸 수 없으면 실패를 삼키고(`debugLog('db', …)`에 오류 이름만) 기존 동작 그대로다.

- `src/db/repos/school.ts`
  - `schoolWriteInput(homepage)`: `homepage.notices` → `rc_school_notice` 행(`no`·`no_num`(숫자 글 번호만, 아니면 NULL)·`title`·`author`·`posted_on`=`dateStr`·`seen_on`=`seenDate`·`pinned`·`url`·`raw_json`=`{ord, extUrl?, period?}`), `lastSeenArtclNo`·`readBaseline` → `lg_school_baseline`. 같은 출처에 같은 글 번호가 두 번 오면(고정 공지가 일반 목록에도) 처음 것만. **공지 목록이 하나도 없으면 null → 쓰지 않음**(받기 전에 이전 행을 쓸어내지 않게)
  - `writeSchoolNotices`: 공지는 upsert 뒤 `sweepScope('school_notices')`(화면 목록이 기준). 기준 번호는 `baseline_no` = 화면 값(화면에서 빠진 출처는 NULL: 출처를 끄면 기준을 지우는 `dropUnfollowed`와 같음), `last_seen_no` = `CASE`로 **MAX로만** 올림(high-water mark). `worker_notified_no`는 쓰지 않는다(6~7단계 워커 전용)
  - 읽기: `readSchoolSnapshot`(`ord`로 목록 순서 복원), `newSchoolNotices`(`no_num > last_seen_no`, `last_seen_no > 0`일 때만 = `findNewNotices`), `SCHOOL_TABLES`
  - `writeGuestImport`: 게스트 행을 `INSERT OR IGNORE`(계정 DB 행 우선, `sync_gen 0`이라 뒤이은 화면 값 쓰기에서 화면에 없는 글은 쓸려 나감), `baseline_no = COALESCE(계정, 게스트)`, `last_seen_no` = 큰 값. 멱등
- `src/db/repos/academic.ts`: `AcademicData` 키 하나 = `rc_academic` 한 행(`dataset` = 키 이름, 값 JSON). **값이 `undefined`인 키는 쓰지 않아** 조회에 실패한 하위 항목은 이전 값이 남는다(화면 저장 규칙과 같음). `rc_profile`(id 1)은 `profile`이 있을 때만. `readAcademicSnapshot`
- `src/sync/schoolShadow.ts`
  - `shadowWriteSchoolNotices(userId, homepage, {importFromGuest})`: 로그인(아이디+비밀번호)이면 계정 DB, 아니면 게스트 DB(공개 정보). `importFromGuest`면 `(계정, 'school_notices')` 줄의 **같은 `runSync` 콜백 안에서** 게스트 DB를 읽어 import한 뒤 화면 값을 쓴다(같은 batch: import 행은 `sync_gen 0`이라 화면에 없는 게스트 글은 바로 쓸려 나감). 게스트 읽기를 줄 밖에서 하면 먼저 부른 import가 뒤에 부른 최신 화면 값 쓰기를 늦게 덮어쓸 수 있어서다
  - `shadowWriteAcademic`: **계정 DB에만**, 게스트면 `skipped: 'guest'`(비밀번호 거부 등으로 화면에 남은 개인 학사가 `hs_app_guest.db`로 가지 않게)
  - `importGuestSchoolData`: 위와 같은 줄·콜백 안에서 게스트 DB 읽기 → import(비었으면 batch 없이 끝). 가드는 호출 즉시(첫 `await` 전) 잡은 `shadowWriteGuard`를 끝까지 쓴다(게스트 DB를 읽는 사이 끝난 로그아웃 삭제를 놓치지 않게)
  - eventShadow와 같은 memo: `(계정, 출처)`별로 마지막에 쓴 입력과 `sync_gen`이 같으면 batch를 보내지 않음
- `src/App.tsx`: `homepage.notices`·`lastSeenArtclNo`·`readBaseline`이 바뀌면 학교 공지 쓰기, `academicData`·`profile`이 바뀌면 학사 쓰기(게스트 대상이면 부르지 않음). 대상·세대 가드는 4단계 `eventsWriteUser`/`eventsWriteGuard`를 같이 쓴다. `onLogin`이 `guestImportKeyRef`에 새 계정 키를 남기면 그 계정의 첫 학교 공지 쓰기가 `importFromGuest`로 실행되고 비운다. 계정 전환(`changeAccount`)은 게스트에서 오는 것이 아니라 import하지 않는다(화면 `homepage`를 그대로 넘겨받아 쓰므로 결과는 같음)
- `sync_state.source`: `school_notices`(공지·import), `academic`(학사·프로필)
- 읽음(`us_read`·`us_read_from`)은 3단계 `carryPublicUserState`가 넘긴다. 이 단계 코드는 `us_*`를 쓰지 않는다(경계 검사 + `CacheTx` 거부)

### 테스트

`tests/test_school_academic.mjs`(`npm test`, 10개): K2Web fixture를 DB에 쓴 뒤 번호·제목·새 글이 `expected.json`·`findNewNotices`와 같음(카드형·처음 받는 출처 포함), 스냅샷 패리티(순서·`seenDate`·`extUrl`·`period`·고정·중복 번호, `isSchoolRead` 판정 일치), 다시 쓰기(쓸어내기·`last_seen_no` MAX·끈 출처 `baseline_no` NULL·`worker_notified_no` 보존·빈 목록 쓰지 않음), **로그인 전 소식 보기 → import → 로그인 뒤 읽음 판정 유지**(계정 값 우선·큰 `last_seen_no`·두 번 같음·게스트 DB 유지), memo, 학사 계정 전용·부분 실패 이전 값 유지·다른 계정에 없음, `us_*` 거부, 세대 가드·로그아웃 삭제 뒤(게스트 읽기 도중 삭제 시작 포함: 삭제가 그 줄을 기다리고 쓰기는 batch 직전에 멈춤) 파일 재생성 없음, Neon 리뷰 보완(import 순서 역전 없음·import만 해도 `written`·계정 행 우선·`worker_notified_no` 보존·NULL `last_seen` 보존·번호 없는 목록), DB 없음

### 1~4단계 독립 재검증 반영 (12-18, Claude Opus 위임 워커: Critical 0 · High 1 · Medium 1 · Low 3 · Nit 3)

- **H1/M1/L1 반영** `App.tsx`: `captureAuth()`(아이디·비밀번호·`authEpoch`를 잡아 두고 확인) 추가. `handleSyncAcademic`은 `syncAcademic` 응답 뒤와 `catch`에서, `refreshClassAttendance`·`refreshNonsubject`는 결과를 얹기 전에 확인해 다르면 버린다. 계정 전환 중 늦게 끝난 A의 학사 결과가 B의 화면·`rc_event`·(5단계) `rc_academic`에 섞이거나, 로그아웃 뒤 화면·`hs_lms_state`에 남거나, 이전 계정의 늦은 비밀번호 오류가 지금 계정을 로그아웃시키던 경로를 막음. 아이디만 비교하던 가드는 아이디 저장 로그아웃에서 통과하던 문제도 해결
- **N2·N3 반영**: 1.8 `useLive` 예시 시그니처, 2절 5단계 대상(`rc_event` → `rc_profile`), 1.3 게스트 → 계정 넘기기 서술
- **미반영(기록만, 6단계 전 검토)**
  - L2: 네이티브 `query`가 없는 계정 파일을 만들 수 있어 `deleteAccount` 뒤 남은 구독이 다시 읽으면 파일이 재생성될 수 있음(지금은 `eventsAccount = null`로 구독이 먼저 풀려 실제로는 안 생김). `LiveStore`가 삭제 중 계정을 다시 읽지 않게 하거나 네이티브 `query`가 파일을 만들지 않게
  - L3: `src/sync/**`가 `db.batch`로 `us_*`에 직접 쓰는 것을 막는 정적 규칙이 없음(지금 위반 없음). 경계 검사에 `src/sync/**`의 `.batch(`·`us_` 금지 규칙 추가
  - N1: `LiveStore.clearAccount`가 구독 중 항목도 지움(지금 App은 구독이 풀린 뒤에만 부름). 구독 중 항목은 무효화만

### 5단계 Neon 코드 리뷰 보완 (12-18, Gemini 4 Neon: Critical 0 · High 0 · Medium 1 · Low 5 · Nit 3 전부 반영)

- M1·L2 `schoolShadow.ts`: import의 게스트 DB 읽기를 학교 공지 줄의 `runSync` 콜백 안으로 옮기고 import + 화면 값 쓰기를 한 batch로(`writeSchoolLane`). import만 한 경우도 `written: true`
- L1 `school.ts`: 목록은 있는데 쓸 글이 없으면(번호가 모두 빈 비정상 목록) `null` → 쓸어내지 않음
- L3 `App.tsx`: `guestImportKeyRef`는 계정 대상 첫 실행에서 일치 여부와 관계없이 비움(남은 값이 나중의 비-게스트 로그인에서 소비되지 않게)
- L4 `App.tsx`: `handleSyncAcademic`(`syncAcademic` 직전)·`refreshClassAttendance`·`refreshNonsubject`(요청 직전)에서도 `captureAuth` 확인 → 전환 뒤 이전 계정 비밀번호로 SSO 로그인하지 않음
- L5 테스트 1건 추가, N1 `noticeNoNum` 주석 정정, N2 `academicSyncCountRef`로 버려진 이전 동기화가 새 동기화 진행 표시를 끄지 않게, N3 `academic.ts` JSON 방어(직렬화 불가 값·배열 프로필)

### 남은 확인

- 에뮬레이터에서 로그인 전 소식 보기 → 로그인 → DB 행·읽음 표시 확인(이번엔 Node 테스트와 `tsc`·빌드만)
- 학교 공지·학사 화면을 DB에서 읽는 전환은 8단계(또는 화면 전환 단계)에서. `lg_school_baseline`의 워커 쪽(`worker_notified_no`, `SchoolNoticeChecker`)은 6~7단계
