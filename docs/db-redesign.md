# DB·데이터 계층 재설계 (문서 트리 목차)

> 이 파일은 **트리 루트 목차(라우터)**입니다. AI와 개발자가 작업에 필요한 가지(리프 파일)만 골라 읽을 수 있도록 원문 정보 손실 없이 주제·단계별로 분리했습니다.
> 현재 진행 위치와 다음 할 일은 루트 [`HANDOFF.md`](../HANDOFF.md)를 먼저 확인하세요.

## 작업별 읽기 가이드

- **새 세션 기본**: [`HANDOFF.md`](../HANDOFF.md) → 필요 시 [`architecture.md`](db-redesign/architecture.md)
- **7단계(백그라운드 학교 새 글) 참고 시**: [`architecture.md`](db-redesign/architecture.md) + [`05-school-academic.md`](archive/db-redesign/phases/05-school-academic.md) + [`06-shared-ledger.md`](archive/db-redesign/phases/06-shared-ledger.md) + [`07-school-background.md`](archive/db-redesign/phases/07-school-background.md)
- **8단계(정리 · v2.0.0 전환) 참고 시**: [`roadmap.md`](archive/db-redesign/roadmap.md) + [`03-user-state.md`](archive/db-redesign/phases/03-user-state.md) + [`06-shared-ledger.md`](archive/db-redesign/phases/06-shared-ledger.md) + [`07-school-background.md`](archive/db-redesign/phases/07-school-background.md) + [`08-cleanup-v2.md`](archive/db-redesign/phases/08-cleanup-v2.md)

## 문서 트리 (기존 절 번호 매핑)

코드 주석의 `docs/db-redesign.md <절>` 표기는 아래 파일로 연결됩니다.

| 절 | 파일 | 다루는 내용 |
| --- | --- | --- |
| 확정 결정 · **1절(1.1~1.8)** | [`docs/db-redesign/architecture.md`](db-redesign/architecture.md) | D1~D4 결정, `LocalDb` 4메서드, 마이그레이션, 계정별 DB 파일, SQLite 3.8.x 방언 규칙, 3계층(`rc_*`/`us_*`/`lg_*`), `v_agenda`, `CacheTx`, `useLive` |
| **2절** | [`docs/archive/db-redesign/roadmap.md`](archive/db-redesign/roadmap.md) | 0~8단계 전체 계획 및 단계별 검증 기준 |
| **3~4절** (0~1단계) | [`docs/archive/db-redesign/phases/00-01-foundation.md`](archive/db-redesign/phases/00-01-foundation.md) | 안전망(`minSdk 26`, 백업 차단, Gemini 제거, fixture/검사기), `LocalDb` 뼈대·`001_init.sql`·에뮬레이터 프리페치 실측 |
| **5절** (2단계) | [`docs/archive/db-redesign/phases/02-remote-cache.md`](archive/db-redesign/phases/02-remote-cache.md) | `CacheTx`, LMS 원격 캐시 그림자 쓰기, Neon 1차·Opus 2차 리뷰 보완 |
| **6절** (3단계) | [`docs/archive/db-redesign/phases/03-user-state.md`](archive/db-redesign/phases/03-user-state.md) | `us_*` 키 규약, 1회 멱등 import, `userStateStore`, Neon·Carbon 교차 리뷰 보완 |
| **7절** (4단계) | [`docs/archive/db-redesign/phases/04-events-agenda.md`](archive/db-redesign/phases/04-events-agenda.md) | `rc_event` 물질화 규칙, `useLive`(64 LRU), 오늘·일정 화면 DB 전환 |
| **8절** (5단계) | [`docs/archive/db-redesign/phases/05-school-academic.md`](archive/db-redesign/phases/05-school-academic.md) | `rc_school_notice`·`lg_school_baseline`(앱 열)·`rc_academic`·`rc_profile`, 게스트→계정 import, 1~4단계 재검증 |
| **9절** (6단계) | [`docs/archive/db-redesign/phases/06-shared-ledger.md`](archive/db-redesign/phases/06-shared-ledger.md) | 공용 장부(`lg_*`), Java 워커·알람·위젯 `v_agenda` 직접 조회, `syncNativeReminders` 제거, L2·L3·N1·`.corrupt` 백업·`CursorWindow` 가드, Carbon 교차 리뷰 보완 |
| **10절** (7단계) | [`docs/archive/db-redesign/phases/07-school-background.md`](archive/db-redesign/phases/07-school-background.md) | D3(`lib/academic` 백그라운드 제외, 비-K2Web 6개 유지), `SchoolNoticeChecker` → `lg_school_baseline` + `lg_notification_log` 이전, Opus 독립 교차 리뷰 보완(M1·L1·L3·L4·L5·N1·N4) |
| **11절** (8단계) | [`docs/archive/db-redesign/phases/08-cleanup-v2.md`](archive/db-redesign/phases/08-cleanup-v2.md) | `hs_lms_state` 제거·1회 무손실 이관, DB 정본 로드(`appStateDb`), 워커 `rc_todo` 정규 열 복원, `minSdk 26`·레거시·CSP 정리, D4 `v2.0.0` `한신대 앱`·`hanshin-campus-app` 전환, Neon+Carbon 교차 리뷰 보완, 시작 속도·DB 크기 실측 |
| 세션 이력 | [`docs/archive/db-redesign/history.md`](archive/db-redesign/history.md) | 0~5단계 세션별 업데이트·리뷰 전체 로그 |
