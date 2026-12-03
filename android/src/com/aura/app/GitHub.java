package com.aura.app;

import com.grack.nanojson.JsonObject;

/** Dernière version d'Aura publiée sur GitHub (dépôt public, aucune donnée personnelle envoyée). */
public final class GitHub {
    private GitHub() {}

    public static final String REPO = "ArachnoMLK/Aura";
    private static JsonObject last;
    private static long lastAt;

    /** {code, name, size, url} ou null (hors ligne, pas d'APK dans la release…). Gardé 10 min en mémoire. */
    public static synchronized JsonObject latest(boolean force) {
        if (!force && last != null && System.currentTimeMillis() - lastAt < 600000) return last;
        try {
            JsonObject rel = J.parse(Net.get("https://api.github.com/repos/" + REPO + "/releases/latest", null));
            String tag = J.s(rel, "tag_name");
            if (tag == null || !tag.matches("v1\\.\\d+")) return null;
            for (Object o : rel.getArray("assets")) {
                JsonObject a = (JsonObject) o;
                if (!"Aura.apk".equals(a.getString("name"))) continue;
                last = J.o("code", Integer.parseInt(tag.substring(3)), "name", tag.substring(1), "size", a.getLong("size"),
                        "url", "https://github.com/" + REPO + "/releases/download/" + tag + "/Aura.apk");
                lastAt = System.currentTimeMillis();
                return last;
            }
        } catch (Exception e) { /* hors ligne ou GitHub indisponible */ }
        return null;
    }
}
