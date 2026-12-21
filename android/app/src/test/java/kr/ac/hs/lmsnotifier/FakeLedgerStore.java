package kr.ac.hs.lmsnotifier;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * LedgerDb의 문장만 흉내 내는 메모리 저장소 (JVM에는 Android SQLite가 없음).
 * 실제 SQL 동작은 tests/test_ledger.mjs가 같은 상수를 SQLite로 실행해 확인하고, 여기서는 Java 쪽 키·매개변수 순서·판정 흐름을 본다.
 */
final class FakeLedgerStore implements LedgerDb.Store {
    final Map<String, List<Object>> seen = new HashMap<>();
    final Map<String, List<Object>> reminders = new HashMap<>();
    final Map<String, List<Object>> notifications = new HashMap<>();
    final Map<String, Object> meta = new HashMap<>();
    final Map<String, Long> school = new HashMap<>();
    final Map<String, Long> schoolLastSeen = new HashMap<>();
    /** false면 계정 파일이 없는 것처럼 동작 */
    boolean fileExists = true;
    int batches;

    private static List<Object> list(JSONArray p) throws JSONException {
        List<Object> out = new ArrayList<>();
        for (int i = 0; i < p.length(); i++) out.add(p.get(i));
        return out;
    }

    @Override
    public JSONArray query(String sql, JSONArray params) throws JSONException {
        JSONArray out = new JSONArray();
        if (!fileExists) return out;
        List<Object> p = list(params);
        switch (sql) {
            case LedgerDb.SQL_META_GET:
                if (meta.containsKey((String) p.get(0))) out.put(new JSONObject().put("value", meta.get((String) p.get(0))));
                return out;
            case LedgerDb.SQL_SEEN_KEYS:
                for (List<Object> r : seen.values()) if (r.get(0).equals(p.get(0))) out.put(new JSONObject().put("item_key", r.get(1)));
                return out;
            case LedgerDb.SQL_SEEN_ONE:
                if (seen.containsKey(p.get(0) + "|" + p.get(1))) out.put(new JSONObject().put("hit", 1));
                return out;
            case LedgerDb.SQL_SCHOOL_READ:
                for (Map.Entry<String, Long> e : school.entrySet()) {
                    out.put(new JSONObject().put("source_id", e.getKey()).put("worker_notified_no", e.getValue()));
                }
                return out;
            case LedgerDb.SQL_SCHOOL_BASELINE_ONE: {
                String id = (String) p.get(0);
                Long lastSeen = schoolLastSeen.get(id);
                Long workerNo = school.get(id);
                if (lastSeen != null || workerNo != null) {
                    out.put(new JSONObject()
                            .put("last_seen_no", lastSeen == null ? JSONObject.NULL : lastSeen)
                            .put("worker_notified_no", workerNo == null ? JSONObject.NULL : workerNo));
                }
                return out;
            }
            default:
                throw new AssertionError("모르는 조회: " + sql);
        }
    }

    @Override
    public long batch(JSONArray statements) throws JSONException {
        if (!fileExists) return 0;
        batches++;
        long changes = 0;
        for (int i = 0; i < statements.length(); i++) {
            JSONObject st = statements.getJSONObject(i);
            changes += run(st.getString("sql"), list(st.getJSONArray("params")));
        }
        return changes;
    }

    private static long insert(Map<String, List<Object>> table, String key, List<Object> row) {
        return table.putIfAbsent(key, row) == null ? 1 : 0;
    }

    private long run(String sql, List<Object> p) {
        switch (sql) {
            case LedgerDb.SQL_SEEN_INSERT:
                return insert(seen, p.get(0) + "|" + p.get(1), new ArrayList<>(p));
            case LedgerDb.SQL_SEEN_TOUCH: {
                List<Object> row = seen.get(p.get(1) + "|" + p.get(2));
                if (row == null) return 0;
                row.set(3, p.get(0));
                return 1;
            }
            case LedgerDb.SQL_CLAIM_REMINDER:
                return insert(reminders, (String) p.get(0), p);
            case LedgerDb.SQL_CLAIM_NOTIFICATION:
                return insert(notifications, (String) p.get(0), p);
            case LedgerDb.SQL_META_PUT:
                return meta.putIfAbsent((String) p.get(0), p.get(1)) == null ? 1 : 0;
            case LedgerDb.SQL_META_DELETE:
                return meta.remove((String) p.get(0)) == null ? 0 : 1;
            case LedgerDb.SQL_SCHOOL_INSERT:
                return school.putIfAbsent((String) p.get(0), ((Number) p.get(1)).longValue()) == null ? 1 : 0;
            case LedgerDb.SQL_SCHOOL_RAISE: {
                Long cur = school.get((String) p.get(2));
                long no = ((Number) p.get(0)).longValue();
                if (cur == null || cur >= no || !p.get(3).equals(p.get(0))) return 0;
                school.put((String) p.get(2), no);
                return 1;
            }
            default:
                throw new AssertionError("모르는 문장: " + sql + " " + Arrays.toString(p.toArray()));
        }
    }
}
