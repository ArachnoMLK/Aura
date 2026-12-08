package com.aura.app;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Les Chromecast / Google Home du Wi-Fi quand le téléphone est seul (sans PC) : recherche mDNS,
 * petit serveur qui leur donne le son, et liste « Appareils » envoyée à l'interface.
 */
public final class CastHub {
    /** Ce que le reste de l'appli fournit au hub. */
    public interface Env {
        String mime(String id);                       // type du son (audio/mp4, audio/webm…)
        List<JsonObject> radio(String id);
        void prefetch(String id);
        void multicast(boolean on);                   // Android : autoriser la réception mDNS
        void log(String m);
    }

    private final Env env;
    final Map<String, Cast> devs = new ConcurrentHashMap<>();
    private final List<BlockingQueue<String>> ui = new CopyOnWriteArrayList<>();
    private final AtomicBoolean scanning = new AtomicBoolean();
    private volatile String active;
    private final Map<String, String> playing = new ConcurrentHashMap<>();
    private Http lan;
    private int lanPort;
    final String token;
    /** Pour les tests : appareils à ajouter sans recherche (hôte:port:nom, séparés par des virgules). */
    public static volatile String fixedHosts = System.getenv("AURA_CAST_HOSTS");

    public CastHub(Env env) {
        this.env = env;
        byte[] b = new byte[12];
        new SecureRandom().nextBytes(b);
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        token = s.toString();
    }

    // ------------------------------------------------------------------ serveur du son (sur le Wi-Fi, chemin secret)
    /** handler reçoit les requêtes /cast/<jeton>/<id> ; tout le reste est refusé. */
    public synchronized void serve(final Http.Handler streamer) throws Exception {
        if (lan != null) return;
        lan = new Http(new Http.Handler() {
            public void handle(Http.Req r, Http.Resp w) throws Exception {
                String pre = "/cast/" + token + "/";
                if (!r.path.startsWith(pre)) { w.error(404); return; }
                r.path = "/api/stream/" + r.path.substring(pre.length());
                streamer.handle(r, w);
            }
        });
        lanPort = lan.start(0, "0.0.0.0");
    }

    private static String localIpToward(String host) {
        try (DatagramSocket s = new DatagramSocket()) {
            s.connect(InetAddress.getByName(host), 9);         // aucun paquet n'est envoyé
            return s.getLocalAddress().getHostAddress();
        } catch (Exception e) { return "127.0.0.1"; }
    }

    // ------------------------------------------------------------------ l'interface
    private final Cast.Host host = new Cast.Host() {
        public String[] media(JsonObject t, String deviceHost) {
            String id = t.getString("id", "");
            String url = "http://" + localIpToward(deviceHost) + ":" + lanPort + "/cast/" + token + "/" + id;
            String thumb = t.getString("thumb", "");
            return new String[]{url, env.mime(id), thumb.startsWith("http") ? thumb : ""};
        }
        public void changed(Cast c) {
            JsonObject st = c.state();                     // devient l'appareil actif quand elle démarre ou change de son
            String key = st == null || st.getBoolean("paused", true) ? null : J.s(st, "track", "id");
            String was = playing.put(c.id, key == null ? "" : key);
            if (key != null && !key.equals(was)) active = c.id;
            broadcast();
        }
        public void toUi(JsonObject msg) { push(J.str(msg)); }
        public List<JsonObject> radio(String id) { return env.radio(id); }
        public void prefetch(String id) { env.prefetch(id); }
        public String active() { return active; }
        public void log(String m) { env.log(m); }
    };

    /** Ce que joue un appareil de l'interface (le téléphone lui-même). */
    public void phoneState(String dev, JsonObject st) {
        if (dev == null || st == null || J.obj(st, "track") == null || st.getBoolean("paused", true)) return;
        if (!dev.equals(active)) { active = dev; broadcast(); }
    }

    public JsonObject devicesMsg() {
        JsonArray l = new JsonArray();
        for (Cast c : devs.values()) l.add(J.o("id", c.id, "name", c.name, "kind", "tv", "state", c.state()));
        return J.o("type", "devices", "devices", l, "active", active);
    }

    void broadcast() { push(J.str(devicesMsg())); }

    private void push(String msg) { for (BlockingQueue<String> q : ui) q.offer(msg); }

    public BlockingQueue<String> listen() { BlockingQueue<String> q = new LinkedBlockingQueue<>(); ui.add(q); return q; }

    public void unlisten(BlockingQueue<String> q) { ui.remove(q); }

    /** Commande de l'interface pour un appareil Cast ; false si ce n'en est pas un. */
    public boolean cmd(String to, String cmd, JsonObject data) {
        Cast c = to == null ? null : devs.get(to);
        if (c == null) return false;
        if ("play-session".equals(cmd) || "play-list".equals(cmd) || "radio".equals(cmd)) active = c.id;
        c.q.offer(J.o("cmd", cmd, "data", data == null ? new JsonObject() : data));
        return true;
    }

    public boolean has(String id) { return id != null && devs.containsKey(id); }

    // ------------------------------------------------------------------ recherche sur le réseau (mDNS)
    private boolean add(String cid, String name, String h, int port) {
        Cast c = devs.get(cid);
        if (c != null) { c.seen = System.currentTimeMillis(); c.host = h; c.port = port; return false; }
        devs.put(cid, new Cast(cid, name, h, port, host));
        return true;
    }

    public void scanAsync() {
        Thread t = new Thread(new Runnable() { public void run() { scan(); } }, "aura-cast-scan");
        t.setDaemon(true);
        t.start();
    }

    public void scan() {
        if (!scanning.compareAndSet(false, true)) return;
        boolean changed = false;
        try {
            String fx = fixedHosts;
            if (fx != null) for (String spec : fx.split(",")) {
                String[] p = spec.split(":", 3);
                if (p.length < 2) continue;
                changed |= add("cast-" + p[0].replaceAll("\\W", "") + "-" + p[1], p.length > 2 ? p[2] : "Appareil Cast", p[0], Integer.parseInt(p[1].trim()));
            }
            Map<String, Map<String, Object>> found = mdns();
            for (Map.Entry<String, Map<String, Object>> e : found.entrySet()) {
                Map<String, Object> v = e.getValue();
                @SuppressWarnings("unchecked") Map<String, String> txt = (Map<String, String>) v.get("txt");
                if (txt == null) txt = new HashMap<>();
                String inst = e.getKey();
                String name = txt.get("fn") != null ? txt.get("fn") : inst.split("\\._googlecast")[0];
                name = name.trim(); if (name.length() > 40) name = name.substring(0, 40); if (name.isEmpty()) name = "Appareil Cast";
                String raw = (txt.get("id") != null ? txt.get("id") : inst).replaceAll("[^A-Za-z0-9]", "");
                String cid = "cast-" + (raw.length() > 32 ? raw.substring(raw.length() - 32) : raw);
                Object port = v.get("port");
                changed |= add(cid, name, (String) v.get("host"), port instanceof Integer ? (Integer) port : 8009);
            }
            long now = System.currentTimeMillis();       // appareil éteint ou débranché
            for (Cast c : new ArrayList<>(devs.values())) if (c.track == null && now - c.seen > 400000) { devs.remove(c.id); changed = true; }
        } catch (Exception ex) {
            env.log("cast scan " + ex);
        } finally {
            scanning.set(false);
        }
        if (changed) broadcast();
    }

    static byte[] query() {
        java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
        byte[] head = {0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0};
        b.write(head, 0, head.length);
        for (String p : new String[]{"_googlecast", "_tcp", "local"}) { b.write(p.length()); byte[] x = p.getBytes(StandardCharsets.US_ASCII); b.write(x, 0, x.length); }
        b.write(0);
        b.write(0); b.write(12);                       // PTR
        b.write(0x80); b.write(1);                     // réponse directe à ce téléphone
        return b.toByteArray();
    }

    private Map<String, Map<String, Object>> mdns() throws Exception {
        Map<String, Map<String, Object>> found = new LinkedHashMap<>();
        List<MulticastSocket> socks = new ArrayList<>();
        env.multicast(true);
        try {
            byte[] q = query();
            InetAddress grp = InetAddress.getByName("224.0.0.251");
            for (Enumeration<NetworkInterface> en = NetworkInterface.getNetworkInterfaces(); en != null && en.hasMoreElements(); ) {
                NetworkInterface ni = en.nextElement();
                try { if (!ni.isUp() || ni.isLoopback()) continue; } catch (Exception e) { continue; }
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (!(a instanceof Inet4Address)) continue;
                    try {
                        MulticastSocket s = new MulticastSocket(new InetSocketAddress(a, 0));
                        s.setNetworkInterface(ni);
                        s.setSoTimeout(60);
                        for (int i = 0; i < 2; i++) s.send(new DatagramPacket(q, q.length, grp, 5353));
                        socks.add(s);
                    } catch (Exception ignored) {}
                }
            }
            long end = System.currentTimeMillis() + 3000;
            byte[] buf = new byte[9000];
            while (System.currentTimeMillis() < end && !socks.isEmpty()) {
                for (MulticastSocket s : socks) {
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    try { s.receive(p); } catch (SocketTimeoutException e) { continue; } catch (Exception e) { continue; }
                    try {
                        byte[] d = new byte[p.getLength()];
                        System.arraycopy(buf, 0, d, 0, d.length);
                        for (Map.Entry<String, Map<String, Object>> e : parse(d).entrySet()) {
                            Map<String, Object> f = found.get(e.getKey());
                            if (f == null) { f = new HashMap<>(); f.put("host", p.getAddress().getHostAddress()); found.put(e.getKey(), f); }
                            for (Map.Entry<String, Object> x : e.getValue().entrySet()) if (x.getValue() != null) f.put(x.getKey(), x.getValue());
                        }
                    } catch (Exception ignored) {}
                }
            }
        } finally {
            for (MulticastSocket s : socks) s.close();
            env.multicast(false);
        }
        return found;
    }

    private static int u16(byte[] b, int o) { return (b[o] & 0xFF) << 8 | (b[o + 1] & 0xFF); }

    /** Nom DNS à la position o -> {nom, position après le nom}. */
    private static Object[] name(byte[] b, int o) {
        List<String> labels = new ArrayList<>();
        int end = -1;
        for (int i = 0; i < 128; i++) {
            int n = b[o] & 0xFF;
            if (n == 0) { o++; break; }
            if ((n & 0xC0) == 0xC0) { if (end < 0) end = o + 2; o = (n & 0x3F) << 8 | (b[o + 1] & 0xFF); continue; }
            labels.add(new String(b, o + 1, n, StandardCharsets.UTF_8));
            o += 1 + n;
        }
        StringBuilder s = new StringBuilder();
        for (String l : labels) { if (s.length() > 0) s.append('.'); s.append(l); }
        return new Object[]{s.toString(), end >= 0 ? end : o};
    }

    /** Réponse mDNS -> {instance: {"port": …, "txt": {…}}}. */
    static Map<String, Map<String, Object>> parse(byte[] b) {
        int qd = u16(b, 4), an = u16(b, 6), ns = u16(b, 8), ar = u16(b, 10);
        int o = 12;
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        for (int i = 0; i < qd; i++) o = (Integer) name(b, o)[1] + 4;
        for (int i = 0; i < an + ns + ar; i++) {
            Object[] nm = name(b, o); o = (Integer) nm[1];
            int typ = u16(b, o), n = u16(b, o + 8);
            o += 10;
            int ro = o;
            o += n;
            if (typ == 12) {
                String inst = (String) name(b, ro)[0];
                if (!out.containsKey(inst)) out.put(inst, new HashMap<String, Object>());
            } else if (typ == 33) {
                Map<String, Object> m = out.get(nm[0]); if (m == null) { m = new HashMap<>(); out.put((String) nm[0], m); }
                m.put("port", u16(b, ro + 4));
            } else if (typ == 16) {
                Map<String, String> txt = new HashMap<>();
                int k = ro;
                while (k < ro + n) {
                    int len = b[k] & 0xFF;
                    String s = new String(b, k + 1, len, StandardCharsets.UTF_8);
                    k += 1 + len;
                    int eq = s.indexOf('=');
                    if (eq > 0) txt.put(s.substring(0, eq), s.substring(eq + 1)); else txt.put(s, "");
                }
                Map<String, Object> m = out.get(nm[0]); if (m == null) { m = new HashMap<>(); out.put((String) nm[0], m); }
                m.put("txt", txt);
            }
        }
        Map<String, Map<String, Object>> keep = new LinkedHashMap<>();
        for (Map.Entry<String, Map<String, Object>> e : out.entrySet()) if (e.getKey().contains("_googlecast")) keep.put(e.getKey(), e.getValue());
        return keep;
    }
}
