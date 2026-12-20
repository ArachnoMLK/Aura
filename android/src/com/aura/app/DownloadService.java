package com.aura.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.IBinder;
import android.os.PowerManager;

/** Garde l'appli éveillée pendant une file de téléchargements (notification avec la progression). */
public class DownloadService extends Service {
    private static final String CH = "aura-dl";
    private static final int NID = 77;
    static volatile int done, total;
    static volatile String label = "";
    private static DownloadService inst;
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;
    private NotificationManager nm;

    /** Appelé par le moteur : active=true pendant la file, false à la fin. */
    static void update(Context c, boolean active, int d, int t, String l) {
        done = d; total = t; label = l == null ? "" : l;
        if (!active) { if (inst != null) inst.stopSelf(); return; }
        if (inst != null) { inst.refresh(); return; }
        try { c.startForegroundService(new Intent(c, DownloadService.class)); } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        inst = this;
        nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        NotificationChannel ch = new NotificationChannel(CH, Lang.t(this, "Téléchargements", "Downloads"), NotificationManager.IMPORTANCE_LOW);
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aura:downloads");
        wake.acquire(5 * 3600 * 1000L);
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        if (wm != null) { wifi = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "aura:downloads"); wifi.acquire(); }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForeground(NID, build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        return START_NOT_STICKY;
    }

    private Notification build() {
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return new Notification.Builder(this, CH)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(Lang.t(this, "Téléchargement : ", "Downloading: ") + done + " / " + total)
                .setContentText(label.isEmpty() ? Lang.t(this, "Pour écouter hors ligne", "To listen offline") : label)
                .setProgress(Math.max(total, 1), done, total == 0)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(PendingIntent.getActivity(this, 2, open, PendingIntent.FLAG_IMMUTABLE))
                .build();
    }

    void refresh() { if (nm != null) nm.notify(NID, build()); }

    @Override
    public void onTimeout(int startId, int fgsType) { stopSelf(); }   // limite Android des services « dataSync »

    @Override
    public void onDestroy() {
        inst = null;
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent i) { return null; }
}
