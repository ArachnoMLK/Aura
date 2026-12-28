package com.aura.app;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Set;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * Le « serveur Nightloop » embarqué dans le téléphone : mêmes adresses que le serveur PC,
 * pour que l'interface fonctionne à l'identique, en totale autonomie.
 */
public final class Api implements Http.Handler {
    private static final Pattern VID = Pattern.compile("^([A-Za-z0-9_-]{11}|sc_\\d{3,15}|sp_[A-Za-z0-9_-]{4,400}|rs_[A-Za-z0-9_-]{8,900}|up_[0-9a-f]{17,28})$");
    private static final Pattern BID = Pattern.compile("^[\\w-]{6,90}$");
    private static final String[] SYNC = {"liked", "playlists", "downloads", "recents", "plays", "searches", "follows", "albums", "inbox", "podcasts", "epPos", "hist", "offline", "stats"};

    private final Platform pf;
    private final Store store;
    public final PcLink pc;
    private final ExecutorService pool = Executors.newFixedThreadPool(6);
    private final Map<String, Object[]> memo = new ConcurrentHashMap<>();
    private final Map<String, byte[]> imgCache = Collections.synchronizedMap(new LinkedHashMap<String, byte[]>(64, .75f, true) {
        protected boolean removeEldestEntry(Map.Entry<String, byte[]> e) { return size() > 250; }
    });
    private final Map<String, JsonObject> dl = new ConcurrentHashMap<>();
    /** Chromecast et Google Home pilotés par le téléphone seul (sans PC). */
    private final CastHub casts;
    private final Perso perso;

    public Api(Platform pf) {
        this.pf = pf;
        this.store = new Store(pf.dataDir());
        this.pc = new PcLink(store, pf);
        this.perso = new Perso(pf, pc, new Perso.Env() {
            public JsonObject downloads() { synchronized (dlLock) { return store.load("downloads"); } }
            public void put(String id, JsonObject e) {
                synchronized (dlLock) { JsonObject all = store.load("downloads"); all.put(id, e); store.save("downloads", all); }
                synchronized (Api.this) { dlCache = null; }
            }
            public String device() { return lastDev; }
        });
        this.casts = new CastHub(new CastHub.Env() {
            public String mime(String id) {
                try {
                    if (localRef(id) != null) { String m = J.s(J.obj(store.load("downloads"), id), "mime"); return m == null ? "audio/mpeg" : m; }
                    File pre = Prefetch.get(id);
                    if (pre != null) return Prefetch.mime(pre);
                    Engine.Streams s = Engine.isExt(id) ? Engine.extStreams(id) : Engine.streams(id);
                    if (s.audioType != null) return s.audioType;
                } catch (Exception e) { pf.log("cast type " + e); }
                return "audio/mp4";
            }
            public java.util.List<JsonObject> radio(String id) {
                java.util.List<JsonObject> out = new java.util.ArrayList<>();
                try {
                    JsonArray a = YtMusic.radio(id);
                    if (a.isEmpty()) a = Engine.mix(id);
                    for (Object o : a) if (o instanceof JsonObject) out.add((JsonObject) o);
                } catch (Exception e) { pf.log("cast radio " + e); }
                return out;
            }
            public void prefetch(final String id) {
                if (!VID.matcher(id).matches() || id.startsWith("rs_") || Perso.is(id) || localRef(id) != null) return;
                pool.execute(new Runnable() { public void run() { try { if (Engine.isExt(id)) Engine.extStreams(id); else { Engine.streams(id); Prefetch.fetch(id); } } catch (Exception ignored) {} } });
            }
            public void multicast(boolean on) { pf.multicast(on); }
            public void log(String m) { pf.log(m); }
        });
        pc.setOnOnline(new Runnable() { public void run() { pool.execute(new Runnable() { public void run() { pushDirty(null); perso.push(); } }); } });
        pc.startWatch();
        pool.execute(new Runnable() { public void run() { try { Engine.init(); } catch (Exception ignored) {} } });
        Engine.cacheDir = new File(pf.cacheDir(), "sc");
        Prefetch.init(pf.cacheDir());
        Thread usb = new Thread(new Runnable() { public void run() {
            while (true) {
                try { importUsb(); } catch (Exception e) { pf.log("usb " + e); }
                try { Thread.sleep(8000); } catch (InterruptedException ie) { return; }
            }
        } }, "aura-usb");
        usb.setDaemon(true);
        usb.start();
        JsonArray pend = J.arr(store.load("dlq"), "items");     // file interrompue (appli fermée) : on reprend
        if (pend != null && !pend.isEmpty()) pool.execute(new Runnable() { public void run() {
            try { Thread.sleep(4000); } catch (InterruptedException ignored) {}
            startQueue(null);
        } });
    }

    // ------------------------------------------------------------------ cache mémoire
    interface Supplier { Object get() throws Exception; }

    private Object cached(String key, long ttlMs, Supplier s) throws Exception {
        Object[] hit = memo.get(key);
        if (hit != null && (Long) hit[0] > System.currentTimeMillis()) return hit[1];
        Object v = s.get();
        memo.put(key, new Object[]{System.currentTimeMillis() + ttlMs, v});
        return v;
    }

    // ------------------------------------------------------------------ routage
    @Override
    public void handle(Http.Req r, Http.Resp w) throws Exception {
        String p = r.path;
        String dev = r.cookie("aura_dev");
        if (p.equals("/") || p.equals("/index.html")) {
            String l = r.cookie("aura_lang"), al = r.header("accept-language");
            boolean en = l != null ? l.equals("en") : al != null && !al.trim().toLowerCase().startsWith("fr");
            asset(w, en ? "en/index.html" : "index.html"); return;
        }
        if (p.startsWith("/static/")) { asset(w, p.substring(8)); return; }
        if (!p.startsWith("/api/")) { w.error(404); return; }

        // ---- catalogue
        if (p.equals("/api/search")) {
            final String q = nz(r.param("q")).trim();
            final int n = Math.min(40, parseInt(r.param("n"), 24));
            if (q.isEmpty()) { w.json(new JsonArray()); return; }
            w.json(cached("s|" + q + n, 1800000, new Supplier() { public Object get() throws Exception {
                try { JsonArray a = YtMusic.searchSongs(q, n); if (!a.isEmpty()) return a; } catch (Exception e) { pf.log("ytm search " + e); }
                return Engine.search(q, n);
            } }));
            return;
        }
        if (p.equals("/api/music/search")) {
            final String q = nz(r.param("q")).trim();
            w.json(cached("sa|" + q, 1800000, new Supplier() { public Object get() throws Exception { return YtMusic.searchAll(q); } }));
            return;
        }
        if (p.startsWith("/api/music/artist/")) {
            String[] parts = p.substring(18).split("/");
            final String id = parts[0];
            if (!BID.matcher(id).matches()) { w.error(400); return; }
            final JsonObject a = (JsonObject) cached("ar|" + id, 3600000, new Supplier() { public Object get() throws Exception { return YtMusic.artist(id); } });
            if (parts.length == 1) { w.json(a); return; }
            final String kind = parts[1];
            final String b = J.s(a, kind + "Browse"), pr = J.s(a, kind + "Params");
            if (b == null || pr == null) { w.json(J.arr(a, kind)); return; }
            w.json(cached("aa|" + id + kind, 3600000, new Supplier() { public Object get() throws Exception { return YtMusic.artistAlbums(b, pr, J.s(a, "name"), id); } }));
            return;
        }
        if (p.startsWith("/api/music/album/")) {
            final String id = p.substring(17);
            if (!BID.matcher(id).matches()) { w.error(400); return; }
            w.json(cached("al|" + id, 3600000, new Supplier() { public Object get() throws Exception { return YtMusic.album(id); } }));
            return;
        }
        if (p.startsWith("/api/music/playlist/")) {
            final String id = p.substring(20);
            if (!BID.matcher(id).matches()) { w.error(400); return; }
            w.json(cached("pl|" + id, 1800000, new Supplier() { public Object get() throws Exception { return YtMusic.playlist(id); } }));
            return;
        }
        if (p.equals("/api/music/podcasts")) {
            final String q = r.param("q") == null || r.param("q").trim().isEmpty() ? "podcast" : r.param("q").trim();
            w.json(cached("pq|" + q, 1800000, new Supplier() { public Object get() throws Exception {
                JsonObject yt;
                try { yt = YtMusic.searchPodcasts(q); } catch (Exception e) { pf.log("podcasts yt " + e); yt = J.o("podcasts", new JsonArray(), "episodes", new JsonArray()); }
                JsonArray apple;
                try { apple = Rss.itSearch(q); } catch (Exception e) { pf.log("itunes " + e); apple = new JsonArray(); }
                yt.put("podcasts", Rss.merge(J.arr(yt, "podcasts"), apple));
                return yt;
            } }));
            return;
        }
        if (p.startsWith("/api/music/podcast/")) {
            final String id = p.substring(19);
            if (id.matches("^it\\d{3,15}$")) {
                w.json(cached("rss|" + id, 1800000, new Supplier() { public Object get() throws Exception { return Rss.podcast(id); } }));
                return;
            }
            if (!BID.matcher(id).matches()) { w.error(400); return; }
            w.json(cached("pd|" + id, 1800000, new Supplier() { public Object get() throws Exception { return YtMusic.podcast(id); } }));
            return;
        }
        if (p.equals("/api/sc/search")) {
            final String q = nz(r.param("q")).trim();
            if (q.isEmpty()) { w.json(new JsonArray()); return; }
            final boolean ia = "ia".equals(r.param("src"));      // Internet Archive, sinon SoundCloud
            try { w.json(cached((ia ? "ia|" : "sc|") + q, 1800000, new Supplier() { public Object get() throws Exception { return ia ? Rss.iaSearch(q, 12) : Engine.scSearch(q, 12); } })); }
            catch (Exception e) { pf.log("soundcloud " + e); w.json(new JsonArray()); }
            return;
        }
        if (p.equals("/api/import")) {
            try {
                if (!nz(r.param("ids")).isEmpty()) {
                    JsonArray ids = new JsonArray();
                    for (String i : r.param("ids").split(",")) if (i.matches("[\\w-]{11}") && ids.size() < 50) ids.add(i);
                    w.json(YtMusic.byIds(ids));
                    return;
                }
                JsonObject o = Importer.read(nz(r.param("url")).trim());
                if (o != null) { w.json(o); return; }
                w.json(400, J.o("error", "Lien non reconnu. Nightloop lit les profils et playlists Spotify, Deezer et YouTube."));
            } catch (Exception e) { pf.log("import " + e); w.json(502, J.o("error", "Lien illisible. Vérifie que le profil ou la playlist est public.")); }
            return;
        }
        if (p.equals("/api/translate")) {
            JsonObject b = J.parse(r.bodyText());
            final String text = nz(J.s(b, "text")), to = J.s(b, "to") == null ? "fr" : J.s(b, "to");
            if (text.trim().isEmpty()) { w.json(J.o("text", "", "src", "")); return; }
            w.json(cached("tr|" + to + text.hashCode(), 86400000L, new Supplier() { public Object get() throws Exception { return Rss.translate(text.length() > 4500 ? text.substring(0, 4500) : text, to); } }));
            return;
        }
        if (p.startsWith("/api/radio/")) {
            final String id = p.substring(11);
            if (!VID.matcher(id).matches()) { w.error(400); return; }
            if (Engine.isExt(id) || Perso.is(id)) { w.json(new JsonArray()); return; }
            w.json(cached("rd|" + id, 1800000, new Supplier() { public Object get() throws Exception {
                try { JsonArray a = YtMusic.radio(id); if (!a.isEmpty()) return a; } catch (Exception e) { pf.log("radio " + e); }
                return Engine.mix(id);
            } }));
            return;
        }
        if (p.equals("/api/lyrics")) { lyrics(r, w); return; }
        if (p.startsWith("/api/blend")) {      // Blend : les goûts des profils sont sur le PC, on lui transmet la demande
            if (!pc.online) { w.json(503, J.o("error", "PC injoignable")); return; }
            java.util.Map<String, String> h = pc.headers(dev);
            if ("POST".equals(r.method)) h.put("Content-Type", "application/json");
            try {
                Net.Res res = Net.fetch(pc.base() + p + (r.query.isEmpty() ? "" : "?" + r.query), r.method, h, "POST".equals(r.method) ? r.body : null, 10000);
                if (p.equals("/api/blend/optin") && res.code == 200) pool.execute(new Runnable() { public void run() { try { store.save("me", J.parse(Net.get(pc.base() + "/api/me", pc.headers(dev)))); } catch (Exception ignored) {} } });
                w.send(res.code, "application/json; charset=utf-8", res.body);
            } catch (Exception e) { w.json(503, J.o("error", "PC injoignable")); }
            return;
        }
        if (p.startsWith("/api/own/")) { if (dev != null) lastDev = dev; perso.handle(r, w, p.substring(9)); return; }
        if (p.startsWith("/api/cover/")) { perso.cover(w, p.substring(11)); return; }
        if (p.equals("/api/img")) {
            String u = r.param("u");
            if (u != null && u.startsWith("/api/cover/")) { perso.cover(w, u.substring(11)); return; }
            img(r, w); return;
        }

        // ---- lecture
        if (p.startsWith("/api/stream/")) { stream(r, w, p.substring(12), false); return; }
        if (p.startsWith("/api/playable/")) { playable(r, w, p.substring(14)); return; }
        if (p.startsWith("/api/prepare/")) {
            final String id = p.substring(13);
            if ("1".equals(r.param("fresh"))) Engine.forget(id);      // la lecture vient d'échouer : adresse neuve
            // déjà téléchargé dans le téléphone : rien à préparer, aucune requête Internet
            // son suivant (sans « light ») : on l'enregistre en entier dans le cache, pour enchaîner même en 4G faible
            final boolean whole = !"1".equals(r.param("light"));
            if (VID.matcher(id).matches() && !id.startsWith("rs_") && !Perso.is(id) && localRef(id) == null) pool.execute(new Runnable() { public void run() { try { if (Engine.isExt(id)) Engine.extStreams(id); else { Engine.streams(id); if (whole) Prefetch.fetch(id); } } catch (Exception ignored) {} } });
            w.json(J.o("ok", true));
            return;
        }

        // ---- téléchargements (dans le téléphone)
        if (p.startsWith("/api/download/")) { download(r, w, p.substring(14), dev); return; }
        if (p.startsWith("/api/dlqueue")) { if (dev != null) lastDev = dev; dlQueue(r, w, p.substring(12), dev); return; }
        if (p.equals("/api/native/net")) { w.json(J.o("unmetered", pf.unmetered())); return; }
        if (p.equals("/api/native/have")) { if (dev != null) lastDev = dev; pool.execute(new Runnable() { public void run() { reportHave(); perso.push(); } }); w.json(J.o("ok", true)); return; }
        if (p.equals("/api/open-downloads")) { w.json(J.o("ok", true)); return; }

        // ---- appli : liaison avec le PC
        if (p.startsWith("/api/native/")) { nativeApi(r, w, p.substring(12)); return; }

        // ---- bibliothèque (locale + synchro PC)
        if (p.equals("/api/library") && r.method.equals("GET")) { libraryGet(w, dev); return; }
        if (p.startsWith("/api/library/") && r.method.equals("PUT")) { libraryPut(r, w, p.substring(13), dev); return; }

        if (p.equals("/api/whoami")) {
            JsonObject jam = null;
            if (pc.online) try { jam = J.obj(J.parseAny(Net.get(pc.base() + "/api/jam", pc.headers(dev)))); } catch (Exception ignored) {}
            w.json(J.o("local", true, "paired", true, "guest", false, "standalone", true, "jam", jam,
                    "pc", J.o("linked", pc.linked(), "online", pc.online, "name", pc.name())));
            return;
        }

        if (p.equals("/api/jam/near")) {           // Jams ouvertes sur le réseau (même sans PC relié)
            JsonArray out = new JsonArray();
            for (Object o : pc.discover(1500)) if (J.obj((JsonObject) o, "jam") != null) out.add(o);
            w.json(out);
            return;
        }

        // ---- tout le reste (profils, télécommande, Jam, partage) : via le PC s'il est là
        if (pc.online) {
            try { pc.relay(r, w, dev); return; } catch (Exception e) { pf.log("relay " + p + " " + e); if (w.sent) return; }
        }
        offline(r, w, p, dev);
    }

    private void offline(Http.Req r, Http.Resp w, String p, String dev) throws IOException {
        if (p.equals("/api/me")) {
            JsonObject lib = store.load("lib");
            JsonObject me = store.load("me");
            JsonObject prof = J.obj(me, "profile");
            if (prof == null) prof = J.o("id", "local", "name", "Moi", "emoji", "🎧", "color", "#8b5cf6", "hasPin", false, "online", 1);
            if (lib.get("profile") != null) prof.put("id", lib.get("profile"));
            JsonArray profiles = new JsonArray();
            profiles.add(prof);
            w.json(J.o("device", dev, "profile", prof, "profiles", profiles, "local", true, "offline", true));
            return;
        }
        if (p.equals("/api/events")) { localEvents(w); return; }
        if (p.equals("/api/tv/scan")) { castScan(); w.json(J.o("ok", true)); return; }
        if (p.equals("/api/cmd") && "POST".equals(r.method)) {        // commande pour un Chromecast piloté par le téléphone
            JsonObject b = J.parse(r.bodyText());
            if (b != null) casts.cmd(b.getString("to"), b.getString("cmd"), b.getObject("data"));
            w.json(J.o("ok", true));
            return;
        }
        if (p.equals("/api/state") && "POST".equals(r.method)) {
            JsonObject b = J.parse(r.bodyText());
            if (b != null) casts.phoneState(b.getString("device"), b.getObject("state"));
            w.json(J.o("ok", true));
            return;
        }
        if (p.equals("/api/state") || p.equals("/api/cmd")) { w.json(J.o("ok", true)); return; }
        if (p.equals("/api/jam")) { w.json(null); return; }
        if (p.equals("/api/profiles/devices")) { w.json(new JsonArray()); return; }
        w.json(503, J.o("offline", true));
    }

    /** Flux d'événements local (sans PC) : on ferme au bout de 25 s pour que l'interface se reconnecte au PC dès qu'il revient. */
    private void localEvents(Http.Resp w) throws IOException {
        Map<String, String> h = new HashMap<>();
        h.put("Content-Type", "text/event-stream");
        w.head(200, h);
        w.raw().write("retry: 3000\n\n".getBytes(StandardCharsets.UTF_8));
        if (casts.devs.isEmpty()) castScan();                       // Chromecast du Wi-Fi
        w.raw().write(("data: " + J.str(casts.devicesMsg()) + "\n\n").getBytes(StandardCharsets.UTF_8));
        w.raw().flush();
        java.util.concurrent.BlockingQueue<String> q = casts.listen();
        try {
            long end = System.currentTimeMillis() + 25000;
            while (System.currentTimeMillis() < end && !pc.online) {
                String m;
                try { m = q.poll(5, java.util.concurrent.TimeUnit.SECONDS); } catch (InterruptedException e) { return; }
                w.raw().write((m == null ? ": ping\n\n" : "data: " + m + "\n\n").getBytes(StandardCharsets.UTF_8));
                w.raw().flush();
            }
        } finally { casts.unlisten(q); }
    }

    private long lastCastScan;
    /** Cherche les Chromecast du Wi-Fi (au plus toutes les 10 s) ; le son leur est servi par un petit serveur à adresse secrète. */
    private void castScan() {
        if (System.currentTimeMillis() - lastCastScan < 10000) return;
        lastCastScan = System.currentTimeMillis();
        try {
            casts.serve(new Http.Handler() { public void handle(Http.Req r, Http.Resp w) throws Exception {
                if (!r.path.startsWith("/api/stream/")) { w.error(404); return; }
                stream(r, w, r.path.substring(12), false);
            } });
        } catch (Exception e) { pf.log("cast serveur " + e); return; }
        casts.scanAsync();
    }

    // ------------------------------------------------------------------ bibliothèque
    private static long now() { return System.currentTimeMillis(); }

    private void libraryGet(Http.Resp w, String dev) throws IOException {
        JsonObject lib = store.load("lib");
        JsonObject data = J.obj(lib, "data"); if (data == null) data = new JsonObject();
        JsonObject ts = J.obj(lib, "ts"); if (ts == null) ts = new JsonObject();
        JsonObject dirty = J.obj(lib, "dirty"); if (dirty == null) dirty = new JsonObject();
        if (pc.online) {
            try {
                Net.Res res = Net.fetch(pc.base() + "/api/library", "GET", pc.headers(dev), null, 6000);
                if (res.code == 409) { w.json(409, J.o("needProfile", true)); return; }
                JsonObject remote = J.parse(res.text());
                String prof = J.s(remote, "profile");
                JsonObject rdata = J.obj(remote, "data"), rts = J.obj(remote, "ts");
                boolean sameProfile = prof != null && prof.equals(J.s(lib, "profile"));
                boolean firstLink = lib.get("profile") == null || "local".equals(J.s(lib, "profile"));
                for (String k : SYNC) {
                    Object rv = rdata == null ? null : rdata.get(k);
                    double rt = num(rts == null ? null : rts.get(k));
                    double lt = num(ts.get(k));
                    boolean mine = (sameProfile || firstLink) && data.get(k) != null && (dirty.get(k) != null || rv == null);
                    if (mine && (rv == null || lt > rt)) {
                        putRemote(k, data.get(k), lt, dev);
                        dirty.remove(k);
                    } else if (rv != null) {
                        data.put(k, rv); ts.put(k, rt); dirty.remove(k);
                    } else if (!sameProfile && !firstLink) data.remove(k);
                }
                lib.put("profile", prof);
                lib.put("data", data); lib.put("ts", ts); lib.put("dirty", dirty);
                store.save("lib", lib);
                try { store.save("me", J.parse(Net.get(pc.base() + "/api/me", pc.headers(dev)))); } catch (Exception ignored) {}
                w.json(J.o("rev", 0, "data", data, "profile", prof, "pc", true));
                return;
            } catch (Exception e) { pf.log("lib sync " + e); }
        }
        w.json(J.o("rev", 0, "data", data, "profile", lib.get("profile") == null ? "local" : lib.get("profile")));
    }

    private static double num(Object o) { return o instanceof Number ? ((Number) o).doubleValue() : 0; }

    private boolean putRemote(String key, Object value, double ts, String dev) {
        try {
            Map<String, String> h = pc.headers(dev);
            h.put("Content-Type", "application/json");
            Net.Res r = Net.fetch(pc.base() + "/api/library/" + key, "PUT", h, J.str(J.o("value", value, "ts", ts, "device", dev)).getBytes(StandardCharsets.UTF_8), 8000);
            return r.code == 200;
        } catch (Exception e) { return false; }
    }

    private void libraryPut(Http.Req r, Http.Resp w, String key, String dev) throws IOException {
        JsonObject body = J.parse(r.bodyText());
        JsonObject lib = store.load("lib");
        JsonObject data = J.obj(lib, "data"); if (data == null) { data = new JsonObject(); lib.put("data", data); }
        JsonObject ts = J.obj(lib, "ts"); if (ts == null) { ts = new JsonObject(); lib.put("ts", ts); }
        JsonObject dirty = J.obj(lib, "dirty"); if (dirty == null) { dirty = new JsonObject(); lib.put("dirty", dirty); }
        long t = now();
        data.put(key, body.get("value"));
        ts.put(key, t);
        dirty.put(key, true);
        if (pc.online && putRemote(key, body.get("value"), t, dev)) dirty.remove(key);
        store.save("lib", lib);
        w.json(J.o("rev", 0));
    }

    /** Au retour du PC : on envoie ce qui a été modifié hors connexion. */
    private void pushDirty(String dev) {
        JsonObject lib = store.load("lib");
        JsonObject dirty = J.obj(lib, "dirty");
        if (dirty == null || dirty.isEmpty() || lib.get("profile") == null || "local".equals(J.s(lib, "profile"))) return;
        String device = dev != null ? dev : J.s(store.load("me"), "device");
        if (device == null) return;
        JsonObject data = J.obj(lib, "data"), ts = J.obj(lib, "ts");
        for (String k : dirty.keySet().toArray(new String[0])) if (putRemote(k, data.get(k), num(ts.get(k)), device)) dirty.remove(k);
        store.save("lib", lib);
    }

    // ------------------------------------------------------------------ flux audio / vidéo
    /** Après une panne de lecture : titre lisible (ok), introuvable (gone) ou réseau en cause (net). Donne aussi la qualité du son. */
    private void playable(Http.Req r, Http.Resp w, String id) throws Exception {
        if (!VID.matcher(id).matches()) { w.error(400); return; }
        String ref = localRef(id);
        if (ref != null) {
            String mime = J.s(J.obj(downloadsIndex(), id), "mime");
            w.json(J.o("state", "ok", "q", J.o("src", "download", "codec", mime != null && mime.contains("mpeg") ? "mp3" : mime != null && mime.contains("webm") ? "opus" : mime != null && mime.contains("flac") ? "flac" : mime != null && mime.contains("wav") ? "wav" : mime != null && mime.contains("ogg") ? "ogg" : "aac", "bytes", pf.savedSize(ref))));
            return;
        }
        if (Perso.is(id)) { w.json(perso.playable(id)); return; }
        if ("1".equals(r.param("fresh"))) Engine.forget(id);
        try {
            Engine.Streams s = Engine.isExt(id) ? Engine.extStreams(id) : Engine.streams(id);
            if (s.local != null) { w.json(J.o("state", "ok", "q", J.o("src", "cache", "codec", "mp3", "bytes", new File(s.local).length()))); return; }
            File pre = Prefetch.get(id);
            if (pre != null) { w.json(J.o("state", "ok", "q", J.o("src", "cache", "codec", s.codec == null ? "" : s.codec, "kbps", s.kbps, "bytes", pre.length()))); return; }
            if (s.audio == null) { w.json(J.o("state", online() ? "gone" : "net")); return; }
            w.json(J.o("state", "ok", "q", J.o("src", "stream", "codec", s.codec == null ? "" : s.codec, "kbps", s.kbps)));
        } catch (org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException e) {
            w.json(J.o("state", Engine.networkFiltered(id) ? "filtered" : "gone"));
        } catch (Exception e) {
            pf.log("playable " + id + " " + e);
            w.json(J.o("state", online() ? "err" : "net"));
        }
    }

    private static boolean online() {
        for (String u : new String[]{"https://www.gstatic.com/generate_204", "https://1.1.1.1/cdn-cgi/trace"})
            try { HttpURLConnection c = Net.open(u, "GET", new HashMap<String, String>(), 4000); c.getResponseCode(); c.disconnect(); return true; } catch (Exception ignored) { }
        return false;
    }

    private void stream(Http.Req r, Http.Resp w, String id, boolean video) throws Exception {
        if (!VID.matcher(id).matches()) { w.error(400); return; }
        if (!video) {
            // net=1 : la lecture a commencé avant le téléchargement. On ne change pas de fichier en route : pas le même
            // format, la fin du son se bloquerait. Le fichier téléchargé ne sert alors que si Internet ne répond pas (plus bas).
            String ref = r.param("net") == null || Perso.is(id) ? localRef(id) : null;
            if (ref != null) try {
                serveLocal(r, w, ref, pf.savedSize(ref), J.s(J.obj(store.load("downloads"), id), "mime"));
                return;
            } catch (Exception e) { if (w.sent) return; pf.log("fichier illisible " + id + " " + e); }      // on le lit par Internet
            File pre = Prefetch.get(id);                                                                       // préchargé pendant le son d'avant
            if (pre != null) try { serveLocal(r, w, pre.getAbsolutePath(), pre.length(), Prefetch.mime(pre)); return; }
            catch (Exception e) { if (w.sent) return; pre.delete(); }
        }
        if (Perso.is(id)) { if (!w.sent) perso.fromPc(r, w, id); return; }
        if (Engine.isExt(id) && !video) {
            Engine.Streams es = Engine.extStreams(id);
            if (es.local != null) { serveLocal(r, w, es.local, new File(es.local).length(), es.audioType); return; }
        }
        for (int attempt = 0; attempt < 3 && !w.sent; attempt++) {
            if (attempt > 0) { Engine.forget(id); Thread.sleep(300L * attempt); }      // adresse périmée, réseau changé… : on en redemande une
            try {
                Engine.Streams s = Engine.isExt(id) ? Engine.extStreams(id) : Engine.streams(id);
                String url = video ? s.video : s.audio;
                if (url == null) { if (video) break; continue; }
                Map<String, String> h = new HashMap<>();
                String range = r.header("range");
                if (range != null) h.put("Range", range);
                HttpURLConnection c = Net.open(url, "GET", h, 15000);
                int code = c.getResponseCode();
                if (code >= 400 && code != 416) { pf.log("flux " + id + " HTTP " + code); c.disconnect(); continue; }
                if (code == 416) { w.error(416); return; }
                Map<String, String> out = new HashMap<>();
                out.put("Content-Type", video ? "video/mp4" : (s.audioType == null ? "audio/mp4" : s.audioType));
                out.put("Accept-Ranges", "bytes");
                for (String k : new String[]{"Content-Length", "Content-Range"}) if (c.getHeaderField(k) != null) out.put(k, c.getHeaderField(k));
                w.pipe(code, out, c.getInputStream());
                return;
            } catch (org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException e) {
                pf.log("titre indisponible " + id + " " + e);
                if (!video && Engine.networkFiltered(id)) { pf.log("filtré par le réseau " + id); w.error(451); return; }
                break;
            } catch (Exception e) { if (w.sent) return; pf.log("flux " + id + " " + e); }
        }
        String ref = video || w.sent || r.param("net") == null ? null : localRef(id), rg = r.header("range");
        if (ref != null && (rg == null || rg.startsWith("bytes=0-"))) {
            serveLocal(r, w, ref, pf.savedSize(ref), J.s(J.obj(store.load("downloads"), id), "mime"));
            return;
        }
        if (!w.sent) w.error(video ? 404 : 502);
    }

    /** Fichier audio de ce titre déjà enregistré dans le téléphone (null sinon). */
    private JsonObject dlCache; private long dlCacheAt;
    private synchronized JsonObject downloadsIndex() {      // relu au plus toutes les 3 s (la file en demande beaucoup d'un coup)
        long now = System.currentTimeMillis();
        if (dlCache == null || now - dlCacheAt > 3000) { dlCache = store.load("downloads"); dlCacheAt = now; }
        return dlCache;
    }

    private String localRef(String id) {
        JsonObject d = J.obj(downloadsIndex(), id);
        if (d == null) return null;
        String ref = J.s(d, "ref");
        return ref != null && pf.savedSize(ref) > 0 ? ref : null;
    }

    private void serveLocal(Http.Req r, Http.Resp w, String ref, long len, String mime) throws IOException {
        long start = 0, end = len - 1;
        String range = r.header("range");
        int code = 200;
        if (range != null && range.startsWith("bytes=")) {
            String[] se = range.substring(6).split("-", 2);
            try {
                if (!se[0].isEmpty()) start = Long.parseLong(se[0]);
                if (se.length > 1 && !se[1].isEmpty()) end = Math.min(len - 1, Long.parseLong(se[1]));
            } catch (NumberFormatException ignored) {}
            if (start >= len) { w.error(416); return; }
            code = 206;
        }
        Map<String, String> h = new HashMap<>();
        h.put("Content-Type", mime == null ? "audio/mp4" : mime);
        h.put("Accept-Ranges", "bytes");
        h.put("Content-Length", String.valueOf(end - start + 1));
        if (code == 206) h.put("Content-Range", "bytes " + start + "-" + end + "/" + len);
        InputStream in = pf.openSaved(ref);
        long skipped = 0;
        while (skipped < start) { long k = in.skip(start - skipped); if (k <= 0) break; skipped += k; }
        w.head(code, h);
        byte[] buf = new byte[65536];
        long left = end - start + 1;
        try {
            while (left > 0) {
                int n = in.read(buf, 0, (int) Math.min(buf.length, left));
                if (n < 0) break;
                w.raw().write(buf, 0, n);
                left -= n;
            }
            w.raw().flush();
        } finally { in.close(); }
    }

    // ------------------------------------------------------------------ téléchargements
    private void download(Http.Req r, Http.Resp w, String rest, final String dev) throws IOException {
        String[] parts = rest.split("/");
        final String id = parts[0];
        if (!VID.matcher(id).matches()) { w.error(400); return; }
        if (parts.length > 1 && parts[1].equals("status")) {
            JsonObject st = dl.get(id);
            if (st == null && J.obj(store.load("downloads"), id) != null) st = J.o("state", "done", "progress", 100);
            w.json(st == null ? J.o("state", "none") : st);
            return;
        }
        if (r.method.equals("DELETE")) {
            String ref;
            boolean kept = false;                          // une copie est sur le PC
            synchronized (dlLock) {
                JsonObject all = store.load("downloads");
                JsonObject e = J.obj(all, id);
                ref = e == null ? null : J.s(e, "ref");
                kept = Perso.is(id) && e != null && pc.linked() && !Boolean.TRUE.equals(e.get("topc"));
                all.remove(id);
                store.save("downloads", all);
            }
            synchronized (this) { dlCache = null; }
            dl.remove(id);
            if (ref != null) try { pf.deleteSaved(ref); } catch (Exception e) { pf.log("suppression " + e); }
            if (Perso.is(id) && !kept) perso.forget(id);
            w.json(J.o("ok", true, "kept", kept));
            return;
        }
        if (!r.method.equals("POST")) { w.error(404); return; }
        JsonObject cur = dl.get(id);
        if (cur != null && !"error".equals(cur.get("state"))) { w.json(cur); return; }
        JsonObject body = J.parse(r.bodyText());
        final String artist = nz(J.s(body, "artist")), title = nz(J.s(body, "title"));
        final JsonObject st = J.o("state", "downloading", "progress", 0);
        dl.put(id, st);
        pool.execute(new Runnable() { public void run() { doDownload(id, artist, title, st, dev, null); } });
        w.json(st);
    }

    private void doDownload(String id, String artist, String title, final JsonObject st, String dev, JsonObject meta) {
        try {
            String base = (artist + " - " + title).replaceAll("[\\\\/:*?\"<>|]+", "").trim();
            if (base.length() > 120) base = base.substring(0, 120);
            String ref = null, mime = null;
            for (int essai = 1; ; essai++) try {      // lien expiré (403), réseau qui change ou qui traîne : on redemande un lien neuf, 3 essais en tout
            InputStream in; long len; String ext, urlDl = null, localDl = null;
            HttpURLConnection c = null;
            if (Perso.is(id) && !pc.online) throw new IOException("PC injoignable");
            if (pc.online && (essai == 1 || Perso.is(id))) {     // MP3 déjà sur le PC (avec pochette et tags) ? on le récupère
                c = Net.open(pc.base() + "/api/download/" + id + "/file", "GET", pc.headers(dev), 6000);
                if (c.getResponseCode() != 200) { c.disconnect(); c = null; }
            }
            if (c == null && Perso.is(id)) throw new IOException("absent du PC");
            if (c != null) {
                mime = Perso.is(id) && c.getContentType() != null ? c.getContentType().split(";")[0].trim() : "audio/mpeg";
                ext = Perso.is(id) ? Perso.ext(mime) : ".mp3";
            }
            else {
                Engine.Streams s = Engine.isExt(id) ? Engine.extStreams(id) : Engine.streams(id);
                String url = s.m4a != null ? s.m4a : s.audio;
                mime = s.m4a != null ? "audio/mp4" : s.audioType;
                ext = s.m4a != null ? ".m4a" : "audio/mpeg".equals(mime) ? ".mp3" : "audio/ogg".equals(mime) ? ".ogg" : "audio/mp4".equals(mime) ? ".m4a" : ".webm";
                urlDl = url;
                if (s.local != null) localDl = s.local;
            }
            if (c != null) { in = c.getInputStream(); len = c.getContentLengthLong(); }
            else if (localDl != null) { in = new FileInputStream(localDl); len = new File(localDl).length(); }
            else { Chunked ch = new Chunked(urlDl); in = ch; len = ch.length(); }
            ref = pf.saveAudio(base + ext, title, artist, mime, in, len, new Platform.Progress() {
                public void on(long done, long total) { if (total > 0) st.put("progress", Math.round(done * 1000.0 / total) / 10.0); }
            });
            break;
            } catch (IOException x) {
                if (essai >= 3) throw x;
                pf.log("download essai " + essai + " " + x);
                Engine.forget(id);
                st.put("progress", 0);
                Thread.sleep(1500L * essai);
            }
            JsonObject e = J.o("ref", ref, "mime", mime, "title", title, "artist", artist, "at", now());
            if (Perso.is(id)) { e.put("sq", true); e.put("src", "up"); e.put("thumb", "/api/cover/" + id); perso.keepCover(id); }
            if (meta != null) for (String k : new String[]{"thumb", "duration", "channel", "album", "albumId", "artistId", "sq", "vt"})
                if (meta.get(k) != null) e.put(k, meta.get(k));
            synchronized (dlLock) {
                JsonObject all = store.load("downloads");
                all.put(id, e);
                store.save("downloads", all);
            }
            st.put("state", "done");
            st.put("progress", 100);
        } catch (Exception e) {
            pf.log("download " + e);
            st.put("state", "error");
            st.put("error", String.valueOf(e.getMessage()));
        }
    }

    // ------------------------------------------------------------------ envoi par câble (PC -> téléphone)
    // Le PC dépose <id>.<ext> puis <id>.json (en dernier) dans le dossier privé de l'appli ; on les ajoute aux téléchargements.
    private volatile String lastDev;

    private void importUsb() throws IOException {
        File dir = pf.usbDir();
        File[] fs = dir == null ? null : dir.listFiles();
        if (fs == null) return;
        int n = 0;
        for (File f : fs) {
            String name = f.getName();
            if (!name.endsWith(".json")) continue;
            String id = name.substring(0, name.length() - 5);
            JsonObject meta;
            try (FileInputStream in = new FileInputStream(f)) { meta = J.parse(new String(Net.readAll(in), java.nio.charset.StandardCharsets.UTF_8)); }
            File audio = new File(dir, nz(J.s(meta, "file")));
            Object size = meta.get("size");
            if (!audio.isFile() || !(size instanceof Number) || audio.length() != ((Number) size).longValue()) continue;
            JsonObject e = J.o("ref", audio.getAbsolutePath(), "mime", J.s(meta, "mime"), "title", J.s(meta, "title"), "artist", J.s(meta, "artist"), "at", now(), "usb", true);
            for (String k : new String[]{"thumb", "duration", "channel", "album", "albumId", "artistId", "sq", "vt", "src", "ep", "podcastId"})
                if (meta.get(k) != null) e.put(k, meta.get(k));
            synchronized (dlLock) {
                JsonObject all = store.load("downloads");
                all.put(id, e);
                store.save("downloads", all);
                JsonObject q = store.load("dlq");
                JsonArray items = J.arr(q, "items");
                if (items != null && !inFlight.contains(id)) {
                    JsonArray keep = new JsonArray();
                    for (Object o : items) if (!id.equals(J.s(o, "id"))) keep.add(o);
                    if (keep.size() != items.size()) { q.put("items", keep); q.put("done", q.getInt("done", 0) + 1); store.save("dlq", q); }
                }
            }
            //noinspection ResultOfMethodCallIgnored
            f.delete();
            n++;
        }
        if (n > 0) { pf.log("usb : " + n + " titres importés"); reportHave(); }
    }

    /** Dit au PC ce qui est déjà sur le téléphone (l'envoi par câble ne renvoie pas ces titres). */
    private void reportHave() {
        if (!pc.online) return;
        try {
            JsonArray ids = new JsonArray();
            for (String k : store.load("downloads").keySet()) ids.add(k);
            Net.postJson(pc.base() + "/api/phone/have", J.str(J.o("ids", ids)), pc.headers(lastDev));
        } catch (Exception e) { pf.log("have " + e); }
    }

    // ------------------------------------------------------------------ file de téléchargements
    // Pour une playlist entière : 3 titres à la fois ; la file est enregistrée (reprise si l'appli
    // est fermée) et un service garde le téléphone éveillé, avec la progression en notification.
    private final Object dlLock = new Object();
    private final Set<String> inFlight = Collections.synchronizedSet(new HashSet<String>());
    private Thread qThread;
    private volatile String qLabel = "";

    private void dlQueue(Http.Req r, Http.Resp w, String rest, String dev) throws IOException {
        if (rest.equals("/list")) {           // tout ce qui est déjà sur le téléphone (pour l'interface)
            JsonObject all = store.load("downloads"), out = new JsonObject();
            for (Map.Entry<String, Object> e : all.entrySet()) {
                JsonObject d = J.obj(e.getValue());
                if (d == null) continue;
                JsonObject c = new JsonObject();
                for (Map.Entry<String, Object> f : d.entrySet()) if (!f.getKey().equals("ref") && !f.getKey().equals("mime")) c.put(f.getKey(), f.getValue());
                c.put("id", e.getKey());
                out.put(e.getKey(), c);
            }
            w.json(out);
            return;
        }
        if (r.method.equals("POST")) {
            JsonArray add = J.arr(J.parse(r.bodyText()), "tracks");
            synchronized (dlLock) {
                JsonObject q = store.load("dlq"), have = store.load("downloads");
                JsonArray items = J.arr(q, "items");
                if (items == null) items = new JsonArray();
                if (qThread == null) { q.put("done", 0); q.put("errors", 0); }
                Set<String> seen = new HashSet<>();
                for (Object o : items) seen.add(J.s(o, "id"));
                if (add != null) for (Object o : add) {
                    String id = J.s(o, "id");
                    if (id != null && VID.matcher(id).matches() && !seen.contains(id) && have.get(id) == null && (!Perso.is(id) || pc.online)) { items.add(o); seen.add(id); }
                }
                q.put("items", items);
                store.save("dlq", q);
            }
            startQueue(dev);
        } else if (r.method.equals("DELETE")) {
            synchronized (dlLock) {
                JsonObject q = store.load("dlq");
                q.put("items", new JsonArray());
                store.save("dlq", q);
            }
        }
        w.json(queueStatus());
    }

    private JsonObject queueStatus() {
        synchronized (dlLock) {
            JsonObject q = store.load("dlq");
            JsonArray items = J.arr(q, "items");
            int pending = items == null ? 0 : items.size(), done = q.getInt("done", 0), errors = q.getInt("errors", 0);
            return J.o("active", qThread != null, "pending", pending, "done", done, "errors", errors,
                    "total", done + errors + pending, "label", qLabel);
        }
    }

    private void notifyQueue(boolean active) {
        JsonObject s = queueStatus();
        try { pf.downloads(active, s.getInt("done", 0) + s.getInt("errors", 0), s.getInt("total", 0), qLabel); } catch (Exception e) { pf.log("dl service " + e); }
    }

    private void startQueue(final String dev) {
        synchronized (dlLock) {
            if (qThread != null) return;
            qThread = new Thread(new Runnable() { public void run() { runQueue(dev); } }, "aura-dlq");
            qThread.start();
        }
    }

    private void runQueue(final String dev) {
        notifyQueue(true);
        try {
            Thread[] ws = new Thread[3];
            for (int i = 0; i < ws.length; i++) {
                ws[i] = new Thread(new Runnable() { public void run() {
                    JsonObject it;
                    while ((it = nextItem()) != null) work(it, dev);
                } });
                ws[i].start();
            }
            for (Thread t : ws) t.join();
        } catch (InterruptedException ignored) {
        } finally {
            boolean again;
            synchronized (dlLock) {
                qThread = null;
                JsonArray items = J.arr(store.load("dlq"), "items");
                again = items != null && !items.isEmpty();
            }
            if (again) startQueue(dev); else { qLabel = ""; notifyQueue(false); reportHave(); }
        }
    }

    private JsonObject nextItem() {
        synchronized (dlLock) {
            JsonArray items = J.arr(store.load("dlq"), "items");
            if (items != null) for (Object o : items) {
                String id = J.s(o, "id");
                if (id != null && !inFlight.contains(id)) { inFlight.add(id); return (JsonObject) o; }
            }
            return null;
        }
    }

    private void work(JsonObject it, String dev) {
        String id = J.s(it, "id"), artist = nz(J.s(it, "artist")), title = nz(J.s(it, "title"));
        qLabel = artist.isEmpty() ? title : artist + " – " + title;
        notifyQueue(true);
        boolean ok = J.obj(store.load("downloads"), id) != null;
        if (!ok) {
            JsonObject st = J.o("state", "downloading", "progress", 0);
            dl.put(id, st);
            doDownload(id, artist, title, st, dev, it);
            ok = "done".equals(st.get("state"));
            if (!ok) dl.remove(id);
        }
        synchronized (dlLock) {
            JsonObject q = store.load("dlq");
            JsonArray items = J.arr(q, "items"), keep = new JsonArray();
            int tries = it.getInt("tries", 0) + 1;
            if (items != null) for (Object o : items) if (!id.equals(J.s(o, "id"))) keep.add(o);
            if (!ok && tries < 2) { it.put("tries", tries); keep.add(it); }      // nouvel essai en fin de file
            else q.put(ok ? "done" : "errors", q.getInt(ok ? "done" : "errors", 0) + 1);
            q.put("items", keep);
            store.save("dlq", q);
            inFlight.remove(id);
        }
        notifyQueue(true);
    }

    // ------------------------------------------------------------------ paroles, images
    private void lyrics(Http.Req r, Http.Resp w) throws IOException {
        String artist = nz(r.param("artist")), title = nz(r.param("title")), dur = nz(r.param("duration"));
        Map<String, String> h = Collections.singletonMap("User-Agent", "Aura-local-player/1.0");
        try {
            if (!artist.isEmpty() && !title.isEmpty()) {
                try {
                    JsonObject d = J.parse(Net.get("https://lrclib.net/api/get?artist_name=" + enc(artist) + "&track_name=" + enc(title) + "&duration=" + enc(dur), h));
                    if (d.get("syncedLyrics") != null || d.get("plainLyrics") != null) { w.json(J.o("synced", d.get("syncedLyrics"), "plain", d.get("plainLyrics"))); return; }
                } catch (Exception ignored) {}
            }
            Object any = J.parseAny(Net.get("https://lrclib.net/api/search?q=" + enc((artist + " " + title).trim()), h));
            if (any instanceof JsonArray && !((JsonArray) any).isEmpty()) {
                JsonObject best = null;
                double want = parseInt(dur, 0);
                for (Object o : (JsonArray) any) {
                    JsonObject d = (JsonObject) o;
                    if (best == null) best = d;
                    boolean bs = best.get("syncedLyrics") != null, ds = d.get("syncedLyrics") != null;
                    if (ds && !bs || ds == bs && Math.abs(num(d.get("duration")) - want) < Math.abs(num(best.get("duration")) - want)) best = d;
                }
                w.json(J.o("synced", best.get("syncedLyrics"), "plain", best.get("plainLyrics")));
                return;
            }
        } catch (Exception e) { pf.log("lyrics " + e); }
        w.json(J.o("synced", null, "plain", null));
    }

    private void img(Http.Req r, Http.Resp w) throws IOException {
        String u = nz(r.param("u"));
        if (!u.matches("^https://(i\\d?\\.ytimg\\.com|yt\\d\\.ggpht\\.com|(lh|yt)\\d\\.googleusercontent\\.com)/.*")) { w.error(400); return; }
        byte[] b = imgCache.get(u);
        if (b == null) {
            try {
                Net.Res res = Net.fetch(u, "GET", null, null, 10000);
                if (res.code != 200) { w.error(404); return; }
                b = res.body;
                imgCache.put(u, b);
            } catch (Exception e) { w.error(404); return; }
        }
        Map<String, String> h = new HashMap<>();
        h.put("Content-Type", "image/jpeg");
        h.put("Content-Length", String.valueOf(b.length));
        h.put("Cache-Control", "public, max-age=604800");
        w.head(200, h);
        w.raw().write(b);
        w.raw().flush();
    }

    // ------------------------------------------------------------------ liaison PC (écrans de l'appli)
    private volatile String updateUrl;   // APK à prendre sur GitHub (null = sur le PC)
    private void nativeApi(Http.Req r, Http.Resp w, String sub) throws Exception {
        if (sub.equals("pc")) { w.json(J.o("linked", pc.linked(), "online", pc.online, "name", pc.name(), "host", J.s(pc.cfg(), "host"))); return; }
        if (sub.equals("pc/discover")) { w.json(pc.discover(1800)); return; }
        if (sub.equals("pc/pair")) {
            JsonObject b = J.parse(r.bodyText());
            try { w.json(pc.pairStart(J.s(b, "host"), J.s(b, "port") == null ? "5173" : J.s(b, "port"), J.s(b, "name"))); }
            catch (Exception e) { w.json(502, J.o("error", "PC injoignable")); }
            return;
        }
        if (sub.startsWith("pc/pair/")) { w.json(pc.pairPoll(sub.substring(8))); return; }
        if (sub.equals("update")) {      // une version plus récente de l'appli est-elle disponible, sur le PC ou sur GitHub ?
            int mine = pf.versionCode();
            JsonObject l = null, g = GitHub.latest("1".equals(r.param("force")), "1".equals(r.param("beta")));
            if (pc.online) try { l = J.obj(J.parseAny(Net.get(pc.base() + "/api/app/latest", pc.headers(null)))); } catch (Exception e) { /* PC hors de portée */ }
            int pcCode = l == null ? 0 : (int) num(l.get("code")), ghCode = g == null ? 0 : (int) num(g.get("code"));
            boolean gh = ghCode > pcCode;      // à version égale, le PC (même Wi-Fi, plus rapide)
            updateUrl = gh ? g.getString("url") : null;
            JsonObject b = gh ? g : l;
            w.json(J.o("available", mine > 0 && Math.max(pcCode, ghCode) > mine, "mine", mine, "code", Math.max(pcCode, ghCode), "name", b == null ? null : b.get("name"),
                    "size", b == null ? null : b.get("size"), "from", gh ? "github" : "pc", "pre", gh && g.getBoolean("pre", false), "error", b == null ? "injoignable" : null));
            return;
        }
        if (sub.equals("update/install")) {
            final java.io.File f = new java.io.File(pf.cacheDir(), "aura-update.apk");
            try {
                String url = updateUrl;        // GitHub, sinon le PC (le jeton du PC n'est envoyé qu'au PC)
                HttpURLConnection c = url != null ? Net.open(url, "GET", null, 15000) : Net.open(pc.base() + "/api/app/apk", "GET", pc.headers(null), 15000);
                if (c.getResponseCode() != 200) { w.json(502, J.o("error", "APK introuvable")); return; }
                try (InputStream in = c.getInputStream(); java.io.FileOutputStream out = new java.io.FileOutputStream(f)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                pf.installApk(f);
                w.json(J.o("state", "installing"));
            } catch (Exception e) { pf.log("update " + e); w.json(502, J.o("error", String.valueOf(e.getMessage()))); }
            return;
        }
        if (sub.equals("pc/unlink")) {
            pc.unlink();
            JsonObject lib = store.load("lib");
            lib.put("profile", "local");
            store.save("lib", lib);
            store.save("me", new JsonObject());
            w.json(J.o("ok", true));
            return;
        }
        w.error(404);
    }

    // ------------------------------------------------------------------ fichiers de l'interface
    private void asset(Http.Resp w, String path) throws IOException {
        if (path.contains("..")) { w.error(400); return; }
        InputStream in;
        try { in = pf.openAsset(path); } catch (IOException e) { w.error(404); return; }
        byte[] b = Net.readAll(in);
        w.send(200, mime(path), b);
    }

    static String mime(String p) {
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    private static String nz(String s) { return s == null ? "" : s; }

    private static int parseInt(String s, int d) { try { return (int) Double.parseDouble(s); } catch (Exception e) { return d; } }

    private static String enc(String s) { try { return URLEncoder.encode(s, "UTF-8"); } catch (Exception e) { return s; } }
}
