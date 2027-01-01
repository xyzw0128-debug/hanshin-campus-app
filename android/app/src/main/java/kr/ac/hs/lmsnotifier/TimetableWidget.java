package kr.ac.hs.lmsnotifier;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 홈 화면 시간표 위젯 (TimetableSmallWidget · TimetableLargeWidget이 함께 씀).
 * 앱이 계산해 넘긴 앞으로 28일의 날짜별 수업(src/utils/widgetTimetable.ts)만 읽고, 학기·연강은 여기서 판단하지 않는다.
 * 다시 그리는 때: 앱이 새 시간표를 넘길 때, 수업이 시작·끝날 때와 자정(ACTION_TICK 알람), 그리고 30분 주기(updatePeriodMillis).
 */
public abstract class TimetableWidget extends AppWidgetProvider {
    private static final String ACTION_TICK = "kr.ac.hs.lmsnotifier.TIMETABLE_WIDGET_TICK";
    private static final String PREFS = "hs_timetable_widget";
    private static final String KEY_ACCOUNT = "account";
    private static final String KEY_DAYS = "days";

    // PendingIntent 요청 코드 (마감 위젯은 7401~7410)
    private static final int REQ_OPEN = 7421;
    private static final int REQ_TICK = 7430;

    private static final int[] SUBJ_DRAWABLES = {R.drawable.widget_subj_0, R.drawable.widget_subj_1, R.drawable.widget_subj_2,
            R.drawable.widget_subj_3, R.drawable.widget_subj_4, R.drawable.widget_subj_5, R.drawable.widget_subj_6,
            R.drawable.widget_subj_7, R.drawable.widget_subj_8};

    // 큰 위젯에 들어가는 줄 수 계산용(dp): 안팎 여백, 제목 줄 글자, 줄 여백, 줄 글자
    private static final int PAD_DP = 27;
    private static final int HEAD_DP = 19;
    private static final int ROW_PAD_DP = 6;
    private static final int ROW_TEXT_DP = 20;
    private static final int MAX_ROWS = 10;

    static final class Lesson {
        final String name;
        final String room;
        final int start;
        final int end;
        final int color;

        Lesson(JSONObject o) {
            name = o.optString("name");
            room = o.optString("room");
            start = o.optInt("start");
            end = o.optInt("end");
            color = o.optInt("color", -1);
        }
    }

    /** 지금 보여 줄 내용 */
    static final class Model {
        /** 오늘 수업 전부 (없으면 빈 목록) */
        final List<Lesson> lessons = new ArrayList<>();
        /** 아직 끝나지 않은 첫 수업의 자리. 남은 수업이 없으면 -1 */
        int current = -1;
        /** current 수업이 진행 중인지 */
        boolean ongoing;
        /** 남은 수업이 없을 때의 안내 (있으면 null) */
        String message;
        /** 남은 수업이 없을 때 다음 수업일의 첫 수업 (모르면 null) */
        Lesson next;
        /** "내일", "목", "3/2" */
        String nextDay;
    }

    // ---------- 저장 ----------

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void save(Context context, String account, JSONArray days) {
        String next = days.toString();
        SharedPreferences p = prefs(context);
        if (account.equals(p.getString(KEY_ACCOUNT, null)) && next.equals(p.getString(KEY_DAYS, null))) return;
        p.edit().putString(KEY_ACCOUNT, account).putString(KEY_DAYS, next).apply();
        refreshAll(context);
    }

    /** 로그아웃(null)·계정 전환: 다른 계정의 시간표를 지움 (다시 그리기는 부르는 쪽의 reschedule이 함) */
    static void onAccountChanged(Context context, String account) {
        String saved = prefs(context).getString(KEY_ACCOUNT, null);
        if (saved != null && !saved.equals(account)) prefs(context).edit().clear().apply();
    }

    /** 지금 로그인한 계정의 시간표. 없으면 null */
    private static JSONArray load(Context context, String account) {
        SharedPreferences p = prefs(context);
        if (account == null || !account.equals(p.getString(KEY_ACCOUNT, null))) return null;
        try {
            return new JSONArray(p.getString(KEY_DAYS, "[]"));
        } catch (JSONException e) {
            return null;
        }
    }

    // ---------- 무엇을 보여 줄지 (안드로이드 화면과 무관, 단위 테스트 대상) ----------

    static Model model(JSONArray days, boolean signedIn, long now) {
        Model m = new Model();
        if (!signedIn) {
            m.message = "로그인하면 시간표가 보여요";
            return m;
        }
        int today = -1;
        String date = dateOf(now);
        for (int i = 0; days != null && i < days.length(); i++) {
            JSONObject d = days.optJSONObject(i);
            if (d != null && date.equals(d.optString("date"))) today = i;
        }
        String state = today < 0 ? "unknown" : days.optJSONObject(today).optString("state");
        if ("unknown".equals(state)) {
            m.message = "앱을 열어 시간표를 확인해 주세요";
            return m;
        }
        m.lessons.addAll(lessonsOf(days.optJSONObject(today)));
        int minute = minuteOf(now);
        for (int i = 0; i < m.lessons.size() && m.current < 0; i++) {
            if (m.lessons.get(i).end > minute) m.current = i;
        }
        if (m.current >= 0) {
            m.ongoing = m.lessons.get(m.current).start <= minute;
            return m;
        }
        String holiday = days.optJSONObject(today).optString("holiday");
        m.message = !m.lessons.isEmpty() ? "오늘 수업이 끝났어요"
                : "vacation".equals(state) ? "방학이에요"
                : "holiday".equals(state) && !holiday.isEmpty() ? holiday
                : "오늘은 수업이 없어요";
        for (int i = today + 1; i < days.length() && m.next == null; i++) {
            List<Lesson> list = lessonsOf(days.optJSONObject(i));
            if (list.isEmpty()) continue;
            m.next = list.get(0);
            m.nextDay = dayLabel(now, i - today);
        }
        return m;
    }

    private static List<Lesson> lessonsOf(JSONObject day) {
        List<Lesson> out = new ArrayList<>();
        JSONArray list = day == null ? null : day.optJSONArray("lessons");
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o != null) out.add(new Lesson(o));
        }
        return out;
    }

    /** 다음에 내용이 바뀌는 때: 남은 수업의 시작·끝 가운데 가장 가까운 것, 없으면 자정 */
    static long nextChange(Model m, long now) {
        Calendar c = midnight(now);
        long day = c.getTimeInMillis();
        c.add(Calendar.DAY_OF_MONTH, 1);
        long at = c.getTimeInMillis();
        if (m.current >= 0) {
            Lesson l = m.lessons.get(m.current);
            at = Math.min(at, day + (m.ongoing ? l.end : l.start) * 60_000L);
        }
        return at;
    }

    /** 자리가 모자라면 끝난 수업부터 빼고 보여 줄 첫 줄 */
    static int firstRow(Model m, int rows) {
        return Math.max(0, Math.min(Math.max(0, m.current), m.lessons.size() - rows));
    }

    static int rowsForHeight(int heightDp, float fontScale) {
        if (heightDp <= 0) return 3;
        int fit = (int) Math.floor((heightDp - PAD_DP - HEAD_DP * fontScale) / (ROW_PAD_DP + ROW_TEXT_DP * fontScale));
        return Math.max(1, Math.min(MAX_ROWS, fit));
    }

    static String hm(int minutes) {
        return String.format(Locale.KOREA, "%02d:%02d", minutes / 60 % 24, minutes % 60);
    }

    private static String dayLabel(long now, int after) {
        if (after == 1) return "내일";
        Calendar c = midnight(now);
        c.add(Calendar.DAY_OF_MONTH, after);
        return after < 7 ? weekday(c) : monthDay(c);
    }

    private static String weekday(Calendar c) {
        int i = c.get(Calendar.DAY_OF_WEEK);
        return "일월화수목금토".substring(i - 1, i);
    }

    private static String monthDay(Calendar c) {
        return (c.get(Calendar.MONTH) + 1) + "/" + c.get(Calendar.DAY_OF_MONTH);
    }

    private static Calendar midnight(long now) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        c.set(Calendar.HOUR_OF_DAY, 0);
        c.set(Calendar.MINUTE, 0);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        return c;
    }

    private static int minuteOf(long now) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        return c.get(Calendar.HOUR_OF_DAY) * 60 + c.get(Calendar.MINUTE);
    }

    private static String dateOf(long now) {
        Calendar c = midnight(now);
        return String.format(Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    // ---------- 그리기 ----------

    @Override
    public void onReceive(Context context, Intent intent) {
        if (ACTION_TICK.equals(intent.getAction())) {
            refreshAll(context);
            return;
        }
        super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refreshAll(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        refreshAll(context);
    }

    @Override
    public void onDisabled(Context context) {
        refreshAll(context); // 두 위젯이 모두 없어졌으면 알람 정리
    }

    static void refreshAll(Context context) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            if (manager == null) return;
            int[] small = manager.getAppWidgetIds(new ComponentName(context, TimetableSmallWidget.class));
            int[] large = manager.getAppWidgetIds(new ComponentName(context, TimetableLargeWidget.class));
            if (small.length + large.length == 0) {
                cancelTick(context);
                return;
            }
            long now = System.currentTimeMillis();
            String account = LedgerDb.activeAccount(context);
            Model m = model(load(context, account), account != null || DeadlineReminders.isLegacyPending(context), now);
            for (int id : small) manager.updateAppWidget(id, buildSmall(context, m, heightOf(context, manager, id)));
            for (int id : large) manager.updateAppWidget(id, buildLarge(context, m, now, heightOf(context, manager, id)));
            scheduleTick(context, nextChange(m, now) + 1000);
        } catch (RuntimeException e) {
            DebugLog.log(context, "widget", "timetable refresh failed: " + e.getMessage());
        }
    }

    private static int heightOf(Context context, AppWidgetManager manager, int id) {
        // 세로 화면일 때의 높이가 MAX_HEIGHT (가로 화면은 MIN_HEIGHT)
        boolean land = context.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        return manager.getAppWidgetOptions(id).getInt(
                land ? AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT : AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
    }

    private static RemoteViews buildSmall(Context context, Model m, int heightDp) {
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_timetable_small);
        Lesson l = m.current >= 0 ? m.lessons.get(m.current) : m.next;
        String label = m.current < 0 ? m.message : m.ongoing ? "지금 수업" : "다음 수업";
        if (l == null) {
            v.setTextViewText(R.id.widget_tt_label, context.getString(R.string.widget_timetable_title));
            v.setTextViewText(R.id.widget_tt_title, m.message);
        } else {
            v.setTextViewText(R.id.widget_tt_label, label);
            v.setTextViewText(R.id.widget_tt_title, l.name);
            v.setTextViewText(R.id.widget_tt_time, m.current >= 0 ? hm(l.start) + "~" + hm(l.end) : m.nextDay + " " + hm(l.start));
            v.setTextViewText(R.id.widget_tt_room, l.room);
        }
        v.setViewVisibility(R.id.widget_tt_time, l == null ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.widget_tt_room, l == null || l.room.isEmpty() ? View.GONE : View.VISIBLE);
        setColor(v, R.id.widget_tt_color, l == null ? -1 : l.color);
        // 낮거나 글자가 크면 과목 이름을 한 줄로 줄여 시간·강의실이 잘리지 않게 (두 줄일 때 필요한 높이 약 23 + 103sp)
        float scale = context.getResources().getConfiguration().fontScale;
        v.setInt(R.id.widget_tt_title, "setMaxLines", l == null ? 3 : heightDp > 0 && heightDp < 29 + 97 * scale ? 1 : 2);
        v.setOnClickPendingIntent(R.id.widget_root, openIntent(context));
        return v;
    }

    private static RemoteViews buildLarge(Context context, Model m, long now, int heightDp) {
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_timetable_large);
        v.removeAllViews(R.id.widget_tt_rows);
        int rows = rowsForHeight(heightDp, context.getResources().getConfiguration().fontScale);
        int more = 0;
        if (m.current >= 0) {
            int from = firstRow(m, rows);
            int to = Math.min(m.lessons.size(), from + rows);
            more = m.lessons.size() - to;
            for (int i = from; i < to; i++) v.addView(R.id.widget_tt_rows, buildRow(context, m, i));
        }
        Calendar today = midnight(now);
        v.setTextViewText(R.id.widget_tt_meta, monthDay(today) + " " + weekday(today) + (more > 0 ? ", 외 " + more + "개" : ""));
        v.setViewVisibility(R.id.widget_tt_rows, m.current >= 0 ? View.VISIBLE : View.GONE);
        v.setViewVisibility(R.id.widget_tt_message, m.current >= 0 ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.widget_tt_next, m.next == null ? View.GONE : View.VISIBLE);
        if (m.message != null) v.setTextViewText(R.id.widget_tt_message, m.message);
        if (m.next != null) {
            v.setTextViewText(R.id.widget_tt_next, "다음 수업 " + m.nextDay + " " + hm(m.next.start) + " " + m.next.name);
        }
        v.setOnClickPendingIntent(R.id.widget_root, openIntent(context));
        return v;
    }

    private static RemoteViews buildRow(Context context, Model m, int i) {
        Lesson l = m.lessons.get(i);
        boolean past = i < m.current;
        RemoteViews row = new RemoteViews(context.getPackageName(), past ? R.layout.widget_timetable_row_past
                : i == m.current && m.ongoing ? R.layout.widget_timetable_row_now : R.layout.widget_timetable_row);
        row.setTextViewText(R.id.widget_tt_row_time, hm(l.start) + "~" + hm(l.end));
        row.setTextViewText(R.id.widget_tt_row_name, l.name);
        row.setTextViewText(R.id.widget_tt_row_room, l.room);
        setColor(row, R.id.widget_tt_row_color, l.color);
        return row;
    }

    private static void setColor(RemoteViews v, int viewId, int color) {
        boolean has = color >= 0 && color < SUBJ_DRAWABLES.length;
        v.setViewVisibility(viewId, has ? View.VISIBLE : View.GONE);
        if (has) v.setImageViewResource(viewId, SUBJ_DRAWABLES[color]);
    }

    private static PendingIntent openIntent(Context context) {
        return PendingIntent.getActivity(context, REQ_OPEN, MainActivity.openIntent(context, "class:timetable", null),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ---------- 다시 그리기 알람 (기기를 깨우지 않음. 화면이 꺼져 있으면 켜질 때 울림) ----------

    private static void scheduleTick(Context context, long at) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = tickIntent(context, PendingIntent.FLAG_UPDATE_CURRENT);
        try {
            boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms();
            if (exact) am.setExact(AlarmManager.RTC, at, pi);
            else am.setWindow(AlarmManager.RTC, at, 10 * 60_000L, pi); // 정확한 알람 권한이 없으면 10분 안쪽
        } catch (SecurityException e) {
            DebugLog.log(context, "widget", "timetable tick failed: " + e.getMessage());
        }
    }

    private static void cancelTick(Context context) {
        PendingIntent pi = tickIntent(context, PendingIntent.FLAG_NO_CREATE);
        if (pi == null) return;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(pi);
        pi.cancel();
    }

    private static PendingIntent tickIntent(Context context, int flags) {
        Intent intent = new Intent(context, TimetableSmallWidget.class).setAction(ACTION_TICK);
        return PendingIntent.getBroadcast(context, REQ_TICK, intent, flags | PendingIntent.FLAG_IMMUTABLE);
    }
}
