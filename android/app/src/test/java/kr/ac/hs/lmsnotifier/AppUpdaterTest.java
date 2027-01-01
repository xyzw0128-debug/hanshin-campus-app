package kr.ac.hs.lmsnotifier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.io.File;
import java.io.FileOutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class AppUpdaterTest {
    private static final String APK = "https://github.com/" + AppUpdater.REPO + "/releases/download/v2.1.0/lms-notifier-v2.1.0.apk";

    @Test
    public void onlyThisRepositorysReleaseApk() {
        assertTrue(AppUpdater.isReleaseApkUrl(APK));
        assertFalse(AppUpdater.isReleaseApkUrl(APK.replace("https:", "http:")));
        assertFalse(AppUpdater.isReleaseApkUrl(APK.replace(AppUpdater.REPO, "someone/else")));
        assertFalse(AppUpdater.isReleaseApkUrl(APK.replace("github.com", "github.com.example.com")));
        assertFalse(AppUpdater.isReleaseApkUrl(APK.replace("github.com", "github.com@example.com")));
        assertFalse(AppUpdater.isReleaseApkUrl(APK.replace("v2.1.0/", "../../../../someone/else/")));
        assertFalse(AppUpdater.isReleaseApkUrl(APK.replace(".apk", ".zip")));
        assertFalse(AppUpdater.isReleaseApkUrl(""));
        assertFalse(AppUpdater.isReleaseApkUrl(null));
    }

    @Test
    public void followsOnlyGithubRedirects() throws Exception {
        assertTrue(AppUpdater.isAllowedRedirect(new URL("https://release-assets.githubusercontent.com/github-production-release-asset/1?sig=x")));
        assertTrue(AppUpdater.isAllowedRedirect(new URL(APK)));
        assertFalse(AppUpdater.isAllowedRedirect(new URL("http://release-assets.githubusercontent.com/1")));
        assertFalse(AppUpdater.isAllowedRedirect(new URL("https://githubusercontent.com.example.com/1")));
        assertFalse(AppUpdater.isAllowedRedirect(new URL("https://evilgithubusercontent.com/1")));
        assertFalse(AppUpdater.isAllowedRedirect(new URL("https://release-assets.githubusercontent.com:8443/1")));
    }

    @Test
    public void latestVersionNeedsAnApk() throws Exception {
        JSONObject apk = new JSONObject().put("name", "lms-notifier-v2.1.0.apk").put("state", "uploaded").put("size", 2767703);
        JSONObject release = new JSONObject().put("tag_name", "v2.1.0").put("assets", new JSONArray().put(apk));
        assertEquals("2.1.0", AppUpdater.latestVersion(release));
        assertNull(AppUpdater.latestVersion(new JSONObject(release.toString()).put("prerelease", true)));
        assertNull(AppUpdater.latestVersion(new JSONObject(release.toString()).put("draft", true)));
        assertNull(AppUpdater.latestVersion(new JSONObject(release.toString()).put("assets", new JSONArray())));
        assertNull(AppUpdater.latestVersion(new JSONObject(release.toString()).put("tag_name", "nightly")));
        assertNull(AppUpdater.latestVersion(new JSONObject()));
        // 아직 올리는 중인 파일
        JSONObject uploading = new JSONObject(apk.toString()).put("state", "starter").put("size", 0);
        assertNull(AppUpdater.latestVersion(new JSONObject(release.toString()).put("assets", new JSONArray().put(uploading))));
    }

    @Test
    public void comparesVersionsAsNumbers() {
        assertTrue(AppUpdater.compareVersions("2.1.0", "2.0.1") > 0);
        assertTrue(AppUpdater.compareVersions("2.10.0", "2.9.9") > 0);
        assertEquals(0, AppUpdater.compareVersions("2.1", "2.1.0"));
        assertTrue(AppUpdater.compareVersions("2.0.1", "2.1.0") < 0);
    }

    @Test
    public void hashesFiles() throws Exception {
        File f = File.createTempFile("update", ".apk");
        try (FileOutputStream os = new FileOutputStream(f)) {
            os.write("abc".getBytes(StandardCharsets.UTF_8));
        }
        String hash = AppUpdater.sha256Of(f);
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", hash);
        assertTrue(AppUpdater.isSha256(hash));
        assertFalse(AppUpdater.isSha256(hash.toUpperCase()));
        assertFalse(AppUpdater.isSha256("../" + hash.substring(3)));
        assertTrue(f.delete());
    }
}
