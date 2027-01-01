package kr.ac.hs.lmsnotifier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** 시간표 위젯이 무엇을 보여 주고 언제 다시 그리는지 */
public class TimetableWidgetTest {
    private static long at(String hm) {
        return TodoListParser.parseDeadlineMs("2027.03.09 " + hm + ":00"); // 화요일
    }

    private static JSONObject lesson(String name, int start, int end) throws Exception {
        return new JSONObject().put("name", name).put("room", "18404").put("start", start).put("end", end).put("color", 2);
    }

    private static JSONObject day(String date, String state, JSONObject... lessons) throws Exception {
        JSONArray a = new JSONArray();
        for (JSONObject l : lessons) a.put(l);
        return new JSONObject().put("date", date).put("state", state).put("lessons", a);
    }

    private static JSONArray days() throws Exception {
        return new JSONArray()
                .put(day("2027-03-09", "class", lesson("자료구조", 570, 645), lesson("운영체제", 840, 915)))
                .put(day("2027-03-10", "none"))
                .put(day("2027-03-11", "class", lesson("데이터베이스", 660, 735)));
    }

    @Test
    public void beforeDuringAndBetween() throws Exception {
        TimetableWidget.Model m = TimetableWidget.model(days(), true, at("09:00"));
        assertEquals(0, m.current);
        assertFalse(m.ongoing);
        assertEquals(at("09:30"), TimetableWidget.nextChange(m, at("09:00")));

        m = TimetableWidget.model(days(), true, at("09:30"));
        assertTrue(m.ongoing);
        assertEquals(at("10:45"), TimetableWidget.nextChange(m, at("09:30")));

        m = TimetableWidget.model(days(), true, at("10:45"));
        assertEquals(1, m.current);
        assertFalse(m.ongoing);
        assertNull(m.message);
    }

    @Test
    public void afterLastClassShowsNextDay() throws Exception {
        TimetableWidget.Model m = TimetableWidget.model(days(), true, at("15:15"));
        assertEquals(-1, m.current);
        assertEquals("오늘 수업이 끝났어요", m.message);
        assertEquals("데이터베이스", m.next.name);
        assertEquals("목", m.nextDay);
        assertEquals(at("00:00") + 86_400_000L, TimetableWidget.nextChange(m, at("15:15")));
    }

    @Test
    public void daysWithoutClasses() throws Exception {
        assertEquals("로그인하면 시간표가 보여요", TimetableWidget.model(days(), false, at("09:00")).message);
        String open = "앱을 열어 시간표를 확인해 주세요";
        assertEquals(open, TimetableWidget.model(null, true, at("09:00")).message);
        assertEquals(open, TimetableWidget.model(days(), true, at("09:00") + 28 * 86_400_000L).message); // 넘겨 둔 기간이 지남
        assertEquals(open, TimetableWidget.model(new JSONArray().put(day("2027-03-09", "unknown")), true, at("09:00")).message);
        assertEquals("방학이에요", TimetableWidget.model(new JSONArray().put(day("2027-03-09", "vacation")), true, at("09:00")).message);
        JSONArray holiday = new JSONArray().put(day("2027-03-09", "holiday").put("holiday", "임시공휴일"))
                .put(day("2027-03-10", "class", lesson("자료구조", 570, 645)));
        TimetableWidget.Model m = TimetableWidget.model(holiday, true, at("09:00"));
        assertEquals("임시공휴일", m.message);
        assertEquals("내일", m.nextDay);
    }

    @Test
    public void rowsDropFinishedFirst() throws Exception {
        JSONArray four = new JSONArray().put(day("2027-03-09", "class",
                lesson("가", 540, 600), lesson("나", 600, 660), lesson("다", 660, 720), lesson("라", 720, 780)));
        TimetableWidget.Model m = TimetableWidget.model(four, true, at("11:30"));
        assertEquals(2, m.current);
        assertEquals(0, TimetableWidget.firstRow(m, 5));
        assertEquals(1, TimetableWidget.firstRow(m, 3));
        assertEquals(2, TimetableWidget.firstRow(m, 1));
        assertEquals(3, TimetableWidget.rowsForHeight(0, 1f));
        assertEquals(4, TimetableWidget.rowsForHeight(150, 1f));
        assertEquals(1, TimetableWidget.rowsForHeight(60, 2f));
        assertEquals("00:55", TimetableWidget.hm(1495));
    }
}
