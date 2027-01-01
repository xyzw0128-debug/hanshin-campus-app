package kr.ac.hs.lmsnotifier;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.lifecycle.Lifecycle;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 앱 안 업데이트의 화면 쪽 연결 (src/services/appUpdate.ts).
 * install()은 끝났을 때 한 번 답한다: permission(설치 허용 필요) · cancelled · blocked · conflict · storage · network · failed.
 * 성공하면 시스템이 앱을 닫으므로 답하지 못할 수 있다. 도중 상태는 updateState 이벤트로: download(percent) · install · confirm
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private static final String STATE_EVENT = "updateState";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    /** 지금 시도. 다시 누르면 새 시도로 바뀌고, 이전 시도에 늦게 온 결과는 버림 */
    private Attempt current;
    /** 내려받기부터 설치기에 넘기기까지 (그동안은 다시 시작할 수 없음) */
    private boolean working;
    /** 화면이 가려져 있을 때 온 확인 창. Android 10부터 백그라운드에서 연 화면은 말없이 버려지므로 돌아오면 엶 */
    private Intent waitingConfirm;

    private final class Attempt implements AppUpdater.Listener {
        final PluginCall call;

        Attempt(PluginCall call) {
            this.call = call;
        }

        @Override
        public void onInstallStatus(int status, String message, Intent confirm) {
            switch (status) {
                case PackageInstaller.STATUS_PENDING_USER_ACTION:
                    openConfirm(this, confirm);
                    return;
                case PackageInstaller.STATUS_SUCCESS:
                    finish(this, "installed");
                    return;
                case PackageInstaller.STATUS_FAILURE_ABORTED:
                    finish(this, "cancelled");
                    return;
                case PackageInstaller.STATUS_FAILURE_BLOCKED:
                    finish(this, "blocked");
                    return;
                case PackageInstaller.STATUS_FAILURE_CONFLICT:
                case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
                    finish(this, "conflict");
                    return;
                case PackageInstaller.STATUS_FAILURE_STORAGE:
                    finish(this, "storage");
                    return;
                default:
                    log("install failure " + status + ": " + message);
                    finish(this, "failed");
            }
        }
    }

    @Override
    protected void handleOnResume() {
        Intent confirm;
        Attempt attempt;
        synchronized (this) {
            confirm = waitingConfirm;
            attempt = current;
            waitingConfirm = null;
        }
        if (confirm != null && attempt != null) openConfirm(attempt, confirm);
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        synchronized (this) {
            if (current != null) AppUpdater.detach(current);
            current = null;
        }
    }

    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("allowed", AppUpdater.canInstall(getContext()));
        call.resolve(ret);
    }

    /** 이 앱의 "출처를 알 수 없는 앱 설치" 허용 화면 */
    @PluginMethod
    public void openInstallPermission(PluginCall call) {
        Uri pkg = Uri.parse("package:" + getContext().getPackageName());
        if (open(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, pkg))) call.resolve();
        else call.reject("설정 화면을 열 수 없습니다.");
    }

    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url", "");
        String sha256 = call.getString("sha256", "");
        String version = call.getString("version", "");
        long size = call.getData().optLong("size", 0L);
        if (!AppUpdater.isReleaseApkUrl(url) || !AppUpdater.isSha256(sha256) || size <= 0 || size > AppUpdater.MAX_APK_BYTES) {
            call.reject("업데이트 파일 정보가 올바르지 않습니다.");
            return;
        }
        if (!AppUpdater.canInstall(getContext())) {
            resolve(call, "permission");
            return;
        }
        Attempt attempt = new Attempt(call);
        Attempt previous;
        synchronized (this) {
            if (working) {
                call.reject("이미 업데이트를 받고 있습니다.");
                return;
            }
            working = true;
            previous = current;
            current = attempt;
            waitingConfirm = null;
        }
        if (previous != null) resolve(previous.call, "cancelled"); // 확인 창에 답하지 않고 다시 누름
        executor.execute(() -> {
            String error;
            try {
                error = run(attempt, url, sha256, size, version);
            } finally {
                synchronized (this) {
                    working = false;
                }
            }
            if (error != null) finish(attempt, error);
        });
    }

    /** 받아서 설치기에 넘김. 넘겼으면 null, 못 했으면 이유 */
    private String run(Attempt attempt, String url, String sha256, long size, String version) {
        File apk;
        try {
            int[] shown = {-1};
            apk = AppUpdater.fetchVerified(getContext(), url, sha256, size, (received, total) -> {
                int percent = (int) (received * 100 / total);
                if (percent != shown[0]) {
                    shown[0] = percent;
                    emit("download", percent);
                }
            });
        } catch (IOException | RuntimeException e) {
            log("download failed: " + e.getMessage());
            return "network";
        }
        try {
            if (!AppUpdater.isNewerBuild(getContext(), apk)) {
                log("not a newer build of this app");
                return "failed";
            }
            emit("install", 100);
            AppUpdater.install(getContext(), apk, version, attempt);
            return null;
        } catch (IOException | RuntimeException e) {
            log("install failed: " + e.getMessage());
            return "failed";
        }
    }

    /** 시스템 확인 창 (메인 스레드) */
    private void openConfirm(Attempt attempt, Intent confirm) {
        synchronized (this) {
            if (attempt != current) return;
            if (confirm != null && !isVisible()) {
                waitingConfirm = confirm;
                return;
            }
        }
        if (confirm != null && open(confirm)) emit("confirm", 100);
        else finish(attempt, "failed");
    }

    private boolean isVisible() {
        return getActivity() != null && getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
    }

    private boolean open(Intent intent) {
        Activity activity = getActivity();
        if (activity == null) return false;
        try {
            activity.startActivity(intent);
            return true;
        } catch (RuntimeException e) { // 화면이 없거나 막힌 기기
            log("cannot open " + intent.getAction() + ": " + e.getClass().getSimpleName());
            return false;
        }
    }

    private void finish(Attempt attempt, String status) {
        synchronized (this) {
            if (attempt != current) return;
            current = null;
            waitingConfirm = null;
        }
        resolve(attempt.call, status);
    }

    private static void resolve(PluginCall call, String status) {
        JSObject ret = new JSObject();
        ret.put("status", status);
        ret.put("manufacturer", Build.MANUFACTURER == null ? "" : Build.MANUFACTURER);
        call.resolve(ret);
    }

    private void emit(String phase, int percent) {
        JSObject e = new JSObject();
        e.put("phase", phase);
        e.put("percent", percent);
        notifyListeners(STATE_EVENT, e);
    }

    private void log(String message) {
        DebugLog.log(getContext(), "update", message);
    }
}
