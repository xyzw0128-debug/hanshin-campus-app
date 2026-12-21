# 인앱 LMS WebView 브라우저 도입 메모 (Opus 검토 반영)

> **작성일**: 2026-12-22
> **상태**: 설계·보안 검토 완료(보류 · 추후 구현 시 착수)
> **검토 스레드 (Opus 5.5, high effort · 정리 안 함)**: `[인앱 WebView 브라우저 도입안 기술·보안 검토](t3-thread://v2/3af81c51-dbe5-49ee-85a3-3963e24b14bd/thread:delegated-task:command%3Amcp%3A802d34ca-0fa5-4389-ba5a-dd9473457e41%3Adelegate-task%3A7d70015a-c956-4e67-9154-3da36a839470)`

---

## 1. 배경

- 현재 LMS 자료실·강의·과제·공지 첨부파일은 `openExternal()`(`window.open`)로 외부 브라우저(Chrome·삼성 인터넷)를 연다.
- 한신대 LMS(`lms.hs.ac.kr`)는 계정당 `JSESSIONID` 1개만 허용하므로, 외부 브라우저(및 Chrome Custom Tabs)에서 로그인하면 앱 세션이 `"다른 PC에서 로그인"`으로 끊기고 백그라운드 동기화가 멈춘다.
- 앱 내장 `WebView`는 `CapacitorHttp`·`BackgroundSyncPlugin`과 동일한 `android.webkit.CookieManager`를 공유하므로 재로그인·세션 끊김 없이 진입 가능하다.

---

## 2. Opus 검토 핵심 수정 4가지 (필수 반영)

1. **독립 Activity 대신 `MainActivity` 안 전체화면 오버레이 `WebView`(`LmsBrowserController.java`)** (H-4)
   - `MainActivity`가 `singleTask`이고 알림 인텐트에 `CLEAR_TOP`이 있어 독립 Activity는 앱 아이콘/알림 복귀 시 사라짐. 별도 태스크로 떼면 `MainActivity.onDestroy` 때 `CapacitorCookies`가 세션 쿠키를 지움.
   - 오버레이로 두면 태스크 충돌·쿠키 소실·회전(`configChanges`) 문제가 모두 해결됨.
2. **WebView 내 SSO 이동 차단 → 앱의 `canRelogin()` 경로만 사용** (C-1, H-1, H-3)
   - **C-1**: `sso*.hs.ac.kr`로 이동하면 `sso2` 쿠키 자동 로그인으로 PC 세션이 확인 없이 끊기거나, 다른 계정 로그인 시 B 계정 데이터가 A 계정 DB에 혼입됨 → 메인 프레임 `sso*.hs.ac.kr` 이동 차단 후 `session_lost`로 닫고, 닫은 뒤 `user_no` 일치 대조.
   - **H-1**: `"다른 PC에서 로그인"` 1회성 alert를 WebView가 소비하면 워커가 자연 만료로 오판해 자동 재로그인 → `onJsAlert`에서 `lms.hs.ac.kr`의 `다른 PC…로그인` 감지 시 `kicked`로 닫고 `markKicked()` 처리(`checkSession()` 호출 금지).
   - **H-3**: 닫을 때 비로그인 `JSESSIONID`를 정상 저장하지 않도록 세션·`user_no` 검증 통과 후에만 `saveLmsSession()` + 강제 동기화 1회.
3. **`DownloadManager` 대신 앱 전용 다운로더(`LmsFileDownloader.java`)** (H-5, M-7)
   - AOSP `DownloadThread`는 리다이렉트 시 `Cookie` 헤더를 외부 호스트에도 재전송해 쿠키 유출 위험.
   - 홉마다 호스트 검증 + 전역 `CookieHandler` 존재 시 `Cookie` 중복 주입 금지(2줄 헤더 HTTP 500 방지) + HTML 응답(로그인/오류) 차단. API 29+는 `MediaStore.Downloads`, API 26~28은 SAF 사용.
4. **허용 호스트는 `lms.hs.ac.kr`만 + 열려 있는 동안 앱·워커 LMS 요청 잠금** (H-2, H-6, H-7)
   - **H-2**: 공지 본문 루프(`doSetSessionClassRoom`)·워커가 뒤에서 돌면 서버의 현재 과목 세션이 바뀜 → 열려 있는 동안 LMS 요청 일시 중지(공개 학교 공지 확인은 유지).
   - **H-7**: `shouldOverrideUrlLoading`은 POST/초기 로드/히스토리/iframe에 호출되지 않으므로 `onPageStarted`에서도 호스트 재검증.
   - **H-6**: 게스트는 외부 브라우저 유지, LMS 인앱 화면에서 "외부 열기" 숨김.
   - **Medium 주의**: `onRenderProcessGone` 처리(영상 OOM 앱 종료 방지), `WebView.pauseTimers()` 금지, 앱 로그아웃 마지막에만 `WebStorage.deleteAllData()`, 쿠키 복원 시 `Secure; HttpOnly` 유지.

---

## 3. 단계별 구현 계획

1. **1단계**: `LmsBrowserController.java`, `LmsFileDownloader.java`, `src/services/lmsBrowser.ts` + SSO 차단·끊김 감지·요청 잠금·종료 후 강제 동기화·로그아웃 정리. 도착지는 LMS **내 강의(`doListView`)**.
2. **실기기 실측**: 첨부 다운로드 방식(GET/POST·파일명 헤더), `fnGoContent` 인자·자료실 `board_no`, 온라인 강의 팝업·영상 호스트·진도 인정, 로그아웃 URL 확인.
3. **2단계**: 과목 강의실(`doViewClassRoom`) 바로가기 (`doListView` 로드 후 페이지 내 폼 제출).
4. **3단계**: 실측 확인된 항목만 게시글·과제·강의로 직행.

---

## 4. 착수 전 확정 사항 (Opus 추천안)

| # | 항목 | 추천 |
| --- | --- | --- |
| 1 | 화면 방식 | `MainActivity` 전체화면 오버레이 WebView |
| 2 | WebView 안 SSO 로그인 | 금지 (앱의 `canRelogin` 경로만 사용) |
| 3 | 인앱 허용 호스트 | `lms.hs.ac.kr`만 (실측된 호스트만 추가) |
| 4 | 열려 있는 동안 앱·워커 LMS 확인 | 일시 중지, 닫으면 즉시 동기화 |
| 5 | LMS 화면 "외부 열기" | 숨김 |
| 6 | 퀴즈·시험 응시 | 실측 전에는 PC 이용 안내 |
| 7 | 화면 꺼짐·앱 이탈 시 강의 | 일시정지 |
| 8 | 실계정 실측 | 1단계 뒤 디버그 빌드로 직접 확인(쿠키·쿼리 로그 금지) |
