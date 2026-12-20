package com.aura.app;

import android.content.Context;

/** Langue des textes affichés par Android (notifications, widget) : celle choisie dans les Réglages de l'appli. */
final class Lang {
    private static Boolean en;

    private Lang() {}

    static void set(Context c, String l) {
        en = "en".equals(l);
        c.getSharedPreferences("aura", Context.MODE_PRIVATE).edit().putString("lang", l).apply();
    }

    static boolean en(Context c) {
        if (en == null) {
            String l = c.getSharedPreferences("aura", Context.MODE_PRIVATE).getString("lang", null);
            en = l != null ? l.equals("en") : !"fr".equals(java.util.Locale.getDefault().getLanguage());
        }
        return en;
    }

    static String t(Context c, String fr, String english) { return en(c) ? english : fr; }
}
