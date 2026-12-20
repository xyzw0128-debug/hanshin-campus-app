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
import java.util.Calendar;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

/**
 * 홈 화면 위젯 "다가오는 마감": 로그인한 계정 DB의 v_agenda(DeadlineReminders.upcoming)에서 가장 가까운 3건. 줄을 누르면 그 항목 상세, 나머지는 과제 목록.
 * 다시 그리는 때: 목록이 바뀔 때(앱 동기화·백그라운드 확인), 가장 가까운 마감이 지나거나 자정에 날짜가 바뀔 때(ACTION_TICK 알람),
 * 그리고 알람이 사라졌을 때(강제 종료 등)를 대비한 30분 주기(updatePeriodMillis).
 */
public class DeadlineWidgetProvider extends AppWidgetProvider {
    static final String ACTION_TICK = "kr.ac.hs.lmsnotifier.WIDGET_TICK";

    // PendingIntent 요청 코드: 위젯 전체 7401, 줄마다 7402~7404, 다시 그리기 알람 7410
    private static final int REQ_OPEN = 7401;
    private static final int REQ_ROW = 7402;
    private static final int REQ_TICK = 7410;

    private static final int[] ROW_IDS = {R.id.widget_row_0, R.id.widget_row_1, R.id.widget_row_2};
    private static final int[] TITLE_IDS = {R.id.widget_title_0, R.id.widget_title_1, R.id.widget_title_2};
    private static final int[] SUB_IDS = {R.id.widget_sub_0, R.id.widget_sub_1, R.id.widget_sub_2};
    private static final int[] COLOR_IDS = {R.id.widget_color_0, R.id.widget_color_1, R.id.widget_color_2};
    // 마감 글자는 평상시용·급함용을 따로 두고 보이기만 바꿈: 색을 코드에서 정하면 그 순간 테마 색으로 고정돼
    // 다크 모드로 바뀌어도 글자색이 안 바뀜 (레이아웃의 @color는 그릴 때마다 현재 테마로 풀림). 과목 색도 같은 이유로 그림 파일
    private static final int[] TIME_IDS = {R.id.widget_time_0, R.id.widget_time_1, R.id.widget_time_2};
    private static final int[] URGENT_TIME_IDS = {R.id.widget_time_urgent_0, R.id.widget_time_urgent_1, R.id.widget_time_urgent_2};
    private static final int[] SUBJ_DRAWABLES = {R.drawable.widget_subj_0, R.drawable.widget_subj_1, R.drawable.widget_subj_2,
            R.drawable.widget_subj_3, R.drawable.widget_subj_4, R.drawable.widget_subj_5, R.drawable.widget_subj_6,
            R.drawable.widget_subj_7, R.drawable.widget_subj_8};

    // 위젯 높이에 맞춘 줄 수 계산용(dp): 안쪽 여백, 제목 줄 글자, 줄 여백, 줄 글자(두 줄)
    private static final int PAD_DP = 27;
    private static final int HEAD_DP = 19;
    private static final int ROW_PAD_DP = 8;
    private static final int ROW_TEXT_DP = 39; // 14sp 제목 + 12sp 과목 줄을 에뮬레이터에서 잰 값

    @Override
    public void onReceive(Context context, Intent intent) {
        if (ACTION_TICK.equals(intent.getAction())) {
            refreshAll(context);
            return;
        }
        super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        long now = System.currentTimeMillis();
        List<DeadlineReminders.Item> items = DeadlineReminders.upcoming(context, now);
        for (int id : appWidgetIds) manager.updateAppWidget(id, build(context, items, now, rowsFor(context, manager, id)));
        scheduleTick(context, items, now);
    }

    /** 크기를 바꿈: 들어가는 줄 수가 달라짐 */
    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        long now = System.currentTimeMillis();
        manager.updateAppWidget(id, build(context, DeadlineReminders.upcoming(context, now), now, rowsFor(context, manager, id)));
    }

    private static int rowsFor(Context context, AppWidgetManager manager, int id) {
        // 세로 화면일 때의 높이가 MAX_HEIGHT (가로 화면은 MIN_HEIGHT)
        boolean land = context.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        int h = manager.getAppWidgetOptions(id).getInt(
                land ? AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT : AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        return rowsForHeight(h, context.getResources().getConfiguration().fontScale);
    }

    /** 잘린 줄이 보이지 않게 높이에 들어가는 만큼만 (1~3줄, 높이를 모르면 3줄) */
    static int rowsForHeight(int heightDp, float fontScale) {
        if (heightDp <= 0) return ROW_IDS.length;
        double row = ROW_PAD_DP + ROW_TEXT_DP * fontScale;
        int fit = (int) Math.floor((heightDp - PAD_DP - HEAD_DP * fontScale) / row);
        return Math.max(1, Math.min(ROW_IDS.length, fit));
    }

    @Override
    public void onDisabled(Context context) {
        cancelTick(context); // 마지막 위젯을 지움
    }

    /** 설치된 위젯을 모두 다시 그림 (위젯이 없으면 다시 그리기 알람만 정리) */
    static void refreshAll(Context context) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            if (manager == null) return;
            int[] ids = manager.getAppWidgetIds(new ComponentName(context, DeadlineWidgetProvider.class));
            if (ids == null || ids.length == 0) {
                cancelTick(context);
                return;
            }
            long now = System.currentTimeMillis();
            List<DeadlineReminders.Item> items = DeadlineReminders.upcoming(context, now);
            for (int id : ids) manager.updateAppWidget(id, build(context, items, now, rowsFor(context, manager, id)));
            scheduleTick(context, items, now);
        } catch (Exception e) {
            DebugLog.log(context, "widget", "refresh failed: " + e.getMessage());
        }
    }

    private static RemoteViews build(Context context, List<DeadlineReminders.Item> items, long now, int rows) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_deadlines);
        JSONObject colors = DeadlineReminders.courseColors(context);

        for (int i = 0; i < ROW_IDS.length; i++) {
            if (i < rows && i < items.size()) {
                DeadlineReminders.Item it = items.get(i);
                boolean today = startOfDay(it.deadlineMs) <= startOfDay(now);
                String time = timeText(it.deadlineMs, now);
                views.setViewVisibility(ROW_IDS[i], View.VISIBLE);
                views.setTextViewText(TITLE_IDS[i], it.title);
                views.setTextViewText(SUB_IDS[i], subText(it));
                views.setTextViewText(TIME_IDS[i], time);
                views.setTextViewText(URGENT_TIME_IDS[i], time);
                views.setViewVisibility(TIME_IDS[i], today ? View.GONE : View.VISIBLE);
                views.setViewVisibility(URGENT_TIME_IDS[i], today ? View.VISIBLE : View.GONE);
                int color = it.courseNm == null ? -1 : colors.optInt(it.courseNm, -1);
                boolean hasColor = color >= 0 && color < SUBJ_DRAWABLES.length;
                views.setViewVisibility(COLOR_IDS[i], hasColor ? View.VISIBLE : View.GONE);
                if (hasColor) views.setImageViewResource(COLOR_IDS[i], SUBJ_DRAWABLES[color]);
                // 줄을 누르면 그 항목 상세 (마감 알림을 눌렀을 때와 같은 화면)
                PendingIntent openItem = PendingIntent.getActivity(context, REQ_ROW + i,
                        MainActivity.openIntent(context, DeadlineReminders.openTarget(it), it.id),
                        PendingIntent.FLAG_UPDATE_CURRENT | DeadlineReminders.immutableFlag());
                views.setOnClickPendingIntent(ROW_IDS[i], openItem);
            } else {
                views.setViewVisibility(ROW_IDS[i], View.GONE);
            }
        }

        long checkedAt = DeadlineReminders.checkedAt(context);
        views.setViewVisibility(R.id.widget_empty, items.isEmpty() ? View.VISIBLE : View.GONE);
        views.setTextViewText(R.id.widget_empty, context.getString(
                isSignedIn(context) ? R.string.widget_deadlines_empty : R.string.widget_deadlines_signed_out));
        views.setTextViewText(R.id.widget_meta, meta(items.size() - Math.min(rows, items.size()), checkedAt, stoppedAfter(context, checkedAt), now));

        PendingIntent open = PendingIntent.getActivity(context, REQ_OPEN,
                MainActivity.openIntent(context, "todo:assignments", null),
                PendingIntent.FLAG_UPDATE_CURRENT | DeadlineReminders.immutableFlag());
        views.setOnClickPendingIntent(R.id.widget_root, open);
        return views;
    }

    /** 로그인 상태인지: 활성 계정이 있고 그 계정 DB 파일이 있음, 또는 v1.x 업데이트 직후 첫 실행 전 레거시 목록 존재 */
    private static boolean isSignedIn(Context context) {
        if (DeadlineReminders.isLegacyPending(context)) return true;
        String account = LedgerDb.activeAccount(context);
        return account != null && LocalDbHelper.get(context).exists(account);
    }

    /** 마지막으로 목록을 맞춘 뒤에 확인이 멈췄는지 (다른 곳에서 로그인했거나 로그인이 풀림) */
    private static boolean stoppedAfter(Context context, long checkedAt) {
        SharedPreferences p = context.getSharedPreferences(BackgroundSyncWorker.PREFS_NAME, Context.MODE_PRIVATE);
        long stopped = Math.max(p.getLong(BackgroundSyncWorker.PREF_SESSION_KICKED_AT, 0L), p.getLong(BackgroundSyncWorker.PREF_SESSION_EXPIRED_AT, 0L));
        return stopped > checkedAt && stopped > p.getLong(BackgroundSyncWorker.PREF_SESSION_OK_AT, 0L);
    }

    /** 제목 줄 오른쪽 "외 2건, 14:30 확인" / 확인이 멈췄으면 "확인 못 함, 14:30 기준" (30분 넘게 안 그려질 수 있어 "n분 전" 대신 시각) */
    static String meta(int more, long checkedAt, boolean stopped, long now) {
        String at = "";
        if (checkedAt > 0) {
            Calendar c = Calendar.getInstance();
            c.setTimeInMillis(checkedAt);
            long days = daysBetween(checkedAt, now);
            at = days <= 0 ? hm(c) : days == 1 ? "어제 " + hm(c) : (c.get(Calendar.MONTH) + 1) + "/" + c.get(Calendar.DAY_OF_MONTH);
        }
        if (stopped && !at.isEmpty()) return "확인 못 함, " + at + " 기준";
        String count = more > 0 ? "외 " + more + "건" : "";
        if (at.isEmpty()) return count;
        return (count.isEmpty() ? "" : count + ", ") + at + " 확인";
    }

    /**
     * 위젯 내용이 다음에 바뀌는 때(가장 가까운 마감이 지남, 자정에 "오늘"·"어제" 표시가 바뀜)에 다시 그리도록 예약.
     * 기기를 깨우지 않는 알람이라 화면이 꺼져 있으면 미뤄졌다가 켜질 때 울림 (위젯은 화면이 켜져야 보이므로 충분)
     */
    private static void scheduleTick(Context context, List<DeadlineReminders.Item> items, long now) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long at = nextMidnight(now);
        if (!items.isEmpty()) at = Math.min(at, items.get(0).deadlineMs);
        at += 1000; // 경계를 넘긴 뒤에 그려야 지난 마감이 빠지고 날짜가 바뀜
        PendingIntent pi = tickIntent(context, PendingIntent.FLAG_UPDATE_CURRENT);
        try {
            boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms();
            if (exact) am.setExact(AlarmManager.RTC, at, pi);
            else am.setWindow(AlarmManager.RTC, at, 10 * 60_000L, pi); // 정확한 알람 권한이 없으면 10분 안쪽
        } catch (SecurityException e) {
            DebugLog.log(context, "widget", "tick schedule failed: " + e.getMessage());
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
        Intent intent = new Intent(context, DeadlineWidgetProvider.class).setAction(ACTION_TICK);
        return PendingIntent.getBroadcast(context, REQ_TICK, intent, flags | DeadlineReminders.immutableFlag());
    }

    private static String subText(DeadlineReminders.Item it) {
        if (DeadlineReminders.KIND_SCHEDULE.equals(it.kind)) return "학교 일정";
        String kind = DeadlineReminders.KIND_LECTURE.equals(it.kind) ? "강의" : DeadlineReminders.KIND_QUIZ.equals(it.kind) ? "퀴즈" : "과제";
        return it.courseNm == null || it.courseNm.isEmpty() ? kind : it.courseNm + " " + kind;
    }

    /** "오늘 23:59", "내일 23:59", 7일 안이면 "목 23:59", 그 뒤는 "12/24 23:59" */
    static String timeText(long deadlineMs, long now) {
        Calendar d = Calendar.getInstance();
        d.setTimeInMillis(deadlineMs);
        long days = daysBetween(now, deadlineMs);
        String day = days <= 0 ? "오늘" : days == 1 ? "내일"
                : days < 7 ? "일월화수목금토".substring(d.get(Calendar.DAY_OF_WEEK) - 1, d.get(Calendar.DAY_OF_WEEK))
                : (d.get(Calendar.MONTH) + 1) + "/" + d.get(Calendar.DAY_OF_MONTH);
        return day + " " + hm(d);
    }

    private static String hm(Calendar c) {
        return String.format(Locale.KOREA, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE));
    }

    private static long daysBetween(long from, long to) {
        return Math.round((startOfDay(to) - startOfDay(from)) / 86_400_000.0);
    }

    private static long startOfDay(long ms) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(ms);
        c.set(Calendar.HOUR_OF_DAY, 0);
        c.set(Calendar.MINUTE, 0);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        return c.getTimeInMillis();
    }

    private static long nextMidnight(long ms) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(startOfDay(ms));
        c.add(Calendar.DAY_OF_MONTH, 1);
        return c.getTimeInMillis();
    }
}
