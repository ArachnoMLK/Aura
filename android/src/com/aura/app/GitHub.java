package com.aura.app;

import com.grack.nanojson.JsonObject;

/** Dernière version d'Aura publiée sur GitHub (dépôt public, aucune donnée personnelle envoyée). */
public final class GitHub {
    private GitHub() {}

    public static final String REPO = "ArachnoMLK/Aura";
    private static JsonObject last;
    private static long lastAt;
    private static boolean lastBeta;

    /** {code, name, size, url} ou null (hors ligne, pas d'APK dans la release…). Gardé 10 min en mémoire. */
    /** 1.0 à 1.59, puis 2.0 à partir du numéro 60 (les étiquettes GitHub restent v1.numéro). */
    public static String vName(long code) { return code < 60 ? "1." + code : "2." + (code - 60); }

    public static JsonObject latest(boolean force) { return latest(force, false); }

    /** beta : prend aussi les versions d'essai (« pre-release » sur GitHub). */
    public static synchronized JsonObject latest(boolean force, boolean beta) {
        if (!force && last != null && lastBeta == beta && System.currentTimeMillis() - lastAt < 600000) return last;
        try {
            JsonObject rel = null;
            if (beta) {
                for (Object o : (com.grack.nanojson.JsonArray) J.parseAny(Net.get("https://api.github.com/repos/" + REPO + "/releases?per_page=15", null))) {
                    JsonObject x = (JsonObject) o;
                    String t = J.s(x, "tag_name");
                    if (x.getBoolean("draft", false) || t == null || !t.matches("v1\\.\\d+")) continue;
                    if (rel == null || Integer.parseInt(t.substring(3)) > Integer.parseInt(J.s(rel, "tag_name").substring(3))) rel = x;
                }
                if (rel == null) return null;
            } else rel = J.parse(Net.get("https://api.github.com/repos/" + REPO + "/releases/latest", null));
            String tag = J.s(rel, "tag_name");
            if (tag == null || !tag.matches("v1\\.\\d+")) return null;
            for (Object o : rel.getArray("assets")) {
                JsonObject a = (JsonObject) o;
                if (!"Aura.apk".equals(a.getString("name"))) continue;
                last = J.o("code", Integer.parseInt(tag.substring(3)), "name", vName(Integer.parseInt(tag.substring(3))), "size", a.getLong("size"),
                        "url", "https://github.com/" + REPO + "/releases/download/" + tag + "/Aura.apk",
                        "pre", rel.getBoolean("prerelease", false));
                lastAt = System.currentTimeMillis();
                lastBeta = beta;
                return last;
            }
        } catch (Exception e) { /* hors ligne ou GitHub indisponible */ }
        return null;
    }
}
