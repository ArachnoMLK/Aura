package com.aura.app;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Lit une playlist publique Spotify, Deezer ou YouTube (même résultat que import_list dans sources.py). */
final class Importer {
    private Importer() {}

    private static Matcher m(String re, String s) { return Pattern.compile(re, Pattern.DOTALL).matcher(s); }

    static JsonObject read(String url) throws Exception {
        if (m("https://(link\\.deezer\\.com|deezer\\.page\\.link|spotify\\.link|spotify\\.app\\.link)/.*", url).matches()) {   // liens courts de partage
            java.net.HttpURLConnection c = Net.open(url, "GET", null, 15000);
            String page = new String(Net.readAll(c.getInputStream()), "UTF-8");
            Matcher f = m("https://(?:open\\.spotify\\.com|www\\.deezer\\.com)/[\\w/-]*(?:playlist|album)/\\w+", c.getURL() + " " + page);
            url = f.find() ? f.group() : "";
        }
        Matcher a = m("https?://open\\.spotify\\.com/(?:intl-\\w+/)?(playlist|album)/(\\w+).*", url);
        if (a.matches()) return spotify(a.group(1), a.group(2));
        a = m("https?://(?:www\\.)?deezer\\.com/(?:\\w\\w/)?(playlist|album)/(\\d+).*", url);
        if (a.matches()) return deezer("https://api.deezer.com/" + a.group(1) + "/" + a.group(2));
        a = m("https?://(?:(?:www|music|m)\\.)?(?:youtube\\.com|youtu\\.be)/.*[?&]list=([\\w-]+).*", url);
        return a.matches() ? YtMusic.playlistAll(a.group(1)) : null;
    }

    private static JsonObject spotify(String kind, String id) throws Exception {
        Matcher d = m("<script id=\"__NEXT_DATA__\"[^>]*>(.*?)</script>", Net.get("https://open.spotify.com/embed/" + kind + "/" + id, null));
        if (!d.find()) throw new Exception("page Spotify illisible");
        JsonObject e = J.obj(J.parse(d.group(1)), "props", "pageProps", "state", "data", "entity");
        if (e == null) throw new Exception("playlist Spotify illisible");
        JsonArray items = new JsonArray(), l = J.arr(e, "trackList");
        if (l != null) for (Object t : l) {
            Object ms = ((JsonObject) t).get("duration");
            String sub = J.s(t, "subtitle");
            items.add(J.o("title", J.s(t, "title"), "artist", sub == null ? "" : sub.replace((char) 160, ' '), "duration", ms instanceof Number ? Math.round(((Number) ms).doubleValue() / 1000) : 0));
        }
        JsonObject o = J.o("name", J.s(e, "name"), "items", items);
        if (items.size() >= 100) o.put("note", "Spotify ne montre que les 100 premiers titres. Pour tout récupérer, fais l'import sur PC avec un fichier CSV (exportify.net).");
        return o;
    }

    private static JsonObject deezer(String base) throws Exception {
        JsonObject d = J.parse(Net.get(base, null));
        if (d.get("error") != null) throw new Exception("playlist Deezer illisible");
        JsonArray items = new JsonArray();
        while (items.size() < 5000) {
            JsonObject p = J.parse(Net.get(base + "/tracks?limit=100&index=" + items.size(), null));
            JsonArray l = J.arr(p, "data");
            if (l == null || l.isEmpty()) break;
            for (Object t : l) items.add(J.o("title", J.s(t, "title"), "artist", J.s(J.obj(t, "artist"), "name"), "duration", ((JsonObject) t).get("duration")));
            if (p.get("next") == null) break;
        }
        return J.o("name", J.s(d, "title"), "items", items);
    }
}
