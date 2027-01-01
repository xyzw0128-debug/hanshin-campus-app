package kr.ac.hs.lmsnotifier;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import android.webkit.CookieManager;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import kr.ac.hs.lmsnotifier.TodoListParser.TodoItem;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;

public class BackgroundSyncWorker extends Worker {
    private static final String TAG = "BackgroundSyncWorker";

    public static final String PREFS_NAME = "hs_lms_background_sync";
    public static final String PREF_LAST_SYNC_TIME = "last_sync_time";
    public static final String PREF_LAST_STATUS = "last_status";
    public static final String PREF_ITEMS_COUNT = "items_count";
    public static final String PREF_SEEN_ITEM_IDS = "seen_item_ids";
    public static final String PREF_HAS_SEEDED = "has_seeded";
    public static final String PREF_ENABLED = "enabled";
    public static final String PREF_INTERVAL_MINUTES = "interval_minutes";
    // 과목 공지(완료 목록의 tab9)를 처음 확인했는지. 처음 회차는 기존 공지를 기록만 하고 알리지 않음
    public static final String PREF_NOTICES_SEEDED = "notices_seeded";
    // 앱 알림 설정 (BackgroundSyncPlugin.setNotificationPrefs): 푸시 전체 / 새 과제·강의·퀴즈 / 새 공지
    public static final String PREF_NOTIFY_PUSH = "notify_push";
    public static final String PREF_NOTIFY_ITEMS = "notify_items";
    public static final String PREF_NOTIFY_NOTICES = "notify_notices";
    // Capacitor는 앱 시작/종료 시 세션 쿠키를 삭제하므로 LMS 세션 쿠키 사본을 별도 보관
    public static final String PREF_SESSION_COOKIE = "lms_session_cookie";
    // 서버가 세션을 마지막으로 유효하다고 응답한 시각(epoch ms). 앱이 "다른 곳 로그인" 추정에 사용
    public static final String PREF_SESSION_OK_AT = "lms_session_ok_at";
    // 서버가 "다른 PC 에서 로그인 되었습니다" 응답을 준 시각(epoch ms). 끊긴 세션의 첫 요청에만 오는 1회성 응답
    public static final String PREF_SESSION_KICKED_AT = "lms_session_kicked_at";
    // "다른 PC" 응답 없이 세션 만료(302·로그인 필요)를 본 시각(epoch ms). 앱이 자연 만료로 보고 재로그인해도 되는지 판단
    public static final String PREF_SESSION_EXPIRED_AT = "lms_session_expired_at";
    // 세션이 마지막으로 정상이던 때(앱의 로그인·동기화 직후, 워커 확인 성공)의 네트워크. 예: "wifi/210"
    // 학교 서버는 Wi-Fi↔LTE처럼 인터넷 연결이 바뀌면 로그인을 푸는 것으로 보여(기기 로그 2026-10-06), 멈춤 알림 문구에 사용
    public static final String PREF_SESSION_NET = "lms_session_net";
    // 안내 페이지: 짧은 응답 + alert('…PC…'); top.location=... (EUC-KR이라 한글은 깨질 수 있어 ASCII 구조로 판별)
    // 일반 페이지 본문에 "다른 PC에서 로그인" 문장이 있어도 걸리지 않게 구조와 길이를 함께 본다 (sessionGuard.ts와 같은 규칙)
    private static final Pattern KICKED_PAGE_PATTERN =
            Pattern.compile("alert\\(\\s*['\"][^'\"]*PC[^'\"]*['\"]\\s*\\)\\s*;?\\s*top\\.location\\s*=");
    private static final int KICKED_PAGE_MAX_LEN = 2000;

    static boolean isKickedResponse(String html) {
        return html != null && html.length() <= KICKED_PAGE_MAX_LEN && KICKED_PAGE_PATTERN.matcher(html).find();
    }

    public static final String CHANNEL_ID = "lms_background_sync";
    public static final String CHANNEL_NAME = "한신대 앱 알림";

    // 백그라운드 확인이 멈췄을 때(다른 곳 로그인·로그인 만료) 한 번 알리는 알림. 다시 로그인하면 사라짐
    public static final String STATUS_CHANNEL_ID = "lms_sync_status";
    public static final String STATUS_CHANNEL_NAME = "동기화 상태";
    public static final int SYNC_STOPPED_NOTIFICATION_ID = 7301;
    // 멈춤 알림을 이미 보냈는지 (같은 멈춤에 대해 반복해서 알리지 않음)
    public static final String PREF_STOP_NOTIFIED = "sync_stop_notified";

    static final String LMS_BASE = "https://lms.hs.ac.kr";
    private static final String TODO_URL = LMS_BASE + "/lms/myLecture/doTodoList.dunet";
    // 서버가 Referer의 메뉴 ID(mnid)를 요구함: 빠지면 HTTP 500 (lmsScraper.ts의 MY_LECTURE_MNID와 동일, HAR 확인)
    private static final String MENU_URL = LMS_BASE + "/lms/myLecture/doListView.dunet?mnid=201008840728";
    private static final String TODO_REFERER = MENU_URL;
    private static final String MAIN_URL = LMS_BASE + "/main/MainView.dunet";
    private static final String USER_AGENT =
            "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

    // 디버그 빌드 전용 테스트 모드: 15분 미만 주기는 PeriodicWork로 불가능하므로 OneTimeWork를 이어서 예약
    public static final String TEST_WORK_NAME = "lms_background_sync_test_work";
    public static final int MIN_PERIODIC_MINUTES = 15;

    // 요청에 Cookie 헤더를 직접 넣을지 (앱이 떠 있어 전역 CookieHandler가 붙여 주면 false, runSync에서 정함)
    private boolean manualCookieHeader = true;

    public BackgroundSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    /** 디버그 빌드에서 15분 미만 주기를 선택했는지 */
    public static boolean isTestInterval(Context context, int intervalMinutes) {
        return DebugLog.isDebugBuild(context) && intervalMinutes > 0 && intervalMinutes < MIN_PERIODIC_MINUTES;
    }

    /** 테스트 모드 다음 실행 예약 (policy: 설정 변경 시 REPLACE, 워커 자신이 이어 붙일 때 APPEND_OR_REPLACE) */
    public static void scheduleTestRun(Context context, int delayMinutes, ExistingWorkPolicy policy) {
        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(BackgroundSyncWorker.class)
                .setInitialDelay(delayMinutes, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build();
        WorkManager.getInstance(context).enqueueUniqueWork(TEST_WORK_NAME, policy, request);
    }

    @NonNull
    @Override
    public Result doWork() {
        Result result = runSync();
        Context context = getApplicationContext();
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        int interval = prefs.getInt(PREF_INTERVAL_MINUTES, 30);
        // 학교 새 글: 공개 사이트라 LMS 세션이 없거나 만료돼도 확인 (알림을 켠 출처가 있을 때만)
        if (prefs.getBoolean(PREF_ENABLED, true)) {
            try {
                long schoolInterval = isTestInterval(context, interval) ? interval * 60_000L : SchoolNoticeChecker.INTERVAL_MS;
                SchoolNoticeChecker.run(context, prefs.getBoolean(PREF_NOTIFY_PUSH, true), schoolInterval);
            } catch (Exception e) {
                DebugLog.log(context, "school", "check error: " + e.getClass().getSimpleName());
            }
        }
        // 새 버전 확인 (GitHub, 12시간에 한 번). 알림을 끈 사람에게는 앱을 열었을 때만 안내
        if (prefs.getBoolean(PREF_ENABLED, true) && prefs.getBoolean(PREF_NOTIFY_PUSH, true)) AppUpdater.checkInBackground(context);
        if (prefs.getBoolean(PREF_ENABLED, true) && isTestInterval(context, interval)) {
            // 실행 중인 자기 자신을 취소하지 않도록 APPEND_OR_REPLACE로 다음 실행을 이어 붙임
            scheduleTestRun(context, interval, ExistingWorkPolicy.APPEND_OR_REPLACE);
            DebugLog.log(context, "worker", "test mode: next run in " + interval + "min");
        }
        return result;
    }

    private Result runSync() {
        Context context = getApplicationContext();
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);

        boolean enabled = prefs.getBoolean(PREF_ENABLED, true);
        DebugLog.log(context, "worker", "doWork start (enabled=" + enabled + ", attempt=" + getRunAttemptCount() + ")");
        if (!enabled) {
            Log.d(TAG, "Background sync is disabled in settings. Skipping.");
            return Result.success();
        }

        // 로그인한 계정 DB가 있어야 새 항목 판단·기록을 할 수 있음. 없으면 파일을 만들지 않고 건너뜀
        // (로그아웃, 또는 이 버전으로 업데이트한 뒤 아직 앱을 열지 않음)
        String account = LedgerDb.activeAccount(context);
        if (account == null || !LocalDbHelper.get(context).exists(account)) {
            DebugLog.log(context, "worker", "skipped: " + (account == null ? "no active account" : "no account db"));
            updateStatus(context, "계정 정보 없음 (앱 실행 필요)", 0);
            return Result.success();
        }

        // 1. Android CookieManager에서 LMS 세션 쿠키(JSESSIONID) 추출
        CookieManager cookieManager = CookieManager.getInstance();
        String cookie = cookieManager.getCookie(LMS_BASE);
        String cookieSource = "CookieManager";
        if (cookie == null || !cookie.contains("JSESSIONID")) {
            String altCookie = cookieManager.getCookie(LMS_BASE + "/");
            if (altCookie != null && altCookie.contains("JSESSIONID")) {
                cookie = altCookie;
            }
        }
        if (cookie == null || !cookie.contains("JSESSIONID")) {
            String altCookie = cookieManager.getCookie("http://lms.hs.ac.kr");
            if (altCookie != null && altCookie.contains("JSESSIONID")) {
                cookie = altCookie;
            }
        }
        String savedCookieCopy = SessionCookieStore.read(prefs);
        if (cookie == null || !cookie.contains("JSESSIONID")) {
            // 앱 종료 시 CookieManager의 세션 쿠키가 삭제되므로 KeyStore 암호화 보관 사본 사용 (L-2)
            if (savedCookieCopy != null && savedCookieCopy.contains("JSESSIONID")) {
                cookie = savedCookieCopy;
                cookieSource = "saved copy";
            }
        }
        // 쿠키를 어떻게 붙일지: 앱이 떠 있는 프로세스면 Capacitor(CapacitorCookies)가 전역 CookieHandler를 등록해 두어
        // HttpURLConnection이 CookieManager 쿠키를 알아서 붙인다. 이때 Cookie를 직접 넣으면 헤더가 두 줄이 되어
        // 서버가 메인 화면까지 모든 요청을 "잘못된 경로입니다"(HTTP 500)로 거부함 (기기 로그·에뮬레이터 확인 2026-10-06).
        // 그래서 핸들러가 있으면 직접 넣지 않고, 보관 사본을 쓸 때는 CookieManager에 먼저 복원해 핸들러가 같은 세션을 붙이게 함
        manualCookieHeader = CookieHandler.getDefault() == null;
        if (!manualCookieHeader && "saved copy".equals(cookieSource)) {
            for (String pair : cookie.split(";")) {
                String trimmed = pair.trim();
                if (trimmed.contains("=")) cookieManager.setCookie(LMS_BASE, trimmed + "; Path=/");
            }
            cookieManager.flush();
        }

        // 쿠키 값은 기록하지 않고 출처·세션 표식(해시 앞자리)만 기록. 저장 당시와 지금의 네트워크를 함께 남겨
        // "다른 PC 로그인" 오탐이 네트워크 전환(인터넷 주소 변경)과 관련 있는지 확인
        DebugLog.log(context, "worker", "session cookie: "
                + (cookie != null && cookie.contains("JSESSIONID") ? "found via " + cookieSource + " " + DebugLog.sessionTag(cookie) : "none")
                + " | header " + (manualCookieHeader ? "manual" : "via app")
                + " | saved " + DebugLog.sessionTag(savedCookieCopy)
                + " on " + prefs.getString(PREF_SESSION_NET, "?")
                + " | now " + DebugLog.network(context)
                + " | ok " + minutesAgo(prefs.getLong(PREF_SESSION_OK_AT, 0L)) + " ago");

        // 세션 쿠키가 없으면 PC 세션 보호를 위해 절대 재로그인하지 않고 조용히 종료
        if (cookie == null || !cookie.contains("JSESSIONID")) {
            Log.d(TAG, "No active LMS session cookie found. Exiting silently.");
            updateStatus(context, "로그인 세션 없음 (앱 실행 필요)", 0);
            return Result.success();
        }

        // 2. doTodoList.dunet 단 1회 POST 호출 (to_do_type=proceedable)
        //    proceedable: 기간 내 미완료 / incomplete: 기한이 지난 미완료 / complete: 완료
        String html;
        int httpCode;
        // 요청을 보낸 시각: 그 뒤 앱이 동기화해 쓴 행은 덮어쓰지 않으려고 (WorkerTodoSql)
        long pendingAt = System.currentTimeMillis();
        try {
            // 2-1. "내 강의" 메뉴 진입 후 할 일 목록: 브라우저·앱과 같은 순서
            //      (2026-10-05에 doTodoList만 부르면 500이라 넣었으나, 그때의 500도 위의 Cookie 헤더 중복 때문이었을 가능성이 큼)
            HttpResult menu = send(context, "GET", MENU_URL, MAIN_URL, cookie, null);
            DebugLog.log(context, "worker", "doListView(menu) HTTP " + menu.code);
            if (menu.code == 301 || menu.code == 302) {
                markExpired(prefs);
                notifySyncStopped(context, prefs);
                updateStatus(context, "세션 만료 (앱 실행 시 자동 갱신)", 0);
                return Result.success();
            }
            if (isKickedResponse(menu.body)) DebugLog.log(context, "worker", "kicked page on doListView(menu)");
            if (isKickedResponse(menu.body) || menu.code >= 400) {
                // 아래 3-1 / 3-2에서 같은 방식으로 기록
                html = menu.body;
                httpCode = menu.code;
            } else {
                if (menu.refreshedCookie != null) cookie = menu.refreshedCookie;

                // 2-2. 할 일 목록
                HttpResult todo = send(context, "POST", TODO_URL, TODO_REFERER, cookie, "to_do_type=proceedable");
                DebugLog.log(context, "worker", "doTodoList(proceedable) HTTP " + todo.code
                        + (isKickedResponse(todo.body) ? " (kicked page)" : ""));
                if (todo.code == 301 || todo.code == 302) {
                    Log.d(TAG, "LMS session redirected (HTTP " + todo.code + "). Exiting silently to protect PC session.");
                    markExpired(prefs);
                    notifySyncStopped(context, prefs);
                    updateStatus(context, "세션 만료 (앱 실행 시 자동 갱신)", 0);
                    return Result.success();
                }
                html = todo.body;
                httpCode = todo.code;
            }
        } catch (Exception e) {
            Log.w(TAG, "Network error during background sync: " + e.getMessage());
            DebugLog.log(context, "worker", "network error: " + e.getClass().getSimpleName() + ": " + e.getMessage());
            updateStatus(context, "네트워크 오류 (재시도 대기)", 0);
            return Result.success();
        }

        // 3-1. 다른 곳(PC)의 로그인으로 세션이 끊김: 앱이 재로그인하지 않도록 기록하고 종료
        if (isKickedResponse(html)) {
            DebugLog.log(context, "worker", "server says: logged in from another PC (session " + DebugLog.sessionTag(cookie)
                    + ", net " + DebugLog.network(context) + ", page: " + asciiHead(html) + ")");
            prefs.edit().putLong(PREF_SESSION_KICKED_AT, System.currentTimeMillis()).apply();
            notifySyncStopped(context, prefs);
            updateStatus(context, "다른 PC 로그인 감지 (동기화 멈춤)", 0);
            return Result.success();
        }

        // 3-2. 서버 오류: 세션 만료가 아니므로 따로 기록 (원인 확인용으로 태그를 걷어낸 응답 앞부분만)
        if (httpCode >= 400) {
            String head = html.replaceAll("(?s)<script.*?</script>|<style.*?</style>", " ")
                    .replaceAll("<[^>]+>", " ")
                    .replaceAll("\\s+", " ")
                    .trim();
            if (head.length() > 200) head = head.substring(0, 200);
            DebugLog.log(context, "worker", "server error HTTP " + httpCode + ": " + head);
            updateStatus(context, "서버 오류 (HTTP " + httpCode + ")", 0);
            return Result.success();
        }

        // 3. 세션 만료 및 로그인 리디렉션 검증: todolist_pop이 없으면 무음 종료
        if (!html.contains("todolist_pop") || html.contains("sso2.hs.ac.kr") || html.contains("로그인이 필요합니다")) {
            Log.d(TAG, "LMS session expired on server. Exiting silently without re-auth to protect PC session.");
            DebugLog.log(context, "worker", "session invalid: todolist_pop=" + html.contains("todolist_pop")
                    + " ssoRedirect=" + html.contains("sso2.hs.ac.kr")
                    + " loginRequired=" + html.contains("로그인이 필요합니다")
                    + " htmlLen=" + html.length());
            markExpired(prefs);
            notifySyncStopped(context, prefs);
            updateStatus(context, "세션 만료 (앱 실행 시 자동 갱신)", 0);
            return Result.success();
        }

        prefs.edit()
                .putLong(PREF_SESSION_OK_AT, System.currentTimeMillis())
                .putString(PREF_SESSION_NET, DebugLog.network(context))
                .apply();
        clearSyncStopped(context, prefs);
        long now = System.currentTimeMillis();

        // 4. 할일 목록 파싱: 과제(tab5), 온라인 인강(tab2), 퀴즈/시험(tab7, tab8)
        // 항목 ID는 앱(lmsScraper.ts)과 같아야 함 → TodoListParser 참고
        List<TodoItem> parsedItems = TodoListParser.parse(html, now);
        DebugLog.log(context, "worker", "parsed " + parsedItems.size() + " items (html " + html.length() + " chars)");
        List<TodoItem> pendingItems = new ArrayList<>();
        for (TodoItem item : parsedItems) {
            if (item.isPending && !"tab9".equals(item.tab)) {
                pendingItems.add(item);
            }
        }

        // 4-1. 완료 목록(complete): 과목 공지(tab9)는 이 목록에만 오고, 제출·수강을 마친 항목의 마감 알림을 지우는 데 씀
        //      실패해도 할 일 확인은 그대로 진행 (공지·완료 반영만 이번 회차에서 건너뜀)
        List<TodoItem> completeItems = null;
        long completeAt = System.currentTimeMillis();
        try {
            HttpResult complete = send(context, "POST", TODO_URL, TODO_REFERER, cookie, "to_do_type=complete");
            DebugLog.log(context, "worker", "doTodoList(complete) HTTP " + complete.code);
            if (isKickedResponse(complete.body)) {
                // 두 요청 사이에 다른 곳 로그인으로 끊김: 1회성 안내라 여기서 기록하지 않으면 다음 회차에 자연 만료로 오인
                DebugLog.log(context, "worker", "server says: logged in from another PC (complete list, session "
                        + DebugLog.sessionTag(cookie) + ", net " + DebugLog.network(context) + ")");
                prefs.edit().putLong(PREF_SESSION_KICKED_AT, System.currentTimeMillis()).apply();
                notifySyncStopped(context, prefs);
            } else if (complete.code == 200 && complete.body.contains("todolist_pop")) {
                completeItems = TodoListParser.parse(complete.body, now);
            }
        } catch (Exception e) {
            DebugLog.log(context, "worker", "complete list skipped: " + e.getClass().getSimpleName());
        }

        boolean pushOn = prefs.getBoolean(PREF_NOTIFY_PUSH, true);
        boolean itemAlertOn = pushOn && prefs.getBoolean(PREF_NOTIFY_ITEMS, true);
        boolean noticeAlertOn = pushOn && prefs.getBoolean(PREF_NOTIFY_NOTICES, true);

        // 확인하는 사이 로그아웃·계정 전환이 있었으면 버림 (다른 계정 DB에 쓰지 않게)
        if (!account.equals(LedgerDb.activeAccount(context))) {
            DebugLog.log(context, "worker", "account changed during check: result dropped");
            return Result.success();
        }

        // 5. 계정 DB에 반영: 할 일(rc_todo) 부분 갱신, 새 항목·새 과목 공지 알림(lg_seen + lg_notification_log 선점)
        LedgerDb.Store db = LedgerDb.store(context, account);
        try {
            LedgerDb.importLegacyWorkerSeenOnce(context, account);
            JSONArray st = WorkerTodoSql.statements(pendingItems, pendingAt, completeItems, completeAt);
            if (st.length() > 0) DebugLog.log(context, "worker", "rc_todo rows changed: " + db.batch(st));
            DeadlineReminders.setCheckedAt(context, account, now);

            List<TodoItem> newItems = claimNewTodos(context, account, db, pendingItems, itemAlertOn, now);
            if (!newItems.isEmpty() && account.equals(LedgerDb.activeAccount(context))) sendNotification(context, newItems);
            // 과목 공지는 완료 목록의 tab9. 그 요청이 실패했으면 이번 회차는 건너뜀
            if (completeItems != null) {
                List<TodoItem> notices = new ArrayList<>();
                for (TodoItem item : completeItems) {
                    if ("tab9".equals(item.tab)) notices.add(item);
                }
                List<TodoItem> newNotices = claimNew(context, account, db, LedgerDb.KIND_NOTICE, notices, noticeAlertOn, now);
                if (!newNotices.isEmpty() && account.equals(LedgerDb.activeAccount(context))) sendNoticeNotification(context, newNotices);
            }
        } catch (JSONException | RuntimeException e) {
            // 본 것으로 기록하지 못했으면 다음 회차에 다시 판단한다 (이미 보낸 것은 발송 장부가 막음)
            DebugLog.log(context, "worker", "db error: " + e.getClass().getSimpleName());
        }

        // 6. 마감 알람과 위젯을 방금 고친 DB대로 다시 맞춤 (계정이 바뀌었으면 건드리지 않음)
        if (account.equals(LedgerDb.activeAccount(context))) {
            DeadlineReminders.reschedule(context);
        }

        String statusMsg = pendingItems.isEmpty()
                ? "정상 동기화됨 (미완료 항목 없음)"
                : "정상 동기화됨 (미완료 " + pendingItems.size() + "건)";
        updateStatus(context, statusMsg, pendingItems.size());

        return Result.success();
    }

    /**
     * 진행 중 목록에서 알릴 새 항목. 온라인 강의는 과제·퀴즈와 따로 기록한다:
     * 이 목록에 처음 나온 때가 강의가 열린 때이고, 앱이 전체 목록에서 먼저 봤어도 한 번 알린다.
     */
    static List<TodoItem> claimNewTodos(Context context, String account, LedgerDb.Store db, List<TodoItem> pending, boolean alertOn, long now)
            throws JSONException {
        List<TodoItem> tasks = new ArrayList<>();
        List<TodoItem> lectures = new ArrayList<>();
        for (TodoItem item : pending) {
            (LedgerDb.KIND_LECTURE.equals(LedgerDb.seenKindOfTab(item.tab)) ? lectures : tasks).add(item);
        }
        List<TodoItem> out = claimNew(context, account, db, LedgerDb.KIND_TODO, tasks, alertOn, now);
        out.addAll(claimNew(context, account, db, LedgerDb.KIND_LECTURE, lectures, alertOn, now));
        return out;
    }

    /**
     * 처음 보는 항목 중 알려도 되는 것. 목록은 모두 본 것으로 기록한다(알림을 꺼 둬도 기록해 나중에 켰을 때 몰아서 오지 않게).
     * 이 계정에서 처음 확인하는 회차는 알림 폭탄을 막으려고 기록만 한다.
     */
    private static List<TodoItem> claimNew(Context context, String account, LedgerDb.Store db, String kind, List<TodoItem> items, boolean alertOn, long now)
            throws JSONException {
        boolean seeded = LedgerDb.isSeeded(db, kind);
        Set<String> seen = LedgerDb.getSeenKeys(db, kind);
        List<TodoItem> claimed = new ArrayList<>();
        Set<String> ids = new HashSet<>();
        int fresh = 0;
        for (TodoItem item : items) {
            if (!ids.add(item.id) || seen.contains(item.id)) continue;
            fresh++;
            if (seeded && alertOn && account.equals(LedgerDb.activeAccount(context))
                    && LedgerDb.claimNotification(db, LedgerDb.newItemNotifKey(kind, item.id), kind, CHANNEL_ID, now, LedgerDb.SENT_BY_WORKER)) {
                claimed.add(item);
            }
        }
        LedgerDb.markSeen(db, kind, ids, now);
        if (!seeded) DebugLog.log(context, "worker", kind + " first run: seeded " + ids.size() + " (no notification)");
        else if (fresh > 0) DebugLog.log(context, "worker", kind + " new " + fresh + ", notify " + claimed.size() + " (alert " + (alertOn ? "on" : "off") + ")");
        return claimed;
    }

    /**
     * 백그라운드 확인이 멈췄음을 한 번 알림 (같은 멈춤에는 다시 알리지 않음).
     * 마지막 정상 이후 "다른 PC 에서 로그인"을 받았으면(앱이 받은 경우 포함) 그 이유로, 아니면 로그인 만료로 안내.
     */
    private void notifySyncStopped(Context context, SharedPreferences prefs) {
        if (prefs.getBoolean(PREF_STOP_NOTIFIED, false)) return;
        long okAt = prefs.getLong(PREF_SESSION_OK_AT, 0L);
        long kickedAt = prefs.getLong(PREF_SESSION_KICKED_AT, 0L);
        boolean kicked = kickedAt > 0 && kickedAt >= okAt;
        // 마지막으로 정상이던 때와 지금 네트워크가 다르면, 다른 곳 로그인이 아니라 연결이 바뀌어 풀린 것으로 안내
        String sessionNet = prefs.getString(PREF_SESSION_NET, null);
        boolean networkChanged = !kicked && sessionNet != null && !sessionNet.equals(DebugLog.network(context));

        String title;
        String text;
        if (kicked) {
            title = "다른 곳에서 LMS에 로그인해서 확인을 멈췄어요";
            text = "PC 쪽 로그인이 끊기지 않도록 새 과제 확인을 멈췄어요. 앱을 열어 다시 로그인하면 이어서 확인해요.";
        } else if (networkChanged) {
            title = "와이파이·데이터가 바뀌어 LMS 로그인이 풀렸어요";
            text = "학교 서버는 인터넷 연결이 바뀌면 로그인을 풀 수 있어요. 앱을 한 번 열면 다시 로그인해서 이어서 확인해요.";
        } else {
            title = "LMS 로그인이 만료돼 확인을 멈췄어요";
            text = "새 과제·강의 확인이 멈췄어요. 앱을 한 번 열면 다시 로그인해서 이어서 확인해요.";
        }

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel channel = new NotificationChannel(
                STATUS_CHANNEL_ID, STATUS_CHANNEL_NAME, NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("백그라운드 확인이 멈췄을 때 알려 줍니다");
        nm.createNotificationChannel(channel);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            DebugLog.log(context, "worker", "stop notification skipped: POST_NOTIFICATIONS not granted");
            return;
        }

        // 누르면 홈으로 (멈춤 안내와 "다시 로그인" 버튼이 있는 화면)
        Intent intent = MainActivity.openIntent(context, "home", null);
        PendingIntent pendingIntent = PendingIntent.getActivity(context, SYNC_STOPPED_NOTIFICATION_ID, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        int iconRes = R.drawable.ic_stat_notify; // 상태 표시줄용 흑백 아이콘 (컬러 앱 아이콘은 흰 동그라미로 보임)

        try {
            nm.notify(SYNC_STOPPED_NOTIFICATION_ID, new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                    .setSmallIcon(iconRes)
                    .setColor(0xFF5C088C) // 앱 보라색
                    .setContentTitle(title)
                    .setContentText(text)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setAutoCancel(true)
                    .setContentIntent(pendingIntent)
                    .build());
            prefs.edit().putBoolean(PREF_STOP_NOTIFIED, true).apply();
            DebugLog.log(context, "worker", "stop notification sent (kicked=" + kicked + ", networkChanged=" + networkChanged + ")");
        } catch (Exception ex) {
            DebugLog.log(context, "worker", "stop notification failed: " + ex.getMessage());
        }
    }

    /** 세션이 다시 정상 → 멈춤 알림을 지우고 다음 멈춤 때 다시 알릴 수 있게 함 (앱 로그인 시에는 플러그인 saveSession이 호출) */
    static void clearSyncStopped(Context context, SharedPreferences prefs) {
        if (!prefs.getBoolean(PREF_STOP_NOTIFIED, false)) return;
        prefs.edit().putBoolean(PREF_STOP_NOTIFIED, false).apply();
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(SYNC_STOPPED_NOTIFICATION_ID);
    }

    /** 진단 로그용 "12min" 형식 (기록이 없으면 "never") */
    static String minutesAgo(long at) {
        if (at <= 0) return "never";
        return ((System.currentTimeMillis() - at) / 60000) + "min";
    }

    /** 진단 로그용: 안내 페이지의 alert(...)부터, 깨지지 않는 ASCII 부분만 (한글은 EUC-KR이라 어차피 깨짐) */
    static String asciiHead(String html) {
        String ascii = html.replaceAll("\\s+", " ").replaceAll("[^\\x20-\\x7E]+", "?").trim();
        int alert = ascii.indexOf("alert(");
        if (alert > 0) ascii = ascii.substring(alert);
        return ascii.length() > 160 ? ascii.substring(0, 160) : ascii;
    }

    /** 끊긴 세션의 첫 요청은 "다른 PC" 응답을 받으므로, 그 응답 없이 본 만료는 자연 만료(유휴 만료·서버 재시작 등) */
    private static void markExpired(SharedPreferences prefs) {
        prefs.edit().putLong(PREF_SESSION_EXPIRED_AT, System.currentTimeMillis()).apply();
    }

    static class HttpResult {
        int code;
        String body = "";
        String refreshedCookie; // Set-Cookie로 갱신된 경우의 새 쿠키 문자열
    }

    /**
     * LMS 요청 1회 (리디렉션은 따라가지 않음: 302 = 세션 만료). Set-Cookie는 CookieManager와 보관 사본에 반영.
     */
    private HttpResult send(Context context, String method, String target, String referer, String cookie, String formBody)
            throws java.io.IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(target).openConnection();
        HttpResult result = new HttpResult();
        try {
            conn.setRequestMethod(method);
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("User-Agent", USER_AGENT);
            if (manualCookieHeader) conn.setRequestProperty("Cookie", cookie);
            conn.setRequestProperty("Referer", referer);
            if (formBody != null) {
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                conn.setRequestProperty("Origin", LMS_BASE);
                conn.setRequestProperty("X-Requested-With", "XMLHttpRequest");
                conn.setRequestProperty("Accept", "*/*");
                byte[] body = formBody.getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(body.length);
                OutputStream os = conn.getOutputStream();
                os.write(body);
                os.flush();
                os.close();
            }

            result.code = conn.getResponseCode();
            InputStream is = (result.code >= 200 && result.code < 400) ? conn.getInputStream() : conn.getErrorStream();
            if (is != null) {
                BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) {
                    sb.append(line).append("\n");
                }
                reader.close();
                result.body = sb.toString();
            }

            List<String> setCookies = conn.getHeaderFields().get("Set-Cookie");
            if (setCookies != null && !setCookies.isEmpty()) {
                CookieManager cookieManager = CookieManager.getInstance();
                for (String sc : setCookies) {
                    cookieManager.setCookie(LMS_BASE, sc);
                }
                cookieManager.flush();
                String refreshed = cookieManager.getCookie(LMS_BASE);
                String before = DebugLog.sessionTag(cookie);
                String after = DebugLog.sessionTag(refreshed);
                if (!before.equals(after)) DebugLog.log(context, "worker", "server set new session " + before + " -> " + after);
                if (refreshed != null && refreshed.contains("JSESSIONID")) {
                    result.refreshedCookie = refreshed;
                    SessionCookieStore.save(context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE), refreshed);
                }
            }
        } finally {
            conn.disconnect();
        }
        return result;
    }

    private void sendNotification(Context context, List<TodoItem> newItems) {
        String title;
        String contentText;
        TodoItem first = newItems.get(0);
        if (newItems.size() == 1) {
            String typeLabel = "할일";
            if ("tab5".equals(first.tab)) typeLabel = "과제";
            else if ("tab2".equals(first.tab)) typeLabel = "온라인 강의";
            else if ("tab7".equals(first.tab) || "tab8".equals(first.tab)) typeLabel = "퀴즈/시험";

            String coursePrefix = (first.courseNm != null && !first.courseNm.isEmpty()) ? "[" + first.courseNm + "] " : "";
            title = "📝 " + coursePrefix + "새 " + typeLabel + " 등록!";
            contentText = first.title + (first.dateStr.isEmpty() ? "" : " (기한: " + first.dateStr + ")");
        } else {
            title = "📝 LMS 새 학습활동 " + newItems.size() + "건 등록!";
            contentText = first.title + " 외 " + (newItems.size() - 1) + "건";
        }

        // 누르면 해당 목록으로 (한 건이면 그 항목을 바로 엶)
        // 강의만이면 강의 목록, 과제·퀴즈만이면 과제·퀴즈 목록, 섞였으면 할 일 전체 (todo:all은 웹 1.4부터)
        boolean allLectures = true;
        boolean noLectures = true;
        for (TodoItem item : newItems) {
            allLectures &= "tab2".equals(item.tab);
            noLectures &= !"tab2".equals(item.tab);
        }
        String target = allLectures ? "todo:lectures" : noLectures ? "todo:assignments" : "todo:all";
        String itemId = newItems.size() == 1 && !allLectures ? first.id : null;

        // 항목 ID 기반 결정론적 알림 ID (재실행 시 같은 항목 알림은 덮어쓰기)
        StringBuilder idSeed = new StringBuilder();
        for (TodoItem item : newItems) idSeed.append(item.id).append('|');
        int notifId = idSeed.toString().hashCode() & 0x7FFFFFFF;
        DeadlineReminders.post(context, CHANNEL_ID, CHANNEL_NAME, "한신대 앱 백그라운드 알림",
                notifId, title, contentText, target, itemId);
    }

    private void sendNoticeNotification(Context context, List<TodoItem> notices) {
        TodoItem first = notices.get(0);
        String title;
        String text;
        if (notices.size() == 1) {
            String coursePrefix = (first.courseNm != null && !first.courseNm.isEmpty()) ? "[" + first.courseNm + "] " : "";
            title = "📢 " + coursePrefix + "새 공지사항";
            text = first.title;
        } else {
            title = "📢 LMS 새 공지 " + notices.size() + "건";
            text = first.title + " 외 " + (notices.size() - 1) + "건";
        }
        StringBuilder idSeed = new StringBuilder("notice|");
        for (TodoItem n : notices) idSeed.append(n.id).append('|');
        DeadlineReminders.post(context, CHANNEL_ID, CHANNEL_NAME, "한신대 앱 백그라운드 알림",
                idSeed.toString().hashCode() & 0x7FFFFFFF, title, text, "news:notices", notices.size() == 1 ? first.id : null);
    }

    private void updateStatus(Context context, String status, int itemsCount) {
        DebugLog.log(context, "worker", "result: " + status + " (pending=" + itemsCount + ")");
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.KOREA);
        String nowStr = sdf.format(new Date());

        prefs.edit()
                .putString(PREF_LAST_SYNC_TIME, nowStr)
                .putString(PREF_LAST_STATUS, status)
                .putInt(PREF_ITEMS_COUNT, itemsCount)
                .apply();
        DeadlineWidgetProvider.refreshAll(context); // 확인이 멈췄으면 위젯에도 표시
    }
}
