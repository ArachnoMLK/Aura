package com.aura.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import java.util.Calendar;

/**
 * Réveil en musique : programmé comme un vrai réveil Android. Tout est gardé ici (heure, jours, sons), pour sonner
 * même si l'appli a été fermée, et pour se reprogrammer tout seul : sonnerie suivante, redémarrage, mise à jour, changement d'heure.
 * Android 14 interdit à un réveil d'ouvrir un écran directement : il prévient donc ce récepteur, qui lance AlarmService.
 */
public class AlarmBoot extends BroadcastReceiver {
    static final String RING = "aura.RING";

    private static SharedPreferences sp(Context c) { return c.getSharedPreferences("aura", Context.MODE_PRIVATE); }
    static JsonObject plan(Context c) { return J.parse(sp(c).getString("alarmPlan", "{}")); }

    /** Nouveau réglage venu de l'interface : { on, time, days, fade, vol, snooze, vib, tracks }. */
    static void save(Context c, String json) {
        SharedPreferences.Editor e = sp(c).edit().putString("alarmPlan", json);
        if (!Boolean.TRUE.equals(J.parse(json).get("on"))) e.remove("snooze");
        e.apply(); arm(c);
    }

    static void snooze(Context c, int min) { sp(c).edit().putLong("snooze", System.currentTimeMillis() + min * 60000L).apply(); arm(c); }

    /** Prochaine sonnerie, en millisecondes (0 : aucune). Sans jour choisi, il sonne une seule fois. */
    static long next(JsonObject p) {
        String t = J.s(p, "time");
        if (!Boolean.TRUE.equals(p.get("on")) || t == null || !t.matches("\\d{1,2}:\\d{2}.*")) return 0;
        JsonArray days = J.arr(p, "days");
        for (int k = 0; k < 8; k++) {
            Calendar d = Calendar.getInstance();
            d.add(Calendar.DAY_OF_YEAR, k);
            d.set(Calendar.HOUR_OF_DAY, Integer.parseInt(t.split(":")[0])); d.set(Calendar.MINUTE, Integer.parseInt(t.split(":")[1].substring(0, 2)));
            d.set(Calendar.SECOND, 0); d.set(Calendar.MILLISECOND, 0);
            boolean ok = days.isEmpty();
            for (Object x : days) if (x instanceof Number && ((Number) x).intValue() == d.get(Calendar.DAY_OF_WEEK) - 1) ok = true;
            if (ok && d.getTimeInMillis() > System.currentTimeMillis()) return d.getTimeInMillis();
        }
        return 0;
    }

    /** Programme (ou annule) la prochaine sonnerie. */
    static long arm(Context c) {
        long at = next(plan(c)), sn = sp(c).getLong("snooze", 0), test = sp(c).getLong("alarmTest", 0), now = System.currentTimeMillis();
        if (sn > now && (at == 0 || sn < at)) at = sn;
        if (test > now && (at == 0 || test < at)) at = test;
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        PendingIntent old = PendingIntent.getActivity(c, 77, new Intent(c, MainActivity.class).setAction("aura.ALARM"), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_NO_CREATE);
        if (old != null) { am.cancel(old); old.cancel(); }            // réveil programmé par une version d'avant la 1.52
        PendingIntent pi = PendingIntent.getBroadcast(c, 79, new Intent(c, AlarmBoot.class).setAction(RING).addFlags(Intent.FLAG_RECEIVER_FOREGROUND), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        am.cancel(pi);
        if (at == 0) return 0;
        PendingIntent show = PendingIntent.getActivity(c, 78, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        try { am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, show), pi); }
        catch (SecurityException e) { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi); }
        Log.i("Aura", "réveil programmé : " + new java.util.Date(at));
        return at;
    }

    static void test(Context c, int sec) { sp(c).edit().putLong("alarmTest", System.currentTimeMillis() + sec * 1000L).apply(); arm(c); }

    @Override public void onReceive(Context c, Intent i) {
        if (!RING.equals(i.getAction())) { arm(c); return; }
        Log.i("Aura", "réveil : il sonne");
        boolean test = sp(c).getLong("alarmTest", 0) > 0, again = sp(c).getLong("snooze", 0) > 0;
        sp(c).edit().remove("alarmTest").remove("snooze").apply();
        JsonObject p = plan(c);
        if (!test && !again && J.arr(p, "days").isEmpty()) { p.put("on", false); sp(c).edit().putString("alarmPlan", J.str(p)).apply(); }      // une seule fois
        arm(c);
        c.startForegroundService(new Intent(c, AlarmService.class).setAction(RING));
    }
}
