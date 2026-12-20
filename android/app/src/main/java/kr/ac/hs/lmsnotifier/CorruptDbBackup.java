package kr.ac.hs.lmsnotifier;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.TreeSet;

/**
 * 손상된 계정 DB 파일을 지우지 않고 옆으로 옮겨 두는 파일 처리 (Android API를 쓰지 않아 JUnit으로 검사: LocalDbUtilsTest).
 * hs_app_x.db, -wal, -shm, -journal → 각각 이름 뒤에 .corrupt.<epochMs>. DB 파일 하나당 최신 KEEP개 묶음만 남긴다.
 * 소유 계정 해시(64자리, 학번 원문 아님)는 별도 .owner 파일에 적어 앞 8자리가 겹치는 다른 계정 백업을 건드리지 않는다.
 * 부르는 쪽: LocalDbHelper.backupOnCorruption
 */
final class CorruptDbBackup {
    static final int KEEP = 2;
    private static final String MARK = ".corrupt.";
    private static final String OWNER_SUFFIX = ".owner";
    private static final String[] SIDES = {"", "-wal", "-shm", "-journal"};

    private CorruptDbBackup() {
    }

    /** 옮긴 파일 목록. 본 파일(.db)을 옮기지 못했으면 빈 목록 (그때도 아무것도 지우지 않는다) */
    static List<File> backup(File db, long nowMs) {
        return backup(db, null, nowMs);
    }

    /** ownerAccount가 있으면 .owner 표식 파일을 남겨 로그아웃 시 해당 계정 백업만 안전하게 정리 */
    static List<File> backup(File db, String ownerAccount, long nowMs) {
        List<File> moved = new ArrayList<>();
        long stamp = nowMs;
        while (stampTaken(db, stamp)) stamp++;
        if (!db.exists()) return moved;
        for (String side : SIDES) {
            File from = new File(db.getPath() + side);
            if (!from.exists()) continue;
            File to = new File(from.getPath() + MARK + stamp);
            if (from.renameTo(to)) {
                moved.add(to);
            } else if (side.isEmpty()) {
                return moved;
            } else {
                // 본 파일(.db)을 이미 옮긴 뒤 옛 -wal/-shm/-journal 이동에 실패하면 지워 다음 새 DB 열기 시 재생을 막는다
                from.delete();
            }
        }
        if (ownerAccount != null && !ownerAccount.isEmpty()) {
            writeOwnerMarker(ownerFile(db, stamp), ownerAccount);
        }
        prune(db, KEEP);
        return moved;
    }

    private static File ownerFile(File db, long stamp) {
        return new File(db.getPath() + MARK + stamp + OWNER_SUFFIX);
    }

    private static void writeOwnerMarker(File f, String ownerAccount) {
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(ownerAccount.getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            // 표식 기록 실패가 본 백업을 막지 않음
        }
    }

    private static String readOwnerMarker(File f) {
        if (f.length() <= 0 || f.length() > 256) return null;
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[(int) f.length()];
            int n = in.read(buf);
            return n > 0 ? new String(buf, 0, n, StandardCharsets.UTF_8).trim() : null;
        } catch (IOException e) {
            return null;
        }
    }

    private static boolean stampTaken(File db, long stamp) {
        for (String side : SIDES) if (new File(db.getPath() + side + MARK + stamp).exists()) return true;
        return ownerFile(db, stamp).exists();
    }

    /** 이 DB 파일의 백업 시각들 (오래된 것부터) */
    static List<Long> stamps(File db) {
        TreeSet<Long> out = new TreeSet<>();
        for (File f : backups(db)) out.add(stampOf(f.getName()));
        return new ArrayList<>(out);
    }

    /** 이 DB 파일의 백업 파일 전부 (.owner 표식 제외, 이름이 비슷한 다른 계정 파일 hs_app_x_2.db는 빼고) */
    static List<File> backups(File db) {
        File dir = db.getParentFile();
        File[] all = dir == null ? null : dir.listFiles();
        if (all == null) return Collections.emptyList();
        List<File> out = new ArrayList<>();
        for (File f : all) {
            for (String side : SIDES) {
                if (f.getName().startsWith(db.getName() + side + MARK) && stampOf(f.getName()) >= 0) {
                    out.add(f);
                    break;
                }
            }
        }
        return out;
    }

    private static long stampOf(String name) {
        int at = name.lastIndexOf(MARK);
        if (at < 0) return -1;
        String tail = name.substring(at + MARK.length());
        if (tail.isEmpty()) return -1;
        try {
            return Long.parseLong(tail);
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    /** 최신 keep개 묶음만 남기고 지운다 (0이면 전부). 지운 파일 수 */
    static int prune(File db, int keep) {
        List<Long> stamps = stamps(db);
        List<Long> drop = stamps.subList(0, Math.max(0, stamps.size() - keep));
        int removed = 0;
        for (File f : backups(db)) {
            if (drop.contains(stampOf(f.getName())) && f.delete()) removed++;
        }
        for (Long stamp : drop) {
            ownerFile(db, stamp).delete();
        }
        if (keep <= 0) {
            File dir = db.getParentFile();
            File[] all = dir == null ? null : dir.listFiles();
            if (all != null) {
                String prefix = db.getName() + MARK;
                for (File f : all) {
                    if (f.getName().startsWith(prefix) && f.getName().endsWith(OWNER_SUFFIX)) f.delete();
                }
            }
        }
        return removed;
    }

    /**
     * 디렉터리 안에서 특정 계정 해시가 소유한 .corrupt 백업만 삭제 (앞 8자리 충돌 계정 보호).
     * 지운 백업 파일 수를 반환.
     */
    static int pruneForOwner(File dir, String ownerAccount) {
        if (dir == null || ownerAccount == null || ownerAccount.isEmpty()) return 0;
        File[] all = dir.listFiles();
        if (all == null) return 0;
        int removed = 0;
        for (File marker : all) {
            String name = marker.getName();
            if (!name.endsWith(OWNER_SUFFIX)) continue;
            int markAt = name.lastIndexOf(MARK);
            if (markAt <= 0) continue;
            String stampStr = name.substring(markAt + MARK.length(), name.length() - OWNER_SUFFIX.length());
            long stamp;
            try {
                stamp = Long.parseLong(stampStr);
            } catch (NumberFormatException e) {
                continue;
            }
            if (!ownerAccount.equals(readOwnerMarker(marker))) continue;
            File db = new File(dir, name.substring(0, markAt));
            for (String side : SIDES) {
                File f = new File(db.getPath() + side + MARK + stamp);
                if (f.exists() && f.delete()) removed++;
            }
            marker.delete();
        }
        return removed;
    }
}
