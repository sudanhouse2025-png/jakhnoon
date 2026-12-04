package com.jakhnoon.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.JavascriptInterface;

public class MainActivity extends Activity {
    private WebView web;
    private ValueCallback<Uri[]> filePathCallback;
    private static final int FILE_PICK = 1001;
    private static final int PERM_REQ = 1002;
    private static final int PERM_NOTIFY = 1003;
    private boolean openRoomOnLoad = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // the notification channel has to exist before any push lands
        JkMessagingService.createChannel(this);

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#f4f6fb"));
        setContentView(web);
        JkPush.attach(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url.startsWith("file://")) return false;
                if (url.startsWith("http")) { view.loadUrl(url); return true; }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                applySecureFlag(url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                applySecureFlag(url);
                // the page may have just logged in: hand it the push token if we have one
                JkPush.deliver(JkPush.cached(MainActivity.this));
                if (openRoomOnLoad) {
                    openRoomOnLoad = false;
                    view.evaluateJavascript("window.JK_openRoom && window.JK_openRoom()", null);
                }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> request.grant(request.getResources()));
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                startActivityForResult(intent, FILE_PICK);
                return true;
            }
        });

        // Stable device id for account blocking: survives reinstall on the same
        // device, resets only on a factory reset.
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public String getDeviceId() {
                try {
                    String id = Settings.Secure.getString(getContentResolver(), Settings.Secure.ANDROID_ID);
                    return id == null ? "" : id;
                } catch (Exception e) {
                    return "";
                }
            }

            /**
             * The push token for this install. Returns what we already have, and asks
             * Firebase for a fresh one when we do not: the answer arrives through
             * window.JK_onFcmToken once it is ready.
             */
            @JavascriptInterface
            public String getFcmToken() {
                final String cached = JkPush.cached(MainActivity.this);
                if (cached.isEmpty()) {
                    try {
                        com.google.firebase.messaging.FirebaseMessaging.getInstance().getToken()
                            .addOnSuccessListener(t -> {
                                getSharedPreferences(JkPush.PREFS, MODE_PRIVATE).edit().putString(JkPush.KEY_TOKEN, t).apply();
                                JkPush.deliver(t);
                            });
                    } catch (Exception ignored) { }
                }
                return cached;
            }
        }, "JKNative");

        if (Build.VERSION.SDK_INT >= 23) {
            requestPermissions(new String[]{Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO}, PERM_REQ);
        }
        // Android 13 and up: notifications need the user's yes, asked once on first open
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, PERM_NOTIFY);
        }
        openRoomOnLoad = "room".equals(getIntent() == null ? null : getIntent().getStringExtra("jk_open"));

        web.loadUrl("file:///android_asset/index.html");
    }

    /**
     * Anti-recording for the call screens.
     * FLAG_SECURE keeps the call out of screenshots, screen recordings and the
     * recent-apps thumbnail. It does not stop someone filming the screen with
     * another phone. It is applied only while a call page is open so the rest of
     * the app still behaves normally.
     */
    private void applySecureFlag(String url) {
        boolean onCall = url != null && url.contains("call.html");
        if (onCall) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        // hide content in the background / recent-apps view
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (web != null) {
            web.onPause();
            web.setVisibility(View.INVISIBLE);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.setVisibility(View.VISIBLE);
            web.onResume();
            applySecureFlag(web.getUrl());
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_PICK) {
            if (filePathCallback != null) {
                Uri[] result = null;
                if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
                filePathCallback.onReceiveValue(result);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && "room".equals(intent.getStringExtra("jk_open")) && web != null) {
            web.evaluateJavascript("window.JK_openRoom && window.JK_openRoom()", null);
        }
    }

    @Override
    protected void onDestroy() {
        JkPush.detach();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
