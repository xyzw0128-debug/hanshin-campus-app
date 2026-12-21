# 디자인 토큰 도입 계획

2026-11-29 작성. 화면 구조(IA)는 [ia-redesign.md](ia-redesign.md)에서 정리했고, 이 문서는 **보이는 모습**(색·글자·모서리·터치 영역)의 규칙을 다룬다.
기준은 Material Design 3(Android 앱이므로)이고, 토스 글에서 가져온 원칙("화면마다 강한 요소 하나")을 더했다.
데이터·로직·화면 배치는 건드리지 않는다.

> **2026-12-11 새 화면(합친 시안) 1단계에서 바뀐 것** — 아래 본문과 다르면 이 상자가 맞다.
> - 회색은 한 벌(`utils/themeColor.ts` 의 `DEFAULT_GRAY`). 고르는 테마 색 5개는 없앰
> - 강조색은 학교 보라 하나. 그림자·그라데이션 없음, 카드는 흰 바탕 + 얇은 테두리
> - 글자 단계: num 28 · title-l 22 · title-m 17 · body-l 16 · body-m 15 · body-s 14 · label-m 13 · label-s 12(꼬리표만). 시간표 칸 안만 11
> - 바텀시트 모서리 20px, 하단 탭은 알약 없이 선택한 탭만 강조색
> - 탭 순서: 오늘 · 할 일 · 수업 · 소식 · 학사

---

## 1. 왜 하나 (지금 상태, 2026-11-29 집계)

| 문제 | 수치 | 결과 |
|---|---|---|
| 글자가 작다 | `text-xs`(12px) 152, `text-[11px]` 51, `text-[10px]` 33, `text-[9px]` 6 ↔ 14px 이상 39 | 12px 이하가 86%. 본문까지 작아서 위계가 안 생기고 읽기 어렵다 |
| 회색까지 보라 | `zinc` 전체를 보라 계열로 덮어씀(816회 사용) | 화면 전체가 보라빛이라 학교색 강조가 덜 튄다 |
| 흐린 글자 대비 부족 | 라이트 `text-zinc-400`(#9C8EAF) 흰 배경 대비 약 3.0:1, 59곳 | WCAG AA(4.5:1) 미달. 메타 정보가 잘 안 보인다 |
| 색 의미가 화면마다 다름 | `red` 55, `amber` 59, `emerald` 58을 각 화면에서 직접 고름 | "급함" 표현이 카드마다 조금씩 다르다 |
| 다크 모드를 손으로 짝지음 | `dark:` 616회 | 짝을 빠뜨리면 다크에서 깨지고, 색 하나 바꾸려면 수십 곳을 고쳐야 한다 |
| 모서리 기준 없음 | `rounded-2xl` 56, `rounded-xl` 55, `lg` 17, `md` 7 | 비슷한 카드가 서로 다른 둥글기 |

## 2. 원칙

1. **색은 "역할"로 쓴다.** 화면 코드는 `bg-surface-container`, `text-on-surface-variant`처럼 역할 이름만 쓰고, 실제 색값과 라이트/다크 전환은 `index.css` 한곳에서 정한다.
2. **학교 보라색은 아낀다.** 주요 버튼, 선택된 탭·칩, 핵심 숫자에만 쓴다. 장식에는 쓰지 않는다.
3. **화면마다 강한 요소 하나.** 홈이면 가장 급한 마감, 할 일이면 24시간 안 마감. 나머지는 차분하게.
4. **색만으로 구분하지 않는다.** 급함은 색 + 글자("3시간 남음") + 필요하면 아이콘.
5. **최소 글자 11px, 본문 14px, 터치 영역 48px.**

---

## 3. 토큰

### 3.1 중립 회색 (결정 A)

보라 기운을 거의 빼고 아주 약하게만 남긴다(색상 280°, 채도 낮음).

| 단계 | 지금 `zinc` | 제안 `neutral` |
|---|---|---|
| 50 | #F8F5FB | #F7F7F9 |
| 100 | #F0EAF6 | #EFEFF3 |
| 200 | #E2D9EC | #E2E1E8 |
| 300 | #CBBFD9 | #C9C7D1 |
| 400 | #9C8EAF | #9A97A6 |
| 500 | #7A6C8C | #6E6A7B |
| 600 | #5E516F | #55515F |
| 700 | #463B55 | #403C49 |
| 800 | #2A2036 | #28252E |
| 900 | #181220 | #18161C |
| 950 | #0E0A12 | #0F0E12 |

500을 지금보다 어둡게 잡아 흰 배경 대비 약 5.2:1(AA 통과)로 만든다. 학교색 `hs` 팔레트는 그대로 둔다.

### 3.2 색 역할

CSS 변수는 `R G B` 숫자로 두어 Tailwind 투명도(`bg-primary/10`)가 동작하게 한다.

| 역할 (Tailwind 이름) | 쓰는 곳 | 라이트 | 다크 |
|---|---|---|---|
| `surface` | 화면 배경 | neutral-50 | neutral-950 |
| `surface-container` | 카드, 바텀시트, 하단 탭 | white | neutral-900 |
| `surface-container-high` | 카드 안 상자, 칩, 입력창 | neutral-100 | neutral-800 |
| `outline-variant` | 구분선, 카드 테두리 | neutral-200 | neutral-800 |
| `outline` | 입력창 테두리, 꺼진 토글 | neutral-300 | neutral-700 |
| `on-surface` | 제목, 본문 | neutral-900 | neutral-50 |
| `on-surface-variant` | 보조 본문 | neutral-600 | neutral-300 |
| `on-surface-muted` | 메타(날짜·과목명), 아이콘 | neutral-500 | neutral-400 |
| `primary` | 주요 버튼, 선택된 탭·칩, 링크 | hs-700 | hs-300 |
| `on-primary` | primary 위 글자 | white | hs-950 |
| `primary-container` | 선택 배경, 강조 카드 | hs-50 | hs-950 |
| `on-primary-container` | 그 위 글자 | hs-800 | hs-100 |
| `urgent` / `urgent-container` | 24시간 안 마감, 긴급 공지, 오류 | red-700 / red-50 | red-400 / red-950 |
| `soon` / `soon-container` | 3일 안 마감, 주의 | amber-700 / amber-50 | amber-300 / amber-950 |
| `done` / `done-container` | 제출·수강 완료, 성공 | emerald-700 / emerald-50 | emerald-400 / emerald-950 |

`on-*` 글자색과 배경의 짝은 모두 4.5:1 이상이어야 하고, 이를 테스트로 확인한다(6장).
작성 때 계산한 값: muted 글자 흰 배경 5.24 / neutral-50 배경 4.89, primary 흰 배경 11.2 / 다크 6.1, soon 4.84, done 5.21, 다크의 urgent·soon·done 6.5 이상.
지금 쓰는 red-600은 red-50 배경에서 4.41로 미달이라 라이트 `urgent`는 red-700으로 한 단계 진하게 잡았다.

**마감 단계 규칙** (과제·퀴즈·강의·학교 일정 공통)

| 남은 시간 | 색 | 표시 |
|---|---|---|
| 오늘·내일 마감 (달력 기준) | `urgent` | 채운 D-day 꼬리표, 남은 시간을 굵게, 카드 왼쪽 강조선 |
| 3일 이내 | `soon` | 남은 시간 색만 |
| 그 이후 | `on-surface-variant` | 평범하게 |
| 제출·수강 완료 | `done` 꼬리표 | 카드 전체를 `on-surface-muted`로 흐리게 |
| 마감 지남·미제출 | `urgent` 꼬리표 | "마감됨" 글자 |

이 판정은 `utils/urgency.ts`의 `urgencyOf`로 모았다(클래스 묶음 `URGENCY_TEXT/BADGE/CARD` 포함).
급함 기준은 처음 안의 "24시간 이내" 대신 기존 `deadlineStatus`와 같은 **달력 날짜 기준**으로 정했다(2026-11-29): 'D-1' 표시와 색이 어긋나지 않고 알림 동작과도 같다.

**과목 이름은 회색**(`on-surface-muted`)으로 정했다(2026-11-29). 보라색은 선택된 탭·주요 버튼·링크 같은 강조에만 쓴다.

### 3.3 글자 단계

Material 단계를 한국어 앱에 맞게 조정(제목은 굵게, 단계 수는 줄임). Tailwind `fontSize`에 이름으로 등록한다.

| 이름 | 크기 / 줄 높이 | 굵기 | 쓰는 곳 | Material 대응 |
|---|---|---|---|---|
| `text-num` | 28 / 34 | 800 | 홈의 가장 급한 남은 시간, 요약 숫자 | Headline M |
| `text-title-l` | 20 / 28 | 700 | 화면 제목 | Title L(22) |
| `text-title-m` | 16 / 22 | 700 | 카드 제목, 시트 제목 | Title M |
| `text-body-l` | 16 / 24 | 400 | 공지 본문, 상세 설명 | Body L |
| `text-body-m` | 14 / 20 | 400 | 목록 항목, 기본 본문 | Body M |
| `text-body-s` | 13 / 18 | 400 | 보조 본문 | Body S(12)보다 1 크게 |
| `text-label-m` | 12 / 16 | 500 | 메타, 칩, 하단 탭 라벨 | Label M |
| `text-label-s` | 11 / 14 | 600 | 꼬리표, 배지 (최소 크기) | Label S |

`text-[10px]`, `text-[9px]`는 없앤다.

### 3.4 모서리 (결정 B)

| 이름 | 값 | 쓰는 곳 |
|---|---|---|
| `rounded-card` | 16px | 카드 |
| `rounded-control` | 12px | 버튼, 입력창, 카드 안 상자 |
| `rounded-chip` | 8px | 칩, 꼬리표 |
| `rounded-sheet` | 28px (위쪽만) | 바텀시트 |
| `rounded-full` | | 배지, 아바타, 탭 선택 표시 |

Material 카드 기준은 12px이지만, 지금 카드 대부분이 16px이고 한국 앱(토스 등)도 16~20px이라 16px을 제안한다.

### 3.5 터치 영역·간격

- 누를 수 있는 것은 최소 48×48px(`min-h-12`). 아이콘 버튼은 아이콘 24px + 여백.
- 칩은 보이는 높이 32px, 누르는 영역은 48px.
- 하단 탭: 높이 64px, 아이콘 24px, 선택된 탭은 56×32 알약(`primary-container`).
- 간격은 4의 배수만: 카드 안 16px, 카드 사이 12px, 화면 좌우 16px.

### 3.6 글꼴 (결정 C)

지금 `font-family` 목록의 Pretendard는 앱에 들어 있지 않아서, Android에서는 시스템 글꼴(Noto Sans CJK)로 보인다.

---

## 4. 구현 방법

- `src/index.css`: `:root`와 `.dark`에 역할 변수 정의. 다크 모드 전환 방식(`html.dark`)은 그대로.
- `tailwind.config.js`: `colors`에 역할 등록(`surface: 'rgb(var(--surface) / <alpha-value>)'`), `fontSize`, `borderRadius` 추가. `zinc` 덮어쓰기는 마지막 단계에서 지운다.
- 역할 색을 쓰면 다크 짝이 자동이라 `dark:` 클래스가 대부분 사라진다.
- `index.html`의 `theme-color`와 상태바 색을 `surface`에 맞춘다.
- 새 의존성 없음.

## 5. 작업 순서

각 단계는 따로 커밋하고, 단계마다 라이트·다크 화면을 전후 비교한다.

| 단계 | 내용 | 화면 변화 |
|---|---|---|
| 0 ✅ | 토큰 정의(`index.css`, `tailwind.config.js`), `utils/urgency.ts`, 대비 테스트(`npm test` Test 55) | 없음 |
| 1 ✅ | 공통 부품: `AssignmentCard`, `LectureCard`, `NoticeCard`, `TabHeader`, 하단 탭(`App.tsx`), `DetailBottomSheet`, `SubjectFilter`, `Toggle`, `SubpageLayout` | 앱 전체 카드·탭 |
| 2 | 홈(`HomeView`, `CampusQuickHub`, `ChapelCard`), 할 일(`LmsView`), 소식(`NewsViews`) | 주요 화면 |
| 3 | 수업, 학사(`Academic*`), 설정, 첫 설정, 검색, 정보 화면 | 나머지 |
| 4 | `zinc` 덮어쓰기 삭제, 남은 `text-[10px]`·`dark:` 정리, `theme-color` | 마무리 |

글자 크기는 기계적으로 바꾸지 않는다. `text-xs`가 메타면 `label-m`(그대로 12), 본문이면 `body-s`·`body-m`으로 화면마다 판단한다. 글자가 커지면서 줄바꿈이 생기는 곳(카드 꼬리표, 시간표 블록)은 단계마다 확인한다.

## 6. 확인 방법

- `npm run build`, `npm test`
- 대비 테스트: 토큰의 `on-*`/배경 짝을 라이트·다크 모두 계산해 4.5:1(꼬리표처럼 굵은 큰 글자는 3:1) 미만이면 실패. `npm test`에 추가.
- 화면: `vite-preview-offline`으로 홈·할 일·소식·수업·학사·설정을 라이트·다크 360px 폭에서 전후 캡처
- 기기: 단계 4 뒤 에뮬레이터(AVD lmsTest)에서 상태바·하단 탭·글자 줄바꿈 확인

## 7. 이번 범위가 아닌 것

- 토스트 → Snackbar(한 번에 하나, 하단 탭 위). 덮이는 안내 문제와 묶어 따로.
- 화면 배치, 카드 순서, 문구 변경
- 아이콘 교체, 애니메이션

---

## 8. 결정할 것

**A는 사용자 설정으로 결정 (2026-11-29)**: 설정 → 화면 → **테마 색**에서 5개 중 고른다(`utils/themeColor.ts`). 기본은 '기본'(약한 보라), 나머지는 보라(이전 색), 무채색, 푸른 회색, 따뜻한 회색.
학교 보라색과 의미 색(빨강·주황·초록)은 테마와 상관없이 고정. 색 코드 직접 입력은 열지 않는다(대비가 깨진 화면이 될 수 있음).
선택은 로그아웃해도 남도록 계정 설정이 아니라 기기 localStorage에 저장한다.

B와 새 회색 후보는 디버그 빌드의 **디자인 실험 (개발용)** 화면(`components/DesignLabView.tsx`, `utils/designLab.ts`)에서 테마 색 위에 덮어써 본다.
`zinc` 단계와 `rounded-xl`·`rounded-2xl`이 CSS 변수(`--zinc-*`, `--radius-control`, `--radius-card`)를 읽으므로 앱 전체에 바로 반영된다.

주의: 어느 테마 색이든 라이트의 `zinc-400` 글자는 흰 배경 대비가 4.5에 못 미친다(단계 자체가 밝은 색). 흐린 글자 대비는 테마 색이 아니라 3.2의 `on-surface-muted`(500 단계)로 옮기는 단계 1~3에서 고친다.

| # | 질문 | 추천 | 다른 안 |
|---|---|---|---|
| A | 회색의 보라 기운 | 거의 뺀다(3.1 표) | 지금 보라 회색 유지, 대비만 고침 |
| B | 카드 모서리 | 16px | Material 기준 12px |
| C | 글꼴 | 시스템 글꼴 유지(용량 0, 지금과 같음) | Pretendard 내장: 한글 모양이 고르고 숫자가 예쁨, APK 약 +1~2MB(서브셋 woff2), `font-src 'self'`라 CSP 변경 없음 |
