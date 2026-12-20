package com.aura.app;

import android.content.Context;

import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Garde la trace des plantages de l'appli (fichier crash.txt, 16 Ko max) pour « Signaler un problème ». */
final class CrashLog {
    private static boolean installed;

    static synchronized void install(Context ctx) {
        if (installed) return;
        installed = true;
        final Context app = ctx.getApplicationContext();
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try {
                StringWriter sw = new StringWriter();
                e.printStackTrace(new PrintWriter(sw));
                String st = sw.toString();
                if (st.length() > 3000) st = st.substring(0, 3000) + "\n…";
                String line = "[" + new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.FRANCE).format(new Date())
                        + "] fil " + t.getName() + " (version " + BuildConfigCode.get(app) + ")\n" + st + "\n";
                append(app, line);
            } catch (Throwable ignored) { }
            if (prev != null) prev.uncaughtException(t, e);
        });
    }

    private static File file(Context c) { return new File(c.getFilesDir(), "crash.txt"); }

    private static synchronized void append(Context c, String s) throws Exception {
        String old = read(c);
        String all = old + s;
        if (all.length() > 16000) all = all.substring(all.length() - 16000);
        try (FileOutputStream o = new FileOutputStream(file(c))) { o.write(all.getBytes(StandardCharsets.UTF_8)); }
    }

    static String read(Context c) {
        try {
            File f = file(c);
            return f.exists() ? new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8) : "";
        } catch (Throwable e) { return ""; }
    }

    static void clear(Context c) { file(c).delete(); }

    /** Numéro de version de l'appli installée. */
    static final class BuildConfigCode {
        static String get(Context c) {
            try { return GitHub.vName(c.getPackageManager().getPackageInfo(c.getPackageName(), 0).getLongVersionCode()); }
            catch (Throwable e) { return "?"; }
        }
    }
}
