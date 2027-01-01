---
paths:
  - "android/**"
  - "src/services/backgroundSync.ts"
  - "src/services/appShell.ts"
  - "src/services/appUpdate.ts"
  - "src/services/lmsScraper.ts"
  - "package.json"
---

# Android / Java 네이티브 규칙

- `android/app/src/main/java/kr/ac/hs/lmsnotifier/` — 네이티브 플러그인
  - `BackgroundSyncWorker.java` — WorkManager 백그라운드 동기화. `doTodoList.dunet` 파싱은 **`TodoListParser.java`에 Java로 따로 구현**. 진행 중 목록(`proceedable`)으로 새 과제·강의, 완료 목록(`complete`)으로 새 과목 공지와 제출 완료를 확인
  - `DeadlineReminders.java` — 마감 하루 전·3시간 전 알림(AlarmManager). 활성 계정 DB의 `v_agenda`를 직접 읽음(앱·워커가 DB에 쓴 뒤 `reschedule`). `BootReceiver`가 재부팅 뒤 다시 예약, `DeadlineWidgetProvider`(홈 화면 위젯)가 같은 목록을 보여 줌
  - `TimetableWidget.java`(`TimetableSmallWidget`·`TimetableLargeWidget`) — 홈 화면 시간표 위젯. 앱이 넘긴 28일치 날짜별 수업(`src/utils/widgetTimetable.ts`)만 그리고 학기·연강은 Java에서 판단하지 않음. 계정 해시가 활성 계정과 다르면 쓰지 않음. 위젯 클래스 이름을 바꾸면 이미 놓은 위젯이 사라지므로 바꾸지 말 것
  - `LedgerDb.java` — 앱과 함께 쓰는 알림 장부 `lg_*`(TS `src/db/repos/ledger.ts`와 같은 키). `WorkerTodoSql.java` — 워커의 `rc_todo` 부분 갱신 문장. 두 파일의 `SQL_*` 상수는 `tests/test_ledger.mjs`가 꺼내 검사하므로 문자열 리터럴을 `+`로만 이을 것. 온라인 강의는 `lms_lecture`로 워커만 기록(앱이 받는 `all`에는 안 열린 강의가 섞여 있어 앱이 적으면 열렸을 때 알림이 빠짐). 워커·알람·위젯은 `queryIfExists`·`batchIfExists`만 써서 로그아웃으로 지운 파일을 되살리지 않음
  - `MainActivity.java`, `AppShellPlugin.java` — 뒤로가기(웹 화면이 알려 준 상태로 판단), 알림을 눌러 연 화면 전달
  - `NativeAppLauncherPlugin.java` — 다른 캠퍼스 앱 실행
  - `AppUpdater.java`, `AppUpdatePlugin.java`, `UpdateInstallReceiver.java` — 앱 안 업데이트: GitHub 릴리스 APK를 받아 크기·SHA-256을 확인하고 `PackageInstaller`로 설치. 워커가 12시간에 한 번 새 버전을 확인해 버전마다 한 번 알림(`app_update` 채널)
    - 릴리스에는 서명 APK를 **하나만** 올리고 태그는 `v<versionName>`으로 할 것(첫 `.apk`를 받고, 완료 알림은 태그와 `versionName`이 같아야 나옴). `versionCode`가 더 크지 않으면 설치하지 않음
    - 확인 창 없는 설치는 `targetSdk` 조건이 있음(Android 16은 34, 17은 35 이상). 조건이 안 되거나 Android 11 이하면 시스템 확인 창이 뜸
    - Play 스토어 정책은 스토어 밖 자체 업데이트를 금지하므로, Play용 빌드에서는 이 기능과 설치 권한 2개를 빼야 함
- **TS/Java 이중 구현**: LMS todo 목록 파싱(`lmsScraper.ts`의 `getTodoList`)을 바꾸면 `TodoListParser.java`(백그라운드 워커용)도 같이 맞춰야 함. 항목 ID가 다르면 중복 알림이 가므로 `npm test`의 Test 38이 두 파서의 ID·마감 시각 일치를 HAR로 검증함(JDK 필요). 마감 알림 판정·장부 키(`DeadlineRemindersTest`·`LedgerDbTest`)는 `cd android && ./gradlew testDebugUnitTest`로 검증. 플러그인 메서드를 추가하거나 바꾸면 `@PluginMethod`와 `registerPlugin` 인터페이스를 함께 수정. 밀리초 시각 같은 큰 숫자는 JSON에서 Long으로 와서 `call.getDouble`/`getInt`로 읽히지 않으므로 `call.getData().optLong(...)`을 쓸 것.
- **네이티브에서 `HttpURLConnection`에 Cookie 헤더를 직접 넣지 말 것**(앱 프로세스가 떠 있을 때): Capacitor가 전역 `CookieHandler`를 등록해 두어 CookieManager 쿠키가 자동으로 한 줄 더 붙고, 두 줄이 되면 LMS가 모든 요청을 "잘못된 경로입니다"(HTTP 500)로 거부함. 워커는 핸들러가 없을 때(앱이 꺼진 프로세스)만 직접 넣음.
- **버전 동기화**: 버전을 올릴 때는 `package.json`의 `version`과 `android/app/build.gradle`의 `versionCode`/`versionName`을 함께 수정. `src/data/whatsNew.ts`에도 그 버전의 바뀐 점을 적을 것(없으면 `npm test` 실패).
