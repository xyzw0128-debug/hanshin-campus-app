package kr.ac.hs.lmsnotifier;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 앱과 백그라운드가 함께 쓰는 장부 lg_* (docs/db-redesign.md 9절). TS 쪽 같은 규칙: src/db/repos/ledger.ts
 * - lg_seen: 이미 본 항목 / lg_sent_reminder: 보낸 마감 알림 / lg_notification_log: 모든 알림 발송 기록
 * - 보내기 전에 INSERT OR IGNORE로 선점하고, 바뀐 행 수가 1인 쪽만 보낸다 → 앱과 워커가 같은 알림을 두 번 보내지 않음
 * - 계정 파일이 없으면(로그아웃) 만들지 않고 아무것도 하지 않는다 (LocalDbHelper.queryIfExists·batchIfExists)
 * SQL_* 상수는 tests/test_ledger.mjs가 이 파일에서 꺼내 실제 SQLite로 검사한다 (문자열 리터럴을 +로만 이을 것).
 */
final class LedgerDb {
    /** lg_seen.kind (ledger.ts SEEN_KINDS와 같음) */
    static final String KIND_TODO = "lms_todo";
    /** 열린 온라인 강의. 앱은 쓰지 않음: 앱이 받는 전체 목록에는 아직 열리지 않은 강의도 있어 열림을 구분하지 못한다 */
    static final String KIND_LECTURE = "lms_lecture";
    static final String KIND_NOTICE = "lms_notice";
    /** 학교 공지 새 글 발송 장부 entity (ledger.ts ENTITY_SCHOOL_NOTICE와 같음) */
    static final String ENTITY_SCHOOL_NOTICE = "school_notice";

    static final String SENT_BY_WORKER = "worker";

    /** 옛 워커 기록(SharedPreferences seen_item_ids)을 옮겼다는 meta 표시. 값 바꾸지 말 것 */
    static final String META_WORKER_SEEN_IMPORT = "lg_worker_seen_import_v1";
    /** 옛 학교 공지 워커 알림 번호(school_notified)를 옮겼다는 meta 표시. 값 바꾸지 말 것 */
    static final String META_WORKER_SCHOOL_IMPORT = "lg_worker_school_import_v1";
    /** 이 종류의 기준 목록을 한 번 기록했다는 meta 표시 (ledger.ts seededMetaKey와 같음). 없으면 첫 회차는 기록만 하고 알리지 않음 */
    static final String META_SEEDED_PREFIX = "lg_seeded_";

    /** 지금 로그인한 계정 해시(64자리). 아이디 원문은 저장하지 않는다 */
    static final String PREF_ACTIVE_ACCOUNT = "active_account_hash";
    /** seen_item_ids가 어느 계정 것인지: 장부가 생긴 뒤 처음 활성화된 계정. 다른 계정 전환·로그아웃 시 빈 값으로 무효화 */
    static final String PREF_LEGACY_SEEN_OWNER = "legacy_seen_owner_hash";

    static final String SQL_SEEN_INSERT =
            "INSERT OR IGNORE INTO lg_seen (kind, item_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)";
    static final String SQL_SEEN_TOUCH =
            "UPDATE lg_seen SET last_seen_at = ? WHERE kind = ? AND item_key = ?";
    static final String SQL_SEEN_KEYS =
            "SELECT item_key FROM lg_seen WHERE kind = ?";
    static final String SQL_SEEN_ONE =
            "SELECT 1 AS hit FROM lg_seen WHERE kind = ? AND item_key = ?";
    static final String SQL_CLAIM_REMINDER =
            "INSERT OR IGNORE INTO lg_sent_reminder (reminder_key, item_key, due_at, sent_at) VALUES (?, ?, ?, ?)";
    static final String SQL_CLAIM_NOTIFICATION =
            "INSERT OR IGNORE INTO lg_notification_log (notif_key, entity, channel, sent_at, sent_by) VALUES (?, ?, ?, ?, ?)";
    static final String SQL_META_GET =
            "SELECT value FROM meta WHERE key = ?";
    static final String SQL_META_PUT =
            "INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)";
    static final String SQL_META_DELETE =
            "DELETE FROM meta WHERE key = ?";
    static final String SQL_SCHOOL_READ =
            "SELECT source_id, worker_notified_no FROM lg_school_baseline WHERE worker_notified_no IS NOT NULL";
    static final String SQL_SCHOOL_BASELINE_ONE =
            "SELECT last_seen_no, worker_notified_no FROM lg_school_baseline WHERE source_id = ?";
    static final String SQL_SCHOOL_INSERT =
            "INSERT OR IGNORE INTO lg_school_baseline (source_id, worker_notified_no, set_at) VALUES (?, ?, ?)";
    static final String SQL_SCHOOL_RAISE =
            "UPDATE lg_school_baseline SET worker_notified_no = ?, set_at = ? "
                    + "WHERE source_id = ? AND (worker_notified_no IS NULL OR worker_notified_no < ?)";
    static final String SQL_TODO_LAST_OK =
            "SELECT last_ok_at FROM sync_state WHERE source = 'lms_todo'";

    private LedgerDb() {
    }

    /** 계정 DB 하나에 대한 읽기·쓰기. 실제는 store(ctx, account), 단위 테스트는 가짜 구현 */
    interface Store {
        JSONArray query(String sql, JSONArray params) throws JSONException;

        /** 트랜잭션 하나로 실행하고 바뀐 행 수. 계정 파일이 없으면 아무것도 하지 않고 0 */
        long batch(JSONArray statements) throws JSONException;
    }

    static Store store(Context context, String account) {
        LocalDbHelper db = LocalDbHelper.get(context);
        return new Store() {
            @Override
            public JSONArray query(String sql, JSONArray params) throws JSONException {
                return db.queryIfExists(account, sql, params);
            }

            @Override
            public long batch(JSONArray statements) throws JSONException {
                JSONObject r = db.batchIfExists(account, statements);
                return r == null ? 0 : r.optLong("changes", 0L);
            }
        };
    }

    static JSONArray params(Object... values) {
        JSONArray a = new JSONArray();
        for (Object v : values) a.put(v == null ? JSONObject.NULL : v);
        return a;
    }

    static JSONObject stmt(String sql, Object... values) throws JSONException {
        return new JSONObject().put("sql", sql).put("params", params(values));
    }

    // ---- 활성 계정 ----

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(BackgroundSyncWorker.PREFS_NAME, Context.MODE_PRIVATE);
    }

    /** 지금 로그인한 계정 해시. 로그아웃·로그인 전이면 null */
    static String activeAccount(Context context) {
        String v = prefs(context).getString(PREF_ACTIVE_ACCOUNT, null);
        return isAccountHash(v) ? v : null;
    }

    /** 게스트('guest')는 활성 계정이 될 수 없다: 알람·워커는 로그인한 계정만 다룸 */
    static boolean isAccountHash(String v) {
        return LocalDbSql.isValidAccount(v) && !LocalDbSql.GUEST.equals(v);
    }

    /** v2에서 활성 계정을 한 번이라도 설정·해제한 적이 있는지 (false면 v1.x 업데이트 직후 앱 미실행 상태) */
    static boolean hasEverActivated(Context context) {
        return prefs(context).contains(PREF_LEGACY_SEEN_OWNER);
    }

    /** null이면 해제. 바뀌었으면 true. 로그아웃·계정 전환은 이어서 파일을 지우거나 세션을 바꾸므로 바로 디스크에 쓴다 */
    @android.annotation.SuppressLint("ApplySharedPref")
    static boolean setActiveAccount(Context context, String account) {
        if (account != null && !isAccountHash(account)) throw new IllegalArgumentException("account는 64자리 hex 해시여야 합니다");
        SharedPreferences p = prefs(context);
        String before = p.getString(PREF_ACTIVE_ACCOUNT, null);
        SharedPreferences.Editor e = p.edit();
        if (account == null) {
            e.remove(PREF_ACTIVE_ACCOUNT);
            // 로그아웃 뒤에는 옛 전역 seen_item_ids·school_notified가 다른 계정이나 재로그인 계정에 재이관되지 않도록 영구 무효화
            e.putString(PREF_LEGACY_SEEN_OWNER, "");
            e.remove(SchoolNoticeChecker.PREF_SOURCES)
                    .remove(SchoolNoticeChecker.PREF_SEEN)
                    .remove(SchoolNoticeChecker.PREF_NOTIFIED)
                    .remove(SchoolNoticeChecker.PREF_APP_SEEN)
                    .remove(SchoolNoticeChecker.PREF_RESEED_IDS)
                    .remove(SchoolNoticeChecker.PREF_CHECKED_AT);
        } else {
            e.putString(PREF_ACTIVE_ACCOUNT, account);
            if (!p.contains(PREF_LEGACY_SEEN_OWNER)) {
                e.putString(PREF_LEGACY_SEEN_OWNER, account);
            } else if (before != null && !account.equals(before)) {
                // 계정 전환(A → B): 이전 계정의 워커 세션 쿠키·레거시 seen·학교 공지 레거시 번호·시딩 표식을 모두 비워 교차 오염 차단
                e.remove(BackgroundSyncWorker.PREF_SESSION_COOKIE)
                        .remove(BackgroundSyncWorker.PREF_SESSION_OK_AT)
                        .remove(BackgroundSyncWorker.PREF_SESSION_KICKED_AT)
                        .remove(BackgroundSyncWorker.PREF_SESSION_EXPIRED_AT)
                        .remove(BackgroundSyncWorker.PREF_SESSION_NET)
                        .remove(BackgroundSyncWorker.PREF_STOP_NOTIFIED)
                        .remove(BackgroundSyncWorker.PREF_SEEN_ITEM_IDS)
                        .remove(SchoolNoticeChecker.PREF_SEEN)
                        .remove(SchoolNoticeChecker.PREF_NOTIFIED)
                        .remove(SchoolNoticeChecker.PREF_APP_SEEN)
                        .remove(SchoolNoticeChecker.PREF_RESEED_IDS)
                        .remove(SchoolNoticeChecker.PREF_CHECKED_AT)
                        .putBoolean(BackgroundSyncWorker.PREF_HAS_SEEDED, false)
                        .putBoolean(BackgroundSyncWorker.PREF_NOTICES_SEEDED, false)
                        .putString(PREF_LEGACY_SEEN_OWNER, "");
            }
        }
        e.commit();
        return account == null ? before != null : !account.equals(before);
    }

    // ---- 키 (ledger.ts와 같은 모양이어야 중복이 막힌다) ----

    /** 마감이 연장되면 dueAt이 달라져 새 키가 된다 → 새 마감으로 다시 알림 */
    static String reminderKey(String srcKind, String srcId, String slot, long dueAt) {
        return srcKind + ":" + srcId + ":" + slot + ":" + dueAt;
    }

    static String reminderNotifKey(String reminderKey) {
        return "remind:" + reminderKey;
    }

    /** 새 과제·강의·공지 알림 */
    static String newItemNotifKey(String kind, String itemId) {
        return "new:" + kind + ":" + itemId;
    }

    /** 학교 공지 새 글 알림 (ledger.ts schoolNoticeNotifKey와 같음) */
    static String schoolNoticeNotifKey(String sourceId, String no) {
        return "new:" + ENTITY_SCHOOL_NOTICE + ":" + sourceId + ":" + no;
    }

    private static final Pattern ID_TYPE = Pattern.compile("_(assignment|lecture|quiz|material|board|notice)_");

    /** 종류가 섞인 옛 기록의 항목 id → lg_seen.kind (ledger.ts seenKindOfLegacyId와 같음) */
    static String seenKindOfLegacyId(String id) {
        Matcher m = ID_TYPE.matcher(id);
        if (!m.find()) return KIND_NOTICE;
        String t = m.group(1);
        return "assignment".equals(t) || "lecture".equals(t) || "quiz".equals(t) ? KIND_TODO : KIND_NOTICE;
    }

    /** 할 일 목록의 탭 → lg_seen.kind. 온라인 강의(tab2)만 따로 기록한다 */
    static String seenKindOfTab(String tab) {
        return "tab2".equals(tab) ? KIND_LECTURE : KIND_TODO;
    }

    // ---- lg_seen ----

    static Set<String> getSeenKeys(Store s, String kind) throws JSONException {
        JSONArray rows = s.query(SQL_SEEN_KEYS, params(kind));
        Set<String> out = new HashSet<>();
        for (int i = 0; i < rows.length(); i++) out.add(rows.getJSONObject(i).getString("item_key"));
        return out;
    }

    static boolean isSeen(Store s, String kind, String itemKey) throws JSONException {
        return s.query(SQL_SEEN_ONE, params(kind, itemKey)).length() > 0;
    }

    /** 본 것으로 기록. 처음 본 시각은 그대로 두고, 이 종류의 기준 목록이 있다고 표시 */
    static void markSeen(Store s, String kind, Collection<String> keys, long now) throws JSONException {
        JSONArray st = new JSONArray();
        for (String key : keys) {
            if (key == null || key.isEmpty()) continue;
            st.put(stmt(SQL_SEEN_INSERT, kind, key, now, now));
            st.put(stmt(SQL_SEEN_TOUCH, now, kind, key));
        }
        st.put(stmt(SQL_META_PUT, META_SEEDED_PREFIX + kind, String.valueOf(now)));
        s.batch(st);
    }

    static boolean isSeeded(Store s, String kind) throws JSONException {
        return s.query(SQL_META_GET, params(META_SEEDED_PREFIX + kind)).length() > 0;
    }

    /** 백그라운드 확인을 끔: 다시 켠 뒤 첫 회차는 그동안 쌓인 항목을 알리지 않고 기록만 하게 */
    static void clearSeeded(Store s) throws JSONException {
        s.batch(new JSONArray()
                .put(stmt(SQL_META_DELETE, META_SEEDED_PREFIX + KIND_TODO))
                .put(stmt(SQL_META_DELETE, META_SEEDED_PREFIX + KIND_LECTURE))
                .put(stmt(SQL_META_DELETE, META_SEEDED_PREFIX + KIND_NOTICE)));
    }

    // ---- 발송 선점 ----

    /** 이 알림을 보내도 되는지 (처음 선점했을 때만 true) */
    static boolean claimNotification(Store s, String notifKey, String entity, String channel, long now, String sentBy) throws JSONException {
        return s.batch(new JSONArray().put(stmt(SQL_CLAIM_NOTIFICATION, notifKey, entity, channel, now, sentBy))) == 1;
    }

    static boolean claimSentReminder(Store s, String reminderKey, String itemKey, long dueAt, long now) throws JSONException {
        return s.batch(new JSONArray().put(stmt(SQL_CLAIM_REMINDER, reminderKey, itemKey, dueAt, now))) == 1;
    }

    // ---- lg_school_baseline 워커 열 (7단계) ----

    /** 출처 id → 워커가 알린 가장 큰 글 번호 */
    static JSONObject readWorkerSchoolNotified(Store s) throws JSONException {
        JSONArray rows = s.query(SQL_SCHOOL_READ, params());
        JSONObject out = new JSONObject();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject r = rows.getJSONObject(i);
            out.put(r.getString("source_id"), r.getLong("worker_notified_no"));
        }
        return out;
    }

    /**
     * 워커 기준 번호 = MAX(last_seen_no, worker_notified_no). 둘 다 없거나 0 이하면 0 (첫 기준 설정 대상).
     * SQLite 스칼라 MAX(x, NULL)은 NULL이 되므로 Java에서 직접 비교한다.
     */
    static long readEffectiveSchoolBaseline(Store s, String sourceId) throws JSONException {
        JSONArray rows = s.query(SQL_SCHOOL_BASELINE_ONE, params(sourceId));
        if (rows.length() == 0) return 0L;
        JSONObject r = rows.getJSONObject(0);
        long lastSeen = r.isNull("last_seen_no") ? 0L : r.optLong("last_seen_no", 0L);
        long workerNotified = r.isNull("worker_notified_no") ? 0L : r.optLong("worker_notified_no", 0L);
        return Math.max(Math.max(lastSeen, 0L), Math.max(workerNotified, 0L));
    }

    /** 커질 때만 바꾼다. 앱이 쓰는 baseline_no·last_seen_no는 건드리지 않음 */
    static void writeWorkerSchoolNotified(Store s, String sourceId, long no, long now) throws JSONException {
        if (sourceId == null || sourceId.isEmpty() || no <= 0) return;
        s.batch(new JSONArray()
                .put(stmt(SQL_SCHOOL_INSERT, sourceId, no, now))
                .put(stmt(SQL_SCHOOL_RAISE, no, now, sourceId, no)));
    }

    /**
     * v1.x → v2 업데이트 시 옛 학교 공지 워커 알림 번호(PREF_NOTIFIED)만 lg_school_baseline.worker_notified_no로 1회 이전.
     * PREF_SEEN은 앱이 넘긴 번호가 섞여 있어 옮기지 않는다(앱 자기 알림 차단 방지).
     */
    static void importLegacySchoolOnce(Context context, String account) throws JSONException {
        if (!LocalDbHelper.get(context).exists(account)) return;
        SharedPreferences p = prefs(context);
        String owner = p.getString(PREF_LEGACY_SEEN_OWNER, "");
        boolean mine = !owner.isEmpty() && account.equals(owner);
        Map<String, Long> map = null;
        if (mine) {
            JSONObject notified = SchoolNoticeChecker.readMap(p, SchoolNoticeChecker.PREF_NOTIFIED);
            map = new java.util.HashMap<>();
            java.util.Iterator<String> it = notified.keys();
            while (it.hasNext()) {
                String id = it.next();
                long v = notified.optLong(id, 0L);
                if (v > 0) map.put(id, v);
            }
        }
        int n = importLegacySchool(store(context, account), map, System.currentTimeMillis());
        if (n >= 0) DebugLog.log(context, "db", "legacy school notified imported: " + n);
    }

    /** 옮긴 출처 수, 이미 옮겼으면 -1 */
    static int importLegacySchool(Store s, Map<String, Long> legacyNotified, long now) throws JSONException {
        if (s.query(SQL_META_GET, params(META_WORKER_SCHOOL_IMPORT)).length() > 0) return -1;
        List<JSONObject> st = new ArrayList<>();
        int n = 0;
        if (legacyNotified != null) {
            for (Map.Entry<String, Long> e : legacyNotified.entrySet()) {
                String id = e.getKey();
                Long no = e.getValue();
                if (id == null || id.isEmpty() || no == null || no <= 0) continue;
                st.add(stmt(SQL_SCHOOL_INSERT, id, no, now));
                st.add(stmt(SQL_SCHOOL_RAISE, no, now, id, no));
                n++;
            }
        }
        st.add(stmt(SQL_META_PUT, META_WORKER_SCHOOL_IMPORT, String.valueOf(now)));
        s.batch(new JSONArray(st));
        return n;
    }

    // ---- 옛 워커 기록 1회 이전 ----

    /**
     * 업데이트 뒤 앱이 할 일을 다시 받기 전에 워커가 먼저 깨어나도, 이미 알린 항목을 다시 알리지 않게 옛 기록을 lg_seen으로 옮긴다.
     * 표시와 데이터를 batch 하나로 넣어 몇 번을 불러도 한 번만 옮겨진다. 계정 파일이 없으면 아무것도 하지 않는다.
     */
    static void importLegacyWorkerSeenOnce(Context context, String account) throws JSONException {
        if (!LocalDbHelper.get(context).exists(account)) return;
        SharedPreferences p = prefs(context);
        String owner = p.getString(PREF_LEGACY_SEEN_OWNER, "");
        boolean mine = !owner.isEmpty() && account.equals(owner);
        Set<String> ids = mine ? p.getStringSet(BackgroundSyncWorker.PREF_SEEN_ITEM_IDS, null) : null;
        int n = importLegacySeen(store(context, account), ids,
                mine && p.getBoolean(BackgroundSyncWorker.PREF_HAS_SEEDED, false),
                mine && p.getBoolean(BackgroundSyncWorker.PREF_NOTICES_SEEDED, false),
                System.currentTimeMillis());
        if (n >= 0) DebugLog.log(context, "db", "legacy worker seen imported: " + n);
    }

    /** 옮긴 항목 수, 이미 옮겼으면 -1 */
    static int importLegacySeen(Store s, Collection<String> ids, boolean todoSeeded, boolean noticeSeeded, long now) throws JSONException {
        if (s.query(SQL_META_GET, params(META_WORKER_SEEN_IMPORT)).length() > 0) return -1;
        List<JSONObject> st = new ArrayList<>();
        if (ids != null) {
            for (String id : ids) {
                if (id != null && !id.isEmpty()) st.add(stmt(SQL_SEEN_INSERT, seenKindOfLegacyId(id), id, now, now));
            }
        }
        int n = st.size();
        if (todoSeeded) st.add(stmt(SQL_META_PUT, META_SEEDED_PREFIX + KIND_TODO, String.valueOf(now)));
        if (noticeSeeded) st.add(stmt(SQL_META_PUT, META_SEEDED_PREFIX + KIND_NOTICE, String.valueOf(now)));
        st.add(stmt(SQL_META_PUT, META_WORKER_SEEN_IMPORT, String.valueOf(now)));
        s.batch(new JSONArray(st));
        return n;
    }

    /** 앱이 할 일 목록을 마지막으로 성공적으로 받은 시각 (없으면 0) */
    static long lastTodoSyncAt(Store s) throws JSONException {
        JSONArray rows = s.query(SQL_TODO_LAST_OK, params());
        return rows.length() == 0 ? 0L : rows.getJSONObject(0).optLong("last_ok_at", 0L);
    }
}
