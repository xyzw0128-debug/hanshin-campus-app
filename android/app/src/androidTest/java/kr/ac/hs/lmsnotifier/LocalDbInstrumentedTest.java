package kr.ac.hs.lmsnotifier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * 실제 Android SQLite에서 LocalDbHelper 확인 (docs/db-redesign.md 1단계 검증 기준).
 * 실행: cd android && ./gradlew connectedDebugAndroidTest (에뮬레이터 lmsTest(API 26)·lmsTest36)
 * 테스트 전용 계정 해시만 쓰고 끝나면 지운다. 게스트 파일에는 쓰지 않는다.
 */
@RunWith(AndroidJUnit4.class)
public class LocalDbInstrumentedTest {
    private static final String TAG = "LocalDbTest";
    private static final long HOT_PREFETCH_BUDGET_MS = 150;

    private Context ctx;
    private LocalDbHelper db;
    private final String A = LocalDbSql.accountHash("instrumented-test-a");
    private final String B = LocalDbSql.accountHash("instrumented-test-b");
    /** A와 앞 8자리가 같은 다른 계정 */
    private final String X = A.substring(0, 8) + "ffffffffffffffffffffffffffffffffffffffffffffffffffffffff";

    @Before
    public void setUp() {
        ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        db = LocalDbHelper.get(ctx);
        cleanup();
    }

    @After
    public void cleanup() {
        db.deleteAccount(A);
        db.deleteAccount(B);
        db.deleteAccount(X);
    }

    private static JSONObject stmt(String sql, Object... params) throws Exception {
        JSONArray p = new JSONArray();
        for (Object o : params) p.put(o == null ? JSONObject.NULL : o);
        return new JSONObject().put("sql", sql).put("params", p);
    }

    private static JSONArray list(JSONObject... s) {
        JSONArray a = new JSONArray();
        for (JSONObject o : s) a.put(o);
        return a;
    }

    private JSONArray q(String account, String sql, Object... params) throws Exception {
        JSONArray p = new JSONArray();
        for (Object o : params) p.put(o);
        return db.query(account, sql, p);
    }

    @Test
    public void migrationAndTypes() throws Exception {
        assertEquals(1L, q(A, "PRAGMA user_version").getJSONObject(0).getLong("user_version"));
        assertEquals("wal", q(A, "PRAGMA journal_mode").getJSONObject(0).getString("journal_mode"));
        assertEquals(A, q(A, "SELECT value FROM meta WHERE key = 'account_hash'").getJSONObject(0).getString("value"));
        assertEquals(1, q(A, "SELECT name FROM sqlite_master WHERE type = 'view' AND name = 'v_agenda'").length());
        assertEquals(20L, q(A, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name <> 'android_metadata' AND name NOT LIKE 'sqlite_%'").getJSONObject(0).getLong("n"));

        long big = 4102444799999L;
        db.batch(A, list(stmt("INSERT INTO rc_todo(item_id, kind, title, due_at, submitted, progress, gone_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                "T1", "lecture", "it's ; ok", big, true, 37.5, null)));
        JSONObject r = q(A, "SELECT title, due_at, typeof(due_at) AS td, submitted, progress, gone_at FROM rc_todo WHERE due_at = ?", big).getJSONObject(0);
        assertEquals("it's ; ok", r.getString("title"));
        assertEquals(big, r.getLong("due_at"));
        assertEquals("integer", r.getString("td"));
        assertEquals(1L, r.getLong("submitted"));
        assertEquals(37.5, r.getDouble("progress"), 0.0);
        assertTrue(r.isNull("gone_at"));

        // 다시 열어도(마이그레이션 재실행) 그대로
        db.closeAll();
        assertEquals(1L, q(A, "PRAGMA user_version").getJSONObject(0).getLong("user_version"));
        assertEquals(1L, q(A, "SELECT COUNT(*) AS n FROM rc_todo").getJSONObject(0).getLong("n"));
    }

    @Test
    public void guardsAndRollback() throws Exception {
        for (String bad : new String[] {"DELETE FROM rc_todo", "SELECT 1; DROP TABLE rc_todo", "PRAGMA user_version = 9"}) {
            try {
                q(A, bad);
                fail("거부해야 함: " + bad);
            } catch (IllegalArgumentException expected) {
                // 읽기 전용
            }
        }
        try {
            db.batch("../bad", new JSONArray());
            fail("잘못된 account는 빈 batch에서도 거부해야 함");
        } catch (IllegalArgumentException expected) {
            // account 형식 검사
        }
        // DDL(st.execute) 경로 확인 (DML change count 를 오염시키지 않음)
        JSONObject ddl = db.batch(A, list(
                stmt("CREATE TABLE tmp_ddl_check (id INTEGER PRIMARY KEY)"),
                stmt("DROP TABLE tmp_ddl_check")));
        assertEquals(0L, ddl.getLong("changes"));
        long seq = db.currentSeq();
        try {
            db.batch(A, list(
                    stmt("INSERT INTO rc_todo(item_id, kind) VALUES (?, ?)", "T1", "assignment"),
                    stmt("INSERT INTO lg_seen(kind, item_key) VALUES (?, ?)", "todo", "T1"),
                    stmt("INSERT INTO rc_todo(item_id, kind) VALUES (?, ?)", "T1", "assignment")));
            fail("PK 중복이면 실패해야 함");
        } catch (RuntimeException expected) {
            // SQLiteConstraintException
        }
        assertEquals(0L, q(A, "SELECT COUNT(*) AS n FROM rc_todo").getJSONObject(0).getLong("n"));
        assertEquals(0L, q(A, "SELECT COUNT(*) AS n FROM lg_seen").getJSONObject(0).getLong("n"));
        assertEquals(seq, db.currentSeq());

        JSONObject ok = db.batch(A, list(
                stmt("INSERT OR IGNORE INTO lg_seen(kind, item_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)", "todo", "T1", 100L, 100L),
                stmt("UPDATE lg_seen SET last_seen_at = ? WHERE kind = ? AND item_key = ?", 100L, "todo", "T1")));
        assertEquals(2L, ok.getLong("changes"));
        assertEquals("lg_seen", ok.getJSONArray("tables").getString(0));
        JSONObject again = db.batch(A, list(
                stmt("INSERT OR IGNORE INTO lg_seen(kind, item_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)", "todo", "T1", 300L, 300L),
                stmt("UPDATE lg_seen SET last_seen_at = ? WHERE kind = ? AND item_key = ?", 300L, "todo", "T1")));
        assertEquals(1L, again.getLong("changes"));
        JSONObject seen = q(A, "SELECT first_seen_at, last_seen_at FROM lg_seen").getJSONObject(0);
        assertEquals(100L, seen.getLong("first_seen_at"));
        assertEquals(300L, seen.getLong("last_seen_at"));

        JSONArray send = list(stmt("INSERT OR IGNORE INTO lg_notification_log(notif_key, sent_at, sent_by) VALUES (?, ?, ?)", "new:T1", 1L, "app"));
        assertEquals(1L, db.batch(A, send).getLong("changes"));
        assertEquals(0L, db.batch(A, send).getLong("changes"));
        assertEquals("[\"lg_notification_log\",\"lg_seen\"]", new JSONArray(db.changesSince(seq)).toString());
    }

    @Test
    public void agendaView() throws Exception {
        long d = 1734400000000L;
        db.batch(A, list(
                stmt("INSERT INTO rc_todo(item_id, course_name, kind, title, due_at, submitted, gone_at) VALUES (?, ?, ?, ?, ?, ?, ?)", "T_active", "자료구조", "assignment", "a", d + 1000, 0, null),
                stmt("INSERT INTO rc_todo(item_id, kind, title, due_at, submitted, gone_at) VALUES (?, ?, ?, ?, ?, ?)", "T_sub", "assignment", "b", d + 2000, 1, null),
                stmt("INSERT INTO rc_todo(item_id, kind, title, due_at, submitted, gone_at) VALUES (?, ?, ?, ?, ?, ?)", "T_gone", "assignment", "c", d + 3000, 0, d),
                stmt("INSERT INTO rc_todo(item_id, kind, title, due_at, submitted, gone_at) VALUES (?, ?, ?, ?, ?, ?)", "T_hidden", "assignment", "e", d + 4000, 0, null),
                stmt("INSERT INTO rc_event(src_kind, src_id, title, due_at, eligible, alert_on) VALUES (?, ?, ?, ?, ?, ?)", "hp_schedule", "E_on", "f", d + 1500, 1, 0),
                stmt("INSERT INTO rc_event(src_kind, src_id, title, due_at, eligible, alert_on) VALUES (?, ?, ?, ?, ?, ?)", "hp_schedule", "E_dup", "g", d + 1500, 0, 1),
                stmt("INSERT INTO us_item_flag(kind, item_key, flag) VALUES (?, ?, ?)", "todo", "T_hidden", "hidden"),
                stmt("INSERT INTO us_alert_override(src_kind, src_id, alert_on) VALUES (?, ?, ?)", "hp_schedule", "E_on", 1)));
        JSONArray rows = q(A, "SELECT src_id, course_name, alert_on FROM v_agenda ORDER BY due_at");
        assertEquals(2, rows.length());
        assertEquals("T_active", rows.getJSONObject(0).getString("src_id"));
        assertEquals("자료구조", rows.getJSONObject(0).getString("course_name"));
        assertEquals("E_on", rows.getJSONObject(1).getString("src_id"));
        assertTrue(rows.getJSONObject(1).isNull("course_name"));
        assertEquals(1L, rows.getJSONObject(1).getLong("alert_on"));
    }

    @Test
    public void accountIsolationCollisionAndLogout() throws Exception {
        db.batch(A, list(stmt("INSERT INTO us_read(kind, item_key) VALUES (?, ?)", "n", "A")));
        db.batch(B, list(stmt("INSERT INTO us_read(kind, item_key) VALUES (?, ?)", "n", "B")));
        db.batch(X, list(stmt("INSERT INTO us_read(kind, item_key) VALUES (?, ?)", "n", "X")));
        assertEquals("A", q(A, "SELECT item_key FROM us_read").getJSONObject(0).getString("item_key"));
        assertEquals("B", q(B, "SELECT item_key FROM us_read").getJSONObject(0).getString("item_key"));
        assertEquals("X", q(X, "SELECT item_key FROM us_read").getJSONObject(0).getString("item_key"));
        assertEquals(1, q(A, "SELECT item_key FROM us_read").length());

        String tag = A.substring(0, 8);
        File base = new File(db.resolvePath(A));
        assertEquals("hs_app_" + tag + ".db", base.getName());
        assertEquals("hs_app_" + tag + "_2.db", new File(db.resolvePath(X)).getName());
        assertTrue(new File(base.getPath() + "-wal").exists());

        // 게스트 파일은 읽기만 (실제 앱 데이터일 수 있음)
        q("guest", "SELECT COUNT(*) AS n FROM meta");
        File guest = new File(db.resolvePath("guest"));
        assertTrue(guest.exists());

        assertTrue(db.deleteAccount(A));
        for (String suf : new String[] {"", "-wal", "-shm", "-journal"}) {
            assertFalse(suf + " 남음", new File(base.getPath() + suf).exists());
        }
        assertFalse(db.deleteAccount("guest"));
        assertTrue(guest.exists());

        // 빈 자리가 생겨도 X는 _2 그대로, 재시작 뒤에도
        db.closeAll();
        assertEquals("hs_app_" + tag + "_2.db", new File(db.resolvePath(X)).getName());
        assertEquals("X", q(X, "SELECT item_key FROM us_read").getJSONObject(0).getString("item_key"));
        assertEquals(0L, q(A, "SELECT COUNT(*) AS n FROM us_read").getJSONObject(0).getLong("n"));
    }

    /** 화면을 열 때 한 번에 읽는 양(할 일 300·일정 200·과목 공지 300·학교 공지 200)을 읽는 시간 */
    @Test
    public void hotPrefetchTiming() throws Exception {
        long d = 1734400000000L;
        JSONArray s = new JSONArray();
        for (int i = 0; i < 20; i++) s.put(stmt("INSERT INTO rc_course(course_id, title, raw_json) VALUES (?, ?, ?)", "C" + i, "과목 " + i, "{\"k\":" + i + "}"));
        for (int i = 0; i < 300; i++) {
            s.put(stmt("INSERT INTO rc_todo(item_id, course_id, kind, title, due_at, submitted, progress, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    "T" + i, "C" + (i % 20), i % 3 == 0 ? "assignment" : "lecture", "할 일 제목 " + i, d + i * 3600000L, i % 5 == 0 ? 1 : 0, (i % 100) * 1.0,
                    "{\"url\":\"https://lms.example/item/" + i + "\",\"note\":\"가나다라마바사가나다라마바사가나다라마바사가나다라마바사가나다라마바사\"}"));
        }
        for (int i = 0; i < 200; i++) {
            s.put(stmt("INSERT INTO rc_event(src_kind, src_id, title, category, dedup_key, starts_at, due_at, eligible, alert_on, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    i % 2 == 0 ? "hp_schedule" : "eroom", "E" + i, "일정 " + i, "수강", "k" + i, d + i * 7200000L - 86400000L, d + i * 7200000L, i % 7 == 0 ? 0 : 1, i % 2, "{\"m\":" + i + "}"));
        }
        for (int i = 0; i < 300; i++) {
            s.put(stmt("INSERT INTO rc_course_notice(notice_id, course_id, course_name, title, author, posted_at, summary_lines, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    "N" + i, "C" + (i % 20), "과목 " + (i % 20), "공지 제목 " + i, "교수", d - i * 3600000L, "첫 줄\n둘째 줄\n셋째 줄", "{\"i\":" + i + "}"));
        }
        for (int i = 0; i < 200; i++) {
            s.put(stmt("INSERT INTO rc_school_notice(source_id, no, no_num, title, posted_on, url) VALUES (?, ?, ?, ?, ?, ?)",
                    "src" + (i % 8), String.valueOf(1000 + i), 1000 + i, "학교 공지 " + i, "2026.12.17", "https://www.example/" + i));
        }
        // 150개 읽음(is_read 1) + 그중 일부를 다시 '안 읽음'(is_read 0)으로 명시
        for (int i = 0; i < 150; i++) s.put(stmt("INSERT INTO us_read(kind, item_key, is_read) VALUES (?, ?, ?)", "notice", "N" + i, i % 10 == 0 ? 0 : 1));
        long w0 = System.nanoTime();
        db.batch(A, s);
        long writeMs = (System.nanoTime() - w0) / 1_000_000;

        // 앱 재시작처럼 닫았다 연 뒤 첫 읽기 전에 파일을 여는 시간은 따로 잰다
        db.closeAll();
        long o0 = System.nanoTime();
        q(A, "SELECT 1 AS x");
        long openMs = (System.nanoTime() - o0) / 1_000_000;

        long t0 = System.nanoTime();
        int total = 0;
        total += q(A, "SELECT * FROM v_agenda WHERE due_at BETWEEN ? AND ? ORDER BY due_at", d - 86400000L * 30, d + 86400000L * 90).length();
        total += q(A, "SELECT course_id, title, raw_json FROM rc_course").length();
        JSONArray notices = q(A, "SELECT n.notice_id, n.course_id, n.course_name, n.title, n.posted_at, n.summary_lines, COALESCE(r.is_read, 0) AS is_read "
                + "FROM rc_course_notice n LEFT JOIN us_read r ON r.kind = 'notice' AND r.item_key = n.notice_id ORDER BY n.posted_at DESC");
        total += notices.length();
        total += q(A, "SELECT source_id, no, title, posted_on, url FROM rc_school_notice ORDER BY source_id, no_num DESC").length();
        total += q(A, "SELECT item_id, course_id, kind, title, due_at, submitted, progress, raw_json FROM rc_todo").length();
        long readMs = (System.nanoTime() - t0) / 1_000_000;

        int readCount = 0;
        for (int i = 0; i < notices.length(); i++) if (notices.getJSONObject(i).getLong("is_read") == 1L) readCount++;
        assertEquals("is_read = 1 만 읽음 (명시적 안 읽음 15개 제외)", 135, readCount);
        Log.i(TAG, "hot prefetch: rows=" + total + " read=" + readMs + "ms open=" + openMs + "ms write(1370 stmts)=" + writeMs + "ms");
        assertTrue("읽은 행 " + total, total > 1000);
        assertTrue("Hot 프리페치 " + readMs + "ms > " + HOT_PREFETCH_BUDGET_MS + "ms", readMs <= HOT_PREFETCH_BUDGET_MS);
    }

    private static void deleteSideFiles(File base) {
        for (String suf : new String[] {"", "-wal", "-shm", "-journal"}) {
            File f = new File(base.getPath() + suf);
            if (f.exists()) f.delete();
        }
    }

    private static byte[] readAll(File f) throws Exception {
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            byte[] b = new byte[(int) raf.length()];
            raf.readFully(b);
            return b;
        }
    }

    /**
     * 1번 자리에 손상·비-SQLite 파일이 있어도 지우지 않고 _2.db를 연다 (DefaultDatabaseErrorHandler 자동 삭제 차단).
     * (1) SQLite가 아닌 가비지, (2) 헤더는 정상이고 데이터 페이지만 깨진 DB(읽는 중 SQLITE_CORRUPT → onCorruption 경로)
     */
    @Test
    public void corruptFileInFirstSlotIsKept() throws Exception {
        byte[] garbage = new byte[8192];
        byte[] text = "not a sqlite database, 손상된 파일".getBytes(StandardCharsets.UTF_8);
        for (int i = 0; i < garbage.length; i++) garbage[i] = text[i % text.length];
        checkCorruptFirstSlot("비-SQLite 가비지", garbage);
        checkCorruptFirstSlot("데이터 페이지 손상", corruptPagesDb());
    }

    /** meta 테이블(2번 페이지부터)에 다른 주인 기록이 있는 DB를 만들고 1번 페이지(스키마) 뒤를 모두 깨뜨린 바이트 */
    private byte[] corruptPagesDb() throws Exception {
        File tmp = new File(ctx.getCacheDir(), "corrupt-src.db");
        deleteSideFiles(tmp);
        try (android.database.sqlite.SQLiteDatabase raw = android.database.sqlite.SQLiteDatabase.openOrCreateDatabase(tmp, null)) {
            raw.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value TEXT)");
            raw.execSQL("INSERT INTO meta(key, value) VALUES ('account_hash', ?)", new Object[] {B});
            raw.execSQL("CREATE TABLE filler (x TEXT)");
            for (int i = 0; i < 50; i++) raw.execSQL("INSERT INTO filler VALUES (?)", new Object[] {"가나다라마바사아자차카타파하" + i});
        }
        byte[] bytes = readAll(tmp);
        deleteSideFiles(tmp);
        int pageSize = ((bytes[16] & 0xff) << 8) | (bytes[17] & 0xff);
        if (pageSize == 1) pageSize = 65536;
        assertTrue("2쪽 이상이어야 함", bytes.length > pageSize);
        for (int i = pageSize; i < bytes.length; i++) bytes[i] = (byte) 0xA5;
        return bytes;
    }

    private void checkCorruptFirstSlot(String label, byte[] content) throws Exception {
        String tag = A.substring(0, 8);
        File dir = new File(db.resolvePath("guest")).getParentFile();
        File first = new File(dir, "hs_app_" + tag + ".db");
        File second = new File(dir, "hs_app_" + tag + "_2.db");
        db.closeAll();
        deleteSideFiles(first);
        deleteSideFiles(second);
        try {
            try (FileOutputStream out = new FileOutputStream(first)) {
                out.write(content);
            }
            assertEquals(label, second.getAbsolutePath(), db.resolvePath(A));
            db.batch(A, list(stmt("INSERT INTO us_read(kind, item_key) VALUES (?, ?)", "n", "A")));
            assertEquals(label, 1L, q(A, "SELECT COUNT(*) AS n FROM us_read").getJSONObject(0).getLong("n"));
            assertTrue(label + ": 손상 파일이 지워짐", first.exists());
            assertTrue(label + ": 손상 파일 내용이 바뀜", Arrays.equals(content, readAll(first)));
        } finally {
            db.deleteAccount(A);
            db.closeAll();
            deleteSideFiles(first);
            deleteSideFiles(second);
        }
    }

    /** SQLite 헤더 18·19번째 바이트(쓰기·읽기 형식 버전)가 2 = WAL 모드 */
    private static void assertWalHeader(File f) throws Exception {
        byte[] header = new byte[20];
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            raf.readFully(header);
        }
        assertEquals("WAL 쓰기 형식이 풀림", 2, header[18]);
        assertEquals("WAL 읽기 형식이 풀림", 2, header[19]);
    }

    /** 닫힌 다른 계정 WAL DB를 살펴봐도(충돌 계정 자리 찾기) 그 파일의 WAL 모드가 유지된다 */
    @Test
    public void probingClosedWalDbKeepsWalMode() throws Exception {
        db.batch(A, list(stmt("INSERT INTO us_read(kind, item_key) VALUES (?, ?)", "n", "A")));
        File base = new File(db.resolvePath(A));
        db.closeAll();
        // -shm 이 없으면 읽기 전용 열기가 실패해 읽기/쓰기 폴백 경로를 탄다
        new File(base.getPath() + "-shm").delete();
        try {
            // X는 A와 앞 8자리가 같아 A 파일을 열어 주인을 확인한 뒤 _2를 고른다
            assertEquals("hs_app_" + A.substring(0, 8) + "_2.db", new File(db.resolvePath(X)).getName());
            db.closeAll();
            assertWalHeader(base);

            // 폴백(읽기/쓰기) 경로를 직접: 에뮬레이터에서는 읽기 전용 열기가 대개 성공해 위에서 폴백을 타지 않는다
            db.closeAll();
            new File(base.getPath() + "-shm").delete();
            try (android.database.sqlite.SQLiteDatabase raw = LocalDbHelper.openForProbe(base, false)) {
                try (android.database.Cursor c = raw.rawQuery("SELECT value FROM meta WHERE key = 'account_hash'", null)) {
                    assertTrue(c.moveToFirst());
                    assertEquals(A, c.getString(0));
                }
            }
            assertWalHeader(base);
            assertEquals("A", q(A, "SELECT item_key FROM us_read").getJSONObject(0).getString("item_key"));
        } finally {
            db.deleteAccount(A);
            db.deleteAccount(X);
        }
    }

    // ---- 6단계: 공용 장부·손상 백업·파일 되살리기 방지 ----

    private File fileOfA() {
        return ctx.getDatabasePath(LocalDbSql.accountFileName(A, 1));
    }

    /** 로그아웃으로 지운 파일을 워커·알람·위젯이 되살리지 않는다 */
    @Test
    public void ifExistsNeverCreatesFile() throws Exception {
        assertFalse(db.exists(A));
        assertEquals(0, db.queryIfExists(A, "SELECT item_id FROM rc_todo", new JSONArray()).length());
        assertTrue(db.batchIfExists(A, list(stmt("INSERT INTO lg_seen(kind, item_key) VALUES (?, ?)", "lms_todo", "x"))) == null);
        LedgerDb.Store s = LedgerDb.store(ctx, A);
        assertFalse(LedgerDb.claimNotification(s, "k", "lms_todo", "ch", 1L, LedgerDb.SENT_BY_WORKER));
        LedgerDb.importLegacyWorkerSeenOnce(ctx, A);
        assertFalse("파일을 만들면 안 됨", fileOfA().exists());

        db.batch(A, list(stmt("INSERT INTO lg_seen(kind, item_key) VALUES (?, ?)", "lms_todo", "x")));
        assertTrue(db.exists(A));
        assertEquals(1, db.queryIfExists(A, "SELECT item_key FROM lg_seen", new JSONArray()).length());
        assertTrue(db.deleteAccount(A));
        assertFalse(db.exists(A));
        assertEquals(0, db.queryIfExists(A, "SELECT item_key FROM lg_seen", new JSONArray()).length());
        assertFalse(fileOfA().exists());
    }

    /** 손상되면 지우지 않고 옮겨 두며, 다음 열기에서 빈 DB로 다시 시작한다 */
    @Test
    public void corruptionKeepsBackupAndReopensEmpty() throws Exception {
        db.batch(A, list(stmt("INSERT INTO us_read(kind, item_key) VALUES (?, ?)", "n", "keep-me")));
        File file = new File(db.resolvePath(A));
        LocalDbHelper.BACKUP_ON_CORRUPTION.onCorruption(db.open(A));
        assertFalse(file.exists());
        assertEquals(1, CorruptDbBackup.stamps(file).size());

        assertEquals(0, q(A, "SELECT item_key FROM us_read").length());
        assertEquals(A, q(A, "SELECT value FROM meta WHERE key = 'account_hash'").getJSONObject(0).getString("value"));
        assertEquals(1L, q(A, "PRAGMA user_version").getJSONObject(0).getLong("user_version"));

        // 백업에서 사용자 상태를 꺼낼 수 있다
        File copy = null;
        for (File f : CorruptDbBackup.backups(file)) if (f.getName().startsWith(file.getName() + ".corrupt.")) copy = f;
        assertTrue(copy != null);
        try (android.database.sqlite.SQLiteDatabase raw = LocalDbHelper.openForProbe(copy, false);
             android.database.Cursor c = raw.rawQuery("SELECT item_key FROM us_read", null)) {
            assertTrue(c.moveToFirst());
            assertEquals("keep-me", c.getString(0));
        }
        // 로그아웃하면 백업도 남지 않는다
        db.deleteAccount(A);
        assertEquals(0, CorruptDbBackup.backups(file).size());
    }

    /** 실제 SQLite에서 장부 선점·본 항목·워커 할 일 갱신·마감 목록 조회 */
    @Test
    public void ledgerAndWorkerTodo() throws Exception {
        db.batch(A, list(stmt("INSERT INTO sync_state(source, sync_gen, last_ok_at) VALUES (?, ?, ?)", "lms_todo", 4L, 1000L)));
        LedgerDb.Store s = LedgerDb.store(ctx, A);
        long now = System.currentTimeMillis();
        assertTrue(LedgerDb.claimNotification(s, "k", "lms_todo", "ch", now, LedgerDb.SENT_BY_WORKER));
        assertFalse(LedgerDb.claimNotification(s, "k", "lms_todo", "ch", now, LedgerDb.SENT_BY_WORKER));
        LedgerDb.markSeen(s, LedgerDb.KIND_TODO, Arrays.asList("a", "b"), now);
        assertEquals(2, LedgerDb.getSeenKeys(s, LedgerDb.KIND_TODO).size());
        assertTrue(LedgerDb.isSeeded(s, LedgerDb.KIND_TODO));
        assertEquals(1000L, LedgerDb.lastTodoSyncAt(s));
        LedgerDb.writeWorkerSchoolNotified(s, "s1", 10, now);
        LedgerDb.writeWorkerSchoolNotified(s, "s1", 7, now);
        assertEquals(10, LedgerDb.readWorkerSchoolNotified(s).getLong("s1"));

        TodoListParser.TodoItem t = new TodoListParser.TodoItem("C1_assignment_1", "tab5", "C1", "과목", "보고서", "2099.10.20 23:59", true);
        s.batch(WorkerTodoSql.statements(java.util.Collections.singletonList(t), now, null, 0));
        JSONObject r = q(A, "SELECT sync_gen, submitted, due_at, raw_json FROM rc_todo").getJSONObject(0);
        assertEquals(4L, r.getLong("sync_gen"));
        assertTrue(r.isNull("raw_json"));
        java.util.List<DeadlineReminders.Item> items = DeadlineReminders.fromRows(s.query(DeadlineReminders.SQL_AGENDA, LedgerDb.params(now)));
        assertEquals(1, items.size());
        assertEquals(TodoListParser.parseDeadlineMs("2099.10.20 23:59"), items.get(0).deadlineMs);
        assertTrue(DeadlineReminders.claim(s, items.get(0), DeadlineReminders.SLOT_D1, now));
        assertFalse(DeadlineReminders.claim(s, items.get(0), DeadlineReminders.SLOT_D1, now));
        s.batch(WorkerTodoSql.statements(new java.util.ArrayList<>(), now, java.util.Collections.singletonList(t), now));
        assertEquals("완료되면 알람 목록에서 빠짐", 0, s.query(DeadlineReminders.SQL_AGENDA, LedgerDb.params(now)).length());
    }

    /** 앱이 열리기 전에 먼저 받은 강의도 열리면(진행 중 목록에 나오면) 한 번 알린다 */
    @Test
    public void workerAlertsLectureOnceWhenItOpens() throws Exception {
        android.content.SharedPreferences p = ctx.getSharedPreferences(BackgroundSyncWorker.PREFS_NAME, Context.MODE_PRIVATE);
        String oldActive = p.getString(LedgerDb.PREF_ACTIVE_ACCOUNT, null);
        try {
            p.edit().putString(LedgerDb.PREF_ACTIVE_ACCOUNT, A).commit();
            db.open(A);
            LedgerDb.Store s = LedgerDb.store(ctx, A);
            long now = System.currentTimeMillis();
            TodoListParser.TodoItem open = new TodoListParser.TodoItem("C1_lecture_1", "tab2", "C1", "과목", "1주차 (0%)", "2099.10.20 23:59", true);
            TodoListParser.TodoItem later = new TodoListParser.TodoItem("C1_lecture_2", "tab2", "C1", "과목", "2주차 (0%)", "2099.10.27 23:59", true);
            TodoListParser.TodoItem task = new TodoListParser.TodoItem("C1_assignment_9", "tab5", "C1", "과목", "보고서", "2099.10.20 23:59", true);
            // 2.0.0까지의 앱이 아직 안 열린 2주차까지 lms_todo로 적어 둔 상태
            LedgerDb.markSeen(s, LedgerDb.KIND_TODO, Arrays.asList(open.id, later.id), now);
            assertEquals("첫 확인은 기록만", 0, BackgroundSyncWorker.claimNewTodos(ctx, A, s, Arrays.asList(open), true, now).size());
            java.util.List<TodoListParser.TodoItem> got = BackgroundSyncWorker.claimNewTodos(ctx, A, s, Arrays.asList(open, later, task), true, now);
            assertEquals(Arrays.asList(task, later), got);
            assertEquals("다시 알리지 않음", 0, BackgroundSyncWorker.claimNewTodos(ctx, A, s, Arrays.asList(open, later, task), true, now).size());
        } finally {
            p.edit().putString(LedgerDb.PREF_ACTIVE_ACCOUNT, oldActive).commit();
        }
    }

    /** 업데이트 뒤 워커가 먼저 깨어나도 옛 기록이 한 번만 옮겨지고, 다른 계정에는 옮겨지지 않는다 */
    @Test
    public void workerFirstLegacyImport() throws Exception {
        android.content.SharedPreferences p = ctx.getSharedPreferences(BackgroundSyncWorker.PREFS_NAME, Context.MODE_PRIVATE);
        String ownerKey = "legacy_seen_owner_hash";
        String oldActive = p.getString(LedgerDb.PREF_ACTIVE_ACCOUNT, null);
        String oldOwner = p.getString(ownerKey, null);
        java.util.Set<String> oldIds = p.getStringSet(BackgroundSyncWorker.PREF_SEEN_ITEM_IDS, null);
        boolean hadSeeded = p.contains(BackgroundSyncWorker.PREF_HAS_SEEDED);
        boolean oldSeeded = p.getBoolean(BackgroundSyncWorker.PREF_HAS_SEEDED, false);
        try {
            p.edit().remove(ownerKey).putBoolean(BackgroundSyncWorker.PREF_HAS_SEEDED, true)
                    .putStringSet(BackgroundSyncWorker.PREF_SEEN_ITEM_IDS, new java.util.HashSet<>(Arrays.asList("C1_assignment_1", "C1_notice_2"))).commit();
            assertTrue(LedgerDb.setActiveAccount(ctx, A));
            assertEquals(A, LedgerDb.activeAccount(ctx));
            db.open(A);
            db.open(B);
            LedgerDb.importLegacyWorkerSeenOnce(ctx, A);
            LedgerDb.importLegacyWorkerSeenOnce(ctx, B);
            LedgerDb.Store s = LedgerDb.store(ctx, A);
            assertTrue(LedgerDb.isSeen(s, LedgerDb.KIND_TODO, "C1_assignment_1"));
            assertTrue(LedgerDb.isSeen(s, LedgerDb.KIND_NOTICE, "C1_notice_2"));
            assertTrue(LedgerDb.isSeeded(s, LedgerDb.KIND_TODO));
            assertTrue(LedgerDb.getSeenKeys(LedgerDb.store(ctx, B), LedgerDb.KIND_TODO).isEmpty());

            p.edit().putStringSet(BackgroundSyncWorker.PREF_SEEN_ITEM_IDS, new java.util.HashSet<>(Arrays.asList("C1_quiz_9"))).commit();
            LedgerDb.importLegacyWorkerSeenOnce(ctx, A);
            assertFalse(LedgerDb.isSeen(s, LedgerDb.KIND_TODO, "C1_quiz_9"));

            assertTrue(LedgerDb.setActiveAccount(ctx, null));
            assertTrue(LedgerDb.activeAccount(ctx) == null);
            try {
                LedgerDb.setActiveAccount(ctx, "guest");
                fail("게스트는 활성 계정이 될 수 없음");
            } catch (IllegalArgumentException expected) {
                // 64자리 해시만
            }
        } finally {
            android.content.SharedPreferences.Editor e = p.edit();
            if (oldActive == null) e.remove(LedgerDb.PREF_ACTIVE_ACCOUNT); else e.putString(LedgerDb.PREF_ACTIVE_ACCOUNT, oldActive);
            if (oldOwner == null) e.remove(ownerKey); else e.putString(ownerKey, oldOwner);
            if (oldIds == null) e.remove(BackgroundSyncWorker.PREF_SEEN_ITEM_IDS); else e.putStringSet(BackgroundSyncWorker.PREF_SEEN_ITEM_IDS, oldIds);
            if (hadSeeded) e.putBoolean(BackgroundSyncWorker.PREF_HAS_SEEDED, oldSeeded); else e.remove(BackgroundSyncWorker.PREF_HAS_SEEDED);
            e.commit();
        }
    }

    /** 8단계: 활성 계정이 없으면 학교 새 글을 확인하지 않고, v1.x 번호는 계정 DB로 한 번 옮길 뿐 Prefs에 새로 쓰지 않는다 */
    @Test
    public void schoolPrefsAreImportOnly() throws Exception {
        android.content.SharedPreferences p = ctx.getSharedPreferences(BackgroundSyncWorker.PREFS_NAME, Context.MODE_PRIVATE);
        java.util.Map<String, ?> saved = new java.util.HashMap<>(p.getAll());
        JSONArray sources = new JSONArray().put(new JSONObject().put("id", "24").put("name", "일반").put("kind", "k2"));
        try {
            p.edit().remove(LedgerDb.PREF_ACTIVE_ACCOUNT).remove(LedgerDb.PREF_LEGACY_SEEN_OWNER).remove(SchoolNoticeChecker.PREF_CHECKED_AT)
                    .putString(SchoolNoticeChecker.PREF_SOURCES, sources.toString())
                    .putString(SchoolNoticeChecker.PREF_SEEN, "{\"24\":90}")
                    .putString(SchoolNoticeChecker.PREF_NOTIFIED, "{\"24\":100}").commit();
            // 업데이트 뒤 아직 앱을 열지 않음: 네트워크 요청 없이 바로 끝남
            SchoolNoticeChecker.run(ctx, true, 0L);
            assertFalse(p.contains(SchoolNoticeChecker.PREF_CHECKED_AT));
            assertEquals(0, SchoolNoticeChecker.seenForApp(ctx).length());

            db.open(A);
            LedgerDb.setActiveAccount(ctx, A);
            SchoolNoticeChecker.configure(ctx, sources, new JSONObject().put("24", 120));
            assertEquals(100L, SchoolNoticeChecker.seenForApp(ctx).getLong("24"));
            assertFalse(p.contains(SchoolNoticeChecker.PREF_SEEN));
            assertEquals("{\"24\":100}", p.getString(SchoolNoticeChecker.PREF_NOTIFIED, null));
            assertEquals(120L, new JSONObject(p.getString(SchoolNoticeChecker.PREF_APP_SEEN, "{}")).getLong("24"));
        } finally {
            android.content.SharedPreferences.Editor e = p.edit().clear();
            for (java.util.Map.Entry<String, ?> it : saved.entrySet()) {
                Object v = it.getValue();
                if (v instanceof String) e.putString(it.getKey(), (String) v);
                else if (v instanceof Boolean) e.putBoolean(it.getKey(), (Boolean) v);
                else if (v instanceof Integer) e.putInt(it.getKey(), (Integer) v);
                else if (v instanceof Long) e.putLong(it.getKey(), (Long) v);
                else if (v instanceof Float) e.putFloat(it.getKey(), (Float) v);
                else if (v instanceof java.util.Set) {
                    java.util.Set<String> set = new java.util.HashSet<>();
                    for (Object o : (java.util.Set<?>) v) set.add(String.valueOf(o));
                    e.putStringSet(it.getKey(), set);
                }
            }
            e.commit();
        }
    }

    /** 7단계: 실제 SQLite에서 lg_school_baseline 기준 번호·첫 시딩·lg_notification_log 중복 차단을 검증 */
    @Test
    public void schoolBackgroundBaselineAndDedupe() throws Exception {
        long now = System.currentTimeMillis();
        // 앱이 '24' 게시판의 baseline_no=50, last_seen_no=100을 써 둔 상태
        db.batch(A, list(stmt(
                "INSERT INTO lg_school_baseline(source_id, baseline_no, last_seen_no, worker_notified_no, set_at) VALUES (?, ?, ?, NULL, ?)",
                "24", 50L, 100L, now)));
        LedgerDb.Store s = LedgerDb.store(ctx, A);
        JSONArray sources = new JSONArray()
                .put(new JSONObject().put("id", "24").put("name", "일반").put("kind", "k2"))
                .put(new JSONObject().put("id", "lib/notice").put("name", "도서관").put("kind", "hslib"))
                .put(new JSONObject().put("id", "lib/academic").put("name", "도서관(서울)").put("kind", "hslib"));

        java.util.List<SchoolNoticeParser.Notice> sent = new java.util.ArrayList<>();
        // 앱이 24:101을 이미 선점
        assertTrue(LedgerDb.claimNotification(s, LedgerDb.schoolNoticeNotifKey("24", "101"), LedgerDb.ENTITY_SCHOOL_NOTICE, "app", now, "app"));

        SchoolNoticeChecker.CheckSummary r = SchoolNoticeChecker.checkWithStore(
                s, sources, true, now + 1, 60_000L, () -> now + 1,
                src -> {
                    String id = src.getString("id");
                    if ("24".equals(id)) {
                        return Arrays.asList(
                                new SchoolNoticeParser.Notice("24", "102", "워커 알림"),
                                new SchoolNoticeParser.Notice("24", "101", "앱 선점"));
                    }
                    return Arrays.asList(new SchoolNoticeParser.Notice("lib/notice", "4900", "시딩"));
                },
                (fresh, names) -> sent.addAll(fresh),
                id -> true, null);

        assertEquals(2, r.checkedSources);
        assertEquals(1, r.seeded);
        assertEquals(1, r.notifiedCount);
        assertEquals("102", sent.get(0).no);

        // '24': baseline_no=50, last_seen_no=100 보존 + worker_notified_no=102
        JSONObject r24 = q(A, "SELECT baseline_no, last_seen_no, worker_notified_no FROM lg_school_baseline WHERE source_id = '24'").getJSONObject(0);
        assertEquals(50L, r24.getLong("baseline_no"));
        assertEquals(100L, r24.getLong("last_seen_no"));
        assertEquals(102L, r24.getLong("worker_notified_no"));

        // 'lib/notice': 첫 시딩이라 worker_notified_no만 4900, baseline_no·last_seen_no는 NULL
        JSONObject rLib = q(A, "SELECT baseline_no, last_seen_no, worker_notified_no FROM lg_school_baseline WHERE source_id = 'lib/notice'").getJSONObject(0);
        assertTrue(rLib.isNull("baseline_no"));
        assertTrue(rLib.isNull("last_seen_no"));
        assertEquals(4900L, rLib.getLong("worker_notified_no"));
    }
}
