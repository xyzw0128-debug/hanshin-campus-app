package kr.ac.hs.lmsnotifier;

import static org.junit.Assert.assertEquals;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.Test;

public class BackgroundSyncWorkerTest {
    private static List<TodoListParser.TodoItem> items(String... ids) {
        List<TodoListParser.TodoItem> out = new ArrayList<>();
        for (String id : ids) out.add(new TodoListParser.TodoItem(id, "tab2", "C1", "과목", id, "", true));
        return out;
    }

    private static List<String> claim(Set<String> seen, boolean seeded, String... ids) {
        List<String> out = new ArrayList<>();
        for (TodoListParser.TodoItem i : BackgroundSyncWorker.claimNew(seen, seeded, items(ids))) out.add(i.id);
        return out;
    }

    @Test
    public void firstCheckOnlyRecords_thenEachNewItemOnce() {
        Set<String> seen = new HashSet<>();
        assertEquals(new ArrayList<String>(), claim(seen, false, "w1", "w2"));
        assertEquals(Arrays.asList("w3"), claim(seen, true, "w1", "w2", "w3"));
        assertEquals(new ArrayList<String>(), claim(seen, true, "w1", "w2", "w3"));
    }

    @Test
    public void emptyFirstCheck_stillAlertsLater() {
        Set<String> seen = new HashSet<>();
        claim(seen, false);
        assertEquals(Arrays.asList("w1"), claim(seen, true, "w1", "w1"));
    }
}
