package com.aura.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import com.grack.nanojson.JsonObject;

/**
 * Lecture en arrière-plan : notification avec pochette et boutons, écran de verrouillage,
 * boutons des écouteurs Bluetooth, pause si un appel arrive ou si le casque est débranché.
 */
public class MediaService extends android.service.media.MediaBrowserService {
    private static final String CH = "aura_playback";
    private static final int NID = 7;
    static MediaService inst;
    private static volatile JsonObject last = new JsonObject();

    private MediaSession session;
    private NotificationManager nm;
    private AudioManager am;
    private AudioFocusRequest focus;
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;
    private Bitmap art;
    private String artUrl;
    private boolean foreground, started;
    private final Handler h = new Handler(Looper.getMainLooper());
    private final Runnable tick = new Runnable() {   // fait avancer la file (fondu enchaîné) même écran éteint
        public void run() {
            if (playing()) { MainActivity.js("window.auraBgTick && auraBgTick()"); h.postDelayed(this, 1000); }
        }
    };
    private final Runnable detach = new Runnable() {
        public void run() { if (!playing() && foreground) { stopForeground(STOP_FOREGROUND_DETACH); foreground = false; } }
    };
    private final BroadcastReceiver noisy = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { if (playing()) send(MediaService.this, "pause"); }
    };

    /** Appelé par l'interface à chaque changement (titre, lecture/pause, position). */
    static void update(Context c, String json) {
        if (Rescue.active()) return;                                  // la page revient : le lecteur de secours a encore la main
        show(c, J.parse(json));
    }

    private static volatile long lastAt;
    /** Commande vers ce qui joue : la page, ou le lecteur de secours si Android l'a fermée. */
    private static void send(Context c, String a) { send(c, a, 0); }
    private static void send(final Context c, final String a, final double arg) {
        new Handler(Looper.getMainLooper()).post(new Runnable() { public void run() {
            if (Rescue.active()) Rescue.cmd(c, a, arg);
            else MainActivity.js("seek".equals(a) ? "auraNative('seek'," + arg + ")" : "auraNative('" + a + "')");
        } });
    }
    static void pageGone(Context c) { Rescue.start(c, last, lastAt); }

    static void show(Context c, JsonObject o) {
        last = o; lastAt = android.os.SystemClock.elapsedRealtime();
        if (inst != null) { inst.h.post(new Runnable() { public void run() { if (inst != null) inst.refresh(); } }); return; }
        if (Boolean.TRUE.equals(last.get("playing"))) {
            try { c.startForegroundService(new Intent(c, MediaService.class)); } catch (Exception ignored) {}
        }
    }

    /** L'appli passe derrière une autre avec un son chargé, même en pause : on garde sa place au premier plan, sinon Android
     *  la ferme en premier quand il manque de mémoire (constaté sur un téléphone de 4 Go : « LOW_MEMORY, importance 400 »). */
    static void hold(Context c) {
        if (J.s(last, "title") == null) return;
        if (inst == null) { try { c.startForegroundService(new Intent(c, MediaService.class)); } catch (Exception ignored) {} return; }
        if (!inst.foreground) { inst.started = false; inst.refresh(); }
    }

    private static boolean playing() { return Boolean.TRUE.equals(last.get("playing")); }

    @Override
    public void onCreate() {
        super.onCreate();
        inst = this;
        nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        NotificationChannel ch = new NotificationChannel(CH, Lang.t(this, "Lecture", "Playback"), NotificationManager.IMPORTANCE_LOW);
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
        am = (AudioManager) getSystemService(AUDIO_SERVICE);
        session = new MediaSession(this, "Nightloop");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { send(MediaService.this, "play"); }
            // Des écouteurs Bluetooth envoient « Pause » au lieu de « Lecture » tant que le canal audio
            // reste ouvert après une pause (≈30 s) : « Pause » alors qu'on est déjà en pause = reprendre.
            @Override public void onPause() { send(MediaService.this, playing() ? "pause" : "play"); }
            @Override public void onSkipToNext() { send(MediaService.this, "next"); }
            @Override public void onSkipToPrevious() { send(MediaService.this, "prev"); }
            @Override public void onStop() { send(MediaService.this, "pause"); }
            @Override public void onPlayFromMediaId(String mid, android.os.Bundle extras) { playFromId(mid); }
            @Override public void onPlayFromSearch(String query, android.os.Bundle extras) {   // voix : Assistant, Android Auto
                runJs("window.auraVoice && auraVoice(" + com.grack.nanojson.JsonWriter.string(query == null ? "" : query) + ")");
            }
            @Override public void onCustomAction(String a, android.os.Bundle extras) { if ("like".equals(a) || "mode".equals(a)) MainActivity.js("auraNative('" + a + "')"); }
            @Override public void onSeekTo(long pos) { send(MediaService.this, "seek", pos / 1000.0); }
        });
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        session.setSessionActivity(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE));
        session.setActive(true);
        setSessionToken(session.getSessionToken());
        registerReceiver(noisy, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aura:playback");
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        if (wm != null) wifi = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "aura:stream");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent == null ? null : intent.getAction();
        if ("toggle".equals(a)) send(MediaService.this, "toggle");
        else if ("next".equals(a)) send(MediaService.this, "next");
        else if ("prev".equals(a)) send(MediaService.this, "prev");
        refresh();
        return START_NOT_STICKY;
    }

    private PendingIntent action(String a) {
        return PendingIntent.getService(this, a.hashCode(), new Intent(this, MediaService.class).setAction(a), PendingIntent.FLAG_IMMUTABLE);
    }

    void refresh() {
        JsonObject m = last;
        boolean play = playing();
        String title = J.s(m, "title"), artist = J.s(m, "artist"), remote = J.s(m, "remote");
        double dur = m.get("duration") instanceof Number ? ((Number) m.get("duration")).doubleValue() : 0;
        double pos = m.get("position") instanceof Number ? ((Number) m.get("position")).doubleValue() : 0;
        float rate = m.get("rate") instanceof Number ? ((Number) m.get("rate")).floatValue() : 1f;      // vitesse choisie : la barre de la notification avance au bon rythme
        loadArt(J.s(m, "thumb"));

        MediaMetadata.Builder md = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title == null ? "Nightloop" : title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, artist == null ? "" : artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, J.s(m, "album") == null ? "Nightloop" : J.s(m, "album"))
                .putLong(MediaMetadata.METADATA_KEY_DURATION, (long) (dur * 1000));
        if (art != null) md.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
        session.setMetadata(md.build());
        // Android 13 et plus : ces deux boutons s'affichent autour de précédent / lecture / suivant
        String mode = J.s(m, "mode");
        boolean liked = Boolean.TRUE.equals(m.get("liked")), extra = title != null && !Boolean.TRUE.equals(m.get("ep"));
        PlaybackState.Builder ps = new PlaybackState.Builder();
        if (extra && mode != null && !mode.isEmpty()) ps.addCustomAction(new PlaybackState.CustomAction.Builder("mode",
                "shuffle".equals(mode) ? Lang.t(this, "Aléatoire", "Shuffle") : "all".equals(mode) ? Lang.t(this, "Répéter la file", "Repeat the queue") : "one".equals(mode) ? Lang.t(this, "Répéter ce son", "Repeat this song") : Lang.t(this, "Dans l'ordre", "In order"),
                "shuffle".equals(mode) ? R.drawable.ic_shuffle : "all".equals(mode) ? R.drawable.ic_repeat : "one".equals(mode) ? R.drawable.ic_repeat_one : R.drawable.ic_order).build());
        if (extra) ps.addCustomAction(new PlaybackState.CustomAction.Builder("like", liked ? Lang.t(this, "Retirer des likés", "Unlike") : Lang.t(this, "J'aime", "Like"), liked ? R.drawable.ic_heart_f : R.drawable.ic_heart).build());
        session.setPlaybackState(ps
                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                        | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_PLAY_FROM_MEDIA_ID
                        | PlaybackState.ACTION_PLAY_FROM_SEARCH)
                .setState(play ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, (long) (pos * 1000), play ? rate : 0f)
                .build());

        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Notification.Builder nb = new Notification.Builder(this, CH)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(title == null ? "Nightloop" : title)
                .setContentText(remote != null && !remote.isEmpty() ? artist + Lang.t(this, " · sur ", " · on ") + remote : artist)
                .setContentIntent(PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE))
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(play)
                .setColorized(true)
                .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_prev), Lang.t(this, "Précédent", "Previous"), action("prev")).build())
                .addAction(new Notification.Action.Builder(Icon.createWithResource(this, play ? R.drawable.ic_pause : R.drawable.ic_play), play ? "Pause" : Lang.t(this, "Lecture", "Play"), action("toggle")).build())
                .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_next), Lang.t(this, "Suivant", "Next"), action("next")).build())
                .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        if (art != null) nb.setLargeIcon(art);
        Notification n = nb.build();
        AuraWidget.push(this, title, artist, art, play);

        if (!started) {          // Android exige startForeground() juste après le démarrage du service
            startForeground(NID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            foreground = true;
            started = true;
        }
        if (play) {
            h.removeCallbacks(detach);
            if (!foreground) {
                startForeground(NID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                foreground = true;
            } else nm.notify(NID, n);
            requestFocus();
            if (!wake.isHeld()) wake.acquire(6 * 3600 * 1000L);
            if (wifi != null && !wifi.isHeld()) wifi.acquire();
            h.removeCallbacks(tick);
            h.postDelayed(tick, 1000);
        } else {
            // en pause : on reste au premier plan 1 h 30, sinon Android ferme l'appli pour récupérer
            // de la mémoire et le bouton lecture des écouteurs ne répond plus
            if (foreground) { nm.notify(NID, n); h.removeCallbacks(detach); h.postDelayed(detach, 90 * 60 * 1000L); }
            else nm.notify(NID, n);
            if (wake.isHeld()) wake.release();
            if (wifi != null && wifi.isHeld()) wifi.release();
            h.removeCallbacks(tick);
        }
    }

    private void requestFocus() {
        // Le moteur web (Chromium) demande déjà le focus audio pour l'appli et met en pause tout seul
        // lors d'un appel. Le demander aussi ici faisait perdre le focus à nous-mêmes => pause au bout d'1 s.
        if (true) return;
        if (focus != null) return;
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                .setOnAudioFocusChangeListener(new AudioManager.OnAudioFocusChangeListener() {
                    @Override public void onAudioFocusChange(int c) {
                        if (c == AudioManager.AUDIOFOCUS_LOSS || c == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                            if (playing()) send(MediaService.this, "pause");
                            if (c == AudioManager.AUDIOFOCUS_LOSS) { am.abandonAudioFocusRequest(focus); focus = null; }
                        }
                    }
                }).build();
        am.requestAudioFocus(focus);
    }

    private void loadArt(final String url) {
        if (url == null || url.equals(artUrl)) return;
        artUrl = url;
        new Thread(new Runnable() {
            public void run() {
                try {
                    byte[] b = Net.fetch(url.startsWith("/") ? "http://127.0.0.1:" + MainActivity.port + url : url, "GET", null, null, 10000).body;
                    final Bitmap bm = BitmapFactory.decodeByteArray(b, 0, b.length);
                    h.post(new Runnable() { public void run() { if (url.equals(artUrl)) { art = bm; refresh(); } } });
                } catch (Exception ignored) {}
            }
        }).start();
    }

    @Override public void onTaskRemoved(Intent rootIntent) { stopSelf(); }

    @Override
    public void onDestroy() {
        Rescue.stop();
        h.removeCallbacks(tick);
        try { unregisterReceiver(noisy); } catch (Exception ignored) {}
        if (focus != null) am.abandonAudioFocusRequest(focus);
        if (wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        session.release();
        nm.cancel(NID);
        inst = null;
        super.onDestroy();
    }

    // ---------- catalogue pour Android Auto / montres (envoyé par l'interface : AuraNative.browseData)
    static String browseJson(Context c) { return c.getSharedPreferences("aura", MODE_PRIVATE).getString("browse", "[]"); }

    @Override public BrowserRoot onGetRoot(String pkg, int uid, android.os.Bundle hints) { return new BrowserRoot("root", null); }

    @Override public void onLoadChildren(String parent, Result<java.util.List<android.media.browse.MediaBrowser.MediaItem>> result) {
        java.util.List<android.media.browse.MediaBrowser.MediaItem> out = new java.util.ArrayList<>();
        try {
            com.grack.nanojson.JsonArray lists = com.grack.nanojson.JsonParser.array().from(browseJson(this));
            for (int i = 0; i < lists.size(); i++) {
                com.grack.nanojson.JsonObject l = lists.getObject(i);
                String lid = l.getString("id");
                if ("root".equals(parent)) {
                    out.add(new android.media.browse.MediaBrowser.MediaItem(new android.media.MediaDescription.Builder()
                            .setMediaId("l:" + lid).setTitle(l.getString("name"))
                            .setSubtitle(l.getArray("tracks").size() + Lang.t(this, " titres", " songs")).build(),
                            android.media.browse.MediaBrowser.MediaItem.FLAG_BROWSABLE));
                } else if (parent.equals("l:" + lid)) {
                    com.grack.nanojson.JsonArray ts = l.getArray("tracks");
                    for (int k = 0; k < ts.size(); k++) {
                        com.grack.nanojson.JsonObject t = ts.getObject(k);
                        android.media.MediaDescription.Builder d = new android.media.MediaDescription.Builder()
                                .setMediaId("p:" + lid + ":" + k).setTitle(t.getString("title")).setSubtitle(t.getString("artist"));
                        String th = t.getString("thumb");
                        if (th != null && th.startsWith("http")) d.setIconUri(android.net.Uri.parse(th));
                        out.add(new android.media.browse.MediaBrowser.MediaItem(d.build(), android.media.browse.MediaBrowser.MediaItem.FLAG_PLAYABLE));
                    }
                }
            }
        } catch (Exception e) { android.util.Log.w("Aura", "browse " + e); }
        result.sendResult(out);
    }

    /** Lecture demandée depuis Android Auto / la montre. */
    private void playFromId(String mid) {
        if (mid == null || !mid.startsWith("p:")) return;
        int c = mid.lastIndexOf(':');
        String lid = mid.substring(2, c), idx = mid.substring(c + 1);
        runJs("window.auraPlayFrom && auraPlayFrom(" + com.grack.nanojson.JsonWriter.string(lid) + "," + idx + ")");
    }

    /** Exécute dans l'interface, en l'ouvrant d'abord si elle est fermée. */
    private void runJs(String js) {
        if (MainActivity.web != null) MainActivity.js(js);
        else {
            MainActivity.pendingJs = js;
            try { startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
        }
    }
}
