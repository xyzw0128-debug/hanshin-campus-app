# 한신대 앱 문서 지도 (`docs/README.md`)

이 저장소는 단일 저장소로 **`v1.x`(구 한신대 LMS 알리미)**와 **`v2.0.0+`(한신대 종합 앱)**를 함께 관리합니다(확정 결정 D4).  
문서가 섞여 헷갈리지 않도록 **현재 개발 중인 한신대 종합 앱 현행 문서**와 **구 LMS 알리미·이전 개편 보관 문서**를 구분해 둡니다.

---

## 1. 현재: 한신대 종합 앱 (`v2.0.0+`) 현행 문서

지금 개발·유지보수 중인 종합 앱(LMS · HSCTIS · 학교 공지 · 학사일정 · 전자출결 · 이룸 통합)의 기준 문서입니다.

| 문서 | 역할 |
| --- | --- |
| [`HANDOFF.md`](../HANDOFF.md) | 현재 작업 위치, 확정 결정(D1~D5), 단계별 로드맵, 세션 인수인계 |
| [`docs/v2-ui-redesign.md`](v2-ui-redesign.md) | **`v2.0.0` UI 전면 재구성 설계·로드맵 (U0~U5)** — 5탭(`오늘·학습·수업·캠퍼스·나`), 새 디자인 토큰, 신규 수집기 화면 연결 |
| [`docs/in-app-browser-plan.md`](in-app-browser-plan.md) | **인앱 LMS WebView 브라우저 도입 메모** — Opus 기술·보안 검토 반영(보류 · 추후 착수) |
| [`docs/db-redesign.md`](db-redesign.md) | 내장 SQLite DB 재설계 문서 트리 목차 (`docs/db-redesign/**`) |
| [`docs/ia-redesign.md`](ia-redesign.md) | 구 5탭(`오늘`·`할 일`·`소식`·`수업`·`학사`) 화면 구성·딥링크 변환표 *(구현 중 참고)* |
| [`docs/design-tokens.md`](design-tokens.md) | 구 디자인 토큰 규칙 *(U0에서 새 시맨틱 토큰으로 교체 예정)* |
| [`docs/research-2026-11.md`](research-2026-11.md) | 홈페이지·HSCTIS·LMS 엔드포인트 및 종합 앱 기능 조사 기록 *(코드 주석 참조)* |

---

## 2. 과거 보관: 구 한신대 LMS 알리미 (`v1.x`) · 이전 개편 기록 (`docs/legacy-v1-lms/`)

현재 개발의 기준 문서가 아닌, 이전 버전(`v1.x`) 및 과거 개편 단계의 참고용 아카이브입니다.

| 문서 | 설명 |
| --- | --- |
| [`docs/v1.4.1-plan.md`](v1.4.1-plan.md) | **`v1.4.1` 최적화 업데이트 계획** — 화면 구성은 유지하고 알림 버그·불필요한 요청만 수정 (2027-01-01 배포) |
| [`docs/legacy-v1-lms/capstone-presentation.md`](legacy-v1-lms/capstone-presentation.md) | `v1.3.2` 시절 "한신대 LMS 알리미" 캡스톤 디자인 발표 초안 |
| [`docs/legacy-v1-lms/progress-v1-to-v2-ui.md`](legacy-v1-lms/progress-v1-to-v2-ui.md) | 구 루트 `PROGRESS.md` — 9단계 UI 개편(학교 새 글·전자출결·이룸 도입) 완료 기록 |
