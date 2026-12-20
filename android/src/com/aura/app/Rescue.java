package com.aura.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

/**
 * Lecteur de secours. L'interface (une page web) joue la musique ; quand la mémoire manque, Android la ferme alors que
 * l'appli, elle, reste en vie. Ce lecteur continue alors le son puis la file prévue, avec la notification et le casque.
 * Au retour dans Aura, la page reprend exactement là où il en est (handoff).
 */
final class Rescue {
    private static final Handler H = new Handler(Looper.getMainLooper());
    private static volatile JsonObject plan = new JsonObject();      // { id, items:[sons suivants], one, stopAt, end }
    private static JsonObject cur = new JsonObject();                // état affiché du son en cours (même format que MediaService.last)
    private static JsonArray heard = new JsonArray();                // [id, minute] des sons lancés ici, pour l'historique
    private static boolean on, playing;
    private static int n, errors, gen;                               // n = nombre de sons avancés dans la file
    private static double pos;                                       // position en pause, en secondes
    private static MediaPlayer mp;
    private static boolean ready;
    private static AudioFocusRequest focus;
    private static boolean resumeOnGain;

    private Rescue() {}

    static boolean active() { return on; }
    static void plan(String json) { plan = J.parse(json); }

    private static double num(Object o) { return o instanceof Number ? ((Number) o).doubleValue() : 0; }

    /** La page vient de disparaître : on garde le son en cours, et on le continue s'il jouait. */
    static void start(Context c0, JsonObject last, long lastAt) {
        final Context c = c0.getApplicationContext();      // toujours le même : sinon Android croit que deux applis se disputent le son
        if (on || J.s(last, "title") == null || plan.get("id") == null) return;
        String remote = J.s(last, "remote");
        if (remote != null && !remote.isEmpty()) return;             // le son sort sur un autre appareil
        on = true; n = 0; errors = 0; heard = new JsonArray(); cur = new JsonObject(); cur.putAll(last);
        cur.put("id", J.s(plan, "id"));
        double rate = last.get("rate") instanceof Number ? num(last.get("rate")) : 1;
        boolean was = Boolean.TRUE.equals(last.get("playing"));
        pos = num(last.get("position")) + (was ? (SystemClock.elapsedRealtime() - lastAt) / 1000.0 * rate : 0);
        Log.i("Aura", "secours : page fermée par Android, " + (was ? "je continue " : "en pause ") + J.s(plan, "id") + " à " + (int) pos + " s");
        playing = was;
        if (was) load(c); else push(c);
        H.removeCallbacks(tick); ctx = c; H.postDelayed(tick, 1000);
    }

    private static Context ctx;
    private static final Runnable tick = new Runnable() { public void run() {
        if (!on) return;
        double stop = num(plan.get("stopAt"));
        if (playing && stop > 0 && System.currentTimeMillis() >= stop) { plan.put("stopAt", 0); pause(ctx); }
        H.postDelayed(this, 1000);
    } };

    private static void load(final Context c) {
        release();
        final int g = ++gen; final String id = J.s(cur, "id");
        if (!gain(c)) { playing = false; push(c); return; }
        try {
            final MediaPlayer m = new MediaPlayer(); mp = m;
            m.setWakeMode(c, android.os.PowerManager.PARTIAL_WAKE_LOCK);
            m.setAudioAttributes(attrs());
            m.setDataSource("http://127.0.0.1:" + MainActivity.port + "/api/stream/" + id);
            m.setOnPreparedListener(new MediaPlayer.OnPreparedListener() { public void onPrepared(MediaPlayer x) {
                if (g != gen) return;
                ready = true; errors = 0;
                if (x.getDuration() > 0) cur.put("duration", x.getDuration() / 1000.0);
                if (pos > 1) x.seekTo((long) (pos * 1000), MediaPlayer.SEEK_CLOSEST);
                if (playing) { x.start(); speed(x); }
                push(c);
            } });
            m.setOnCompletionListener(new MediaPlayer.OnCompletionListener() { public void onCompletion(MediaPlayer x) {
                if (g != gen) return;
                if (Boolean.TRUE.equals(plan.get("end"))) { plan.put("end", false); pos = 0; playing = false; release(); push(c); return; }
                if (Boolean.TRUE.equals(plan.get("one"))) { pos = 0; load(c); return; }
                step(c, 1);
            } });
            m.setOnErrorListener(new MediaPlayer.OnErrorListener() { public boolean onError(MediaPlayer x, int what, int extra) {
                if (g != gen) return true;
                Log.w("Aura", "secours : erreur " + what + " " + extra + " sur " + id);
                fail(c); return true;
            } });
            push(c);
            m.prepareAsync();
        } catch (Exception e) { Log.w("Aura", "secours " + e); fail(c); }
    }

    private static void fail(Context c) {
        if (++errors > 3) { playing = false; release(); push(c); return; }
        step(c, 1);
    }

    private static void speed(MediaPlayer m) {
        float r = cur.get("rate") instanceof Number ? (float) num(cur.get("rate")) : 1f;
        if (r != 1f && r > 0) try { m.setPlaybackParams(new PlaybackParams().setSpeed(r)); } catch (Exception ignored) {}
    }

    /** Son suivant (+1) ou précédent (-1) dans la file prévue par la page. */
    private static void step(Context c, int d) {
        JsonArray items = J.arr(plan, "items");
        int k = n + d;
        if (d < 0 && (position() > 3 || k < 0)) { seek(c, 0); return; }
        JsonObject t = k == 0 ? J.obj(plan, "first") : items != null && k <= items.size() ? (JsonObject) items.get(k - 1) : null;
        if (t == null) { playing = false; pos = 0; release(); push(c); return; }       // fin de la file prévue
        n = k; pos = 0; playing = true;
        JsonObject o = new JsonObject(); o.putAll(t); o.put("position", 0); o.put("mode", cur.get("mode"));
        cur = o;
        JsonArray e = new JsonArray(); e.add(J.s(t, "id")); e.add(System.currentTimeMillis() / 60000); e.add(k); heard.add(e);
        load(c);
    }

    static double position() {
        if (mp != null && ready) try { pos = mp.getCurrentPosition() / 1000.0; } catch (Exception ignored) {}
        return pos;
    }

    private static void seek(Context c, double s) {
        pos = s; if (mp != null && ready) mp.seekTo((long) (s * 1000), MediaPlayer.SEEK_CLOSEST);
        push(c);
    }

    private static void pause(Context c) { position(); playing = false; if (mp != null && ready) mp.pause(); push(c); }

    private static void play(Context c) {
        if (playing) return;
        playing = true;
        if (mp != null && ready && gain(c)) { mp.start(); speed(mp); push(c); } else load(c);
    }

    /** Commandes de la notification, du casque, de l'écran de verrouillage. */
    static void cmd(Context c0, String a, double arg) {
        final Context c = c0.getApplicationContext();
        if (!on) return;
        resumeOnGain = false; Log.i("Aura", "secours : commande " + a + (playing ? " (en lecture)" : " (en pause)"));
        switch (a) {
            case "toggle": if (playing) pause(c); else play(c); break;
            case "play": play(c); break;
            case "pause": pause(c); break;
            case "next": step(c, 1); break;
            case "prev": step(c, -1); break;
            case "seek": seek(c, arg); break;
            default: break;
        }
    }

    private static void push(Context c) {
        JsonObject o = new JsonObject(); o.putAll(cur);
        o.put("playing", playing); o.put("position", position());
        MediaService.show(c, o);
    }

    /** La page est revenue : où on en est (la musique continue ici jusqu'à ce que la page joue, voir stop). */
    static String handoff() {
        if (!on) return "";
        return J.str(J.o("base", J.s(plan, "id"), "n", n, "track", cur, "pos", position(), "playing", playing, "heard", heard));
    }

    static void stop() {
        if (!on) return;
        on = false; playing = false; H.removeCallbacks(tick); release();
        if (focus != null && ctx != null) ((AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE)).abandonAudioFocusRequest(focus);
        focus = null;
    }

    private static void release() { gen++; ready = false; if (mp != null) { try { mp.release(); } catch (Exception ignored) {} mp = null; } }

    private static AudioAttributes attrs() {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
    }

    private static boolean gain(final Context c) {
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        if (focus == null) focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(attrs())
                .setOnAudioFocusChangeListener(new AudioManager.OnAudioFocusChangeListener() { public void onAudioFocusChange(int f) {
                    if (!on) return; Log.i("Aura", "secours : focus " + f);
                    if (f == AudioManager.AUDIOFOCUS_GAIN) { if (resumeOnGain) { resumeOnGain = false; play(c); } }
                    else if (f == AudioManager.AUDIOFOCUS_LOSS || f == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                        if (playing) { pause(c); resumeOnGain = f == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT; }      // appel : on reprend après
                    }
                } }, H).build();
        return am.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }
}
