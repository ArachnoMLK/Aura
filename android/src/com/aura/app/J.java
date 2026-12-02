package com.aura.app;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;
import com.grack.nanojson.JsonParser;
import com.grack.nanojson.JsonWriter;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Petits outils JSON (au-dessus de nanojson, déjà embarqué par NewPipe). */
public final class J {
    private J() {}

    public static JsonObject parse(String s) {
        try { return JsonParser.object().from(s); } catch (Exception e) { return new JsonObject(); }
    }

    public static Object parseAny(String s) {
        try { return JsonParser.any().from(s); } catch (Exception e) { return null; }
    }

    public static String str(Object o) { return JsonWriter.string(o); }

    /** Navigation tolérante : J.nav(o, "a", 0, "b") renvoie null si un maillon manque. */
    public static Object nav(Object o, Object... path) {
        for (Object k : path) {
            if (o == null) return null;
            if (k instanceof Integer) {
                if (!(o instanceof List)) return null;
                List<?> l = (List<?>) o;
                int i = (Integer) k;
                if (i < 0) i = l.size() + i;
                if (i < 0 || i >= l.size()) return null;
                o = l.get(i);
            } else {
                if (!(o instanceof Map)) return null;
                o = ((Map<?, ?>) o).get(k);
            }
        }
        return o;
    }

    public static JsonObject obj(Object o, Object... path) {
        Object v = nav(o, path);
        return v instanceof JsonObject ? (JsonObject) v : null;
    }

    public static JsonArray arr(Object o, Object... path) {
        Object v = nav(o, path);
        return v instanceof JsonArray ? (JsonArray) v : new JsonArray();
    }

    public static String s(Object o, Object... path) {
        Object v = nav(o, path);
        return v == null ? null : String.valueOf(v);
    }

    /** Texte d'un bloc YouTube « runs » ou « simpleText ». */
    public static String text(Object o) {
        if (o == null) return "";
        String st = s(o, "simpleText");
        if (st != null) return st;
        StringBuilder b = new StringBuilder();
        for (Object r : arr(o, "runs")) {
            String t = s(r, "text");
            if (t != null) b.append(t);
        }
        return b.toString();
    }

    /** Recherche en profondeur de toutes les valeurs associées à une clé. */
    public static List<JsonObject> findAll(Object o, String key, int max) {
        List<JsonObject> out = new ArrayList<>();
        find(o, key, out, max, 0);
        return out;
    }

    public static JsonObject findFirst(Object o, String key) {
        List<JsonObject> l = findAll(o, key, 1);
        return l.isEmpty() ? null : l.get(0);
    }

    private static void find(Object o, String key, List<JsonObject> out, int max, int depth) {
        if (o == null || out.size() >= max || depth > 40) return;
        if (o instanceof Map) {
            for (Map.Entry<?, ?> e : ((Map<?, ?>) o).entrySet()) {
                if (key.equals(e.getKey()) && e.getValue() instanceof JsonObject) {
                    out.add((JsonObject) e.getValue());
                    if (out.size() >= max) return;
                } else find(e.getValue(), key, out, max, depth + 1);
            }
        } else if (o instanceof List) {
            for (Object x : (List<?>) o) find(x, key, out, max, depth + 1);
        }
    }

    public static JsonObject o(Object... kv) {
        JsonObject r = new JsonObject();
        for (int i = 0; i + 1 < kv.length; i += 2) if (kv[i + 1] != null) r.put((String) kv[i], kv[i + 1]);
        return r;
    }
}
