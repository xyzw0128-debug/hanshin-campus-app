package kr.ac.hs.lmsnotifier;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * LocalDb의 SQL·파일 이름 규칙 (Android 프레임워크 없이 JVM 단위 테스트 가능).
 * src/db/sqlUtils.ts, src/db/migrations.ts, src/db/types.ts 와 같은 규칙이다.
 * 두 구현은 tests/fixtures/local_db/sql_cases.json 으로 함께 검증한다 (LocalDbUtilsTest, tests/test_local_db.mjs).
 */
public final class LocalDbSql {
    private LocalDbSql() {}

    public static final String GUEST = "guest";
    /** 앞 8자리 충돌 시 살펴볼 최대 파일 수 (types.ts MAX_ACCOUNT_FILE_INDEX) */
    public static final int MAX_ACCOUNT_FILE_INDEX = 16;

    // ---- 문장 분할 ----

    /** 주석을 공백 하나로 바꾸고 세미콜론으로 나눈 문장들 (앞뒤 공백 제거, 빈 문장 제외) */
    public static List<String> splitStatements(String sql) {
        List<String> out = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        int n = sql.length();
        int i = 0;
        while (i < n) {
            char c = sql.charAt(i);
            if (c == '\'' || c == '"' || c == '`') {
                int j = i + 1;
                while (j < n) {
                    if (sql.charAt(j) == c) {
                        if (j + 1 < n && sql.charAt(j + 1) == c) {
                            j += 2;
                            continue;
                        }
                        break;
                    }
                    j++;
                }
                cur.append(sql, i, Math.min(j + 1, n));
                i = j + 1;
            } else if (c == '[') {
                int end = sql.indexOf(']', i + 1);
                int stop = end < 0 ? n : end + 1;
                cur.append(sql, i, stop);
                i = stop;
            } else if (c == '-' && i + 1 < n && sql.charAt(i + 1) == '-') {
                int nl = sql.indexOf('\n', i);
                i = nl < 0 ? n : nl;
                cur.append(' ');
            } else if (c == '/' && i + 1 < n && sql.charAt(i + 1) == '*') {
                int end = sql.indexOf("*/", i + 2);
                i = end < 0 ? n : end + 2;
                cur.append(' ');
            } else if (c == ';') {
                String s = cur.toString().trim();
                if (!s.isEmpty()) out.add(s);
                cur.setLength(0);
                i++;
            } else {
                cur.append(c);
                i++;
            }
        }
        String last = cur.toString().trim();
        if (!last.isEmpty()) out.add(last);
        return out;
    }

    // ---- 낱말 ----

    static final int WORD = 0, IDENT = 1, STRING = 2, PUNCT = 3;

    static final class Token {
        final int kind;
        final String text;
        final String upper;

        Token(int kind, String text) {
            this.kind = kind;
            this.text = text;
            this.upper = text.toUpperCase(Locale.ROOT);
        }

        boolean isName() {
            return kind == WORD || kind == IDENT;
        }
    }

    private static boolean isWordChar(char c) {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '$' || c > 127;
    }

    static List<Token> tokenize(String stmt) {
        List<Token> toks = new ArrayList<>();
        int n = stmt.length();
        int i = 0;
        while (i < n) {
            char c = stmt.charAt(i);
            if (c <= 32) {
                i++;
            } else if (c == '\'' || c == '"' || c == '`') {
                int j = i + 1;
                StringBuilder text = new StringBuilder();
                while (j < n) {
                    if (stmt.charAt(j) == c) {
                        if (j + 1 < n && stmt.charAt(j + 1) == c) {
                            text.append(c);
                            j += 2;
                            continue;
                        }
                        break;
                    }
                    text.append(stmt.charAt(j));
                    j++;
                }
                toks.add(new Token(c == '\'' ? STRING : IDENT, text.toString()));
                i = j + 1;
            } else if (c == '[') {
                int end = stmt.indexOf(']', i + 1);
                int stop = end < 0 ? n : end;
                toks.add(new Token(IDENT, stmt.substring(i + 1, stop)));
                i = stop + 1;
            } else if (isWordChar(c)) {
                int j = i;
                while (j < n && isWordChar(stmt.charAt(j))) j++;
                toks.add(new Token(WORD, stmt.substring(i, j)));
                i = j;
            } else {
                toks.add(new Token(PUNCT, String.valueOf(c)));
                i++;
            }
        }
        return toks;
    }

    // ---- 읽기 전용 가드 ----

    private static final Set<String> WRITE_WORDS = new HashSet<>(Arrays.asList(
            "INSERT", "UPDATE", "DELETE", "REPLACE", "CREATE", "DROP", "ALTER", "ATTACH", "DETACH", "VACUUM",
            "REINDEX", "ANALYZE", "PRAGMA", "BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE"));

    private static final Set<String> READ_PRAGMAS = new HashSet<>(Arrays.asList(
            "user_version", "schema_version", "application_id", "journal_mode", "foreign_keys", "busy_timeout",
            "page_count", "page_size", "freelist_count", "encoding", "auto_vacuum", "synchronous", "database_list",
            "collation_list", "compile_options", "data_version", "integrity_check", "quick_check", "foreign_key_check"));

    private static final Set<String> READ_PRAGMAS_WITH_ARG = new HashSet<>(Arrays.asList(
            "table_info", "table_xinfo", "index_list", "index_info", "index_xinfo", "foreign_key_list",
            "integrity_check", "quick_check", "foreign_key_check"));

    /** query에 허용하는 SQL인지: 문장 하나, SELECT·WITH(안에 쓰기 키워드 없음) 또는 읽기 PRAGMA */
    public static boolean isReadOnlySql(String sql) {
        if (sql == null) return false;
        List<String> stmts = splitStatements(sql);
        if (stmts.size() != 1) return false;
        List<Token> toks = tokenize(stmts.get(0));
        if (toks.isEmpty() || toks.get(0).kind != WORD) return false;
        String first = toks.get(0).upper;
        if (first.equals("SELECT") || first.equals("WITH")) {
            for (int k = 0; k < toks.size(); k++) {
                Token t = toks.get(k);
                if (t.kind != WORD || !WRITE_WORDS.contains(t.upper)) continue;
                if (t.upper.equals("REPLACE") && k + 1 < toks.size() && toks.get(k + 1).text.equals("(")) continue;
                return false;
            }
            return true;
        }
        if (first.equals("PRAGMA")) {
            int k = 1;
            if (k + 1 < toks.size() && toks.get(k + 1).text.equals(".")) k += 2;
            if (k >= toks.size() || !toks.get(k).isName()) return false;
            String name = toks.get(k).text.toLowerCase(Locale.ROOT);
            List<Token> rest = toks.subList(k + 1, toks.size());
            if (rest.isEmpty()) return READ_PRAGMAS.contains(name);
            for (Token t : rest) if (t.text.equals("=")) return false;
            boolean isCall = rest.size() == 3 && rest.get(0).text.equals("(") && rest.get(2).text.equals(")")
                    && rest.get(1).kind != PUNCT;
            return isCall && READ_PRAGMAS_WITH_ARG.contains(name);
        }
        return false;
    }

    // ---- 바뀐 테이블 ----

    private static String nameAt(List<Token> toks, int k) {
        if (k >= toks.size() || !toks.get(k).isName()) return null;
        if (k + 1 < toks.size() && toks.get(k + 1).text.equals(".")) {
            if (k + 2 >= toks.size() || !toks.get(k + 2).isName()) return null;
            return toks.get(k + 2).text.toLowerCase(Locale.ROOT);
        }
        return toks.get(k).text.toLowerCase(Locale.ROOT);
    }

    private static String w(List<Token> toks, int k) {
        return k < toks.size() && toks.get(k).kind == WORD ? toks.get(k).upper : "";
    }

    private static int skipWords(List<Token> toks, int k, String... words) {
        int j = k;
        for (String word : words) {
            if (!w(toks, j).equals(word)) return k;
            j++;
        }
        return j;
    }

    private static final Set<String> OR_ACTIONS = new HashSet<>(Arrays.asList("ROLLBACK", "ABORT", "REPLACE", "FAIL", "IGNORE"));

    /** 문장 하나가 바꾸는 테이블 이름(소문자). 모르는 모양이면 null */
    public static String extractMutatedTable(String stmt) {
        List<Token> toks = tokenize(stmt);
        int k;
        switch (w(toks, 0)) {
            case "INSERT":
                k = 1;
                if (w(toks, k).equals("OR") && OR_ACTIONS.contains(w(toks, k + 1))) k += 2;
                return w(toks, k).equals("INTO") ? nameAt(toks, k + 1) : null;
            case "REPLACE":
                return w(toks, 1).equals("INTO") ? nameAt(toks, 2) : null;
            case "UPDATE":
                k = 1;
                if (w(toks, k).equals("OR") && OR_ACTIONS.contains(w(toks, k + 1))) k += 2;
                return nameAt(toks, k);
            case "DELETE":
                return w(toks, 1).equals("FROM") ? nameAt(toks, 2) : null;
            case "CREATE": {
                k = 1;
                if (w(toks, k).equals("TEMP") || w(toks, k).equals("TEMPORARY")) k++;
                if (w(toks, k).equals("TABLE")) return nameAt(toks, skipWords(toks, k + 1, "IF", "NOT", "EXISTS"));
                if (w(toks, k).equals("UNIQUE")) k++;
                if (w(toks, k).equals("INDEX")) {
                    for (int j = k + 1; j < toks.size(); j++) {
                        if (toks.get(j).kind == WORD && toks.get(j).upper.equals("ON")) return nameAt(toks, j + 1);
                    }
                    return null;
                }
                return null;
            }
            case "DROP":
                if (w(toks, 1).equals("TABLE")) return nameAt(toks, skipWords(toks, 2, "IF", "EXISTS"));
                return null;
            case "ALTER":
                return w(toks, 1).equals("TABLE") ? nameAt(toks, 2) : null;
            default:
                return null;
        }
    }

    /** batch 문장들이 바꾸는 테이블 목록(정렬, 중복 없음). 하나라도 모르면 ["*"] */
    public static List<String> extractMutatedTables(List<String> statements) {
        TreeSet<String> set = new TreeSet<>();
        for (String sql : statements) {
            for (String stmt : splitStatements(sql)) {
                String t = extractMutatedTable(stmt);
                if (t == null) return Collections.singletonList("*");
                set.add(t);
            }
        }
        return new ArrayList<>(set);
    }

    private static final Set<String> BATCH_FIRST_WORDS = new HashSet<>(Arrays.asList(
            "INSERT", "UPDATE", "DELETE", "REPLACE", "CREATE", "DROP", "ALTER"));

    /** batch 항목으로 받을 수 없는 문장이면 이유, 받을 수 있으면 null */
    public static String batchStatementError(String sql) {
        if (sql == null) return "batch 항목 하나에는 SQL 문장 하나만 넣을 수 있습니다";
        List<String> stmts = splitStatements(sql);
        if (stmts.size() != 1) return "batch 항목 하나에는 SQL 문장 하나만 넣을 수 있습니다";
        List<Token> toks = tokenize(stmts.get(0));
        String first = w(toks, 0);
        if (!BATCH_FIRST_WORDS.contains(first)) {
            return "batch에서 실행할 수 없는 문장입니다: " + (first.isEmpty() ? "?" : first);
        }
        if (("INSERT".equals(first) || "UPDATE".equals(first)) && "OR".equals(w(toks, 1)) && "ROLLBACK".equals(w(toks, 2))) {
            return "batch 안에서는 OR ROLLBACK을 쓸 수 없습니다 (오류 시 batch 전체가 취소됩니다)";
        }
        return null;
    }

    // ---- 마이그레이션 파일 ----

    private static final Pattern MIGRATION_NAME = Pattern.compile("^(\\d{3})_[A-Za-z0-9_-]+\\.sql$");

    /** "NNN_설명.sql" → 번호 (형식이 아니면 -1) */
    public static int migrationVersion(String fileName) {
        Matcher m = MIGRATION_NAME.matcher(fileName);
        return m.matches() ? Integer.parseInt(m.group(1)) : -1;
    }

    /** 파일 이름들 → 번호순. 형식이 아닌 이름은 버리고, 1부터 빈칸 없이 이어지지 않으면 IllegalStateException */
    public static List<String> sortMigrationNames(String[] names) {
        List<String> list = new ArrayList<>();
        if (names != null) for (String nm : names) if (migrationVersion(nm) >= 0) list.add(nm);
        list.sort((a, b) -> Integer.compare(migrationVersion(a), migrationVersion(b)));
        for (int i = 0; i < list.size(); i++) {
            if (migrationVersion(list.get(i)) != i + 1) {
                throw new IllegalStateException("마이그레이션 번호가 이어지지 않습니다: " + list.get(i)
                        + " (기대 " + String.format(Locale.ROOT, "%03d", i + 1) + ")");
            }
        }
        return list;
    }

    // ---- 계정 파일 ----

    public static boolean isValidAccount(String account) {
        return GUEST.equals(account) || (account != null && account.matches("^[0-9a-f]{64}$"));
    }

    /** JS String.prototype.trim()이 지우는 공백인지 (WhiteSpace + LineTerminator) */
    static boolean isJsTrimSpace(char c) {
        return c <= '\u0020' && (c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\u000B' || c == '\f')
                || c == '\u00A0' || c == '\uFEFF' || c == '\u2028' || c == '\u2029' || c == '\u3000'
                || Character.getType(c) == Character.SPACE_SEPARATOR;
    }

    /** JS String.prototype.trim()과 같은 앞뒤 공백 제거 (Java trim()은 NBSP·BOM·전각 공백을 남김) */
    static String trimUnicode(String s) {
        int start = 0;
        int end = s.length();
        while (start < end && isJsTrimSpace(s.charAt(start))) start++;
        while (end > start && isJsTrimSpace(s.charAt(end - 1))) end--;
        return s.substring(start, end);
    }

    /** 계정 아이디 정규화(앞뒤 공백 제거 + 소문자) 뒤 SHA-256 64자리 hex (types.ts computeAccountHash와 같음) */
    public static String accountHash(String userId) {
        String norm = userId == null ? "" : trimUnicode(userId).toLowerCase(Locale.ROOT);
        if (norm.isEmpty()) throw new IllegalArgumentException("계정 아이디가 비어 있습니다");
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(norm.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    public static String accountTag(String hash) {
        return hash.substring(0, 8);
    }

    /** DB 파일 이름. index 1 = hs_app_<tag>.db, 2 이상 = hs_app_<tag>_<index>.db, 게스트 = hs_app_guest.db */
    public static String accountFileName(String account, int index) {
        if (GUEST.equals(account)) return "hs_app_guest.db";
        String tag = accountTag(account);
        return index <= 1 ? "hs_app_" + tag + ".db" : "hs_app_" + tag + "_" + index + ".db";
    }
}
