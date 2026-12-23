package yavr.shell;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.os.Bundle;
import android.util.AtomicFile;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;

/** Shows an app's page full screen and keeps the text it saves. */
public final class Main extends Activity {
    private FrameLayout frame;
    private WebView web;
    private AtomicFile saved;
    private boolean dark;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        saved = new AtomicFile(new File(getFilesDir(), "saved.txt"));
        frame = new FrameLayout(this);
        // Stay clear of the status bar, the camera and the keyboard.
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                Insets edge = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edge.left, edge.top, edge.right, edge.bottom);
                return WindowInsets.CONSUMED;
            }
            return insets;
        });
        setContentView(frame);
        dark = night(getResources().getConfiguration());
        colours();
        open();
    }

    private static boolean night(Configuration now) {
        return (now.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private void colours() {
        // The page has the same two backgrounds.
        frame.setBackgroundColor(dark ? 0xff121212 : 0xffffffff);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : light, light);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        // Turning the phone keeps the app running. A new light or dark theme starts it again from what it saved.
        if (night(now) != dark) recreate();
    }

    private void open() {
        String page, text = "";
        try (InputStream in = getAssets().open("app.html")) {
            page = new String(all(in), StandardCharsets.UTF_8);
        } catch (IOException e) {
            stop("This app is damaged. Install it again.");
            return;
        }
        if (saved.getBaseFile().exists()) {
            try {
                text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(saved.readFully())).toString();
            } catch (CharacterCodingException e) {
                stop("The saved data is damaged. It was left as it is.");
                return;
            } catch (IOException e) {
                stop("Cannot read the saved data. It was left as it is.");
                return;
            }
        }
        web = new WebView(this);
        web.setBackgroundColor(0);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new Host(), "yavrAndroid");
        web.setWebViewClient(new WebViewClient() {
            // Only the app's own page may open here.
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                web = null;
                frame.removeAllViews();
                view.destroy();
                if (detail.didCrash()) stop("The app stopped. Open it again to go on from your last save.");
                else recreate();
                return true;
            }
        });
        frame.addView(web);
        String host = "<script>window.yavrHost={saved:" + quoted(text) + "};"
                + "window.webkit={messageHandlers:{yavr:{postMessage(t){"
                + "if(t[0]==='s'&&!yavrAndroid.save(t.slice(1)))yavrHost.failed()}}}}</script>";
        web.loadDataWithBaseURL(null, page.replaceFirst("<head>",
                java.util.regex.Matcher.quoteReplacement("<head>" + host)), "text/html", "utf-8", null);
        web.requestFocus();
    }

    private final class Host {
        /** Replaces the saved text completely or not at all. */
        @JavascriptInterface
        public boolean save(String text) {
            FileOutputStream out = null;
            try {
                out = saved.startWrite();
                out.write(text.getBytes(StandardCharsets.UTF_8));
                saved.finishWrite(out);
                return true;
            } catch (IOException e) {
                if (out != null) saved.failWrite(out);
                return false;
            }
        }
    }

    @Override
    protected void onPause() {
        if (web != null) web.evaluateJavascript("window.yavrHost.leave&&yavrHost.leave()", null);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            frame.removeAllViews();
            web.destroy();
        }
        super.onDestroy();
    }

    private void stop(String problem) {
        TextView text = new TextView(this);
        text.setText(problem);
        text.setTextSize(18);
        int space = (int) (24 * getResources().getDisplayMetrics().density);
        text.setPadding(space, space, space, space);
        frame.addView(text);
    }

    private static byte[] all(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[65536];
        for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
        return out.toByteArray();
    }

    private static String quoted(String text) {
        StringBuilder out = new StringBuilder("\"");
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c < 32 || c == '"' || c == '\\' || c == '<' || c > 126) out.append(String.format("\\u%04x", (int) c));
            else out.append(c);
        }
        return out.append('"').toString();
    }
}
