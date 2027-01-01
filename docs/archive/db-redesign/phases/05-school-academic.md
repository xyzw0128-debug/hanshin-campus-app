# 5단계 구현 기록 (학교 공지 · 학사 · 게스트 import)

> 상위 목차: [`docs/db-redesign.md`](../../../db-redesign.md)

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
- **6단계에서 반영(9절)**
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
