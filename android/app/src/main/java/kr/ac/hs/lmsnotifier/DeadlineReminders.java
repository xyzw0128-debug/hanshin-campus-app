package kr.ac.hs.lmsnotifier;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 마감 하루 전·3시간 전 알림 (과제·퀴즈·온라인 강의, 알림을 켠 학교 일정).
 *
 * 목록은 따로 저장하지 않고 지금 로그인한 계정 DB의 v_agenda를 그때그때 읽는다 (docs/db-redesign.md 9절).
 * 앱 동기화와 백그라운드 워커가 rc_todo·rc_event를 고친 뒤 reschedule을 부르면 AlarmManager 예약을 전부 다시 맞추고,
 * 알람이 울릴 때(fire) 한 번 더 읽어 그새 제출·숨김·마감 변경이 있었으면 알리지 않는다.
 * 로그아웃했거나 계정 파일이 없으면 예약을 모두 취소한다 (파일을 새로 만들지 않음).
 * 화면이 꺼져 있어도 울리도록 allowWhileIdle 알람을 쓰고, 재부팅·앱 업데이트 뒤에는 BootReceiver가 다시 예약한다.
 * 홈 화면 위젯(DeadlineWidgetProvider)도 같은 목록을 보여 준다.
 */
public final class DeadlineReminders {
    private DeadlineReminders() {
    }

    static final String PREFS = "hs_lms_reminders";
    private static final String KEY_LEGACY_ITEMS = "items"; // 5단계까지 쓰던 목록 저장소. 남아 있으면 지움
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_D1 = "d1";
    private static final String KEY_H3 = "h3";
    private static final String KEY_COLORS = "course_colors";
    private static final String KEY_SCHEDULED = "scheduled"; // 예약해 둔 알람 URI (다음 갱신 때 취소용)
    // 목록을 학교 서버와 마지막으로 맞춘 시각(epoch ms): 앱 동기화 성공·백그라운드 확인 성공. 위젯에 "14:30 확인"으로 표시, 로그아웃 때 지움
    private static final String KEY_CHECKED_AT = "checked_at";

    static final String ACTION_REMIND = "kr.ac.hs.lmsnotifier.DEADLINE_REMINDER";
    static final String EXTRA_ITEM_ID = "item_id";
    static final String EXTRA_SLOT = "slot";
    static final String SLOT_D1 = "d1";
    static final String SLOT_H3 = "h3";

    static final String CHANNEL_ID = "lms_deadline";
    static final String CHANNEL_NAME = "마감 알림";

    static final long DAY_MS = 24L * 60 * 60 * 1000;
    static final long H3_MS = 3L * 60 * 60 * 1000;
    /** 알람이 이보다 일찍 울렸으면 예약한 뒤 마감이 미뤄진 것 (새 마감으로 다시 예약돼 있음) */
    private static final long EARLY_TOLERANCE_MS = 60_000L;

    /** 활성 마감 목록. tests/test_ledger.mjs가 여기서 꺼내 실제 SQLite로 검사한다 (문자열 리터럴을 +로만 이을 것) */
    static final String SQL_AGENDA =
            "SELECT entry_kind, src_kind, src_id, sub_kind, course_name, title, due_at FROM v_agenda "
                    + "WHERE alert_on = 1 AND user_done = 0 AND due_at > ? ORDER BY due_at ASC";

    public static final String KIND_ASSIGNMENT = "assignment";
    public static final String KIND_QUIZ = "quiz";
    public static final String KIND_LECTURE = "lecture";
    /** 학교 일정 (홈페이지 학사일정·종합정보 신청 기간·이룸 비교과) */
    public static final String KIND_SCHEDULE = "schedule";

    public static class Item {
        /** 화면·알림이 쓰는 항목 id (할 일은 rc_todo.item_id, 일정은 utils/alertKey.ts scheduleIdFromAlertKey와 같음) */
        public String id;
        public String srcKind;
        public String srcId;
        public String kind;
        public String courseNm;
        public String title;
        public long deadlineMs;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** v_agenda 행 → 항목. 모르는 모양의 행은 건너뛴다 */
    static List<Item> fromRows(JSONArray rows) {
        List<Item> items = new ArrayList<>();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject r = rows.optJSONObject(i);
            if (r == null) continue;
            Item it = new Item();
            it.srcKind = text(r, "src_kind");
            it.srcId = text(r, "src_id");
            it.deadlineMs = r.optLong("due_at", 0L);
            if (it.srcKind.isEmpty() || it.srcId.isEmpty() || it.deadlineMs <= 0) continue;
            it.id = itemId(it.srcKind, it.srcId);
            it.courseNm = text(r, "course_name");
            it.title = text(r, "title");
            if ("todo".equals(text(r, "entry_kind"))) {
                String sub = text(r, "sub_kind");
                it.kind = KIND_LECTURE.equals(sub) || KIND_QUIZ.equals(sub) ? sub : KIND_ASSIGNMENT;
                if (KIND_LECTURE.equals(it.kind)) it.title = TodoListParser.stripProgress(it.title);
            } else {
                it.kind = KIND_SCHEDULE;
            }
            items.add(it);
        }
        return items;
    }

    /** SQL NULL은 JSONObject.NULL이라 optString이 "null"을 주므로 따로 읽음 */
    private static String text(JSONObject o, String key) {
        return o.isNull(key) ? "" : o.optString(key, "");
    }

    /** (src_kind, src_id) → 화면 항목 id. src/utils/alertKey.ts SCHEDULE_ALERT_KINDS와 같은 규칙 */
    static String itemId(String srcKind, String srcId) {
        switch (srcKind) {
            case "hp_schedule":
                return "hp_schedule_" + srcId;
            case "hs_period":
                return "hs_period_" + srcId;
            case "eroom":
                return "er_" + srcId;
            default:
                return srcId;
        }
    }

    /**
     * v1.x 로그인 상태에서 v2로 업데이트 직후 아직 앱을 한 번도 열지 않은 과도기인지:
     * active_account_hash가 설정된 적 없으나 v1.x 마감 목록(KEY_LEGACY_ITEMS)이 남아 있으면 첫 실행 전까지 알람·위젯 폴백 유지
     */
    static boolean isLegacyPending(Context context) {
        return LedgerDb.activeAccount(context) == null
                && !LedgerDb.hasEverActivated(context)
                && prefs(context).contains(KEY_LEGACY_ITEMS);
    }

    /** v1.x 저장 목록(KEY_LEGACY_ITEMS)에서 아직 마감 전인 항목만 읽는다 (업데이트 직후 첫 앱 실행 전 한정) */
    private static List<Item> loadLegacyItems(Context context, long now) {
        List<Item> items = new ArrayList<>();
        String raw = prefs(context).getString(KEY_LEGACY_ITEMS, null);
        if (raw == null || raw.isEmpty()) return items;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                long deadlineMs = o.optLong("deadlineMs", 0L);
                String id = o.optString("id", "");
                if (id.isEmpty() || deadlineMs <= now) continue;
                Item it = new Item();
                it.id = id;
                it.kind = o.optString("kind", KIND_ASSIGNMENT);
                it.srcKind = KIND_SCHEDULE.equals(it.kind) ? "schedule" : "todo";
                it.srcId = id;
                it.courseNm = o.optString("courseNm", "");
                it.title = o.optString("title", "");
                it.deadlineMs = deadlineMs;
                items.add(it);
            }
            items.sort((a, b) -> Long.compare(a.deadlineMs, b.deadlineMs));
        } catch (JSONException ignored) {
            // 깨진 레거시 JSON은 무시
        }
        return items;
    }

    /** 다가오는 마감을 마감 순으로 (알람·위젯 공용). 로그아웃했거나 계정 파일이 없거나 읽지 못하면 빈 목록 */
    static List<Item> upcoming(Context context, long now) {
        if (isLegacyPending(context)) return loadLegacyItems(context, now);
        String account = LedgerDb.activeAccount(context);
        if (account == null) return new ArrayList<>();
        try {
            return fromRows(LedgerDb.store(context, account).query(SQL_AGENDA, LedgerDb.params(now)));
        } catch (JSONException | RuntimeException e) {
            DebugLog.log(context, "reminder", "agenda read failed: " + e.getClass().getSimpleName());
            return new ArrayList<>();
        }
    }

    /**
     * 알림 설정을 저장하고 다시 예약 (앱이 DB를 고친 뒤 부름). 예약한 알람 수.
     * checkedAt: 방금 학교 서버에서 목록을 받았으면 그 시각, 다시 예약만 하면 0
     */
    static synchronized int applySettings(Context context, boolean enabled, boolean d1, boolean h3, long checkedAt) {
        prefs(context).edit()
                .putBoolean(KEY_ENABLED, enabled)
                .putBoolean(KEY_D1, d1)
                .putBoolean(KEY_H3, h3)
                .apply();
        setCheckedAt(context, checkedAt);
        return reschedule(context);
    }

    static void setCheckedAt(Context context, long at) {
        setCheckedAt(context, LedgerDb.activeAccount(context), at);
    }

    /** 대상 계정이 지금 활성 계정일 때만 확인 시각 갱신 (계정 전환 직후 이전 워커가 새 계정 시각을 덮지 않게) */
    static void setCheckedAt(Context context, String account, long at) {
        if (account == null || !account.equals(LedgerDb.activeAccount(context))) return;
        if (at > prefs(context).getLong(KEY_CHECKED_AT, 0L)) prefs(context).edit().putLong(KEY_CHECKED_AT, at).apply();
    }

    /** 로그인·계정 전환·로그아웃(null). 이전 계정의 확인 시각·과목 색은 지우고 알람·위젯을 새 계정 것으로 */
    static synchronized void switchAccount(Context context, String account) {
        if (LedgerDb.setActiveAccount(context, account)) prefs(context).edit().remove(KEY_CHECKED_AT).remove(KEY_COLORS).apply();
        reschedule(context);
    }

    static String kindOfTab(String tab) {
        if ("tab5".equals(tab)) return KIND_ASSIGNMENT;
        if ("tab7".equals(tab) || "tab8".equals(tab)) return KIND_QUIZ;
        if ("tab2".equals(tab)) return KIND_LECTURE;
        return null;
    }

    /** 로그아웃: 활성 계정을 해제하고 예약·위젯 표시를 모두 지움 (계정 DB 파일은 LocalDb.deleteAccount가 지움) */
    static synchronized void clear(Context context) {
        prefs(context).edit().remove(KEY_COLORS).apply();
        switchAccount(context, null);
    }

    /** 위젯의 과목 색: 과목 이름 → 색 번호(0~8). 앱이 시간표·과목 색을 정할 때마다 넘겨 줌 */
    static JSONObject courseColors(Context context) {
        try {
            return new JSONObject(prefs(context).getString(KEY_COLORS, "{}"));
        } catch (org.json.JSONException e) {
            return new JSONObject();
        }
    }

    static void setCourseColors(Context context, JSONObject colors) {
        String next = colors == null ? "{}" : colors.toString();
        if (next.equals(prefs(context).getString(KEY_COLORS, "{}"))) return;
        prefs(context).edit().putString(KEY_COLORS, next).apply();
        DeadlineWidgetProvider.refreshAll(context);
    }

    /** 목록을 학교 서버와 마지막으로 맞춘 시각: 앱·워커가 남긴 시각과 DB의 마지막 동기화 성공 중 늦은 쪽 (로그아웃 상태면 0) */
    static long checkedAt(Context context) {
        if (isLegacyPending(context)) return prefs(context).getLong(KEY_CHECKED_AT, 0L);
        String account = LedgerDb.activeAccount(context);
        if (account == null) return 0L;
        long at = prefs(context).getLong(KEY_CHECKED_AT, 0L);
        try {
            return Math.max(at, LedgerDb.lastTodoSyncAt(LedgerDb.store(context, account)));
        } catch (JSONException | RuntimeException e) {
            return at;
        }
    }

    /** 항목을 열 화면 (알림·위젯을 눌렀을 때): 온라인 강의는 강의 목록, 과제·퀴즈는 과제 목록, 학사일정은 학사 탭 */
    static String openTarget(Item it) {
        if (KIND_SCHEDULE.equals(it.kind)) return "news:schedule";
        return KIND_LECTURE.equals(it.kind) ? "todo:lectures" : "todo:assignments";
    }

    /**
     * 기존 예약을 모두 취소하고 v_agenda·설정대로 다시 예약한 뒤 위젯도 다시 그림 (항목 수가 적어 매번 전부 맞춤). 예약한 알람 수.
     * 바뀐 것이 없어도 부르면 복구된다: 강제 종료·정확한 알람 권한 해제 때 시스템이 알람을 지우므로
     */
    static synchronized int reschedule(Context context) {
        SharedPreferences p = prefs(context);
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return 0;

        for (String uri : p.getStringSet(KEY_SCHEDULED, new HashSet<>())) {
            PendingIntent pi = PendingIntent.getBroadcast(context, 0, alarmIntent(context, Uri.parse(uri), null, null),
                    PendingIntent.FLAG_NO_CREATE | immutableFlag());
            if (pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        }

        Set<String> scheduled = new HashSet<>();
        boolean enabled = p.getBoolean(KEY_ENABLED, true);
        long now = System.currentTimeMillis();
        // 진단 로그용: 가장 먼저 울릴 알람
        long nextAt = Long.MAX_VALUE;
        String nextWhat = "";
        if (enabled) {
            for (Item it : upcoming(context, now)) {
                long d1At = it.deadlineMs - DAY_MS;
                long h3At = it.deadlineMs - H3_MS;
                if (p.getBoolean(KEY_D1, true) && schedule(context, am, it, SLOT_D1, d1At, now, scheduled) && d1At < nextAt) {
                    nextAt = d1At;
                    nextWhat = it.kind + " " + SLOT_D1;
                }
                if (p.getBoolean(KEY_H3, true) && schedule(context, am, it, SLOT_H3, h3At, now, scheduled) && h3At < nextAt) {
                    nextAt = h3At;
                    nextWhat = it.kind + " " + SLOT_H3;
                }
            }
        }
        SharedPreferences.Editor ed = p.edit().putStringSet(KEY_SCHEDULED, scheduled);
        if (!isLegacyPending(context)) ed.remove(KEY_LEGACY_ITEMS);
        ed.apply();
        boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms();
        DebugLog.log(context, "reminder", "scheduled " + scheduled.size() + " alarms (enabled=" + enabled + ", exact=" + exact + ")"
                + (nextAt == Long.MAX_VALUE ? "" : ", next "
                + new SimpleDateFormat("MM-dd HH:mm", Locale.KOREA).format(new Date(nextAt)) + " " + nextWhat));
        DeadlineWidgetProvider.refreshAll(context);
        return scheduled.size();
    }

    /** 알람 하나 예약. 예약했으면 true (이미 지난 시각이거나 실패하면 false) */
    private static boolean schedule(Context context, AlarmManager am, Item it, String slot, long at, long now, Set<String> scheduled) {
        if (at <= now) return false;
        Uri uri = alarmUri(it.id, slot);
        PendingIntent pi = PendingIntent.getBroadcast(context, 0, alarmIntent(context, uri, it.id, slot),
                PendingIntent.FLAG_UPDATE_CURRENT | immutableFlag());
        try {
            boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                // 화면이 꺼진 절전 상태에서도 기기를 깨워 울림 (정확한 알람 권한이 없으면 몇 분 늦을 수 있음)
                if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } else {
                am.setExact(AlarmManager.RTC_WAKEUP, at, pi);
            }
            scheduled.add(uri.toString());
            return true;
        } catch (SecurityException e) {
            DebugLog.log(context, "reminder", "schedule failed: " + e.getMessage());
            return false;
        }
    }

    private static Uri alarmUri(String itemId, String slot) {
        return new Uri.Builder().scheme("hsreminder").authority(slot).appendPath(itemId).build();
    }

    private static Intent alarmIntent(Context context, Uri uri, String itemId, String slot) {
        Intent intent = new Intent(context, DeadlineReminderReceiver.class);
        intent.setAction(ACTION_REMIND);
        intent.setData(uri); // 항목·시점마다 다른 PendingIntent가 되도록
        if (itemId != null) intent.putExtra(EXTRA_ITEM_ID, itemId);
        if (slot != null) intent.putExtra(EXTRA_SLOT, slot);
        return intent;
    }

    static int immutableFlag() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0;
    }

    /** 알림 제목: "⏰ [과목] 마감 하루 전", 학사일정은 "📅 [학사일정] 내일 마감" (마감 시각이 추정값이라 시간은 말하지 않음) */
    static String notificationTitle(Item item, String slot) {
        boolean d1 = SLOT_D1.equals(slot);
        if (KIND_SCHEDULE.equals(item.kind)) {
            return "📅 [학사일정] " + (d1 ? "내일 마감" : "오늘 마감");
        }
        boolean lecture = KIND_LECTURE.equals(item.kind);
        String when = d1 ? "마감 하루 전" : "마감 3시간 전";
        String emoji = d1 ? "⏰ " : "🔥 ";
        String course = item.courseNm == null || item.courseNm.isEmpty() ? "" : "[" + item.courseNm + "] ";
        return emoji + course + (lecture ? "온라인 강의 " : "") + when;
    }

    /** 알림 본문의 기한. 학사일정·신청 기간은 마감 시각이 추정값이라 날짜만 (비교과는 실제 시각이 있음) */
    static String deadlineText(Item it) {
        boolean dateOnly = KIND_SCHEDULE.equals(it.kind) && !"eroom".equals(it.srcKind);
        return new SimpleDateFormat(dateOnly ? "yyyy.MM.dd" : "yyyy.MM.dd HH:mm", Locale.KOREA).format(new Date(it.deadlineMs));
    }

    /** 알람이 울렸지만 알리지 않을 까닭 (알려도 되면 null) */
    static String skipReason(Item item, String slot, long now) {
        return skipReason(item, slot, now, false);
    }

    /** h3Enabled가 켜져 있고 이미 3시간 전 구간이면 장시간 절전 뒤 밀린 d1 알람은 건너뛰어 중복 발화 방지 */
    static String skipReason(Item item, String slot, long now, boolean h3Enabled) {
        if (item == null) return "item gone";
        if (item.deadlineMs <= now) return "deadline passed";
        long lead = SLOT_D1.equals(slot) ? DAY_MS : H3_MS;
        if (now < item.deadlineMs - lead - EARLY_TOLERANCE_MS) return "deadline moved";
        if (SLOT_D1.equals(slot) && h3Enabled && now >= item.deadlineMs - H3_MS) return "superseded by h3";
        return null;
    }

    /** 발송 선점: 마감 알림 장부와 전체 발송 기록 둘 다 처음일 때만 true */
    static boolean claim(LedgerDb.Store store, Item item, String slot, long now) throws JSONException {
        String key = LedgerDb.reminderKey(item.srcKind, item.srcId, slot, item.deadlineMs);
        return LedgerDb.claimSentReminder(store, key, item.srcKind + ":" + item.srcId, item.deadlineMs, now)
                && LedgerDb.claimNotification(store, LedgerDb.reminderNotifKey(key), item.srcKind, CHANNEL_ID, now, LedgerDb.SENT_BY_WORKER);
    }

    /** 알람 시각에 호출: v_agenda를 다시 읽어 아직 활성이고, 같은 알림을 보낸 적이 없을 때만 알림 */
    static void fire(Context context, String itemId, String slot) {
        SharedPreferences p = prefs(context);
        DebugLog.log(context, "reminder", "alarm " + slot + " received (enabled=" + p.getBoolean(KEY_ENABLED, true) + ")");
        if (!p.getBoolean(KEY_ENABLED, true)) return;
        if (SLOT_D1.equals(slot) && !p.getBoolean(KEY_D1, true)) return;
        if (SLOT_H3.equals(slot) && !p.getBoolean(KEY_H3, true)) return;

        boolean legacyPending = isLegacyPending(context);
        String account = LedgerDb.activeAccount(context);
        if (account == null && !legacyPending) return; // 로그아웃
        long now = System.currentTimeMillis();
        Item item = null;
        for (Item it : upcoming(context, now)) {
            if (it.id.equals(itemId)) {
                item = it;
                break;
            }
        }
        String skip = skipReason(item, slot, now, p.getBoolean(KEY_H3, true));
        if (skip == null && account != null) {
            try {
                if (!claim(LedgerDb.store(context, account), item, slot, now)) skip = "already sent";
            } catch (JSONException | RuntimeException e) {
                skip = "ledger " + e.getClass().getSimpleName();
            }
        }
        if (skip != null) {
            DebugLog.log(context, "reminder", "fire skipped (" + slot + "): " + skip);
            return;
        }

        String title = notificationTitle(item, slot);
        String body = item.title + "\n기한: " + deadlineText(item);

        int notifId = (itemId + "|" + slot).hashCode() & 0x7FFFFFFF;
        post(context, CHANNEL_ID, CHANNEL_NAME, "과제·퀴즈·온라인 강의·학사일정 마감 전 알림", notifId, title, body, openTarget(item), itemId);
        DebugLog.log(context, "reminder", "fired " + slot + " for " + item.kind);
    }

    /**
     * 알림 하나를 띄움. 누르면 앱의 해당 화면(target: "todo:assignments" 등)과 항목(itemId)으로 이동
     */
    static void post(Context context, String channelId, String channelName, String channelDesc, int notifId,
                     String title, String body, String target, String itemId) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(channelId, channelName, NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription(channelDesc);
            channel.enableVibration(true);
            nm.createNotificationChannel(channel);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            DebugLog.log(context, "notify", "skipped: POST_NOTIFICATIONS not granted");
            return;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(context, notifId, MainActivity.openIntent(context, target, itemId),
                PendingIntent.FLAG_UPDATE_CURRENT | immutableFlag());
        int iconRes = R.drawable.ic_stat_notify; // 상태 표시줄용 흑백 아이콘 (컬러 앱 아이콘은 흰 동그라미로 보임)
        try {
            nm.notify(notifId, new NotificationCompat.Builder(context, channelId)
                    .setSmallIcon(iconRes)
                    .setColor(0xFF5C088C) // 앱 보라색
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setAutoCancel(true)
                    .setContentIntent(contentIntent)
                    .build());
        } catch (Exception e) {
            DebugLog.log(context, "notify", "failed: " + e.getMessage());
        }
    }
}
