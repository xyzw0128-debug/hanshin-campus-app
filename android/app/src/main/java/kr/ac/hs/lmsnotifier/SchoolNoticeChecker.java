package kr.ac.hs.lmsnotifier;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import kr.ac.hs.lmsnotifier.SchoolNoticeParser.Notice;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 앱이 꺼져 있을 때의 학교 새 글 알림 (BackgroundSyncWorker가 LMS 확인 뒤에 부름, 7단계).
 * 학생이 알림을 켠 출처 중 백그라운드 지원 출처만(D3: 도서관(서울) lib/academic 제외, 나머지 비-K2Web 6개 유지),
 * 앱과 같은 2시간 간격으로, 로그인 없이(쿠키를 직접 넣지 않음) 받는다.
 *
 * 기준 번호는 계정 DB의 lg_school_baseline을 앱과 공유한다:
 * - 워커 기준 번호 = MAX(last_seen_no, worker_notified_no)
 * - 처음 기준을 잡을 때(<= 0)는 알림 없이 worker_notified_no에만 기록(last_seen_no·baseline_no 불변)
 * - 기준 번호가 있고 새 글이 없으면 worker_notified_no를 덮어쓰지 않아 앱 동시 알림 삼킴을 막음
 * - 새 글 알림은 lg_notification_log 선점(INSERT OR IGNORE)에 성공한 글만 보내 앱·워커 중복을 원자적으로 차단
 */
final class SchoolNoticeChecker {
    private SchoolNoticeChecker() {}

    /** 알림을 켠 출처 [{id, name, kind, site, bbs, page}] (앱이 넘김, data/schoolSources.ts 모양) */
    static final String PREF_SOURCES = "school_sources";
    /** 레거시(v1.x 업데이트 직후 앱 미실행 폴백용): 출처별 새 글 기준 번호 {id: number} */
    static final String PREF_SEEN = "school_seen";
    /** 레거시(v1.x 업데이트 직후 앱 미실행 폴백·1회 이전 원본): 워커가 직접 받아 본(알린) 번호 {id: number} */
    static final String PREF_NOTIFIED = "school_notified";
    /** 앱이 마지막 setSchoolAlerts로 넘긴 출처별 기준 번호 {id: number} (DB 행 미기록 직후 워커 시딩 오탐 방지 · L1) */
    static final String PREF_APP_SEEN = "school_app_seen";
    /** 꺼져 있던 출처를 앱 기준 번호 없이 다시 켠 경우 재시딩 대상 id 집합 (옛 글 알림 폭탄 방지 · M1) */
    static final String PREF_RESEED_IDS = "school_reseed_ids";
    static final String PREF_CHECKED_AT = "school_checked_at";

    /** D3: 비-K2Web 7개 출처 중 도서관(서울)만 백그라운드 확인에서 제외 */
    static final String EXCLUDED_SOURCE_ID = "lib/academic";

    /** 앱의 NOTICE_INTERVAL_MS와 같음 */
    static final long INTERVAL_MS = 2 * 60 * 60 * 1000L;
    /** 한 번에 쓰는 시간 상한. 넘으면 남은 출처는 다음 실행에 (워커 실행 제한·LMS 확인과 겹치지 않게) */
    private static final long TIME_BUDGET_MS = 2 * 60 * 1000L;
    /** 응답 크기 상한 (이상한 응답으로 메모리가 모자라지 않게) */
    private static final int MAX_BODY_BYTES = 4 * 1024 * 1024;
    /** 이보다 많으면 알림 하나로 묶음 (useLmsSync.refreshHomepage와 같음) */
    static final int BUNDLE_OVER = 3;
    /** K2Web 목록 줄 수 (homepageScraper.NOTICE_ROWS) */
    private static final int K2_ROWS = 5;
    /** configure(플러그인 스레드)·clearPrefs와 run(워커 스레드)이 같은 기록을 읽고 고치므로 함께 잠금 */
    private static final Object LOCK = new Object();

    private static final String HOMEPAGE = "https://www.hs.ac.kr";
    private static final String HSLIB = "https://hslib.hs.ac.kr";
    private static final String SW = "https://swuniv.hs.ac.kr";
    private static final String JOB = "https://job.hs.ac.kr";
    private static final String HIM = "https://him.hs.ac.kr";
    private static final String USER_AGENT =
            "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
    private static final Pattern CHARSET = Pattern.compile("(?i)charset=\"?([\\w.-]+)");

    /** 단위 테스트용 의존성 주입 인터페이스 */
    interface Fetcher {
        List<Notice> fetch(JSONObject src) throws Exception;
    }

    interface Notifier {
        void notifyNew(List<Notice> fresh, List<String> names);
    }

    /** sourceId가 null이면 계정 활성 여부만, 값이 있으면 계정 활성 + 해당 출처가 여전히 켜져 있는지 확인 */
    interface Guard {
        boolean isStillActive(String sourceId);
    }

    interface Clock {
        long nowMs();
    }

    interface ReseedCallback {
        void onReseeded(String sourceId);
    }

    static final class CheckSummary {
        int checkedSources;
        int ok;
        int failed;
        int seeded;
        int foundCount;
        int notifiedCount;
        boolean cut;
        boolean aborted;
    }

    /** D3: 도서관(서울)(lib/academic)만 제외, K2Web + 나머지 비-K2Web 6개 지원 */
    static boolean isBackgroundSupported(String id, String kind) {
        if (id == null || id.isEmpty() || EXCLUDED_SOURCE_ID.equals(id)) return false;
        if (kind == null) return false;
        switch (kind) {
            case "k2":
            case "hslib":
            case "swNotice":
            case "swProgram":
            case "jobBoard":
            case "jobPosting":
            case "rss":
                return true;
            default:
                return false;
        }
    }

    static boolean isBackgroundSupported(JSONObject src) {
        return src != null && isBackgroundSupported(src.optString("id", ""), src.optString("kind", ""));
    }

    static JSONArray filterSupportedSources(JSONArray sources) {
        JSONArray out = new JSONArray();
        if (sources == null) return out;
        for (int i = 0; i < sources.length(); i++) {
            JSONObject s = sources.optJSONObject(i);
            if (isBackgroundSupported(s)) out.put(s);
        }
        return out;
    }

    /**
     * 이전 출처 목록·재시딩 집합·새 출처 목록·앱 기준 번호로 다음 재시딩 집합 계산 (단위 테스트 가능 · M1).
     * - 꺼진 출처는 집합에서 뺀다.
     * - 앱이 이미 양수 기준 번호를 넘긴 출처는 집합에서 뺀다.
     * - 이전 목록에 없던 출처가 앱 기준 번호 없이 새로 켜지면 재시딩 대상에 넣는다.
     */
    static Set<String> computeNextReseedIds(JSONArray prevSources, Set<String> prevReseed, JSONArray nextSources, JSONObject appSeen) {
        Set<String> prevIds = new HashSet<>();
        if (prevSources != null) {
            for (int i = 0; i < prevSources.length(); i++) {
                JSONObject s = prevSources.optJSONObject(i);
                String id = s == null ? "" : s.optString("id", "");
                if (!id.isEmpty()) prevIds.add(id);
            }
        }
        Set<String> nextReseed = new HashSet<>();
        if (nextSources == null) return nextReseed;
        for (int i = 0; i < nextSources.length(); i++) {
            JSONObject s = nextSources.optJSONObject(i);
            String id = s == null ? "" : s.optString("id", "");
            if (id.isEmpty()) continue;
            long appNo = appSeen == null ? 0L : appSeen.optLong(id, 0L);
            if (appNo > 0) continue;
            if ((prevReseed != null && prevReseed.contains(id)) || !prevIds.contains(id)) {
                nextReseed.add(id);
            }
        }
        return nextReseed;
    }

    /** 앱이 넘긴 출처 목록과 기준 번호 저장. D3 제외 출처는 걸러내고, 껐다 켠 출처는 재시딩 대상으로 표시(M1) */
    static void configure(Context context, JSONArray sources, JSONObject appSeen) {
        // L5: PREF_NOTIFIED를 거르기 전에 활성 계정이 있으면 레거시 번호(lib/academic 포함)를 먼저 1회 이관
        String account = LedgerDb.activeAccount(context);
        if (account != null && LocalDbHelper.get(context).exists(account)) {
            try {
                LedgerDb.importLegacySchoolOnce(context, account);
            } catch (JSONException | RuntimeException ignored) {
            }
        }
        synchronized (LOCK) {
            JSONArray filtered = filterSupportedSources(sources);
            SharedPreferences prefs = prefs(context);
            JSONArray prevSources = readSources(prefs);
            Set<String> prevReseed = new HashSet<>(prefs.getStringSet(PREF_RESEED_IDS, Collections.emptySet()));
            Set<String> nextReseed = computeNextReseedIds(prevSources, prevReseed, filtered, appSeen);

            JSONObject seen = readMap(prefs, PREF_SEEN);
            JSONObject notified = readMap(prefs, PREF_NOTIFIED);
            JSONObject nextSeen = new JSONObject();
            JSONObject nextAppSeen = new JSONObject();
            JSONObject nextNotified = account == null ? notified : new JSONObject();
            for (int i = 0; i < filtered.length(); i++) {
                JSONObject s = filtered.optJSONObject(i);
                if (s == null) continue;
                String id = s.optString("id", "");
                if (id.isEmpty()) continue;
                long appNo = appSeen == null ? 0L : appSeen.optLong(id, 0L);
                long v = Math.max(seen.optLong(id, 0L), appNo);
                putPositive(nextSeen, id, v);
                putPositive(nextAppSeen, id, appNo);
                if (account != null) putPositive(nextNotified, id, notified.optLong(id, 0L));
            }
            prefs.edit()
                    .putString(PREF_SOURCES, filtered.toString())
                    .putString(PREF_SEEN, nextSeen.toString())
                    .putString(PREF_APP_SEEN, nextAppSeen.toString())
                    .putString(PREF_NOTIFIED, nextNotified.toString())
                    .putStringSet(PREF_RESEED_IDS, nextReseed)
                    .commit();
        }
    }

    /** 로그아웃·계정 전환 시 학교 공지 레거시 Prefs 정리 */
    static void clearPrefs(Context context, boolean clearSources) {
        synchronized (LOCK) {
            SharedPreferences.Editor e = prefs(context).edit()
                    .remove(PREF_SEEN)
                    .remove(PREF_NOTIFIED)
                    .remove(PREF_APP_SEEN)
                    .remove(PREF_RESEED_IDS)
                    .remove(PREF_CHECKED_AT);
            if (clearSources) e.remove(PREF_SOURCES);
            e.commit();
        }
    }

    private static Map<String, Long> toPositiveLongMap(JSONObject obj) {
        Map<String, Long> out = new HashMap<>();
        if (obj == null) return out;
        Iterator<String> it = obj.keys();
        while (it.hasNext()) {
            String k = it.next();
            long v = obj.optLong(k, 0L);
            if (!k.isEmpty() && v > 0) out.put(k, v);
        }
        return out;
    }

    static JSONObject readMap(SharedPreferences prefs, String key) {
        try {
            return new JSONObject(prefs.getString(key, "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    private static void putPositive(JSONObject o, String id, long v) {
        if (v <= 0) return;
        try {
            o.put(id, v);
        } catch (JSONException ignored) {
        }
    }

    private static JSONArray readSources(SharedPreferences prefs) {
        try {
            return new JSONArray(prefs.getString(PREF_SOURCES, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private static boolean hasSource(JSONArray sources, String id) {
        for (int i = 0; i < sources.length(); i++) {
            JSONObject s = sources.optJSONObject(i);
            if (s != null && id.equals(s.optString("id", ""))) return true;
        }
        return false;
    }

    /** 2시간이 지났으면 켠 출처를 확인하고 새 글을 알림. intervalMs: 디버그 테스트 모드에선 더 짧게 */
    static void run(Context context, boolean pushOn, long intervalMs) {
        String account = LedgerDb.activeAccount(context);
        if (account == null) {
            if (LedgerDb.hasEverActivated(context)) {
                // 로그아웃 상태: 학교 공지 워커도 건너뜀
                return;
            }
            // v1.x → v2 업데이트 직후 아직 앱을 한 번도 열지 않은 상태: 레거시 Prefs 폴백 (D3 필터 적용)
            runLegacy(context, pushOn, intervalMs);
            return;
        }
        if (!LocalDbHelper.get(context).exists(account)) {
            DebugLog.log(context, "school", "skipped: no account db");
            return;
        }

        SharedPreferences prefs = prefs(context);
        JSONArray sources;
        Set<String> reseedIds;
        Map<String, Long> appSeenFallback;
        synchronized (LOCK) {
            sources = filterSupportedSources(readSources(prefs));
            reseedIds = new HashSet<>(prefs.getStringSet(PREF_RESEED_IDS, Collections.emptySet()));
            appSeenFallback = toPositiveLongMap(readMap(prefs, PREF_APP_SEEN));
        }
        if (sources.length() == 0) return;

        long now = System.currentTimeMillis();
        long last = prefs.getLong(PREF_CHECKED_AT, 0L);
        if (last > 0 && now - last < intervalMs && now >= last) return;

        try {
            LedgerDb.importLegacySchoolOnce(context, account);
            LedgerDb.Store store = LedgerDb.store(context, account);
            Guard guard = sourceId -> {
                if (!account.equals(LedgerDb.activeAccount(context))) return false;
                if (sourceId == null) return true;
                synchronized (LOCK) {
                    return hasSource(filterSupportedSources(readSources(prefs)), sourceId);
                }
            };
            ReseedCallback onReseeded = sourceId -> {
                synchronized (LOCK) {
                    if (!account.equals(LedgerDb.activeAccount(context))) return;
                    Set<String> cur = new HashSet<>(prefs.getStringSet(PREF_RESEED_IDS, Collections.emptySet()));
                    if (cur.remove(sourceId)) prefs.edit().putStringSet(PREF_RESEED_IDS, cur).commit();
                }
            };
            CheckSummary summary = checkWithStore(
                    store,
                    sources,
                    pushOn,
                    now,
                    TIME_BUDGET_MS,
                    System::currentTimeMillis,
                    SchoolNoticeChecker::fetch,
                    (fresh, names) -> notifyNew(context, fresh, names),
                    guard,
                    (id, e) -> DebugLog.log(context, "school", id + " failed: " + e.getClass().getSimpleName()),
                    reseedIds,
                    onReseeded,
                    appSeenFallback);
            DebugLog.log(context, "school", "checked " + summary.ok + "/" + summary.checkedSources
                    + " sources (failed " + summary.failed + ", seeded " + summary.seeded
                    + (summary.cut ? ", time limit" : "") + (summary.aborted ? ", aborted" : "")
                    + "), new " + summary.foundCount + ", notify " + summary.notifiedCount
                    + (pushOn ? "" : " (push off)"));
            // 하나도 못 받았거나 시간 상한·계정 변경에 걸렸으면 2시간 기다리지 않음
            if (!summary.aborted && summary.ok > 0 && !summary.cut && account.equals(LedgerDb.activeAccount(context))) {
                prefs.edit().putLong(PREF_CHECKED_AT, now).apply();
            }
        } catch (JSONException | RuntimeException e) {
            DebugLog.log(context, "school", "check error: " + e.getClass().getSimpleName());
        }
    }

    interface ErrorLogger {
        void onFetchError(String sourceId, Throwable e);
    }

    /** 기본 오버로드 (재시딩·폴백 없이 호출하는 테스트 호환) */
    static CheckSummary checkWithStore(
            LedgerDb.Store store,
            JSONArray rawSources,
            boolean pushOn,
            long now,
            long timeBudgetMs,
            Clock clock,
            Fetcher fetcher,
            Notifier notifier,
            Guard guard,
            ErrorLogger errorLogger) throws JSONException {
        return checkWithStore(store, rawSources, pushOn, now, timeBudgetMs, clock, fetcher, notifier, guard, errorLogger,
                null, null, null);
    }

    /**
     * 계정 DB(lg_school_baseline + lg_notification_log)를 사용하는 핵심 확인 루프 (단위 테스트 가능).
     * - D3 미지원 출처(lib/academic 등)는 건너뛴다.
     * - 워커 기준 번호 = MAX(last_seen_no, worker_notified_no).
     *   - 재시딩 대상(reseedIds: 껐다 켠 출처, M1)은 0으로 취급해 알림 없이 worker_notified_no만 올리고 대상에서 뺀다.
     *   - 재시딩 대상이 아닌데 DB 기준이 0이면 앱이 넘긴 appSeenFallback(L1)을 대체 기준으로 쓴다.
     * - 기준이 없으면(<= 0) 첫 기준 설정(시딩)으로 알림 없이 worker_notified_no에만 기록.
     * - 기준이 있고 새 글이 없으면 worker_notified_no를 덮어쓰지 않아 앱 동시 알림 삼킴을 막는다.
     * - 새 글은 lg_notification_log 선점에 성공한 것만 알리고(도중 예외 시 선점 성공분은 먼저 알림 · L3), 발송 후 worker_notified_no를 올린다.
     */
    static CheckSummary checkWithStore(
            LedgerDb.Store store,
            JSONArray rawSources,
            boolean pushOn,
            long now,
            long timeBudgetMs,
            Clock clock,
            Fetcher fetcher,
            Notifier notifier,
            Guard guard,
            ErrorLogger errorLogger,
            Set<String> reseedIds,
            ReseedCallback onReseeded,
            Map<String, Long> appSeenFallback) throws JSONException {
        CheckSummary summary = new CheckSummary();
        JSONArray sources = filterSupportedSources(rawSources);
        summary.checkedSources = sources.length();
        if (sources.length() == 0) return summary;

        long startMs = clock.nowMs();
        List<Notice> candidates = new ArrayList<>();
        List<String> candidateNames = new ArrayList<>();
        Map<String, Long> pending = new HashMap<>();

        for (int i = 0; i < sources.length(); i++) {
            if (clock.nowMs() - startMs > timeBudgetMs) {
                summary.cut = true;
                break;
            }
            if (!guard.isStillActive(null)) {
                summary.aborted = true;
                return summary;
            }
            JSONObject src = sources.optJSONObject(i);
            if (!isBackgroundSupported(src)) continue;
            String id = src.optString("id", "");
            List<Notice> list;
            try {
                list = fetcher.fetch(src);
            } catch (Exception | StackOverflowError e) {
                summary.failed++;
                if (errorLogger != null) errorLogger.onFetchError(id, e);
                continue;
            }
            if (list == null || list.isEmpty()) continue; // 구조 변경·빈 응답 → 기준 유지
            summary.ok++;
            if (!guard.isStillActive(id)) continue;

            boolean forceReseed = reseedIds != null && reseedIds.contains(id);
            long effectiveNo = forceReseed ? 0L : LedgerDb.readEffectiveSchoolBaseline(store, id);
            if (!forceReseed && effectiveNo <= 0 && appSeenFallback != null) {
                Long appNo = appSeenFallback.get(id);
                if (appNo != null && appNo > 0) effectiveNo = appNo;
            }
            long maxNo = SchoolNoticeParser.maxNo(list);
            if (maxNo <= 0) continue;

            if (effectiveNo <= 0) {
                // 첫 기준 설정(또는 껐다 켠 출처 재시딩): 알림 없이 worker_notified_no에만 기록 (last_seen_no·baseline_no 불변)
                summary.seeded++;
                LedgerDb.writeWorkerSchoolNotified(store, id, maxNo, now);
                if (forceReseed && onReseeded != null) onReseeded.onReseeded(id);
                continue;
            }

            List<Notice> found = SchoolNoticeParser.findNew(list, effectiveNo);
            if (found.isEmpty()) {
                // 새 글 없음: worker_notified_no를 올리지 않음 (앱 동시 동기화 직후 알림 삼킴 방지)
                continue;
            }
            summary.foundCount += found.size();
            String name = src.optString("name", "학교");
            for (Notice n : found) {
                candidates.add(n);
                candidateNames.add(name);
            }
            pending.put(id, Math.max(effectiveNo, maxNo));
        }

        if (!guard.isStillActive(null)) {
            summary.aborted = true;
            return summary;
        }

        if (pushOn && !candidates.isEmpty()) {
            List<Notice> toNotify = new ArrayList<>();
            List<String> toNotifyNames = new ArrayList<>();
            JSONException claimJsonErr = null;
            RuntimeException claimRuntimeErr = null;
            for (int i = 0; i < candidates.size(); i++) {
                Notice n = candidates.get(i);
                if (!guard.isStillActive(n.sourceId)) continue;
                String key = LedgerDb.schoolNoticeNotifKey(n.sourceId, n.no);
                try {
                    if (LedgerDb.claimNotification(store, key, LedgerDb.ENTITY_SCHOOL_NOTICE,
                            BackgroundSyncWorker.CHANNEL_ID, now, LedgerDb.SENT_BY_WORKER)) {
                        toNotify.add(n);
                        toNotifyNames.add(candidateNames.get(i));
                    }
                } catch (JSONException e) {
                    claimJsonErr = e;
                    break;
                } catch (RuntimeException e) {
                    claimRuntimeErr = e;
                    break;
                }
            }
            if (!toNotify.isEmpty() && guard.isStillActive(null)) {
                notifier.notifyNew(toNotify, toNotifyNames);
                summary.notifiedCount = toNotify.size();
            }
            // L3: 선점 도중 예외가 나면 앞서 선점 성공한 알림을 먼저 보낸 뒤 예외를 전파 (pending은 갱신하지 않음)
            if (claimJsonErr != null) throw claimJsonErr;
            if (claimRuntimeErr != null) throw claimRuntimeErr;
        }

        for (Map.Entry<String, Long> e : pending.entrySet()) {
            if (guard.isStillActive(e.getKey())) {
                LedgerDb.writeWorkerSchoolNotified(store, e.getKey(), e.getValue(), now);
            }
        }
        return summary;
    }

    /** v1.x 업데이트 직후 아직 앱을 한 번도 열지 않은 상태에서만 동작하는 레거시 Prefs 경로 (D3 필터 적용) */
    private static void runLegacy(Context context, boolean pushOn, long intervalMs) {
        SharedPreferences prefs = prefs(context);
        JSONArray sources;
        synchronized (LOCK) {
            sources = filterSupportedSources(readSources(prefs));
        }
        if (sources.length() == 0) return;
        long now = System.currentTimeMillis();
        long last = prefs.getLong(PREF_CHECKED_AT, 0L);
        if (last > 0 && now - last < intervalMs && now >= last) return;

        List<Notice> fresh = new ArrayList<>();
        List<String> names = new ArrayList<>();
        Map<String, Long> pending = new HashMap<>();
        int ok = 0;
        int failed = 0;
        int seeded = 0;
        boolean cut = false;
        for (int i = 0; i < sources.length(); i++) {
            if (System.currentTimeMillis() - now > TIME_BUDGET_MS) {
                cut = true;
                break;
            }
            JSONObject src = sources.optJSONObject(i);
            if (!isBackgroundSupported(src)) continue;
            String id = src.optString("id", "");
            List<Notice> list;
            try {
                list = fetch(src);
            } catch (Exception | StackOverflowError e) {
                failed++;
                DebugLog.log(context, "school", id + " failed: " + e.getClass().getSimpleName());
                continue;
            }
            if (list.isEmpty()) continue;
            ok++;
            synchronized (LOCK) {
                if (!hasSource(filterSupportedSources(readSources(prefs)), id)) continue;
                long lastSeen = readMap(prefs, PREF_SEEN).optLong(id, 0L);
                long max = Math.max(lastSeen, SchoolNoticeParser.maxNo(list));
                List<Notice> found = SchoolNoticeParser.findNew(list, lastSeen);
                if (lastSeen <= 0) seeded++;
                for (Notice n : found) {
                    fresh.add(n);
                    names.add(src.optString("name", "학교"));
                }
                if (found.isEmpty()) saveLegacy(prefs, id, max);
                else pending.put(id, max);
            }
        }
        // L4: 레거시 조회 도중 앱이 처음 계정을 활성화했으면 결과를 버림 (중복 알림 방지)
        if (LedgerDb.hasEverActivated(context)) return;
        DebugLog.log(context, "school", "[legacy] checked " + ok + "/" + sources.length() + " sources (failed " + failed
                + ", seeded " + seeded + (cut ? ", time limit" : "") + "), new " + fresh.size() + (pushOn ? "" : " (push off)"));
        if (pushOn && !fresh.isEmpty()) notifyNew(context, fresh, names);
        synchronized (LOCK) {
            if (LedgerDb.hasEverActivated(context)) return;
            for (Map.Entry<String, Long> e : pending.entrySet()) {
                if (hasSource(filterSupportedSources(readSources(prefs)), e.getKey())) saveLegacy(prefs, e.getKey(), e.getValue());
            }
        }
        if (ok > 0 && !cut) prefs.edit().putLong(PREF_CHECKED_AT, now).apply();
    }

    /** 레거시 전용: 기준 번호와 워커가 본 번호를 함께 올림 (LOCK 안에서) */
    private static void saveLegacy(SharedPreferences prefs, String id, long max) {
        JSONObject seen = readMap(prefs, PREF_SEEN);
        JSONObject notified = readMap(prefs, PREF_NOTIFIED);
        putPositive(seen, id, Math.max(seen.optLong(id, 0L), max));
        putPositive(notified, id, Math.max(notified.optLong(id, 0L), max));
        prefs.edit().putString(PREF_SEEN, seen.toString()).putString(PREF_NOTIFIED, notified.toString()).commit();
    }

    private static void notifyNew(Context context, List<Notice> fresh, List<String> names) {
        String channel = BackgroundSyncWorker.CHANNEL_ID;
        String channelName = BackgroundSyncWorker.CHANNEL_NAME;
        String desc = "한신대학교 LMS 백그라운드 할일 알림";
        if (fresh.size() > BUNDLE_OVER) {
            StringBuilder seed = new StringBuilder("school|");
            for (Notice n : fresh) seed.append(n.sourceId).append('_').append(n.no).append('|');
            DeadlineReminders.post(context, channel, channelName, desc, seed.toString().hashCode() & 0x7FFFFFFF,
                    "🏫 학교 공지 새 글 " + fresh.size() + "건",
                    fresh.get(0).title + " 외 " + (fresh.size() - 1) + "건", "news:school", null);
            return;
        }
        for (int i = 0; i < fresh.size(); i++) {
            Notice n = fresh.get(i);
            String itemId = "hp_" + n.sourceId + "_" + n.no; // 앱이 보내는 알림과 같은 항목 id
            DeadlineReminders.post(context, channel, channelName, desc, ("school|" + itemId).hashCode() & 0x7FFFFFFF,
                    "🏫 [" + names.get(i) + "] 새 글", n.title, "news:school", itemId);
        }
    }

    /** 출처 하나의 첫 쪽 (services/schoolSources.ts fetchSource와 같은 주소). D3 제외 출처는 요청하지 않음 */
    static List<Notice> fetch(JSONObject src) throws java.io.IOException {
        if (!isBackgroundSupported(src)) return new ArrayList<>();
        String id = src.optString("id", "");
        String kind = src.optString("kind", "");
        switch (kind) {
            case "k2": {
                String site = src.optString("site", "kor");
                String bbs = src.optString("bbs", id);
                return SchoolNoticeParser.parseBoardList(
                        get(HOMEPAGE + "/bbs/" + site + "/" + bbs + "/artclList.do?page=1&row=" + K2_ROWS), id);
            }
            case "hslib":
                return SchoolNoticeParser.parseHslib(get(HSLIB + "/sb/" + src.optString("page", "default_notice") + "_list.mir"), id);
            case "swNotice":
                return SchoolNoticeParser.parseSwNotice(get(SW + "/bbs/board.php?bo_table=07_01"), id);
            case "swProgram":
                return SchoolNoticeParser.parseSwProgram(get(SW + "/06/01.php"), id);
            case "jobBoard":
                return SchoolNoticeParser.parseJob(post(JOB + "/api/board/getBoardContentSummaryList",
                        "isAvailable=1&isDeleted=0&page=1&count=10&includeBody=0&parentBoardContentId=-1&onlyAlwaysOnTop=0"
                                + "&ignoreAlwaysOnTop=1&withAlwaysOnTop=0&boardTypeCode=1&boardIdList=1000&language=ko"), id);
            case "jobPosting": {
                String form = "isExternal=0&isAvailable=1&isDeleted=0&page=1&count=10&language=ko";
                String plain = post(JOB + "/api/career/getJobPostingSummaryList", form);
                String picked = post(JOB + "/api/career/getJobPostingSummaryList", form + "&isRecommended=1");
                return SchoolNoticeParser.parseJobPostings(id, plain, picked);
            }
            case "rss":
                return SchoolNoticeParser.parseRss(get(HIM + "/rss/allArticle.xml"), id);
            default:
                return new ArrayList<>();
        }
    }

    private static String get(String url) throws java.io.IOException {
        return request("GET", url, null);
    }

    /** 일자리센터 API: 폼 POST, X-Requested-With가 있어야 JSON이 옴 */
    private static String post(String url, String form) throws java.io.IOException {
        return request("POST", url, form);
    }

    private static String request(String method, String url, String form) throws java.io.IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        try {
            conn.setRequestMethod(method);
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Accept-Language", "ko-KR,ko;q=0.9");
            if (form != null) {
                byte[] body = form.getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
                conn.setRequestProperty("X-Requested-With", "XMLHttpRequest");
                conn.setRequestProperty("Origin", JOB);
                conn.setRequestProperty("Referer", JOB + "/");
                conn.setFixedLengthStreamingMode(body.length);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body);
                }
            }
            int code = conn.getResponseCode();
            if (code >= 400) throw new java.io.IOException("HTTP " + code);
            Charset cs = StandardCharsets.UTF_8;
            String type = conn.getContentType();
            Matcher m = CHARSET.matcher(type == null ? "" : type);
            if (m.find()) {
                try {
                    cs = Charset.forName(m.group(1));
                } catch (IllegalArgumentException ignored) {
                }
            }
            try (InputStream is = conn.getInputStream()) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                int n;
                while ((n = is.read(chunk)) > 0) {
                    buf.write(chunk, 0, n);
                    if (buf.size() > MAX_BODY_BYTES) throw new java.io.IOException("response too large");
                }
                return new String(buf.toByteArray(), cs);
            }
        } finally {
            conn.disconnect();
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(BackgroundSyncWorker.PREFS_NAME, Context.MODE_PRIVATE);
    }

    /** 앱에 넘길 번호: 계정 DB의 lg_school_baseline.worker_notified_no (미활성 레거시 대기 중이면 PREF_NOTIFIED) */
    static JSONObject seenForApp(Context context) {
        String account = LedgerDb.activeAccount(context);
        if (account != null && LocalDbHelper.get(context).exists(account)) {
            try {
                LedgerDb.importLegacySchoolOnce(context, account);
                return LedgerDb.readWorkerSchoolNotified(LedgerDb.store(context, account));
            } catch (JSONException | RuntimeException e) {
                DebugLog.log(context, "school", "seenForApp db fallback: " + e.getClass().getSimpleName());
            }
        }
        if (account == null && LedgerDb.hasEverActivated(context)) {
            return new JSONObject();
        }
        synchronized (LOCK) {
            return readMap(prefs(context), PREF_NOTIFIED);
        }
    }
}
