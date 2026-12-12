package com.secret_tangyuan.inkdown;

import android.content.Context;
import android.content.res.AssetManager;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.ServerSocket;
import java.net.URL;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * 移动端的本地推理服务。
 *
 * 与桌面壳同一套做法：应用自己托管 llama-server，端口每次运行都可能不同，
 * 前端要等地址出来才发请求。
 * 运行库随 APK 的 jniLibs 装好（能执行的地方只有原生库目录），
 * 权重放在 assets 里，首次启动拷进应用私有目录 —— 拷完就不再重拷，
 * 文件大小对得上就跳过。
 */
@CapacitorPlugin(name = "Inference")
public class InferencePlugin extends Plugin {

    private static final String TAG = "InkDownInference";

    /** assets 里权重所在目录 */
    private static final String ASSET_DIR = "llama";
    /** 权重文件名 */
    private static final String MODEL = "vlm-v2-q4.gguf";
    private static final String MMPROJ = "mmproj-Qwen3.5-0.8B-Q8_0.gguf";
    /**
     * 推理服务的可执行文件。
     *
     * Android 10 起，targetSdk 29+ 的应用不能在私有目录里执行文件（sepolicy 的 W^X 限制），
     * 唯一能执行的地方是应用自己的原生库目录。所以运行库随 APK 的 jniLibs 装进去，
     * 由系统解压到 nativeLibraryDir，再从那儿启动。
     * 文件名要能过 jniLibs 的规矩（lib 开头、.so 结尾），它本身是可执行文件。
     */
    private static final String SERVER = "libllama-server-bin.so";
    /** 运行库能跑起来的最低系统版本 */
    private static final int MIN_SDK = 28;
    /**
     * 服务就绪的等待上限（秒）。
     *
     * 手机上要读六百多兆的权重，比桌面慢得多，慢的机器十分钟都不算稀奇。
     * 等的时候界面照常用（端侧符号模型已经能识别），不用急着放弃。
     */
    private static final int READY_TIMEOUT_SECONDS = 600;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private Process server;
    private String endpoint;
    private String lastError;
    /**
     * 现在到哪一步了。
     *
     * 手机上最慢的一段是把六百多兆的权重从安装包里拷出来 ——
     * 以前界面上只有一句"正在加载模型"，其实在拷文件，拷到哪儿没人知道。
     * 现在把阶段与进度如实报出去。
     */
    private volatile String phase = "idle";
    private volatile Double progress;
    private volatile String detail;

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(describe());
    }

    @PluginMethod
    public void start(PluginCall call) {
        worker.execute(() -> {
            JSObject result = new JSObject();
            try {
                if (android.os.Build.VERSION.SDK_INT < MIN_SDK) {
                    // llama.cpp 的安卓运行库按 API 28 编译，老系统上加载不了
                    phase = "missing";
                    detail = "系统版本低于 Android 9，本机跑不了本地模型";
                    result.put("ready", false);
                    result.put("endpoint", nullValue());
                    result.put("error", "系统版本低于 Android 9，本机跑不了本地模型");
                    result.put("logPath", nullValue());
                    result.put("modelPresent", false);
                    call.resolve(result);
                    return;
                }
                phase = "preparing";
                detail = "正在准备模型文件";
                File dir = prepare();
                if (dir == null) {
                    // 没打包模型：不是故障，只是这台设备上还没有小模型
                    // （小安装包里权重靠下载，完整包里随 APK 带着）
                    phase = "missing";
                    detail = "模型文件还没准备好";
                    result.put("ready", false);
                    result.put("endpoint", nullValue());
                    result.put("error", nullValue());
                    result.put("logPath", nullValue());
                    result.put("modelPresent", false);
                } else {
                    result.put("ready", true);
                    result.put("endpoint", startServer(dir));
                    result.put("error", nullValue());
                    result.put("logPath", serverLog().getAbsolutePath());
                    result.put("modelPresent", true);
                    phase = "ready";
                    detail = null;
                    progress = null;
                }
            } catch (Exception e) {
                Log.e(TAG, "启动推理服务失败", e);
                lastError = e.getMessage() == null ? e.toString() : e.getMessage();
                phase = "failed";
                detail = null;
                progress = null;
                result.put("ready", false);
                result.put("endpoint", nullValue());
                result.put("error", lastError);
                result.put("logPath", serverLog().getAbsolutePath());
                result.put("modelPresent", hasModel());
            }
            call.resolve(result);
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopServer();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        stopServer();
        super.handleOnDestroy();
    }

    // ---------- 状态 ----------

    private JSObject describe() {
        JSObject result = new JSObject();
        boolean alive = server != null && server.isAlive();
        result.put("ready", alive && endpoint != null);
        result.put("endpoint", alive ? endpoint : nullValue());
        result.put("error", lastError == null ? nullValue() : lastError);
        result.put("logPath", serverLog().getAbsolutePath());
        result.put("modelPresent", hasModel());
        result.put("phase", phase);
        result.put("progress", progress == null ? nullValue() : progress);
        result.put("detail", detail == null ? nullValue() : detail);
        return result;
    }

    /** JSON 里的 null。JSObject.put 传 null 会把字段整个去掉，前端拿到的就成了 undefined。 */
    private static Object nullValue() {
        return JSONObject.NULL;
    }

    /**
     * 这台设备上有没有小模型。
     *
     * 两种来源都算：完整安装包里的（assets），或者用户下载到私有目录的。
     */
    private boolean hasModel() {
        if (new File(new File(getContext().getFilesDir(), "resources"), MODEL).exists()) return true;
        try {
            String[] names = getContext().getAssets().list(ASSET_DIR);
            if (names == null) return false;
            for (String name : names) {
                if (name.equals(MODEL)) return true;
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    /** 下载来的那两个权重是不是都在。缺一个就起不来，别到了起服务时才报。 */
    private boolean downloadedWeightsReady(File dir) {
        return new File(dir, MODEL).exists() && new File(dir, MMPROJ).exists();
    }

    // ---------- 准备文件 ----------

    /**
     * 把 assets 里的权重拷进应用私有目录。
     *
     * 运行库不用拷：它随 APK 的 jniLibs 装好，由系统解压到原生库目录，
     * 只有权重需要单独放一份可读的文件。
     * manifest.json 里记着每个文件应有的字节数，对得上就跳过，
     * 免得每次启动都重拷六百多兆。
     *
     * @return 权重所在目录；assets 里没有模型时返回 null
     */
    private File prepare() throws IOException, JSONException {
        Context context = getContext();

        // 先看下载的那份：小安装包里没有模型，权重是用户下载到私有目录的
        File downloaded = new File(context.getFilesDir(), "resources");
        if (downloadedWeightsReady(downloaded)) {
            return downloaded;
        }

        AssetManager assets = context.getAssets();
        String[] names = assets.list(ASSET_DIR);
        if (names == null || names.length == 0) return null;

        boolean hasModel = false;
        for (String name : names) {
            if (name.equals(MODEL)) hasModel = true;
        }
        if (!hasModel) return null;

        JSONObject manifest = new JSONObject(readAsset(assets, ASSET_DIR + "/manifest.json"));
        JSONObject sizes = manifest.optJSONObject("files");
        if (sizes == null) return null;

        File dir = new File(context.getFilesDir(), ASSET_DIR);
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("建不了目录：" + dir);

        // 先算一遍要拷多少：manifest 里记着每个文件的字节数，对得上就跳过
        long total = 0;
        long already = 0;
        for (String name : names) {
            if (name.equals("manifest.json")) continue;
            int expected = sizes.optInt(name, -1);
            File target = new File(dir, name);
            if (expected > 0 && target.exists() && target.length() == expected) {
                already += expected;
            } else if (expected > 0) {
                total += expected;
            }
        }

        long copied = 0;
        for (String name : names) {
            if (name.equals("manifest.json")) continue;
            int expected = sizes.optInt(name, -1);
            File target = new File(dir, name);
            if (expected > 0 && target.exists() && target.length() == expected) continue;
            copied += copyAsset(assets, ASSET_DIR + "/" + name, target);
            reportPrepare(already + copied, already + total);
        }
        return dir;
    }

    /**
     * 报一下准备到哪儿了。
     *
     * 进度按字节算：拷了多少 / 一共要拷多少。
     * 界面照着显示百分比，用户知道还要等多久。
     */
    private void reportPrepare(long done, long total) {
        progress = total > 0 ? Math.min(1.0, (double) done / total) : null;
        detail = String.format(
            java.util.Locale.US,
            "正在准备模型文件 %d%%（%d / %d MB）",
            progress == null ? 0 : Math.round(progress * 100),
            done / 1048576,
            total / 1048576
        );
        phase = "preparing";
    }

    private String readAsset(AssetManager assets, String path) throws IOException {
        InputStream in = assets.open(path);
        try {
            BufferedReader reader = new BufferedReader(new InputStreamReader(in, "UTF-8"));
            StringBuilder text = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                text.append(line);
            }
            // 带 BOM 的文件，JSON 解析器不认开头那三个字节
            if (text.length() > 0 && text.charAt(0) == 0xFEFF) {
                text.deleteCharAt(0);
            }            return text.toString();
        } finally {
            in.close();
        }
    }

    /** 把 assets 里的一个文件拷出来，返回拷了多少字节。 */
    private long copyAsset(AssetManager assets, String path, File target) throws IOException {
        Log.i(TAG, "拷出 " + path);
        long copied = 0;
        InputStream in = assets.open(path);
        try {
            OutputStream out = new FileOutputStream(target);
            try {
                byte[] buffer = new byte[1 << 16];
                int read;
                while ((read = in.read(buffer)) > 0) {
                    out.write(buffer, 0, read);
                    copied += read;
                }
            } finally {
                out.close();
            }
        } finally {
            in.close();
        }
        return copied;
    }

    // ---------- 起服务 ----------

    private String startServer(File modelDir) throws Exception {
        stopServer();
        lastError = null;

        // 运行库在原生库目录里，那是唯一允许执行应用文件的地方
        String nativeDir = getContext().getApplicationInfo().nativeLibraryDir;
        File executable = new File(nativeDir, SERVER);
        if (!executable.exists()) throw new IOException("找不到推理服务：" + executable);
        executable.setExecutable(true, false);

        int port = freePort();
        File llamaLog = llamaLog();
        List<String> command = Arrays.asList(
                executable.getAbsolutePath(),
                "-m", new File(modelDir, MODEL).getAbsolutePath(),
                "--mmproj", new File(modelDir, MMPROJ).getAbsolutePath(),
                "--host", "127.0.0.1",
                "--port", String.valueOf(port),
                "-ngl", "0",
                "-c", "4096",
                "--no-webui",
                "--log-file", llamaLog.getAbsolutePath());

        ProcessBuilder builder = new ProcessBuilder(command);
        // 动态链接器在原生库目录里找依赖
        builder.environment().put("LD_LIBRARY_PATH", nativeDir);
        builder.redirectErrorStream(true);
        builder.redirectOutput(ProcessBuilder.Redirect.to(serverLog()));

        Process process = builder.start();
        server = process;

        if (!waitHealthy(port, process)) {
            server = null;
            process.destroyForcibly();
            throw new IOException("推理服务没有就绪：" + tail(serverLog()));
        }
        endpoint = "http://127.0.0.1:" + port;
        return endpoint;
    }

    /** 服务起来之前会一直返回 503，加载完才是 200。 */
    private boolean waitHealthy(int port, Process process) throws InterruptedException {
        phase = "loading";
        detail = "正在把模型读进内存";
        progress = null;
        long deadline = System.currentTimeMillis() + READY_TIMEOUT_SECONDS * 1000L;
        while (System.currentTimeMillis() < deadline) {
            if (!process.isAlive()) return false;
            if (healthy(port)) return true;
            Thread.sleep(500);
        }
        return false;
    }

    private boolean healthy(int port) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL("http://127.0.0.1:" + port + "/health").openConnection();
            connection.setConnectTimeout(1000);
            connection.setReadTimeout(2000);
            connection.setRequestMethod("GET");
            return connection.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void stopServer() {
        Process process = server;
        server = null;
        endpoint = null;
        if (process == null) return;
        process.destroy();
        try {
            if (!process.waitFor(3, TimeUnit.SECONDS)) process.destroyForcibly();
        } catch (InterruptedException e) {
            process.destroyForcibly();
            Thread.currentThread().interrupt();
        }
    }

    private int freePort() throws IOException {
        ServerSocket socket = new ServerSocket(0);
        try {
            return socket.getLocalPort();
        } finally {
            socket.close();
        }
    }

    // ---------- 日志 ----------

    private File logDir() {
        File dir = new File(getContext().getFilesDir(), "logs/inference");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private File serverLog() {
        return new File(logDir(), "server.log");
    }

    private File llamaLog() {
        return new File(logDir(), "llama.log");
    }

    /** 失败时把日志末尾几行带出去，比一句"启动失败"有用。 */
    private String tail(File file) {
        if (!file.exists()) return "";
        try {
            BufferedReader reader = new BufferedReader(new InputStreamReader(new java.io.FileInputStream(file), "UTF-8"));
            try {
                java.util.LinkedList<String> lines = new java.util.LinkedList<>();
                String line;
                while ((line = reader.readLine()) != null) {
                    lines.add(line);
                    if (lines.size() > 8) lines.removeFirst();
                }
                StringBuilder text = new StringBuilder();
                Iterator<String> it = lines.iterator();
                while (it.hasNext()) {
                    text.append(it.next());
                    if (it.hasNext()) text.append('\n');
                }
                return text.toString();
            } finally {
                reader.close();
            }
        } catch (Exception e) {
            return "";
        }
    }
}
