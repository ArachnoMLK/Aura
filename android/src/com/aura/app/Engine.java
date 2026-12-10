package com.aura.app;

import com.grack.nanojson.JsonArray;

import org.schabi.newpipe.extractor.InfoItem;
import org.schabi.newpipe.extractor.MediaFormat;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.ServiceList;
import org.schabi.newpipe.extractor.downloader.Downloader;
import org.schabi.newpipe.extractor.downloader.Request;
import org.schabi.newpipe.extractor.downloader.Response;
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException;
import org.schabi.newpipe.extractor.localization.ContentCountry;
import org.schabi.newpipe.extractor.localization.Localization;
import org.schabi.newpipe.extractor.playlist.PlaylistInfo;
import org.schabi.newpipe.extractor.search.SearchExtractor;
import org.schabi.newpipe.extractor.services.soundcloud.SoundcloudParsingHelper;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.DeliveryMethod;
import org.schabi.newpipe.extractor.stream.StreamInfo;
import org.schabi.newpipe.extractor.stream.StreamInfoItem;
import org.schabi.newpipe.extractor.stream.VideoStream;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Extraction des flux YouTube (audio, vidéo) via NewPipeExtractor — l'équivalent de yt-dlp, en Java. */
public final class Engine {
    private Engine() {}

    private static boolean inited;

    public static synchronized void init() {
        if (inited) return;
        NewPipe.init(new Dl(), new Localization("fr", "FR"), new ContentCountry("FR"));
        inited = true;
    }

    /** « Téléchargeur » HTTP demandé par NewPipe. */
    static final class Dl extends Downloader {
        @Override
        public Response execute(Request req) throws IOException, ReCaptchaException {
            HttpURLConnection c = (HttpURLConnection) new URL(req.url()).openConnection();
            c.setRequestMethod(req.httpMethod());
            c.setConnectTimeout(15000);
            c.setReadTimeout(25000);
            c.setRequestProperty("User-Agent", Net.UA);
            for (Map.Entry<String, List<String>> h : req.headers().entrySet())
                for (String v : h.getValue()) c.addRequestProperty(h.getKey(), v);
            byte[] body = req.dataToSend();
            if (body != null) {
                c.setDoOutput(true);
                OutputStream os = c.getOutputStream();
                os.write(body);
                os.close();
            }
            int code = c.getResponseCode();
            if (code == 429) throw new ReCaptchaException("reCaptcha", req.url());
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            String text = new String(Net.readAll(in), StandardCharsets.UTF_8);
            return new Response(code, c.getResponseMessage(), c.getHeaderFields(), text, c.getURL().toString());
        }
    }

    public static final class Streams {
        public String audio, audioType, m4a, video, local;
        public long audioLen;
        public int kbps; public String codec;
        long expires;
    }

    private static final Map<String, Streams> cache = new ConcurrentHashMap<>();

    public static void forget(String id) { cache.remove(id); }

    /** Titres que le réseau du moment filtre (mode restreint YouTube imposé par l'opérateur) : id -> heure du constat. */
    private static final Map<String, Long> filtered = new ConcurrentHashMap<>();

    /** Après un « vidéo indisponible » : YouTube refuse-t-il ce titre à cause du réseau (filtrage) et non parce qu'il n'existe plus ?
        On redemande avec un autre client, qui donne la vraie raison (« l'administrateur réseau a limité l'accès »). */
    public static boolean networkFiltered(String id) {
        Long at = filtered.get(id);
        if (at != null && System.currentTimeMillis() - at < 2 * 60000) return true;
        try {
            String body = "{\"context\":{\"client\":{\"clientName\":\"ANDROID\",\"clientVersion\":\"20.10.38\",\"hl\":\"en\",\"gl\":\"FR\","
                    + "\"androidSdkVersion\":30,\"osName\":\"Android\",\"osVersion\":\"11\"}},\"videoId\":\"" + id + "\",\"contentCheckOk\":true,\"racyCheckOk\":true}";
            Map<String, String> h = new java.util.HashMap<>();
            h.put("Content-Type", "application/json");
            h.put("User-Agent", "com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip");
            h.put("X-YouTube-Client-Name", "3");
            h.put("X-YouTube-Client-Version", "20.10.38");
            Net.Res r = Net.fetch("https://youtubei.googleapis.com/youtubei/v1/player?prettyPrint=false", "POST", h, body.getBytes(StandardCharsets.UTF_8), 8000);
            String t = r.text().toLowerCase(java.util.Locale.ROOT);
            int i = t.indexOf("\"playabilitystatus\"");
            String ps = i < 0 ? "" : t.substring(i, Math.min(t.length(), i + 600));
            boolean f = ps.contains("network administrator") || ps.contains("administrateur r") || ps.contains("restricted mode") || ps.contains("mode restreint");
            if (f) filtered.put(id, System.currentTimeMillis()); else filtered.remove(id);
            return f;
        } catch (Exception e) { return false; }
    }

    public static Streams streams(String id) throws Exception {
        Streams s = cache.get(id);
        if (s != null && s.expires > System.currentTimeMillis()) return s;
        synchronized (("aura:" + id).intern()) {      // préparation et lecture du même titre : une seule demande à YouTube
            s = cache.get(id);
            return s != null && s.expires > System.currentTimeMillis() ? s : extract(id);
        }
    }

    private static Streams extract(String id) throws Exception {
        init();
        StreamInfo info = StreamInfo.getInfo(ServiceList.YouTube, "https://www.youtube.com/watch?v=" + id);
        AudioStream best = null, bestM4a = null;
        for (AudioStream a : info.getAudioStreams()) {
            if (a.getDeliveryMethod() != DeliveryMethod.PROGRESSIVE_HTTP) continue;
            if (best == null || a.getAverageBitrate() > best.getAverageBitrate()) best = a;
            if (a.getFormat() == MediaFormat.M4A && (bestM4a == null || a.getAverageBitrate() > bestM4a.getAverageBitrate())) bestM4a = a;
        }
        VideoStream vbest = null;
        for (VideoStream v : info.getVideoOnlyStreams()) {
            if (v.getDeliveryMethod() != DeliveryMethod.PROGRESSIVE_HTTP || v.getFormat() != MediaFormat.MPEG_4) continue;
            String codec = v.getCodec() == null ? "" : v.getCodec();
            if (!codec.startsWith("avc1") || v.getHeight() > 1080) continue;
            if (vbest == null || v.getHeight() > vbest.getHeight()) vbest = v;
        }
        Streams s = new Streams();
        if (best != null) {
            s.audio = best.getContent();
            s.audioType = best.getFormat() != null ? best.getFormat().getMimeType() : "audio/mp4";
            s.kbps = Math.max(0, best.getAverageBitrate() > 0 ? best.getAverageBitrate() : best.getBitrate()) / 1000;
            if (s.kbps <= 0) { int it = best.getItag(); s.kbps = it == 251 ? 160 : it == 250 ? 70 : it == 249 ? 50 : it == 140 ? 128 : it == 139 ? 48 : 0; }   // débit absent : celui du format YouTube
            s.codec = best.getFormat() == MediaFormat.M4A ? "aac" : best.getFormat() == MediaFormat.WEBMA_OPUS || best.getFormat() == MediaFormat.OPUS ? "opus" : best.getFormat() != null ? best.getFormat().getSuffix() : "";
        }
        if (bestM4a != null) s.m4a = bestM4a.getContent();
        if (vbest != null) s.video = vbest.getContent();
        s.expires = System.currentTimeMillis() + 3 * 3600 * 1000L;
        if (s.audio != null) cache.put(id, s);        // réponse incomplète : on redemandera
        return s;
    }

    /** Recherche de secours (si YouTube Music ne répond pas). */
    public static JsonArray search(String q, int n) throws Exception {
        init();
        SearchExtractor se = ServiceList.YouTube.getSearchExtractor(q, Collections.singletonList("music_songs"), "");
        se.fetchPage();
        JsonArray out = new JsonArray();
        for (InfoItem it : se.getInitialPage().getItems()) {
            if (!(it instanceof StreamInfoItem)) continue;
            StreamInfoItem s = (StreamInfoItem) it;
            String id = idOf(s.getUrl());
            if (id == null) continue;
            out.add(YtMusic.track(id, s.getName(), new ArrayList<String[]>(), s.getUploaderName(), null, null, (int) s.getDuration(),
                    s.getThumbnails().isEmpty() ? null : s.getThumbnails().get(s.getThumbnails().size() - 1).getUrl(), "ATV"));
            if (out.size() >= n) break;
        }
        return out;
    }

    /** Radio de secours : mix YouTube. */
    public static JsonArray mix(String id) throws Exception {
        init();
        PlaylistInfo mix = PlaylistInfo.getInfo(ServiceList.YouTube, "https://www.youtube.com/watch?v=" + id + "&list=RD" + id);
        JsonArray out = new JsonArray();
        for (StreamInfoItem s : mix.getRelatedItems()) {
            String vid = idOf(s.getUrl());
            if (vid == null || vid.equals(id)) continue;
            out.add(YtMusic.track(vid, s.getName(), new ArrayList<String[]>(), s.getUploaderName(), null, null, (int) s.getDuration(), null, null));
        }
        return out;
    }

    // ------------------------------------------------------------------ autres sources
    // « sc_<n°> » / « sp_<lien base64> » = SoundCloud ; « rs_<adresse base64> » = épisode de podcast (MP3 direct).
    public static File cacheDir;

    public static boolean isExt(String id) { return id.startsWith("sc_") || id.startsWith("sp_") || id.startsWith("rs_"); }

    static String b64dec(String s) { return new String(Base64.getUrlDecoder().decode(s), StandardCharsets.UTF_8); }

    static String b64enc(String s) { return Base64.getUrlEncoder().withoutPadding().encodeToString(s.getBytes(StandardCharsets.UTF_8)); }

    static String mimeOf(String url) {
        String u = url.toLowerCase(java.util.Locale.ROOT);
        int q = u.indexOf('?');
        if (q > 0) u = u.substring(0, q);
        if (u.endsWith(".m4a") || u.endsWith(".mp4") || u.endsWith(".aac")) return "audio/mp4";
        if (u.endsWith(".ogg") || u.endsWith(".opus")) return "audio/ogg";
        return "audio/mpeg";
    }

    public static Streams extStreams(String id) throws Exception {
        Streams s = cache.get(id);
        if (s != null && s.expires > System.currentTimeMillis() && (s.local == null || new File(s.local).exists())) return s;
        s = new Streams();
        if (id.startsWith("rs_")) {
            s.audio = b64dec(id.substring(3));
            s.audioType = mimeOf(s.audio);
            s.expires = System.currentTimeMillis() + 24 * 3600 * 1000L;
            cache.put(id, s);
            return s;
        }
        File f = new File(cacheDir, id.replaceAll("[^A-Za-z0-9_-]", "") + ".mp3");
        if (f.exists() && f.length() > 10000) {
            s.local = f.getAbsolutePath(); s.audioType = "audio/mpeg"; s.expires = Long.MAX_VALUE;
            cache.put(id, s);
            return s;
        }
        init();
        String url;
        if (id.startsWith("sp_")) url = "https://soundcloud.com/" + b64dec(id.substring(3));
        else {      // n° de piste -> lien public (API SoundCloud)
            String j = Net.get("https://api-v2.soundcloud.com/tracks/" + id.substring(3) + "?client_id=" + SoundcloudParsingHelper.clientId(), null);
            url = J.s(J.parse(j), "permalink_url");
        }
        StreamInfo info = StreamInfo.getInfo(ServiceList.SoundCloud, url);
        AudioStream prog = null, hlsMp3 = null;
        for (AudioStream a : info.getAudioStreams()) {
            if (a.getDeliveryMethod() == DeliveryMethod.PROGRESSIVE_HTTP && prog == null) prog = a;
            if (a.getDeliveryMethod() == DeliveryMethod.HLS && a.getFormat() == MediaFormat.MP3 && hlsMp3 == null) hlsMp3 = a;
        }
        if (prog != null) {
            s.audio = prog.getContent();
            s.audioType = prog.getFormat() != null ? prog.getFormat().getMimeType() : "audio/mpeg";
            s.expires = System.currentTimeMillis() + 10 * 60 * 1000L;
        } else if (hlsMp3 != null) {      // flux découpé : on assemble les morceaux MP3 dans un fichier
            cacheDir.mkdirs();
            File tmp = new File(cacheDir, f.getName() + ".part");
            String m3u = Net.get(hlsMp3.getContent(), null);
            URL base = new URL(hlsMp3.getContent());
            try (OutputStream out = new java.io.FileOutputStream(tmp)) {
                for (String line : m3u.split("\n")) {
                    line = line.trim();
                    if (line.isEmpty() || line.startsWith("#")) continue;
                    HttpURLConnection c = Net.open(new URL(base, line).toString(), "GET", null, 15000);
                    try (InputStream in = c.getInputStream()) {
                        byte[] buf = new byte[65536]; int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    } finally { c.disconnect(); }
                }
            }
            f.delete();
            if (!tmp.renameTo(f)) throw new IOException("cache SoundCloud");
            s.local = f.getAbsolutePath(); s.audioType = "audio/mpeg"; s.expires = Long.MAX_VALUE;
        } else throw new IOException("aucun flux SoundCloud lisible");
        cache.put(id, s);
        return s;
    }

    /** Recherche SoundCloud (titres absents de YouTube Music). */
    public static JsonArray scSearch(String q, int n) throws Exception {
        init();
        SearchExtractor se = ServiceList.SoundCloud.getSearchExtractor(q, Collections.singletonList("tracks"), "");
        se.fetchPage();
        JsonArray out = new JsonArray();
        for (InfoItem it : se.getInitialPage().getItems()) {
            if (!(it instanceof StreamInfoItem)) continue;
            StreamInfoItem s = (StreamInfoItem) it;
            String u = s.getUrl();
            int k = u == null ? -1 : u.indexOf("soundcloud.com/");
            if (k < 0) continue;
            long d = s.getDuration();
            if ((d >= 29 && d <= 31) || d > 20 * 60) continue;     // extraits de 30 s / mix d'1 h
            String title = s.getName(), artist = s.getUploaderName();
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("^(.{1,40}?)\\s+[-–—]\\s+(.+)$").matcher(title == null ? "" : title);
            if (m.matches()) { artist = m.group(1).trim(); title = m.group(2).trim(); }
            String th = s.getThumbnails().isEmpty() ? null : s.getThumbnails().get(s.getThumbnails().size() - 1).getUrl();
            com.grack.nanojson.JsonObject t = J.o("id", "sp_" + b64enc(u.substring(k + 15).split("[?#]")[0]), "title", title, "artist", artist,
                    "duration", (int) d, "thumb", th, "channel", s.getUploaderName(), "src", "sc", "sq", true);
            out.add(t);
            if (out.size() >= n) break;
        }
        return out;
    }

    static String idOf(String url) {
        if (url == null) return null;
        int i = url.indexOf("v=");
        if (i < 0) return null;
        String id = url.substring(i + 2);
        int j = id.indexOf('&');
        return j > 0 ? id.substring(0, j) : id;
    }
}
