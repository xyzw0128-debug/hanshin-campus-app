package kr.ac.hs.lmsnotifier;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** 시스템 설치기가 앱 업데이트 결과를 알려 주는 곳 (AppUpdater.install) */
public class UpdateInstallReceiver extends BroadcastReceiver {
    @Override
    @SuppressWarnings("deprecation") // 형을 지정하는 getParcelableExtra는 Android 13부터
    public void onReceive(Context context, Intent intent) {
        AppUpdater.onStatus(context,
                intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1),
                intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE),
                intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE),
                intent.getParcelableExtra(Intent.EXTRA_INTENT));
    }
}
