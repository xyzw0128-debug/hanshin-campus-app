# 8단계 구현 기록 (정리 · `hs_lms_state` 제거 · `v2.0.0` 종합 앱 전환)

> 상위 목차: [`docs/db-redesign.md`](../../../db-redesign.md)

## 11. 8단계에서 만든 것

화면 데이터 저장소(`hs_lms_state` 덩어리 JSON)를 제거하고 계정별 SQLite(`001_init.sql` 스키마 변경 없음)를 유일한 정본으로 전환했다. 동시에 `minSdk 26` 레거시 분기·미사용 코드를 정리하고, 확정 결정 D4에 따라 **`v2.0.0` 한신대 앱**으로 전환했다.

### `hs_lms_state` 제거 및 SQLite 단일 정본 전환

- **1회 무손실 이관 후 삭제** (`src/services/appStateDb.ts` · `src/services/storage.ts`):
  - `saveAppState`·`loadAppState`를 제거하고 1회 이관 전용 `readLegacyAppState`·`removeLegacyAppState`만 남겼다.
  - `migrateLegacyStateIfNeeded`: `us_*`(읽음·일정 알림) → `lg_*`(장부·기준) → `rc_*`(LMS·학사·프로필·학교 공지·일정) 전 단계가 성공했을 때만 `hs_lms_state`를 삭제한다. 중간 실패 시 원본을 보존해 다음 실행에서 멱등 재시도한다.
  - 로그인 전(게스트) 부팅에서 개인 데이터가 남아 있으면(예: v1.x 비밀번호 거부 상태) 공개 값만 게스트 DB로 옮기고 `hs_lms_state`를 보존(`keptPrivate: true`)해 같은 계정 재로그인 시 이관한다. 타 계정 로그인(`privateOwner: false`)·명시적 로그아웃(`handleLogout`)에서는 즉시 삭제해 교차 유출을 막는다.
- **DB 정본 로드** (`loadAppStateFromDb`, `src/App.tsx`, `src/hooks/useLmsSync.ts`):
  - 앱 시작·로그인·계정 전환 시 `rc_*` + `us_*` + `lg_seen`(`eroom_program`·`hs_period`) + `sync_state`를 `Promise.all`로 병렬 조회해 `AppStateData`를 조립한다.
  - `src/sync/lmsShadow.ts` `seedLmsFromState`: 비어 있는 테이블에만 v1.x 캐시를 채우고, 워커가 먼저 채운 `rc_todo` 등은 덮어쓰지 않는다.
  - `src/db/repos/remoteCache.ts` `readLmsSnapshot`: 워커(`WorkerTodoSql`)가 삽입(`raw_json = NULL`)하거나 제출 완료·마감 연장·진도 변경한 `rc_todo` 행을 정규 열 우선으로 병합 복원한다(`src/utils/lmsSort.ts`로 동기화 직후와 같은 정렬 유지).
  - `src/db/repos/events.ts` · `src/db/repos/school.ts`: `rc_event`(`src_kind = 'hp_schedule'`)의 `meta_json.schedules`(`ScheduleOrigin[]`)와 `sync_state('homepage_schedule', 'school_notices')`로 `HomepageData.schedules`·`scheduleFetchedAt`·`noticesFetchedAt`을 무손실 복원한다. 신청 기간만 바뀐 갱신은 `scheduleFetchedAt`을 올리지 않는다.

### 레거시 코드 · SDK 분기 · CSP 정리

- **Android `minSdk 26`(D1) 불필요한 분기 제거**: `AppShellPlugin`·`BackgroundSyncWorker`·`DeadlineReminders`·`DeadlineWidgetProvider`·`DebugLog`의 `SDK_INT >= M/O` 분기를 정리하고 `PendingIntent.FLAG_IMMUTABLE` 및 `NetworkCapabilities`를 직접 사용한다(`S`/`TIRAMISU` 분기는 유지).
- **`SchoolNoticeChecker.java` 레거시 경로 제거**: `v1.4.0`에 없던 `runLegacy`·`saveLegacy`를 제거해 활성 계정 DB가 없으면 조용히 반환한다(Opus 7단계 L4 해소). `configure`는 `PREF_APP_SEEN`·`PREF_RESEED_IDS`·DB만 사용한다.
- **워커 이중 기록 제거 · v1.4.0 호환 유지**: `BackgroundSyncPlugin`의 `getSeenItems`/`markItemsSeen`과 워커의 `PREF_SEEN_ITEM_IDS` 이중 쓰기를 제거했다. 대신 `BackgroundSyncPlugin.setActiveAccount`에서 `LedgerDb.importLegacyWorkerSeenOnce`·`importLegacySchoolOnce`를 호출하고 `DeadlineReminders` `KEY_LEGACY_ITEMS` 폴백을 유지해 `v1.4.0 → v2.0.0` 업데이트 시 중복 알림 0건과 첫 실행 전 알람·위젯 호환을 보장한다.
- **`index.html` CSP**: 0단계에서 제거한 `https://generativelanguage.googleapis.com` 삭제.

### D4 `v2.0.0` 한신대 종합 앱 전환

- **식별자 고정**: `applicationId`(`kr.ac.hs.lmsnotifier`), Java 패키지, 서명 키스토어(`hs-lms.keystore`), 알림 채널 ID(`lms_background_sync`, `lms_deadline`, `lms_sync_status`) 변경 없음.
- **버전 · 표시명 · 저장소**:
  - 버전: `package.json` `2.0.0`, `android/app/build.gradle` `versionCode 12` / `versionName "2.0.0"`.
  - 앱 표시명: **`한신대 앱`** (`strings.xml`, `capacitor.config.ts`, `index.html`), 시험판 `한신대 앱 시험판` (`trial/res/values/strings.xml`, `scripts/build-trial.sh`).
  - 종합 앱 문구 정비: 캘린더 설명(`appShell.ts`), 디버그 로그(`debugLog.ts`·`BackgroundSyncPlugin.java`), 디스코드 테스트(`SettingsView.tsx`), 알림 채널명·설명(`BackgroundSyncWorker.java`·`SchoolNoticeChecker.java`, Opus N2), 위젯 안내(`widget.xml`).
  - GitHub 저장소: `xyzw0128-debug/hanshin-campus-app`으로 리네임 완료 + `src/services/updateCheck.ts` 반영(릴리스 API `v1.4.0` 응답 확인) + `v1.4.0`(`390f0ef`) 기준 `legacy/v1-lms` 태그 동결·푸시.

### 1차 리뷰(Neon) + 독립 교차 리뷰(Gemini Carbon) 보완 반영 (2026-12-21)

- **Neon 1차 리뷰**:
  - `App.tsx` `withPublicState`: `earlierDay`로 더 이른 `schoolReadFrom`을 유지해 게스트 기본값(오늘)이 계정의 과거 읽음 기준일을 덮어쓰지 않도록 보강.
  - `App.tsx` `onLogin`: `await restoreStateFromDb` 직후 `authEpochRef.current !== loginEpoch` 재확인 추가.
  - `BackgroundSyncWorker.CHANNEL_NAME`(`"한신대 앱 알림"`) 및 `trial/res/values/strings.xml`(`"한신대 앱 시험판"`) 통일.
- **Carbon 독립 교차 리뷰 (Critical 0 · High 1 · Medium 3 · Low 2 · Nit 2 — 기능 영향 전건 반영)**:
  - **H1** `appStateDb.ts` `mergeHomepage`: `notices`·`schedules`를 출처·연도별로 병합(한쪽에만 있는 추가 출처·연도 보존)하고 `readBaseline`은 계정 값(`a`)을 우선 보존(`writeGuestImport`의 `COALESCE`와 일치).
  - **M1** `App.tsx`: `dbLoadFailedKeyRef` 보호 가드를 `shadowWriteSchoolNotices`(미소비 `guestImportKeyRef` 포함)와 `shadowWriteAcademic`에도 확장해 부팅 DB 읽기 실패 시 불완전한 화면 상태가 기존 캐시·`baseline_no`를 덮어쓰지 못하게 차단.
  - **M2** `BackgroundSyncPlugin.java` · `App.tsx`: `setActiveAccount`에서 `importLegacySchoolOnce`도 함께 호출(비밀번호 거부 경로 보호). 비로그인 부팅 시 `keptLegacyPrivateRef`가 참이면 `activateNativeAccount()`를 건너뛰어 `v1.4.0` 워커 이력을 보존하고, 타 계정 로그인(`switchingUser`) 때는 `clearLmsSession()`을 먼저 호출해 교차 오염 차단.
  - **M3** `tests/test_state_migration.mjs`: `hp_schedule_ev2026_1`(`v_agenda` `alert_on = 1` 조인 검증)·`24_5000`/`lib/notice_4996` 실제 키 규약 수정, `mergeHomepage` 출처·연도·`readBaseline` 보존 테스트 및 워커 강의 `SQL_COMPLETE` 복원 테스트 추가.
  - **L1** `remoteCache.ts` `lectureFromTodoRow`: `isAttended === true`면 `progressPercent = Math.max(100, rawProgress)`로 보정.
  - **L2** `useLmsSync.ts`: 백그라운드 동기화가 꺼져 있으면 포그라운드 `recordSeen`이 `lg_seeded_*`를 다시 세팅하지 않도록 보강.
  - **N1** `scripts/build-trial.sh`·`widget.xml` 문구 종합 앱 기준으로 정비. (N2: 네이티브 레거시 Prefs 즉시 삭제는 `meta` 멱등 마커·로그아웃 정리 및 `LocalDbInstrumentedTest` 호환상 유지)

### 테스트 및 실측

- `tests/test_state_migration.mjs`(`npm test`, 17개): v1.x 전체 이관·무손실·멱등·매 쓰기 실패 복구·게스트/개인 경계·타 계정 차단·워커 `WorkerTodoSql` 복원(강의 `SQL_COMPLETE` 포함)·`homepage.schedules` 및 쿨다운 복원·`mergeHomepage`·중복 알림 0건·성능/크기 실측.
- **실측 (Windows PC, Node `node:sqlite`, 합성 데이터: 과목 7·할 일 30·공지 40·학교 공지 60·학사일정 40·학사 데이터)**:
  - v1.x 1회 이관: **`54.6ms`**
  - 시작 로드(20회 중앙값): 새 연결 **`2.9ms`**(최대 `4.9ms`), 열린 연결 **`0.9ms`**
  - DB 파일 크기: **`409,600 bytes` (`400 KB`)** (구 `hs_lms_state` JSON `116,429 bytes` / `114 KB`)
- 오프라인 전체 검증 통과: `npm run build`(`501.79 kB`, gzip `160.98 kB`, `dist/` `node:sqlite` 0건) · `npm test`(14개 스크립트 전부 통과, SQL 방언·import 경계 포함) · `npx cap sync android` · `gradlew :app:testDebugUnitTest --rerun`(40/40) · `:app:compileDebugAndroidTestJavaWithJavac`.

### 남은 확인 (에뮬레이터 · 실기기)

- `v1.4.0` APK([GitHub Release `v1.4.0`](https://github.com/xyzw0128-debug/hanshin-campus-app/releases/tag/v1.4.0)) 설치본 위에 `v2.0.0` 덮어쓰기 업데이트 설치 → 읽음·알림 이력 유지, 중복 알림 0건, 실제 기기 시작 시간("화면 상태 읽기" 디버그 로그) 및 DB 크기 확인.
