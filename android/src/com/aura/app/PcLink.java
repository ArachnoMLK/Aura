package com.aura.app;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * Lien avec le serveur Aura du PC (quand le téléphone est sur le même Wi-Fi) :
 * découverte, appairage validé sur le PC, relais de la synchro / télécommande / Jam.
 */
public final class PcLink {
    private final Store store;
    private final Platform pf;
    public volatile boolean online;
    private volatile long lastSeen, lastDiscover;
    private Runnable onOnline;

    public PcLink(Store store, Platform pf) { this.store = store; this.pf = pf; }

    public JsonObject cfg() { return store.load("pc"); }

    public boolean linked() { JsonObject c = cfg(); return c.get("token") != null && c.get("host") != null; }

    public String base() { JsonObject c = cfg(); return "http://" + c.get("host") + ":" + J.s(c, "port"); }

    public String name() { return J.s(cfg(), "name"); }

    public void setOnOnline(Runnable r) { onOnline = r; }

    public Map<String, String> headers(String device) {
        Map<String, String> h = new HashMap<>();
        h.put("X-Aura-Token", J.s(cfg(), "token"));
        if (device != null) h.put("X-Aura-Device", device);
        return h;
    }

    /** Vérifie régulièrement si le PC est joignable ; le retrouve si son adresse a changé. */
    public void startWatch() {
        Thread t = new Thread(new Runnable() {
            public void run() {
                while (true) {
                    try {
                        if (linked()) {
                            boolean was = online;
                            online = ping();
                            if (online) lastSeen = System.currentTimeMillis();
                            else if (System.currentTimeMillis() - lastDiscover > 20000) relocate();
                            if (online && !was && onOnline != null) onOnline.run();
                        } else online = false;
                        Thread.sleep(online ? 15000 : 6000);
                    } catch (InterruptedException e) { return; } catch (Exception ignored) {}
                }
            }
        }, "aura-pclink");
        t.setDaemon(true);
        t.start();
    }

    private boolean ping() {
        try {
            Net.Res r = Net.fetch(base() + "/api/whoami", "GET", headers(null), null, 2000);
            return r.code == 200 && r.text().contains("\"paired\":true");
        } catch (Exception e) { return false; }
    }

    private void relocate() {
        lastDiscover = System.currentTimeMillis();
        String want = name();
        JsonArray found = discover(1500);
        // d'abord le PC du même nom, puis tous les autres : le bon est celui qui accepte notre clé
        for (int pass = 0; pass < 2; pass++) {
            for (Object o : found) {
                boolean same = want != null && want.equals(J.s(o, "name"));
                if ((pass == 0) != same) continue;
                JsonObject c = cfg();
                String oldHost = J.s(c, "host"), oldPort = J.s(c, "port");
                c.put("host", J.s(o, "host"));
                c.put("port", J.s(o, "port"));
                store.save("pc", c);
                if (ping()) {
                    if (J.s(o, "name") != null) { c.put("name", J.s(o, "name")); store.save("pc", c); }
                    online = true;
                    pf.log("PC retrouvé sur " + J.s(o, "host"));
                    return;
                }
                c.put("host", oldHost); c.put("port", oldPort);
                store.save("pc", c);
            }
        }
    }

    /** Cherche les PC Aura sur le réseau (diffusion UDP sur le port 5174). */
    public JsonArray discover(int waitMs) {
        JsonArray out = new JsonArray();
        Set<String> seen = new HashSet<>();
        DatagramSocket sk = null;
        try {
            sk = new DatagramSocket();
            sk.setBroadcast(true);
            sk.setSoTimeout(300);
            byte[] msg = "AURA?".getBytes(StandardCharsets.UTF_8);
            Set<InetAddress> targets = new HashSet<>();
            targets.add(InetAddress.getByName("255.255.255.255"));
            Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
            while (ifs != null && ifs.hasMoreElements()) {
                NetworkInterface ni = ifs.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) if (ia.getBroadcast() != null) targets.add(ia.getBroadcast());
            }
            for (InetAddress t : targets) sk.send(new DatagramPacket(msg, msg.length, t, 5174));
            long end = System.currentTimeMillis() + waitMs;
            byte[] buf = new byte[1024];
            while (System.currentTimeMillis() < end) {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try { sk.receive(p); } catch (SocketTimeoutException te) { continue; }
                JsonObject o = J.parse(new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8));
                String host = p.getAddress().getHostAddress();
                if (o.get("aura") == null || !seen.add(host)) continue;
                out.add(J.o("host", host, "port", String.valueOf(o.get("port")), "name", J.s(o, "name"), "jam", J.obj(o, "jam")));
            }
        } catch (Exception e) {
            pf.log("discover " + e);
        } finally { if (sk != null) sk.close(); }
        return out;
    }

    public JsonObject pairStart(String host, String port, String name) throws Exception {
        String url = "http://" + host + ":" + port + "/api/pair/request";
        JsonObject r = J.parse(Net.postJson(url, J.str(J.o("name", name == null || name.trim().isEmpty() ? pf.deviceName() : name, "kind", "phone")), null));
        JsonObject pending = J.o("host", host, "port", port, "id", J.s(r, "id"));
        store.save("pc-pending", pending);
        return r;
    }

    public JsonObject pairPoll(String id) throws Exception {
        JsonObject pend = store.load("pc-pending");
        if (!id.equals(J.s(pend, "id"))) return J.o("state", "unknown");
        String base = "http://" + pend.get("host") + ":" + pend.get("port");
        JsonObject r = J.parse(Net.get(base + "/api/pair/request/" + id, null));
        if ("ok".equals(J.s(r, "state")) && r.get("token") != null) {
            String pcName = null;
            for (Object o : discover(800)) if (J.s(pend, "host").equals(J.s(o, "host"))) pcName = J.s(o, "name");
            store.save("pc", J.o("host", pend.get("host"), "port", pend.get("port"), "token", r.get("token"), "name", pcName));
            store.save("pc-pending", new JsonObject());
            online = ping();
            if (online && onOnline != null) onOnline.run();
            return J.o("state", "ok");
        }
        return J.o("state", J.s(r, "state"));
    }

    public void unlink() { store.save("pc", new JsonObject()); online = false; }

    /** Relaye une requête de l'interface vers le PC (synchro, profils, télécommande, Jam…). */
    public void relay(Http.Req r, Http.Resp w, String device) throws Exception {
        String url = base() + r.path + (r.query.isEmpty() ? "" : "?" + r.query);
        Map<String, String> h = headers(device);
        String ct = r.header("content-type");
        if (ct != null) h.put("Content-Type", ct);
        boolean sse = r.path.equals("/api/events");
        HttpURLConnection c = Net.open(url, r.method, h, sse ? 4000 : 10000);
        if (sse) c.setReadTimeout(0);
        if (r.body.length > 0 && !r.method.equals("GET")) {
            c.setDoOutput(true);
            c.getOutputStream().write(r.body);
            c.getOutputStream().close();
        }
        int code = c.getResponseCode();
        Map<String, String> out = new HashMap<>();
        String type = c.getContentType();
        if (type != null) out.put("Content-Type", type);
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        if (in == null) { w.send(code, type == null ? "text/plain" : type, new byte[0]); return; }
        if (!sse && c.getContentLength() >= 0) out.put("Content-Length", String.valueOf(c.getContentLength()));
        w.pipe(code, out, in);
    }
}
