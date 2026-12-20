package com.aura.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.widget.RemoteViews;

/** Widget d'écran d'accueil : pochette, titre, précédent / lecture / suivant. */
public class AuraWidget extends AppWidgetProvider {
    private static String title = "Nightloop", artist;
    private static Bitmap art;
    private static boolean playing;

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) { m.updateAppWidget(ids, views(c)); }

    /** Appelé par le service de lecture à chaque changement. */
    static void push(Context c, String t, String a, Bitmap cover, boolean play) {
        title = t == null || t.isEmpty() ? "Nightloop" : t;
        artist = a == null ? "" : a;
        art = cover;
        playing = play;
        try {
            AppWidgetManager m = AppWidgetManager.getInstance(c);
            int[] ids = m.getAppWidgetIds(new ComponentName(c, AuraWidget.class));
            if (ids.length > 0) m.updateAppWidget(ids, views(c));
        } catch (Exception ignored) {}
    }

    private static PendingIntent action(Context c, String a) {
        return PendingIntent.getForegroundService(c, 40 + a.hashCode() % 1000, new Intent(c, MediaService.class).setAction(a), PendingIntent.FLAG_IMMUTABLE);
    }

    private static RemoteViews views(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        v.setTextViewText(R.id.w_title, title);
        v.setTextViewText(R.id.w_artist, artist == null ? Lang.t(c, "Touche pour ouvrir", "Tap to open") : artist);
        if (art != null) v.setImageViewBitmap(R.id.w_cover, art);
        else v.setImageViewResource(R.id.w_cover, R.mipmap.ic_launcher);
        v.setImageViewResource(R.id.w_play, playing ? R.drawable.ic_pause_dark : R.drawable.ic_play_dark);
        PendingIntent open = PendingIntent.getActivity(c, 39, new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.w_root, open);
        v.setOnClickPendingIntent(R.id.w_cover, open);
        boolean alive = MainActivity.web != null;
        v.setOnClickPendingIntent(R.id.w_play, alive ? action(c, "toggle") : open);
        v.setOnClickPendingIntent(R.id.w_prev, alive ? action(c, "prev") : open);
        v.setOnClickPendingIntent(R.id.w_next, alive ? action(c, "next") : open);
        return v;
    }
}
