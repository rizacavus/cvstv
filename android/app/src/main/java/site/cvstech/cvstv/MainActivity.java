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
import java.util.HashMap;
import java.util.LinkedList;
import java.util.Map;
import java.util.Queue;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private int safeTopPx = 0;
    private int safeRightPx = 0;
    private int safeBottomPx = 0;
    private int safeLeftPx = 0;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private WebView fetcherWebView;
    private final Queue<FetchJob> fetchQueue = new LinkedList<>();
    private FetchJob activeFetchJob = null;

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
        configureEdgeToEdge();
        applySystemBarsForOrientation();

        if (this.bridge != null) {
            WebView webView = this.bridge.getWebView();
            if (webView != null) {
                webView.setBackgroundColor(Color.parseColor("#0b0e14"));
                WebSettings settings = webView.getSettings();
                settings.setMediaPlaybackRequiresUserGesture(false);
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

    private void pushSafeInsetsToWebView() {
        if (this.bridge == null) return;
        WebView webView = this.bridge.getWebView();
        if (webView == null) return;
        final String js =
            "var r=document.documentElement;if(r&&r.style){"
                + "r.style.setProperty('--safe-top','" + safeTopPx + "px');"
                + "r.style.setProperty('--safe-right','" + safeRightPx + "px');"
                + "r.style.setProperty('--safe-bottom','" + safeBottomPx + "px');"
                + "r.style.setProperty('--safe-left','" + safeLeftPx + "px');"
                + "}";
        webView.post(() -> webView.evaluateJavascript(js, null));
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
