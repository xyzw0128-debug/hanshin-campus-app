package kr.ac.hs.lmsnotifier;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * 백그라운드 워커용 LMS 세션 쿠키(JSESSIONID)의 Android KeyStore AES-256-GCM 암호화 저장소 (L-2).
 * - 저장 형식: "enc:v1:" + Base64(IV[12] || Ciphertext+Tag[16])
 * - v1.x가 남긴 평문 쿠키는 최초 읽기 시 복호화 없이 반환하고 즉시 암호화 형식으로 재저장(무중단 이전).
 */
final class SessionCookieStore {
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "hs_lms_session_cookie_v1";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    static final String PREFIX_V1 = "enc:v1:";

    private SessionCookieStore() {}

    static void save(SharedPreferences prefs, String cookie) {
        if (prefs == null) return;
        if (cookie == null || cookie.isEmpty()) {
            prefs.edit().remove(BackgroundSyncWorker.PREF_SESSION_COOKIE).apply();
            return;
        }
        try {
            SecretKey key = getOrCreateKey();
            String encrypted = encryptWithKey(key, cookie);
            prefs.edit().putString(BackgroundSyncWorker.PREF_SESSION_COOKIE, encrypted).apply();
        } catch (Exception e) {
            // KeyStore 생성·암호화 실패 시 평문으로 내리지 않고 저장을 생략(다음 앱 실행 시 재인증)
            prefs.edit().remove(BackgroundSyncWorker.PREF_SESSION_COOKIE).apply();
        }
    }

    static String read(SharedPreferences prefs) {
        if (prefs == null) return null;
        String stored = prefs.getString(BackgroundSyncWorker.PREF_SESSION_COOKIE, null);
        if (stored == null || stored.isEmpty()) return null;

        if (!stored.startsWith(PREFIX_V1)) {
            // 레거시 평문 쿠키(v1.x) 호환: 유효한 세션이면 즉시 암호화 저장으로 이전
            if (stored.contains("JSESSIONID")) {
                save(prefs, stored);
                return stored;
            }
            return null;
        }

        try {
            SecretKey key = getExistingKey();
            if (key == null) return null;
            return decryptWithKey(key, stored);
        } catch (Exception e) {
            return null;
        }
    }

    static String encryptWithKey(SecretKey key, String plaintext) throws Exception {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != IV_BYTES) {
            throw new IllegalStateException("Unexpected GCM IV length");
        }
        byte[] ciphertext = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[iv.length + ciphertext.length];
        System.arraycopy(iv, 0, combined, 0, iv.length);
        System.arraycopy(ciphertext, 0, combined, iv.length, ciphertext.length);
        return PREFIX_V1 + Base64.getEncoder().encodeToString(combined);
    }

    static String decryptWithKey(SecretKey key, String encoded) throws Exception {
        if (encoded == null || !encoded.startsWith(PREFIX_V1)) return null;
        byte[] combined = Base64.getDecoder().decode(encoded.substring(PREFIX_V1.length()));
        if (combined.length <= IV_BYTES + 16) return null;
        byte[] iv = new byte[IV_BYTES];
        byte[] ciphertext = new byte[combined.length - IV_BYTES];
        System.arraycopy(combined, 0, iv, 0, IV_BYTES);
        System.arraycopy(combined, IV_BYTES, ciphertext, 0, ciphertext.length);
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
        byte[] plain = cipher.doFinal(ciphertext);
        return new String(plain, StandardCharsets.UTF_8);
    }

    private static SecretKey getExistingKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        KeyStore.Entry entry = ks.getEntry(KEY_ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        }
        return null;
    }

    private static synchronized SecretKey getOrCreateKey() throws Exception {
        SecretKey existing = getExistingKey();
        if (existing != null) return existing;
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build();
        kg.init(spec);
        return kg.generateKey();
    }
}
