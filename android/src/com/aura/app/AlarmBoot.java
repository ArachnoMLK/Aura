package com.aura.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Réveil en musique : programmé comme un vrai réveil Android, et reprogrammé après un redémarrage du téléphone. */
public class AlarmBoot extends BroadcastReceiver {
    static void schedule(Context c, long at) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        Intent open = new Intent(c, MainActivity.class).setAction("aura.ALARM").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(c, 77, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        am.cancel(pi);
        c.getSharedPreferences("aura", Context.MODE_PRIVATE).edit().putLong("alarm", at).apply();
        if (at <= System.currentTimeMillis()) return;
        PendingIntent show = PendingIntent.getActivity(c, 78, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        try { am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, show), pi); }
        catch (SecurityException e) { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi); }
    }

    @Override public void onReceive(Context c, Intent i) {
        long at = c.getSharedPreferences("aura", Context.MODE_PRIVATE).getLong("alarm", 0);
        if (at > System.currentTimeMillis()) schedule(c, at);
    }
}
