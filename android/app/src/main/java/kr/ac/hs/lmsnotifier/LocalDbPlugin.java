package kr.ac.hs.lmsnotifier;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 웹 화면용 LocalDb 브리지 (src/db/nativeDriver.ts). SQL을 해석하지 않고 LocalDbHelper로 실행만 한다.
 * 메서드를 바꾸면 nativeDriver.ts의 LocalDbPluginInterface도 함께 고칠 것.
 * 모든 메서드는 account('guest' 또는 계정 아이디 SHA-256 64자리)로 파일을 고른다. 아이디 원문은 받지 않는다.
 */
@CapacitorPlugin(name = "LocalDb")
public class LocalDbPlugin extends Plugin {
    static final String CHANGE_EVENT = "localDbChange";

    private final LocalDbHelper.ChangeListener changeListener = (seq, tables, account, deleted) -> {
        JSObject e = new JSObject();
        e.put("seq", seq);
        e.put("tables", new JSONArray(tables));
        e.put("account", account);
        if (deleted) e.put("deleted", true);
        notifyListeners(CHANGE_EVENT, e);
    };

    private LocalDbHelper db() {
        return LocalDbHelper.get(getContext());
    }

    @Override
    public void load() {
        db().addListener(changeListener);
    }

    @Override
    protected void handleOnDestroy() {
        db().removeListener(changeListener);
    }

    @PluginMethod
    public void query(PluginCall call) {
        try {
            JSONArray rows = db().query(call.getString("account"), call.getString("sql"), call.getData().optJSONArray("params"));
            JSObject ret = new JSObject();
            ret.put("rows", rows);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    @PluginMethod
    public void batch(PluginCall call) {
        try {
            JSONObject r = db().batch(call.getString("account"), call.getData().optJSONArray("statements"));
            call.resolve(JSObject.fromJSONObject(r));
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    @PluginMethod
    public void changes(PluginCall call) {
        try {
            // 큰 숫자는 Long으로 오므로 optLong (.claude/rules/android.md)
            long since = call.getData().optLong("since", 0);
            LocalDbHelper h = db();
            long seq;
            List<String> tables;
            synchronized (h) {
                seq = h.currentSeq();
                tables = h.changesSince(since);
            }
            JSObject ret = new JSObject();
            ret.put("seq", seq);
            ret.put("tables", new JSONArray(tables));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    @PluginMethod
    public void deleteAccount(PluginCall call) {
        try {
            boolean deleted = db().deleteAccount(call.getString("account"));
            JSObject ret = new JSObject();
            ret.put("deleted", deleted);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    /** 오류 문구에 값(params)은 넣지 않는다: SQLite 오류 문구와 우리 검사 문구만 */
    private static String message(Exception e) {
        String m = e.getMessage();
        return m == null ? e.getClass().getSimpleName() : m;
    }
}
