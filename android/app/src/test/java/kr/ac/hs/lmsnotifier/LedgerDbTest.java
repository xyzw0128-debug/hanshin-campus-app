package kr.ac.hs.lmsnotifier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import kr.ac.hs.lmsnotifier.TodoListParser.TodoItem;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** 공용 장부 Java 헬퍼와 워커의 rc_todo 문장 (docs/db-redesign.md 9절). SQL 자체는 tests/test_ledger.mjs가 실제 SQLite로 확인 */
public class LedgerDbTest {
    private static final long NOW = 1_900_000_000_000L;

    @Test
    public void keysMatchTypeScript() {
        // tests/test_ledger.mjs '키 모양'과 같은 기대값
        assertEquals("todo:C1_assignment_1:d1:1900000000000", LedgerDb.reminderKey("todo", "C1_assignment_1", "d1", NOW));
        assertEquals("new:lms_todo:C1_assignment_1", LedgerDb.newItemNotifKey(LedgerDb.KIND_TODO, "C1_assignment_1"));
        assertEquals("lms_todo", LedgerDb.seenKindOfLegacyId("C1_assignment_1"));
        assertEquals("lms_todo", LedgerDb.seenKindOfLegacyId("C1_lecture_1"));
        assertEquals("lms_todo", LedgerDb.seenKindOfLegacyId("C1_quiz_1"));
        assertEquals("lms_notice", LedgerDb.seenKindOfLegacyId("C1_notice_1"));
        assertEquals("lms_notice", LedgerDb.seenKindOfLegacyId("12345"));
    }

    @Test
    public void onlyFullHashCanBeActive() {
        assertTrue(LedgerDb.isAccountHash(LocalDbSql.accountHash("unit-test")));
        assertFalse(LedgerDb.isAccountHash("guest"));
        assertFalse(LedgerDb.isAccountHash("202012345"));
        assertFalse(LedgerDb.isAccountHash(null));
    }

    @Test
    public void claimOnlyOnce() throws Exception {
        FakeLedgerStore s = new FakeLedgerStore();
        assertTrue(LedgerDb.claimNotification(s, "k", "lms_todo", "ch", NOW, LedgerDb.SENT_BY_WORKER));
        assertFalse(LedgerDb.claimNotification(s, "k", "lms_todo", "ch", NOW, LedgerDb.SENT_BY_WORKER));
        assertEquals(Arrays.<Object>asList("k", "lms_todo", "ch", NOW, "worker"), s.notifications.get("k"));
        assertTrue(LedgerDb.claimSentReminder(s, "r", "todo:x", NOW + 1, NOW));
        assertFalse(LedgerDb.claimSentReminder(s, "r", "todo:x", NOW + 1, NOW));
        assertEquals(Arrays.<Object>asList("r", "todo:x", NOW + 1, NOW), s.reminders.get("r"));
    }

    @Test
    public void missingAccountFileNeverSends() throws Exception {
        FakeLedgerStore s = new FakeLedgerStore();
        s.fileExists = false;
        assertFalse(LedgerDb.claimNotification(s, "k", "lms_todo", "ch", NOW, LedgerDb.SENT_BY_WORKER));
        assertFalse(LedgerDb.claimSentReminder(s, "r", "todo:x", NOW + 1, NOW));
        assertTrue(LedgerDb.getSeenKeys(s, LedgerDb.KIND_TODO).isEmpty());
    }

    @Test
    public void seenAndSeeded() throws Exception {
        FakeLedgerStore s = new FakeLedgerStore();
        assertFalse(LedgerDb.isSeeded(s, LedgerDb.KIND_TODO));
        LedgerDb.markSeen(s, LedgerDb.KIND_TODO, Arrays.asList("a", "", null, "b"), NOW);
        LedgerDb.markSeen(s, LedgerDb.KIND_TODO, Collections.singletonList("a"), NOW + 5);
        assertEquals(new HashSet<>(Arrays.asList("a", "b")), LedgerDb.getSeenKeys(s, LedgerDb.KIND_TODO));
        assertEquals(Arrays.<Object>asList("lms_todo", "a", NOW, NOW + 5), s.seen.get("lms_todo|a"));
        assertTrue(LedgerDb.isSeen(s, LedgerDb.KIND_TODO, "a"));
        assertFalse(LedgerDb.isSeen(s, LedgerDb.KIND_NOTICE, "a"));
        assertTrue(LedgerDb.isSeeded(s, LedgerDb.KIND_TODO));
        assertFalse(LedgerDb.isSeeded(s, LedgerDb.KIND_NOTICE));
        LedgerDb.clearSeeded(s);
        assertFalse(LedgerDb.isSeeded(s, LedgerDb.KIND_TODO));
        assertTrue("본 기록은 남음", LedgerDb.isSeen(s, LedgerDb.KIND_TODO, "a"));
    }

    @Test
    public void legacyWorkerSeenImportedOnceInOneBatch() throws Exception {
        FakeLedgerStore s = new FakeLedgerStore();
        assertEquals(2, LedgerDb.importLegacySeen(s, Arrays.asList("C1_assignment_1", "C1_notice_2", ""), true, false, NOW));
        assertEquals("표시와 데이터가 batch 하나", 1, s.batches);
        assertTrue(LedgerDb.isSeen(s, LedgerDb.KIND_TODO, "C1_assignment_1"));
        assertTrue(LedgerDb.isSeen(s, LedgerDb.KIND_NOTICE, "C1_notice_2"));
        assertTrue(LedgerDb.isSeeded(s, LedgerDb.KIND_TODO));
        assertFalse(LedgerDb.isSeeded(s, LedgerDb.KIND_NOTICE));
        assertEquals(-1, LedgerDb.importLegacySeen(s, Collections.singletonList("C1_quiz_9"), true, true, NOW));
        assertFalse(LedgerDb.isSeen(s, LedgerDb.KIND_TODO, "C1_quiz_9"));
        assertEquals("옛 기록이 없어도 표시는 남김", 0, LedgerDb.importLegacySeen(new FakeLedgerStore(), null, false, false, NOW));
    }

    @Test
    public void schoolNotifiedOnlyGrows() throws Exception {
        FakeLedgerStore s = new FakeLedgerStore();
        LedgerDb.writeWorkerSchoolNotified(s, "s1", 10, NOW);
        LedgerDb.writeWorkerSchoolNotified(s, "s1", 7, NOW);
        assertEquals(10, LedgerDb.readWorkerSchoolNotified(s).getLong("s1"));
        LedgerDb.writeWorkerSchoolNotified(s, "s1", 12, NOW);
        assertEquals(12, LedgerDb.readWorkerSchoolNotified(s).getLong("s1"));
    }

    private static JSONArray params(JSONArray st, int i) throws Exception {
        return st.getJSONObject(i).getJSONArray("params");
    }

    private static int countMarks(String sql) {
        return sql.length() - sql.replace("?", "").length();
    }

    @Test
    public void workerTodoStatements() throws Exception {
        List<TodoItem> pending = Arrays.asList(
                new TodoItem("C1_assignment_1", "tab5", "C1", "과목", "보고서", "2026.10.20 23:59", true),
                new TodoItem("C1_quiz_2", "tab8", "C1", "과목", "중간", "", true),
                new TodoItem("C1_lecture_3", "tab2", "", "과목", "1주차 (40%)", "2026.10.20 23:59", true),
                new TodoItem("C1_lecture_nopct", "tab2", "C1", "과목", "2주차 보충", "2026.10.20 23:59", true),
                new TodoItem("C1_notice_4", "tab9", "C1", "과목", "공지", "", true),
                new TodoItem("C1_assignment_5", "tab5", "C1", "과목", "끝난 것", "", false));
        List<TodoItem> complete = Arrays.asList(
                new TodoItem("C1_assignment_6", "tab5", "C1", "과목", "제출함", "", false),
                new TodoItem("C1_notice_7", "tab9", "C1", "과목", "공지", "", false));
        JSONArray st = WorkerTodoSql.statements(pending, NOW, complete, NOW + 1);
        assertEquals("진행 중 4개 × 2문장 + 완료 1개 (과목 공지·미완료 아닌 항목은 제외)", 9, st.length());
        for (int i = 0; i < st.length(); i++) {
            JSONObject s = st.getJSONObject(i);
            assertEquals(s.getString("sql"), countMarks(s.getString("sql")), s.getJSONArray("params").length());
        }
        long due = TodoListParser.parseDeadlineMs("2026.10.20 23:59");
        // 매개변수 순서: tests/test_ledger.mjs workerRow와 같아야 함
        assertEquals(LedgerDb.params("C1_assignment_1", "C1", "C1", "과목", "assignment", "보고서", due, null, NOW).toString(), params(st, 0).toString());
        assertEquals(LedgerDb.params("C1", "과목", "보고서", due, null, NOW, "C1_assignment_1", NOW).toString(), params(st, 1).toString());
        assertEquals(LedgerDb.params("C1_quiz_2", "C1", "C1", "과목", "quiz", "[시험] 중간", null, null, NOW).toString(), params(st, 2).toString());
        assertEquals(LedgerDb.params("C1_lecture_3", null, null, "과목", "lecture", "1주차 (40%)", due, 40, NOW).toString(), params(st, 4).toString());
        // % 표기가 없는 강의: INSERT는 0, UPDATE는 NULL로 바인딩해 기존 progress 보존 (M4)
        assertEquals(LedgerDb.params("C1_lecture_nopct", "C1", "C1", "과목", "lecture", "2주차 보충", due, 0, NOW).toString(), params(st, 6).toString());
        assertEquals(LedgerDb.params("C1", "과목", "2주차 보충", due, null, NOW, "C1_lecture_nopct", NOW).toString(), params(st, 7).toString());
        assertEquals(WorkerTodoSql.SQL_COMPLETE, st.getJSONObject(8).getString("sql"));
        assertEquals(LedgerDb.params(NOW + 1, "C1_assignment_6", NOW + 1).toString(), params(st, 8).toString());
        assertEquals("완료 요청이 실패하면 완료 반영만 건너뜀", 8, WorkerTodoSql.statements(pending, NOW, null, 0).length());
    }

    @Test
    public void workerTitlePrefix() {
        assertEquals("[퀴즈] 1차", WorkerTodoSql.title(new TodoItem("q", "tab7", "C1", "과목", "1차", "", true)));
        assertEquals("[퀴즈] 1차", WorkerTodoSql.title(new TodoItem("q", "tab7", "C1", "과목", "[퀴즈] 1차", "", true)));
        assertEquals("보고서", WorkerTodoSql.title(new TodoItem("a", "tab5", "C1", "과목", "보고서", "", true)));
    }
}
