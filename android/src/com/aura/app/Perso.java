package com.aura.app;

import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Les fichiers de l'utilisateur (MP3, FLAC, vidéos…), mêmes adresses et mêmes identifiants que perso.rs sur le PC.
 * Un son importé ici est aussi envoyé au PC relié ; un son importé sur le PC se lit ou se télécharge depuis lui.
 */
final class Perso {
    private static final Pattern ID = Pattern.compile("^up_[0-9a-f]{17,28}$"), TOK = Pattern.compile("^[0-9a-f]{16}$");
    private static final int STEP = 4 << 20;

    interface Env { JsonObject downloads(); void put(String id, JsonObject e); String device(); }

    private final Platform pf;
    private final PcLink pc;
    private final Env env;
    private final File covers, parts;
    private boolean pushing;

    Perso(Platform pf, PcLink pc, Env env) {
        this.pf = pf; this.pc = pc; this.env = env;
        covers = new File(pf.dataDir(), "perso");
        parts = new File(pf.cacheDir(), "envois");
        covers.mkdirs(); parts.mkdirs();
        File[] old = parts.listFiles();
        if (old != null) for (File f : old) f.delete();          // envois abandonnés
    }

    static boolean is(String id) { return id != null && ID.matcher(id).matches(); }

    void handle(Http.Req r, Http.Resp w, String p) throws Exception {
        String t = r.param("t");
        if (!r.method.equals("POST") || t == null || !TOK.matcher(t).matches()) { w.error(404); return; }
        File f = new File(parts, t + ".part");
        if (p.equals("part")) {
            long at;
            try { at = Long.parseLong(String.valueOf(r.param("at"))); } catch (NumberFormatException e) { w.error(400); return; }
            if (at == 0) f.delete();
            if (f.length() != at) { w.error(409); return; }
            try (FileOutputStream o = new FileOutputStream(f, true)) { o.write(r.body); }
            catch (IOException e) { f.delete(); w.json(507, J.o("error", "plein")); return; }
            w.json(J.o("ok", true));
        } else if (p.equals("done")) {
            try { w.json(add(f, J.parse(r.bodyText()))); push(); }
            catch (Exception e) { pf.log("fichier perso " + e); if (!w.sent) w.json(422, J.o("error", String.valueOf(e.getMessage()))); }
            finally { f.delete(); }
        } else w.error(404);
    }

    /** FNV-1a 64 bits suivie de la taille (comme perso.rs). */
    static String mark(File f) throws IOException {
        long h = 0xcbf29ce484222325L, n = 0;
        byte[] b = new byte[1 << 20];
        try (FileInputStream in = new FileInputStream(f)) {
            int k;
            while ((k = in.read(b)) > 0) { for (int i = 0; i < k; i++) h = (h ^ (b[i] & 0xff)) * 0x100000001b3L; n += k; }
        }
        if (n == 0) throw new IOException("vide");
        return "up_" + String.format("%016x", h) + Long.toHexString(n);
    }

    static String mime(String ext) {
        switch (ext) {
            case "mp3": return "audio/mpeg";
            case "m4a": return "audio/mp4";
            case "aac": return "audio/aac";
            case "ogg": case "oga": case "opus": return "audio/ogg";
            case "flac": return "audio/flac";
            case "wav": return "audio/wav";
            case "webm": return "audio/webm";
            default: return null;
        }
    }
    static String ext(String mime) {
        String m = mime == null ? "" : mime.split(";")[0].trim();
        return m.equals("audio/mpeg") ? ".mp3" : m.equals("audio/aac") ? ".aac" : m.equals("audio/ogg") ? ".ogg" : m.equals("audio/flac") ? ".flac" : m.equals("audio/wav") ? ".wav" : m.equals("audio/webm") ? ".webm" : ".m4a";
    }

    private static String or(JsonObject j, String k, String d) { String s = J.s(j, k); s = s == null ? "" : s.trim(); if (s.length() > 200) s = s.substring(0, 200); return s.isEmpty() ? d : s; }

    private synchronized JsonObject add(File f, JsonObject j) throws Exception {
        String id = mark(f);
        JsonObject have = J.obj(env.downloads(), id);
        if (have != null && J.s(have, "ref") != null && pf.savedSize(J.s(have, "ref")) > 0) { JsonObject t = track(id, have); t.put("dup", true); return t; }
        String name = or(j, "name", ""), ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(), mime = ext.equals("webm") ? null : mime(ext);
        File src = f;
        double dur = j.get("duration") instanceof Number ? ((Number) j.get("duration")).doubleValue() : 0;
        if (mime == null || Boolean.TRUE.equals(j.get("conv"))) {
            double[] d = new double[1];
            src = pf.extractAudio(f, d);
            ext = src.getName().substring(src.getName().lastIndexOf('.') + 1);
            mime = mime(ext);
            if (dur <= 0) dur = d[0];
        }
        String title = or(j, "title", "Sans titre"), artist = or(j, "artist", "Artiste inconnu"), album = or(j, "album", null);
        String base = (artist + " - " + title).replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]+", "").trim();
        if (base.length() > 120) base = base.substring(0, 120);
        String ref;
        try {
            ref = pf.saveAudio(base + (ext.equals("oga") ? ".ogg" : "." + ext), title, artist, mime, new FileInputStream(src), src.length(), new Platform.Progress() { public void on(long a, long b) {} });
        } catch (IOException e) { pf.log("fichier perso " + e); throw new IOException("plein"); }
        finally { if (src != f) src.delete(); }
        String cv = J.s(j, "cover");
        if (cv != null && !cv.isEmpty()) try (FileOutputStream o = new FileOutputStream(new File(covers, id + ".jpg"))) { o.write(java.util.Base64.getDecoder().decode(cv)); } catch (Exception e) { pf.log("pochette " + e); }
        JsonObject e = J.o("ref", ref, "mime", mime, "title", title, "artist", artist, "duration", Math.round(dur), "thumb", "/api/cover/" + id, "channel", "", "sq", true, "src", "up", "at", System.currentTimeMillis(), "topc", true);
        if (album != null) e.put("album", album);
        env.put(id, e);
        return track(id, e);
    }
    private static JsonObject track(String id, JsonObject e) {
        JsonObject t = new JsonObject();
        for (Map.Entry<String, Object> x : e.entrySet()) if (!x.getKey().equals("ref") && !x.getKey().equals("mime") && !x.getKey().equals("topc")) t.put(x.getKey(), x.getValue());
        t.put("id", id);
        return t;
    }

    void cover(Http.Resp w, String id) throws Exception {
        if (!is(id)) { w.error(400); return; }
        File f = keepCover(id);
        if (f == null) { w.error(404); return; }
        Map<String, String> h = new HashMap<>();
        h.put("Content-Type", "image/jpeg"); h.put("Content-Length", String.valueOf(f.length())); h.put("Cache-Control", "public, max-age=86400");
        w.pipe(200, h, new FileInputStream(f));
    }
    /** Pochette sur le téléphone ; prise sur le PC la première fois. */
    File keepCover(String id) {
        File f = new File(covers, id + ".jpg");
        if (f.length() > 0) return f;
        if (!pc.online) return null;
        try {
            Net.Res r = Net.fetch(pc.base() + "/api/cover/" + id, "GET", pc.headers(null), null, 6000);
            if (r.code != 200 || r.body.length == 0) return null;
            File tmp = File.createTempFile("pochette", ".tmp", covers);
            try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(r.body); }
            Files.move(tmp.toPath(), f.toPath(), StandardCopyOption.REPLACE_EXISTING);
            return f;
        } catch (Exception e) { return null; }
    }
    void forget(String id) { new File(covers, id + ".jpg").delete(); }

    /** Lecture d'un son qui n'est que sur le PC. */
    void fromPc(Http.Req r, Http.Resp w, String id) throws Exception {
        if (!pc.online) { w.error(502); return; }
        Map<String, String> h = pc.headers(env.device());
        if (r.header("range") != null) h.put("Range", r.header("range"));
        HttpURLConnection c = Net.open(pc.base() + "/api/stream/" + id, "GET", h, 8000);
        int code = c.getResponseCode();
        if (code >= 400) { c.disconnect(); w.error(code == 416 ? 416 : 404); return; }
        Map<String, String> out = new HashMap<>();
        for (String k : new String[]{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"}) if (c.getHeaderField(k) != null) out.put(k, c.getHeaderField(k));
        w.pipe(code, out, c.getInputStream());
    }
    /** ok, gone (le PC ne l'a pas) ou net (PC injoignable). */
    JsonObject playable(String id) {
        if (!pc.online) return J.o("state", "gone", "why", "pc");
        try { return J.parse(Net.get(pc.base() + "/api/playable/" + id, pc.headers(env.device()))); } catch (Exception e) { return J.o("state", "net"); }
    }

    /** Envoie au PC les sons importés sur le téléphone (tout de suite, ou dès que le PC est là). */
    void push() {
        synchronized (this) { if (pushing || !pc.online || env.device() == null) return; pushing = true; }
        Thread t = new Thread(new Runnable() { public void run() {
            try {
                Set<String> ids = new java.util.HashSet<>(env.downloads().keySet());
                for (String id : ids) {
                    JsonObject e = J.obj(env.downloads(), id);
                    if (!is(id) || e == null || !Boolean.TRUE.equals(e.get("topc"))) continue;
                    if (!pc.online) break;
                    send(id, e);
                    e.put("topc", false);
                    env.put(id, e);
                }
            } catch (Exception e) { pf.log("envoi au PC " + e); }
            finally { synchronized (Perso.this) { pushing = false; } }
        } }, "aura-perso");
        t.setDaemon(true);
        t.start();
    }
    private void send(String id, JsonObject e) throws Exception {
        String tok = String.format("%016x", new java.security.SecureRandom().nextLong());
        Map<String, String> h = pc.headers(env.device());
        h.put("Content-Type", "application/octet-stream");
        long at = 0;
        try (InputStream in = pf.openSaved(J.s(e, "ref"))) {
            byte[] b = new byte[STEP];
            while (true) {
                int n = 0, k;
                while (n < b.length && (k = in.read(b, n, b.length - n)) > 0) n += k;
                if (n == 0) break;
                Net.Res r = Net.fetch(pc.base() + "/api/own/part?t=" + tok + "&at=" + at, "POST", h, n == b.length ? b : java.util.Arrays.copyOf(b, n), 15000);
                if (r.code != 200) throw new IOException("HTTP " + r.code);
                at += n;
            }
        }
        JsonObject m = track(id, e);
        m.put("name", "son" + ext(J.s(e, "mime")));
        File c = new File(covers, id + ".jpg");
        if (c.length() > 0) m.put("cover", java.util.Base64.getEncoder().encodeToString(Files.readAllBytes(c.toPath())));
        Net.postJson(pc.base() + "/api/own/done?t=" + tok, J.str(m), pc.headers(env.device()));
    }
}
