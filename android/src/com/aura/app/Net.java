package com.aura.app;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/** Requêtes HTTP simples (HttpURLConnection, aucune dépendance). */
public final class Net {
    private Net() {}

    public static final String UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0";

    public static HttpURLConnection open(String url, String method, Map<String, String> headers, int timeoutMs) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(timeoutMs);
        c.setReadTimeout(Math.max(timeoutMs, 20000));
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", UA);
        if (headers != null) for (Map.Entry<String, String> h : headers.entrySet()) if (h.getValue() != null) c.setRequestProperty(h.getKey(), h.getValue());
        return c;
    }

    public static byte[] readAll(InputStream in) throws IOException {
        if (in == null) return new byte[0];
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[32768];
        int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        in.close();
        return b.toByteArray();
    }

    public static class Res {
        public int code;
        public byte[] body;
        public String type;
        public String text() { return new String(body, StandardCharsets.UTF_8); }
    }

    public static Res fetch(String url, String method, Map<String, String> headers, byte[] body, int timeoutMs) throws IOException {
        HttpURLConnection c = open(url, method, headers, timeoutMs);
        if (body != null) {
            c.setDoOutput(true);
            OutputStream os = c.getOutputStream();
            os.write(body);
            os.close();
        }
        Res r = new Res();
        r.code = c.getResponseCode();
        r.type = c.getContentType();
        r.body = readAll(r.code >= 400 ? c.getErrorStream() : c.getInputStream());
        c.disconnect();
        return r;
    }

    public static String get(String url, Map<String, String> headers) throws IOException {
        Res r = fetch(url, "GET", headers, null, 15000);
        if (r.code >= 400) throw new IOException("HTTP " + r.code + " " + url);
        return r.text();
    }

    public static String postJson(String url, String json, Map<String, String> headers) throws IOException {
        java.util.HashMap<String, String> h = new java.util.HashMap<>();
        if (headers != null) h.putAll(headers);
        h.put("Content-Type", "application/json");
        Res r = fetch(url, "POST", h, json.getBytes(StandardCharsets.UTF_8), 15000);
        if (r.code >= 400) throw new IOException("HTTP " + r.code + " " + url);
        return r.text();
    }
}
