package com.aura.app;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.util.HashMap;
import java.util.Map;

/**
 * Lit un flux YouTube par morceaux (requêtes « Range » successives) : demandé d'un seul bloc,
 * YouTube bride le débit au rythme de la lecture ; par morceaux, il envoie à pleine vitesse.
 */
final class Chunked extends InputStream {
    private static final long CHUNK = 1 << 20;   // 1 Mo
    private final String url;
    private long pos, total = -1;
    private InputStream cur;
    private HttpURLConnection conn;

    Chunked(String url) throws IOException {
        this.url = url;
        next();
    }

    long length() { return total; }

    private void next() throws IOException {
        close();
        if (total >= 0 && pos >= total) return;
        Map<String, String> h = new HashMap<>();
        h.put("Range", "bytes=" + pos + "-" + (pos + CHUNK - 1));
        IOException last = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            try {
                conn = Net.open(url, "GET", h, 15000);
                int code = conn.getResponseCode();
                if (code == 200) {                // le serveur ignore Range : tout le fichier d'un coup
                    total = conn.getContentLengthLong();
                    cur = conn.getInputStream();
                    pos = 0;
                    return;
                }
                if (code != 206) throw new IOException("HTTP " + code);
                String cr = conn.getHeaderField("Content-Range");       // bytes a-b/total
                if (cr != null && cr.contains("/")) total = Long.parseLong(cr.substring(cr.indexOf('/') + 1).trim());
                cur = conn.getInputStream();
                return;
            } catch (IOException e) {
                last = e;
                close();
            }
        }
        throw last;
    }

    @Override
    public int read() throws IOException {
        byte[] b = new byte[1];
        int n = read(b, 0, 1);
        return n <= 0 ? -1 : b[0] & 0xff;
    }

    @Override
    public int read(byte[] b, int off, int len) throws IOException {
        while (true) {
            if (cur == null) return -1;
            int n = cur.read(b, off, len);
            if (n > 0) { pos += n; return n; }
            if (total >= 0 && pos >= total) { close(); return -1; }
            next();
        }
    }

    @Override
    public void close() {
        try { if (cur != null) cur.close(); } catch (IOException ignored) {}
        if (conn != null) conn.disconnect();
        cur = null;
        conn = null;
    }
}
