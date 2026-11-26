package site.cvstech.cvstv;

import android.annotation.SuppressLint;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.annotation.NonNull;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedList;
import java.util.Locale;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String DEFAULT_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    private int safeTopPx = 0;
    private int safeRightPx = 0;
    private int safeBottomPx = 0;
    private int safeLeftPx = 0;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private WebView fetcherWebView;
    private final Queue<FetchJob> fetchQueue = new LinkedList<>();
    private FetchJob activeFetchJob = null;

    private ServerSocket proxyServer;
    private volatile int localProxyPort = 0;
    private volatile boolean proxyRunning = false;
    private final ExecutorService proxyPool = Executors.newCachedThreadPool();

    private static final class FetchJob {
        final String reqId;
        final String url;
        final String method;
        final String referer;
        final String body;
        Runnable timeoutTask;
        boolean awaitingDirectHtml = false;
        boolean awaitingFetchAfterOrigin = false;

        FetchJob(String reqId, String url, String method, String referer, String body) {
            this.reqId = reqId;
            this.url = url;
            this.method = method;
            this.referer = referer;
            this.body = body;
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        startLocalProxy();
        configureEdgeToEdge();
        applySystemBarsForOrientation();

        if (this.bridge != null) {
            WebView webView = this.bridge.getWebView();
            if (webView != null) {
                webView.setBackgroundColor(Color.parseColor("#0b0e14"));
                WebSettings settings = webView.getSettings();
                settings.setMediaPlaybackRequiresUserGesture(false);
                webView.setWebChromeClient(new com.getcapacitor.BridgeWebChromeClient(this.bridge) {
                    @Override
                    public android.graphics.Bitmap getDefaultVideoPoster() {
                        android.graphics.Bitmap poster = android.graphics.Bitmap.createBitmap(
                            16,
                            16,
                            android.graphics.Bitmap.Config.RGB_565
                        );
                        poster.eraseColor(Color.BLACK);
                        return poster;
                    }
                });
                webView.addJavascriptInterface(new AndroidWebFetchBridge(), "AndroidWebFetch");
            }
        }

        View decorView = getWindow().getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decorView, (view, windowInsets) -> {
            Insets insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            float density = getResources().getDisplayMetrics().density;
            if (density <= 0f) density = 1f;
            safeTopPx = Math.round(insets.top / density);
            safeRightPx = Math.round(insets.right / density);
            safeBottomPx = Math.round(insets.bottom / density);
            safeLeftPx = Math.round(insets.left / density);
            pushSafeInsetsToWebView();
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(decorView);
    }

    @Override
    public void onDestroy() {
        proxyRunning = false;
        if (proxyServer != null) {
            try {
                proxyServer.close();
            } catch (IOException ignored) {
            }
        }
        proxyPool.shutdownNow();
        super.onDestroy();
    }

    @Override
    public void onResume() {
        super.onResume();
        applySystemBarsForOrientation();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().postDelayed(this::pushSafeInsetsToWebView, 250);
        }
    }

    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applySystemBarsForOrientation();
        View decorView = getWindow().getDecorView();
        decorView.post(() -> {
            ViewCompat.requestApplyInsets(decorView);
            pushSafeInsetsToWebView();
        });
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applySystemBarsForOrientation();
            pushSafeInsetsToWebView();
        }
    }

    private void configureEdgeToEdge() {
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
        }
    }

    private void applySystemBarsForOrientation() {
        Window window = getWindow();
        View decorView = window.getDecorView();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
        if (controller == null) return;

        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
        controller.setSystemBarsBehavior(
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        );

        boolean isLandscape =
            getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        if (isLandscape) {
            controller.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars());
        }
    }

    private boolean isAndroidTvDevice() {
        try {
            android.app.UiModeManager uiModeManager =
                (android.app.UiModeManager) getSystemService(android.content.Context.UI_MODE_SERVICE);
            if (
                uiModeManager != null &&
                uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION
            ) {
                return true;
            }
            android.content.pm.PackageManager pm = getPackageManager();
            if (pm != null) {
                boolean hasLeanback = pm.hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK);
                boolean hasTouch = pm.hasSystemFeature(android.content.pm.PackageManager.FEATURE_TOUCHSCREEN);
                if (hasLeanback && !hasTouch) {
                    return true;
                }
            }
        } catch (Exception ignored) {
            // Ignore
        }
        return false;
    }

    private void pushSafeInsetsToWebView() {
        if (this.bridge == null) return;
        WebView webView = this.bridge.getWebView();
        if (webView == null) return;
        final boolean tvMode = isAndroidTvDevice();
        final String js =
            "var r=document.documentElement;if(r&&r.style){"
                + "r.style.setProperty('--safe-top','" + safeTopPx + "px');"
                + "r.style.setProperty('--safe-right','" + safeRightPx + "px');"
                + "r.style.setProperty('--safe-bottom','" + safeBottomPx + "px');"
                + "r.style.setProperty('--safe-left','" + safeLeftPx + "px');"
                + (tvMode ? "r.classList.remove('platform-touch');r.classList.add('platform-android-tv');" : "")
                + "}";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void startLocalProxy() {
        try {
            proxyServer = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
            localProxyPort = proxyServer.getLocalPort();
            proxyRunning = true;
            Thread acceptThread = new Thread(() -> {
                while (proxyRunning && proxyServer != null && !proxyServer.isClosed()) {
                    try {
                        final Socket client = proxyServer.accept();
                        proxyPool.execute(() -> handleProxyClient(client));
                    } catch (IOException ignored) {
                        break;
                    }
                }
            }, "cvs-local-hls-proxy");
            acceptThread.setDaemon(true);
            acceptThread.start();
        } catch (IOException ignored) {
            localProxyPort = 0;
        }
    }

    private void handleProxyClient(Socket client) {
        try (Socket sock = client) {
            sock.setSoTimeout(30000);
            BufferedReader reader = new BufferedReader(
                new InputStreamReader(sock.getInputStream(), StandardCharsets.ISO_8859_1)
            );
            OutputStream out = sock.getOutputStream();

            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawTarget = parts[1];

            String rangeHeader = null;
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String name = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                    if ("range".equals(name)) {
                        rangeHeader = line.substring(colon + 1).trim();
                    }
                }
            }

            if ("OPTIONS".equals(method)) {
                writeSimpleResponse(out, 204, "text/plain", new byte[0]);
                return;
            }

            Uri reqUri = Uri.parse("http://127.0.0.1" + rawTarget);
            String targetUrl = reqUri.getQueryParameter("url");
            String referer = reqUri.getQueryParameter("referer");
            if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))) {
                writeSimpleResponse(out, 400, "text/plain", "Missing url".getBytes(StandardCharsets.UTF_8));
                return;
            }

            HttpURLConnection conn = openWithRedirects(targetUrl, referer, rangeHeader);
            int status = conn.getResponseCode();
            String finalUrl = conn.getURL().toString();
            String contentType = conn.getContentType();
            if (contentType == null) contentType = "application/octet-stream";

            InputStream rawStream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (rawStream == null) {
                writeSimpleResponse(out, status, "text/plain", new byte[0]);
                return;
            }

            String encoding = conn.getContentEncoding();
            InputStream bodyStream =
                encoding != null && encoding.toLowerCase(Locale.ROOT).contains("gzip")
                    ? new GZIPInputStream(rawStream)
                    : rawStream;

            String lowerUrl = finalUrl.toLowerCase(Locale.ROOT);
            String lowerCt = contentType.toLowerCase(Locale.ROOT);
            boolean isPlaylist =
                status >= 200
                    && status < 300
                    && (lowerCt.contains("mpegurl")
                        || lowerUrl.contains(".m3u8")
                        || lowerUrl.contains("master.txt"));

            if (isPlaylist) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] tmp = new byte[8192];
                int n;
                while ((n = bodyStream.read(tmp)) != -1) {
                    buf.write(tmp, 0, n);
                }
                bodyStream.close();
                conn.disconnect();

                String playlist = new String(buf.toByteArray(), StandardCharsets.UTF_8);
                String proxyOrigin = "http://127.0.0.1:" + localProxyPort;
                String rewritten = rewriteM3u8Playlist(playlist, finalUrl, proxyOrigin, referer);
                byte[] outBytes = rewritten.getBytes(StandardCharsets.UTF_8);
                writeSimpleResponse(out, 200, "application/vnd.apple.mpegurl; charset=utf-8", outBytes);
                return;
            }

            StringBuilder headers = new StringBuilder();
            headers.append("HTTP/1.1 ").append(status).append(" OK\r\n");
            headers.append("Access-Control-Allow-Origin: *\r\n");
            headers.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n");
            headers.append("Access-Control-Allow-Headers: *\r\n");
            headers.append("Content-Type: ").append(contentType).append("\r\n");
            String contentRange = conn.getHeaderField("Content-Range");
            if (contentRange != null) {
                headers.append("Content-Range: ").append(contentRange).append("\r\n");
            }
            String acceptRanges = conn.getHeaderField("Accept-Ranges");
            if (acceptRanges != null) {
                headers.append("Accept-Ranges: ").append(acceptRanges).append("\r\n");
            }
            long contentLen = conn.getContentLengthLong();
            if (contentLen >= 0) {
                headers.append("Content-Length: ").append(contentLen).append("\r\n");
            }
            headers.append("Connection: close\r\n\r\n");
            out.write(headers.toString().getBytes(StandardCharsets.ISO_8859_1));

            byte[] buffer = new byte[8192];
            int read;
            while ((read = bodyStream.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
            out.flush();
            bodyStream.close();
            conn.disconnect();
        } catch (Exception ignored) {
        }
    }

    private HttpURLConnection openWithRedirects(String urlStr, String referer, String rangeHeader)
        throws IOException {
        String current = urlStr;
        for (int i = 0; i < 6; i++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(25000);
            conn.setRequestProperty("User-Agent", DEFAULT_UA);
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Accept-Encoding", "identity");
            if (referer != null && !referer.isEmpty()) {
                conn.setRequestProperty("Referer", referer);
                String refOrigin = extractOrigin(referer);
                if (!refOrigin.isEmpty()) {
                    conn.setRequestProperty("Origin", refOrigin);
                }
            }
            if (rangeHeader != null && !rangeHeader.isEmpty()) {
                conn.setRequestProperty("Range", rangeHeader);
            }
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) return conn;
                current = URI.create(current).resolve(loc).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many redirects");
    }

    private String rewriteM3u8Playlist(
        String content,
        String baseUrl,
        String proxyOrigin,
        String referer
    ) {
        URI baseUri = URI.create(baseUrl);
        String refParam = "";
        if (referer != null && !referer.isEmpty()) {
            try {
                refParam = "&referer=" + URLEncoder.encode(referer, "UTF-8");
            } catch (Exception ignored) {
            }
        }
        StringBuilder sb = new StringBuilder();
        String[] lines = content.split("\\r?\\n");
        boolean skipNextUri = false;
        Pattern uriAttrPattern = Pattern.compile("URI=\"([^\"]+)\"");

        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                sb.append(line).append('\n');
                continue;
            }
            if (skipNextUri) {
                skipNextUri = false;
                if (!trimmed.startsWith("#")) continue;
            }
            if (trimmed.startsWith("#EXT-X-STREAM-INF:") && trimmed.toLowerCase(Locale.ROOT).contains("av01.")) {
                skipNextUri = true;
                continue;
            }
            if (trimmed.startsWith("#")) {
                Matcher m = uriAttrPattern.matcher(line);
                StringBuffer lineBuf = new StringBuffer();
                while (m.find()) {
                    String proxied = toProxyHlsUrl(baseUri, m.group(1), proxyOrigin, refParam);
                    m.appendReplacement(lineBuf, Matcher.quoteReplacement("URI=\"" + proxied + "\""));
                }
                m.appendTail(lineBuf);
                sb.append(lineBuf).append('\n');
            } else {
                sb.append(toProxyHlsUrl(baseUri, trimmed, proxyOrigin, refParam)).append('\n');
            }
        }
        return sb.toString();
    }

    private String toProxyHlsUrl(URI baseUri, String rawUri, String proxyOrigin, String refParam) {
        try {
            String abs = baseUri.resolve(rawUri).toString();
            return proxyOrigin + "/__hls?url=" + URLEncoder.encode(abs, "UTF-8") + refParam;
        } catch (Exception e) {
            return rawUri;
        }
    }

    private void writeSimpleResponse(OutputStream out, int status, String contentType, byte[] body)
        throws IOException {
        StringBuilder headers = new StringBuilder();
        headers.append("HTTP/1.1 ").append(status).append(" OK\r\n");
        headers.append("Access-Control-Allow-Origin: *\r\n");
        headers.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n");
        headers.append("Access-Control-Allow-Headers: *\r\n");
        headers.append("Content-Type: ").append(contentType).append("\r\n");
        headers.append("Content-Length: ").append(body.length).append("\r\n");
        headers.append("Connection: close\r\n\r\n");
        out.write(headers.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (body.length > 0) {
            out.write(body);
        }
        out.flush();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void ensureFetcherWebView() {
        if (fetcherWebView != null) return;
        fetcherWebView = new WebView(this);
        WebSettings ws = fetcherWebView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setLoadsImagesAutomatically(false);
        ws.setBlockNetworkImage(true);
        String defaultUa = ws.getUserAgentString();
        if (defaultUa != null && defaultUa.contains("; wv")) {
            ws.setUserAgentString(defaultUa.replace("; wv", ""));
        }
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(fetcherWebView, true);

        fetcherWebView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void onResult(final String reqId, final int status, final String text) {
                mainHandler.post(() -> {
                    if (activeFetchJob != null && activeFetchJob.reqId.equals(reqId)) {
                        completeActiveJob(status, text != null ? text : "");
                    }
                });
            }
        }, "__AndroidFetchCb");

        fetcherWebView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String loadedUrl) {
                FetchJob job = activeFetchJob;
                if (job == null) return;
                if (loadedUrl == null || "about:blank".equals(loadedUrl)) return;
                waitUntilChallengeClearAndContinue(job, 0);
            }
        });
    }

    private void waitUntilChallengeClearAndContinue(final FetchJob job, final int attempt) {
        if (activeFetchJob != job || fetcherWebView == null) return;
        fetcherWebView.evaluateJavascript(
            "(document.title || '')",
            rawTitle -> {
                if (activeFetchJob != job) return;
                String title = rawTitle == null ? "" : rawTitle.toLowerCase();
                boolean isCfChallenge =
                    title.contains("just a moment") || title.contains("bir dakika");
                if (isCfChallenge && attempt < 20) {
                    mainHandler.postDelayed(() -> waitUntilChallengeClearAndContinue(job, attempt + 1), 350);
                    return;
                }
                if (job.awaitingDirectHtml) {
                    job.awaitingDirectHtml = false;
                    fetcherWebView.evaluateJavascript(
                        "document.documentElement ? document.documentElement.outerHTML : ''",
                        rawHtml -> {
                            String unquoted = "";
                            if (rawHtml != null && !"null".equals(rawHtml)) {
                                try {
                                    unquoted = new JSONObject("{\"v\":" + rawHtml + "}").getString("v");
                                } catch (Exception e) {
                                    unquoted = rawHtml;
                                }
                            }
                            completeActiveJob(unquoted.isEmpty() ? 500 : 200, unquoted);
                        }
                    );
                    return;
                }
                if (job.awaitingFetchAfterOrigin) {
                    job.awaitingFetchAfterOrigin = false;
                    executeSameOriginFetch(job);
                }
            }
        );
    }

    private void executeSameOriginFetch(final FetchJob job) {
        if (fetcherWebView == null) {
            completeActiveJob(0, "Fetcher unavailable");
            return;
        }
        String urlJson = JSONObject.quote(job.url);
        String methodJson = JSONObject.quote(job.method);
        String bodyJson = JSONObject.quote(job.body == null ? "" : job.body);
        String reqIdJson = JSONObject.quote(job.reqId);
        String js =
            "(function(){"
                + "var opts={method:" + methodJson + ",credentials:'include'};"
                + "if(" + methodJson + "==='POST'){"
                + "opts.headers={'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'};"
                + "opts.body=" + bodyJson + ";"
                + "}"
                + "fetch(" + urlJson + ",opts)"
                + ".then(function(r){return r.text().then(function(t){__AndroidFetchCb.onResult(" + reqIdJson + ",r.status,t);});})"
                + ".catch(function(e){__AndroidFetchCb.onResult(" + reqIdJson + ",0,String(e));});"
                + "})();";
        fetcherWebView.evaluateJavascript(js, null);
    }

    private String extractOrigin(String urlStr) {
        try {
            Uri uri = Uri.parse(urlStr);
            if (uri.getScheme() != null && uri.getAuthority() != null) {
                return uri.getScheme() + "://" + uri.getAuthority();
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private void startNextFetchJob() {
        if (activeFetchJob != null) return;
        FetchJob next = fetchQueue.poll();
        if (next == null) return;
        activeFetchJob = next;
        ensureFetcherWebView();

        next.timeoutTask = () -> {
            if (activeFetchJob == next) {
                completeActiveJob(0, "WebView timeout");
            }
        };
        mainHandler.postDelayed(next.timeoutTask, 25000);

        if ("GET".equals(next.method) && next.referer != null && !next.referer.isEmpty()) {
            next.awaitingDirectHtml = true;
            Map<String, String> headers = new HashMap<>();
            headers.put("Referer", next.referer);
            fetcherWebView.loadUrl(next.url, headers);
            return;
        }

        String currentOrigin = extractOrigin(fetcherWebView.getUrl());
        String targetOrigin = extractOrigin(next.url);
        if (!targetOrigin.isEmpty() && targetOrigin.equalsIgnoreCase(currentOrigin)) {
            executeSameOriginFetch(next);
        } else {
            next.awaitingFetchAfterOrigin = true;
            fetcherWebView.loadUrl(targetOrigin.isEmpty() ? next.url : targetOrigin + "/");
        }
    }

    private void completeActiveJob(final int status, final String text) {
        FetchJob done = activeFetchJob;
        if (done == null) return;
        activeFetchJob = null;
        if (done.timeoutTask != null) {
            mainHandler.removeCallbacks(done.timeoutTask);
        }
        deliverWebFetchResult(done.reqId, status, text);
        startNextFetchJob();
    }

    private void deliverWebFetchResult(final String reqId, final int status, final String text) {
        if (this.bridge == null) return;
        WebView mainWebView = this.bridge.getWebView();
        if (mainWebView == null) return;
        final String js =
            "if(window.__androidWebFetchDone){window.__androidWebFetchDone("
                + JSONObject.quote(reqId) + ","
                + status + ","
                + JSONObject.quote(text == null ? "" : text)
                + ");}";
        mainWebView.post(() -> mainWebView.evaluateJavascript(js, null));
    }

    private class AndroidWebFetchBridge {
        @JavascriptInterface
        public boolean isAndroidTv() {
            return isAndroidTvDevice();
        }

        @JavascriptInterface
        public String getLocalProxyUrl() {
            return localProxyPort > 0 ? "http://127.0.0.1:" + localProxyPort : "";
        }

        @JavascriptInterface
        public float getVolume() {
            try {
                android.media.AudioManager am =
                    (android.media.AudioManager) getSystemService(android.content.Context.AUDIO_SERVICE);
                if (am == null) return 1.0f;
                int max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC);
                if (max <= 0) return 1.0f;
                int cur = am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC);
                return Math.max(0f, Math.min(1f, cur / (float) max));
            } catch (Exception ignored) {
                return 1.0f;
            }
        }

        @JavascriptInterface
        public float setVolume(final float level) {
            final float clamped = Math.max(0f, Math.min(1f, level));
            try {
                android.media.AudioManager am =
                    (android.media.AudioManager) getSystemService(android.content.Context.AUDIO_SERVICE);
                if (am != null) {
                    int max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC);
                    if (max > 0) {
                        int target = Math.round(clamped * max);
                        am.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, target, 0);
                        return target / (float) max;
                    }
                }
            } catch (Exception ignored) {
                // Ignore
            }
            return clamped;
        }

        @JavascriptInterface
        public float getBrightness() {
            try {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                if (lp != null && lp.screenBrightness >= 0f) {
                    return Math.max(0.02f, Math.min(1f, lp.screenBrightness));
                }
                int sys = android.provider.Settings.System.getInt(
                    getContentResolver(),
                    android.provider.Settings.System.SCREEN_BRIGHTNESS,
                    128
                );
                return Math.max(0.05f, Math.min(1f, sys / 255f));
            } catch (Exception ignored) {
                return 0.5f;
            }
        }

        @JavascriptInterface
        public float setBrightness(final float level) {
            final float clamped = Math.max(0.02f, Math.min(1f, level));
            mainHandler.post(() -> {
                try {
                    Window window = getWindow();
                    WindowManager.LayoutParams lp = window.getAttributes();
                    lp.screenBrightness = clamped;
                    window.setAttributes(lp);
                } catch (Exception ignored) {
                    // Ignore
                }
            });
            return clamped;
        }

        @JavascriptInterface
        public void resetBrightness() {
            mainHandler.post(() -> {
                try {
                    Window window = getWindow();
                    WindowManager.LayoutParams lp = window.getAttributes();
                    lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                    window.setAttributes(lp);
                } catch (Exception ignored) {
                    // Ignore
                }
            });
        }

        @JavascriptInterface
        public void fetch(
            final String reqId,
            final String url,
            final String method,
            final String referer,
            final String body
        ) {
            mainHandler.post(() -> {
                fetchQueue.offer(new FetchJob(reqId, url, method, referer, body));
                startNextFetchJob();
            });
        }
    }
}
