package kr.ac.hs.lmsnotifier;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import java.util.Arrays;

/**
 * 앱 아이콘을 길게 눌러 나오는 런처 바로가기 (res/xml/shortcuts.xml, docs/archive/v2-ui/ia-redesign.md 2.1·4.2).
 * 화면 없이 바로 다른 곳으로 보내고 끝난다.
 *   - attendance: 전자출결 앱을 실행 (이 앱은 열지 않음). 없으면 스토어
 *   - deadlines: 이 앱의 할 일 탭 (알림을 눌러 연 것과 같은 경로, open target "todo:all")
 */
public class ShortcutActivity extends Activity {
    static final String ACTION_ATTENDANCE = "kr.ac.hs.lmsnotifier.shortcut.ATTENDANCE";
    static final String ACTION_DEADLINES = "kr.ac.hs.lmsnotifier.shortcut.DEADLINES";

    /** 전자출결 앱 패키지 (src/utils/campusLauncher.ts의 CAMPUS_APPS.attendance와 같은 순서) */
    static final String[] ATTENDANCE_PACKAGES = {
        "kr.ac.hanshin.attendance",
        "kr.ac.hanshin.ucheck",
        "kr.ac.hs.ucheck",
        "com.libeka.attendance.ucheckplusstud_hanshin",
        "com.icerti.certuniv.hanshin",
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String action = getIntent() != null ? getIntent().getAction() : null;
        DebugLog.log(this, "shortcut", String.valueOf(action));
        try {
            if (ACTION_ATTENDANCE.equals(action)) {
                NativeAppLauncherPlugin.launchOrOpenStore(this, Arrays.asList(ATTENDANCE_PACKAGES));
            } else {
                startActivity(MainActivity.openIntent(this, ACTION_DEADLINES.equals(action) ? "todo:all" : null, null));
            }
        } catch (Exception e) {
            DebugLog.log(this, "shortcut", "failed: " + e.getMessage());
        }
        finish();
    }
}
