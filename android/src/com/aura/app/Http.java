package com.aura.app;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Serveur HTTP minimal, uniquement sur 127.0.0.1 (l'interface tourne dans la WebView de l'appli). */
public final class Http {
    public interface Handler { void handle(Req r, Resp w) throws Exception; }

    public static final class Req {
        public String method, path, query = "";
        public final Map<String, String> q = new HashMap<>(), h = new HashMap<>();
        public byte[] body = new byte[0];

        public String param(String k) { return q.get(k); }
        public String header(String k) { return h.get(k.toLowerCase()); }
        public String bodyText() { return new String(body, StandardCharsets.UTF_8); }

        public String cookie(String name) {
            String c = header("cookie");
            if (c == null) return null;
            for (String part : c.split(";")) {
                String p = part.trim();
                int i = p.indexOf('=');
                if (i > 0 && p.substring(0, i).equals(name)) return p.substring(i + 1);
            }
            return null;
        }
    }

    public static final class Resp {
        final OutputStream os;
        public boolean sent;

        Resp(OutputStream os) { this.os = os; }

        public void head(int code, Map<String, String> headers) throws IOException {
            StringBuilder b = new StringBuilder("HTTP/1.1 ").append(code).append(' ').append(reason(code)).append("\r\n");
            Map<String, String> hs = new LinkedHashMap<>();
            hs.put("Connection", "close");
            hs.put("Cache-Control", "no-store");
            if (headers != null) hs.putAll(headers);
            for (Map.Entry<String, String> e : hs.entrySet()) if (e.getValue() != null) b.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
            b.append("\r\n");
            os.write(b.toString().getBytes(StandardCharsets.UTF_8));
            sent = true;
        }

        public void send(int code, String type, byte[] body) throws IOException {
            Map<String, String> h = new HashMap<>();
            h.put("Content-Type", type);
            h.put("Content-Length", String.valueOf(body.length));
            head(code, h);
            os.write(body);
            os.flush();
        }

        public void json(Object o) throws IOException { send(200, "application/json; charset=utf-8", J.str(o).getBytes(StandardCharsets.UTF_8)); }

        public void json(int code, Object o) throws IOException { send(code, "application/json; charset=utf-8", J.str(o).getBytes(StandardCharsets.UTF_8)); }

        public void error(int code) throws IOException { send(code, "text/plain", reason(code).getBytes(StandardCharsets.UTF_8)); }

        public void pipe(int code, Map<String, String> headers, InputStream in) throws IOException {
            head(code, headers);
            byte[] buf = new byte[65536];
            int n;
            try {
                while ((n = in.read(buf)) > 0) { os.write(buf, 0, n); os.flush(); }
                os.flush();
            } finally {
                try { in.close(); } catch (Exception ignored) {}
            }
        }

        public OutputStream raw() { return os; }

        static String reason(int c) {
            switch (c) {
                case 200: return "OK";
                case 206: return "Partial Content";
                case 302: return "Found";
                case 400: return "Bad Request";
                case 401: return "Unauthorized";
                case 403: return "Forbidden";
                case 404: return "Not Found";
                case 409: return "Conflict";
                case 416: return "Range Not Satisfiable";
                case 502: return "Bad Gateway";
                case 503: return "Service Unavailable";
                default: return "Status";
            }
        }
    }

    private ServerSocket ss;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Handler handler;

    public Http(Handler handler) { this.handler = handler; }

    /** Démarre le serveur ; port 0 = port libre choisi par le système. */
    public int start(int port) throws IOException { return start(port, "127.0.0.1"); }

    /** bind = "0.0.0.0" : joignable depuis le Wi-Fi (seulement pour le son envoyé aux Chromecast). */
    public int start(int port, String bind) throws IOException {
        ss = new ServerSocket(port, 50, InetAddress.getByName(bind));
        Thread t = new Thread(new Runnable() {
            public void run() {
                while (!ss.isClosed()) {
                    try {
                        final Socket s = ss.accept();
                        pool.execute(new Runnable() { public void run() { serve(s); } });
                    } catch (IOException e) { if (ss.isClosed()) return; }
                }
            }
        }, "aura-http");
        t.setDaemon(true);
        t.start();
        return ss.getLocalPort();
    }

    public void stop() { try { ss.close(); } catch (Exception ignored) {} pool.shutdownNow(); }

    private void serve(Socket s) {
        try {
            s.setSoTimeout(60000);
            s.setTcpNoDelay(true);
            InputStream in = new BufferedInputStream(s.getInputStream());
            Req r = new Req();
            String line = readLine(in);
            if (line == null || line.isEmpty()) { s.close(); return; }
            String[] p = line.split(" ");
            if (p.length < 2) { s.close(); return; }
            r.method = p[0];
            String target = p[1];
            int qi = target.indexOf('?');
            r.path = URLDecoder.decode(qi >= 0 ? target.substring(0, qi) : target, "UTF-8");
            if (qi >= 0) {
                r.query = target.substring(qi + 1);
                for (String kv : r.query.split("&")) {
                    int e = kv.indexOf('=');
                    try {
                        if (e > 0) r.q.put(URLDecoder.decode(kv.substring(0, e), "UTF-8"), URLDecoder.decode(kv.substring(e + 1), "UTF-8"));
                        else if (!kv.isEmpty()) r.q.put(URLDecoder.decode(kv, "UTF-8"), "");
                    } catch (Exception ignored) {}
                }
            }
            String h;
            while ((h = readLine(in)) != null && !h.isEmpty()) {
                int c = h.indexOf(':');
                if (c > 0) r.h.put(h.substring(0, c).trim().toLowerCase(), h.substring(c + 1).trim());
            }
            String cl = r.h.get("content-length");
            if (cl != null) {
                int len = Integer.parseInt(cl.trim());
                byte[] b = new byte[len];
                int off = 0;
                while (off < len) { int n = in.read(b, off, len - off); if (n < 0) break; off += n; }
                r.body = b;
            }
            Resp w = new Resp(s.getOutputStream());
            try {
                handler.handle(r, w);
                if (!w.sent) w.error(404);
            } catch (Exception e) {
                if (!w.sent) try { w.error(500); } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {
        } finally {
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) >= 0) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 16384) break;
        }
        if (c < 0 && b.size() == 0) return null;
        return new String(b.toByteArray(), StandardCharsets.UTF_8);
    }
}
