# DB·데이터 계층 아키텍처 (1절 · 확정 결정)

> 상위 목차: [`docs/db-redesign.md`](../db-redesign.md)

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
| `deleteAccount` | `{ account }` | `{ deleted: boolean }` | 그 계정 파일(`.db`·`-wal`·`-shm`·`-journal`)을 닫고 지운다. 게스트는 지우지 않는다. 끝나면 `tables: ['*']`, `deleted: true` 변경 |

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
