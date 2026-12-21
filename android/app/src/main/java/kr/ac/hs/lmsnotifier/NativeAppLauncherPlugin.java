package kr.ac.hs.lmsnotifier;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONException;

@CapacitorPlugin(name = "NativeAppLauncher")
public class NativeAppLauncherPlugin extends Plugin {
    private static final Pattern PACKAGE_NAME_PATTERN =
            Pattern.compile("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+$");

    /** 캠퍼스 공식 앱 허용 패키지 화이트리스트 (campusLauncher.ts CAMPUS_APPS와 동기화 · L-3) */
    private static final Set<String> ALLOWED_PACKAGES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "kr.ac.hanshin.attendance",
            "kr.ac.hanshin.ucheck",
            "kr.ac.hs.ucheck",
            "com.libeka.attendance.ucheckplusstud_hanshin",
            "com.icerti.certuniv.hanshin",
            "kr.ac.hanshin.sugang",
            "kr.ac.hs.sugang",
            "com.hs.sugang",
            "kr.co.swit.hsuv",
            "liberty.hslib"
    )));

    static boolean isAllowedPackage(String pkg) {
        return pkg != null && PACKAGE_NAME_PATTERN.matcher(pkg).matches() && ALLOWED_PACKAGES.contains(pkg);
    }

    @PluginMethod
    public void launchApp(PluginCall call) {
        String primaryPackage = call.getString("packageName");
        JSArray fallbackArray = call.getArray("fallbackPackages");

        List<String> candidates = new ArrayList<>();
        if (primaryPackage != null) {
            String trimmed = primaryPackage.trim();
            if (isAllowedPackage(trimmed)) {
                candidates.add(trimmed);
            }
        }

        if (fallbackArray != null) {
            for (int i = 0; i < fallbackArray.length(); i++) {
                try {
                    String pkg = fallbackArray.getString(i);
                    if (pkg != null) {
                        String trimmed = pkg.trim();
                        if (isAllowedPackage(trimmed) && !candidates.contains(trimmed)) {
                            candidates.add(trimmed);
                        }
                    }
                } catch (JSONException ignored) {
                }
            }
        }

        if (candidates.isEmpty()) {
            call.reject("allowed packageName is required");
            return;
        }

        Context context = getActivity() != null ? getActivity() : getContext();
        try {
            String[] result = launchOrOpenStore(context, candidates);
            JSObject ret = new JSObject();
            ret.put("status", result[0]);
            ret.put("package", result[1]);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("Failed to launch app or store: " + ex.getMessage());
        }
    }

    /**
     * 후보 패키지 중 설치된 앱을 실행하고, 하나도 없으면 첫 번째 패키지의 스토어 페이지를 연다.
     * 런처 바로가기(ShortcutActivity)도 함께 씀. 돌려주는 값: {"launched" | "market_opened", 패키지}
     */
    static String[] launchOrOpenStore(Context context, List<String> candidates) {
        PackageManager pm = context.getPackageManager();
        // 1. 후보 패키지 목록을 순차적으로 탐색하여 설치된 앱 실행
        for (String pkg : candidates) {
            Intent launchIntent = pm.getLaunchIntentForPackage(pkg);
            if (launchIntent == null) {
                try {
                    pm.getPackageInfo(pkg, 0);
                    launchIntent = new Intent(Intent.ACTION_MAIN);
                    launchIntent.addCategory(Intent.CATEGORY_LAUNCHER);
                    launchIntent.setPackage(pkg);
                } catch (PackageManager.NameNotFoundException ignored) {
                    launchIntent = null;
                }
            }
            if (launchIntent != null) {
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
                try {
                    context.startActivity(launchIntent);
                    return new String[] { "launched", pkg };
                } catch (Exception e) {
                    // 설치됐지만 꺼져 있거나 실행 화면이 없는 앱: 다음 후보, 없으면 스토어로
                }
            }
        }

        // 2. 미설치 시 기본 대표 패키지로 구글 플레이스토어 안내 (Uri.encode 적용 · L-3)
        String targetPkg = candidates.get(0);
        String encodedPkg = Uri.encode(targetPkg);
        try {
            Intent marketIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + encodedPkg));
            marketIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(marketIntent);
        } catch (Exception e) {
            Intent webIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + encodedPkg));
            webIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(webIntent);
        }
        return new String[] { "market_opened", targetPkg };
    }
}
