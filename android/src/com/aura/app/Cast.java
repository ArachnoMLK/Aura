package com.aura.app;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Un Chromecast / Google Home piloté directement par le téléphone, sans le PC (même logique que cast.py du PC).
 * Le téléphone tient la file d'attente ; l'appareil ouvre le « lecteur multimédia par défaut » de Google
 * et lit l'adresse du son que le téléphone lui donne sur le Wi-Fi.
 */
public final class Cast {
    /** Ce dont un appareil Cast a besoin autour de lui (fourni par CastHub). */
    public interface Host {
        String[] media(JsonObject t, String deviceHost) throws Exception;   // adresse du son, type, pochette
        void changed(Cast c);                                                // son état a changé
        void toUi(JsonObject msg);                                           // message pour l'interface
        List<JsonObject> radio(String id);                                   // titres similaires (fin de file)
        void prefetch(String id);
        String active();                                                     // appareil qui joue en ce moment
        void log(String m);
    }

    static final String NS_CONN = "urn:x-cast:com.google.cast.tp.connection";
    static final String NS_HB = "urn:x-cast:com.google.cast.tp.heartbeat";
    static final String NS_RCV = "urn:x-cast:com.google.cast.receiver";
    static final String NS_MEDIA = "urn:x-cast:com.google.cast.media";
    static final String APP = "CC1AD845";

    public final String id, name;
    volatile String host;
    volatile int port;
    volatile long seen = System.currentTimeMillis();
    private final Host H;
    final BlockingQueue<JsonObject> q = new LinkedBlockingQueue<>();

    // file d'attente et lecture
    JsonObject track;
    List<JsonObject> list = new ArrayList<>(), user = new ArrayList<>();
    List<Integer> order = new ArrayList<>();
    int pos;
    String ctx = "", repeat = "off";
    boolean shuffle, paused = true, started, loaded;
    double t, dur;
    long at, since, sent;
    Double vol, load;

    // connexion
    private SSLSocket sock;
    private final Object wlock = new Object();
    private int rid;
    private final Map<Integer, Object[]> waits = new ConcurrentHashMap<>();
    private String app, session;
    private Long msid;

    Cast(String id, String name, String host, int port, Host h) {
        this.id = id; this.name = name; this.host = host; this.port = port; this.H = h;
        Thread th = new Thread(new Runnable() { public void run() { loop(); } }, "aura-cast");
        th.setDaemon(true);
        th.start();
    }

    private void reset() {
        track = null; list = new ArrayList<>(); order = new ArrayList<>(); pos = 0; user = new ArrayList<>();
        ctx = ""; shuffle = false; repeat = "off"; paused = true; t = 0; at = 0; dur = 0; vol = null; load = null;
        started = false; loaded = false; since = 0; sent = 0;
    }

    private static long ms() { return System.currentTimeMillis(); }

    // ------------------------------------------------------------------ file d'attente
    private List<JsonObject> rest() {
        List<JsonObject> out = new ArrayList<>();
        for (int i = pos + 1; i < order.size(); i++) if (order.get(i) < list.size()) out.add(list.get(order.get(i)));
        return out;
    }

    List<JsonObject> up() { List<JsonObject> u = new ArrayList<>(user); u.addAll(rest()); return u; }

    private void go(JsonObject tr, double from) {
        track = tr; load = from; paused = false;
        t = from; at = 0; dur = tr.getDouble("duration", 0); started = false; loaded = false;
        report();
    }

    private void setList(List<JsonObject> l, int idx) {
        list = new ArrayList<>(l); order = new ArrayList<>(); for (int i = 0; i < l.size(); i++) order.add(i); pos = idx;
        if (shuffle) mix();
    }

    private void mix() {
        if (pos + 1 >= order.size()) return;
        List<Integer> r = new ArrayList<>(order.subList(pos + 1, order.size()));
        if (shuffle) Collections.shuffle(r); else Collections.sort(r);
        for (int i = 0; i < r.size(); i++) order.set(pos + 1 + i, r.get(i));
    }

    private void next(boolean auto) {
        if (auto && "one".equals(repeat) && track != null) { go(track, 0); return; }
        if (!user.isEmpty()) { go(user.remove(0), 0); return; }
        if (pos + 1 >= order.size()) {
            if ("all".equals(repeat) && !order.isEmpty()) pos = -1;
            else if (track != null) {                                     // fin de la file : des titres similaires
                java.util.Set<String> have = new java.util.HashSet<>();
                for (JsonObject x : list) have.add(x.getString("id", ""));
                have.add(track.getString("id", ""));
                int n = list.size();
                for (JsonObject x : H.radio(track.getString("id", ""))) if (have.add(x.getString("id", ""))) list.add(x);
                for (int i = n; i < list.size(); i++) order.add(i);
            }
        }
        if (pos + 1 < order.size()) { pos++; go(list.get(order.get(pos)), 0); return; }
        stop();
    }

    private void prev() {
        if (now() > 5 || pos <= 0) { seek(0); return; }
        pos--;
        go(list.get(order.get(pos)), 0);
    }

    double now() { return t + (at > 0 && !paused ? (ms() - at) / 1000.0 : 0); }

    private void seek(double to) {
        t = Math.max(0, to); at = ms();
        if (loaded) doSeek(t); else if (load != null) load = t;
    }

    private void pause() {
        t = now(); at = ms(); paused = true;
        if (loaded) doPause();
    }

    void stop() {
        if (loaded || started) doStop();
        reset();
        report();
    }

    private static List<JsonObject> objs(JsonArray a) {
        List<JsonObject> out = new ArrayList<>();
        if (a != null) for (Object o : a) if (o instanceof JsonObject) out.add((JsonObject) o);
        return out;
    }

    private void handle(String cmd, JsonObject d) {
        JsonObject tr = d.getObject("track");
        if (tr != null && tr.isEmpty()) tr = null;
        if ("play-session".equals(cmd) && tr != null) {
            ctx = d.getString("ctxName", "");
            list = objs(d.getArray("list")); if (list.isEmpty()) list.add(tr);
            order = new ArrayList<>();
            JsonArray o = d.getArray("order");
            if (o != null) for (Object x : o) if (x instanceof Number) order.add(((Number) x).intValue());
            if (order.isEmpty()) order.add(0);
            pos = d.getInt("pos", 0);
            user = objs(d.getArray("user"));
            go(tr, d.getDouble("t", 0));
        } else if ("play-list".equals(cmd) && d.getArray("list") != null && !d.getArray("list").isEmpty()) {
            List<JsonObject> l = objs(d.getArray("list"));
            int i = Math.max(0, Math.min(d.getInt("idx", 0), l.size() - 1));
            ctx = d.getString("ctxName", "");
            setList(l, i);
            go(l.get(i), 0);
        } else if ("radio".equals(cmd) && tr != null) {
            ctx = "Radio · " + tr.getString("title", ""); user = new ArrayList<>();
            setList(Collections.singletonList(tr), 0);
            go(tr, 0);
        } else if (("queue".equals(cmd) || "jam-front".equals(cmd)) && tr != null) {
            if (d.getBoolean("now", false)) { go(tr, 0); return; }
            if ("jam-front".equals(cmd) || d.getBoolean("front", false)) user.add(0, tr); else user.add(tr);
            if (track == null) next(false);
        } else if ("queue-play".equals(cmd) || "queue-remove".equals(cmd)) {
            int i = d.getInt("i", -1), n = user.size();
            if (i < 0 || i >= up().size()) return;
            JsonObject x;
            if (i < n) x = user.remove(i);
            else if ("queue-remove".equals(cmd)) { order.remove(pos + 1 + i - n); x = null; }
            else { pos += 1 + i - n; x = list.get(order.get(pos)); }
            if ("queue-play".equals(cmd) && x != null) go(x, 0);
        } else if (track == null) {
            return;
        } else if ("toggle".equals(cmd)) {
            if (!paused) pause();
            else if (loaded) { paused = false; at = ms(); doPlay(); }
            else go(track, t);
        } else if ("next".equals(cmd)) next(false);
        else if ("prev".equals(cmd)) prev();
        else if ("seek".equals(cmd)) seek(d.getDouble("t", 0));
        else if ("volume".equals(cmd)) { vol = Math.min(1, Math.max(0, d.getDouble("v", 0))); doVol(vol); }
        else if ("shuffle".equals(cmd)) { shuffle = !shuffle; mix(); }
        else if ("repeat".equals(cmd)) repeat = "off".equals(repeat) ? "all" : "all".equals(repeat) ? "one" : "off";
        else if ("transfer-to".equals(cmd)) {
            JsonArray l = new JsonArray(), o = new JsonArray(), u = new JsonArray();
            for (int i = 0; i < Math.min(300, list.size()); i++) l.add(list.get(i));
            for (int i = 0; i < Math.min(300, order.size()); i++) o.add(order.get(i));
            u.addAll(user);
            JsonObject snap = J.o("track", track, "list", l, "order", o, "pos", pos, "user", u, "ctxName", ctx, "ctxRoute", null, "t", now());
            H.toUi(J.o("type", "cmd", "cmd", "play-session", "data", snap, "from", id, "fromName", name));
            stop();
        }
    }

    /** État envoyé à l'interface (même forme que sur le PC). */
    JsonObject state() {
        if (track == null) return null;
        JsonArray u = new JsonArray();
        List<JsonObject> all = up();
        for (int i = 0; i < Math.min(30, all.size()); i++) u.add(all.get(i));
        return J.o("track", track, "paused", paused, "t", now(), "duration", dur, "ctxName", ctx, "up", u,
                "shuffle", shuffle, "repeat", repeat, "volume", vol);
    }

    private void report() { sent = ms(); H.changed(this); }

    // ------------------------------------------------------------------ boucle
    private void loop() {
        int fails = 0;
        while (true) {
            JsonObject m = null;
            long wait = load != null && !paused ? 50 : track != null && !paused ? 1000 : track != null ? 3000 : 30000;
            try { m = q.poll(wait, TimeUnit.MILLISECONDS); } catch (InterruptedException e) { return; }
            try {
                if (m != null) {
                    JsonObject d = m.getObject("data");
                    handle(m.getString("cmd", ""), d == null ? new JsonObject() : d);
                    if (track != null) report();
                } else if (load != null && !paused) start();
                else if (track != null && loaded) {
                    String a = H.active();
                    if (a != null && !a.equals(id) && !paused && started && ms() - since > 4000) stop();   // un autre appareil a pris la main
                    else poll();
                }
                fails = 0;
            } catch (Exception ex) {
                fails++;
                H.log("cast " + name + " " + ex);
                if (track != null && (fails >= 4 || !loaded)) {
                    H.toUi(J.o("type", "tv-error", "name", name));
                    stop();
                    fails = 0;
                }
            }
        }
    }

    // ------------------------------------------------------------------ messages Cast (protobuf écrit à la main)
    private static void varint(ByteArrayOutputStream b, long n) {
        while (true) {
            int x = (int) (n & 0x7F); n >>>= 7;
            b.write(x | (n != 0 ? 0x80 : 0));
            if (n == 0) return;
        }
    }

    private static void str(ByteArrayOutputStream b, int num, String s) {
        byte[] v = s.getBytes(StandardCharsets.UTF_8);
        varint(b, num << 3 | 2); varint(b, v.length); b.write(v, 0, v.length);
    }

    static byte[] encode(String src, String dst, String ns, String payload) {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        varint(b, 1 << 3); varint(b, 0);
        str(b, 2, src); str(b, 3, dst); str(b, 4, ns);
        varint(b, 5 << 3); varint(b, 0);
        str(b, 6, payload);
        return b.toByteArray();
    }

    /** Champs 2 (source), 4 (espace de noms) et 6 (contenu) d'un message reçu. */
    static String[] decode(byte[] b) {
        String[] out = new String[7];
        int o = 0;
        while (o < b.length) {
            long[] k = rvar(b, o); o = (int) k[1];
            int num = (int) (k[0] >> 3), wt = (int) (k[0] & 7);
            if (wt == 0) { o = (int) rvar(b, o)[1]; }
            else if (wt == 2) {
                long[] n = rvar(b, o); o = (int) n[1];
                if (num < out.length) out[num] = new String(b, o, (int) n[0], StandardCharsets.UTF_8);
                o += (int) n[0];
            } else throw new IllegalStateException("message Cast inattendu");
        }
        return out;
    }

    private static long[] rvar(byte[] b, int o) {
        long n = 0; int sh = 0;
        while (true) {
            int x = b[o++] & 0xFF;
            n |= (long) (x & 0x7F) << sh; sh += 7;
            if ((x & 0x80) == 0) return new long[]{n, o};
        }
    }

    // ------------------------------------------------------------------ connexion
    private static SSLContext tls;
    private static synchronized SSLContext tls() throws Exception {
        if (tls == null) {
            tls = SSLContext.getInstance("TLS");       // certificat de l'appareil signé par Google : pas vérifiable ici
            tls.init(null, new TrustManager[]{new X509TrustManager() {
                public void checkClientTrusted(X509Certificate[] c, String a) {}
                public void checkServerTrusted(X509Certificate[] c, String a) {}
                public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            }}, null);
        }
        return tls;
    }

    private synchronized void connect() throws Exception {
        if (sock != null) return;
        java.net.Socket raw = new java.net.Socket();
        raw.connect(new InetSocketAddress(host, port), 6000);
        final SSLSocket s = (SSLSocket) tls().getSocketFactory().createSocket(raw, host, port, true);
        s.startHandshake();
        s.setSoTimeout(5000);
        sock = s; app = null;
        send("receiver-0", NS_CONN, J.o("type", "CONNECT"), s);
        Thread r = new Thread(new Runnable() { public void run() { reader(s); } }, "aura-cast-rx");
        r.setDaemon(true);
        r.start();
    }

    private synchronized void close(SSLSocket s) {
        if (s == sock) { sock = null; app = null; msid = null; }
        try { s.close(); } catch (Exception ignored) {}
        for (Object[] w : waits.values()) ((CountDownLatch) w[0]).countDown();
    }

    private void send(String dst, String ns, JsonObject obj, SSLSocket s) throws Exception {
        if (s == null) s = sock;
        if (s == null) throw new IllegalStateException("appareil Cast déconnecté");
        byte[] d = encode("sender-0", dst, ns, J.str(obj));
        synchronized (wlock) {
            OutputStream os = s.getOutputStream();
            os.write(new byte[]{(byte) (d.length >>> 24), (byte) (d.length >>> 16), (byte) (d.length >>> 8), (byte) d.length});
            os.write(d);
            os.flush();
        }
    }

    private JsonObject req(String dst, String ns, JsonObject obj, long timeoutMs) throws Exception {
        int r; synchronized (this) { r = ++rid; }
        CountDownLatch l = new CountDownLatch(1);
        Object[] w = new Object[]{l, null};
        waits.put(r, w);
        try {
            obj.put("requestId", r);
            send(dst, ns, obj, null);
            l.await(timeoutMs, TimeUnit.MILLISECONDS);
        } finally { waits.remove(r); }
        if (w[1] == null) throw new IllegalStateException("l'appareil Cast ne répond pas");
        return (JsonObject) w[1];
    }

    private void fire(String dst, String ns, JsonObject obj) throws Exception {
        synchronized (this) { obj.put("requestId", ++rid); }
        send(dst, ns, obj, null);
    }

    private void reader(SSLSocket s) {
        try {
            DataInputStream in = new DataInputStream(s.getInputStream());
            long ping = ms();
            while (sock == s) {
                if (ms() - ping > 5000) { send("receiver-0", NS_HB, J.o("type", "PING"), s); ping = ms(); }   // sinon l'appareil coupe
                int n;
                try { n = in.readInt(); } catch (SocketTimeoutException e) { continue; }
                if (n < 0 || n > 1 << 20) break;
                byte[] b = new byte[n];
                in.readFully(b);
                onMsg(decode(b), s);
            }
        } catch (Exception ex) {
            if (sock == s) H.log("cast " + name + " " + ex);
        }
        close(s);
    }

    private void onMsg(String[] m, SSLSocket s) throws Exception {
        String ns = m[4] == null ? "" : m[4], src = m[2] == null ? "" : m[2];
        JsonObject p;
        try { p = J.parse(m[6] == null ? "{}" : m[6]); } catch (Exception e) { return; }
        if (p == null) return;
        String typ = p.getString("type", "");
        if (NS_HB.equals(ns) && "PING".equals(typ)) { send(src, NS_HB, J.o("type", "PONG"), s); return; }
        if (NS_CONN.equals(ns) && "CLOSE".equals(typ) && src.equals(app)) { app = null; msid = null; }   // lecteur fermé (autre appli, télécommande)
        if ("RECEIVER_STATUS".equals(typ)) {
            Object lvl = J.nav(p, "status", "volume", "level");
            if (lvl instanceof Number) vol = Math.round(((Number) lvl).doubleValue() * 100) / 100.0;
        }
        if ("MEDIA_STATUS".equals(typ)) {
            JsonObject st = J.obj(p, "status", 0);
            if (st != null && st.get("mediaSessionId") instanceof Number) msid = ((Number) st.get("mediaSessionId")).longValue();
        }
        Object r = p.get("requestId");
        if (r instanceof Number) {
            Object[] w = waits.get(((Number) r).intValue());
            if (w != null) { w[1] = p; ((CountDownLatch) w[0]).countDown(); }
        }
    }

    private void launch() throws Exception {
        connect();
        long t0 = ms();
        JsonObject r = req("receiver-0", NS_RCV, J.o("type", "GET_STATUS"), 8000);
        JsonObject a;
        while (true) {
            a = null;
            JsonArray apps = J.arr(r, "status", "applications");
            if (apps != null) for (Object o : apps) {
                JsonObject x = (JsonObject) o;
                if (APP.equals(x.getString("appId")) && x.getString("transportId") != null) a = x;
            }
            if (a != null) break;
            if (ms() - t0 > 25000) throw new IllegalStateException("le lecteur Cast ne s'ouvre pas");
            r = req("receiver-0", NS_RCV, ms() - t0 < 1000 ? J.o("type", "LAUNCH", "appId", APP) : J.o("type", "GET_STATUS"), 20000);
            if ("LAUNCH_ERROR".equals(r.getString("type"))) throw new IllegalStateException("lancement refusé : " + r.getString("reason"));
            Thread.sleep(300);
        }
        if (!a.getString("transportId").equals(app)) {
            send(a.getString("transportId"), NS_CONN, J.o("type", "CONNECT"), null);
            app = a.getString("transportId"); session = a.getString("sessionId"); msid = null;
        }
    }

    private void doPlay() { try { if (app != null && msid != null) fire(app, NS_MEDIA, J.o("type", "PLAY", "mediaSessionId", msid)); } catch (Exception ignored) {} }
    private void doPause() { try { if (app != null && msid != null) fire(app, NS_MEDIA, J.o("type", "PAUSE", "mediaSessionId", msid)); } catch (Exception ignored) {} }
    private void doSeek(double to) { try { if (app != null && msid != null) fire(app, NS_MEDIA, J.o("type", "SEEK", "mediaSessionId", msid, "currentTime", to)); } catch (Exception ignored) {} }
    private void doVol(double v) { try { if (sock != null) fire("receiver-0", NS_RCV, J.o("type", "SET_VOLUME", "volume", J.o("level", v))); } catch (Exception ignored) {} }

    private void doStop() {
        try { if (sock != null && session != null) fire("receiver-0", NS_RCV, J.o("type", "STOP", "sessionId", session)); } catch (Exception ignored) {}
        app = null; session = null; msid = null;
    }

    private void start() throws Exception {
        JsonObject tr = track; double from = load; load = null;
        String[] md = H.media(tr, host);
        if (!q.isEmpty()) { load = from; return; }          // une autre commande est arrivée pendant le chargement
        launch();
        JsonObject meta = J.o("metadataType", 3, "title", tr.getString("title", ""), "artist", tr.getString("artist", ""),
                "albumName", tr.getString("album") != null && !tr.getString("album").isEmpty() ? tr.getString("album") : "Nightloop");
        if (md[2] != null && !md[2].isEmpty()) { JsonArray im = new JsonArray(); im.add(J.o("url", md[2])); meta.put("images", im); }
        JsonObject media = J.o("contentId", md[0], "contentUrl", md[0], "contentType", md[1], "streamType", "BUFFERED", "metadata", meta);
        if (dur > 0) media.put("duration", dur);
        JsonObject r = req(app, NS_MEDIA, J.o("type", "LOAD", "autoplay", true, "currentTime", from, "sessionId", session, "media", media), 30000);
        if (!"MEDIA_STATUS".equals(r.getString("type"))) throw new IllegalStateException("son refusé : " + r.getString("type"));
        loaded = true; started = false; since = ms(); t = from; at = 0;
        JsonObject st = J.obj(r, "status", 0);
        if (st != null && "PLAYING".equals(st.getString("playerState"))) { started = true; at = ms(); }
        List<JsonObject> u = up();
        if (!u.isEmpty()) H.prefetch(u.get(0).getString("id", ""));
    }

    private void poll() throws Exception {
        if (sock == null || app == null) throw new IllegalStateException("appareil Cast déconnecté");
        JsonObject r = req(app, NS_MEDIA, J.o("type", "GET_STATUS"), 6000);
        JsonObject st = J.obj(r, "status", 0);
        seen = ms();
        String ps = st == null ? null : st.getString("playerState");
        if (st != null && st.get("mediaSessionId") instanceof Number) msid = ((Number) st.get("mediaSessionId")).longValue();
        if ("PLAYING".equals(ps) || "BUFFERING".equals(ps)) {
            t = st.getDouble("currentTime", 0);
            double d = J.obj(st, "media") == null ? 0 : J.obj(st, "media").getDouble("duration", 0);
            if (d > 0) dur = d;
            if ("PLAYING".equals(ps)) {
                boolean changed = !started || paused;
                at = ms(); started = true; paused = false;
                if (changed || ms() - sent > 5000) report();
            } else at = started ? ms() : 0;
        } else if ("PAUSED".equals(ps) && started && !paused) {      // pause depuis Google Home ou la télécommande
            t = st.getDouble("currentTime", now()); paused = true;
            report();
        } else if (ps == null || "IDLE".equals(ps)) {
            String why = st == null ? null : st.getString("idleReason");
            if ("ERROR".equals(why)) throw new IllegalStateException("l'appareil Cast n'a pas pu lire le son");
            if ((started && !paused) || ("FINISHED".equals(why) && loaded)) {
                double end = now();
                loaded = false;
                if ("FINISHED".equals(why) || (dur > 0 && end >= dur - 5)) next(true);
                else { t = end; paused = true; started = false; report(); }    // arrêté depuis un autre appareil
            } else if (!started && ms() - since > 25000) throw new IllegalStateException("l'appareil Cast n'a pas lancé le son");
        }
    }
}
