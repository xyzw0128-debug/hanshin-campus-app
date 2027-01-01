# 4단계 구현 기록 (일정 물질화 · v_agenda · useLive)

> 상위 목차: [`docs/db-redesign.md`](../../../db-redesign.md)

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
