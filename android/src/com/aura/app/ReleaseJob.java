package com.aura.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import java.util.Calendar;
import java.util.HashSet;
import java.util.Set;

/**
 * Sorties de tes artistes, même appli fermée : toutes les ~3 h (toutes les heures le vendredi, jour des sorties),
 * Android réveille ce petit travail quand il y a du réseau. Il regarde les derniers singles et albums des artistes
 * que l'interface lui a confiés, et envoie une notification pour chaque nouveauté de l'année.
 */
public class ReleaseJob extends JobService {
    static final int ID = 4242;
    private static final String PREFS = "aura-releases";

    /** Appelé par l'interface après chaque vérification : liste des artistes à suivre + sorties déjà vues. */
    static void watch(Context c, String json) {
        c.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("watch", json).apply();
        schedule(c);
    }

    static void schedule(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js == null) return;
        boolean friday = Calendar.getInstance().get(Calendar.DAY_OF_WEEK) == Calendar.FRIDAY;
        long every = (friday ? 1 : 3) * 3600_000L;
        JobInfo cur = js.getPendingJob(ID);
        if (cur != null && cur.getIntervalMillis() == every) return;
        js.schedule(new JobInfo.Builder(ID, new ComponentName(c, ReleaseJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(every, 30 * 60_000L)
                .setPersisted(true)
                .build());
    }

    /** Sorties trouvées en arrière-plan depuis la dernière ouverture (puis oubliées). */
    static String take(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREFS, MODE_PRIVATE);
        String f = p.getString("found", "[]");
        p.edit().putString("found", "[]").apply();
        return f;
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread(new Runnable() {
            public void run() {
                try { check(getApplicationContext()); } catch (Throwable ignored) { }
                finally { jobFinished(params, false); schedule(getApplicationContext()); }
            }
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }

    private static void check(Context c) throws Exception {
        SharedPreferences p = c.getSharedPreferences(PREFS, MODE_PRIVATE);
        JsonObject w = J.parse(p.getString("watch", "{}"));
        JsonArray arts = w.getArray("arts"), seenA = w.getArray("seen");
        if (arts == null || arts.isEmpty()) return;
        if (seenA == null) { seenA = new JsonArray(); w.put("seen", seenA); }
        Set<String> seen = new HashSet<>();
        for (Object o : seenA) seen.add(String.valueOf(o));
        String year = String.valueOf(Calendar.getInstance().get(Calendar.YEAR));
        JsonArray found = J.arr(J.parseAny(p.getString("found", "[]")));
        if (found == null) found = new JsonArray();
        int notified = 0, n = 0;
        for (Object o : arts) {
            if (n++ >= 32) break;
            JsonObject a = (JsonObject) o;
            String id = a.getString("id");
            if (id == null) continue;
            JsonObject art;
            try { art = YtMusic.artist(id); } catch (Exception e) { continue; }
            JsonArray rel = new JsonArray();
            JsonArray sg = art.getArray("singles"), al = art.getArray("albums");
            if (sg != null) for (int i = 0; i < Math.min(3, sg.size()); i++) rel.add(sg.get(i));
            if (al != null) for (int i = 0; i < Math.min(2, al.size()); i++) rel.add(al.get(i));
            for (Object ro : rel) {
                JsonObject r = (JsonObject) ro;
                String rid = r.getString("id");
                if (rid == null || seen.contains(rid)) continue;
                seen.add(rid);
                seenA.add(rid);
                if (!year.equals(String.valueOf(r.get("year")))) continue;
                r.put("found", System.currentTimeMillis());
                if (r.getString("artist") == null) r.put("artist", a.getString("name"));
                found.add(0, r);
                if (notified++ < 3) notify(c, r);
            }
            Thread.sleep(400);
        }
        while (seenA.size() > 4000) seenA.remove(0);
        while (found.size() > 40) found.remove(found.size() - 1);
        p.edit().putString("watch", J.str(w)).putString("found", J.str(found)).apply();
    }

    private static void notify(Context c, JsonObject r) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || !nm.areNotificationsEnabled()) return;
        nm.createNotificationChannel(new NotificationChannel("aura-news", Lang.t(c, "Nouveautés de tes artistes", "New from your artists"), NotificationManager.IMPORTANCE_DEFAULT));
        String type = r.getString("type") == null ? Lang.t(c, "son", "song") : r.getString("type").toLowerCase();
        Intent open = new Intent(c, MainActivity.class).setAction("aura.RELEASE").putExtra("album", r.getString("id"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int code = r.getString("id").hashCode();
        nm.notify(code, new Notification.Builder(c, "aura-news")
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(Lang.t(c, "Nouveau ", "New ") + type + Lang.t(c, " de ", " by ") + r.getString("artist"))
                .setContentText(r.getString("title"))
                .setAutoCancel(true)
                .setContentIntent(PendingIntent.getActivity(c, code, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
                .build());
    }
}
