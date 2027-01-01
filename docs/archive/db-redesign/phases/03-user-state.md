# 3단계 구현 기록 (사용자 상태 us_*)

> 상위 목차: [`docs/db-redesign.md`](../../../db-redesign.md)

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
