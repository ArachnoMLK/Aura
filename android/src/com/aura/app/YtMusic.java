package com.aura.app;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Client YouTube Music (API « InnerTube », client WEB_REMIX) : recherche, artistes, albums, playlists, radio.
 * Les éléments sont classés par type de page (artiste, album…), indépendamment de la langue.
 */
public final class YtMusic {
    private static final String API = "https://music.youtube.com/youtubei/v1/";
    private static final String P_SONGS = "EgWKAQIIAWoMEA4QChADEAQQCRAF";
    private static final String P_VIDEOS = "EgWKAQIQAWoMEA4QChADEAQQCRAF";
    private static final String P_PODCASTS = "EgWKAQJQAWoMEA4QChADEAQQCRAF";
    private static final String P_EPISODES = "EgWKAQJIAWoMEA4QChADEAQQCRAF";
    private static final Pattern DUR = Pattern.compile("^\\d{1,2}:\\d{2}(:\\d{2})?$");
    private static final Pattern YEAR = Pattern.compile("^(19|20)\\d{2}$");
    private static final Set<String> LABELS = new HashSet<>(Arrays.asList("Titre", "Titres", "Song", "Songs", "Vidéo", "Video", "Épisode", "Episode", "Morceau", "Single", "EP", "Album", "Artiste", "Artist", "Playlist"));
    private static String visitor;

    private YtMusic() {}

    // ------------------------------------------------------------------ appel InnerTube
    private static synchronized String visitorId() {
        if (visitor != null) return visitor;
        try {
            String html = Net.get("https://music.youtube.com/", null);
            Matcher m = Pattern.compile("\"VISITOR_DATA\":\"([^\"]+)\"").matcher(html);
            visitor = m.find() ? m.group(1) : "";
        } catch (Exception e) { visitor = ""; }
        return visitor;
    }

    public static JsonObject call(String endpoint, JsonObject body) throws Exception {
        SimpleDateFormat f = new SimpleDateFormat("yyyyMMdd", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        JsonObject client = J.o("clientName", "WEB_REMIX", "clientVersion", "1." + f.format(new Date()) + ".01.00", "hl", "fr", "gl", "FR");
        body.put("context", J.o("client", client, "user", new JsonObject()));
        Map<String, String> h = new HashMap<>();
        h.put("Origin", "https://music.youtube.com");
        h.put("Referer", "https://music.youtube.com/");
        h.put("Accept-Language", "fr-FR,fr;q=0.9");
        String v = visitorId();
        if (!v.isEmpty()) h.put("X-Goog-Visitor-Id", v);
        return J.parse(Net.postJson(API + endpoint + "?prettyPrint=false", J.str(body), h));
    }

    // ------------------------------------------------------------------ utilitaires
    static String big(String u, int n) {
        if (u == null) return null;
        if (u.contains("googleusercontent.com") || u.contains("ggpht.com")) {
            if (u.matches(".*=s\\d+$")) return u.replaceAll("=s\\d+$", "=s" + n);
            if (u.matches(".*=w\\d+-h\\d+.*")) return u.replaceAll("=w\\d+-h\\d+.*$", "=w" + n + "-h" + n + "-l90-rj");
            return u + "=w" + n + "-h" + n + "-l90-rj";
        }
        return u;
    }

    static boolean square(String u) { return u != null && (u.contains("googleusercontent.com") || u.contains("ggpht.com") || u.contains("podcasts_artwork") || u.contains("square_thumbnail")); }

    /** « 1 h 05 min », « 26 min » -> secondes. */
    static int durText(String t) {
        if (t == null) return 0;
        t = t.replace('\u00a0', ' ');
        int v = 0;
        Matcher h = Pattern.compile("(\\d+)\\s*h").matcher(t), m = Pattern.compile("(\\d+)\\s*min").matcher(t), sc = Pattern.compile("(\\d+)\\s*s\\b").matcher(t);
        if (h.find()) v += Integer.parseInt(h.group(1)) * 3600;
        if (m.find()) v += Integer.parseInt(m.group(1)) * 60;
        if (sc.find()) v += Integer.parseInt(sc.group(1));
        return v > 0 ? v : seconds(t.trim());
    }

    static String lastThumb(Object o) {
        JsonArray t = findArray(o, "thumbnails", 0);
        if (t == null || t.isEmpty()) return null;
        return J.s(t.get(t.size() - 1), "url");
    }

    private static JsonArray findArray(Object o, String key, int depth) {
        if (o == null || depth > 12) return null;
        if (o instanceof Map) {
            Object v = ((Map<?, ?>) o).get(key);
            if (v instanceof JsonArray) return (JsonArray) v;
            for (Object x : ((Map<?, ?>) o).values()) { JsonArray r = findArray(x, key, depth + 1); if (r != null) return r; }
        } else if (o instanceof List) {
            for (Object x : (List<?>) o) { JsonArray r = findArray(x, key, depth + 1); if (r != null) return r; }
        }
        return null;
    }

    static String pageType(Object navEndpoint) {
        return J.s(navEndpoint, "browseEndpoint", "browseEndpointContextSupportedConfigs", "browseEndpointContextMusicConfig", "pageType");
    }

    static int seconds(String s) {
        if (s == null || !DUR.matcher(s.trim()).matches()) return 0;
        int v = 0;
        for (String p : s.trim().split(":")) v = v * 60 + Integer.parseInt(p);
        return v;
    }

    static String vtype(String mvt) {
        if (mvt == null) return null;
        if (mvt.contains("ATV")) return "ATV";
        if (mvt.contains("OMV") || mvt.contains("UGC")) return "OMV";
        return null;
    }

    private static boolean sep(String t) {
        String x = t.trim();
        return x.isEmpty() || x.equals("•") || x.equals("&") || x.equals(",") || x.equals("et") || x.equals("and");
    }

    private static boolean noise(String t) {
        String x = t.toLowerCase(Locale.ROOT);
        return x.contains("vues") || x.contains("views") || x.contains("lectures") || x.contains("plays") || x.contains("abonnés") || x.contains("subscribers") || x.contains("auditeurs");
    }

    /** Construit l'objet « titre » utilisé par l'interface. */
    static JsonObject track(String vid, String title, List<String[]> artists, String plainArtist, String album, String albumId,
                            int dur, String thumb, String mvt) {
        JsonObject t = new JsonObject();
        t.put("id", vid);
        t.put("title", title == null ? "" : title);
        StringBuilder an = new StringBuilder();
        String aid = null;
        for (String[] a : artists) { if (an.length() > 0) an.append(", "); an.append(a[0]); if (aid == null && a[1] != null) aid = a[1]; }
        String artist = an.length() > 0 ? an.toString() : (plainArtist != null && !plainArtist.isEmpty() ? plainArtist : "Artiste inconnu");
        t.put("artist", artist);
        if (aid != null) t.put("artistId", aid);
        if (album != null && !album.isEmpty()) t.put("album", album);
        if (albumId != null) t.put("albumId", albumId);
        t.put("duration", dur);
        String th = thumb != null ? big(thumb, 544) : "https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg";
        t.put("thumb", th);
        t.put("sq", square(th));
        t.put("channel", "");
        String vt = vtype(mvt);
        if (vt != null) t.put("vt", vt);
        return t;
    }

    // ------------------------------------------------------------------ éléments « liste » (titres, artistes, albums…)
    static JsonObject listItem(JsonObject r, JsonObject albumCtx) {
        JsonArray cols = J.arr(r, "flexColumns");
        List<JsonArray> runs = new ArrayList<>();
        for (Object c : cols) runs.add(J.arr(c, "musicResponsiveListItemFlexColumnRenderer", "text", "runs"));
        if (runs.isEmpty()) return null;
        String title = J.text(J.nav(cols, 0, "musicResponsiveListItemFlexColumnRenderer", "text"));
        String vid = J.s(r, "playlistItemData", "videoId");
        JsonObject we = J.obj(r, "overlay", "musicItemThumbnailOverlayRenderer", "content", "musicPlayButtonRenderer", "playNavigationEndpoint", "watchEndpoint");
        if (we == null && !runs.get(0).isEmpty()) we = J.obj(runs.get(0).get(0), "navigationEndpoint", "watchEndpoint");
        if (vid == null) vid = J.s(we, "videoId");
        String mvt = J.s(we, "watchEndpointMusicSupportedConfigs", "watchEndpointMusicConfig", "musicVideoType");
        String thumb = lastThumb(J.nav(r, "thumbnail"));

        if (vid != null) {
            List<String[]> artists = new ArrayList<>();
            List<String> plain = new ArrayList<>();
            String album = null, albumId = null, podName = null, podId = null;
            int dur = 0;
            for (int ci = 1; ci < runs.size(); ci++) {
                for (Object run : runs.get(ci)) {
                    String t = J.s(run, "text");
                    if (t == null) continue;
                    Object nv = J.nav(run, "navigationEndpoint");
                    String pt = pageType(nv), bid = J.s(nv, "browseEndpoint", "browseId");
                    if (pt != null && (pt.contains("ARTIST") || pt.contains("USER_CHANNEL"))) artists.add(new String[]{t, bid});
                    else if (pt != null && pt.contains("ALBUM")) { album = t; albumId = bid; }
                    else if (pt != null && pt.contains("PODCAST")) { podName = t; podId = bid; }
                    else if (DUR.matcher(t.trim()).matches()) dur = seconds(t);
                    else if (!sep(t) && !noise(t)) plain.add(t.trim());
                }
            }
            String fixed = J.text(J.nav(r, "fixedColumns", 0, "musicResponsiveListItemFixedColumnRenderer", "text"));
            if (dur == 0) dur = seconds(fixed);
            String plainArtist = null;
            for (String p : plain) { if (LABELS.contains(p)) continue; if (album != null && p.equals(album)) continue; plainArtist = p; break; }
            if (artists.isEmpty() && albumCtx != null && plainArtist == null) {
                artists.add(new String[]{J.s(albumCtx, "artist"), J.s(albumCtx, "artistId")});
            }
            if (albumCtx != null && album == null) { album = J.s(albumCtx, "title"); albumId = J.s(albumCtx, "id"); }
            if (thumb == null && albumCtx != null) thumb = J.s(albumCtx, "thumb");
            boolean ep = mvt != null && mvt.contains("PODCAST");
            JsonObject t = track(vid, title, artists, ep && podName != null ? podName : plainArtist, album, albumId, dur, thumb, mvt);
            if (ep) {
                t.put("ep", true);
                if (podName != null) t.put("artist", podName);
                if (podId != null) t.put("podcastId", podId.replaceFirst("^MPSP", ""));
                if (!plain.isEmpty()) t.put("date", plain.get(0));
            }
            t.put("_kind", "track");
            return t;
        }
        Object nv = J.nav(r, "navigationEndpoint");
        String pt = pageType(nv), bid = J.s(nv, "browseEndpoint", "browseId");
        if (pt == null || bid == null) return null;
        String sub = runs.size() > 1 ? J.text(J.nav(cols, 1, "musicResponsiveListItemFlexColumnRenderer", "text")) : "";
        if (pt.contains("ARTIST")) {
            String subs = "";
            for (String part : sub.split("•")) if (noise(part)) subs = part.trim();
            return J.o("_kind", "artist", "id", bid, "name", title, "thumb", big(thumb, 400), "subs", subs);
        }
        if (pt.contains("ALBUM")) return albumFromRuns(bid, title, runs.size() > 1 ? runs.get(1) : new JsonArray(), thumb);
        if (pt.contains("PODCAST")) return J.o("_kind", "podcast", "id", bid.replaceFirst("^MPSP", ""), "title", title, "author", plainAuthor(sub), "thumb", big(thumb, 544));
        if (pt.contains("PLAYLIST")) return J.o("_kind", "playlist", "id", bid.startsWith("VL") ? bid.substring(2) : bid, "title", title, "author", plainAuthor(sub), "thumb", big(thumb, 544));
        return null;
    }

    private static String plainAuthor(String sub) {
        for (String part : sub.split("•")) { String p = part.trim(); if (!p.isEmpty() && !LABELS.contains(p) && !noise(p) && !YEAR.matcher(p).matches() && !DUR.matcher(p).matches()) return p; }
        return "";
    }

    private static JsonObject albumFromRuns(String bid, String title, JsonArray sub, String thumb) {
        String type = "Album", year = "", artist = "", artistId = null;
        boolean first = true;
        for (Object run : sub) {
            String t = J.s(run, "text");
            if (t == null || sep(t)) continue;
            Object nv = J.nav(run, "navigationEndpoint");
            String pt = pageType(nv);
            if (pt != null && pt.contains("ARTIST")) { artist = artist.isEmpty() ? t : artist + ", " + t; if (artistId == null) artistId = J.s(nv, "browseEndpoint", "browseId"); }
            else if (YEAR.matcher(t.trim()).matches()) year = t.trim();
            else if (first && LABELS.contains(t.trim())) type = t.trim();
            else if (artist.isEmpty() && !noise(t)) artist = t.trim();
            first = false;
        }
        return J.o("_kind", "album", "id", bid, "title", title, "artist", artist, "artistId", artistId, "year", year, "type", type, "thumb", big(thumb, 544));
    }

    // ------------------------------------------------------------------ éléments « carte » (carrousels)
    static JsonObject twoRow(JsonObject r) {
        String title = J.text(J.nav(r, "title"));
        Object nv = J.nav(r, "navigationEndpoint");
        String thumb = lastThumb(J.nav(r, "thumbnailRenderer"));
        JsonArray sub = J.arr(r, "subtitle", "runs");
        JsonObject we = J.obj(nv, "watchEndpoint");
        if (we != null && J.s(we, "videoId") != null) {
            List<String[]> artists = new ArrayList<>();
            for (Object run : sub) {
                String pt = pageType(J.nav(run, "navigationEndpoint"));
                if (pt != null && pt.contains("ARTIST")) artists.add(new String[]{J.s(run, "text"), J.s(run, "navigationEndpoint", "browseEndpoint", "browseId")});
            }
            String mvt = J.s(we, "watchEndpointMusicSupportedConfigs", "watchEndpointMusicConfig", "musicVideoType");
            JsonObject t = track(J.s(we, "videoId"), title, artists, plainAuthor(J.text(J.nav(r, "subtitle"))), null, null, 0, thumb, mvt);
            t.put("_kind", "track");
            return t;
        }
        String pt = pageType(nv), bid = J.s(nv, "browseEndpoint", "browseId");
        if (pt == null || bid == null) return null;
        if (pt.contains("ARTIST")) return J.o("_kind", "artist", "id", bid, "name", title, "thumb", big(thumb, 400), "subs", J.text(J.nav(r, "subtitle")));
        if (pt.contains("ALBUM")) return albumFromRuns(bid, title, sub, thumb);
        if (pt.contains("PODCAST")) return J.o("_kind", "podcast", "id", bid.replaceFirst("^MPSP", ""), "title", title, "author", plainAuthor(J.text(J.nav(r, "subtitle"))), "thumb", big(thumb, 544));
        if (pt.contains("PLAYLIST")) return J.o("_kind", "playlist", "id", bid.startsWith("VL") ? bid.substring(2) : bid, "title", title, "author", plainAuthor(J.text(J.nav(r, "subtitle"))), "thumb", big(thumb, 544));
        return null;
    }

    private static JsonObject clean(JsonObject o) { if (o != null) o.remove("_kind"); return o; }

    // ------------------------------------------------------------------ API publique
    public static JsonArray searchSongs(String q, int n) throws Exception {
        JsonObject res = call("search", J.o("query", q, "params", P_SONGS));
        JsonArray out = new JsonArray();
        for (JsonObject shelf : J.findAll(res, "musicShelfRenderer", 10))
            for (Object it : J.arr(shelf, "contents")) {
                JsonObject r = J.obj(it, "musicResponsiveListItemRenderer");
                JsonObject x = r == null ? null : listItem(r, null);
                if (x != null && "track".equals(x.get("_kind"))) { out.add(clean(x)); if (out.size() >= n) return out; }
            }
        return out;
    }

    public static JsonObject searchAll(String q) throws Exception {
        JsonObject res = call("search", J.o("query", q));
        JsonArray songs = new JsonArray(), videos = new JsonArray(), artists = new JsonArray(), albums = new JsonArray(), playlists = new JsonArray(), podcasts = new JsonArray(), episodes = new JsonArray();
        JsonObject top = null;
        Set<String> seen = new HashSet<>();
        JsonObject card = J.findFirst(res, "musicCardShelfRenderer");
        if (card != null) {
            Object run0 = J.nav(card, "title", "runs", 0);
            Object nv = J.nav(run0, "navigationEndpoint");
            String thumb = lastThumb(J.nav(card, "thumbnail"));
            String pt = pageType(nv), bid = J.s(nv, "browseEndpoint", "browseId");
            String name = J.s(run0, "text");
            if (pt != null && pt.contains("ARTIST") && bid != null) {
                String subs = "";
                for (String part : J.text(J.nav(card, "subtitle")).split("•")) if (noise(part)) subs = part.trim();
                JsonObject a = J.o("id", bid, "name", name, "thumb", big(thumb, 400), "subs", subs);
                top = J.o("kind", "artist", "item", a);
                artists.add(a); seen.add(bid);
            } else if (pt != null && pt.contains("ALBUM") && bid != null) {
                JsonObject a = clean(albumFromRuns(bid, name, J.arr(card, "subtitle", "runs"), thumb));
                top = J.o("kind", "album", "item", a);
                albums.add(a); seen.add(bid);
            } else if (J.s(nv, "watchEndpoint", "videoId") != null) {
                List<String[]> ar = new ArrayList<>();
                for (Object run : J.arr(card, "subtitle", "runs")) {
                    String p2 = pageType(J.nav(run, "navigationEndpoint"));
                    if (p2 != null && p2.contains("ARTIST")) ar.add(new String[]{J.s(run, "text"), J.s(run, "navigationEndpoint", "browseEndpoint", "browseId")});
                }
                JsonObject t = track(J.s(nv, "watchEndpoint", "videoId"), name, ar, null, null, null, 0, thumb,
                        J.s(nv, "watchEndpoint", "watchEndpointMusicSupportedConfigs", "watchEndpointMusicConfig", "musicVideoType"));
                top = J.o("kind", "song", "item", t);
            }
        }
        for (JsonObject r : J.findAll(J.nav(res, "contents"), "musicResponsiveListItemRenderer", 120)) {
                JsonObject x = listItem(r, null);
                if (x == null) continue;
                String k = (String) x.remove("_kind");
                String id = String.valueOf(x.get("id"));
                if (!seen.add(k + id)) continue;
                if ("track".equals(k)) { if (Boolean.TRUE.equals(x.get("ep"))) episodes.add(x); else if ("OMV".equals(x.get("vt"))) videos.add(x); else songs.add(x); }
                else if ("podcast".equals(k)) podcasts.add(x);
                else if ("artist".equals(k) && !seen.contains(id)) artists.add(x);
                else if ("album".equals(k) && !seen.contains(id)) albums.add(x);
                else if ("playlist".equals(k)) playlists.add(x);
            }
        try { JsonArray s = searchSongs(q, 20); if (!s.isEmpty()) songs = s; } catch (Exception ignored) {}
        return J.o("top", top, "songs", songs, "artists", artists, "albums", albums, "playlists", playlists, "videos", videos, "podcasts", podcasts, "episodes", episodes);
    }

    public static JsonObject artist(String id) throws Exception {
        JsonObject res = call("browse", J.o("browseId", id));
        JsonObject hdr = J.findFirst(J.nav(res, "header"), "musicImmersiveHeaderRenderer");
        if (hdr == null) hdr = J.findFirst(J.nav(res, "header"), "musicVisualHeaderRenderer");
        if (hdr == null) hdr = new JsonObject();
        String name = J.text(J.nav(hdr, "title"));
        String thumb = big(lastThumb(J.nav(hdr, "thumbnail")), 1200);
        String desc = J.text(J.nav(hdr, "description"));
        String subs = J.text(J.nav(hdr, "subscriptionButton", "subscribeButtonRenderer", "subscriberCountText"));
        String listeners = J.text(J.nav(hdr, "monthlyListenerCount"));
        JsonArray top = new JsonArray(), albums = new JsonArray(), singles = new JsonArray(), videos = new JsonArray(), pls = new JsonArray(), related = new JsonArray();
        String songsId = null, albumsBrowse = null, albumsParams = null, singlesBrowse = null, singlesParams = null;
        JsonObject sl = J.findFirst(res, "sectionListRenderer");
        for (Object sec : J.arr(sl, "contents")) {
            JsonObject shelf = J.obj(sec, "musicShelfRenderer");
            if (shelf != null && top.isEmpty()) {
                for (Object it : J.arr(shelf, "contents")) {
                    JsonObject r = J.obj(it, "musicResponsiveListItemRenderer");
                    JsonObject x = r == null ? null : listItem(r, null);
                    if (x != null && "track".equals(x.get("_kind"))) {
                        if ("Artiste inconnu".equals(x.get("artist"))) { x.put("artist", name); x.put("artistId", id); }
                        top.add(clean(x));
                    }
                }
                songsId = J.s(shelf, "title", "runs", 0, "navigationEndpoint", "browseEndpoint", "browseId");
                if (songsId == null) songsId = J.s(shelf, "bottomEndpoint", "browseEndpoint", "browseId");
                continue;
            }
            JsonObject car = J.obj(sec, "musicCarouselShelfRenderer");
            if (car != null) {
                Object more = J.nav(car, "header", "musicCarouselShelfBasicHeaderRenderer", "title", "runs", 0, "navigationEndpoint", "browseEndpoint");
                if (more == null) more = J.nav(car, "header", "musicCarouselShelfBasicHeaderRenderer", "moreContentButton", "buttonRenderer", "navigationEndpoint", "browseEndpoint");
                List<JsonObject> items = new ArrayList<>();
                for (Object it : J.arr(car, "contents")) {
                    JsonObject r = J.obj(it, "musicTwoRowItemRenderer");
                    JsonObject x = r == null ? null : twoRow(r);
                    if (x != null) items.add(x);
                }
                if (items.isEmpty()) continue;
                String k = String.valueOf(items.get(0).get("_kind"));
                JsonArray target;
                if ("album".equals(k)) {
                    if (albums.isEmpty() && albumsBrowse == null) { target = albums; albumsBrowse = J.s(more, "browseId"); albumsParams = J.s(more, "params"); }
                    else { target = singles; singlesBrowse = J.s(more, "browseId"); singlesParams = J.s(more, "params"); }
                } else if ("track".equals(k)) target = videos;
                else if ("artist".equals(k)) target = related;
                else target = pls;
                for (JsonObject x : items) {
                    if ("album".equals(x.get("_kind")) && "".equals(x.get("artist"))) { x.put("artist", name); x.put("artistId", id); }
                    if ("track".equals(x.get("_kind")) && "Artiste inconnu".equals(x.get("artist"))) { x.put("artist", name); x.put("artistId", id); }
                    target.add(clean(x));
                }
                continue;
            }
            JsonObject d = J.obj(sec, "musicDescriptionShelfRenderer");
            if (d != null && desc.isEmpty()) desc = J.text(J.nav(d, "description"));
        }
        if (desc.length() > 600) desc = desc.substring(0, 600);
        return J.o("id", id, "name", name, "thumb", thumb, "banner", thumb, "description", desc, "subs", subs, "listeners", listeners, "views", "",
                "top", top, "albums", albums, "singles", singles, "videos", videos, "playlists", pls, "related", related,
                "songsId", songsId, "albumsParams", albumsParams, "albumsBrowse", albumsBrowse, "singlesParams", singlesParams, "singlesBrowse", singlesBrowse);
    }

    public static JsonArray artistAlbums(String browseId, String params, String artistName, String artistId) throws Exception {
        JsonObject res = call("browse", J.o("browseId", browseId, "params", params));
        JsonArray out = new JsonArray();
        for (JsonObject r : J.findAll(res, "musicTwoRowItemRenderer", 300)) {
            JsonObject x = twoRow(r);
            if (x == null || !"album".equals(x.get("_kind"))) continue;
            if ("".equals(x.get("artist"))) { x.put("artist", artistName); x.put("artistId", artistId); }
            out.add(clean(x));
        }
        return out;
    }

    private static JsonObject header(JsonObject res) {
        JsonObject h = J.findFirst(res, "musicResponsiveHeaderRenderer");
        if (h == null) h = J.findFirst(res, "musicDetailHeaderRenderer");
        if (h == null) h = J.findFirst(res, "musicEditablePlaylistDetailHeaderRenderer");
        return h == null ? new JsonObject() : h;
    }

    public static JsonObject album(String id) throws Exception {
        JsonObject res = call("browse", J.o("browseId", id));
        JsonObject h = header(res);
        String title = J.text(J.nav(h, "title"));
        String thumb = big(lastThumb(J.nav(h, "thumbnail")), 544);
        String type = "Album", year = "", artist = "", artistId = null;
        for (Object run : J.arr(h, "subtitle", "runs")) {
            String t = J.s(run, "text");
            if (t == null || sep(t)) continue;
            if (YEAR.matcher(t.trim()).matches()) year = t.trim();
            else if (LABELS.contains(t.trim())) type = t.trim();
            String pt = pageType(J.nav(run, "navigationEndpoint"));
            if (pt != null && pt.contains("ARTIST")) { artist = t; artistId = J.s(run, "navigationEndpoint", "browseEndpoint", "browseId"); }
        }
        for (Object run : J.arr(h, "straplineTextOne", "runs")) {
            String pt = pageType(J.nav(run, "navigationEndpoint"));
            String t = J.s(run, "text");
            if (t == null || sep(t)) continue;
            if (pt != null && pt.contains("ARTIST")) { if (artistId == null) artistId = J.s(run, "navigationEndpoint", "browseEndpoint", "browseId"); artist = artist.isEmpty() || artistId != null && artist.equals(t) ? t : artist + ", " + t; }
            else if (artist.isEmpty()) artist = t;
        }
        String desc = J.text(J.nav(h, "description", "musicDescriptionShelfRenderer", "description"));
        if (desc.length() > 400) desc = desc.substring(0, 400);
        JsonObject ctx = J.o("id", id, "title", title, "artist", artist, "artistId", artistId, "thumb", thumb);
        JsonArray tracks = new JsonArray();
        JsonObject shelf = J.findFirst(res, "musicShelfRenderer");
        for (Object it : J.arr(shelf, "contents")) {
            JsonObject r = J.obj(it, "musicResponsiveListItemRenderer");
            JsonObject x = r == null ? null : listItem(r, ctx);
            if (x != null && "track".equals(x.get("_kind"))) {
                if ("Artiste inconnu".equals(x.get("artist"))) { x.put("artist", artist); if (artistId != null) x.put("artistId", artistId); }
                x.put("thumb", thumb); x.put("sq", true);
                tracks.add(clean(x));
            }
        }
        return J.o("id", id, "title", title, "artist", artist, "artistId", artistId, "year", year, "type", type, "thumb", thumb,
                "description", desc, "duration", "", "tracks", tracks);
    }

    public static JsonObject playlist(String id) throws Exception {
        JsonObject res = call("browse", J.o("browseId", id.startsWith("VL") ? id : "VL" + id));
        JsonObject h = header(res);
        String title = J.text(J.nav(h, "title"));
        String thumb = big(lastThumb(J.nav(h, "thumbnail")), 544);
        String author = J.text(J.nav(h, "straplineTextOne"));
        if (author.isEmpty()) author = J.text(J.nav(h, "facepile", "avatarStackViewModel", "text", "content"));
        if (author.isEmpty()) author = plainAuthor(J.text(J.nav(h, "subtitle")));
        String desc = J.text(J.nav(h, "description", "musicDescriptionShelfRenderer", "description"));
        if (desc.length() > 400) desc = desc.substring(0, 400);
        JsonArray tracks = new JsonArray();
        JsonObject shelf = J.findFirst(res, "musicPlaylistShelfRenderer");
        if (shelf == null) shelf = J.findFirst(res, "musicShelfRenderer");
        for (Object it : J.arr(shelf, "contents")) {
            JsonObject r = J.obj(it, "musicResponsiveListItemRenderer");
            JsonObject x = r == null ? null : listItem(r, null);
            if (x != null && "track".equals(x.get("_kind"))) tracks.add(clean(x));
        }
        return J.o("id", id.startsWith("VL") ? id.substring(2) : id, "title", title, "author", author, "thumb", thumb, "description", desc, "count", "", "tracks", tracks);
    }

    /** Playlist entière (YouTube la donne par pages de 100), pour l'importer. */
    public static JsonObject playlistAll(String id) throws Exception {
        JsonObject res = call("browse", J.o("browseId", id.startsWith("VL") ? id : "VL" + id));
        String title = J.text(J.nav(header(res), "title"));
        JsonArray tracks = new JsonArray();
        Object part = J.findFirst(res, "musicPlaylistShelfRenderer");
        for (int page = 0; part != null && page < 50; page++) {
            for (JsonObject r : J.findAll(part, "musicResponsiveListItemRenderer", 200)) {
                JsonObject x = listItem(r, null);
                if (x != null && "track".equals(x.get("_kind"))) tracks.add(clean(x));
            }
            JsonObject c = J.findFirst(part, "continuationCommand");
            String tok = c == null ? null : J.s(c, "token");
            if (tok == null) break;
            part = J.findFirst(call("browse", J.o("continuation", tok)), "appendContinuationItemsAction");
        }
        return J.o("name", title.isEmpty() ? "Playlist YouTube" : title, "tracks", tracks);
    }

    // ------------------------------------------------------------------ podcasts
    private static JsonArray listOf(JsonObject res, String kind, boolean episodes) {
        JsonArray out = new JsonArray();
        for (JsonObject r : J.findAll(J.nav(res, "contents"), "musicResponsiveListItemRenderer", 60)) {
            JsonObject x = listItem(r, null);
            if (x == null) continue;
            Object k = x.remove("_kind");
            if (episodes ? ("track".equals(k) && Boolean.TRUE.equals(x.get("ep"))) : kind.equals(k)) out.add(x);
        }
        return out;
    }

    public static JsonObject searchPodcasts(String q) throws Exception {
        JsonArray pods = listOf(call("search", J.o("query", q, "params", P_PODCASTS)), "podcast", false);
        JsonArray eps = new JsonArray();
        try { eps = listOf(call("search", J.o("query", q, "params", P_EPISODES)), "track", true); } catch (Exception ignored) {}
        return J.o("podcasts", pods, "episodes", eps);
    }

    public static JsonObject podcast(String id) throws Exception {
        JsonObject res = call("browse", J.o("browseId", id.startsWith("MPSP") ? id : "MPSP" + id));
        JsonObject h = header(res);
        String title = J.text(J.nav(h, "title"));
        String thumb = big(lastThumb(J.nav(h, "thumbnail")), 544);
        String author = "", authorId = null;
        for (Object run : J.arr(h, "straplineTextOne", "runs")) {
            String t = J.s(run, "text");
            if (t == null || sep(t)) continue;
            author = author.isEmpty() ? t : author;
            String bid = J.s(run, "navigationEndpoint", "browseEndpoint", "browseId");
            if (bid != null && authorId == null) authorId = bid;
        }
        String desc = J.text(J.nav(h, "description", "musicDescriptionShelfRenderer", "description"));
        if (desc.length() > 800) desc = desc.substring(0, 800);
        String pid = id.replaceFirst("^MPSP", "");
        JsonArray eps = new JsonArray();
        for (JsonObject r : J.findAll(res, "musicMultiRowListItemRenderer", 300)) {
            String vid = J.s(r, "onTap", "watchEndpoint", "videoId");
            if (vid == null) vid = J.s(r, "overlay", "musicItemThumbnailOverlayRenderer", "content", "musicPlayButtonRenderer", "playNavigationEndpoint", "watchEndpoint", "videoId");
            if (vid == null) continue;
            String date = "";
            int dur = 0;
            for (String part : J.text(J.nav(r, "subtitle")).split("•")) {
                String x = part.trim();
                int d = durText(x);
                if (d > 0 && (x.contains("min") || x.contains("h") || DUR.matcher(x).matches())) dur = d; else if (date.isEmpty() && !x.isEmpty()) date = x;
            }
            if (dur == 0) dur = durText(J.text(J.nav(r, "playbackProgress", "musicPlaybackProgressRenderer", "durationText")));
            String d2 = J.text(J.nav(r, "description"));
            JsonObject t = track(vid, J.text(J.nav(r, "title")), new ArrayList<String[]>(), title, null, null, dur, lastThumb(J.nav(r, "thumbnail")), null);
            t.put("sq", false);
            t.put("ep", true);
            t.put("podcastId", pid);
            t.put("date", date);
            t.put("desc", d2.length() > 300 ? d2.substring(0, 300) : d2);
            eps.add(t);
        }
        return J.o("id", pid, "title", title, "author", author, "authorId", authorId, "thumb", thumb, "description", desc, "episodes", eps);
    }

    /** Radio « à la YouTube Music » à partir d'un titre. */
    public static JsonArray radio(String vid) throws Exception {
        JsonObject res = call("next", J.o("videoId", vid, "playlistId", "RDAMVM" + vid, "isAudioOnly", true, "tunerSettingValue", "AUTOMIX_SETTING_NORMAL"));
        return panel(res, vid, 40);
    }

    /** Titres dont on n'a que les identifiants (export Google Takeout), 50 à la fois. */
    public static JsonArray byIds(java.util.List<Object> ids) throws Exception {
        if (ids.isEmpty()) return new JsonArray();
        JsonArray v = new JsonArray();
        v.addAll(ids);
        try { return panel(call("music/get_queue", J.o("videoIds", v)), "", 60); }
        catch (java.io.IOException e) {                      // une seule vidéo supprimée fait refuser tout le paquet : on l'isole en coupant en deux
            if (!String.valueOf(e.getMessage()).matches("HTTP 40[04] .*")) throw e;
            JsonArray out = new JsonArray();
            if (ids.size() == 1) return out;
            out.addAll(byIds(ids.subList(0, ids.size() / 2)));
            out.addAll(byIds(ids.subList(ids.size() / 2, ids.size())));
            return out;
        }
    }

    private static JsonArray panel(Object res, String vid, int max) {
        JsonArray out = new JsonArray();
        for (JsonObject r : J.findAll(res, "playlistPanelVideoRenderer", 60)) {
            String id = J.s(r, "videoId");
            if (id == null || id.equals(vid)) continue;
            List<String[]> artists = new ArrayList<>();
            String album = null, albumId = null;
            for (Object run : J.arr(r, "longBylineText", "runs")) {
                Object nv = J.nav(run, "navigationEndpoint");
                String pt = pageType(nv);
                if (pt != null && pt.contains("ARTIST")) artists.add(new String[]{J.s(run, "text"), J.s(nv, "browseEndpoint", "browseId")});
                else if (pt != null && pt.contains("ALBUM")) { album = J.s(run, "text"); albumId = J.s(nv, "browseEndpoint", "browseId"); }
            }
            String plain = J.text(J.nav(r, "shortBylineText"));
            String mvt = J.s(r, "navigationEndpoint", "watchEndpoint", "watchEndpointMusicSupportedConfigs", "watchEndpointMusicConfig", "musicVideoType");
            out.add(track(id, J.text(J.nav(r, "title")), artists, plain, album, albumId, seconds(J.text(J.nav(r, "lengthText"))), lastThumb(J.nav(r, "thumbnail")), mvt));
            if (out.size() >= max) break;
        }
        return out;
    }

    /** Pour un titre « audio seul » : le vrai clip officiel. */
    public static String clipFor(String artist, String title) throws Exception {
        JsonObject res = call("search", J.o("query", artist + " " + title, "params", P_VIDEOS));
        for (JsonObject shelf : J.findAll(res, "musicShelfRenderer", 5))
            for (Object it : J.arr(shelf, "contents")) {
                JsonObject r = J.obj(it, "musicResponsiveListItemRenderer");
                JsonObject x = r == null ? null : listItem(r, null);
                if (x != null && "track".equals(x.get("_kind"))) return String.valueOf(x.get("id"));
            }
        return null;
    }
}
