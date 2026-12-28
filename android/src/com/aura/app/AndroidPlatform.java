package com.aura.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Log;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Accès Android : fichiers de l'interface (assets), dossier Musique/Aura, nom de l'appareil. */
final class AndroidPlatform implements Platform {
    private final Context ctx;

    AndroidPlatform(Context ctx) { this.ctx = ctx.getApplicationContext(); }

    private android.net.wifi.WifiManager.MulticastLock mlock;
    @Override public synchronized void multicast(boolean on) {
        try {
            if (mlock == null) {
                android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) ctx.getSystemService(Context.WIFI_SERVICE);
                if (wm == null) return;
                mlock = wm.createMulticastLock("aura:cast");
                mlock.setReferenceCounted(false);
            }
            if (on) mlock.acquire(); else mlock.release();
        } catch (Exception e) { log("multicast " + e); }
    }

    @Override public File dataDir() { return new File(ctx.getFilesDir(), "aura"); }

    @Override public InputStream openAsset(String path) throws IOException { return ctx.getAssets().open("www/" + path); }

    @Override
    public String saveAudio(String fileName, String title, String artist, String mime, InputStream in, long len, Progress p) throws IOException {
        ContentResolver cr = ctx.getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.Audio.Media.DISPLAY_NAME, fileName);
        v.put(MediaStore.Audio.Media.MIME_TYPE, mime);
        v.put(MediaStore.Audio.Media.RELATIVE_PATH, Environment.DIRECTORY_MUSIC + "/Aura");
        v.put(MediaStore.Audio.Media.TITLE, title);
        v.put(MediaStore.Audio.Media.ARTIST, artist);
        v.put(MediaStore.Audio.Media.IS_MUSIC, 1);
        v.put(MediaStore.Audio.Media.IS_PENDING, 1);
        Uri uri = cr.insert(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
        if (uri == null) throw new IOException("MediaStore refuse le fichier");
        try (OutputStream out = cr.openOutputStream(uri)) {
            if (out == null) throw new IOException("écriture impossible");
            byte[] buf = new byte[65536];
            long done = 0;
            int n;
            while ((n = in.read(buf)) > 0) { out.write(buf, 0, n); done += n; p.on(done, len); }
        } catch (IOException e) {
            cr.delete(uri, null, null);
            throw e;
        } finally { in.close(); }
        v.clear();
        v.put(MediaStore.Audio.Media.IS_PENDING, 0);
        cr.update(uri, v, null, null);
        return uri.toString();
    }

    @Override public File extractAudio(File src, double[] dur) throws IOException {
        android.media.MediaExtractor ex = new android.media.MediaExtractor();
        android.media.MediaMuxer mx = null;
        File out = null;
        boolean ok = false;
        try {
            try { ex.setDataSource(src.getAbsolutePath()); } catch (IOException e) { throw new IOException("illisible"); }
            android.media.MediaFormat f = null;
            for (int i = 0; i < ex.getTrackCount() && f == null; i++) {
                android.media.MediaFormat x = ex.getTrackFormat(i);
                String m = x.getString(android.media.MediaFormat.KEY_MIME);
                if (m != null && m.startsWith("audio/")) { f = x; ex.selectTrack(i); }
            }
            if (f == null) throw new IOException(ex.getTrackCount() > 0 ? "muet" : "illisible");
            String m = f.getString(android.media.MediaFormat.KEY_MIME);
            if (f.containsKey(android.media.MediaFormat.KEY_DURATION)) dur[0] = f.getLong(android.media.MediaFormat.KEY_DURATION) / 1e6;
            boolean mp3 = "audio/mpeg".equals(m), web = "audio/opus".equals(m) || "audio/vorbis".equals(m);
            if (!mp3 && !web && !"audio/mp4a-latm".equals(m)) { log("son non pris en charge : " + m); throw new IOException("illisible"); }
            out = new File(src.getParentFile(), src.getName() + (mp3 ? ".mp3" : web ? ".webm" : ".m4a"));
            java.nio.ByteBuffer buf = java.nio.ByteBuffer.allocateDirect(1 << 20);
            java.io.FileOutputStream raw = mp3 ? new java.io.FileOutputStream(out) : null;
            try {
                int track = 0;
                if (!mp3) {
                    mx = new android.media.MediaMuxer(out.getAbsolutePath(), web ? android.media.MediaMuxer.OutputFormat.MUXER_OUTPUT_WEBM : android.media.MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
                    track = mx.addTrack(f);
                    mx.start();
                }
                android.media.MediaCodec.BufferInfo bi = new android.media.MediaCodec.BufferInfo();
                long first = -1, n = 0;
                int k;
                while ((k = ex.readSampleData(buf, 0)) >= 0) {
                    if (first < 0) first = ex.getSampleTime();
                    buf.position(0); buf.limit(k);
                    if (mp3) raw.getChannel().write(buf);
                    else { bi.set(0, k, Math.max(0, ex.getSampleTime() - first), android.media.MediaCodec.BUFFER_FLAG_KEY_FRAME); mx.writeSampleData(track, buf, bi); }
                    n++;
                    buf.clear();
                    ex.advance();
                }
                if (n == 0) throw new IOException("muet");
                if (mx != null) mx.stop();
            } finally { if (raw != null) raw.close(); }
            ok = true;
            return out;
        } catch (RuntimeException e) {
            log("extraction du son " + e);
            throw new IOException("illisible");
        } finally {
            ex.release();
            if (mx != null) try { mx.release(); } catch (Exception ignored) {}
            if (!ok && out != null) out.delete();
        }
    }

    @Override public InputStream openSaved(String ref) throws IOException {
        if (ref.startsWith("/")) return new java.io.FileInputStream(ref);        // fichier envoyé par câble / cache
        InputStream in = ctx.getContentResolver().openInputStream(Uri.parse(ref));
        if (in == null) throw new IOException("fichier introuvable");
        return in;
    }

    @Override public void deleteSaved(String ref) {
        if (ref.startsWith("/")) { new File(ref).delete(); return; }
        ctx.getContentResolver().delete(Uri.parse(ref), null, null);
    }

    @Override public long savedSize(String ref) {
        if (ref.startsWith("/")) { File f = new File(ref); return f.isFile() ? f.length() : -1; }
        try (ParcelFileDescriptor fd = ctx.getContentResolver().openFileDescriptor(Uri.parse(ref), "r")) {
            return fd == null ? -1 : fd.getStatSize();
        } catch (Exception e) { return -1; }
    }

    @Override public String deviceName() {
        String n = null;
        try { n = Settings.Global.getString(ctx.getContentResolver(), Settings.Global.DEVICE_NAME); } catch (Exception ignored) {}
        if (n == null || n.trim().length() < 2 || n.trim().matches("[.\u2026\u00b7\\s]+")) n = Build.MANUFACTURER.substring(0, 1).toUpperCase() + Build.MANUFACTURER.substring(1) + " " + Build.MODEL;
        return n;
    }

    @Override public int versionCode() {
        try { return (int) ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).getLongVersionCode(); } catch (Exception e) { return 0; }
    }

    @Override public File cacheDir() { return ctx.getCacheDir(); }

    @Override public void installApk(File apk) throws Exception {
        PackageInstaller pi = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        sp.setAppPackageName(ctx.getPackageName());
        int sid = pi.createSession(sp);
        try (PackageInstaller.Session s = pi.openSession(sid)) {
            try (OutputStream out = s.openWrite("aura.apk", 0, apk.length()); InputStream in = new FileInputStream(apk)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                s.fsync(out);
            }
            Intent i = new Intent(ctx, InstallReceiver.class);
            PendingIntent p = PendingIntent.getBroadcast(ctx, sid, i, PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            s.commit(p.getIntentSender());
        }
    }

    @Override public void downloads(boolean active, int done, int total, String label) { DownloadService.update(ctx, active, done, total, label); }

    @Override public File usbDir() {
        File d = ctx.getExternalFilesDir(null);
        if (d == null) return null;
        File u = new File(d, "usb");
        //noinspection ResultOfMethodCallIgnored
        u.mkdirs();
        return u;
    }

    @Override public boolean unmetered() {
        android.net.ConnectivityManager cm = (android.net.ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        android.net.NetworkCapabilities nc = cm.getNetworkCapabilities(cm.getActiveNetwork());
        return nc != null && nc.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
    }

    @Override public void log(String msg) { Log.i("Aura", msg); }
}
