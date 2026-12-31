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
            Matcher f = m("https://(?:open\\.spotify\\.com|www\\.deezer\\.com)/[\\w/-]*(?:playlist|album|user|profile)/[\\w.%-]+", c.getURL() + " " + page);
            url = f.find() ? f.group() : "";
        }
        JsonObject pr = profile(url);
        if (pr != null) return pr;
        Matcher a = m("https?://open\\.spotify\\.com/(?:intl-\\w+/)?(playlist|album)/(\\w+).*", url);
        if (a.matches()) return spotify(a.group(1), a.group(2));
        a = m("https?://(?:www\\.)?deezer\\.com/(?:\\w\\w/)?(playlist|album|user)/(\\d+).*", url);      // user = ses coups de cœur
        if (a.matches()) return deezer("https://api.deezer.com/" + a.group(1) + "/" + a.group(2));
        a = m("https?://(?:(?:www|music|m)\\.)?(?:youtube\\.com|youtu\\.be)/.*[?&]list=([\\w-]+).*", url);
        return a.matches() ? YtMusic.playlistAll(a.group(1)) : null;
    }

    /** Lien d'un profil public : {profile: {app, name, pls, artists, albums}} (même résultat que sources.rs), ou null. */
    private static JsonObject profile(String url) throws Exception {
        Matcher a = m("https?://(?:www\\.)?deezer\\.com/(?:\\w\\w(?:-\\w\\w)?/)?profile/(\\d+).*", url);
        if (a.matches()) {
            String base = "https://api.deezer.com/user/" + a.group(1);
            JsonObject u = J.parse(Net.get(base, null));
            if (u.get("name") == null) throw new Exception("profil Deezer introuvable");
            JsonArray pls = new JsonArray(), artists = new JsonArray(), albums = new JsonArray();
            long n = J.parse(Net.get(base + "/tracks?limit=1", null)).getLong("total", 0);
            if (n > 0) pls.add(J.o("name", "Coups de cœur", "liked", true, "url", "https://www.deezer.com/user/" + a.group(1), "n", n));
            for (Object p : list(base + "/playlists")) if (!Boolean.TRUE.equals(J.nav(p, "is_loved_track"))) pls.add(J.o("name", J.s(p, "title"), "url", "https://www.deezer.com/playlist/" + ((JsonObject) p).getLong("id", 0), "n", J.nav(p, "nb_tracks")));
            for (Object p : list(base + "/artists")) artists.add(J.o("name", J.s(p, "name")));
            for (Object p : list(base + "/albums")) albums.add(J.o("title", J.s(p, "title"), "artist", J.s(p, "artist", "name")));
            return J.o("profile", J.o("app", "Deezer", "name", J.s(u, "name"), "pls", pls, "artists", artists, "albums", albums));
        }
        a = m("https?://open\\.spotify\\.com/(?:intl-\\w+/)?user/([^/?#]+).*", url);
        if (a.matches()) {
            Matcher d = m("<script id=\"initialState\" type=\"text/plain\">([^<]*)", Net.get("https://open.spotify.com/user/" + a.group(1), java.util.Collections.singletonMap("User-Agent", "Nightloop")));      // à un navigateur récent, Spotify envoie une page vide
            if (!d.find()) throw new Exception("profil Spotify illisible");
            JsonObject its = J.obj(J.parse(new String(b64(d.group(1)), "UTF-8")), "entities", "items"), u = null;
            if (its != null) for (Object v : its.values()) if ("User".equals(J.s(v, "__typename"))) u = (JsonObject) v;
            if (u == null) throw new Exception("profil Spotify introuvable");
            JsonArray pls = new JsonArray();
            for (Object x : J.arr(u, "publicPlaylistsV2", "items")) {
                String uri = J.s(x, "data", "uri");
                if (uri != null && uri.startsWith("spotify:playlist:")) pls.add(J.o("name", J.s(x, "data", "name"), "url", "https://open.spotify.com/playlist/" + uri.substring(17)));
            }
            return J.o("profile", J.o("app", "Spotify", "name", J.s(u, "name"), "pls", pls, "all", J.nav(u, "publicPlaylistsV2", "totalCount")));
        }
        a = m("https?://(?:(?:www|music|m)\\.)?youtube\\.com/(@[^/?#]+|channel/UC[\\w-]+|c/[^/?#]+|user/[^/?#]+).*", url);
        if (a.matches()) {
            java.util.HashMap<String, String> h = new java.util.HashMap<>();
            h.put("Cookie", "SOCS=CAI");
            String page = Net.get("https://www.youtube.com/" + a.group(1) + "/playlists", h);
            int i = page.indexOf("var ytInitialData = "), j = i < 0 ? -1 : page.indexOf(";</script>", i);
            if (j < 0) throw new Exception("chaîne YouTube illisible");
            JsonObject d = J.parse(page.substring(i + 20, j));
            JsonArray pls = new JsonArray();
            java.util.HashSet<String> seen = new java.util.HashSet<>();
            for (JsonObject x : J.findAll(d, "lockupViewModel", 200)) {
                String id = J.s(x, "contentId"), t = J.s(x, "metadata", "lockupMetadataViewModel", "title", "content");
                if (id != null && id.startsWith("PL") && seen.add(id)) pls.add(J.o("name", t == null ? "Playlist YouTube" : t, "url", "https://www.youtube.com/playlist?list=" + id));
            }
            return J.o("profile", J.o("app", "YouTube", "name", J.s(d, "metadata", "channelMetadataRenderer", "title"), "pls", pls, "all", pls.size() >= 30 ? pls.size() + 1 : pls.size()));
        }
        return null;
    }

    private static byte[] b64(String s) { return java.util.Base64.getDecoder().decode(s.trim()); }

    private static JsonArray list(String url) {
        JsonArray out = new JsonArray();
        while (out.size() < 2000) {
            JsonObject p;
            try { p = J.parse(Net.get(url + "?limit=100&index=" + out.size(), null)); } catch (Exception e) { break; }
            JsonArray l = J.arr(p, "data");
            if (l.isEmpty()) break;
            out.addAll(l);
            if (p.get("next") == null) break;
        }
        return out;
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
        if (items.size() >= 100) {
            o.put("note", "Spotify ne montre que les 100 premiers titres. Pour tout récupérer, exporte la playlist en CSV (exportify.net) et choisis ce fichier ici.");
            try {                                               // le vrai nombre de titres est sur la page publique
                Matcher n = m("music:song_count\" content=\"(\\d+)", Net.get("https://open.spotify.com/" + kind + "/" + id, java.util.Collections.singletonMap("User-Agent", "Nightloop")));
                if (n.find()) o.put("all", Long.parseLong(n.group(1)));
            } catch (Exception ignored) { }
        }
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
