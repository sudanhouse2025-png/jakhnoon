package com.jakhnoon.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.WebView;

import java.lang.ref.WeakReference;

/**
 * The one place the push token lives.
 *
 * Firebase hands a token to JkMessagingService; the web layer needs it so it can
 * post it to our server against the broadcaster's account. When the page is open
 * the token goes straight into the page; otherwise it waits in shared preferences
 * and the page picks it up through JKNative.getFcmToken().
 */
final class JkPush {
    static final String PREFS = "jk_push";
    static final String KEY_TOKEN = "fcm_token";
    private static WeakReference<WebView> web = new WeakReference<>(null);

    private JkPush() {}

    static void attach(WebView view) {
        web = new WeakReference<>(view);
    }

    static void detach() {
        web = new WeakReference<>(null);
    }

    static String cached(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String t = p.getString(KEY_TOKEN, "");
        return t == null ? "" : t;
    }

    /** called on every new token, and again when a page finishes loading */
    static void deliver(String token) {
        WebView view = web.get();
        if (view == null || token == null || token.isEmpty()) return;
        final String js = "window.JK_onFcmToken && window.JK_onFcmToken('" + token.replace("'", "") + "')";
        view.post(() -> view.evaluateJavascript(js, null));
    }
}
