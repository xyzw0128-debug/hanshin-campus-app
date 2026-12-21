-- 001_init: 세 계층 빈 테이블, 인덱스, v_agenda 뷰 (docs/db-redesign.md 1.5·1.6)
-- SQLite 3.8.x 문법만 쓴다 (tests/check_sql_dialect.mjs). 한 번 배포한 뒤에는 고치지 말고 002_… 를 새로 만든다.
-- 시각은 모두 epoch ms INTEGER, 참/거짓은 0/1 INTEGER, JSON은 TEXT(앱 코드에서 파싱).
-- 이 파일은 Android(LocalDbHelper, assets/db/migrations), Node 테스트·개발 서버(nodeDriver)가 그대로 실행한다.
-- 트리거(BEGIN … END)는 문장 분할기가 다루지 않으므로 쓰지 않는다.

-- ① 원격 캐시 rc_* : 학교 서버가 준 것. 동기화가 덮어쓰고, 지워도 다시 받으면 복구된다.
--    scope: replaceScope로 쓸어낼 범위, sync_gen: 이 행을 마지막으로 쓴 동기화 번호

CREATE TABLE rc_course (
  course_id   TEXT PRIMARY KEY NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  professor   TEXT,
  term        TEXT,
  raw_json    TEXT,
  scope       TEXT NOT NULL DEFAULT '',
  sync_gen    INTEGER NOT NULL DEFAULT 0,
  fetched_at  INTEGER NOT NULL DEFAULT 0
);

-- 과제·강의·퀴즈. item_id는 지금 ID 규칙 그대로(Java TodoListParser와 같음)
CREATE TABLE rc_todo (
  item_id     TEXT PRIMARY KEY NOT NULL,
  course_id   TEXT,
  course_name TEXT NOT NULL DEFAULT '',
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  due_at      INTEGER,
  submitted   INTEGER NOT NULL DEFAULT 0,
  progress    REAL,
  gone_at     INTEGER,
  raw_json    TEXT,
  scope       TEXT NOT NULL DEFAULT '',
  sync_gen    INTEGER NOT NULL DEFAULT 0,
  fetched_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_rc_todo_due ON rc_todo(due_at);
CREATE INDEX ix_rc_todo_course ON rc_todo(course_id);
CREATE INDEX ix_rc_todo_scope ON rc_todo(scope, sync_gen);

-- 과목 공지. summary_lines = 기기 안 3줄 요약(utils/noticeSummary.ts, 줄바꿈으로 구분)
--  course_name: 과목 ID가 없는 공지(PORTAL_LMS 이러닝·교수학습 공지 등)를 화면에서 구분하는 이름 (rc_todo와 같음)
CREATE TABLE rc_course_notice (
  notice_id     TEXT PRIMARY KEY NOT NULL,
  course_id     TEXT,
  course_name   TEXT NOT NULL DEFAULT '',
  title         TEXT NOT NULL DEFAULT '',
  author        TEXT,
  posted_at     INTEGER,
  url           TEXT,
  is_urgent     INTEGER NOT NULL DEFAULT 0,
  summary_lines TEXT,
  raw_json      TEXT,
  scope         TEXT NOT NULL DEFAULT '',
  sync_gen      INTEGER NOT NULL DEFAULT 0,
  fetched_at    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_rc_course_notice_course ON rc_course_notice(course_id, posted_at);
CREATE INDEX ix_rc_course_notice_scope ON rc_course_notice(scope, sync_gen);

-- 공지 본문·첨부는 목록 읽기를 가볍게 하려고 따로 둔다 (상세를 열 때만 읽음)
CREATE TABLE rc_course_notice_body (
  notice_id        TEXT PRIMARY KEY NOT NULL,
  body_html        TEXT,
  attachments_json TEXT,
  fetched_at       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE rc_material (
  material_id TEXT PRIMARY KEY NOT NULL,
  course_id   TEXT,
  course_name TEXT NOT NULL DEFAULT '',
  title       TEXT NOT NULL DEFAULT '',
  posted_at   INTEGER,
  url         TEXT,
  raw_json    TEXT,
  scope       TEXT NOT NULL DEFAULT '',
  sync_gen    INTEGER NOT NULL DEFAULT 0,
  fetched_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_rc_material_course ON rc_material(course_id, posted_at);
CREATE INDEX ix_rc_material_scope ON rc_material(scope, sync_gen);

-- 학교 게시판 글. no = 출처 안 글 번호 원문(artclNo), no_num = 비교용 정수(숫자가 아니면 NULL)
CREATE TABLE rc_school_notice (
  source_id   TEXT NOT NULL,
  no          TEXT NOT NULL,
  no_num      INTEGER,
  title       TEXT NOT NULL DEFAULT '',
  author      TEXT,
  posted_on   TEXT,
  seen_on     TEXT,
  pinned      INTEGER NOT NULL DEFAULT 0,
  url         TEXT,
  raw_json    TEXT,
  scope       TEXT NOT NULL DEFAULT '',
  sync_gen    INTEGER NOT NULL DEFAULT 0,
  fetched_at  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (source_id, no)
);
CREATE INDEX ix_rc_school_notice_num ON rc_school_notice(source_id, no_num);
CREATE INDEX ix_rc_school_notice_scope ON rc_school_notice(scope, sync_gen);

-- 학사일정·신청 기간·비교과 통합. category ~ alert_on 은 TS가 쓰는 시점에 계산해 넣는 물질화 열
--  eligible: 일정 목록·마감 목록에 보일 대표 행이면 1 (중복 제거에서 진 행, 대상 아닌 비교과는 0)
--  alert_on: 카테고리 알림 설정을 반영한 기본값 (일정 하나씩 바꾼 값은 us_alert_override가 우선)
CREATE TABLE rc_event (
  src_kind    TEXT NOT NULL,
  src_id      TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  category    TEXT,
  dedup_key   TEXT,
  starts_at   INTEGER,
  due_at      INTEGER,
  eligible    INTEGER NOT NULL DEFAULT 1,
  alert_on    INTEGER NOT NULL DEFAULT 0,
  meta_json   TEXT,
  scope       TEXT NOT NULL DEFAULT '',
  sync_gen    INTEGER NOT NULL DEFAULT 0,
  fetched_at  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (src_kind, src_id)
);
CREATE INDEX ix_rc_event_due ON rc_event(due_at);
CREATE INDEX ix_rc_event_dedup ON rc_event(dedup_key);
CREATE INDEX ix_rc_event_scope ON rc_event(scope, sync_gen);

-- 시간표·성적·학적 등 묶음 데이터 (값은 JSON TEXT)
CREATE TABLE rc_academic (
  dataset     TEXT PRIMARY KEY NOT NULL,
  json        TEXT,
  sync_gen    INTEGER NOT NULL DEFAULT 0,
  fetched_at  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE rc_profile (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  json        TEXT,
  fetched_at  INTEGER NOT NULL DEFAULT 0
);

-- ② 사용자 영구 상태 us_* : 사용자만 만든다. 동기화 코드는 쓰지 않는다(import 경계 + CacheTx 거부).
--    원격 항목이 사라져도 남고, 화면은 조인으로만 합친다.

-- is_read: 1 = 읽음, 0 = 사용자가 명시적으로 '안 읽음'으로 되돌림 (지금 schoolReads[key] = false, utils/schoolRead.ts)
--  행이 없으면 기본 규칙(읽음 기준 번호·날짜)으로 판단한다. 읽음 판정은 반드시 is_read = 1 로 한다.
CREATE TABLE us_read (
  kind        TEXT NOT NULL,
  item_key    TEXT NOT NULL,
  is_read     INTEGER NOT NULL DEFAULT 1,
  read_at     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, item_key)
);

-- 읽음을 세기 시작한 날 (지금 schoolReadFrom = 'YYYYMMDD')
CREATE TABLE us_read_from (
  kind        TEXT PRIMARY KEY NOT NULL,
  from_day    TEXT NOT NULL,
  set_at      INTEGER NOT NULL DEFAULT 0
);

-- 숨김·완료 표시 등. 할 일은 kind = 'todo', 일정은 kind = rc_event.src_kind
CREATE TABLE us_item_flag (
  kind        TEXT NOT NULL,
  item_key    TEXT NOT NULL,
  flag        TEXT NOT NULL,
  set_at      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, item_key, flag)
);

-- 일정 하나씩 켜고 끈 알림 (지금 scheduleAlertOverrides). 할 일은 src_kind = 'todo'
CREATE TABLE us_alert_override (
  src_kind    TEXT NOT NULL,
  src_id      TEXT NOT NULL,
  alert_on    INTEGER NOT NULL,
  set_at      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (src_kind, src_id)
);

-- 자동 매칭이 틀린 과목을 학생이 직접 고친 것만 (자동 매칭 결과는 저장하지 않음)
CREATE TABLE us_course_link (
  system      TEXT NOT NULL,
  external_id TEXT NOT NULL,
  course_id   TEXT NOT NULL,
  set_at      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (system, external_id)
);

-- ③ 공용 장부·동기화 메타: 앱과 백그라운드 워커가 함께 본다

-- 이미 본(알린) 항목. 처음 본 시각은 INSERT OR IGNORE로 보존
CREATE TABLE lg_seen (
  kind          TEXT NOT NULL,
  item_key      TEXT NOT NULL,
  first_seen_at INTEGER NOT NULL DEFAULT 0,
  last_seen_at  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, item_key)
);

CREATE TABLE lg_sent_reminder (
  reminder_key TEXT PRIMARY KEY NOT NULL,
  item_key     TEXT NOT NULL,
  due_at       INTEGER,
  sent_at      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_lg_sent_reminder_item ON lg_sent_reminder(item_key);

-- 발송 장부: INSERT OR IGNORE의 변경 행 수가 1인 쪽만 알림을 보낸다 (앱·워커 중복 원자적 차단)
CREATE TABLE lg_notification_log (
  notif_key   TEXT PRIMARY KEY NOT NULL,
  entity      TEXT,
  channel     TEXT,
  sent_at     INTEGER NOT NULL DEFAULT 0,
  sent_by     TEXT
);
CREATE INDEX ix_lg_notification_log_sent ON lg_notification_log(sent_at);

-- 출처별 학교 공지 기준 번호
--  baseline_no: 읽음 기준 번호 (지금 homepage.readBaseline). 아직 정하지 않았으면 NULL
--  last_seen_no: 앱이 본 가장 큰 글 번호 (단조 증가 high-water mark, homepageScraper.ts)
--  worker_notified_no: 백그라운드 워커가 알린 가장 큰 글 번호 (SchoolNoticeChecker.java 전용)
CREATE TABLE lg_school_baseline (
  source_id          TEXT PRIMARY KEY NOT NULL,
  baseline_no        INTEGER,
  last_seen_no       INTEGER,
  worker_notified_no INTEGER,
  set_at             INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sync_state (
  source       TEXT PRIMARY KEY NOT NULL,
  sync_gen     INTEGER NOT NULL DEFAULT 0,
  last_ok_at   INTEGER,
  last_fail_at INTEGER,
  error_code   TEXT,
  next_due_at  INTEGER,
  content_hash TEXT,
  updated_at   INTEGER NOT NULL DEFAULT 0
);

-- account_hash(계정 아이디 SHA-256 전체, 게스트는 'guest'), created_at 등
CREATE TABLE meta (
  key         TEXT PRIMARY KEY NOT NULL,
  value       TEXT
);

-- 마감 목록: 활성 할 일 + 대표 일정. 분류·날짜 해석 없이 합치고 사용자 상태를 조인만 한다.
--  숨김(us_item_flag.flag = 'hidden')은 빼고, 완료 표시(flag = 'done')는 user_done 열로 알려 준다.
--  alert_on = 사용자가 하나씩 바꾼 값이 있으면 그 값, 없으면 할 일은 1, 일정은 물질화된 rc_event.alert_on
CREATE VIEW v_agenda AS
SELECT
  'todo'        AS entry_kind,
  'todo'        AS src_kind,
  t.item_id     AS src_id,
  t.kind        AS sub_kind,
  t.course_id   AS course_id,
  t.course_name AS course_name,
  t.title       AS title,
  NULL          AS category,
  NULL          AS starts_at,
  t.due_at      AS due_at,
  t.progress    AS progress,
  COALESCE(o.alert_on, 1) AS alert_on,
  (fd.item_key IS NOT NULL) AS user_done
FROM rc_todo t
LEFT JOIN us_item_flag fh ON fh.kind = 'todo' AND fh.item_key = t.item_id AND fh.flag = 'hidden'
LEFT JOIN us_item_flag fd ON fd.kind = 'todo' AND fd.item_key = t.item_id AND fd.flag = 'done'
LEFT JOIN us_alert_override o ON o.src_kind = 'todo' AND o.src_id = t.item_id
WHERE t.submitted = 0 AND t.gone_at IS NULL AND t.due_at IS NOT NULL AND fh.item_key IS NULL
UNION ALL
SELECT
  'event'       AS entry_kind,
  e.src_kind    AS src_kind,
  e.src_id      AS src_id,
  e.category    AS sub_kind,
  NULL          AS course_id,
  NULL          AS course_name,
  e.title       AS title,
  e.category    AS category,
  e.starts_at   AS starts_at,
  e.due_at      AS due_at,
  NULL          AS progress,
  COALESCE(o.alert_on, e.alert_on) AS alert_on,
  (fd.item_key IS NOT NULL) AS user_done
FROM rc_event e
LEFT JOIN us_item_flag fh ON fh.kind = e.src_kind AND fh.item_key = e.src_id AND fh.flag = 'hidden'
LEFT JOIN us_item_flag fd ON fd.kind = e.src_kind AND fd.item_key = e.src_id AND fd.flag = 'done'
LEFT JOIN us_alert_override o ON o.src_kind = e.src_kind AND o.src_id = e.src_id
WHERE e.eligible = 1 AND e.due_at IS NOT NULL AND fh.item_key IS NULL;
