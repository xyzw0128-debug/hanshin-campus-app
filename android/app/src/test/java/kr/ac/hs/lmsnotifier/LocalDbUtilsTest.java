package kr.ac.hs.lmsnotifier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.BeforeClass;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * LocalDbSql(문장 분할·읽기 가드·바뀐 테이블·마이그레이션 정렬·계정 파일 이름)을 공용 사례로 확인한다.
 * 같은 tests/fixtures/local_db/sql_cases.json 을 TS(tests/test_local_db.mjs)도 읽는다 → 두 구현이 같은 규칙.
 */
public class LocalDbUtilsTest {
    private static JSONObject cases;

    @BeforeClass
    public static void load() throws Exception {
        File dir = new File(System.getProperty("user.dir")).getAbsoluteFile();
        File f = null;
        while (dir != null) {
            File c = new File(dir, "tests/fixtures/local_db/sql_cases.json");
            if (c.isFile()) {
                f = c;
                break;
            }
            dir = dir.getParentFile();
        }
        assertNotNull("tests/fixtures/local_db/sql_cases.json 을 찾지 못함", f);
        cases = new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
    }

    private static List<String> strings(JSONArray a) throws Exception {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < a.length(); i++) out.add(a.getString(i));
        return out;
    }

    @Test
    public void splitStatements() throws Exception {
        JSONArray list = cases.getJSONArray("split");
        for (int i = 0; i < list.length(); i++) {
            JSONObject c = list.getJSONObject(i);
            assertEquals(c.getString("sql"), strings(c.getJSONArray("expected")), LocalDbSql.splitStatements(c.getString("sql")));
        }
    }

    @Test
    public void readOnlyGuard() throws Exception {
        JSONArray list = cases.getJSONArray("readOnly");
        for (int i = 0; i < list.length(); i++) {
            JSONObject c = list.getJSONObject(i);
            assertEquals(c.getString("sql"), c.getBoolean("expected"), LocalDbSql.isReadOnlySql(c.getString("sql")));
        }
        assertEquals(false, LocalDbSql.isReadOnlySql(null));
    }

    @Test
    public void mutatedTables() throws Exception {
        JSONArray list = cases.getJSONArray("mutated");
        for (int i = 0; i < list.length(); i++) {
            JSONObject c = list.getJSONObject(i);
            List<String> stmts = strings(c.getJSONArray("statements"));
            assertEquals(stmts.toString(), strings(c.getJSONArray("expected")), LocalDbSql.extractMutatedTables(stmts));
        }
    }

    @Test
    public void batchStatements() throws Exception {
        JSONArray list = cases.getJSONArray("batchOk");
        for (int i = 0; i < list.length(); i++) {
            JSONObject c = list.getJSONObject(i);
            assertEquals(c.getString("sql"), c.getBoolean("ok"), LocalDbSql.batchStatementError(c.getString("sql")) == null);
        }
    }

    @Test
    public void migrationSort() throws Exception {
        JSONArray list = cases.getJSONArray("migrationSort");
        for (int i = 0; i < list.length(); i++) {
            JSONObject c = list.getJSONObject(i);
            String[] names = strings(c.getJSONArray("names")).toArray(new String[0]);
            if (c.optBoolean("error", false)) {
                try {
                    LocalDbSql.sortMigrationNames(names);
                    fail("오류가 나야 함: " + Arrays.toString(names));
                } catch (IllegalStateException expected) {
                    // 번호가 이어지지 않음
                }
            } else {
                assertEquals(strings(c.getJSONArray("expected")), LocalDbSql.sortMigrationNames(names));
            }
        }
        assertEquals(1, LocalDbSql.migrationVersion("001_init.sql"));
        assertEquals(-1, LocalDbSql.migrationVersion("init.sql"));
    }

    @Test
    public void realMigrationsFolderIsValid() throws Exception {
        // 저장소의 실제 원본 폴더도 규칙을 지키는지 (Gradle copyDbMigrations가 이 폴더를 assets에 넣음)
        File dir = new File(System.getProperty("user.dir")).getAbsoluteFile();
        File mig = null;
        while (dir != null) {
            File c = new File(dir, "src/db/migrations");
            if (c.isDirectory()) {
                mig = c;
                break;
            }
            dir = dir.getParentFile();
        }
        assertNotNull(mig);
        List<String> sorted = LocalDbSql.sortMigrationNames(mig.list());
        assertEquals("001_init.sql", sorted.get(0));
    }

    @Test
    public void accountFiles() throws Exception {
        JSONArray files = cases.getJSONArray("accountFile");
        for (int i = 0; i < files.length(); i++) {
            JSONObject c = files.getJSONObject(i);
            assertEquals(c.getString("expected"), LocalDbSql.accountFileName(c.getString("account"), c.getInt("index")));
        }
        JSONArray hashes = cases.getJSONArray("accountHash");
        for (int i = 0; i < hashes.length(); i++) {
            JSONObject c = hashes.getJSONObject(i);
            assertEquals(c.getString("expected"), LocalDbSql.accountHash(c.getString("userId")));
        }
        JSONArray valid = cases.getJSONArray("validAccount");
        for (int i = 0; i < valid.length(); i++) {
            JSONObject c = valid.getJSONObject(i);
            assertEquals(c.getString("account"), c.getBoolean("expected"), LocalDbSql.isValidAccount(c.getString("account")));
        }
        assertEquals(false, LocalDbSql.isValidAccount(null));
        try {
            LocalDbSql.accountHash("  ");
            fail("빈 아이디는 오류");
        } catch (IllegalArgumentException expected) {
            // 비어 있음
        }
    }

    @Test
    public void unknownStatementGivesNullTable() throws Exception {
        assertNull(LocalDbSql.extractMutatedTable("CREATE TRIGGER t AFTER INSERT ON x BEGIN SELECT 1; END"));
        assertEquals("rc_todo", LocalDbSql.extractMutatedTable("insert or ignore into RC_TODO (item_id) values (?)"));
    }

    // ---- 손상된 DB 백업 (CorruptDbBackup) ----

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static void write(File f, String text) throws Exception {
        Files.write(f.toPath(), text.getBytes(StandardCharsets.UTF_8));
    }

    private static String read(File f) throws Exception {
        return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
    }

    @Test
    public void corruptBackupMovesAllSideFiles() throws Exception {
        File db = new File(tmp.getRoot(), "hs_app_aaaaaaaa.db");
        write(db, "main");
        write(new File(db.getPath() + "-wal"), "wal");
        write(new File(db.getPath() + "-shm"), "shm");
        assertEquals(3, CorruptDbBackup.backup(db, 1000L).size());
        assertEquals(false, db.exists());
        assertEquals(false, new File(db.getPath() + "-wal").exists());
        assertEquals("main", read(new File(db.getPath() + ".corrupt.1000")));
        assertEquals("wal", read(new File(db.getPath() + "-wal.corrupt.1000")));
        assertEquals("본 파일이 없으면 아무것도 하지 않음", 0, CorruptDbBackup.backup(db, 2000L).size());
        assertEquals(Arrays.asList(1000L), CorruptDbBackup.stamps(db));
    }

    @Test
    public void corruptBackupKeepsNewestTwoPerAccountFile() throws Exception {
        File db = new File(tmp.getRoot(), "hs_app_aaaaaaaa.db");
        File other = new File(tmp.getRoot(), "hs_app_aaaaaaaa_2.db");
        write(other, "other");
        CorruptDbBackup.backup(other, 1L);
        for (long at = 1; at <= 4; at++) {
            write(db, "v" + at);
            write(new File(db.getPath() + "-wal"), "w" + at);
            CorruptDbBackup.backup(db, at * 1000);
        }
        assertEquals(Arrays.asList(3000L, 4000L), CorruptDbBackup.stamps(db));
        assertEquals(4, CorruptDbBackup.backups(db).size());
        assertEquals("다른 계정 파일의 백업은 그대로", Arrays.asList(1L), CorruptDbBackup.stamps(other));
        // 같은 시각에 또 손상돼도 앞 백업을 덮지 않음
        write(db, "v5");
        CorruptDbBackup.backup(db, 4000L);
        assertEquals(Arrays.asList(4000L, 4001L), CorruptDbBackup.stamps(db));
        assertEquals("v4", read(new File(db.getPath() + ".corrupt.4000")));
        // 로그아웃: 전부 삭제
        CorruptDbBackup.prune(db, 0);
        assertTrue(CorruptDbBackup.backups(db).isEmpty());
        assertEquals(1, CorruptDbBackup.backups(other).size());
    }

    @Test
    public void corruptBackupPruneForOwnerIsolatesCollidingAccounts() throws Exception {
        String accA = LocalDbSql.accountHash("owner-a");
        String accB = LocalDbSql.accountHash("owner-b");
        File db1 = new File(tmp.getRoot(), "hs_app_bbbbbbbb.db");
        File db2 = new File(tmp.getRoot(), "hs_app_bbbbbbbb_2.db");
        write(db1, "a-data");
        write(new File(db1.getPath() + "-wal"), "a-wal");
        write(db2, "b-data");
        CorruptDbBackup.backup(db1, accA, 1000L);
        CorruptDbBackup.backup(db2, accB, 2000L);
        // .owner 표식 파일은 backups() 목록에 섞이지 않아야 함
        assertEquals(2, CorruptDbBackup.backups(db1).size());
        assertEquals(1, CorruptDbBackup.backups(db2).size());
        // B가 로그아웃하면 B 소유(_2) 백업만 지워지고 A 소유(1번 슬롯) 백업은 남음
        assertEquals(1, CorruptDbBackup.pruneForOwner(tmp.getRoot(), accB));
        assertTrue(CorruptDbBackup.backups(db2).isEmpty());
        assertEquals(2, CorruptDbBackup.backups(db1).size());
        // A가 로그아웃하면 A 소유 백업도 완전히 삭제됨
        assertEquals(2, CorruptDbBackup.pruneForOwner(tmp.getRoot(), accA));
        assertTrue(CorruptDbBackup.backups(db1).isEmpty());
    }
}
