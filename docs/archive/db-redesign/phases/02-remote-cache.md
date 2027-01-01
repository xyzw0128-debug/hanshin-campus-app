# 2단계 구현 기록 (원격 캐시 1차 · LMS)

> 상위 목차: [`docs/db-redesign.md`](../../../db-redesign.md)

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
