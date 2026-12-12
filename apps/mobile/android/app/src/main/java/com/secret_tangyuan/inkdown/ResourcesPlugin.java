package com.secret_tangyuan.inkdown;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 运行时资源（模型权重）的下载与校验。
 *
 * 小安装包里没有模型：装完只有应用本体，权重在第一次使用时从网络取。
 * 清单是一份 resources.json，形状与桌面端一致：
 *
 * <pre>
 * { "version": "…",
 *   "files": [ { "name": "vlm-v2-q4.gguf", "size": 534701792, "sha256": "…" } ] }
 * </pre>
 *
 * 地址拼法是"基址 + 文件名"，所以基址可以换成任何服务器。
 *
 * 安卓上只下权重：推理运行库必须留在 jniLibs 里 ——
 * Android 10 起应用不能在私有目录执行文件，只有原生库目录可以。
 * 清单里标着 platforms 的条目会按平台筛掉，桌面端的运行库压缩包安卓拿不到。
 */
@CapacitorPlugin(name = "Resources")
public class ResourcesPlugin extends Plugin {

    /** 资源目录名（应用私有目录下的） */
    private static final String RESOURCE_DIR = "resources";
    /** 清单文件名 */
    private static final String MANIFEST = "resources.json";
    /** 分块读写的大小 */
    private static final int BUFFER = 1 << 18;
    /** 这个平台在清单里的名字 */
    private static final String PLATFORM = "android";
    /** 安卓要的两个权重文件（跟推理服务读的文件名一致） */
    private static final String[] WEIGHTS = {"vlm-v2-q4.gguf", "mmproj-Qwen3.5-0.8B-Q8_0.gguf"};

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private volatile boolean downloading;
    private volatile String lastError;
    /** 每个文件已经下载了多少字节 */
    private final java.util.Map<String, Long> progress = new java.util.concurrent.ConcurrentHashMap<>();

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(describe());
    }

    /** 下载缺的文件。立刻返回，下载在后台跑，界面轮询 status 看进度。 */
    @PluginMethod
    public void download(PluginCall call) {
        final String base = call.getString("baseUrl", "");
        if (base == null || base.trim().isEmpty()) {
            call.reject("没给资源地址");
            return;
        }
        if (downloading) {
            call.resolve(describe());
            return;
        }
        downloading = true;
        lastError = null;
        worker.execute(() -> {
            try {
                downloadAll(base.trim());
            } catch (Exception e) {
                lastError = e.getMessage() == null ? e.toString() : e.getMessage();
            } finally {
                downloading = false;
            }
        });
        call.resolve(describe());
    }

    /**
     * 取一下清单，不下载文件。
     *
     * 清单只有几 KB：界面要说出"要下多少、缺哪些"，先拿清单比先下六百多兆轻得多。
     */
    @PluginMethod
    public void manifest(PluginCall call) {
        final String base = call.getString("baseUrl", "");
        if (base == null || base.trim().isEmpty()) {
            call.reject("没给资源地址");
            return;
        }
        worker.execute(() -> {
            try {
                File dir = resourceDir();
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("建不了目录：" + dir);
                JSONObject manifest = fetchJson(base.trim() + "/resources.json");
                FileOutputStream out = new FileOutputStream(new File(dir, MANIFEST));
                try {
                    out.write(manifest.toString().getBytes("UTF-8"));
                } finally {
                    out.close();
                }
                lastError = null;
            } catch (Exception e) {
                lastError = e.getMessage() == null ? e.toString() : e.getMessage();
            }
            call.resolve(describe());
        });
    }

    /** 删掉下载下来的权重，腾地方。 */
    @PluginMethod
    public void delete(PluginCall call) {
        deleteRecursively(resourceDir());
        progress.clear();
        lastError = null;
        call.resolve(describe());
    }

    // ---------- 状态 ----------

    private JSObject describe() {
        JSObject result = new JSObject();
        try {
            fillStatus(result);
        } catch (Exception e) {
            // 状态算不出来也得给界面一个能看的东西
            lastError = e.getMessage() == null ? e.toString() : e.getMessage();
        }
        return result;
    }

    /** 算状态并写进 result。 */
    private void fillStatus(JSObject result) throws JSONException {
        File dir = resourceDir();
        result.put("dir", dir.getAbsolutePath());
        JSONArray files = new JSONArray();
        JSONArray missing = new JSONArray();
        boolean installed = true;
        JSONObject manifest = readManifest();
        if (manifest == null) {
            // 还没下过清单：只看得见安装包里自带的权重
            installed = bundledOnly();
        } else {
            JSONArray list = manifest.optJSONArray("files");
            if (list == null) {
                installed = false;
            } else {
                for (int i = 0; i < list.length(); i++) {
                    JSONObject file = list.optJSONObject(i);
                    if (file == null) continue;
                    if (!wantedBy(file)) continue;
                    String name = file.optString("name", "");
                    long size = file.optLong("size", 0);
                    File target = new File(dir, name);
                    boolean present = target.exists() && target.length() == size;
                    // 完整安装包里已经带着的也算有：那种用户不用下载，
                    // 界面也不该说"还没下载"
                    if (!present && hasBundled(file)) {
                        present = true;
                    }
                    if (!present) {
                        missing.put(name);
                        installed = false;
                    }
                    // 用 JSObject 而不是 JSONObject：JSObject 的 put 不抛检查异常
                    JSObject state = new JSObject();
                    state.put("name", name);
                    state.put("size", size);
                    state.put("present", present);
                    Long done = progress.get(name);
                    state.put("downloaded", done != null ? done.longValue() : (present ? size : 0));
                    files.put(state);
                }
            }
        }
        result.put("installed", installed);
        result.put("files", files);
        result.put("missing", missing);
        result.put("downloading", downloading);
        result.put("error", lastError == null ? JSONObject.NULL : lastError);
    }

    /**
     * 安装包里自带的权重是不是齐的。
     *
     * 完整包的用户装完就能用，不用下任何东西。
     */
    private boolean bundledOnly() {
        try {
            String[] names = getContext().getAssets().list("llama");
            if (names == null) return false;
            boolean model = false;
            boolean mmproj = false;
            for (String name : names) {
                if (name.equals(WEIGHTS[0])) model = true;
                if (name.equals(WEIGHTS[1])) mmproj = true;
            }
            return model && mmproj;
        } catch (Exception e) {
            return false;
        }
    }

    /** 资源目录：应用私有目录下的 resources。 */
    private File resourceDir() {
        return new File(getContext().getFilesDir(), RESOURCE_DIR);
    }

    /**
     * 这个文件要不要在安卓上下载。
     *
     * 清单里可以写 platforms 限定平台（比如桌面端的运行库压缩包安卓用不上）。
     * 没写就是都要。
     */
    private static boolean wantedBy(JSONObject file) {
        JSONArray platforms = file.optJSONArray("platforms");
        if (platforms == null) return true;
        for (int i = 0; i < platforms.length(); i++) {
            if (PLATFORM.equals(platforms.optString(i, ""))) return true;
        }
        return false;
    }

    /**
     * 完整安装包里已经带着这个文件吗。
     *
     * 安卓的完整包把权重放在 assets/llama 里：装完就有，不用下载。
     */
    private boolean hasBundled(JSONObject file) {
        String name = file.optString("bundled", "");
        if (name.isEmpty()) return false;
        try {
            String[] names = getContext().getAssets().list("llama");
            if (names == null) return false;
            for (String candidate : names) {
                if (candidate.equals(name)) return true;
            }
        } catch (Exception e) {
            return false;
        }
        return false;
    }

    /** 本地缓存的清单（下载时一起存下来，断网也能看状态）。 */
    private JSONObject readManifest() {
        File file = new File(resourceDir(), MANIFEST);
        if (!file.exists()) return null;
        try {
            InputStream in = new FileInputStream(file);
            try {
                byte[] data = readAll(in);
                return new JSONObject(stripBom(new String(data, "UTF-8")));
            } finally {
                in.close();
            }
        } catch (Exception e) {
            return null;
        }
    }

    // ---------- 下载 ----------

    private void downloadAll(String base) throws Exception {
        File dir = resourceDir();
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("建不了目录：" + dir);

        String manifestUrl = base + "/resources.json";
        JSONObject manifest = fetchJson(manifestUrl);
        FileOutputStream out = new FileOutputStream(new File(dir, MANIFEST));
        try {
            out.write(manifest.toString().getBytes("UTF-8"));
        } finally {
            out.close();
        }

        JSONArray files = manifest.optJSONArray("files");
        if (files == null) return;
        for (int i = 0; i < files.length(); i++) {
            JSONObject file = files.optJSONObject(i);
            if (file == null) continue;
            if (!wantedBy(file)) continue;
            String name = file.optString("name", "");
            long size = file.optLong("size", 0);
            String sha256 = file.optString("sha256", "");
            File target = new File(dir, name);
            if (target.exists() && target.length() == size) continue;
            // 完整安装包里已经带着的不要重复下载
            if (hasBundled(file)) continue;
            downloadFile(base + "/" + name, target, size, sha256, name);
        }
    }

    /** 下载一个文件：断点续传 + 校验 sha256。 */
    private void downloadFile(String url, File target, long size, String sha256, String name)
            throws Exception {
        File part = new File(target.getAbsolutePath() + ".part");
        long done = part.exists() ? part.length() : 0;
        if (done > size) {
            part.delete();
            done = 0;
        }

        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        if (done > 0) connection.setRequestProperty("Range", "bytes=" + done + "-");
        int code = connection.getResponseCode();
        if (code != 200 && code != 206) {
            connection.disconnect();
            throw new Exception("下载 " + name + " 失败：HTTP " + code);
        }
        // 服务端不支持续传时会从头给，这时半截要丢掉
        if (done > 0 && code != 206) {
            part.delete();
            done = 0;
        }

        RandomAccessFile file = new RandomAccessFile(part, "rw");
        try {
            file.seek(done);
            InputStream in = connection.getInputStream();
            try {
                byte[] buffer = new byte[BUFFER];
                int read;
                while ((read = in.read(buffer)) > 0) {
                    file.write(buffer, 0, read);
                    done += read;
                    progress.put(name, done);
                }
            } finally {
                in.close();
            }
        } finally {
            file.close();
            connection.disconnect();
        }

        long actual = part.length();
        if (actual != size) {
            throw new Exception(name + " 大小不对：要 " + size + " 字节，实际 " + actual);
        }
        String digest = sha256Of(part);
        if (!digest.equalsIgnoreCase(sha256)) {
            part.delete();
            throw new Exception(name + " 校验不过，文件可能坏了");
        }
        if (target.exists()) target.delete();
        if (!part.renameTo(target)) {
            throw new Exception(name + " 改不了文件名");
        }
        progress.remove(name);
    }

    private JSONObject fetchJson(String url) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        try {
            int code = connection.getResponseCode();
            if (code != 200) throw new Exception("取不到资源清单：HTTP " + code);
            InputStream in = connection.getInputStream();
            try {
                byte[] data = readAll(in);
                return new JSONObject(stripBom(new String(data, "UTF-8")));
            } finally {
                in.close();
            }
        } finally {
            connection.disconnect();
        }
    }

    private static byte[] readAll(InputStream in) throws Exception {
        java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream();
        byte[] chunk = new byte[BUFFER];
        int read;
        while ((read = in.read(chunk)) > 0) buffer.write(chunk, 0, read);
        return buffer.toByteArray();
    }

    /** 算文件的 sha256。 */
    private static String sha256Of(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        InputStream in = new FileInputStream(file);
        try {
            byte[] buffer = new byte[BUFFER];
            int read;
            while ((read = in.read(buffer)) > 0) digest.update(buffer, 0, read);
        } finally {
            in.close();
        }
        StringBuilder out = new StringBuilder();
        for (byte b : digest.digest()) out.append(String.format("%02x", b));
        return out.toString();
    }

    /** 去掉开头的 BOM：JSON 解析器不认那三个字节。 */
    private static String stripBom(String text) {
        if (text.length() > 0 && text.charAt(0) == 0xFEFF) return text.substring(1);
        return text;
    }

    private void deleteRecursively(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteRecursively(child);
        }
        file.delete();
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
        super.handleOnDestroy();
    }
}
