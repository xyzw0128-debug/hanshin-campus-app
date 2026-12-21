package kr.ac.hs.lmsnotifier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import kr.ac.hs.lmsnotifier.SchoolNoticeChecker.CheckSummary;
import kr.ac.hs.lmsnotifier.SchoolNoticeParser.Notice;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/**
 * 7단계 백그라운드 학교 새 글(D3 출처 필터 + lg_school_baseline + lg_notification_log 선점) 단위 테스트.
 * 실제 SQLite 실행은 tests/test_school_background.mjs가 같은 LedgerDb.SQL_* 상수로 검증한다.
 */
public class SchoolNoticeCheckerTest {
    private static final long NOW = 1_900_000_000_000L;

    private static JSONObject src(String id, String name, String kind) throws Exception {
        return new JSONObject().put("id", id).put("name", name).put("kind", kind);
    }

    private static Notice notice(String sourceId, String no, String title) {
        return new Notice(sourceId, no, title);
    }

    @Test
    public void d3ExcludesOnlyLibAcademicAndKeepsOtherSixNonK2Web() throws Exception {
        assertFalse(SchoolNoticeChecker.isBackgroundSupported("lib/academic", "hslib"));
        assertFalse(SchoolNoticeChecker.isBackgroundSupported("", "k2"));
        assertFalse(SchoolNoticeChecker.isBackgroundSupported("24", "unknown"));

        JSONArray all = new JSONArray()
                .put(src("24", "일반", "k2"))
                .put(src("aisw/3140", "AI·SW학", "k2"))
                .put(src("lib/notice", "도서관", "hslib"))
                .put(src("lib/academic", "도서관(서울)", "hslib"))
                .put(src("sw/notice", "SW중심대학사업단", "swNotice"))
                .put(src("sw/program", "SW사업단 프로그램", "swProgram"))
                .put(src("job/board", "일자리센터 공지", "jobBoard"))
                .put(src("job/posting", "일자리센터 채용", "jobPosting"))
                .put(src("him", "한신학보", "rss"));

        JSONArray filtered = SchoolNoticeChecker.filterSupportedSources(all);
        assertEquals(8, filtered.length());

        FakeLedgerStore store = new FakeLedgerStore();
        List<String> fetchedIds = new ArrayList<>();
        CheckSummary summary = SchoolNoticeChecker.checkWithStore(
                store, all, true, NOW, 60_000L, () -> NOW,
                s -> {
                    String id = s.getString("id");
                    fetchedIds.add(id);
                    return Collections.singletonList(notice(id, "100", "글"));
                },
                (fresh, names) -> {
                    throw new AssertionError("첫 시딩에서 알림이 오면 안 됨");
                },
                id -> true, null);

        assertEquals(8, summary.checkedSources);
        assertEquals(8, summary.ok);
        assertEquals(8, summary.seeded);
        assertEquals(0, summary.notifiedCount);
        assertEquals(Arrays.asList("24", "aisw/3140", "lib/notice", "sw/notice", "sw/program", "job/board", "job/posting", "him"), fetchedIds);
        assertFalse("도서관(서울)은 백그라운드 확인 제외", fetchedIds.contains("lib/academic"));
        assertTrue("fetch도 lib/academic이면 빈 목록 반환", SchoolNoticeChecker.fetch(src("lib/academic", "도서관(서울)", "hslib")).isEmpty());
    }

    @Test
    public void firstSeedWritesOnlyWorkerNotifiedNoAndNeverNotifies() throws Exception {
        FakeLedgerStore store = new FakeLedgerStore();
        JSONArray sources = new JSONArray().put(src("sw/notice", "SW중심대학사업단", "swNotice"));
        List<Notice> notified = new ArrayList<>();

        CheckSummary s = SchoolNoticeChecker.checkWithStore(
                store, sources, true, NOW, 60_000L, () -> NOW,
                src -> Arrays.asList(notice("sw/notice", "330", "최신"), notice("sw/notice", "329", "이전")),
                (fresh, names) -> notified.addAll(fresh),
                id -> true, null);

        assertEquals(1, s.seeded);
        assertEquals(0, s.foundCount);
        assertEquals(0, s.notifiedCount);
        assertTrue(notified.isEmpty());
        assertEquals(Long.valueOf(330L), store.school.get("sw/notice"));
        assertNull("시딩 시 last_seen_no는 건드리지 않음", store.schoolLastSeen.get("sw/notice"));
        assertTrue(store.notifications.isEmpty());
    }

    @Test
    public void effectiveBaselineUsesMaxOfAppAndWorkerAndSkipsWriteWhenNoNew() throws Exception {
        FakeLedgerStore store = new FakeLedgerStore();
        // 1) 앱이 200까지 봤고 워커는 아직 없음 → 200 이하 목록에는 새 글 없고 worker_notified_no도 쓰지 않음
        store.schoolLastSeen.put("24", 200L);
        JSONArray sources = new JSONArray().put(src("24", "일반", "k2"));
        List<Notice> notified = new ArrayList<>();

        CheckSummary s1 = SchoolNoticeChecker.checkWithStore(
                store, sources, true, NOW, 60_000L, () -> NOW,
                src -> Arrays.asList(notice("24", "200", "기존"), notice("24", "199", "옛날")),
                (fresh, names) -> notified.addAll(fresh),
                id -> true, null);

        assertEquals(0, s1.seeded);
        assertEquals(0, s1.foundCount);
        assertTrue(notified.isEmpty());
        assertNull("새 글 없을 때 worker_notified_no를 덮어쓰지 않아 앱 동시 알림 삼킴 방지", store.school.get("24"));

        // 2) 새 글 201 올라옴 → 알림 발송 + worker_notified_no = 201
        CheckSummary s2 = SchoolNoticeChecker.checkWithStore(
                store, sources, true, NOW + 1, 60_000L, () -> NOW + 1,
                src -> Arrays.asList(notice("24", "201", "새 공지"), notice("24", "200", "기존")),
                (fresh, names) -> notified.addAll(fresh),
                id -> true, null);

        assertEquals(1, s2.foundCount);
        assertEquals(1, s2.notifiedCount);
        assertEquals(1, notified.size());
        assertEquals("201", notified.get(0).no);
        assertEquals(Long.valueOf(201L), store.school.get("24"));
        assertEquals(Long.valueOf(200L), store.schoolLastSeen.get("24"));

        // 3) 워커가 201을 알린 뒤(last_seen_no=200 < worker_notified_no=201) 재실행 → 201은 다시 알리지 않음
        notified.clear();
        CheckSummary s3 = SchoolNoticeChecker.checkWithStore(
                store, sources, true, NOW + 2, 60_000L, () -> NOW + 2,
                src -> Collections.singletonList(notice("24", "201", "새 공지")),
                (fresh, names) -> notified.addAll(fresh),
                id -> true, null);

        assertEquals(0, s3.foundCount);
        assertTrue(notified.isEmpty());

        // 4) 앱이 그사이 205까지 봤으면(last_seen_no=205 > worker_notified_no=201) → 205 이하는 무시, 206만 알림
        store.schoolLastSeen.put("24", 205L);
        CheckSummary s4 = SchoolNoticeChecker.checkWithStore(
                store, sources, true, NOW + 3, 60_000L, () -> NOW + 3,
                src -> Arrays.asList(notice("24", "206", "진짜 새 글"), notice("24", "205", "앱이 봄")),
                (fresh, names) -> notified.addAll(fresh),
                id -> true, null);

        assertEquals(1, s4.notifiedCount);
        assertEquals("206", notified.get(0).no);
        assertEquals(Long.valueOf(206L), store.school.get("24"));
    }

    @Test
    public void notificationLogDedupeAndPushOffBehavior() throws Exception {
        FakeLedgerStore store = new FakeLedgerStore();
        store.schoolLastSeen.put("him", 1500L);
        // 앱이 1501을 먼저 선점함
        LedgerDb.claimNotification(store, LedgerDb.schoolNoticeNotifKey("him", "1501"),
                LedgerDb.ENTITY_SCHOOL_NOTICE, "app", NOW, "app");

        JSONArray sources = new JSONArray().put(src("him", "한신학보", "rss"));
        List<Notice> notified = new ArrayList<>();

        CheckSummary s1 = SchoolNoticeChecker.checkWithStore(
                store, sources, true, NOW + 1, 60_000L, () -> NOW + 1,
                src -> Arrays.asList(notice("him", "1502", "워커가 선점"), notice("him", "1501", "앱이 선점")),
                (fresh, names) -> notified.addAll(fresh),
                id -> true, null);

        assertEquals(2, s1.foundCount);
        assertEquals(1, s1.notifiedCount);
        assertEquals(1, notified.size());
        assertEquals("1502", notified.get(0).no);
        assertEquals(Long.valueOf(1502L), store.school.get("him"));

        // pushOn=false: 알림·선점 없이 worker_notified_no만 갱신
        notified.clear();
        CheckSummary s2 = SchoolNoticeChecker.checkWithStore(
                store, sources, false, NOW + 2, 60_000L, () -> NOW + 2,
                src -> Collections.singletonList(notice("him", "1503", "무음 새 글")),
                (fresh, names) -> notified.addAll(fresh),
                id -> true, null);

        assertEquals(1, s2.foundCount);
        assertEquals(0, s2.notifiedCount);
        assertTrue(notified.isEmpty());
        assertFalse(store.notifications.containsKey(LedgerDb.schoolNoticeNotifKey("him", "1503")));
        assertEquals(Long.valueOf(1503L), store.school.get("him"));
    }

    @Test
    public void accountChangeAbortsAndUnfollowedSourceIsSkipped() throws Exception {
        // 1) 네트워크 응답 도중 로그아웃·계정 전환 → 선점·알림·기록 모두 취소
        FakeLedgerStore store = new FakeLedgerStore();
        store.schoolLastSeen.put("24", 10L);
        AtomicBoolean active = new AtomicBoolean(true);
        List<Notice> notified = new ArrayList<>();

        CheckSummary aborted = SchoolNoticeChecker.checkWithStore(
                store, new JSONArray().put(src("24", "일반", "k2")), true, NOW, 60_000L, () -> NOW,
                src -> {
                    active.set(false);
                    return Collections.singletonList(notice("24", "11", "새 글"));
                },
                (fresh, names) -> notified.addAll(fresh),
                id -> active.get(), null);

        assertTrue(aborted.aborted);
        assertTrue(notified.isEmpty());
        assertTrue(store.notifications.isEmpty());
        assertNull(store.school.get("24"));

        // 2) 특정 출처만 중간에 꺼짐 → 그 출처만 건너뛰고 다른 출처는 정상 반영
        FakeLedgerStore store2 = new FakeLedgerStore();
        store2.schoolLastSeen.put("24", 10L);
        store2.schoolLastSeen.put("sw/notice", 20L);
        Set<String> enabled = new HashSet<>(Arrays.asList("24", "sw/notice"));
        Map<String, List<Notice>> byId = new HashMap<>();
        byId.put("24", Collections.singletonList(notice("24", "11", "유지됨")));
        byId.put("sw/notice", Collections.singletonList(notice("sw/notice", "21", "꺼짐")));

        CheckSummary partial = SchoolNoticeChecker.checkWithStore(
                store2,
                new JSONArray().put(src("24", "일반", "k2")).put(src("sw/notice", "SW", "swNotice")),
                true, NOW, 60_000L, () -> NOW,
                src -> {
                    String id = src.getString("id");
                    if ("sw/notice".equals(id)) enabled.remove("sw/notice");
                    return byId.get(id);
                },
                (fresh, names) -> notified.addAll(fresh),
                id -> id == null || enabled.contains(id), null);

        assertFalse(partial.aborted);
        assertEquals(1, partial.notifiedCount);
        assertEquals("24", notified.get(0).sourceId);
        assertEquals(Long.valueOf(11L), store2.school.get("24"));
        assertNull(store2.school.get("sw/notice"));
    }

    @Test
    public void fetchErrorsAndTimeBudgetAreHandledGracefully() throws Exception {
        FakeLedgerStore store = new FakeLedgerStore();
        store.schoolLastSeen.put("24", 10L);
        store.schoolLastSeen.put("him", 20L);
        AtomicLong clock = new AtomicLong(NOW);
        List<String> errors = new ArrayList<>();

        JSONArray sources = new JSONArray()
                .put(src("24", "일반", "k2"))
                .put(src("lib/notice", "도서관", "hslib"))
                .put(src("him", "한신학보", "rss"));

        CheckSummary s = SchoolNoticeChecker.checkWithStore(
                store, sources, true, NOW, 1_000L, clock::get,
                src -> {
                    String id = src.getString("id");
                    if ("24".equals(id)) throw new java.io.IOException("HTTP 500");
                    if ("lib/notice".equals(id)) {
                        clock.addAndGet(2_000L); // 다음 출처 전에 시간 상한 초과
                        return Collections.emptyList();
                    }
                    return Collections.singletonList(notice("him", "21", "도달 불가"));
                },
                (fresh, names) -> {
                    throw new AssertionError("알림 없어야 함");
                },
                id -> true,
                (id, e) -> errors.add(id));

        assertEquals(1, s.failed);
        assertEquals(0, s.ok);
        assertTrue(s.cut);
        assertEquals(Collections.singletonList("24"), errors);
        assertNull(store.school.get("24"));
        assertNull(store.school.get("him"));
    }

    @Test
    public void reseedIdsPreventsOldNoticeFloodAfterToggleOffAndOn() throws Exception {
        // M1: 껐다 켠 비-기본 출처는 computeNextReseedIds에 들어가고, 앱이 번호를 넘기면 빠짐
        JSONArray prev = new JSONArray().put(src("24", "일반", "k2"));
        JSONArray next = new JSONArray().put(src("24", "일반", "k2")).put(src("him", "한신학보", "rss"));
        JSONObject appSeenBeforeFetch = new JSONObject().put("24", 500L);
        Set<String> reseed = SchoolNoticeChecker.computeNextReseedIds(prev, Collections.emptySet(), next, appSeenBeforeFetch);
        assertEquals(Collections.singleton("him"), reseed);

        // DB에 옛 기준(100)이 남아 있어도 reseedIds에 있으면 알림 없이 150으로 재시딩하고 last_seen_no(100)는 유지
        FakeLedgerStore store = new FakeLedgerStore();
        store.schoolLastSeen.put("him", 100L);
        store.school.put("him", 100L);
        List<String> cleared = new ArrayList<>();
        CheckSummary s = SchoolNoticeChecker.checkWithStore(
                store, new JSONArray().put(src("him", "한신학보", "rss")), true, NOW, 60_000L, () -> NOW,
                src -> Arrays.asList(notice("him", "150", "최신"), notice("him", "149", "옛 글")),
                (fresh, names) -> {
                    throw new AssertionError("재시딩 시 알림이 오면 안 됨");
                },
                id -> true, null, reseed, cleared::add, Collections.emptyMap());

        assertEquals(1, s.seeded);
        assertEquals(0, s.notifiedCount);
        assertEquals(Collections.singletonList("him"), cleared);
        assertEquals(Long.valueOf(150L), store.school.get("him"));
        assertEquals("high-water mark last_seen_no 유지", Long.valueOf(100L), store.schoolLastSeen.get("him"));

        // 앱이 1.5초 뒤 150을 받아 appSeen으로 넘기면 reseedIds에서 제거됨
        Set<String> afterAppFetch = SchoolNoticeChecker.computeNextReseedIds(
                next, reseed, next, new JSONObject().put("24", 500L).put("him", 150L));
        assertTrue(afterAppFetch.isEmpty());
    }

    @Test
    public void appSeenFallbackPreventsSilentSeedWhenDbRowMissing() throws Exception {
        // L1: 앱 상태엔 lastSeen=100이 있으나 DB 행이 아직 없는 찰나에 워커가 실행돼도 101을 정상 알림
        FakeLedgerStore store = new FakeLedgerStore();
        List<Notice> notified = new ArrayList<>();
        Map<String, Long> appSeenFallback = Collections.singletonMap("24", 100L);

        CheckSummary s = SchoolNoticeChecker.checkWithStore(
                store, new JSONArray().put(src("24", "일반", "k2")), true, NOW, 60_000L, () -> NOW,
                src -> Arrays.asList(notice("24", "101", "새 공지"), notice("24", "100", "기존")),
                (fresh, names) -> notified.addAll(fresh),
                id -> true, null, Collections.emptySet(), null, appSeenFallback);

        assertEquals(0, s.seeded);
        assertEquals(1, s.notifiedCount);
        assertEquals("101", notified.get(0).no);
        assertEquals(Long.valueOf(101L), store.school.get("24"));
    }

    @Test
    public void claimFailureStillNotifiesAlreadyClaimedItems() throws Exception {
        // L3: 선점 도중 DB 예외가 나면 앞서 선점 성공한 알림을 먼저 보내고 예외를 전파하며 pending은 쓰지 않음
        FakeLedgerStore base = new FakeLedgerStore();
        base.schoolLastSeen.put("24", 10L);
        LedgerDb.Store flaky = new LedgerDb.Store() {
            int claims = 0;

            @Override
            public JSONArray query(String sql, JSONArray params) throws org.json.JSONException {
                return base.query(sql, params);
            }

            @Override
            public long batch(JSONArray statements) throws org.json.JSONException {
                if (statements.length() == 1
                        && LedgerDb.SQL_CLAIM_NOTIFICATION.equals(statements.getJSONObject(0).getString("sql"))) {
                    if (++claims == 2) throw new IllegalStateException("disk full");
                }
                return base.batch(statements);
            }
        };

        List<Notice> notified = new ArrayList<>();
        boolean threw = false;
        try {
            SchoolNoticeChecker.checkWithStore(
                    flaky, new JSONArray().put(src("24", "일반", "k2")), true, NOW, 60_000L, () -> NOW,
                    src -> Arrays.asList(notice("24", "12", "둘째"), notice("24", "11", "첫째")),
                    (fresh, names) -> notified.addAll(fresh),
                    id -> true, null);
        } catch (IllegalStateException e) {
            threw = "disk full".equals(e.getMessage());
        }

        assertTrue("선점 예외가 전파돼야 함", threw);
        assertEquals("앞서 선점된 1건은 알림 발송됨", 1, notified.size());
        assertEquals("12", notified.get(0).no);
        assertNull("예외 시 worker_notified_no는 올리지 않음", base.school.get("24"));
    }
}
