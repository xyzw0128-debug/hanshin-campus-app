package kr.ac.hs.lmsnotifier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Calendar;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** v_agenda 행 → 마감 알림 항목, 발화 판정·중복 차단, 알림·위젯 글자. 실행: cd android && ./gradlew testDebugUnitTest */
public class DeadlineRemindersTest {
    private static final long NOW = TodoListParser.parseDeadlineMs("2026.10.14 12:00:00");
    private static final String D1 = DeadlineReminders.SLOT_D1;
    private static final String H3 = DeadlineReminders.SLOT_H3;

    private static JSONObject row(String entry, String srcKind, String srcId, String sub, String course, String title, Object dueAt) throws Exception {
        return new JSONObject().put("entry_kind", entry).put("src_kind", srcKind).put("src_id", srcId)
                .put("sub_kind", sub == null ? JSONObject.NULL : sub).put("course_name", course == null ? JSONObject.NULL : course)
                .put("title", title).put("due_at", dueAt);
    }

    private static DeadlineReminders.Item todo(String id, long dueAt) throws Exception {
        return DeadlineReminders.fromRows(new JSONArray().put(row("todo", "todo", id, "assignment", "과목", "보고서", dueAt))).get(0);
    }

    @Test
    public void agendaRowsToItems() throws Exception {
        long due = NOW + DeadlineReminders.DAY_MS;
        List<DeadlineReminders.Item> items = DeadlineReminders.fromRows(new JSONArray()
                .put(row("todo", "todo", "C1_assignment_1", "assignment", "과목", "보고서", due))
                .put(row("todo", "todo", "C1_quiz_2", "quiz", "과목", "[퀴즈] 1차", due))
                .put(row("todo", "todo", "C1_lecture_3", "lecture", "과목", "1주차", due))
                .put(row("event", "hp_schedule", "2864", "etc", null, "수강신청", due))
                .put(row("event", "hs_period", "reg_1", "reg", null, "휴학 신청", due))
                .put(row("event", "eroom", "77", "nonsubject", null, "특강", due))
                .put(row("todo", "todo", "", "assignment", "과목", "id 없음", due))
                .put(row("todo", "todo", "x", "assignment", "과목", "마감 없음", JSONObject.NULL))
                .put("행이 아님"));
        assertEquals(6, items.size());
        assertEquals("C1_assignment_1", items.get(0).id);
        assertEquals(DeadlineReminders.KIND_ASSIGNMENT, items.get(0).kind);
        assertEquals(due, items.get(0).deadlineMs);
        assertEquals(DeadlineReminders.KIND_QUIZ, items.get(1).kind);
        assertEquals(DeadlineReminders.KIND_LECTURE, items.get(2).kind);
        // 화면 항목 id와 같은 규칙 (src/utils/alertKey.ts)
        assertEquals("hp_schedule_2864", items.get(3).id);
        assertEquals("hs_period_reg_1", items.get(4).id);
        assertEquals("er_77", items.get(5).id);
        assertEquals(DeadlineReminders.KIND_SCHEDULE, items.get(3).kind);
        assertEquals("NULL이 \"null\" 글자로 나오면 안 됨", "", items.get(3).courseNm);
    }

    @Test
    public void fireOnlyWhenStillDue() throws Exception {
        long due = NOW + DeadlineReminders.DAY_MS;
        DeadlineReminders.Item it = todo("a", due);
        assertNull(DeadlineReminders.skipReason(it, D1, NOW));
        assertNull("늦게 울려도 마감 전이면 알림", DeadlineReminders.skipReason(it, D1, due - 1));
        assertEquals("item gone", DeadlineReminders.skipReason(null, D1, NOW)); // 제출·숨김·알림 끔 → 목록에 없음
        assertEquals("deadline passed", DeadlineReminders.skipReason(it, H3, due));
        assertEquals("deadline moved", DeadlineReminders.skipReason(todo("a", due + DeadlineReminders.DAY_MS), D1, NOW));
        assertEquals("deadline moved", DeadlineReminders.skipReason(it, H3, NOW));
        assertNull(DeadlineReminders.skipReason(it, H3, due - DeadlineReminders.H3_MS));
        // 장시간 절전 뒤 3시간 전 구간에 도착한 d1 알람: h3가 켜져 있으면 중복 발화 방지
        assertEquals("superseded by h3", DeadlineReminders.skipReason(it, D1, due - DeadlineReminders.H3_MS, true));
        assertNull("h3가 꺼져 있으면 d1은 그대로 발송", DeadlineReminders.skipReason(it, D1, due - DeadlineReminders.H3_MS, false));
    }

    @Test
    public void claimOncePerDeadline() throws Exception {
        FakeLedgerStore s = new FakeLedgerStore();
        long due = NOW + DeadlineReminders.DAY_MS;
        assertTrue(DeadlineReminders.claim(s, todo("a", due), D1, NOW));
        assertFalse("같은 알람이 두 번 울려도 한 번만", DeadlineReminders.claim(s, todo("a", due), D1, NOW + 1));
        assertTrue("3시간 전 알림은 별개", DeadlineReminders.claim(s, todo("a", due), H3, NOW));
        assertTrue("마감이 연장되면 다시 알림", DeadlineReminders.claim(s, todo("a", due + DeadlineReminders.DAY_MS), D1, NOW));
        assertEquals(3, s.reminders.size());
        assertEquals("worker", s.notifications.get("remind:todo:a:d1:" + due).get(4));
    }

    @Test
    public void claimBlockedByEitherLedger() throws Exception {
        FakeLedgerStore s = new FakeLedgerStore();
        long due = NOW + DeadlineReminders.DAY_MS;
        LedgerDb.claimNotification(s, "remind:todo:a:d1:" + due, "todo", "app", NOW, "app");
        assertFalse(DeadlineReminders.claim(s, todo("a", due), D1, NOW));
        s.fileExists = false;
        assertFalse("계정 파일이 지워졌으면 알리지 않음", DeadlineReminders.claim(s, todo("b", due), D1, NOW));
    }

    @Test
    public void notificationTexts() throws Exception {
        long due = TodoListParser.parseDeadlineMs("2026.10.20 18:00");
        DeadlineReminders.Item sc = DeadlineReminders.fromRows(new JSONArray().put(row("event", "hp_schedule", "2864", null, null, "수강신청", due))).get(0);
        assertEquals("news:schedule", DeadlineReminders.openTarget(sc));
        assertEquals("📅 [학사일정] 내일 마감", DeadlineReminders.notificationTitle(sc, D1));
        assertEquals("마감 시각이 추정값이라 날짜만", "2026.10.20", DeadlineReminders.deadlineText(sc));
        DeadlineReminders.Item er = DeadlineReminders.fromRows(new JSONArray().put(row("event", "eroom", "7", null, null, "특강", due))).get(0);
        assertEquals("2026.10.20 18:00", DeadlineReminders.deadlineText(er));
        assertEquals("⏰ [과목] 마감 하루 전", DeadlineReminders.notificationTitle(todo("x", due), D1));
        assertEquals("2026.10.20 18:00", DeadlineReminders.deadlineText(todo("x", due)));
        assertEquals("todo:assignments", DeadlineReminders.openTarget(todo("x", due)));
    }

    @Test
    public void deadlineSecondsMatchApp() {
        // 앱(lmsScraper.ts parseLectureDeadline)과 같은 규칙: 시:분만 있으면 0초, 날짜만 있으면 23:59:59
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(TodoListParser.parseDeadlineMs("2026.10.15 23:59"));
        assertEquals(0, c.get(Calendar.SECOND));
        c.setTimeInMillis(TodoListParser.parseDeadlineMs("2026.10.15"));
        assertEquals(23, c.get(Calendar.HOUR_OF_DAY));
        assertEquals(59, c.get(Calendar.MINUTE));
        assertEquals(59, c.get(Calendar.SECOND));
    }

    /** 위젯 글자: 마감 시각, 확인 시각, 높이에 맞춘 줄 수 (NOW = 2026-10-14 수요일) */
    @Test
    public void widgetTexts() {
        assertEquals("오늘 23:59", DeadlineWidgetProvider.timeText(TodoListParser.parseDeadlineMs("2026.10.14 23:59:00"), NOW));
        assertEquals("내일 09:00", DeadlineWidgetProvider.timeText(TodoListParser.parseDeadlineMs("2026.10.15 09:00:00"), NOW));
        assertEquals("화 18:00", DeadlineWidgetProvider.timeText(TodoListParser.parseDeadlineMs("2026.10.20 18:00:00"), NOW));
        assertEquals("10/21 18:00", DeadlineWidgetProvider.timeText(TodoListParser.parseDeadlineMs("2026.10.21 18:00:00"), NOW));
        long checked = TodoListParser.parseDeadlineMs("2026.10.14 10:36:00");
        assertEquals("외 3건, 10:36 확인", DeadlineWidgetProvider.meta(3, checked, false, NOW));
        assertEquals("10:36 확인", DeadlineWidgetProvider.meta(0, checked, false, NOW));
        assertEquals("확인 못 함, 10:36 기준", DeadlineWidgetProvider.meta(3, checked, true, NOW));
        assertEquals("", DeadlineWidgetProvider.meta(0, 0, true, NOW));
        assertEquals(3, DeadlineWidgetProvider.rowsForHeight(0, 1f));
        assertEquals(1, DeadlineWidgetProvider.rowsForHeight(110, 1f));
        assertEquals(3, DeadlineWidgetProvider.rowsForHeight(190, 1f));
        assertEquals(2, DeadlineWidgetProvider.rowsForHeight(190, 1.3f));
    }
}
