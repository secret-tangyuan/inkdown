package com.secret_tangyuan.inkdown;

import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 更新检测：看看有没有新版本。
 *
 * 清单是一份 latest.json，放在"资源地址"那个基址下（与模型资源同一个地方）：
 *
 * <pre>
 * { "version": "0.1.0-beta.2",
 *   "notes": "这次改了什么",
 *   "publishedAt": "2026-12-08",
 *   "downloads": [ { "label": "Android 小包", "url": "https://…", "size": 123 } ] }
 * </pre>
 *
 * 这里只负责把清单取回来；比版本、挑平台的下载项在前端做 ——
 * 两端规则一样，写一处就够。
 */
@CapacitorPlugin(name = "Update")
public class UpdatePlugin extends Plugin {

    /** 清单文件名 */
    private static final String MANIFEST = "latest.json";

    @PluginMethod
    public void check(PluginCall call) {
        JSObject result = new JSObject();
        result.put("current", currentVersion());
        try {
            String base = call.getString("baseUrl", "");
            if (base == null || base.trim().isEmpty()) throw new Exception("没给地址");
            JSONObject manifest = fetchJson(base.trim() + "/" + MANIFEST);
            result.put("latest", manifest);
            result.put("error", JSONObject.NULL);
        } catch (Exception e) {
            result.put("latest", JSONObject.NULL);
            result.put("error", e.getMessage() == null ? e.toString() : e.getMessage());
        }
        call.resolve(result);
    }

    /**
     * 用系统浏览器打开一个链接。
     *
     * 更新清单里给的是下载地址，得让用户能在浏览器里下。
     * 只放行 http/https —— 别拿这个命令去开本地文件或别的协议。
     */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("只认 http 与 https 的地址");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
        }
    }

    /** 本机现在的版本号（取自 AndroidManifest）。 */    private String currentVersion() {
        try {
            return getContext()
                    .getPackageManager()
                    .getPackageInfo(getContext().getPackageName(), 0)
                    .versionName;
        } catch (Exception e) {
            return "";
        }
    }

    private JSONObject fetchJson(String url) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(15000);
        try {
            int code = connection.getResponseCode();
            if (code != 200) throw new Exception("更新清单取不到：HTTP " + code);
            InputStream in = connection.getInputStream();
            try {
                java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream();
                byte[] chunk = new byte[4096];
                int read;
                while ((read = in.read(chunk)) > 0) buffer.write(chunk, 0, read);
                String text = new String(buffer.toByteArray(), "UTF-8");
                if (text.length() > 0 && text.charAt(0) == 0xFEFF) text = text.substring(1);
                return new JSONObject(text);
            } finally {
                in.close();
            }
        } finally {
            connection.disconnect();
        }
    }
}
