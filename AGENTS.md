# 한신대 앱 (구 한신대 LMS 알리미 · lms-notifier-app)

한신대학교 LMS(`lms.hs.ac.kr`), 종합정보시스템 HSCTIS(`hsctis.hs.ac.kr`), 학교 공지·학사일정·전자출결·이룸 등을 통합해 보여주고 알림을 보내는 Android 앱.
`v1.x`는 LMS 전용 알리미로 배포되었고, **`v2.0.0`부터 한신대 종합 앱**으로 전환했다. 저장소는 하나로 유지하고, `v1.x`는 `release/v1.4.1` 브랜치에서 `v1.4.1`까지 유지보수하며 `main`에 병합하지 않는다(`HANDOFF.md` D4).
Vite + React 18 + TypeScript + Tailwind 웹앱을 Capacitor 6으로 감싼 구조. UI 문구와 코드 주석은 한국어.

## 명령어

```bash
npm run dev            # Vite 개발 서버 (port 3000, /api/proxy 로 학교 서버 프록시)
npm run build          # tsc + vite build → dist/
npx cap sync android   # dist/ 를 android/app/src/main/assets/public 으로 복사
cd android && ./gradlew assembleRelease   # 서명된 APK (KEYSTORE_PASSWORD, KEY_PASSWORD 환경변수 필요)
npm run pack:zip       # 상위 폴더에 소스 zip 생성
```

릴리스 빌드 전체 흐름은 `/build-apk` 스킬 참고.

## 구조

- `src/services/` — 핵심 로직
  - `lmsAuth.ts`, `hsctisAuth.ts` — SSO(`sso2.hs.ac.kr`) OAuth 로그인 후 각 시스템 세션 확립
  - `lmsScraper.ts` — LMS HTML(`*.dunet`) 정규식 파싱
  - `hsctisScraper.ts`, `nexacroClient.ts` — HSCTIS 넥사크로 SSV 프로토콜 통신
  - `httpClient.ts` — 네이티브에선 `CapacitorHttp`, 웹(dev)에선 `/api/proxy` 경유
  - `storage.ts` — 비밀번호 등은 `@aparajita/capacitor-secure-storage`, 나머지는 Preferences
  - `backgroundSync.ts` — Java `BackgroundSync` 플러그인 브리지 (활성 계정 해시 `setActiveAccount`, 마감 알림 다시 예약 `refreshReminders` 포함. 목록은 넘기지 않고 Java가 계정 DB를 읽음)
  - `appShell.ts` — Java `AppShell` 플러그인 브리지: 뒤로가기 상태, 알림·위젯으로 연 화면, 배터리·알림 권한 설정, 캘린더 추가, 창 배경색(`setWindowTheme`)
  - `backNav.ts` — 안드로이드 뒤로가기: 열린 창(`useBackHandler`) → 이전 화면(`utils/navHistory.ts`) → 홈 → 두 번 눌러 종료. WebView history는 쓰지 않음
  - `updateCheck.ts`, `appUpdate.ts` — GitHub Releases 최신 버전 확인, 앱 안에서 받아 설치(Java `AppUpdatePlugin`·`AppUpdater`). 문구와 버튼은 `utils/updateView.ts`
- `src/components/`, `src/hooks/useLmsSync.ts` — UI와 동기화 상태
- `site/`, `promo/` — 소개 페이지와 홍보물. 앱 빌드와 무관
- `vite.config.ts` — 개발용 프록시 미들웨어. 쿠키를 도메인별로 저장해 브라우저에서도 SSO 흐름이 동작하게 함

아래 작업을 하기 전에는 해당 문서를 **반드시 먼저 읽을 것** (Claude Code는 규칙 파일을 자동으로 불러옴):

- `android/`·Java 코드, LMS 할 일 파싱, 버전 변경 → `.claude/rules/android.md`
- 테스트 실행·수정 → `.claude/rules/tests.md` (실제 계정으로 학교 서버에 접속하는 테스트가 있음)
- LMS·HSCTIS 엔드포인트, 로그인 흐름 → `.claude/skills/lms-protocol/SKILL.md`

## 주의사항

- **식별자 고정 (`v1 → v2` 업데이트 호환)**: 폴더명(`lms-notifier-app`), Android `applicationId`(`kr.ac.hs.lmsnotifier`), Java 패키지명, 서명 키스토어(`hs-lms.keystore`)는 기존 v1 설치자의 덮어쓰기 업데이트와 SQLite 데이터 이전을 유지하기 위해 **변경하지 않는다**. 새로 추가·수정하는 UI 문구와 문서는 LMS 전용이 아닌 **한신대 종합 앱** 기준으로 작성한다.
- **SSO 재로그인은 PC 세션을 끊는다**: `login()`은 `isSessionValid()`를 먼저 확인함. 로그인 호출을 늘리지 말 것.
- **비밀 정보**: `.env`, `android/app/hs-lms.keystore`는 읽거나 수정하지 않음(hook과 deny 규칙으로 막혀 있음). 키스토어를 잃거나 망가뜨리면 기존 설치본에 업데이트를 배포할 수 없음.
- 로그나 디버그 출력에 학번·비밀번호·쿠키가 들어가면 `debugLog.ts`의 `redactSensitive`를 거칠 것. 세션을 구분해야 하면 값 대신 `DebugLog.sessionTag`(해시 앞 6자리)를 남김.
- `tsconfig`는 `strict: false`. 린터·포매터는 없고, `.ts/.tsx`를 수정하면 hook이 `tsc --noEmit`을 자동 실행함.
- `dist/`, `android/app/src/main/assets/public/`은 생성물이므로 직접 수정하지 말고 `src/`를 고친 뒤 다시 빌드.

## 세션 인수인계 (HANDOFF.md)

- 새 세션 시작 시 루트 `HANDOFF.md`를 먼저 읽고(문서 목차: `docs/README.md`) 현재 진행 위치와 확정 결정을 이어받는다.
- 작업 단위 하나(단계 구현·리뷰/수정·검증·커밋·결정 변경)가 끝날 때마다 `HANDOFF.md`를 최신 상태로 갱신한다(세부 규칙 및 위임 워커 예외: `.claude/rules/handoff.md`).

