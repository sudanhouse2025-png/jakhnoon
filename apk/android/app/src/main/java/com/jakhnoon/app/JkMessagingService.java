package com.jakhnoon.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/**
 * A customer request arrives here, with the app closed or open. The notification
 * is high importance, so it shows in the shade and on the lock screen; tapping it
 * opens the room.
 */
public class JkMessagingService extends FirebaseMessagingService {
    static final String CHANNEL_ID = "jakhnoon_alerts";

    @Override
    public void onNewToken(String token) {
        super.onNewToken(token);
        SharedPreferences p = getSharedPreferences(JkPush.PREFS, Context.MODE_PRIVATE);
        p.edit().putString(JkPush.KEY_TOKEN, token).apply();
        JkPush.deliver(token);
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        String title = "";
        String body = "";
        if (message.getNotification() != null) {
            title = message.getNotification().getTitle();
            body = message.getNotification().getBody();
        }
        if (title == null || title.isEmpty()) title = message.getData().get("title");
        if (body == null || body.isEmpty()) body = message.getData().get("body");
        if (title == null || title.isEmpty()) title = "جخنون";
        if (body == null) body = "";

        createChannel(this);

        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra("jk_open", message.getData().get("open"));
        open.putExtra("jk_conversation", message.getData().get("conversation_id"));
        int flags = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent pi = PendingIntent.getActivity(this, (int) (System.currentTimeMillis() % 100000), open, flags);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        b.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .setPriority(Notification.PRIORITY_HIGH)
                .setDefaults(Notification.DEFAULT_ALL);
        if (Build.VERSION.SDK_INT >= 21) b.setColor(0xFF0A1A33);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify((int) (System.currentTimeMillis() % 100000), b.build());
    }

    /** high importance: it makes a sound, a banner and a lock-screen entry */
    static void createChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = nm.getNotificationChannel(CHANNEL_ID);
        if (ch == null) {
            ch = new NotificationChannel(CHANNEL_ID, "طلبات ومكالمات", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("طلبات العملاء ورسائلهم");
            ch.enableVibration(true);
            ch.setShowBadge(true);
            nm.createNotificationChannel(ch);
        }
    }
}
