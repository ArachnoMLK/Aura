package com.aura.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.ConnectivityManager;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;

import com.grack.nanojson.JsonObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Le réveil qui sonne : sans la page web, sur le volume « Réveil » du téléphone. Si aucun son ne se lance, la sonnerie d'Android prend le relais. */
public class AlarmService extends Service {
    private static final int ID = 91;
    static AlarmService inst;
    static JsonObject track;                 // son en cours (null : sonnerie d'Android)

    private final Handler h = new Handler(Looper.getMainLooper());
    private final List<JsonObject> list = new ArrayList<>();
    private JsonObject plan = new JsonObject();
    private MediaPlayer mp;
    private AudioManager am;
    private AudioFocusRequest focus;
    private PowerManager.WakeLock wake;
    private Vibrator vib;
    private int k = -1, errors, gen, keepVol = -1;
    private long t0, began;
    private boolean ready;

    @Override public IBinder onBind(Intent i) { return null; }

    private static int num(Object o, int d) { return o instanceof Number ? ((Number) o).intValue() : d; }

    private PendingIntent act(String a) {
        return PendingIntent.getService(this, a.hashCode(), new Intent(this, AlarmService.class).setAction(a), PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification note() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        NotificationChannel ch = new NotificationChannel("aura-alarm", Lang.t(this, "Réveil", "Alarm"), NotificationManager.IMPORTANCE_HIGH);
        ch.setSound(null, null); ch.enableVibration(false); ch.setBypassDnd(true); ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
        PendingIntent full = PendingIntent.getActivity(this, 92, new Intent(this, AlarmActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, "aura-alarm").setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(Lang.t(this, "Réveil", "Alarm") + " · " + AlarmActivity.clock(this))
                .setContentText(label()).setCategory(Notification.CATEGORY_ALARM).setOngoing(true).setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC).setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                .setContentIntent(full).setFullScreenIntent(full, true)
                .addAction(new Notification.Action.Builder(null, Lang.t(this, "Encore " + snoozeMin() + " min", snoozeMin() + " more min"), act("snooze")).build())
                .addAction(new Notification.Action.Builder(null, Lang.t(this, "Arrêter", "Stop"), act("stop")).build()).build();
    }

    int snoozeMin() { return Math.max(1, num(plan.get("snooze"), 9)); }

    String label() {
        if (track == null) return Lang.t(this, "C’est l’heure !", "It’s time!");
        String a = J.s(track, "artist");
        return J.s(track, "title") + (a == null || a.isEmpty() ? "" : " · " + a);
    }

    @Override public int onStartCommand(Intent i, int flags, int startId) {
        String a = i == null ? null : i.getAction();
        if (AlarmBoot.RING.equals(a)) plan = AlarmBoot.plan(this);
        startForeground(ID, note());                              // exigé par Android dans les secondes qui suivent
        if ("snooze".equals(a)) { AlarmBoot.snooze(this, snoozeMin()); end(); }
        else if ("open".equals(a)) open();
        else if (AlarmBoot.RING.equals(a)) { if (inst == null) ring(); }
        else end();
        return START_NOT_STICKY;
    }

    private void ring() {
        inst = this; track = null; t0 = 0; began = System.currentTimeMillis();
        wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aura:alarm");
        wake.acquire(50 * 60000L);
        am = (AudioManager) getSystemService(AUDIO_SERVICE);
        try {                                                     // volume choisi pour le réveil, remis comme avant ensuite
            int max = am.getStreamMaxVolume(AudioManager.STREAM_ALARM);
            keepVol = am.getStreamVolume(AudioManager.STREAM_ALARM);
            am.setStreamVolume(AudioManager.STREAM_ALARM, Math.max(1, Math.round(max * Math.min(100, Math.max(10, num(plan.get("vol"), 70))) / 100f)), 0);
        } catch (Exception e) { Log.w("Aura", "réveil volume " + e); }
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(attrs()).build();
        am.requestAudioFocus(focus);                              // ce qui jouait se met en pause
        if (!Boolean.FALSE.equals(plan.get("vib"))) {
            vib = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (vib != null) vib.vibrate(VibrationEffect.createWaveform(new long[]{0, 500, 1500}, 0), new android.os.VibrationAttributes.Builder().setUsage(android.os.VibrationAttributes.USAGE_ALARM).build());
        }
        // Aura est à l'écran : Android n'afficherait qu'une bannière, on ouvre le réveil en grand (permis dans ce cas)
        if (MainActivity.front) try { startActivity(new Intent(this, AlarmActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
        boolean net = ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).getActiveNetwork() != null;
        List<JsonObject> stream = new ArrayList<>();
        for (Object x : J.arr(plan, "tracks")) if (x instanceof JsonObject) (Boolean.TRUE.equals(((JsonObject) x).get("dl")) ? list : stream).add((JsonObject) x);
        Collections.shuffle(list); Collections.shuffle(stream);
        if (net) {                                                // un son téléchargé d'abord (départ immédiat), puis tout mélangé
            JsonObject first = list.isEmpty() ? null : list.remove(0);
            list.addAll(stream); Collections.shuffle(list);
            if (first != null) list.add(0, first);
        }
        Log.i("Aura", "réveil : " + list.size() + " sons, réseau " + net);
        boolean srv = false;
        try { MainActivity.boot(this); srv = MainActivity.port != 0; } catch (Exception e) { Log.w("Aura", "réveil serveur " + e); }
        if (srv) next(); else ringtone();
        h.postDelayed(new Runnable() { public void run() { Log.i("Aura", "réveil : personne n'a répondu"); end(); } }, 45 * 60000L);
        h.post(fade);
    }

    private static AudioAttributes attrs() {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
    }

    private final Runnable fade = new Runnable() { public void run() {
        if (inst == null) return;
        if (mp != null && ready) { float v = level(); try { mp.setVolume(v, v); } catch (Exception ignored) {} }
        h.postDelayed(this, 300);
    } };
    private float level() {
        if (t0 == 0) return .04f;
        float s = num(plan.get("fade"), 60) * 1000f, x = s <= 0 ? 1 : Math.min(1, (System.currentTimeMillis() - t0) / s);
        return .04f + .96f * x * x;                               // monte doucement au début
    }

    private void next() {
        if (++k >= list.size() || errors >= 4 || (t0 == 0 && System.currentTimeMillis() - began > 20000)) { if (errors == 0 && t0 > 0 && !list.isEmpty()) k = 0; else { ringtone(); return; } }
        track = list.get(k);
        load("http://127.0.0.1:" + MainActivity.port + "/api/stream/" + J.s(track, "id"), false);
    }

    private void ringtone() {
        Log.i("Aura", "réveil : sonnerie d'Android");
        track = null;
        android.net.Uri u = RingtoneManager.getActualDefaultRingtoneUri(this, RingtoneManager.TYPE_ALARM);
        if (u == null) u = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        load(u == null ? null : u.toString(), true);
    }

    private void load(String src, final boolean ring) {
        free();
        final int g = ++gen;
        show();
        try {
            final MediaPlayer m = new MediaPlayer(); mp = m;
            m.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
            m.setAudioAttributes(attrs());
            if (ring) m.setDataSource(this, android.net.Uri.parse(src)); else m.setDataSource(src);
            m.setLooping(ring);
            m.setOnPreparedListener(new MediaPlayer.OnPreparedListener() { public void onPrepared(MediaPlayer x) {
                if (g != gen) return;
                ready = true; errors = 0; if (t0 == 0) t0 = System.currentTimeMillis();
                float v = level(); x.setVolume(v, v); x.start();
                Log.i("Aura", "réveil : joue " + label());
            } });
            m.setOnCompletionListener(new MediaPlayer.OnCompletionListener() { public void onCompletion(MediaPlayer x) { if (g == gen) next(); } });
            m.setOnErrorListener(new MediaPlayer.OnErrorListener() { public boolean onError(MediaPlayer x, int a, int b) { if (g == gen) fail(ring, "erreur " + a + " " + b); return true; } });
            m.prepareAsync();
            h.postDelayed(new Runnable() { public void run() { if (g == gen && !ready) fail(ring, "trop lent"); } }, 12000);
        } catch (Exception e) { fail(ring, String.valueOf(e)); }
    }

    private void fail(boolean ring, String why) {
        Log.w("Aura", "réveil : " + why);
        if (ring) { free(); return; }                             // la vibration et l'écran restent
        errors++; next();
    }

    private void show() {
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(ID, note());
        if (AlarmActivity.inst != null) AlarmActivity.inst.refresh();
    }

    private void free() { gen++; ready = false; if (mp != null) { try { mp.release(); } catch (Exception ignored) {} mp = null; } }

    /** « Continuer dans Aura » : la page reprend ce son au même endroit. */
    private void open() {
        double p = 0; try { if (mp != null && ready) p = mp.getCurrentPosition() / 1000.0; } catch (Exception ignored) {}
        String code = track == null ? "" : "window.auraAlarmGo && auraAlarmGo(" + J.str(track) + "," + p + ")";
        if (!code.isEmpty()) { if (MainActivity.web != null && MainActivity.web.getProgress() == 100) MainActivity.js(code); else MainActivity.pendingJs = code; }
        end();
    }

    private void end() {
        free(); h.removeCallbacksAndMessages(null);
        if (vib != null) vib.cancel();
        if (am != null && keepVol >= 0) try { am.setStreamVolume(AudioManager.STREAM_ALARM, keepVol, 0); } catch (Exception ignored) {}
        if (am != null && focus != null) am.abandonAudioFocusRequest(focus);
        keepVol = -1; focus = null;
        if (wake != null && wake.isHeld()) wake.release();
        inst = null;
        if (AlarmActivity.inst != null) AlarmActivity.inst.finishAndRemoveTask();
        stopForeground(STOP_FOREGROUND_REMOVE); stopSelf();
        MainActivity.js("window.auraAlarmSync && auraAlarmSync()");
    }

    @Override public void onDestroy() { if (inst == this) end(); super.onDestroy(); }
}
