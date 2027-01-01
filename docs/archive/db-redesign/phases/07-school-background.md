# 7단계 구현 기록 (백그라운드 학교 새 글 · D3 · `lg_school_baseline`)

> 상위 목차: [`docs/db-redesign.md`](../../../db-redesign.md)

## 10. 7단계에서 만든 것

확정 결정 D3(`도서관(서울)`만 백그라운드 확인에서 제외, 나머지 비-K2Web 6개 유지)을 적용하고, 백그라운드 학교 새 글 확인(`SchoolNoticeChecker`)을 계정 DB의 `lg_school_baseline` + `lg_notification_log`로 이전했다. 스키마 변경은 없다(`001_init.sql` 그대로).

### D3 출처 필터 (TS · Java 이중 방어)

- `src/data/schoolSources.ts`: `SchoolSource.backgroundCheck?: boolean` 추가, `lib/academic`(`도서관(서울)`)에만 `backgroundCheck: false`. `isBackgroundCheckable`·`backgroundCheckSources` 헬퍼 추가. 포그라운드 `followedSources`(`소식 > 학교` 조회·알림)는 그대로 유지
- `src/components/NotificationSettingsView.tsx`: `도서관(서울)` 항목에 `"앱을 열 때만 확인해요"` 안내 표시
- `src/services/backgroundSync.ts` · `src/App.tsx`: `syncSchoolAlerts`가 `backgroundCheckSources`만 전달하고, 의존성에 `schoolAlertAccountKey`를 넣어 로그아웃→재로그인·계정전환 뒤에도 출처 목록을 다시 넘긴다
- `SchoolNoticeChecker.java`: `EXCLUDED_SOURCE_ID = "lib/academic"` + `isBackgroundSupported`·`filterSupportedSources`로 `configure`·`run`·`fetch` 3단 차단 (v1.x 업데이트 직후 앱 미실행 상태에서도 `lib/academic` 요청 차단)

### `lg_school_baseline` + `lg_notification_log` 공유

- **워커 기준 번호**: `LedgerDb.readEffectiveSchoolBaseline`이 `last_seen_no`·`worker_notified_no`를 읽어 Java에서 `Math.max(lastSeenNo, workerNotifiedNo)` 계산 (SQLite 스칼라 `MAX(a, NULL)` 함정 회피)
- **첫 기준 설정(시딩)**: `effectiveNo <= 0`이면 알림 없이 **`worker_notified_no`에만 기록**(`last_seen_no`·`baseline_no` 불변)
- **새 글 없음 보호**: `effectiveNo > 0`이고 새 글이 없으면 `worker_notified_no`를 덮어쓰지 않는다 (앱이 방금 새 글을 받아 `last_seen_no`를 올린 직후 포그라운드 알림을 보내기 전에 워커가 덮어써 알림을 삼키는 경합 차단)
- **원자적 중복 알림 차단**: TS(`src/db/repos/ledger.ts`·`src/services/ledgerStore.ts`·`src/hooks/useLmsSync.ts`)와 Java(`LedgerDb.java`·`SchoolNoticeChecker.java`) 모두 발송 키 `new:school_notice:<sourceId>:<no>`(`entity = 'school_notice'`)로 `lg_notification_log` 선점(`INSERT OR IGNORE`)에 성공한 글만 발송(3건 초과 묶음, `pushOn=false`면 선점·알림 없이 `worker_notified_no`만 갱신)
- **v1.x→v2 업데이트 · 로그아웃 · 계정 전환**:
  - `LedgerDb.importLegacySchoolOnce`(`meta` 키 `lg_worker_school_import_v1`): `PREF_LEGACY_SEEN_OWNER` 일치 시에만 `PREF_NOTIFIED`를 `worker_notified_no`로 1회 멱등 이전 (`PREF_SEEN`은 앱 자기 알림 차단 방지를 위해 이관 금지)
  - `activeAccount == null && !hasEverActivated`: v1.x 업데이트 직후 앱 미실행 레거시 폴백 유지(D3 필터 적용). 로그아웃(`hasEverActivated == true`)·DB 파일 부재 시 파일 생성 없이 즉시 건너뜀
  - `LedgerDb.setActiveAccount`·`BackgroundSyncPlugin.clearSession`·`SchoolNoticeChecker.clearPrefs`: 로그아웃·계정 전환 시 학교 공지 레거시 Prefs 정리

### 7단계 독립 교차 리뷰(Claude Opus 5.5) 보완 반영 (2026-12-21, Critical 0 · High 0 · Medium 1 · Low 5 · Nit 4)

- **M1** `SchoolNoticeChecker.java` · `LedgerDb.java` · `backgroundSync.ts`: 비-기본 출처를 껐다가 다시 켤 때 DB의 high-water mark `last_seen_no`는 보존하면서 옛 글 알림 폭탄을 막기 위해 `PREF_RESEED_IDS` + `computeNextReseedIds` 도입. 이전 `PREF_SOURCES`에 없고 `appSeen`도 없는 출처는 재시딩 대상으로 표시해 워커가 알림 없이 `worker_notified_no`만 올리고 제거(앱이 새 번호를 넘겨도 제거)
- **L1** `SchoolNoticeChecker.java` · `LedgerDb.java`: `PREF_APP_SEEN`에 앱이 넘긴 기준 번호를 별도 보관. 재시딩 대상이 아닌데 DB 행이 아직 없는 찰나(그림자 쓰기 직전·손상 DB 재생성 등)에는 `appSeenFallback`을 대체 기준으로 사용해 워커 시딩이 앱 새 글 알림을 삼키는 경로 차단
- **L3** `SchoolNoticeChecker.java`: `lg_notification_log` 선점 루프 도중 DB 예외가 나면 앞서 선점 성공한 알림을 먼저 발송한 뒤 예외를 전파(선점만 되고 영구 누락되는 문제 차단, `pending`은 미갱신)
- **L4** `SchoolNoticeChecker.java`: `runLegacy` 알림 발송·저장 직전에 `LedgerDb.hasEverActivated(context)`를 재확인해, 레거시 조회 중 앱이 처음 계정을 활성화했을 때 중복 알림 차단
- **L5** `SchoolNoticeChecker.java`: `configure` 첫머리에서 활성 계정이 있으면 `importLegacySchoolOnce`를 먼저 호출(활성 계정 없으면 `PREF_NOTIFIED` 원본 유지)해 `lib/academic` 레거시 번호가 이관 전 지워지는 문제 차단
- **N1 · N4** `useLmsSync.ts` 네이티브에서는 `getBackgroundSchoolSeen()` 1회 호출로 DB 조회·1회 이관을 함께 처리(웹 환경에서만 TS `loadWorkerSchoolNotified` 사용), `SchoolNoticeChecker.run` 예외 로그를 `check error`로 정정
- **기록 · 8단계 이월**:
  - **L2(의도된 계정 격리)**: 계정 전환(A→B) 시 A DB의 `worker_notified_no`를 B로 복제하지 않아, A에서 워커가 알린 직후 앱이 2시간 주기 전 B로 바꾸면 B에서 같은 글이 1회 알림될 수 있음(D2 계정 DB 격리 우선)
  - **N2 · N3**: `SchoolNoticeChecker` 알림 채널 설명의 종합 앱 문구 정비(D4) 및 시간 상한 초과 시 라운드로빈 검토는 8단계에서 처리

### 테스트

- `tests/test_school_background.mjs`(`npm test`, 6개): D3 출처 필터(TS↔Java 일치·포그라운드 `lib/academic` 유지), `schoolNoticeNotifKey`, `lg_school_baseline` 첫 시딩·`MAX(last_seen_no, worker_notified_no)`·앱 쓰기 공존, `lg_notification_log` 앱↔워커 동시 선점 차단, `ledgerStore` 게스트/로그아웃/오류 폴백, `importLegacySchool` SQL 상수·순서·멱등 검증
- JUnit `SchoolNoticeCheckerTest`(9개) · `LedgerDbTest`(10개): D3 필터, 첫 시딩, `MAX` 기준·새 글 없음 미갱신, 선점 중복 차단·`pushOn=false`, 계정 변경/출처 꺼짐 중단, 오류·시간 상한, M1 재시딩, L1 `appSeenFallback`, L3 선점 도중 예외 발송 보장
- `LocalDbInstrumentedTest`: `schoolBackgroundBaselineAndDedupe` 1건 추가(실 SQLite 기준·시딩·선점 검증)

### 남은 확인

- 에뮬레이터(API 26·36): `LocalDbInstrumentedTest.schoolBackgroundBaselineAndDedupe` 실행, 껐다 켠 출처 재시딩 및 백그라운드→앱 실행 중복 알림 0건 확인
- 8단계: `SchoolNoticeChecker` 알림 채널 설명 D4 문구 정비(N2), 레거시 `PREF_SEEN`/`PREF_NOTIFIED`/`runLegacy` 정리 여부 결정
