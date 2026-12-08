package com.aura.app;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Préchargement du son suivant : il est enregistré en entier dans le cache du téléphone pendant que le son
 * actuel joue, puis lu depuis ce fichier. En 4G faible ou dans un tunnel, l'enchaînement ne coupe plus.
 * Au plus 8 sons (et 160 Mo) gardés ; les plus anciens partent d'abord. Android peut vider ce cache s'il manque de place.
 */
final class Prefetch {
    private static final int MAX_FILES = 8;
    private static final long MAX_BYTES = 160L << 20;
    private static final long MAX_ONE = 40L << 20;               // un son de plus de 40 Mo (mix d'une heure…) n'est pas préchargé
    private static final Set<String> busy = Collections.newSetFromMap(new ConcurrentHashMap<String, Boolean>());
    private static File dir;

    static synchronized void init(File cacheDir) {
        dir = new File(cacheDir, "pre");
        dir.mkdirs();
        File[] fs = dir.listFiles();
        if (fs != null) for (File f : fs) if (f.getName().endsWith(".part")) f.delete();
    }

    /** Fichier complet de ce son, ou null. */
    static File get(String id) {
        if (dir == null) return null;
        for (String ext : new String[]{".m4a", ".webm", ".mp3"}) {
            File f = new File(dir, id + ext);
            if (f.isFile() && f.length() > 0) { f.setLastModified(System.currentTimeMillis()); return f; }
        }
        return null;
    }

    static String mime(File f) {
        String n = f.getName();
        return n.endsWith(".webm") ? "audio/webm" : n.endsWith(".mp3") ? "audio/mpeg" : "audio/mp4";
    }

    /** Télécharge le son en entier (à lancer dans un fil à part). */
    static void fetch(String id) {
        if (dir == null || get(id) != null || !busy.add(id)) return;
        File part = new File(dir, id + ".part");
        try {
            Engine.Streams s = Engine.streams(id);
            if (s.audio == null || (s.audioLen > MAX_ONE)) return;
            String ext = s.audioType != null && s.audioType.contains("webm") ? ".webm" : ".m4a";
            try (InputStream in = new Chunked(s.audio); OutputStream out = new FileOutputStream(part)) {
                byte[] b = new byte[64 * 1024];
                long n = 0;
                for (int k; (k = in.read(b)) > 0; ) {
                    out.write(b, 0, k);
                    if ((n += k) > MAX_ONE) throw new java.io.IOException("trop long");
                }
            }
            if (part.length() > 0 && part.renameTo(new File(dir, id + ext))) trim();
        } catch (Exception e) {
            /* réseau coupé, titre indisponible… : il sera lu normalement */
        } finally {
            part.delete();
            busy.remove(id);
        }
    }

    private static synchronized void trim() {
        File[] fs = dir.listFiles((d, n) -> !n.endsWith(".part"));
        if (fs == null) return;
        Arrays.sort(fs, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));      // plus récents d'abord
        long total = 0;
        for (int i = 0; i < fs.length; i++) {
            total += fs[i].length();
            if (i >= MAX_FILES || total > MAX_BYTES) fs[i].delete();
        }
    }
}
