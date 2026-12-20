package kr.ac.hs.lmsnotifier;

import android.content.Context;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.database.sqlite.SQLiteCantOpenDatabaseException;
import android.database.sqlite.SQLiteCursor;
import android.database.sqlite.SQLiteCursorDriver;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteProgram;
import android.database.sqlite.SQLiteQuery;
import android.database.sqlite.SQLiteStatement;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.concurrent.CopyOnWriteArrayList;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 계정별 SQLite DB (docs/db-redesign.md 1.1~1.3). 프로세스 안 싱글턴이고 모든 메서드는 synchronized.
 * - 파일: hs_app_<계정 해시 앞 8자리>.db (앞 8자리가 겹치면 meta.account_hash로 구분해 _2, _3 …), 게스트 hs_app_guest.db
 * - 열 때 assets/db/migrations/NNN_*.sql 중 user_version보다 큰 것만 트랜잭션 하나로 적용 (SQLiteOpenHelper onCreate/onUpgrade)
 * - WAL, 주 연결 busy_timeout 5000ms (단일 싱글턴 synchronized로 직렬화), foreign_keys OFF
 * SQL 분할·읽기 가드·바뀐 테이블 추출·파일 이름 규칙은 LocalDbSql(순수 Java, src/db/sqlUtils.ts와 같은 규칙)에 있다.
 * Node 쪽 같은 동작: src/db/nodeDriver.ts
 */
public final class LocalDbHelper {
    public static final String MIGRATIONS_ASSET_DIR = "db/migrations";
    static final int BUSY_TIMEOUT_MS = 5000;
    private static final int CHANGE_LOG_SIZE = 256;

    /** batch·deleteAccount 뒤에 불림 (LocalDbPlugin이 localDbChange 이벤트로 보냄) */
    public interface ChangeListener {
        /** deleted: 계정 파일을 지운 뒤의 알림(deleteAccount). 듣는 쪽은 다시 읽지 말 것(읽으면 빈 파일이 새로 생김) */
        void onChange(long seq, List<String> tables, String account, boolean deleted);
    }

    private static LocalDbHelper instance;

    public static synchronized LocalDbHelper get(Context context) {
        if (instance == null) instance = new LocalDbHelper(context.getApplicationContext());
        return instance;
    }

    private final Context context;
    private final File dir;
    private final Map<String, AccountOpenHelper> openByPath = new HashMap<>();
    private final Map<String, String> resolved = new HashMap<>();
    private final ArrayDeque<Object[]> changeLog = new ArrayDeque<>(); // {Long seq, List<String> tables}
    private final CopyOnWriteArrayList<ChangeListener> listeners = new CopyOnWriteArrayList<>();
    private long seq = 0;
    private List<String[]> migrations; // {이름, SQL}

    private LocalDbHelper(Context context) {
        this.context = context;
        File probe = context.getDatabasePath(LocalDbSql.accountFileName(LocalDbSql.GUEST, 1));
        this.dir = probe.getParentFile();
        if (dir != null && !dir.exists()) dir.mkdirs();
    }

    public void addListener(ChangeListener l) {
        listeners.addIfAbsent(l);
    }

    public void removeListener(ChangeListener l) {
        listeners.remove(l);
    }

    public synchronized long currentSeq() {
        return seq;
    }

    // ---- 마이그레이션 ----

    private synchronized List<String[]> migrations() {
        if (migrations != null) return migrations;
        AssetManager am = context.getAssets();
        try {
            String[] names = am.list(MIGRATIONS_ASSET_DIR);
            List<String> sorted = LocalDbSql.sortMigrationNames(names);
            if (sorted.isEmpty()) throw new IllegalStateException("assets/" + MIGRATIONS_ASSET_DIR + " 에 마이그레이션이 없습니다");
            List<String[]> list = new ArrayList<>();
            for (String name : sorted) list.add(new String[] {name, readAsset(am, MIGRATIONS_ASSET_DIR + "/" + name)});
            migrations = list;
            return list;
        } catch (IOException e) {
            throw new IllegalStateException("마이그레이션을 읽지 못했습니다", e);
        }
    }

    private static String readAsset(AssetManager am, String path) throws IOException {
        try (InputStream in = am.open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int r;
            while ((r = in.read(buf)) > 0) out.write(buf, 0, r);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void applyMigrations(SQLiteDatabase db, List<String[]> list, int fromVersion) {
        for (int i = fromVersion; i < list.size(); i++) {
            for (String stmt : LocalDbSql.splitStatements(list.get(i)[1])) db.execSQL(stmt);
        }
    }

    private static void writeOwner(SQLiteDatabase db, String account) {
        db.execSQL("INSERT OR IGNORE INTO meta(key, value) VALUES ('account_hash', ?)", new Object[] {account});
        db.execSQL("INSERT OR IGNORE INTO meta(key, value) VALUES ('created_at', ?)", new Object[] {String.valueOf(System.currentTimeMillis())});
    }

    /** 한 계정 파일. onCreate/onUpgrade는 SQLiteOpenHelper가 트랜잭션 안에서 부르고 같은 트랜잭션에서 user_version을 올린다 */
    private static final class AccountOpenHelper extends SQLiteOpenHelper {
        private final String account;
        private final List<String[]> list;

        AccountOpenHelper(Context context, String path, String account, List<String[]> list) {
            super(context, path, null, list.size(), backupOnCorruption(account));
            this.account = account;
            this.list = list;
            setWriteAheadLoggingEnabled(true);
        }

        @Override
        public void onConfigure(SQLiteDatabase db) {
            db.setForeignKeyConstraintsEnabled(false);
            // PRAGMA busy_timeout은 연결마다 적용되므로 주 연결에 걸린다(WAL 읽기 연결은 기본값 유지; 모든 접근이 싱글턴 synchronized로 직렬화됨)
            try (Cursor c = db.rawQuery("PRAGMA busy_timeout = " + BUSY_TIMEOUT_MS, null)) {
                c.moveToFirst();
            }
        }

        @Override
        public void onCreate(SQLiteDatabase db) {
            applyMigrations(db, list, 0);
            writeOwner(db, account);
        }

        @Override
        public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
            applyMigrations(db, list, oldVersion);
        }

    }
    // 주인 기록은 onCreate(새 파일)에서만 쓴다. 주인 없는 기존 파일은 isReusableEmptyFile이 고르지 않으므로 onOpen에서 인수하지 않음

    // ---- 계정 파일 고르기 ----

    private File fileFor(String account, int index) {
        return new File(dir, LocalDbSql.accountFileName(account, index));
    }

    private interface DbProbe<T> {
        T read(SQLiteDatabase db);
    }

    /**
     * 손상·비-SQLite 파일이어도 지우지 않는 오류 처리기. 기본(DefaultDatabaseErrorHandler)은 SQLITE_CORRUPT·NOTADB에서
     * 파일을 삭제하므로, 남의 파일을 살펴보기만 하는 probeFile에서는 반드시 이것을 쓴다.
     */
    private static final android.database.DatabaseErrorHandler KEEP_FILE_ON_ERROR = dbObj -> {
        // 아무것도 하지 않음: 파일 보존
    };

    /**
     * 계정 DB가 손상됐을 때의 처리기. 기본 처리기는 파일을 지워 다시 받을 수 없는 us_*(숨김·메모·읽음)까지 잃으므로,
     * 닫고 *.corrupt.<epochMs>로 옮겨 둔다(CorruptDbBackup, 파일당 최신 2개). 그다음 열기에서 빈 파일이 새로 만들어진다.
     */
    static android.database.DatabaseErrorHandler backupOnCorruption(String account) {
        return dbObj -> {
            File file = new File(dbObj.getPath());
            try {
                if (dbObj.isOpen()) dbObj.close();
            } catch (RuntimeException ignored) {
                // 닫다가 또 손상 오류가 나도 파일은 옮긴다
            }
            List<File> moved = CorruptDbBackup.backup(file, account, System.currentTimeMillis());
            android.util.Log.w("LocalDb", "DB 손상: 파일 " + moved.size() + "개를 .corrupt 로 옮김");
        };
    }

    static final android.database.DatabaseErrorHandler BACKUP_ON_CORRUPTION = backupOnCorruption(null);

    /**
     * 읽기 전용으로 열고 WAL -shm 부재 시 1회 읽기/쓰기로 폴백해 조회 (손상·외래 파일은 예외 대신 defaultValue).
     * 폴백은 ENABLE_WRITE_AHEAD_LOGGING으로 열어 닫힌 다른 계정 WAL DB의 저널 모드를 DELETE로 되돌리지 않는다.
     */
    /** probeFile이 남의 파일을 여는 방법 (테스트에서 플래그를 직접 확인하려고 package-private) */
    static SQLiteDatabase openForProbe(File file, boolean readOnly) {
        int flags = readOnly ? SQLiteDatabase.OPEN_READONLY : SQLiteDatabase.OPEN_READWRITE | SQLiteDatabase.ENABLE_WRITE_AHEAD_LOGGING;
        return SQLiteDatabase.openDatabase(file.getAbsolutePath(), null, flags, KEEP_FILE_ON_ERROR);
    }

    private <T> T probeFile(File file, T defaultValue, DbProbe<T> probe) {
        if (!file.exists() || file.length() == 0) return defaultValue;
        AccountOpenHelper open = openByPath.get(file.getAbsolutePath());
        if (open != null) {
            try {
                return probe.read(open.getWritableDatabase());
            } catch (RuntimeException e) {
                return defaultValue;
            }
        }
        try (SQLiteDatabase db = openForProbe(file, true)) {
            return probe.read(db);
        } catch (SQLiteCantOpenDatabaseException walFallback) {
            try (SQLiteDatabase db = openForProbe(file, false)) {
                return probe.read(db);
            } catch (RuntimeException ignored) {
                return defaultValue;
            }
        } catch (RuntimeException e) {
            return defaultValue;
        }
    }

    /** 파일 안 meta.account_hash (테이블이 없거나 못 읽으면 null) */
    private String readAccountHash(File file) {
        return probeFile(file, null, db -> {
            try (Cursor c = db.rawQuery("SELECT value FROM meta WHERE key = 'account_hash'", null)) {
                return c.moveToFirst() ? c.getString(0) : null;
            }
        });
    }

    /**
     * 새 계정 자리로 재사용해도 되는 파일: 없거나 0바이트, 또는 테이블이 하나도 없고 user_version = 0인 빈 SQLite 파일.
     * 테이블이 있는데 주인 기록이 없는 파일(인수 금지), user_version만 오른 빈 파일(열면 마이그레이션이 안 돌아 영구 실패),
     * 손상·비-SQLite 파일은 건드리지 않고 다음 자리로 넘어간다 (nodeDriver.ts와 같음)
     */
    private boolean isReusableEmptyFile(File file) {
        if (!file.exists() || file.length() == 0) return true;
        if (openByPath.containsKey(file.getAbsolutePath())) return false;
        return probeFile(file, false, db -> {
            int tables = -1;
            try (Cursor c = db.rawQuery(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type IN ('table', 'view') AND name <> 'android_metadata' AND name NOT LIKE 'sqlite_%'",
                    null)) {
                if (c.moveToFirst()) tables = c.getInt(0);
            }
            return tables == 0 && db.getVersion() == 0;
        });
    }

    private File findExisting(String account) {
        if (LocalDbSql.GUEST.equals(account)) {
            File f = fileFor(account, 1);
            return f.exists() ? f : null;
        }
        for (int i = 1; i <= LocalDbSql.MAX_ACCOUNT_FILE_INDEX; i++) {
            File f = fileFor(account, i);
            if (f.exists() && account.equals(readAccountHash(f))) return f;
        }
        return null;
    }

    /** 이 계정이 쓰는(또는 새로 만들) 파일 경로 */
    public synchronized String resolvePath(String account) {
        checkAccount(account);
        String cached = resolved.get(account);
        if (cached != null && (openByPath.containsKey(cached) || new File(cached).exists())) return cached;
        if (LocalDbSql.GUEST.equals(account)) return fileFor(account, 1).getAbsolutePath();
        File mine = findExisting(account);
        if (mine != null) return mine.getAbsolutePath();
        for (int i = 1; i <= LocalDbSql.MAX_ACCOUNT_FILE_INDEX; i++) {
            File f = fileFor(account, i);
            if (isReusableEmptyFile(f)) return f.getAbsolutePath();
        }
        throw new IllegalStateException("계정 DB 파일 이름 자리가 모자랍니다");
    }

    /** 이 계정 파일이 있는지. 파일을 만들지 않는다 (워커·알람·위젯이 로그아웃으로 지운 파일을 되살리지 않게) */
    public synchronized boolean exists(String account) {
        checkAccount(account);
        String cached = resolved.get(account);
        if (cached != null && new File(cached).exists()) return true;
        return findExisting(account) != null;
    }

    private static void checkAccount(String account) {
        if (!LocalDbSql.isValidAccount(account)) throw new IllegalArgumentException("account는 'guest' 또는 64자리 hex 해시여야 합니다");
    }

    /** 이 계정 DB를 연다 (없으면 만들고 마이그레이션) */
    public synchronized SQLiteDatabase open(String account) {
        String path = resolvePath(account);
        AccountOpenHelper helper = openByPath.get(path);
        if (helper == null) {
            helper = new AccountOpenHelper(context, path, account, migrations());
            String owner;
            try {
                SQLiteDatabase db = helper.getWritableDatabase();
                try (Cursor c = db.rawQuery("SELECT value FROM meta WHERE key = 'account_hash'", null)) {
                    owner = c.moveToFirst() ? c.getString(0) : null;
                }
            } catch (RuntimeException e) {
                // 열기·마이그레이션·주인 조회 어디서 실패해도 연결을 남기지 않음
                helper.close();
                throw e;
            }
            if (!account.equals(owner)) {
                helper.close();
                throw new IllegalStateException("DB 파일 주인이 다릅니다");
            }
            openByPath.put(path, helper);
            resolved.put(account, path);
        }
        return helper.getWritableDatabase();
    }

    // ---- query ----

    /** 읽기 전용 SQL 한 문장. 행마다 열 이름 → 값(정수는 long, 실수 double, 문자열, BLOB은 base64, NULL은 JSONObject.NULL) */
    public synchronized JSONArray query(String account, String sql, JSONArray params) throws JSONException {
        if (!LocalDbSql.isReadOnlySql(sql)) throw new IllegalArgumentException("query에는 읽기 전용 SQL 한 문장만 넣을 수 있습니다");
        SQLiteDatabase db = open(account);
        final Object[] args = toArgs(params);
        SQLiteDatabase.CursorFactory factory = (database, driver, editTable, q) -> {
            bindAll(q, args);
            return new SQLiteCursor(driver, editTable, q);
        };
        JSONArray rows = new JSONArray();
        try (Cursor c = db.rawQueryWithFactory(factory, sql, null, null)) {
            String[] cols = c.getColumnNames();
            while (c.moveToNext()) {
                JSONObject row = new JSONObject();
                for (int i = 0; i < cols.length; i++) row.put(cols[i], cellValue(c, i));
                rows.put(row);
            }
        }
        return rows;
    }

    /** query와 같지만 계정 파일이 없으면 만들지 않고 빈 배열 (Java 워커·알람·위젯용) */
    public synchronized JSONArray queryIfExists(String account, String sql, JSONArray params) throws JSONException {
        return exists(account) ? query(account, sql, params) : new JSONArray();
    }

    private static Object cellValue(Cursor c, int i) {
        switch (c.getType(i)) {
            case Cursor.FIELD_TYPE_INTEGER:
                return c.getLong(i);
            case Cursor.FIELD_TYPE_FLOAT:
                return c.getDouble(i);
            case Cursor.FIELD_TYPE_STRING:
                return c.getString(i);
            case Cursor.FIELD_TYPE_BLOB:
                return Base64.encodeToString(c.getBlob(i), Base64.NO_WRAP);
            default:
                return JSONObject.NULL;
        }
    }

    private static Object[] toArgs(JSONArray params) throws JSONException {
        if (params == null) return new Object[0];
        Object[] args = new Object[params.length()];
        for (int i = 0; i < args.length; i++) args[i] = params.isNull(i) ? null : params.get(i);
        return args;
    }

    /** JSON 값 → SQLite 값. 정수(Integer·Long)는 long 그대로, 실수는 double, boolean은 1/0 */
    static void bindAll(SQLiteProgram p, Object[] args) {
        for (int i = 0; i < args.length; i++) {
            int idx = i + 1;
            Object v = args[i];
            if (v == null || v == JSONObject.NULL) p.bindNull(idx);
            else if (v instanceof Boolean) p.bindLong(idx, ((Boolean) v) ? 1 : 0);
            else if (v instanceof Integer || v instanceof Long || v instanceof Short || v instanceof Byte) p.bindLong(idx, ((Number) v).longValue());
            else if (v instanceof Number) {
                double d = ((Number) v).doubleValue();
                if (!Double.isFinite(d)) throw new IllegalArgumentException("숫자가 아닌 값은 넣을 수 없습니다");
                p.bindDouble(idx, d);
            }
            else if (v instanceof String) p.bindString(idx, (String) v);
            else throw new IllegalArgumentException(idx + "번째 값 형식을 넣을 수 없습니다: " + v.getClass().getSimpleName());
        }
    }

    // ---- batch ----

    /** 결과: {changes, seq, tables} */
    public JSONObject batch(String account, JSONArray statements) throws JSONException {
        return batch(account, statements, false);
    }

    /** batch와 같지만 계정 파일이 없으면 만들지 않고 null. 확인과 쓰기가 한 락 안이라 사이에 로그아웃이 끼어들지 않는다 */
    public JSONObject batchIfExists(String account, JSONArray statements) throws JSONException {
        return batch(account, statements, true);
    }

    private JSONObject batch(String account, JSONArray statements, boolean onlyIfExists) throws JSONException {
        if (statements == null) throw new IllegalArgumentException("statements가 없습니다");
        int n = statements.length();
        List<String> sqls = new ArrayList<>(n);
        List<Object[]> argsList = new ArrayList<>(n);
        boolean[] counts = new boolean[n];
        for (int i = 0; i < n; i++) {
            JSONObject s = statements.getJSONObject(i);
            String sql = s.optString("sql", "");
            String err = LocalDbSql.batchStatementError(sql);
            if (err != null) throw new IllegalArgumentException(i + "번 문장: " + err);
            sqls.add(sql);
            argsList.add(toArgs(s.optJSONArray("params")));
            counts[i] = countsChanges(sql);
        }
        // 토크나이징은 락 밖에서 한 번만 (바뀐 테이블·변경 행 수 대상)
        final List<String> tables = LocalDbSql.extractMutatedTables(sqls);
        JSONObject result = new JSONObject();
        long changes = 0;
        long s;
        synchronized (this) {
            if (onlyIfExists && !exists(account)) return null;
            SQLiteDatabase db = open(account);
            if (sqls.isEmpty()) {
                result.put("changes", 0).put("seq", seq).put("tables", new JSONArray());
                return result;
            }
            db.beginTransactionNonExclusive();
            try {
                for (int i = 0; i < sqls.size(); i++) {
                    try (SQLiteStatement st = db.compileStatement(sqls.get(i))) {
                        bindAll(st, argsList.get(i));
                        if (counts[i]) {
                            changes += st.executeUpdateDelete();
                        } else {
                            st.execute();
                        }
                    }
                }
                db.setTransactionSuccessful();
            } finally {
                if (db.isOpen() && db.inTransaction()) db.endTransaction();
            }
            s = recordLocked(tables);
        }
        // 리스너(WebView 이벤트 등) 호출은 모니터 락 밖에서 실행해 재진입·데드락을 피한다
        fireChange(s, tables, account, false);
        result.put("changes", changes).put("seq", s).put("tables", new JSONArray(tables));
        return result;
    }

    /** DDL은 변경 행 수가 이전 문장 값으로 남으므로 INSERT·UPDATE·DELETE·REPLACE만 센다 (nodeDriver와 같음) */
    private static boolean countsChanges(String sql) {
        List<LocalDbSql.Token> toks = LocalDbSql.tokenize(LocalDbSql.splitStatements(sql).get(0));
        String first = toks.isEmpty() ? "" : toks.get(0).upper;
        return Arrays.asList("INSERT", "UPDATE", "DELETE", "REPLACE").contains(first);
    }

    private long recordLocked(List<String> tables) {
        seq += 1;
        changeLog.addLast(new Object[] {seq, tables});
        while (changeLog.size() > CHANGE_LOG_SIZE) changeLog.removeFirst();
        return seq;
    }

    private void fireChange(long s, List<String> tables, String account, boolean deleted) {
        for (ChangeListener l : listeners) {
            try {
                l.onChange(s, tables, account, deleted);
            } catch (RuntimeException ignored) {
                // 듣는 쪽 오류는 무시
            }
        }
    }

    // ---- changes ----

    /** since 이후 바뀐 테이블. 기록이 모자라거나(프로세스 재시작 등) 모르는 문장이 있었으면 ["*"] */
    @SuppressWarnings("unchecked")
    public synchronized List<String> changesSince(long since) {
        if (since >= seq) return since > seq ? Collections.singletonList("*") : Collections.emptyList();
        long oldest = changeLog.isEmpty() ? seq + 1 : (Long) changeLog.peekFirst()[0];
        if (since < oldest - 1) return Collections.singletonList("*");
        TreeSet<String> set = new TreeSet<>();
        for (Object[] e : changeLog) {
            if ((Long) e[0] <= since) continue;
            List<String> t = (List<String>) e[1];
            if (t.contains("*")) return Collections.singletonList("*");
            set.addAll(t);
        }
        return new ArrayList<>(set);
    }

    // ---- 로그아웃 ----

    /** 계정 파일(.db, -wal, -shm, -journal)과 그 손상 백업(.corrupt.*)을 닫고 지운다. 게스트 파일은 지우지 않는다 */
    public boolean deleteAccount(String account) {
        checkAccount(account);
        if (LocalDbSql.GUEST.equals(account)) return false;
        long s;
        List<String> tables;
        synchronized (this) {
            String path = resolved.remove(account);
            File file = path != null ? new File(path) : findExisting(account);
            int prunedByOwner = CorruptDbBackup.pruneForOwner(dir, account);
            boolean dbDeleted = false;
            int prunedByFile = 0;
            if (file != null) {
                AccountOpenHelper helper = openByPath.remove(file.getAbsolutePath());
                if (helper != null) helper.close();
                prunedByFile = CorruptDbBackup.prune(file, 0);
                dbDeleted = SQLiteDatabase.deleteDatabase(file);
            }
            if (!dbDeleted && prunedByOwner == 0 && prunedByFile == 0) return false;
            tables = Collections.singletonList("*");
            s = recordLocked(tables);
        }
        fireChange(s, tables, account, true);
        return true;
    }

    /** 열린 파일을 모두 닫는다 (테스트용) */
    public synchronized void closeAll() {
        for (AccountOpenHelper h : openByPath.values()) h.close();
        openByPath.clear();
        resolved.clear();
    }
}
