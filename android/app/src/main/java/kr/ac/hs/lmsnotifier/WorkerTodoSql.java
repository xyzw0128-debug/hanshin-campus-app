package kr.ac.hs.lmsnotifier;

import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import kr.ac.hs.lmsnotifier.TodoListParser.TodoItem;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * 워커가 받은 할 일 목록 → rc_todo 행 단위 부분 갱신 문장 (docs/db-redesign.md 9절).
 * 앱의 전체 동기화(src/sync/lmsShadow.ts)와 달리 sync_gen을 올리지 않고, 목록에 없는 항목을 사라진 것으로 표시하지도 않는다.
 * fetched_at이 워커의 요청 시각보다 늦은 행(그 사이 앱이 동기화함)은 건드리지 않는다.
 * SQL_* 상수는 tests/test_ledger.mjs가 이 파일에서 꺼내 실제 SQLite로 검사한다 (문자열 리터럴을 +로만 이을 것).
 */
final class WorkerTodoSql {
    /** 과목 이름은 앱과 같은 규칙: 과목 목록에 있으면 그 이름, 없으면 할 일 목록의 이름 (lmsScraper.ts parseTodoListHtml) */
    static final String SQL_INSERT =
            "INSERT OR IGNORE INTO rc_todo(item_id, course_id, course_name, kind, title, due_at, submitted, progress, gone_at, raw_json, scope, sync_gen, fetched_at) "
                    + "VALUES (?, ?, COALESCE((SELECT c.title FROM rc_course c WHERE c.course_id = ? AND c.title <> ''), ?), ?, ?, ?, 0, ?, NULL, NULL, 'lms_todo', "
                    + "COALESCE((SELECT sync_gen FROM sync_state WHERE source = 'lms_todo'), 0), ?)";
    /** 날짜·진도를 못 읽었으면(NULL) 이전 값을 남긴다 */
    static final String SQL_UPDATE =
            "UPDATE rc_todo SET course_name = COALESCE((SELECT c.title FROM rc_course c WHERE c.course_id = ? AND c.title <> ''), NULLIF(?, ''), course_name), "
                    + "title = ?, due_at = COALESCE(?, due_at), progress = COALESCE(?, progress), gone_at = NULL, fetched_at = ? "
                    + "WHERE item_id = ? AND fetched_at <= ?";
    static final String SQL_COMPLETE =
            "UPDATE rc_todo SET submitted = 1, fetched_at = ? WHERE item_id = ? AND submitted = 0 AND fetched_at <= ?";

    private static final Pattern PERCENT = Pattern.compile("(\\d+)%");

    private WorkerTodoSql() {
    }

    /** complete가 null이면(그 요청 실패) 완료 반영만 건너뜀 */
    static JSONArray statements(List<TodoItem> proceedable, long proceedableAt, List<TodoItem> complete, long completeAt) throws JSONException {
        JSONArray out = new JSONArray();
        for (TodoItem t : proceedable) {
            String kind = DeadlineReminders.kindOfTab(t.tab);
            if (kind == null || !t.isPending) continue;
            String courseId = t.courseId == null || t.courseId.isEmpty() ? null : t.courseId;
            String courseNm = t.courseNm == null ? "" : t.courseNm;
            String title = title(t);
            long due = TodoListParser.parseDeadlineMs(t.dateStr);
            Long dueAt = due == Long.MAX_VALUE ? null : Long.valueOf(due);
            Integer parsedProgress = DeadlineReminders.KIND_LECTURE.equals(kind) ? progress(t.title) : null;
            Integer insertProgress = parsedProgress != null
                    ? parsedProgress
                    : (DeadlineReminders.KIND_LECTURE.equals(kind) ? Integer.valueOf(0) : null);
            out.put(LedgerDb.stmt(SQL_INSERT, t.id, courseId, courseId, courseNm, kind, title, dueAt, insertProgress, proceedableAt));
            out.put(LedgerDb.stmt(SQL_UPDATE, courseId, courseNm, title, dueAt, parsedProgress, proceedableAt, t.id, proceedableAt));
        }
        if (complete != null) {
            for (TodoItem t : complete) {
                if (DeadlineReminders.kindOfTab(t.tab) == null) continue; // 과목 공지(tab9)
                out.put(LedgerDb.stmt(SQL_COMPLETE, completeAt, t.id, completeAt));
            }
        }
        return out;
    }

    /** 앱이 저장하는 제목과 같게: 퀴즈·시험은 머리말을 붙임 (lmsScraper.ts parseTodoListHtml) */
    static String title(TodoItem t) {
        boolean exam = "tab8".equals(t.tab);
        if (!exam && !"tab7".equals(t.tab)) return t.title;
        return t.title.startsWith("[퀴즈]") || t.title.startsWith("[시험]") ? t.title : (exam ? "[시험] " : "[퀴즈] ") + t.title;
    }

    /** 진도율(% 표기)을 못 읽었으면 null을 돌려줘 SQL_UPDATE의 COALESCE(?, progress)가 기존 값을 보존하게 함 */
    private static Integer progress(String title) {
        if (title == null) return null;
        Matcher m = PERCENT.matcher(title);
        try {
            return m.find() ? Integer.valueOf(m.group(1)) : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }
}
