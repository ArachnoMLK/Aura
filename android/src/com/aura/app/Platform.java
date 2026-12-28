package com.aura.app;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;

/** Ce qui change entre le téléphone (Android) et le banc d'essai sur PC. */
public interface Platform {
    File dataDir();

    /** Fichiers de l'interface (index.html, style.css, app.js…). */
    InputStream openAsset(String path) throws IOException;

    interface Progress { void on(long done, long total); }

    /** Enregistre un morceau téléchargé (dossier Musique/Aura). Renvoie un identifiant (URI ou chemin). */
    String saveAudio(String fileName, String title, String artist, String mime, InputStream in, long len, Progress p) throws IOException;

    /** Garde seulement le son d'une vidéo (ou d'un fichier que la page ne sait pas lire), sans le réencoder. dur[0] : durée en secondes. */
    File extractAudio(File src, double[] dur) throws IOException;

    InputStream openSaved(String ref) throws IOException;

    long savedSize(String ref);

    void deleteSaved(String ref);

    String deviceName();

    /** Numéro de version de l'appli installée (0 sur le banc d'essai). */
    int versionCode();

    File cacheDir();

    /** Lance l'installateur Android sur l'APK téléchargé (l'utilisateur confirme). */
    void installApk(File apk) throws Exception;

    /** File de téléchargements en cours (garde l'appli éveillée, notification de progression). */
    void downloads(boolean active, int done, int total, String label);

    /** Dossier où le PC dépose les titres envoyés par câble USB. */
    File usbDir();

    /** Connexion sans compteur (Wi-Fi) : pour les playlists « toujours hors ligne ». */
    boolean unmetered();

    void log(String msg);

    /** Autorise (ou non) la réception mDNS du Wi-Fi, pour trouver les Chromecast. */
    void multicast(boolean on);
}
