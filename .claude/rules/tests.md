---
paths:
  - "tests/**"
  - "package.json"
---

# 테스트 실행 규칙

- **`tests/test_lms_connection.mjs`·`test_all_courses.mjs`는 실제 계정(`.env`의 `HS_USER_ID`/`HS_USER_PW`)으로 학교 서버에 접속**한다. 반복 실행하거나 루프로 돌리지 말고, 실행 전에 사용자에게 확인.
- `npm test`(`test_hsctis_nexacro.mjs`)는 HAR와 가짜 응답만 써서 학교 서버에 접속하지 않음.
