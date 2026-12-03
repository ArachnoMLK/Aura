package com.aura.app;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import java.io.ByteArrayInputStream;
import java.net.HttpURLConnection;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

import javax.xml.parsers.DocumentBuilderFactory;

/** Podcasts par flux RSS (annuaire Apple Podcasts) : épisodes en MP3 direct, et traduction des paroles. */
final class Rss {
    private Rss() {}

    private static final String IT = "http://www.itunes.com/dtds/podcast-1.0.dtd";

    static JsonArray itSearch(String q) throws Exception {
        String j = Net.get("https://itunes.apple.com/search?media=podcast&country=FR&limit=20&term=" + URLEncoder.encode(q, "UTF-8"), null);
        JsonArray out = new JsonArray();
        JsonArray res = J.arr(J.parse(j), "results");
        if (res != null) for (Object o : res) {
            JsonObject x = (JsonObject) o;
            if (J.s(x, "feedUrl") == null) continue;
            String th = J.s(x, "artworkUrl600");
            out.add(J.o("id", "it" + x.get("collectionId"), "title", J.s(x, "collectionName"), "author", J.s(x, "artistName"),
                    "thumb", th != null ? th : J.s(x, "artworkUrl100"), "src", "rss"));
        }
        return out;
    }

    private static String enc(String s) throws Exception { return URLEncoder.encode(s, "UTF-8").replace("+", "%20"); }

    /** Internet Archive : concerts, netlabels et raretés en écoute libre (MP3 directs). */
    static JsonArray iaSearch(String q, int n) throws Exception {
        StringBuilder c = new StringBuilder();
        int k = 0;
        for (String w : q.toLowerCase(Locale.ROOT).split("[^\\p{L}\\p{N}]+")) {
            if (w.isEmpty() || k++ >= 6) continue;
            c.append("(title:").append(w).append(" OR creator:").append(w).append(") AND ");
        }
        JsonArray out = new JsonArray();
        if (k == 0) return out;
        String j = Net.get("https://archive.org/advancedsearch.php?rows=5&output=json&sort%5B%5D=downloads+desc&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&q="
                + enc(c + "collection:(netlabels OR etree OR freemusicarchive)"), null);
        JsonArray docs = J.arr(J.parse(j), "response", "docs");
        if (docs != null) for (Object d : docs) {
            if (out.size() >= n) break;
            try {
                String iid = J.s(d, "identifier"), base = "https://archive.org/download/" + enc(iid) + "/";
                Object cr = ((JsonObject) d).get("creator");
                if (cr instanceof JsonArray) cr = ((JsonArray) cr).isEmpty() ? null : ((JsonArray) cr).get(0);
                JsonArray files = J.arr(J.parse(Net.get("https://archive.org/metadata/" + enc(iid), null)), "files");
                int got = 0;
                if (files != null) for (Object f : files) {
                    String name = J.s(f, "name"), low = name == null ? "" : name.toLowerCase(Locale.ROOT);
                    if (!low.endsWith(".mp3") || low.endsWith("_64kb.mp3") || low.endsWith("_vbr.mp3")) continue;
                    int dur = dur(J.s(f, "length"));
                    if (dur < 40 || dur > 1200) continue;
                    String id = "rs_" + Engine.b64enc(base + enc(name)), t = J.s(f, "title"), a = J.s(f, "artist");
                    if (id.length() > 900) continue;
                    out.add(J.o("id", id, "title", t != null ? t : name.substring(0, name.length() - 4), "artist", a != null ? a : cr == null ? "Internet Archive" : String.valueOf(cr),
                            "album", J.s(d, "title"), "duration", dur, "thumb", "https://archive.org/services/img/" + enc(iid), "channel", "Internet Archive", "src", "ia", "sq", true));
                    if (++got >= 4 || out.size() >= n) break;
                }
            } catch (Exception e) { /* un album illisible n'empêche pas les autres */ }
        }
        return out;
    }

    /** Podcasts YouTube + Apple sans doublons. */
    static JsonArray merge(JsonArray yt, JsonArray apple) {
        JsonArray all = new JsonArray(), out = new JsonArray();
        for (int i = 0; i < Math.min(12, apple.size()); i++) all.add(apple.get(i));
        if (yt != null) all.addAll(yt);
        for (int i = 12; i < apple.size(); i++) all.add(apple.get(i));
        Set<String> seen = new HashSet<>();
        for (Object o : all) {
            String k = String.valueOf(J.s(o, "title")).toLowerCase(Locale.ROOT).replaceAll("\\W+", "");
            if (seen.add(k)) out.add(o);
        }
        return out;
    }

    private static String text(Element e, String tag, String ns) {
        NodeList l = ns == null ? e.getElementsByTagName(tag) : e.getElementsByTagNameNS(ns, tag);
        for (int i = 0; i < l.getLength(); i++) {
            Node n = l.item(i);
            if (n.getParentNode() == e) return n.getTextContent() == null ? "" : n.getTextContent().trim();
        }
        return "";
    }

    private static Element child(Element e, String tag, String ns) {
        NodeList l = ns == null ? e.getElementsByTagName(tag) : e.getElementsByTagNameNS(ns, tag);
        for (int i = 0; i < l.getLength(); i++) if (l.item(i).getParentNode() == e) return (Element) l.item(i);
        return null;
    }

    private static int dur(String s) {
        if (s == null || s.isEmpty()) return 0;
        int v = 0;
        try { for (String p : s.split(":")) v = v * 60 + (int) Double.parseDouble(p.trim()); } catch (Exception e) { return 0; }
        return v;
    }

    private static String date(String s) {
        try {
            Date d = new SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss Z", Locale.US).parse(s);
            return new SimpleDateFormat("d MMM yyyy", Locale.FRANCE).format(d);
        } catch (Exception e) { return s == null ? "" : s.substring(0, Math.min(16, s.length())); }
    }

    private static String clean(String s, int n) {
        s = s.replaceAll("<[^>]+>", " ").replace("&nbsp;", " ").replace("&amp;", "&").replace("&#39;", "'").replace("&quot;", "\"").replaceAll("\\s+", " ").trim();
        return s.length() > n ? s.substring(0, n) : s;
    }

    static JsonObject podcast(String pid) throws Exception {
        JsonObject x = J.obj(J.arr(J.parse(Net.get("https://itunes.apple.com/lookup?entity=podcast&id=" + pid.substring(2), null)), "results"), 0);
        String feed = J.s(x, "feedUrl");
        if (feed == null) throw new IllegalStateException("pas de flux");
        HttpURLConnection c = Net.open(feed, "GET", null, 20000);
        byte[] raw;
        try { raw = Net.readAll(c.getInputStream()); } finally { c.disconnect(); }
        DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
        f.setNamespaceAware(true);
        Document doc = f.newDocumentBuilder().parse(new ByteArrayInputStream(raw));
        Element ch = (Element) doc.getElementsByTagName("channel").item(0);
        String title = text(ch, "title", null);
        if (title.isEmpty()) title = J.s(x, "collectionName");
        String img = J.s(x, "artworkUrl600");
        JsonArray eps = new JsonArray();
        NodeList items = ch.getElementsByTagName("item");
        for (int i = 0; i < items.getLength() && eps.size() < 300; i++) {
            Element it = (Element) items.item(i);
            Element enc = child(it, "enclosure", null);
            String url = enc == null ? null : enc.getAttribute("url");
            if (url == null || url.isEmpty()) continue;
            Element ei = child(it, "image", IT);
            String th = ei != null && !ei.getAttribute("href").isEmpty() ? ei.getAttribute("href") : img;
            String desc = text(it, "description", null);
            if (desc.isEmpty()) desc = text(it, "summary", IT);
            eps.add(J.o("id", "rs_" + Engine.b64enc(url), "title", text(it, "title", null), "artist", title, "podcastId", pid,
                    "duration", dur(text(it, "duration", IT)), "thumb", th, "sq", true, "ep", true,
                    "date", date(text(it, "pubDate", null)), "desc", clean(desc, 300), "channel", "", "src", "rss"));
        }
        return J.o("id", pid, "title", title, "author", J.s(x, "artistName"), "thumb", img,
                "description", clean(text(ch, "description", null), 800), "episodes", eps, "src", "rss");
    }

    /** Traduction (service public de Google Traduction). */
    static JsonObject translate(String text, String to) throws Exception {
        String url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=" + to + "&q=" + URLEncoder.encode(text, "UTF-8");
        Object o = J.parseAny(Net.get(url, null));
        JsonArray a = (JsonArray) o, segs = a.getArray(0);
        StringBuilder sb = new StringBuilder();
        for (Object seg : segs) if (seg instanceof JsonArray && ((JsonArray) seg).get(0) instanceof String) sb.append((String) ((JsonArray) seg).get(0));
        return J.o("text", sb.toString(), "src", a.size() > 2 && a.get(2) instanceof String ? a.get(2) : "");
    }

    static { StandardCharsets.UTF_8.name(); }
}
