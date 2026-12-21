package kr.ac.hs.lmsnotifier;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 학교 새 글 출처 목록 파서 (백그라운드 워커용). 앱(TS)의 parseBoardList(homepageScraper.ts),
 * parseHslibList·parseSwNoticeList·parseSwProgramList·parseJobBoard·parseJobPosting·parseRss(services/schoolSources.ts)와
 * 같은 글 번호·제목을 내야 한다: 번호가 다르면 워커와 앱이 같은 글을 따로 알림. npm test의 Test 59가 두 쪽을 비교한다.
 *
 * 워커는 알림에 쓸 글 번호와 제목만 필요해서 작성자·날짜·주소는 읽지 않는다.
 * 안드로이드 클래스(org.json 포함)를 쓰지 않아 javac만으로 테스트할 수 있다.
 */
public final class SchoolNoticeParser {
    private SchoolNoticeParser() {}

    public static final class Notice {
        public final String sourceId;
        public final String no;
        public final String title;

        Notice(String sourceId, String no, String title) {
            this.sourceId = sourceId;
            this.no = no;
            this.title = title;
        }
    }

    /** JS 정규식 \s와 trim()이 공백으로 보는 문자 (TodoListParser와 같음) */
    private static final String WS = "[\\t\\n\\u000B\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]";
    private static final Pattern WS_RUN = Pattern.compile(WS + "+");
    private static final Pattern TAG = Pattern.compile("<[^>]*>");
    private static final Pattern BR = Pattern.compile("(?i)<br" + WS + "*/?>");
    private static final Pattern NUM_ENTITY = Pattern.compile("(?i)&#(x[0-9a-f]+|\\d+);");

    // K2Web (homepageScraper.parseBoardList)
    private static final Pattern TBODY = Pattern.compile("<tbody[^>]*>([\\s\\S]*?)</tbody>");
    private static final Pattern TR = Pattern.compile("<tr\\b");
    private static final Pattern LI = Pattern.compile("<li\\b");
    private static final Pattern IS_ARTICLE = Pattern.compile("jf_viewArtcl\\(|/artclView\\.do");
    private static final Pattern CARD_LINK = Pattern.compile("class=\"artclLinkView\"");
    private static final Pattern K2_CALL = Pattern.compile("jf_viewArtcl\\('[^']*'," + WS + "*'\\d+'," + WS + "*'(\\d+)'(?:," + WS + "*'([^']*)')?\\)");
    private static final Pattern K2_HREF = Pattern.compile("href=\"[^\"]*/bbs/[A-Za-z_0-9]+/\\d+/(\\d+)/artclView\\.do[^\"]*\"");
    private static final Pattern K2_CARD_TITLE = Pattern.compile("class=\"artclTitle\"[^>]*>([\\s\\S]*?)</div>");
    private static final Pattern K2_STRONG = Pattern.compile("<strong>([\\s\\S]*?)</strong>");
    private static final Pattern K2_TITLE_CELL = Pattern.compile("class=\"_artclTdTitle\"[^>]*>([\\s\\S]*?)</td>");
    private static final Pattern SPAN_BLOCK = Pattern.compile("<span[\\s\\S]*?</span>");

    // 도서관
    private static final Pattern LIB_GO = Pattern.compile("go_view\\('(\\d+)'" + WS + "*," + WS + "*'([a-z_]+)'\\)");
    private static final Pattern LIB_A = Pattern.compile("<a\\b[^>]*>([\\s\\S]*?)</a>");
    private static final Pattern LIB_SPAN = Pattern.compile("<span class=[\"'](?:socialHSLIB|icon_list_new)[\"'][^>]*>[\\s\\S]*?</span>");

    // SW사업단
    private static final Pattern SW_LINK = Pattern.compile("href=\"(?:https?://swuniv\\.hs\\.ac\\.kr)?/07_01/(\\d+)(?:[?#][^\"]*)?\"");
    private static final Pattern SW_TI = Pattern.compile("<span class=\"ti\">([\\s\\S]*?)</span>");
    private static final Pattern SW_CARD = Pattern.compile("<a\\b[^>]*\\bhref=\"[^\"]*[?&](?:amp;)?wr_id=(\\d+)[^\"]*\"[^>]*>([\\s\\S]*?)</a>");
    private static final Pattern SW_CARD_TI = Pattern.compile("<p class=\"ti\">([\\s\\S]*?)</p>");

    // 한신학보 RSS
    private static final Pattern ITEM = Pattern.compile("<item\\b");
    private static final Pattern RSS_TITLE = Pattern.compile("<title>([\\s\\S]*?)</title>");
    private static final Pattern RSS_LINK = Pattern.compile("<link>([\\s\\S]*?)</link>");
    private static final Pattern CDATA = Pattern.compile("^" + WS + "*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>" + WS + "*$");
    private static final Pattern IDXNO = Pattern.compile("idxno=(\\d+)");

    /** 출처 종류(data/schoolSources.ts의 SourceKind)별 파서. 일자리센터 채용은 목록 두 개를 합치므로 parseJobPostings */
    public static List<Notice> parse(String kind, String body, String sourceId) {
        if (body == null) body = "";
        switch (kind) {
            case "k2": return parseBoardList(body, sourceId);
            case "hslib": return parseHslib(body, sourceId);
            case "swNotice": return parseSwNotice(body, sourceId);
            case "swProgram": return parseSwProgram(body, sourceId);
            case "jobBoard": return parseJob(body, sourceId);
            case "jobPosting": return parseJobPostings(sourceId, body);
            case "rss": return parseRss(body, sourceId);
            default: return new ArrayList<>();
        }
    }

    // ---------------------------------------------------------------- K2Web

    public static List<Notice> parseBoardList(String src, String sourceId) {
        List<Notice> out = new ArrayList<>();
        List<String> tableRows = new ArrayList<>();
        Matcher tb = TBODY.matcher(src);
        if (tb.find()) {
            for (String r : piecesAfter(tb.group(1), TR)) if (IS_ARTICLE.matcher(r).find()) tableRows.add(r);
        }
        boolean card = tableRows.isEmpty() && CARD_LINK.matcher(src).find();
        if (tableRows.isEmpty() && !card) return out;
        List<String> rows;
        if (card) {
            rows = new ArrayList<>();
            for (String r : piecesAfter(src, LI)) if (CARD_LINK.matcher(r).find()) rows.add(r);
        } else {
            rows = tableRows;
        }
        for (String row : rows) {
            Matcher call = K2_CALL.matcher(row);
            Matcher href = K2_HREF.matcher(row);
            String no = call.find() ? call.group(1) : href.find() ? href.group(1) : null;
            if (no == null) continue;
            String title;
            if (card) {
                Matcher t = K2_CARD_TITLE.matcher(row);
                title = decodeHomepage(t.find() ? t.group(1) : "");
            } else {
                Matcher strong = K2_STRONG.matcher(row);
                Matcher cell = K2_TITLE_CELL.matcher(row);
                title = decodeHomepage(strong.find() ? strong.group(1)
                        : cell.find() ? SPAN_BLOCK.matcher(cell.group(1)).replaceAll("") : "");
            }
            out.add(new Notice(sourceId, no, title));
        }
        return out;
    }

    // ---------------------------------------------------------------- 도서관·SW사업단

    public static List<Notice> parseHslib(String html, String sourceId) {
        List<Notice> out = new ArrayList<>();
        for (String row : piecesAfter(html, TR)) {
            Matcher go = LIB_GO.matcher(row);
            if (!go.find()) continue;
            Matcher a = LIB_A.matcher(row);
            String inner = a.find() ? a.group(1) : "";
            out.add(new Notice(sourceId, go.group(1), decode(LIB_SPAN.matcher(inner).replaceAll(""))));
        }
        return out;
    }

    public static List<Notice> parseSwNotice(String html, String sourceId) {
        List<Notice> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (String row : piecesAfter(html, TR)) {
            Matcher link = SW_LINK.matcher(row);
            if (!link.find() || seen.contains(link.group(1))) continue;
            seen.add(link.group(1));
            Matcher t = SW_TI.matcher(row);
            out.add(new Notice(sourceId, link.group(1), decode(t.find() ? t.group(1) : "")));
        }
        return out;
    }

    public static List<Notice> parseSwProgram(String html, String sourceId) {
        List<Notice> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        Matcher m = SW_CARD.matcher(html);
        while (m.find()) {
            String no = m.group(1);
            String item = m.group(2);
            if (seen.contains(no)) continue;
            int at = item.indexOf("txtW");
            if (at < 0) continue; // 카드가 아닌 같은 글 링크(배너 등)
            Matcher t = SW_CARD_TI.matcher(item.substring(at));
            if (!t.find()) continue;
            seen.add(no);
            out.add(new Notice(sourceId, no, decode(t.group(1))));
        }
        return out;
    }

    // ---------------------------------------------------------------- 일자리센터 (JSON)

    /** 공지 또는 채용 목록 하나: {code, body:{list:[{id, title, …}]}}. 읽을 수 없으면 빈 목록 */
    public static List<Notice> parseJob(String json, String sourceId) {
        List<Notice> out = new ArrayList<>();
        Object root;
        try {
            root = new Json(json).parse();
        } catch (RuntimeException | StackOverflowError e) { // 아주 깊게 중첩된 이상한 응답도 빈 목록으로
            return out;
        }
        Object body = root instanceof Map ? ((Map<?, ?>) root).get("body") : null;
        Object list = body instanceof Map ? ((Map<?, ?>) body).get("list") : null;
        if (!(list instanceof List)) return out;
        for (Object o : (List<?>) list) {
            if (!(o instanceof Map)) continue;
            Map<?, ?> it = (Map<?, ?>) o;
            Object id = it.get("id");
            Object title = it.get("title");
            if (id == null || !truthy(title)) continue;
            out.add(new Notice(sourceId, jsString(id), unescape(jsString(title))));
        }
        return out;
    }

    /** 채용: 추천채용(따로 오는 목록)과 일반 목록을 합쳐 번호 큰 순으로 (같은 번호는 일반 목록 것) */
    public static List<Notice> parseJobPostings(String sourceId, String... jsons) {
        Map<String, Notice> byNo = new LinkedHashMap<>();
        for (int i = jsons.length - 1; i >= 0; i--) {
            for (Notice n : parseJob(jsons[i], sourceId)) byNo.put(n.no, n);
        }
        List<Notice> out = new ArrayList<>(byNo.values());
        out.sort((a, b) -> Long.compare(toLong(b.no), toLong(a.no)));
        return out;
    }

    // ---------------------------------------------------------------- 한신학보 RSS

    public static List<Notice> parseRss(String xml, String sourceId) {
        List<Notice> out = new ArrayList<>();
        for (String item : piecesAfter(xml, ITEM)) {
            String link = rssTag(item, RSS_LINK);
            Matcher no = IDXNO.matcher(link);
            if (!no.find()) continue;
            out.add(new Notice(sourceId, no.group(1), rssTag(item, RSS_TITLE)));
        }
        return out;
    }

    private static String rssTag(String item, Pattern p) {
        Matcher m = p.matcher(item);
        if (!m.find()) return "";
        Matcher c = CDATA.matcher(m.group(1));
        return c.find() ? unescape(c.group(1)) : decode(m.group(1));
    }

    // ---------------------------------------------------------------- 새 글 판단

    /**
     * 새 글: 이전에 본 가장 큰 번호보다 큰 글 (homepageScraper.findNewNotices와 같음).
     * lastSeen이 없으면(0 이하) 처음 받는 출처라 알리지 않는다. 같은 번호는 한 번만.
     */
    public static List<Notice> findNew(List<Notice> list, long lastSeen) {
        List<Notice> out = new ArrayList<>();
        if (lastSeen <= 0) return out;
        Set<String> seen = new HashSet<>();
        for (Notice n : list) {
            if (toLong(n.no) <= lastSeen || seen.contains(n.no)) continue;
            seen.add(n.no);
            out.add(n);
        }
        return out;
    }

    /** 목록에서 가장 큰 글 번호 (빈 목록이면 0) */
    public static long maxNo(List<Notice> list) {
        long max = 0;
        for (Notice n : list) max = Math.max(max, toLong(n.no));
        return max;
    }

    static long toLong(String s) {
        try {
            return Long.parseLong(jsTrim(s)); // JS Number(' 5647 ')처럼 앞뒤 공백은 무시
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    // ---------------------------------------------------------------- 글자 처리

    /** JS의 str.split(re).slice(1)과 같음 (Java split은 맨 앞에서 맞으면 빈 조각을 만들지 않아 직접 나눔) */
    static List<String> piecesAfter(String s, Pattern sep) {
        List<String> out = new ArrayList<>();
        Matcher m = sep.matcher(s);
        int start = -1;
        while (m.find()) {
            if (start >= 0) out.add(s.substring(start, m.start()));
            start = m.end();
        }
        if (start >= 0) out.add(s.substring(start));
        return out;
    }

    /** homepageScraper.ts decode: 태그 지우기 → 엔티티 → 공백 */
    static String decodeHomepage(String s) {
        return unescape(TAG.matcher(s).replaceAll(""));
    }

    /** services/schoolSources.ts decode: <br>은 공백, 태그 지우기 → 엔티티 → 공백 */
    static String decode(String s) {
        return unescape(TAG.matcher(BR.matcher(s).replaceAll(" ")).replaceAll(""));
    }

    /** services/schoolSources.ts unescape (homepageScraper.ts decode의 엔티티 부분과 같은 순서) */
    static String unescape(String s) {
        s = s.replace("&nbsp;", " ")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&apos;", "'");
        Matcher m = NUM_ENTITY.matcher(s);
        StringBuffer sb = new StringBuffer();
        while (m.find()) m.appendReplacement(sb, Matcher.quoteReplacement(fromCode(m.group(1), m.group(0))));
        m.appendTail(sb);
        s = sb.toString().replace("&amp;", "&");
        return jsTrim(WS_RUN.matcher(s).replaceAll(" "));
    }

    /** homepageScraper.fromCode: 숫자 엔티티 → 글자, 범위 밖이면 원문 */
    static String fromCode(String d, String raw) {
        boolean hex = d.charAt(0) == 'x' || d.charAt(0) == 'X';
        String digits = hex ? d.substring(1) : d;
        String trimmed = digits.replaceFirst("^0+(?=.)", "");
        if (trimmed.length() > 8) return raw;
        long n = Long.parseLong(trimmed, hex ? 16 : 10);
        return n > 0 && n <= 0x10FFFF ? new String(Character.toChars((int) n)) : raw;
    }

    static String jsTrim(String s) {
        return s.replaceAll("^" + WS + "+|" + WS + "+$", "");
    }

    // ---------------------------------------------------------------- 작은 JSON 읽기 (org.json 없이)

    private static boolean truthy(Object v) {
        if (v == null || Boolean.FALSE.equals(v)) return false;
        if (v instanceof String) return !((String) v).isEmpty();
        if (v instanceof Double) return (Double) v != 0 && !((Double) v).isNaN();
        return true;
    }

    /** JS String(v): 정수인 숫자는 소수점 없이 */
    private static String jsString(Object v) {
        if (v instanceof Double) {
            double d = (Double) v;
            if (d == Math.rint(d) && Math.abs(d) < 1e15) return String.valueOf((long) d);
            return String.valueOf(d);
        }
        return String.valueOf(v);
    }

    /** 객체 → LinkedHashMap, 배열 → ArrayList, 숫자 → Double, 문자열·true/false·null */
    static final class Json {
        private final String s;
        private int i;

        Json(String s) {
            this.s = s == null ? "" : s;
        }

        Object parse() {
            ws();
            Object v = value();
            ws();
            if (i != s.length()) throw new IllegalArgumentException("trailing");
            return v;
        }

        private void ws() {
            while (i < s.length() && " \t\n\r".indexOf(s.charAt(i)) >= 0) i++;
        }

        private Object value() {
            if (i >= s.length()) throw new IllegalArgumentException("end");
            char c = s.charAt(i);
            if (c == '{') {
                Map<String, Object> m = new LinkedHashMap<>();
                i++;
                ws();
                if (peek('}')) return m;
                while (true) {
                    ws();
                    String k = string();
                    ws();
                    expect(':');
                    ws();
                    m.put(k, value());
                    ws();
                    if (peek('}')) return m;
                    expect(',');
                }
            }
            if (c == '[') {
                List<Object> l = new ArrayList<>();
                i++;
                ws();
                if (peek(']')) return l;
                while (true) {
                    ws();
                    l.add(value());
                    ws();
                    if (peek(']')) return l;
                    expect(',');
                }
            }
            if (c == '"') return string();
            if (s.startsWith("true", i)) { i += 4; return Boolean.TRUE; }
            if (s.startsWith("false", i)) { i += 5; return Boolean.FALSE; }
            if (s.startsWith("null", i)) { i += 4; return null; }
            int st = i;
            while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
            if (st == i) throw new IllegalArgumentException("value");
            return Double.parseDouble(s.substring(st, i));
        }

        private boolean peek(char c) {
            if (i < s.length() && s.charAt(i) == c) {
                i++;
                return true;
            }
            return false;
        }

        private void expect(char c) {
            if (!peek(c)) throw new IllegalArgumentException("expected " + c);
        }

        private String string() {
            expect('"');
            StringBuilder b = new StringBuilder();
            while (true) {
                if (i >= s.length()) throw new IllegalArgumentException("string");
                char c = s.charAt(i++);
                if (c == '"') return b.toString();
                if (c != '\\') {
                    b.append(c);
                    continue;
                }
                char e = s.charAt(i++);
                switch (e) {
                    case 'n': b.append('\n'); break;
                    case 't': b.append('\t'); break;
                    case 'r': b.append('\r'); break;
                    case 'b': b.append('\b'); break;
                    case 'f': b.append('\f'); break;
                    case 'u':
                        b.append((char) Integer.parseInt(s.substring(i, i + 4), 16));
                        i += 4;
                        break;
                    default: b.append(e); // " \ /
                }
            }
        }
    }
}
