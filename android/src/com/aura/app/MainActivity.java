package com.aura.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Fenêtre principale : l'interface Aura (HTML/CSS/JS) servie par le moteur local du téléphone. */
public class MainActivity extends Activity {
    static Http http;
    static Api api;
    static int port;
    static WebView web;
    static volatile String pendingJs;      // à exécuter dès que l'interface est chargée (réveil, Android Auto)
    private static final Handler main = new Handler(Looper.getMainLooper());

    /** Démarre le moteur local s'il ne tourne pas (l'appli, ou le réveil quand elle est fermée). */
    static synchronized void boot(android.content.Context c) {
        if (http != null) return;
        try {
            api = new Api(new AndroidPlatform(c));
            Http s = new Http(api);
            // port FIXE : la mémoire de la page (identifiant, réglages) est liée à l'adresse ;
            // un port différent à chaque lancement faisait tout oublier (doublons d'appareils, profil redemandé)
            for (int p = 17533; p < 17543 && port == 0; p++) { try { port = s.start(p); } catch (java.io.IOException busy) { } }
            if (port == 0) port = s.start(0);
            http = s;
        } catch (Exception e) { throw new RuntimeException(e); }
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        CrashLog.install(getApplicationContext());
        Window win = getWindow();
        win.setStatusBarColor(Color.rgb(6, 6, 8));
        win.setNavigationBarColor(Color.rgb(6, 6, 8));
        win.getDecorView().setBackgroundColor(Color.rgb(6, 6, 8));

        boot(this);

        // portrait par défaut ; l'interface autorise la rotation quand un deuxième appareil est connecté (mode paysage)
        if (!phone()) setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_USER);

        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(6, 6, 8));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebView.setWebContentsDebuggingEnabled(true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " AuraApp/1.0");
        web.addJavascriptInterface(new Bridge(), "AuraNative");
        web.setWebChromeClient(new WebChromeClient() {
            /** Caméra : seulement pour scanner le QR code d'une Jam, après accord de l'utilisateur. */
            @Override public void onPermissionRequest(final android.webkit.PermissionRequest r) {
                boolean cam = false;
                for (String x : r.getResources()) if (android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(x)) cam = true;
                if (!cam || !"127.0.0.1".equals(r.getOrigin().getHost())) { r.deny(); return; }
                if (checkSelfPermission("android.permission.CAMERA") == PackageManager.PERMISSION_GRANTED) { r.grant(new String[]{android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE}); return; }
                camAsk = r;
                requestPermissions(new String[]{"android.permission.CAMERA"}, 2);
            }
            /** Choisir des fichiers (export d'une autre appli, à importer). */
            @Override public boolean onShowFileChooser(WebView v, android.webkit.ValueCallback<android.net.Uri[]> cb, FileChooserParams p) {
                if (filesAsk != null) filesAsk.onReceiveValue(null);
                filesAsk = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(i, 7); } catch (Exception e) { filesAsk = null; return false; }
                return true;
            }
            @Override public boolean onConsoleMessage(ConsoleMessage m) { android.util.Log.d("AuraJS", m.message()); return true; }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if ("127.0.0.1".equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }
            /** Android a tué l'affichage pour récupérer de la mémoire : on le recrée au lieu de planter (écran noir). */
            @Override public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
                if (v.getParent() instanceof android.view.ViewGroup) ((android.view.ViewGroup) v.getParent()).removeView(v);
                v.destroy();
                if (web == v) web = null;
                MediaService.pageGone(getApplicationContext());         // la musique continue sans la page
                if (front) recreate();                                  // derrière une autre appli : la page sera refaite au retour (la refaire tout de suite reprenait la mémoire, en boucle)
                return true;
            }
        });
        // l'affichage porte aussi la musique : Android ne doit pas le sacrifier dès qu'une autre appli s'ouvre
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        setContentView(web);
        web.loadUrl("http://127.0.0.1:" + port + "/");

        handleIntent(getIntent());
        ((android.media.AudioManager) getSystemService(AUDIO_SERVICE)).registerAudioDeviceCallback(new android.media.AudioDeviceCallback() {
            @Override public void onAudioDevicesAdded(android.media.AudioDeviceInfo[] d) { outChanged(); }
            @Override public void onAudioDevicesRemoved(android.media.AudioDeviceInfo[] d) { outChanged(); }
        }, null);

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
    }

    private android.webkit.PermissionRequest camAsk;
    private android.webkit.ValueCallback<android.net.Uri[]> filesAsk;

    @Override protected void onActivityResult(int code, int res, Intent d) {
        super.onActivityResult(code, res, d);
        if (code != 7 || filesAsk == null) return;
        android.net.Uri[] l = null;
        if (res == RESULT_OK && d != null) {
            android.content.ClipData c = d.getClipData();
            if (c != null) { l = new android.net.Uri[c.getItemCount()]; for (int i = 0; i < l.length; i++) l[i] = c.getItemAt(i).getUri(); }
            else if (d.getData() != null) l = new android.net.Uri[]{d.getData()};
        }
        filesAsk.onReceiveValue(l);
        filesAsk = null;
    }

    @Override public void onRequestPermissionsResult(int code, String[] p, int[] r) {
        if (code != 2 || camAsk == null) return;
        if (r.length > 0 && r[0] == PackageManager.PERMISSION_GRANTED) camAsk.grant(new String[]{android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE}); else camAsk.deny();
        camAsk = null;
    }

    private boolean phone() { return getResources().getConfiguration().smallestScreenWidthDp < 600; }
    private android.view.OrientationEventListener upright;
    private boolean free;
    private int idle() { return free ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_USER : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT; }

    /** on : force le paysage. off : repasse en portrait, puis rend la rotation libre une fois le téléphone redressé. */
    private void landscape(boolean on) {
        if (!phone()) return;
        if (upright != null) { upright.disable(); upright = null; }
        setRequestedOrientation(on ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        if (on) return;
        upright = new android.view.OrientationEventListener(this) {
            @Override public void onOrientationChanged(int deg) {
                if (deg == ORIENTATION_UNKNOWN || (deg > 25 && deg < 335)) return;
                disable();
                if (upright == this) upright = null;
                setRequestedOrientation(idle());
            }
        };
        upright.enable();
    }

    private void outChanged() {
        String o = currentOut(this);
        try {
            com.grack.nanojson.JsonObject j = com.grack.nanojson.JsonParser.object().from(o);
            js("window.auraOut && auraOut(" + com.grack.nanojson.JsonWriter.string(j.getString("key")) + "," + com.grack.nanojson.JsonWriter.string(j.getString("name")) + ")");
        } catch (Exception ignored) {}
    }

    static String currentOut(Context c) {
        android.media.AudioManager am = (android.media.AudioManager) c.getSystemService(AUDIO_SERVICE);
        String key = "phone:speaker", name = Lang.t(c, "Haut-parleur du téléphone", "Phone speaker");
        int best = 0;
        for (android.media.AudioDeviceInfo d : am.getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType(), rank; String k;
            if (t == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == 26 /* BLE_HEADSET */ || t == 27 /* BLE_SPEAKER */) { rank = 3; k = "bt:"; }
            else if (t == android.media.AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == android.media.AudioDeviceInfo.TYPE_WIRED_HEADSET || t == android.media.AudioDeviceInfo.TYPE_USB_HEADSET) { rank = 2; k = "wired:"; }
            else continue;
            if (rank > best) { best = rank; String n = String.valueOf(d.getProductName()); key = k + n; name = rank == 2 && (n.isEmpty() || n.equals("null")) ? Lang.t(c, "Écouteurs filaires", "Wired earphones") : n; }
        }
        com.grack.nanojson.JsonObject o = new com.grack.nanojson.JsonObject();
        o.put("key", key); o.put("name", name);
        return com.grack.nanojson.JsonWriter.string(o);
    }

    /** Ouverture par le réveil : on s'affiche par-dessus l'écran de verrouillage et on lance la musique. */
    private void handleIntent(Intent i) {
        if (i != null && Intent.ACTION_VIEW.equals(i.getAction()) && i.getData() != null) {       // lien ou QR code d'une Jam
            java.util.regex.Matcher l = java.util.regex.Pattern.compile("^aura://jam/([0-9.]{7,15}:[0-9]{2,5})/([A-Z0-9]{6})$").matcher(i.getData().toString());
            if (l.matches()) {
                String code = "window.auraJoin && auraJoin('http://" + l.group(1) + "/jam/" + l.group(2) + "')";
                if (web != null && web.getProgress() == 100) js(code); else pendingJs = code;
            }
            java.util.regex.Matcher so = i.getData() == null ? null : java.util.regex.Pattern.compile("^aura://s/([A-Za-z0-9_-]{11})/?$").matcher(i.getData().toString());     // son partagé
            if (so != null && so.matches()) {
                String code = "window.auraSon && auraSon('" + so.group(1) + "')";
                if (web != null && web.getProgress() == 100) js(code); else pendingJs = code;
            }
            i.setData(null);
            return;
        }
        if (i != null && android.provider.MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH.equals(i.getAction())) {   // « Ok Google, mets … sur Aura »
            String q = i.getStringExtra(android.app.SearchManager.QUERY);
            String code = "window.auraVoice && auraVoice(" + J.str(q == null ? "" : q) + ")";
            if (web != null && web.getProgress() == 100) js(code); else pendingJs = code;
            i.setAction(null);
            return;
        }
        if (i != null && "aura.RELEASE".equals(i.getAction()) && i.getStringExtra("album") != null) {     // notification d'une sortie
            String code = "window.go && go({ v: 'album', id: " + J.str(i.getStringExtra("album")) + " })";
            if (web != null && web.getProgress() == 100) js(code); else pendingJs = code;
            i.setAction(null);
            return;
        }
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); handleIntent(i); }

    /** Exécute du JavaScript dans l'interface (commandes de la notification, des écouteurs…). */
    static void js(final String code) {
        main.post(new Runnable() { public void run() { if (web != null) web.evaluateJavascript(code, null); } });
    }

    @Override
    public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("window.auraBack ? String(auraBack()) : 'false'", new ValueCallback<String>() {
            @Override public void onReceiveValue(String v) {
                if (v == null || !v.contains("true")) moveTaskToBack(true);   // on garde la musique en arrière-plan
            }
        });
    }

    static boolean front;
    @Override protected void onResume() { super.onResume(); front = true; if (web == null) recreate(); }
    @Override protected void onPause() { super.onPause(); front = false; MediaService.hold(this); }

    @Override public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level != TRIM_MEMORY_UI_HIDDEN) js("window.auraTrim && auraTrim(" + level + ")");
    }

    @Override
    protected void onDestroy() {
        if (tts != null && isFinishing()) { tts.shutdown(); tts = null; }
        if (web != null && isFinishing()) {
            if (upright != null) upright.disable();
            web.destroy();
            web = null;
            stopService(new Intent(this, MediaService.class));
        }
        super.onDestroy();
    }

    // ------------------------------------------------------------------ « Ton DJ » (synthèse vocale)
    private android.speech.tts.TextToSpeech tts;
    private boolean ttsReady;
    private String ttsPending;

    private void say(String text) {
        if (tts == null) {
            ttsPending = text;
            tts = new android.speech.tts.TextToSpeech(getApplicationContext(), new android.speech.tts.TextToSpeech.OnInitListener() {
                public void onInit(int status) {
                    ttsReady = status == android.speech.tts.TextToSpeech.SUCCESS;
                    if (!ttsReady) { js("window.djDone && djDone()"); return; }
                    tts.setLanguage(Lang.en(MainActivity.this) ? java.util.Locale.UK : java.util.Locale.FRANCE);
                    tts.setSpeechRate(1.04f);
                    tts.setAudioAttributes(new android.media.AudioAttributes.Builder()
                            .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                            .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH).build());
                    tts.setOnUtteranceProgressListener(new android.speech.tts.UtteranceProgressListener() {
                        @Override public void onStart(String id) { }
                        @Override public void onDone(String id) { js("window.djDone && djDone()"); }
                        @Override public void onError(String id) { js("window.djDone && djDone()"); }
                    });
                    if (ttsPending != null) { String t = ttsPending; ttsPending = null; say(t); }
                }
            });
            return;
        }
        if (!ttsReady) { ttsPending = text; return; }
        tts.speak(text, android.speech.tts.TextToSpeech.QUEUE_FLUSH, null, "dj" + System.currentTimeMillis());
    }

    /** Pont JavaScript -> Android (window.AuraNative). */
    final class Bridge {
        @JavascriptInterface public void media(String json) { MediaService.update(getApplicationContext(), json); }

        /** File prévue et retour du lecteur de secours (voir Rescue). */
        @JavascriptInterface public void queue(String json) { Rescue.plan(json); }
        @JavascriptInterface public String rescue() {
            final String[] out = {""}; final java.util.concurrent.CountDownLatch l = new java.util.concurrent.CountDownLatch(1);
            runOnUiThread(new Runnable() { public void run() { out[0] = Rescue.handoff(); l.countDown(); } });
            try { l.await(2, java.util.concurrent.TimeUnit.SECONDS); } catch (InterruptedException ignored) {}
            return out[0];
        }
        @JavascriptInterface public void rescueStop() { runOnUiThread(new Runnable() { public void run() { Rescue.stop(); } }); }

        @JavascriptInterface public String crashLog() { return CrashLog.read(getApplicationContext()); }

        /** Matériel du téléphone pour le diagnostic choisi par la personne. Types de sorties audio seulement :
         *  le nom d'un casque Bluetooth peut contenir un prénom. */
        private String why(int r) {
            switch (r) {
                case android.app.ApplicationExitInfo.REASON_LOW_MEMORY: return "mémoire pleine";
                case android.app.ApplicationExitInfo.REASON_CRASH: return "plantage";
                case android.app.ApplicationExitInfo.REASON_CRASH_NATIVE: return "plantage du moteur";
                case android.app.ApplicationExitInfo.REASON_ANR: return "appli figée";
                case android.app.ApplicationExitInfo.REASON_USER_REQUESTED: return "fermée à la main";
                case android.app.ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE: return "trop gourmande";
                case android.app.ApplicationExitInfo.REASON_SIGNALED: return "arrêtée par le système";
                case android.app.ApplicationExitInfo.REASON_EXIT_SELF: return "fin normale";
                default: return "autre (" + r + ")";
            }
        }

        @JavascriptInterface public String deviceInfo() {
            org.json.JSONObject d = new org.json.JSONObject();
            try {
                d.put("modele", Build.MANUFACTURER + " " + Build.MODEL);
                d.put("os", "Android " + Build.VERSION.RELEASE + " (" + Build.VERSION.SDK_INT + ")");
                d.put("puce", Build.SOC_MANUFACTURER + " " + Build.SOC_MODEL);
                android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
                ((android.app.ActivityManager) getSystemService(Context.ACTIVITY_SERVICE)).getMemoryInfo(mi);
                d.put("ram_go", Math.round(mi.totalMem / 107374182.4) / 10.0);
                d.put("ram_libre_go", Math.round(mi.availMem / 107374182.4) / 10.0);
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                d.put("economie", pm.isPowerSaveMode());
                d.put("chauffe", pm.getCurrentThermalStatus());
                android.view.Display disp = ((android.hardware.display.DisplayManager) getSystemService(Context.DISPLAY_SERVICE)).getDisplay(android.view.Display.DEFAULT_DISPLAY);
                if (disp != null) d.put("hz", Math.round(disp.getRefreshRate()));
                java.util.TreeSet<String> out = new java.util.TreeSet<>();
                for (android.media.AudioDeviceInfo a : ((android.media.AudioManager) getSystemService(Context.AUDIO_SERVICE)).getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS)) {
                    switch (a.getType()) {
                        case android.media.AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: out.add("haut-parleur"); break;
                        case android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP: case android.media.AudioDeviceInfo.TYPE_BLE_HEADSET: case android.media.AudioDeviceInfo.TYPE_BLE_SPEAKER: out.add("Bluetooth"); break;
                        case android.media.AudioDeviceInfo.TYPE_WIRED_HEADPHONES: case android.media.AudioDeviceInfo.TYPE_WIRED_HEADSET: out.add("casque filaire"); break;
                        case android.media.AudioDeviceInfo.TYPE_USB_HEADSET: case android.media.AudioDeviceInfo.TYPE_USB_DEVICE: out.add("USB"); break;
                        default: break;
                    }
                }
                d.put("sorties", new org.json.JSONArray(out));
                d.put("ram_juste", mi.lowMemory);
                android.os.Debug.MemoryInfo me = new android.os.Debug.MemoryInfo();
                android.os.Debug.getMemoryInfo(me);
                d.put("appli_mo", me.getTotalPss() / 1024);
                org.json.JSONArray ex = new org.json.JSONArray();        // pourquoi Android a fermé Aura les dernières fois
                for (android.app.ApplicationExitInfo e : ((android.app.ActivityManager) getSystemService(Context.ACTIVITY_SERVICE)).getHistoricalProcessExitReasons(getPackageName(), 0, 8)) {
                    long hrs = (System.currentTimeMillis() - e.getTimestamp()) / 3600000L;
                    ex.put(why(e.getReason()) + (e.getPss() > 0 ? " " + e.getPss() / 1024 + " Mo" : "") + (e.getImportance() <= 125 ? " en cours d'usage" : " en arrière-plan") + " il y a " + (hrs < 48 ? hrs + " h" : hrs / 24 + " j"));
                }
                d.put("fermetures", ex);
            } catch (Exception ignored) { }
            return d.toString();
        }

        @JavascriptInterface public void crashClear() { CrashLog.clear(getApplicationContext()); }

        @JavascriptInterface public String deviceName() { return api != null ? new AndroidPlatform(MainActivity.this).deviceName() : "Téléphone"; }

        /** Story : enregistre l'image dans la galerie (Images/Nightloop) et renvoie son adresse. */
        private Uri storeImage(String b64, String name) throws Exception {
            byte[] png = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
            android.content.ContentValues cv = new android.content.ContentValues();
            cv.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, name + "-" + System.currentTimeMillis() + ".png");
            cv.put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png");
            cv.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Nightloop");
            Uri u = getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
            try (java.io.OutputStream o = getContentResolver().openOutputStream(u)) { o.write(png); }
            return u;
        }

        @JavascriptInterface public void saveImage(String b64, String name) {
            try { storeImage(b64, name); } catch (Exception e) { android.util.Log.w("Aura", "saveImage " + e); }
        }

        /** Lien d'un son : feuille de partage Android (WhatsApp, Snapchat, SMS…). */
        @JavascriptInterface public void shareText(String text) {
            final Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
            runOnUiThread(new Runnable() { public void run() { try { startActivity(Intent.createChooser(send, "Partager")); } catch (Exception e) { android.util.Log.w("Aura", "shareText " + e); } } });
        }

        /** Story : feuille de partage Android (Instagram, Snapchat, WhatsApp…). */
        @JavascriptInterface public void shareImage(String b64, String name, String text) {
            try {
                final Uri u = storeImage(b64, name);
                final Intent send = new Intent(Intent.ACTION_SEND).setType("image/png")
                        .putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                if (text != null && !text.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text);
                runOnUiThread(new Runnable() { public void run() { startActivity(Intent.createChooser(send, "Partager ta story")); } });
            } catch (Exception e) { android.util.Log.w("Aura", "shareImage " + e); }
        }

        /** Sortie audio actuelle (pour garder un égaliseur par casque / enceinte). */
        @JavascriptInterface public String audioOut() { return currentOut(MainActivity.this); }

        /** Réveil : programmé via AlarmManager (affiché comme réveil par Android, fonctionne écran éteint). */
        @JavascriptInterface public void alarmPlan(String json) { AlarmBoot.save(MainActivity.this, json); }
        @JavascriptInterface public void alarmTest(int sec) { AlarmBoot.test(MainActivity.this, sec); }
        /** { on, notif, full } : réveil encore actif ? notifications et affichage sur l'écran verrouillé autorisés ? */
        @JavascriptInterface public String alarmState() {
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            return J.str(J.o("on", Boolean.TRUE.equals(AlarmBoot.plan(MainActivity.this).get("on")), "notif", nm.areNotificationsEnabled(), "full", Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent()));
        }
        @JavascriptInterface public void alarmAllow(boolean full) {
            Intent i = full ? new Intent("android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT", Uri.parse("package:" + getPackageName()))
                    : new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
            try { startActivity(i); } catch (Exception ignored) {}
        }
        @JavascriptInterface public String takePending() { String p = pendingJs; pendingJs = null; return p == null ? "" : p; }

        /** Catalogue (playlists) pour Android Auto et les montres. */
        @JavascriptInterface public void browseData(String json) {
            getSharedPreferences("aura", MODE_PRIVATE).edit().putString("browse", json).apply();
        }

        /** Plein écran immersif (paroles) : cache la barre d'état et la barre de navigation. */
        @JavascriptInterface public void immersive(final boolean on) {
            runOnUiThread(new Runnable() { public void run() {
                android.view.WindowInsetsController c = getWindow().getInsetsController();
                if (c == null) return;
                if (on) {
                    c.hide(android.view.WindowInsets.Type.systemBars());
                    c.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                } else c.show(android.view.WindowInsets.Type.systemBars());
            } });
        }

        @JavascriptInterface public void landscape(final boolean on) {
            runOnUiThread(new Runnable() { public void run() { MainActivity.this.landscape(on); } });
        }

        /** Rotation libre (un deuxième appareil est connecté) ou portrait. */
        @JavascriptInterface public void rotate(final boolean on) {
            runOnUiThread(new Runnable() { public void run() {
                if (!phone() || free == on) return;
                free = on;
                if (upright == null) setRequestedOrientation(idle());
            } });
        }

        /** Appli appareil photo du téléphone (elle lit les QR codes). */
        @JavascriptInterface public boolean camera() {
            try { startActivity(new Intent(android.provider.MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; } catch (Exception e) { return false; }
        }

        /** Garde l'écran allumé (mode paysage, clip). */
        @JavascriptInterface public void awake(final boolean on) {
            runOnUiThread(new Runnable() { public void run() {
                int f = android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
                if (on) getWindow().addFlags(f); else getWindow().clearFlags(f);
            } });
        }

        /** Identifiant stable de ce téléphone (gardé par Android, ne se perd pas). */
        @JavascriptInterface public String deviceId() {
            android.content.SharedPreferences sp = getSharedPreferences("aura", MODE_PRIVATE);
            String id = sp.getString("dev", null);
            if (id == null) {
                String abc = "abcdefghijklmnopqrstuvwxyz0123456789"; StringBuilder b = new StringBuilder();
                java.security.SecureRandom r = new java.security.SecureRandom();
                for (int i = 0; i < 16; i++) b.append(abc.charAt(r.nextInt(abc.length())));
                id = b.toString();
                sp.edit().putString("dev", id).apply();
            }
            return id;
        }

        /** Langue choisie dans l'interface : « fr » ou « en ». */
        @JavascriptInterface public void lang(String l) { if ("fr".equals(l) || "en".equals(l)) Lang.set(MainActivity.this, l); }

        @JavascriptInterface public String version() { return GitHub.vName(versionCode()); }

        @JavascriptInterface public void notify(String title, String text) {
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            nm.createNotificationChannel(new android.app.NotificationChannel("aura-news", Lang.t(MainActivity.this, "Nouveautés de tes artistes", "New from your artists"), android.app.NotificationManager.IMPORTANCE_DEFAULT));
            Intent open = new Intent(MainActivity.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
            nm.notify((int) (System.currentTimeMillis() % 100000), new android.app.Notification.Builder(MainActivity.this, "aura-news")
                    .setSmallIcon(R.drawable.ic_stat).setContentTitle(title).setContentText(text).setAutoCancel(true)
                    .setContentIntent(android.app.PendingIntent.getActivity(MainActivity.this, 3, open, android.app.PendingIntent.FLAG_IMMUTABLE)).build());
        }

        /** « Ton DJ » : lit une phrase avec la synthèse vocale d'Android, puis prévient l'interface (djDone). */
        @JavascriptInterface public void speak(final String text) {
            main.post(new Runnable() { public void run() { say(text); } });
        }

        @JavascriptInterface public void stopSpeak() {
            main.post(new Runnable() { public void run() { if (tts != null) tts.stop(); } });
        }

        @JavascriptInterface public void releaseWatch(String json) { ReleaseJob.watch(getApplicationContext(), json); }

        @JavascriptInterface public String releaseTake() { return ReleaseJob.take(getApplicationContext()); }

        @JavascriptInterface public int versionCode() { return new AndroidPlatform(MainActivity.this).versionCode(); }
    }
}
