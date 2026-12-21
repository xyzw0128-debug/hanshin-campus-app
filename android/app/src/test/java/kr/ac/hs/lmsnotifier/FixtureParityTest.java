package kr.ac.hs.lmsnotifier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/**
 * 공용 fixture(저장소 루트 tests/fixtures/)를 Java 파서로 읽어 expected.json과 비교한다.
 * 같은 파일을 TS 테스트(tests/test_fixtures.mjs, npm test)도 읽으므로 두 파서의 결과가 같다는 것을 보장한다.
 * 실행: cd android && ./gradlew testDebugUnitTest
 */
public class FixtureParityTest {

    /** 작업 폴더(android/app 등)에서 위로 올라가며 tests/fixtures 를 찾는다 */
    private static File fixturesDir() {
        File dir = new File(System.getProperty("user.dir")).getAbsoluteFile();
        while (dir != null) {
            File f = new File(dir, "tests/fixtures");
            if (f.isDirectory()) return f;
            dir = dir.getParentFile();
        }
        throw new AssertionError("tests/fixtures 를 찾지 못함 (user.dir=" + System.getProperty("user.dir") + ")");
    }

    private static String read(File f) throws Exception {
        return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
    }

    private static List<File> htmlFiles(String sub) {
        File[] files = new File(fixturesDir(), sub).listFiles((d, name) -> name.endsWith(".html"));
        assertTrue(sub + " fixture가 비어 있음", files != null && files.length > 0);
        Arrays.sort(files);
        return Arrays.asList(files);
    }

    private static JSONObject expectedFor(File html) throws Exception {
        File f = new File(html.getParentFile(), html.getName().replaceAll("\\.html$", ".expected.json"));
        assertTrue(f.getName() + " 없음", f.isFile());
        return new JSONObject(read(f));
    }

    /** TS test_fixtures.mjs localStamp 와 같은 형식 (기기 현지 시각) */
    private static String localStamp(long ms) {
        if (ms == Long.MAX_VALUE) return null;
        return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).format(new Date(ms));
    }

    private static String kindOf(String tab) {
        switch (tab) {
            case "tab5": return "assignment";
            case "tab2": return "lecture";
            case "tab7":
            case "tab8": return "quiz";
            case "tab9": return "board";
            default: return "unknown:" + tab;
        }
    }

    private static String row(String id, String kind, String deadline) {
        return id + "\t" + kind + "\t" + deadline;
    }

    @Test
    public void lmsTodoMatchesExpected() throws Exception {
        for (File html : htmlFiles("lms_todo")) {
            JSONArray items = expectedFor(html).getJSONArray("items");
            List<String> expected = new ArrayList<>();
            for (int i = 0; i < items.length(); i++) {
                JSONObject o = items.getJSONObject(i);
                expected.add(row(o.getString("id"), o.getString("kind"), o.isNull("deadline") ? null : o.getString("deadline")));
            }
            List<String> actual = new ArrayList<>();
            for (TodoListParser.TodoItem it : TodoListParser.parse(read(html), 0L)) {
                String kind = kindOf(it.tab);
                // 과목 공지의 날짜는 등록일이라 마감이 아님 (TS도 마감 없음)
                String deadline = "board".equals(kind) ? null : localStamp(TodoListParser.parseDeadlineMs(it.dateStr));
                actual.add(row(it.id, kind, deadline));
            }
            actual.sort(null);
            assertEquals(html.getName() + ": Java 결과가 expected.json과 다름", expected, actual);
        }
    }

    @Test
    public void k2webBoardMatchesExpected() throws Exception {
        for (File html : htmlFiles("k2web_board")) {
            JSONObject exp = expectedFor(html);
            List<SchoolNoticeParser.Notice> list = SchoolNoticeParser.parse("k2", read(html), exp.getString("sourceId"));

            List<String> expected = new ArrayList<>();
            JSONArray items = exp.getJSONArray("items");
            for (int i = 0; i < items.length(); i++) {
                expected.add(items.getJSONObject(i).getString("no") + "\t" + items.getJSONObject(i).getString("title"));
            }
            List<String> actual = new ArrayList<>();
            for (SchoolNoticeParser.Notice n : list) actual.add(n.no + "\t" + n.title);
            assertEquals(html.getName() + ": Java 번호·제목이 expected.json과 다름", expected, actual);

            List<String> expectedNew = new ArrayList<>();
            JSONArray newNos = exp.getJSONArray("newNos");
            for (int i = 0; i < newNos.length(); i++) expectedNew.add(newNos.getString(i));
            List<String> actualNew = new ArrayList<>();
            for (SchoolNoticeParser.Notice n : SchoolNoticeParser.findNew(list, exp.getLong("lastSeen"))) actualNew.add(n.no);
            assertEquals(html.getName() + ": Java 새 글 판단이 expected.json과 다름", expectedNew, actualNew);
        }
    }
}
