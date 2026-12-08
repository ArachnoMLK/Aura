import com.aura.app.CastHub;
import com.aura.app.Http;
import com.aura.app.J;
import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;

/** Teste le Chromecast du téléphone seul (Cast.java + CastHub.java) contre tests/fakecast.py.
 *  Lancé par tests/castjava.py ; arguments : port web du faux Chromecast. */
public class CastTest {
    static int ok, ko, web;
    static final List<String> fromUi = new ArrayList<>();

    static void check(String what, boolean good, String info) {
        if (good) ok++; else ko++;
        System.out.println((good ? "  OK  " : "  ÉCHEC ") + what + (info == null || info.isEmpty() ? "" : "  — " + info));
    }

    static JsonObject st() throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + web + "/state").openConnection();
        try (InputStream in = c.getInputStream()) { return J.parse(new String(readAll(in), StandardCharsets.UTF_8)); }
    }

    static byte[] readAll(InputStream in) throws Exception {
        java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        return b.toByteArray();
    }

    interface Cond { boolean ok() throws Exception; }

    static boolean until(Cond c, long ms) throws Exception {
        long end = System.currentTimeMillis() + ms;
        while (System.currentTimeMillis() < end) { try { if (c.ok()) return true; } catch (Exception ignored) {} Thread.sleep(150); }
        return c.ok();
    }

    static JsonObject track(int i) { return J.o("id", "abcdefghij" + i, "title", "Son " + i, "artist", "Artiste", "thumb", "https://example.com/" + i + ".jpg", "duration", 200); }

    public static void main(String[] a) throws Exception {
        web = Integer.parseInt(a[0]);
        final byte[] sound = new byte[300000];
        CastHub.fixedHosts = "127.0.0.1:" + a[1] + ":Enceinte test";
        final CastHub hub = new CastHub(new CastHub.Env() {
            public String mime(String id) { return "audio/mp4"; }
            public List<JsonObject> radio(String id) { List<JsonObject> l = new ArrayList<>(); l.add(track(9)); return l; }
            public void prefetch(String id) {}
            public void multicast(boolean on) {}
            public void log(String m) { System.out.println("    (" + m + ")"); }
        });
        hub.serve(new Http.Handler() {
            public void handle(Http.Req r, Http.Resp w) throws Exception {
                if (!r.path.matches("/api/stream/abcdefghij\\d")) { w.error(404); return; }
                w.send(200, "audio/mp4", sound);
            }
        });
        final BlockingQueue<String> ev = hub.listen();
        Thread drain = new Thread(new Runnable() { public void run() {
            try { while (true) { String m = ev.poll(60, TimeUnit.SECONDS); if (m != null) synchronized (fromUi) { fromUi.add(m); } } } catch (InterruptedException ignored) {}
        } });
        drain.setDaemon(true); drain.start();

        hub.scan();
        final String cid = hub.devicesMsg().getArray("devices").getObject(0).getString("id");
        check("l'enceinte apparaît dans « Appareils »", cid != null && hub.has(cid), J.str(hub.devicesMsg()));

        JsonArray l = new JsonArray(); for (int i = 0; i < 3; i++) l.add(track(i));
        hub.cmd(cid, "play-session", J.o("track", track(0), "list", l, "order", J.parseAny("[0,1,2]"), "pos", 0, "user", new JsonArray(), "ctxName", "Essai", "t", 12.5));
        check("le son lui est envoyé et elle le télécharge", until(new Cond() { public boolean ok() throws Exception { JsonObject s = st(); return s.getArray("loads").size() >= 1 && s.getInt("bytes") > 20000; } }, 30000), J.str(st().getArray("loads")));
        check("elle reprend au bon moment (12,5 s)", Math.abs(st().getArray("loads").getObject(0).getDouble("at") - 12.5) < .01, null);
        check("le téléphone la voit jouer (appareil actif)", until(new Cond() { public boolean ok() { JsonObject m = hub.devicesMsg(); return cid.equals(m.getString("active")) && !J.obj(m, "devices", 0, "state").getBoolean("paused"); } }, 10000), J.str(hub.devicesMsg()));
        hub.cmd(cid, "toggle", null);
        check("pause depuis le téléphone", until(new Cond() { public boolean ok() throws Exception { return "PAUSED".equals(st().getString("player")); } }, 8000), null);
        hub.cmd(cid, "toggle", null);
        until(new Cond() { public boolean ok() throws Exception { return "PLAYING".equals(st().getString("player")); } }, 8000);
        hub.cmd(cid, "volume", J.o("v", .3));
        check("volume depuis le téléphone", until(new Cond() { public boolean ok() throws Exception { return Math.abs(st().getDouble("volume") - .3) < .01; } }, 8000), null);
        new URL("http://127.0.0.1:" + web + "/finish").openStream().close();
        check("son fini : le suivant est envoyé tout seul", until(new Cond() { public boolean ok() throws Exception { JsonObject s = st(); return s.getArray("loads").size() >= 2 && "PLAYING".equals(s.getString("player")); } }, 30000), J.str(st().getArray("loads")));
        hub.phoneState("tel-1", J.o("track", track(5), "paused", false));
        check("le téléphone reprend la main : l'enceinte s'arrête", until(new Cond() { public boolean ok() throws Exception { return st().getInt("stops") >= 1; } }, 15000), J.str(st()));
        hub.cmd(cid, "play-list", J.o("list", l, "idx", 1, "ctxName", "Essai"));
        until(new Cond() { public boolean ok() throws Exception { return "PLAYING".equals(st().getString("player")) && st().getArray("loads").size() >= 3; } }, 30000);
        synchronized (fromUi) { fromUi.clear(); }
        hub.cmd(cid, "transfer-to", J.o("to", "tel-1"));
        check("« Écouter ici » : la lecture revient sur le téléphone", until(new Cond() { public boolean ok() { synchronized (fromUi) { for (String m : fromUi) if (m.contains("\"play-session\"") && m.contains("Son 1")) return true; } return false; } }, 10000)
                && until(new Cond() { public boolean ok() throws Exception { return st().getInt("stops") >= 2; } }, 10000), null);
        System.out.println(ok + " réussis, " + ko + " échoués");
        System.exit(ko == 0 ? 0 : 1);
    }
}
