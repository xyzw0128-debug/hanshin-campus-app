package kr.ac.hs.lmsnotifier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.net.URL;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import org.junit.Test;

/** Carbon High 보안 리뷰 수정 항목(M-3, L-2, L-3) 네이티브 단위 회귀 테스트 */
public class SecurityHardeningTest {

    @Test
    public void sessionCookieAesGcmRoundTripAndTamperRejection() throws Exception {
        KeyGenerator kg = KeyGenerator.getInstance("AES");
        kg.init(256);
        SecretKey key = kg.generateKey();

        String plain = "JSESSIONID=ABCDEF123456; WMONID=XYZ789";
        String enc1 = SessionCookieStore.encryptWithKey(key, plain);
        String enc2 = SessionCookieStore.encryptWithKey(key, plain);

        assertTrue(enc1.startsWith(SessionCookieStore.PREFIX_V1));
        assertFalse(enc1.contains("ABCDEF123456"));
        assertNotEquals("fresh IV per encryption", enc1, enc2);
        assertEquals(plain, SessionCookieStore.decryptWithKey(key, enc1));
        assertEquals(plain, SessionCookieStore.decryptWithKey(key, enc2));
        assertNull(SessionCookieStore.decryptWithKey(key, "JSESSIONID=plain"));

        // 암호문 끝 1바이트 변조 시 AEAD 태그 검증 실패
        char last = enc1.charAt(enc1.length() - 1);
        String tampered = enc1.substring(0, enc1.length() - 1) + (last == 'A' ? 'B' : 'A');
        boolean threw = false;
        try {
            SessionCookieStore.decryptWithKey(key, tampered);
        } catch (Exception e) {
            threw = true;
        }
        assertTrue("tampered ciphertext must fail authentication", threw);
    }

    @Test
    public void debugLogRedactsSensitiveFields() {
        String out = DebugLog.redact("JSESSIONID=SECRET_SESS password=my_pw studentNo=20260001 Cookie=ABC");
        assertFalse(out.contains("SECRET_SESS"));
        assertFalse(out.contains("my_pw"));
        assertFalse(out.contains("20260001"));
        assertFalse(out.contains("=ABC"));
        assertTrue(out.contains("JSESSIONID=***"));
    }

    @Test
    public void schoolNoticeCheckerValidatesSegmentsAndRedirects() throws Exception {
        assertTrue(SchoolNoticeChecker.isSafeSegment("kor"));
        assertTrue(SchoolNoticeChecker.isSafeSegment("default_notice"));
        assertTrue(SchoolNoticeChecker.isSafeSegment("274"));
        assertFalse(SchoolNoticeChecker.isSafeSegment("../admin"));
        assertFalse(SchoolNoticeChecker.isSafeSegment("kor/../../x"));
        assertFalse(SchoolNoticeChecker.isSafeSegment("274?foo=1"));
        assertFalse(SchoolNoticeChecker.isSafeSegment(""));

        assertTrue(SchoolNoticeChecker.isAllowedRedirectUrl(new URL("https://www.hs.ac.kr/bbs/kor/24/artclList.do")));
        assertTrue(SchoolNoticeChecker.isAllowedRedirectUrl(new URL("https://hslib.hs.ac.kr/sb/default_notice_list.mir")));
        assertFalse(SchoolNoticeChecker.isAllowedRedirectUrl(new URL("http://www.hs.ac.kr/bbs/kor/24/artclList.do")));
        assertFalse(SchoolNoticeChecker.isAllowedRedirectUrl(new URL("https://evil.example.com/phish")));
    }

    @Test
    public void nativeAppLauncherAllowlistsCampusPackages() {
        assertTrue(NativeAppLauncherPlugin.isAllowedPackage("kr.ac.hanshin.attendance"));
        assertTrue(NativeAppLauncherPlugin.isAllowedPackage("liberty.hslib"));
        assertFalse(NativeAppLauncherPlugin.isAllowedPackage("com.evil.app"));
        assertFalse(NativeAppLauncherPlugin.isAllowedPackage("kr.ac.hanshin.attendance&referrer=x"));
        assertFalse(NativeAppLauncherPlugin.isAllowedPackage(""));
        assertFalse(NativeAppLauncherPlugin.isAllowedPackage(null));
    }
}
