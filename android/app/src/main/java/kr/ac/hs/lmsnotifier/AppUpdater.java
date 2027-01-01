package kr.ac.hs.lmsnotifier;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.pm.PackageInfoCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;

/**
 * 앱 안 업데이트. GitHub Releases의 APK를 받아 SHA-256을 확인하고 시스템 설치기(PackageInstaller)에 넘긴다.
 * - 서명이 지금 앱과 다르면 시스템이 설치를 거부한다. SHA-256은 깨진 파일을 미리 거르는 용도
 * - Android 12부터는 조건이 맞으면 확인 창 없이 설치된다(USER_ACTION_NOT_REQUIRED). 아니면 시스템이 확인 창을 요청한다
 * - 화면 쪽은 AppUpdatePlugin(src/services/appUpdate.ts), 앱이 꺼져 있을 때의 새 버전 알림은 checkInBackground
 */
final class AppUpdater {
    static final String REPO = "xyzw0128-debug/hanshin-campus-app";
    private static final String LATEST_API = "https://api.github.com/repos/" + REPO + "/releases/latest";
    private static final String DOWNLOAD_PREFIX = "/" + REPO + "/releases/download/";
    private static final String USER_AGENT = "hanshin-campus-app";

    private static final int MAX_REDIRECTS = 5;
    /** 지금 APK는 3MB가 안 됨. 엉뚱한 파일을 끝없이 받지 않게 */
    static final long MAX_APK_BYTES = 100L * 1024 * 1024;
    private static final int MAX_JSON_BYTES = 1024 * 1024;

    private static final String CHANNEL_ID = "app_update";
    private static final String CHANNEL_NAME = "앱 업데이트";
    private static final int NOTIFICATION_ID = 7302;
    /** 알림을 누르면 홈을 열고 새 버전 안내를 띄움 (App.tsx openTarget) */
    private static final String OPEN_TARGET = "update";

    private static final long CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000L;
    private static final String PREF_CHECKED_AT = "update_checked_at";
    private static final String PREF_NOTIFIED_VERSION = "update_notified_version";
    /** 앱 안에서 설치를 시작한 버전. 설치가 끝나면 앱이 닫히므로, 새 버전이 이 값을 보고 알림을 띄움 */
    private static final String PREF_INSTALLING_VERSION = "update_installing_version";

    interface Listener {
        /** 설치 결과. PENDING_USER_ACTION이면 confirm(시스템 확인 창)을 화면에서 띄워야 함 */
        void onInstallStatus(int status, String message, Intent confirm);
    }

    interface Progress {
        void onBytes(long received, long total);
    }

    /** 지금 결과를 기다리는 설치 세션. 다른 세션(취소한 이전 것)의 결과는 버림 */
    private static int currentSession = -1;
    private static Listener listener;

    private AppUpdater() {
    }

    // ---------- 내려받기 ----------

    /** 이 저장소 릴리스의 APK 주소만 */
    static boolean isReleaseApkUrl(String url) {
        try {
            URL u = new URL(url);
            return isHttps(u) && "github.com".equals(u.getHost()) && u.getPath().startsWith(DOWNLOAD_PREFIX)
                    && !u.getPath().contains("..") && u.getPath().endsWith(".apk");
        } catch (MalformedURLException e) {
            return false;
        }
    }

    /** GitHub가 실제 파일을 두는 곳으로 넘기는 주소만 따라감 */
    static boolean isAllowedRedirect(URL u) {
        String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
        return isHttps(u) && ("github.com".equals(host) || host.endsWith(".githubusercontent.com"));
    }

    private static boolean isHttps(URL u) {
        return "https".equals(u.getProtocol()) && u.getUserInfo() == null && (u.getPort() == -1 || u.getPort() == 443);
    }

    static boolean isSha256(String s) {
        return s != null && s.matches("[0-9a-f]{64}");
    }

    private static File dir(Context context) {
        return new File(context.getCacheDir(), "update");
    }

    /** 확인이 끝난 APK. 이미 받아 둔 파일이면 다시 받지 않음 (확인 창을 닫았다가 다시 누른 경우) */
    static File fetchVerified(Context context, String url, String sha256, long size, Progress progress) throws IOException {
        File dir = dir(context);
        File apk = new File(dir, sha256 + ".apk");
        if (apk.isFile() && sha256.equals(sha256Of(apk))) return apk;
        clearFiles(context);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot create dir");
        File part = new File(dir, sha256 + ".part");
        download(new URL(url), part, size, progress);
        if (!sha256.equals(sha256Of(part))) {
            part.delete();
            throw new IOException("sha256 mismatch");
        }
        if (!part.renameTo(apk)) throw new IOException("cannot rename");
        return apk;
    }

    private static void download(URL url, File out, long size, Progress progress) throws IOException {
        URL current = url;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            HttpURLConnection conn = open(current, "application/octet-stream");
            try {
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String location = conn.getHeaderField("Location");
                    if (location == null) throw new IOException("HTTP " + code);
                    URL next = new URL(current, location);
                    if (!isAllowedRedirect(next)) throw new IOException("blocked redirect");
                    current = next;
                    continue;
                }
                if (code != 200) throw new IOException("HTTP " + code);
                long received = 0;
                byte[] buf = new byte[16384];
                try (InputStream in = conn.getInputStream(); OutputStream os = new FileOutputStream(out)) {
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        received += n;
                        if (received > size) throw new IOException("larger than expected");
                        os.write(buf, 0, n);
                        progress.onBytes(received, size);
                    }
                }
                if (received != size) throw new IOException("incomplete download");
                return;
            } finally {
                conn.disconnect();
            }
        }
        throw new IOException("too many redirects");
    }

    private static HttpURLConnection open(URL url, String accept) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(20000);
        conn.setRequestProperty("User-Agent", USER_AGENT);
        conn.setRequestProperty("Accept", accept);
        return conn;
    }

    static String sha256Of(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            StringBuilder sb = new StringBuilder();
            for (byte b : md.digest()) sb.append(String.format(Locale.ROOT, "%02x", b));
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
    }

    static void clearFiles(Context context) {
        File[] files = dir(context).listFiles();
        if (files != null) for (File f : files) f.delete();
    }

    // ---------- 설치 ----------

    static boolean canInstall(Context context) {
        return context.getPackageManager().canRequestPackageInstalls();
    }

    /** 이 앱의 더 높은 버전인지 (서명은 설치할 때 시스템이 확인) */
    static boolean isNewerBuild(Context context, File apk) throws IOException {
        PackageManager pm = context.getPackageManager();
        PackageInfo next = pm.getPackageArchiveInfo(apk.getPath(), 0);
        if (next == null || !context.getPackageName().equals(next.packageName)) return false;
        try {
            PackageInfo now = pm.getPackageInfo(context.getPackageName(), 0);
            return PackageInfoCompat.getLongVersionCode(next) > PackageInfoCompat.getLongVersionCode(now);
        } catch (PackageManager.NameNotFoundException e) {
            throw new IOException(e);
        }
    }

    /** 시스템 설치기에 넘김. 결과는 UpdateInstallReceiver → listener */
    static void install(Context context, File apk, String version, Listener onStatus) throws IOException {
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        cancelInstall(context);

        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        params.setSize(apk.length());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            params.setPackageSource(PackageInstaller.PACKAGE_SOURCE_OTHER);
        }
        int id = installer.createSession(params);
        boolean committed = false;
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("app.apk", 0, apk.length())) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                session.fsync(out);
            }
            // 시스템이 결과를 덧붙이므로 바꿀 수 있는 PendingIntent여야 함. 받는 곳을 이 앱의 비공개 리시버로 못 박음
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent result = PendingIntent.getBroadcast(context, id, new Intent(context, UpdateInstallReceiver.class), flags);
            synchronized (AppUpdater.class) {
                currentSession = id;
                listener = onStatus;
            }
            // 확인 창 없이 설치되면 바로 앱이 닫히므로 먼저 남겨 둠
            prefs(context).edit().putString(PREF_INSTALLING_VERSION, version).commit();
            session.commit(result.getIntentSender());
            committed = true;
        } finally {
            if (!committed) cancelInstall(context);
        }
    }

    /** 확인 창에서 답하지 않은 이전 설치를 정리 */
    static void cancelInstall(Context context) {
        synchronized (AppUpdater.class) {
            currentSession = -1;
            listener = null;
        }
        prefs(context).edit().remove(PREF_INSTALLING_VERSION).apply();
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        for (PackageInstaller.SessionInfo s : installer.getMySessions()) abandon(installer, s.getSessionId());
    }

    private static void abandon(PackageInstaller installer, int id) {
        try {
            installer.abandonSession(id);
        } catch (RuntimeException ignored) {
            // 이미 끝난 세션
        }
    }

    /** 화면이 없어짐: 진행 중인 설치는 그대로 두고 결과만 받지 않음 (끝나면 onPackageReplaced가 알림) */
    static synchronized void detach(Listener gone) {
        if (listener == gone) listener = null;
    }

    /** UpdateInstallReceiver가 부름 */
    static void onStatus(Context context, int sessionId, int status, String message, Intent confirm) {
        Listener target;
        synchronized (AppUpdater.class) {
            if (sessionId != currentSession) return;
            target = listener;
            if (status != PackageInstaller.STATUS_PENDING_USER_ACTION) {
                currentSession = -1;
                listener = null;
            }
        }
        DebugLog.log(context, "update", "install status " + status);
        if (status != PackageInstaller.STATUS_PENDING_USER_ACTION && status != PackageInstaller.STATUS_SUCCESS) {
            prefs(context).edit().remove(PREF_INSTALLING_VERSION).apply();
        }
        if (target != null) target.onInstallStatus(status, message, confirm);
    }

    /** 새 버전이 설치된 뒤(MY_PACKAGE_REPLACED): 받은 파일을 지우고, 앱 안에서 시작한 업데이트면 다시 열 수 있게 알림 */
    static void onPackageReplaced(Context context) {
        clearFiles(context);
        SharedPreferences p = prefs(context);
        String installing = p.getString(PREF_INSTALLING_VERSION, null);
        android.app.NotificationManager nm = context.getSystemService(android.app.NotificationManager.class);
        if (nm != null) nm.cancel(NOTIFICATION_ID); // "새 버전이 나왔어요"가 남아 있으면 지움
        if (installing == null) return;
        p.edit().remove(PREF_INSTALLING_VERSION).apply();
        if (!installing.equals(currentVersion(context))) return;
        post(context, "업데이트했어요", "v" + installing + " · 눌러서 앱을 다시 열어 주세요.", "home");
    }

    // ---------- 앱이 꺼져 있을 때 새 버전 알림 ----------

    /** 백그라운드 확인 때 12시간에 한 번. 같은 버전은 한 번만 알림. 보내는 정보 없음 */
    static void checkInBackground(Context context) {
        // 알림을 못 띄우면 '알린 버전'으로 남기지 않게 확인도 하지 않음
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return;
        SharedPreferences p = prefs(context);
        long now = System.currentTimeMillis();
        long last = p.getLong(PREF_CHECKED_AT, 0L);
        if (last <= now && now - last < CHECK_INTERVAL_MS) return;
        // 실패해도 12시간 뒤에 (학교 Wi-Fi처럼 여럿이 한 주소를 쓰면 GitHub 횟수 제한에 걸릴 수 있음)
        p.edit().putLong(PREF_CHECKED_AT, now).apply();
        try {
            String latest = latestVersion(new JSONObject(getJson(LATEST_API)));
            String current = currentVersion(context);
            DebugLog.log(context, "update", "latest " + latest + ", current " + current);
            if (latest == null || compareVersions(latest, current) <= 0 || latest.equals(p.getString(PREF_NOTIFIED_VERSION, null))) return;
            p.edit().putString(PREF_NOTIFIED_VERSION, latest).apply();
            post(context, "새 버전이 나왔어요", "v" + latest + " · 눌러서 업데이트하세요.", OPEN_TARGET);
        } catch (IOException | JSONException | RuntimeException e) {
            DebugLog.log(context, "update", "check failed: " + e.getClass().getSimpleName());
        }
    }

    /** 릴리스 정보에서 버전 (초안·시험판·APK가 없는 릴리스는 null) */
    static String latestVersion(JSONObject release) {
        if (release.optBoolean("draft") || release.optBoolean("prerelease")) return null;
        String tag = release.optString("tag_name", "").trim();
        org.json.JSONArray assets = release.optJSONArray("assets");
        if (!tag.matches("[vV]?\\d+(\\.\\d+)*") || assets == null) return null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.optJSONObject(i);
            if (a != null && a.optString("name").endsWith(".apk") && "uploaded".equals(a.optString("state")) && a.optLong("size") > 0) return tag.replaceFirst("^[vV]", "");
        }
        return null;
    }

    /** updateCheck.ts의 compareVersions와 같은 규칙 (a가 크면 양수) */
    static int compareVersions(String a, String b) {
        String[] pa = a.split("[.-]");
        String[] pb = b.split("[.-]");
        for (int i = 0; i < Math.max(pa.length, pb.length); i++) {
            int d = Integer.compare(number(pa, i), number(pb, i));
            if (d != 0) return d;
        }
        return 0;
    }

    private static int number(String[] parts, int i) {
        try {
            return i < parts.length ? Integer.parseInt(parts[i]) : 0;
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static String currentVersion(Context context) {
        try {
            return String.valueOf(context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName);
        } catch (PackageManager.NameNotFoundException e) {
            return "";
        }
    }

    private static String getJson(String url) throws IOException {
        HttpURLConnection conn = open(new URL(url), "application/vnd.github+json");
        try {
            int code = conn.getResponseCode();
            if (code != 200) throw new IOException("HTTP " + code);
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            try (InputStream in = conn.getInputStream()) {
                byte[] chunk = new byte[8192];
                int n;
                while ((n = in.read(chunk)) > 0) {
                    buf.write(chunk, 0, n);
                    if (buf.size() > MAX_JSON_BYTES) throw new IOException("response too large");
                }
            }
            return new String(buf.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            conn.disconnect();
        }
    }

    private static void post(Context context, String title, String body, String target) {
        DeadlineReminders.post(context, CHANNEL_ID, CHANNEL_NAME, "새 버전 안내와 업데이트 결과", NOTIFICATION_ID, title, body, target, null);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(BackgroundSyncWorker.PREFS_NAME, Context.MODE_PRIVATE);
    }
}
