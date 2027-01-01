package kr.ac.hs.lmsnotifier;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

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
public class AppUpdatePlugin extends Plugin implements AppUpdater.Listener {
    private static final String STATE_EVENT = "updateState";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    /** 답을 기다리는 호출과, 내려받는 중인지 (둘 다 synchronized) */
    private PluginCall pending;
    private boolean downloading;

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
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
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, pkg));
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject("설정 화면을 열 수 없습니다.");
        }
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
        synchronized (this) {
            if (downloading) {
                call.reject("이미 업데이트를 받고 있습니다.");
                return;
            }
            finish("cancelled"); // 확인 창을 닫지 않고 다시 누름: 이전 호출을 끝내고 새로 시작
            downloading = true;
            pending = call;
        }
        executor.execute(() -> run(url, sha256, size, version));
    }

    private void run(String url, String sha256, long size, String version) {
        File apk = null;
        String error = null;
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
            error = "network";
        }
        synchronized (this) {
            downloading = false;
        }
        if (apk != null) {
            try {
                if (!AppUpdater.isNewerBuild(getContext(), apk)) {
                    log("not a newer build of this app");
                    error = "failed";
                } else {
                    emit("install", 100);
                    AppUpdater.install(getContext(), apk, version, this);
                }
            } catch (IOException | RuntimeException e) {
                log("install failed: " + e.getMessage());
                error = "failed";
            }
        }
        if (error != null) finish(error);
    }

    @Override
    public void onInstallStatus(int status, String message, Intent confirm) {
        switch (status) {
            case PackageInstaller.STATUS_PENDING_USER_ACTION:
                emit("confirm", 100);
                if (confirm == null || getActivity() == null) return;
                try {
                    getActivity().startActivity(confirm);
                } catch (ActivityNotFoundException | SecurityException e) {
                    log("cannot open confirm: " + e.getClass().getSimpleName());
                    finish("failed");
                }
                return;
            case PackageInstaller.STATUS_SUCCESS:
                finish("installed");
                return;
            case PackageInstaller.STATUS_FAILURE_ABORTED:
                finish("cancelled");
                return;
            case PackageInstaller.STATUS_FAILURE_BLOCKED:
                finish("blocked");
                return;
            case PackageInstaller.STATUS_FAILURE_CONFLICT:
            case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
                finish("conflict");
                return;
            case PackageInstaller.STATUS_FAILURE_STORAGE:
                finish("storage");
                return;
            default:
                log("install failure " + status + ": " + message);
                finish("failed");
        }
    }

    private synchronized void finish(String status) {
        PluginCall call = pending;
        pending = null;
        if (call != null) resolve(call, status);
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
