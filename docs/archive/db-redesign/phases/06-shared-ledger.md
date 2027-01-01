# 6단계 구현 기록 (공용 장부 · 네이티브 DB 직접 조회)

> 상위 목차: [`docs/db-redesign.md`](../../../db-redesign.md)

## 9. 6단계에서 만든 것

앱과 백그라운드(워커·마감 알람·위젯)가 같은 계정 DB를 직접 읽고 쓴다. `syncNativeReminders`(앱이 마감 목록을 JSON으로 넘기던 다리)와 `hs_lms_reminders`의 `items` 저장소는 없앴다. 화면은 8단계 전까지 계속 `AppStateData`를 읽고, `seenItemKeys`·`seenProgramIds`·`notifiedPeriodIds`·워커의 `seen_item_ids`는 DB를 못 쓸 때의 대비책으로 함께 남긴다.

### 활성 계정

- Java가 아는 것은 `hs_lms_background_sync`의 `active_account_hash`(64자리 해시)뿐이다. 아이디 원문은 넘기지도 저장하지도 않는다. 게스트는 활성 계정이 될 수 없다
- `BackgroundSync.setActiveAccount({account})`: 앱 시작·로그인·계정 전환·비밀번호 거부(null)·로그아웃(null)에서 부른다. 로그아웃은 해제(알람 취소)가 끝난 뒤 계정 파일을 지운다(`shadowDeleteAccountOnLogout`의 `beforeDelete`)
- `BackgroundSync.refreshReminders({enabled, dayBefore, threeHours, checkedAt?})`: 설정만 넘긴다. 목록은 Java가 `v_agenda`에서 읽으므로 **DB 쓰기가 끝난 뒤에** 부른다(`shadowWriteLmsSync`·`shadowWriteEvents`·`shadowUpdateEventAlerts`·`persistScheduleAlertOverride` 다음)

### 장부 규약 (TS `src/db/repos/ledger.ts` ↔ Java `LedgerDb.java`)

| 대상 | 키 | 비고 |
| --- | --- | --- |
| `lg_seen` | `kind` = `lms_todo`(과제·퀴즈)·`lms_lecture`(열린 강의, **워커만 씀**)·`lms_notice`·`eroom_program`·`hs_period`, `item_key` = 화면 항목 id | 180일 동안 다시 보지 못한 행 정리 |
| `lg_sent_reminder` | `${src_kind}:${src_id}:${d1\|h3}:${due_at}` | 마감이 연장되면 새 키 → 다시 알림. 60일 정리(마감이 남은 행은 유지) |
| `lg_notification_log` | 새 항목 `new:<kind>:<id>`, 마감 `remind:<reminder_key>` | `sent_by` = `app`·`worker`. 60일 정리 |
| `lg_school_baseline.worker_notified_no` | `source_id` | 읽기·쓰기 헬퍼만. `SchoolNoticeChecker` 전환은 7단계 |
| `meta` | `lg_seeded_<kind>` | 그 종류의 기준 목록을 기록했다는 표시. 없으면 워커의 첫 회차는 기록만 하고 알리지 않음 |
| `meta` | `lg_app_baseline_<kind>` | 앱이 LMS 목록을 온전히 받은 적이 있다는 표시(빈 목록 포함). 앱의 새 항목 판단용 (`newItemChecker`) |
| `meta` | `lg_legacy_import_v1`(앱), `lg_worker_seen_import_v1`(워커) | 옛 기록 1회 이전. 데이터와 표시를 batch 하나로 |

- **보내기 전에 선점**: `INSERT OR IGNORE`의 변경 행 수가 1인 쪽만 보낸다. 선점과 발송 사이에 프로세스가 죽으면 그 알림은 빠진다(두 번 보내는 것보다 낫다고 봄)
- 앱 쪽 연결은 `src/services/ledgerStore.ts`: 계정별 `#ledger` 줄에서 실행하고 직전에 로그인 세대를 확인한다. DB를 못 쓰면 막지 않고(모두 보냄) 기존 판단만으로 동작, 로그아웃·전환 뒤면 보내지 않는다
- 옛 `sentReminders`에는 마감 시각이 없어 `legacy:<id>:<시점>` 키로 기록만 남긴다. 업데이트 직후 같은 알림이 한 번 더 갈 수 있는 경우는 이미 울린 시점의 알람을 다시 예약하지 않으므로(지난 시각은 건너뜀) 생기지 않는다

### 워커·알람·위젯

- `BackgroundSyncWorker`: 활성 계정이나 그 파일이 없으면 LMS 확인을 건너뛴다. 응답을 받은 뒤 활성 계정이 바뀌었으면 버린다. `SchoolNoticeChecker` 호출은 그대로
- `WorkerTodoSql.java`: 할 일 목록 → `rc_todo` **행 단위** 부분 갱신. `sync_gen`을 올리지 않고 목록에 없는 행을 사라진 것으로 표시하지 않는다. `fetched_at`이 워커의 **요청 시각**보다 늦은 행은 건드리지 않는다. 과목 이름은 앱과 같은 규칙(`rc_course` 우선), 제목은 앱처럼 `[퀴즈]`·`[시험]` 머리말, 날짜·진도를 못 읽으면 이전 값 유지
- `DeadlineReminders.java`: `reschedule`이 `v_agenda`(`alert_on = 1 AND user_done = 0 AND due_at > 지금`)로 알람을 전부 다시 맞추고 위젯도 갱신한다. `fire`는 다시 조회해 목록에 없거나(제출·숨김·알림 끔) 마감이 지났거나 미뤄졌으면 알리지 않고, 두 장부를 선점한 뒤에만 알린다
- 위젯 확인 시각은 `checked_at`과 `sync_state('lms_todo').last_ok_at` 중 늦은 쪽
- `seedLmsTodoFromState`(앱): DB가 없던 버전에서 바로 올라와 할 일을 한 번도 동기화하지 않은 계정이면, 저장된 화면 목록을 먼저 `rc_todo`에 넣어 첫 동기화 전에도 알람·위젯이 비지 않게 한다

### 선행 보완

- **L2** `LocalDbHelper.exists`·`queryIfExists`·`batchIfExists`: 파일이 없으면 만들지 않는다. 계정 삭제 이벤트에 `deleted: true`(Java·node·web 드라이버) → `LiveStore`는 다시 읽지 않고 비우기만 한다
- **N1** `LiveStore.clearAccount`: 구독 중 항목은 지우지 않고 LOADING으로 되돌린 뒤 알린다
- **L3** `check_import_boundaries.mjs`: `src/sync/**`·`src/sources/**`의 `.batch(` 호출과 `us_*` DML을 위반으로 잡는다(주석 제외)
- **손상 백업** `CorruptDbBackup.java` + `BACKUP_ON_CORRUPTION`: 손상된 계정 DB를 지우지 않고 `*.corrupt.<epochMs>`로 옮긴다. 파일당 최신 2개, 로그아웃하면 백업도 지운다
- **CursorWindow 2MB** `src/db/sizeGuard.ts`: 한 칸 1.5MB(UTF-8). 공지 본문은 글자·태그 경계에서 잘라 저장, 학사 묶음·프로필은 그 값만 건너뛴다(이전 값 유지). 공지 목록 SQL에는 본문이 없다

### 6단계 교차 독립 리뷰(Gemini Carbon) 및 Neon 보완 반영 (2026-12-20, Critical 0 · High 3 · Medium 4 · Low 4 · Nit 2 전부 반영)

- **H1** `LedgerDb.java`·`DeadlineReminders.java`·`BackgroundSyncPlugin.java`·`App.tsx`: `changeAccount` 계정 전환 시 이전 계정의 워커 세션 쿠키·레거시 `seen_item_ids`·시딩 표식·과목 색(`KEY_COLORS`)을 초기화하고 `PREF_LEGACY_SEEN_OWNER`를 빈 값으로 영구 무효화(`clearSession`·로그아웃도 동일). `onLogin`·`changeAccount` 로그인 성공 직후 `await activateNativeAccount()` + `saveLmsSession()` 즉시 호출
- **H2** `useLmsSync.ts`·`lmsShadow.ts`·`cacheTx.ts`·`remoteCache.ts`: `fetchTodo()` 요청 직전 시각(`todoFetchedAt`)을 `lms_todo` `runSync` 시계로 전달(`sync_state.last_ok_at`은 단조 증가 유지). `writeLmsTodo` `UPDATE`와 `markGoneOutsideScope`에 `AND fetched_at <= ?` 가드 추가 + `submitted = CASE WHEN submitted = 1 THEN 1 ELSE ? END` 보존. `seedLmsTodoFromState`는 `rc_todo`에 이미 행이 있으면(`SELECT 1 FROM rc_todo LIMIT 1`) 덮어쓰지 않음
- **H3** `ledger.ts`·`App.tsx`: `importLegacyLedger`가 `st.assignments`·`st.lectures`(`todoIds`)·`st.notices`(`noticeIds`)도 함께 이관해 v1 `seenItemKeys`에 빠져 있던 온라인 강의 알림 폭탄 차단. 포털 공지(`PORTAL_LMS_*`)만 있거나 백그라운드 동기화가 꺼진 경우(`allowSeed: false`) `lg_seeded_*` 과잉 기록 차단
- **M1** `LocalDbHelper.java`·`CorruptDbBackup.java`: `batch` `finally`에서 `db.isOpen() && db.inTransaction()` 확인으로 닫힌 DB 예외 마스킹 방지. `.corrupt.<stamp>` 이동 뒤 `-wal`/`-shm`/`-journal` 이동 실패 시 삭제. 백업 소유 계정 해시 `.owner` 표식 + `pruneForOwner(dir, account)`로 앞 8자리 충돌 계정(`_2`) 백업 보호 및 백업만 삭제된 경우에도 `deleted: true` 발행
- **M2** `BackgroundSyncWorker.java`·`DeadlineReminders.java`·`useLmsSync.ts`·`App.tsx`: 워커 알림 발송·레거시 Prefs 갱신·`setCheckedAt`·`reschedule` 직전에 활성 계정 일치 재확인. TS `sendPushes`·`notifyNewWithLedger`도 `await claimNewItems` 직후 세대 가드 재확인
- **M3** `DeadlineReminders.java`·`DeadlineWidgetProvider.java`·`LedgerDb.java`: v1.x→v2 업데이트 직후 아직 앱을 한 번도 열지 않은 상태(`isLegacyPending`)에서는 `KEY_LEGACY_ITEMS`를 지우지 않고 첫 앱 실행(`setActiveAccount`) 전까지 레거시 알람 재예약·위젯 표시 폴백 유지
- **M4** `WorkerTodoSql.java`: `progress()`가 `%` 미검출 시 `null` 반환(`SQL_INSERT`는 강의 기본 0, `SQL_UPDATE`는 `NULL` 바인딩으로 `COALESCE(?, progress)` 보존)
- **L1** `sizeGuard.ts`·`remoteCache.ts`: `guardHtmlCell`은 실제 HTML 태그 시작(`/^<\/?[A-Za-z!]/`)일 때만 절단(평문 `"점수 < 60"` 오절단 방지), `attachments_json` 상한은 `MAX_ATTACHMENTS_BYTES`(256KB)로 분리해 단일 행 2MB 미만 보장
- **L2** `App.tsx`: `onLogin`·`changeAccount` `await activateNativeAccount()` 대기 + `shadowWriteEvents`·`shadowUpdateEventAlerts`·`persistScheduleAlertOverride` 완료 후 세대 가드 확인 뒤 `refreshRemindersFromDb()` 호출
- **L3** `vite.config.ts`·`webDriver.ts`: 개발 서버 `deleteAccount`가 `{ deleted, seq }`를 단일 왕복으로 반환해 `LiveStore.seqSeen` 건너뛰기 방지
- **L4** `tests/check_import_boundaries.mjs`: 문자 단위 주석 스캐너(정규식·문자열 보호) + 백틱 `import()` + 구조 분해 `{ batch }` + `DROP/ALTER TABLE us_*` 차단 보강
- **N1·N2** `useLmsSync.ts` `hasHistory`에 `ledgerSeen.size > 0` 반영, `DeadlineReminders.skipReason`에 `h3` 활성 시 마감 3시간 이내 지연 `d1` 중복 발화 차단(`"superseded by h3"`) 추가

### 테스트

- `tests/test_ledger.mjs`(`npm test`, 27개): Java 소스의 `SQL_*` 상수를 꺼내 TS 레포와 같은 DB에서 번갈아 실행(JVM에는 Android SQLite가 없어서). 앱·워커 중복 차단, 마감 연장, 옛 기록 이전(온라인 강의·포털 공지·`allowSeed` 포함), 워커 갱신과 앱 동기화 `todoFetchedAt`/`submitted` 경합, 마감 목록 조회, 로그아웃 순서, 크기 가드(평문 `<`·첨부 256KB)
- JUnit `LedgerDbTest`(9개)·`DeadlineRemindersTest`(7개)·`LocalDbUtilsTest`(11개): 키·매개변수 순서(`%` 없는 강의 포함)·발화 판정(`superseded by h3`)·손상 백업 및 충돌 계정 격리(`pruneForOwner`)
- `LocalDbInstrumentedTest`에 4개 추가(파일 되살리기 방지, 손상 백업, 장부·워커 갱신, 워커 선행 이전)
- `test_use_live.mjs`(L2·N1), `test_safety_checks.mjs`(L3·L4 자기 검증)

### 남은 확인

- 에뮬레이터(API 26·36): `LocalDbInstrumentedTest` 실행, 앱 종료 → 워커 → 앱 실행 시 중복 알림 없음, 실제 알람 발화·재부팅 뒤 재예약·위젯, 로그아웃 뒤 알람·파일 없음
- 업데이트한 뒤 앱을 한 번 열기 전에는 LMS 백그라운드 워커는 건너뛰고(활성 계정 미설정), 기존 마감 알람·위젯은 `KEY_LEGACY_ITEMS` 폴백으로 유지되다가 앱을 한 번 열면 DB 경로로 전환된다
- 워커가 고친 행의 `raw_json`은 옛 값(새 행은 NULL)이라 `readLmsSnapshot`에는 보이지 않는다. 8단계에서 화면을 옮길 때 정규 열을 읽을 것
- 머리말까지 깨져 열리지 않는 파일은 주인 확인에서 걸러져 `.corrupt`로 옮겨지지 않고 다음 번호 파일이 새로 만들어진다(1단계부터의 동작)
