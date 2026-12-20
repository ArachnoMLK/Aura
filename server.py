# -*- coding: utf-8 -*-
"""
Nightloop — lecteur de musique perso (yt-dlp + Flask).
Lance : python server.py   puis ouvre http://127.0.0.1:5173
"""
import os, subprocess, sys
BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def native():
    """Nightloop.exe (serveur et fenêtre en Rust) est là et Windows accepte de le lancer ?"""
    exe = os.path.join(BASE_DIR, "Nightloop.exe")
    try:
        return exe if os.path.isfile(exe) and os.path.isfile(os.path.join(BASE_DIR, "WebView2Loader.dll")) and subprocess.run([exe, "--check"], timeout=20).returncode == 0 else None
    except Exception:
        return None


# Ce serveur Python n'est plus qu'un secours, pour les PC où Windows refuse Nightloop.exe (AURA_PYTHON=1 pour le forcer).
if __name__ == "__main__" and os.name == "nt" and os.environ.get("AURA_PYTHON") != "1" and (_exe := native()):
    subprocess.Popen([_exe], cwd=BASE_DIR, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    sys.exit()
import re, json, time, threading, types, urllib.request, urllib.parse, glob, mimetypes, webbrowser
from concurrent.futures import ThreadPoolExecutor
from flask import Flask, request, jsonify, Response, send_file, send_from_directory, abort, stream_with_context
import yt_dlp
import maj                # mises à jour depuis GitHub
import tv                 # télés et enceintes du réseau (DLNA)
import hotkeys            # raccourcis clavier globaux (Windows)
import cast               # Chromecast, Google Home / Nest (se branche sur tv.py)
import taste
import jamplus            # Jam : votes, sondages, jeux, récap
import ytup               # yt-dlp mis à jour tout seul
import backup             # sauvegarde quotidienne de la bibliothèque
import discord_rpc        # activité Discord « Écoute Nightloop »
try:
    import music          # catalogue YouTube Music (artistes, albums…)
except Exception as _ex:
    music = None
    print("ytmusicapi indisponible :", _ex)
import sys
if os.name == "nt":
    # Pas de fenêtre « L'application n'a pas réussi à démarrer » si un programme lancé par Nightloop plante au démarrage
    # (deno.exe, que yt-dlp lance pour les calculs de YouTube) : yt-dlp échoue simplement et Nightloop réessaie.
    # Le mode d'erreur est hérité par les programmes enfants.
    try:
        import ctypes
        ctypes.windll.kernel32.SetErrorMode(0x0001 | 0x0002 | 0x8000)   # FAILCRITICALERRORS | NOGPFAULTERRORBOX | NOOPENFILEERRORBOX
    except Exception:
        pass
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

mimetypes.add_type("application/manifest+json", ".webmanifest")
ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(ROOT, "static")
CACHE = os.path.join(ROOT, "cache")                     # audio pré-chargé (lecture instantanée)
DL_DIR = os.environ.get("AURA_DL_DIR") or os.path.join(os.path.expanduser("~"), "Music", "Aura")  # téléchargements MP3 (ailleurs pendant les tests)
os.makedirs(CACHE, exist_ok=True)
os.makedirs(DL_DIR, exist_ok=True)

app = Flask(__name__, static_folder=None)
pool = ThreadPoolExecutor(max_workers=8)
PORT = 5173

# ---------------------------------------------------------------- données partagées (sync)
import queue, secrets, socket
from flask import redirect
DATA = os.path.join(ROOT, "data")
os.makedirs(DATA, exist_ok=True)
CFG_PATH = os.path.join(DATA, "config.json")
LIB_PATH = os.path.join(DATA, "library.json")
DLMAP_PATH = os.path.join(DATA, "downloads.json")
SYNC_KEYS = {"liked", "playlists", "downloads", "recents", "plays", "searches", "follows", "albums", "inbox", "podcasts", "epPos", "hist", "offline", "stats"}
_io_lock = threading.Lock()
_maj_lock = threading.Lock()


def load_json(p, d):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


def save_json(p, v):
    with _io_lock:
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(v, f, ensure_ascii=False)
        os.replace(tmp, p)


CFG = load_json(CFG_PATH, {})
if not CFG.get("token"):
    CFG["token"] = secrets.token_urlsafe(24)
    save_json(CFG_PATH, CFG)
DLMAP = load_json(DLMAP_PATH, {})

# ---- profils (chaque personne a sa bibliothèque et ses appareils)
PROF_PATH = os.path.join(DATA, "profiles.json")
LIBDIR = os.path.join(DATA, "lib")
os.makedirs(LIBDIR, exist_ok=True)
PROF = load_json(PROF_PATH, {"profiles": [], "devices": {}})
LIBS = {}


def lib_path(pid):
    return os.path.join(LIBDIR, f"{pid}.json")


def get_lib(pid):
    if pid not in LIBS:
        LIBS[pid] = load_json(lib_path(pid), {"rev": 0, "data": {}})
    return LIBS[pid]


def save_prof():
    save_json(PROF_PATH, PROF)


if not PROF["profiles"]:        # première fois : la bibliothèque existante devient le profil principal
    PROF["profiles"].append({"id": "p1", "name": "Moi", "emoji": "🎧", "color": "#8b5cf6", "pin": None, "created": time.time()})
    _old = load_json(LIB_PATH, None)
    if _old:
        save_json(lib_path("p1"), _old)
    save_prof()

# appareils connectés (flux SSE)
clients = {}            # device_id -> {q, name, kind, state, profile, local}
clients_lock = threading.Lock()
ACTIVE = {}              # profil -> appareil qui a la main sur la lecture (façon Spotify Connect)


def is_local():
    return request.remote_addr in ("127.0.0.1", "::1") and "jk" not in request.args      # jk : invité d'une Jam, même depuis ce PC


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))      # aucun paquet n'est envoyé
        return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        s.close()


def find_profile(pid):
    return next((x for x in PROF["profiles"] if x["id"] == pid), None)


def dev_id():
    return (request.cookies.get("aura_dev") or request.headers.get("X-Aura-Device") or request.args.get("device") or "")[:64]


def prune_dups(dev):
    """Un même appareil réinstallé/relancé laissait de vieilles fiches : on garde la sienne et on retire
    les fiches du même profil avec le même nom et le même type qui ne sont pas connectées en ce moment."""
    me = PROF["devices"].get(dev)
    if not me:
        return False
    key = ((me.get("name") or "").strip().lower(), me.get("kind"), me.get("profile"))
    with clients_lock:
        online = set(clients)
    gone = [k for k, v in PROF["devices"].items() if k != dev and k not in online
            and ((v.get("name") or "").strip().lower(), v.get("kind"), v.get("profile")) == key]
    for k in gone:
        PROF["devices"].pop(k, None)
    return bool(gone)


def link_device(dev, pid, name=None, kind=None):
    old = PROF["devices"].get(dev, {})
    PROF["devices"][dev] = {"profile": pid, "name": name or old.get("name") or "Appareil", "kind": kind or old.get("kind") or "pc", "linked": time.time()}
    prune_dups(dev)
    save_prof()
    with clients_lock:
        if dev in clients:
            clients[dev]["profile"] = pid


def current_profile():
    dev = dev_id()
    pid = PROF["devices"].get(dev, {}).get("profile")
    if pid and find_profile(pid):
        return pid
    if dev and is_local() and len(PROF["profiles"]) == 1:      # le PC rejoint d'office l'unique profil
        link_device(dev, PROF["profiles"][0]["id"], "PC", "pc")
        return PROF["profiles"][0]["id"]
    return None


def public_profile(x):
    with clients_lock:
        online = sum(1 for v in clients.values() if v.get("profile") == x["id"])
    return {"id": x["id"], "name": x["name"], "emoji": x.get("emoji") or "🎧", "color": x.get("color") or "#8b5cf6",
            "hasPin": bool(x.get("pin")), "online": online, "blend": bool(x.get("blend"))}


def devices_list(pid=None):
    with clients_lock:
        return [{"id": k, "name": v["name"], "kind": v["kind"], "state": v.get("state")} for k, v in clients.items()
                if v["kind"] != "guest" and (pid is None or v.get("profile") == pid or v["kind"] == "tv" and tv.TVS[k].owner in (None, pid))]


def push(msg, only=None, exclude=None, profile=None, local_only=False):
    with clients_lock:
        targets = [(k, v["q"]) for k, v in clients.items() if (only is None or k == only) and k != exclude
                   and (profile is None or v.get("profile") == profile) and (not local_only or v.get("local"))]
    for _, q in targets:
        q.put(msg)


def broadcast_devices():
    with clients_lock:
        pids = {v.get("profile") for v in clients.values() if v.get("profile")}
    for pid in list(ACTIVE):
        if ACTIVE[pid] not in clients:
            ACTIVE.pop(pid, None)
    for pid in pids:
        push({"type": "devices", "devices": devices_list(pid), "active": ACTIVE.get(pid)}, profile=pid)


JAM = {"code": None, "host": None, "guests": {}, "control": True, "started": 0, "profile": None,
       "chat": [], "votes": {}, "tracks": {}, "played": [], "pwd": "", "card": None, **jamplus.fresh()}
GUEST_API = ("/api/music/", "/api/search", "/api/img", "/api/stream/", "/api/lyrics", "/api/prepare/",
             "/api/radio/", "/api/events", "/api/jam", "/api/whoami")


def is_paired():
    if "jk" in request.args:
        return False
    tok = request.cookies.get("aura_token") or request.headers.get("X-Aura-Token") or ""
    return secrets.compare_digest(tok, CFG["token"])


def is_guest():
    c = request.args.get("jk") or request.cookies.get("aura_jam", "")
    return bool(JAM["code"]) and same(c, JAM["code"])


def same(a, b):
    return secrets.compare_digest(str(a).encode(), str(b).encode())


def clean_card(c):
    """Carte de joueur (niveau, victoires…) envoyée par un participant : on ne garde que le prévu."""
    if not isinstance(c, dict):
        return None
    n = lambda k: min(10 ** 8, max(0, int(c[k]))) if isinstance(c.get(k), (int, float)) else 0
    t = lambda k, m: re.sub(r"[<>\"&]", "", str(c.get(k) or ""))[:m]
    return {"lvl": n("lvl"), "xp": n("xp"), "wins": n("wins"), "games": n("games"), "ach": n("ach"), "sec": n("sec"),
            "title": t("title", 30), "frame": re.sub(r"[^a-z]", "", t("frame", 12)), "pid": re.sub(r"[^\w-]", "", t("pid", 40))}


def jam_info():
    if not JAM["code"]:
        return None
    hid = jam_host()
    host = clients.get(hid, {})
    hname, hemoji = jam_host_label()
    return {"code": JAM["code"], "host": hid, "hostName": hname, "hostEmoji": hemoji, "hostDevice": host.get("name", ""),
            "hostOnline": hid in clients, "state": host.get("state"), "control": JAM["control"],
            "profile": JAM["profile"], "lock": bool(JAM["pwd"]), "hostCard": JAM["card"],
            "guests": [{"id": k, **v} for k, v in JAM["guests"].items()], "url": f"http://{lan_ip()}:{PORT}/jam/{JAM['code']}",
            "votes": JAM["votes"], "tracks": JAM["tracks"], "played": JAM["played"][-12:], "board": jam_board(), **jamplus.public()}


def jam_host_label():
    """Nom affiché pour l'hôte : celui du profil qui a lancé la Jam."""
    p = next((x for x in PROF["profiles"] if x["id"] == JAM.get("profile")), None)
    return (p or {}).get("name") or "Hôte", "👑"


def jam_board():
    """Classement des DJ : somme des votes reçus par les sons que chacun a ajoutés."""
    hname, _ = jam_host_label()
    b = {}
    for tid, meta in JAM["tracks"].items():
        votes = JAM["votes"].get(tid, {})
        if not votes and not meta.get("added"):
            continue
        name = meta.get("by") or hname
        e = b.setdefault(name, {"name": name, "emoji": meta.get("emoji") or "👑", "score": 0, "up": 0, "down": 0, "adds": 0})
        if meta.get("added"):
            e["adds"] += 1
        for v in votes.values():
            e["score"] += v
            e["up" if v > 0 else "down"] += 1
    return sorted(b.values(), key=lambda e: (-e["score"], -e["up"], -e["adds"]))


def jam_track_meta(t, by=None, emoji=None, added=False):
    tid = str(t.get("id", ""))
    if not tid:
        return None
    m = JAM["tracks"].get(tid)
    if not m:
        m = JAM["tracks"][tid] = {"id": tid, "title": str(t.get("title", ""))[:120], "artist": str(t.get("artist", ""))[:120],
                                  "thumb": str(t.get("thumb", ""))[:500], "by": by, "emoji": emoji, "added": added, "at": time.time()}
        if len(JAM["tracks"]) > 400:                     # on garde la Jam légère
            for k in sorted(JAM["tracks"], key=lambda k: JAM["tracks"][k]["at"])[:50]:
                if k not in JAM["votes"]:
                    JAM["tracks"].pop(k, None)
    elif added and not m.get("added"):
        m.update(by=by, emoji=emoji, added=True)
    return m


def jam_host():
    """La Jam suit l'appareil qui joue (sinon celui qui l'a lancée)."""
    a = ACTIVE.get(JAM.get("profile"))
    return a if a in clients else JAM["host"]


def ui_lang():
    """Langue de la page : le choix fait dans les Réglages, sinon celle du navigateur."""
    c = request.cookies.get("aura_lang")
    if c in ("fr", "en"):
        return c
    first = (request.headers.get("Accept-Language") or "fr").strip().lower()
    return "fr" if first.startswith("fr") else "en"


def page_lang(html, pairs):
    if ui_lang() == "en":
        for a, b in pairs:
            html = html.replace(a, b)
    return html


LOCKED_EN = [("Appareil non connecté", "Device not connected"), ("Cette Jam est terminée", "This Jam is over"), ("Tu as quitté la Jam", "You left the Jam"),
             ("Sur ton PC, ouvre Nightloop → bouton <b>Appareils</b> (ou Réglages) → <b>Connecter un téléphone</b>, puis scanne le QR code avec l'appareil photo.",
              "On your PC, open Nightloop → <b>Devices</b> button (or Settings) → <b>Connect a phone</b>, then scan the QR code with the camera.")]
OPEN_EN = [("Jam de @@NAME@@", "@@NAME@@'s Jam"), ("Rejoins avec ton compte dans l'appli Nightloop,<br>ou directement ici.", "Join with your account in the Nightloop app,<br>or right here."),
           ("Ouvrir dans Nightloop", "Open in Nightloop"), ("Continuer dans le navigateur", "Continue in the browser")]


def broadcast_jam():
    push({"type": "jam", "jam": jam_info()})


LOCKED_PAGE = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Nightloop</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#060608;color:#f5f5f7;font-family:system-ui;text-align:center;padding:24px">
<div><div style="width:90px;height:90px;margin:0 auto 24px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,#8b5cf6 45%,#ec4899);box-shadow:0 0 60px #8b5cf6"></div>
<h1 style="font-weight:800;letter-spacing:-.03em">Appareil non connecté</h1>
<p style="opacity:.7;max-width:340px;line-height:1.5">Sur ton PC, ouvre Nightloop → bouton <b>Appareils</b> (ou Réglages) → <b>Connecter un téléphone</b>, puis scanne le QR code avec l'appareil photo.</p></div>"""


@app.before_request
def guard():
    """Le PC (localhost) a tous les droits ; les autres appareils doivent être appairés."""
    if request.method == "OPTIONS" or request.path == "/api/jam/enter":
        return
    if is_local() or tv.allowed(request.path) or request.path.startswith("/pair/") or request.path.startswith("/jam/") or request.path.startswith("/api/pair/request") or request.path in ("/static/manifest.webmanifest",) or request.path.startswith("/static/icons/"):
        return
    if is_paired():
        return
    if is_guest() and (request.path == "/" or request.path.startswith("/static/") or request.path.startswith(GUEST_API)):
        return
    if request.path.startswith("/api/"):
        abort(401)
    return Response(page_lang(LOCKED_PAGE, LOCKED_EN), status=401, mimetype="text/html")


LAN_ORIGIN = re.compile(r"^http://(localhost|127\.0\.0\.1|10\.[\d.]+|192\.168\.[\d.]+|172\.(1[6-9]|2\d|3[01])\.[\d.]+|100\.[\d.]+)(:\d+)?$")


@app.after_request
def jam_cors(r):
    """Une autre appli Nightloop du réseau peut parler à la Jam d'ici (seulement la Jam, et seulement en invité)."""
    o = request.headers.get("Origin", "")
    if LAN_ORIGIN.match(o) and (request.path == "/api/jam/enter" or "jk" in request.args and request.path.startswith(("/api/jam", "/api/events"))):
        r.headers["Access-Control-Allow-Origin"] = o
        r.headers["Access-Control-Allow-Headers"] = "Content-Type"
        r.headers["Access-Control-Allow-Private-Network"] = "true"
        r.headers["Vary"] = "Origin"
    return r


@app.route("/pair/<tok>")
def pair(tok):
    if not secrets.compare_digest(tok, CFG["token"]):
        return Response(page_lang(LOCKED_PAGE, LOCKED_EN), status=401, mimetype="text/html")
    r = redirect("/?paired=1")
    r.set_cookie("aura_token", CFG["token"], max_age=10 * 365 * 86400, httponly=True, samesite="Lax")
    return r


@app.route("/api/pair")
def api_pair():
    if not is_local():
        abort(403)
    url = f"http://{lan_ip()}:{PORT}/pair/{CFG['token']}"
    svg = None
    try:
        import qrcode, qrcode.image.svg, io
        img = qrcode.make(url, image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=1)
        buf = io.BytesIO(); img.save(buf); svg = buf.getvalue().decode("utf-8")
    except Exception as ex:
        print("qr", ex)
    return jsonify(url=url, svg=svg, ip=lan_ip(), port=PORT)


@app.route("/api/pair/reset", methods=["POST"])
def api_pair_reset():
    if not is_local():
        abort(403)
    CFG["token"] = secrets.token_urlsafe(24)
    save_json(CFG_PATH, CFG)
    push({"type": "revoked"}, exclude=None)
    return jsonify(ok=True)


@app.route("/api/whoami")
def api_whoami():
    return jsonify(local=is_local(), paired=is_local() or is_paired(), guest=not (is_local() or is_paired()) and is_guest(), jam=jam_info())


@app.route("/api/library")
def api_library():
    pid = current_profile()
    if not pid:
        return jsonify(needProfile=True), 409
    return jsonify({**get_lib(pid), "profile": pid})


@app.route("/api/library/<key>", methods=["PUT"])
def api_library_put(key):
    if key not in SYNC_KEYS:
        abort(400)
    pid = current_profile()
    if not pid:
        return jsonify(needProfile=True), 409
    j = request.get_json(silent=True) or {}
    if len(request.data or b"") > 8 * 1024 * 1024:
        abort(413)
    lib = get_lib(pid)
    lib["data"][key] = j.get("value")
    lib.setdefault("ts", {})[key] = j.get("ts") or time.time() * 1000
    lib["rev"] = lib.get("rev", 0) + 1
    save_json(lib_path(pid), lib)
    dev = j.get("device")
    name = clients.get(dev, {}).get("name", "un appareil")
    push({"type": "lib", "key": key, "value": j.get("value"), "rev": lib["rev"], "from": dev, "fromName": name}, exclude=dev, profile=pid)
    return jsonify(rev=lib["rev"])


@app.route("/api/taste", methods=["POST"])
def api_taste():
    """Journal d'écoutes (recommandations) : envoie et reçoit ce qui manque de chaque côté."""
    pid = current_profile()
    if len(request.data or b"") > 8 * 1024 * 1024:
        abort(413)
    j = request.get_json(silent=True) or {}
    if not pid or j.get("profile") != pid:
        return jsonify(needProfile=True), 409
    r, n = taste.sync(os.path.join(DATA, "taste"), pid, j)
    if n:
        push({"type": "taste"}, exclude=dev_id(), profile=pid)
    return jsonify(r)


# ---------------------------------------------------------------- profils
JOINS = {}     # demandes pour rejoindre un profil (code à confirmer sur un appareil du profil)
PAIRS = {}     # demandes d'appairage d'un nouvel appareil (appli Android…)


@app.route("/api/me")
def api_me():
    pid = current_profile()
    return jsonify(device=dev_id(), profile=public_profile(find_profile(pid)) if pid else None,
                   profiles=[public_profile(x) for x in PROF["profiles"]], local=is_local())


@app.route("/api/profiles", methods=["POST"])
def api_profiles_create():
    j = request.get_json(silent=True) or {}
    name = str(j.get("name") or "").strip()[:24]
    if not name or not dev_id():
        abort(400)
    pin = str(j.get("pin") or "").strip()
    x = {"id": "p" + secrets.token_hex(4), "name": name, "emoji": str(j.get("emoji") or "🎧")[:4],
         "color": str(j.get("color") or "#8b5cf6")[:9], "pin": pin if re.match(r"^\d{4}$", pin) else None, "created": time.time()}
    PROF["profiles"].append(x)
    link_device(dev_id(), x["id"], j.get("deviceName"), j.get("kind"))
    broadcast_devices()
    return api_me()


@app.route("/api/profiles/<pid>", methods=["PATCH"])
def api_profiles_edit(pid):
    x = find_profile(pid)
    if not x or current_profile() != pid:
        abort(403)
    j = request.get_json(silent=True) or {}
    if j.get("name"):
        x["name"] = str(j["name"]).strip()[:24]
    if j.get("emoji"):
        x["emoji"] = str(j["emoji"])[:4]
    if j.get("color"):
        x["color"] = str(j["color"])[:9]
    if "pin" in j:
        pin = str(j.get("pin") or "")
        x["pin"] = pin if re.match(r"^\d{4}$", pin) else None
    save_prof()
    push({"type": "profile", "profile": public_profile(x)}, profile=pid)
    return api_me()


# ---------------------------------------------------------------- Blend : une playlist qui mélange les goûts de deux profils
def taste_summary(pid):
    """Ce qu'un profil écoute le plus (sons et artistes), sans rien d'autre de sa bibliothèque."""
    d = get_lib(pid).get("data", {})
    val = lambda k, dflt: d.get(k) if isinstance(d.get(k), type(dflt)) else dflt
    plays, liked, pls, rec, hist = val("plays", {}), val("liked", []), val("playlists", []), val("recents", []), val("hist", [])
    meta = {}
    for t in [*liked, *[t for p in pls if isinstance(p, dict) for t in (p.get("tracks") or [])], *rec]:
        if isinstance(t, dict) and t.get("id") and not t.get("ep") and t["id"] not in meta:
            meta[t["id"]] = {k: t.get(k) for k in ("id", "title", "artist", "artistId", "thumb", "sq", "dur", "album") if t.get(k) is not None}
    sc = {}
    for i, t in enumerate(liked[:400]):
        if isinstance(t, dict) and t.get("id") in meta:
            sc[t["id"]] = sc.get(t["id"], 0) + 3 + max(0, 2 - i / 100)        # les likés récents comptent un peu plus
    for tid, n in (plays.items() if isinstance(plays, dict) else []):
        if tid in meta:
            sc[tid] = sc.get(tid, 0) + min(40, n) * 2
    now = time.time() / 60
    for e in hist[-3000:] if isinstance(hist, list) else []:
        if isinstance(e, list) and len(e) > 4 and e[0] in meta:
            sc[e[0]] = sc.get(e[0], 0) + (1.5 if now - (e[1] or 0) < 60 * 24 * 60 else .5)
    tops = sorted(sc, key=lambda k: -sc[k])[:120]
    arts = {}
    for tid in sc:
        a = re.split(r"\s*(?:,|&|\sx\s|\sfeat\.?|\sft\.?|\set\s)\s*", meta[tid].get("artist") or "", flags=re.I)[0].strip()
        if a:
            arts[a] = arts.get(a, 0) + sc[tid]
    p = find_profile(pid) or {}
    return {"profile": {"id": pid, "name": p.get("name"), "emoji": p.get("emoji") or "🎧", "color": p.get("color") or "#8b5cf6"},
            "tracks": [{**meta[k], "w": round(sc[k], 1)} for k in tops],
            "artists": [[a, round(w, 1)] for a, w in sorted(arts.items(), key=lambda x: -x[1])[:40]]}


@app.route("/api/blend/optin", methods=["POST"])
def api_blend_optin():
    """Accepter (ou non) que les autres profils de ce PC fassent un Blend avec moi."""
    pid = current_profile()
    x = find_profile(pid) if pid else None
    if not x:
        abort(403)
    x["blend"] = bool((request.get_json(silent=True) or {}).get("on"))
    save_prof()
    return jsonify(ok=True, blend=x["blend"])


@app.route("/api/blend/<other>")
def api_blend(other):
    pid = current_profile()
    me, them = find_profile(pid) if pid else None, find_profile(other)
    if not me or not them or other == pid:
        return jsonify(error="profil introuvable"), 404
    if not me.get("blend"):
        return jsonify(error="moi"), 403
    if not them.get("blend"):
        return jsonify(error="eux", name=them.get("name")), 403
    return jsonify(me=taste_summary(pid), them=taste_summary(other))


@app.route("/api/profiles/<pid>/join", methods=["POST"])
def api_profiles_join(pid):
    x = find_profile(pid)
    dev = dev_id()
    if not x or not dev:
        abort(404)
    j = request.get_json(silent=True) or {}
    name, kind = str(j.get("deviceName") or "Appareil")[:40], str(j.get("kind") or "pc")[:10]
    if x.get("pin"):
        if str(j.get("pin") or "") != x["pin"]:
            return jsonify(state="badpin"), 403
        link_device(dev, pid, name, kind)
        return jsonify(state="ok")
    with clients_lock:
        online = [k for k, v in clients.items() if v.get("profile") == pid and k != dev]
    if not online:                     # personne pour confirmer : on rejoint directement
        link_device(dev, pid, name, kind)
        return jsonify(state="ok")
    rid, code = secrets.token_hex(6), f"{secrets.randbelow(10000):04d}"
    JOINS[rid] = {"profile": pid, "device": dev, "name": name, "kind": kind, "code": code, "state": "pending", "t": time.time()}
    push({"type": "join-request", "id": rid, "code": code, "name": name, "kind": kind}, profile=pid)
    return jsonify(state="pending", id=rid, code=code)


@app.route("/api/profiles/join/<rid>")
def api_profiles_join_state(rid):
    r = JOINS.get(rid)
    if not r or r["device"] != dev_id():
        abort(404)
    if r["state"] == "pending" and time.time() - r["t"] > 180:
        r["state"] = "expired"
    return jsonify(state=r["state"])


@app.route("/api/profiles/join/<rid>/answer", methods=["POST"])
def api_profiles_join_answer(rid):
    r = JOINS.get(rid)
    if not r or current_profile() != r["profile"] or r["state"] != "pending":
        abort(404)
    ok = bool((request.get_json(silent=True) or {}).get("ok"))
    r["state"] = "ok" if ok else "denied"
    if ok:
        link_device(r["device"], r["profile"], r["name"], r["kind"])
    push({"type": "join-done", "id": rid, "ok": ok}, profile=r["profile"])
    return jsonify(ok=True)


@app.route("/api/share", methods=["POST"])
def api_share():
    """Envoie un titre / une playlist / un album dans la boîte « Reçus » d'un autre profil."""
    pid = current_profile()
    j = request.get_json(silent=True) or {}
    src, dst = find_profile(pid), find_profile(j.get("to"))
    if not src or not dst or dst["id"] == pid or j.get("kind") not in ("track", "playlist", "album", "artist"):
        abort(400)
    if len(request.data or b"") > 2 * 1024 * 1024:
        abort(413)
    lib = get_lib(dst["id"])
    inbox = lib["data"].get("inbox") or []
    inbox.insert(0, {"id": secrets.token_hex(6), "from": src["name"], "emoji": src.get("emoji") or "🎧", "kind": j["kind"],
                     "item": j.get("item"), "note": str(j.get("note") or "")[:200], "at": time.time() * 1000})
    lib["data"]["inbox"] = inbox[:100]
    lib["rev"] = lib.get("rev", 0) + 1
    save_json(lib_path(dst["id"]), lib)
    push({"type": "lib", "key": "inbox", "value": lib["data"]["inbox"], "rev": lib["rev"], "from": None, "fromName": src["name"]}, profile=dst["id"])
    push({"type": "shared", "from": src["name"], "emoji": src.get("emoji"), "kind": j["kind"], "item": j.get("item")}, profile=dst["id"])
    return jsonify(ok=True)


# ---------------------------------------------------------------- mises à jour de l'appli téléphone
APK_DIR = os.path.join(ROOT, "android")


def app_latest():
    try:
        code = int(open(os.path.join(APK_DIR, "version.txt")).read().strip())
    except Exception:
        return None
    apk = os.path.join(APK_DIR, "Aura.apk")
    if not os.path.exists(apk):
        return None
    return {"code": code, "name": maj.vname(code), "size": os.path.getsize(apk)}


@app.route("/api/errlog")
def api_errlog():
    """Fin du journal du serveur pour le rapport « Signaler un problème » (chemins perso et jetons masqués)."""
    if not is_local():
        return jsonify({}), 403
    try:
        v = int(open(os.path.join(APK_DIR, "version.txt")).read().strip())
    except Exception:
        v = None
    log = ""
    try:
        with open(os.path.join(DATA, "server.log"), encoding="utf-8", errors="replace") as fh:
            lines = fh.read()[-60000:].splitlines()
        keep = [l for l in lines if not re.search(r'" (200|204|206|304) ', l)][-80:]       # on garde surtout les erreurs
        log = "\n".join(keep).replace(os.path.expanduser("~"), "~")
        log = re.sub(r"(token|pin|key)=[^&\s\"]+", r"\1=…", log, flags=re.I)
    except Exception:
        pass
    return jsonify({"v": v, "log": log})


def _reg(path, name, root=None):
    import winreg
    with winreg.OpenKey(root or winreg.HKEY_LOCAL_MACHINE, path) as k:
        return winreg.QueryValueEx(k, name)[0]


def _audio_outputs():
    """Types des sorties audio actives (« Haut-parleurs (Realtek) »). Un nom inconnu peut être un nom choisi par la
    personne (« Casque de … ») : seule la marque est gardée, et seulement si elle est connue."""
    import winreg
    base, out = r"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render", []
    brands = r"Realtek|NVIDIA|Intel|AMD|USB|Focusrite|Steinberg|Logitech|SteelSeries|HyperX|Razer|Corsair|Sony|JBL|Bose|Samsung|Apple|VB-Audio|Voicemeeter"
    kinds = r"haut-parleur|speaker|casque|headphone|headset|écouteur|earphone|num[ée]rique|digital|hdmi|spdif|écran|monitor"
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, base) as k:
        for i in range(winreg.QueryInfoKey(k)[0]):
            try:
                p = base + "\\" + winreg.EnumKey(k, i)
                if _reg(p, "DeviceState") != 1:
                    continue
                name = str(_reg(p + r"\Properties", "{a45c254e-df1c-4efd-8020-67d146a850e0},2"))
                drv = str(_reg(p + r"\Properties", "{b3f8fa53-0004-438e-9003-51a46e139bfc},6"))
                kind, brand = re.search(kinds, name, re.I), re.search(brands, drv, re.I)
                out.append((kind.group(0).capitalize() if kind else "Autre") + (f" ({brand.group(0)})" if brand else ""))
            except OSError:
                continue
    return sorted(set(out))[:8]


@app.route("/api/device")
def api_device():
    """Matériel de ce PC, pour le diagnostic que la personne choisit d'envoyer. Aucun nom de PC ni d'utilisateur."""
    if not is_local():
        abort(403)
    import platform
    d = {}
    if os.name != "nt":
        return jsonify(os=platform.system() + " " + platform.release())
    import ctypes
    try:
        b = sys.getwindowsversion().build
        d["os"] = f"Windows {11 if b >= 22000 else 10} ({b})"
        bios = r"HARDWARE\DESCRIPTION\System\BIOS"
        d["modele"] = (str(_reg(bios, "SystemManufacturer")) + " " + str(_reg(bios, "SystemFamily"))).strip()[:60]
    except OSError:
        pass
    try:
        d["puce"] = str(_reg(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString")).strip()
    except OSError:
        pass
    try:
        class Mem(ctypes.Structure):
            _fields_ = [("n", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [(f"v{i}", ctypes.c_ulonglong) for i in range(7)]
        m = Mem(); m.n = ctypes.sizeof(m)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
        d["ram_go"], d["ram_libre_go"] = round(m.v0 / 2 ** 30, 1), round(m.v1 / 2 ** 30, 1)
    except Exception:
        pass
    try:
        d["sorties"] = _audio_outputs()
    except OSError:
        pass
    return jsonify(d)


@app.route("/api/app/latest")
def api_app_latest():
    return jsonify(app_latest())


@app.route("/api/app/apk")
def api_app_apk():
    if not app_latest():
        abort(404)
    return send_file(os.path.join(APK_DIR, "Aura.apk"), mimetype="application/vnd.android.package-archive",
                     as_attachment=True, download_name="Aura.apk")


@app.route("/api/update")
def api_update():
    """Une version plus récente de Nightloop (PC) est-elle publiée sur GitHub ?"""
    if not is_local():
        abort(403)
    try:
        return jsonify(maj.check(force=request.args.get("force") == "1", beta=request.args.get("beta") == "1"))
    except Exception as ex:
        return jsonify(available=False, mine=maj.mine(), error=str(ex))


@app.route("/api/update/install", methods=["POST"])
def api_update_install():
    # seulement depuis la fenêtre de Nightloop sur ce PC (pas depuis un autre site ouvert dans le navigateur)
    if not is_local() or request.headers.get("Origin") not in (None, request.host_url.rstrip("/")):
        abort(403)
    if not _maj_lock.acquire(blocking=False):
        return jsonify(error="mise à jour déjà en cours"), 409
    try:
        st = maj.install(beta=request.args.get("beta") == "1")
        maj.restart()
    except Exception as ex:
        _maj_lock.release()
        return jsonify(error=str(ex)), 502
    threading.Timer(1, lambda: os._exit(0)).start()
    return jsonify(ok=True, code=st["code"])


@app.route("/api/ytdlp")
def api_ytdlp():
    """État du lecteur YouTube : version utilisée, version installée (après une mise à jour), échecs récents."""
    return jsonify(ytup.status())


@app.route("/api/ytdlp/restart", methods=["POST"])
def api_ytdlp_restart():
    """Redémarre Nightloop pour utiliser le yt-dlp tout juste mis à jour (seulement depuis la fenêtre de Nightloop sur ce PC)."""
    if not is_local() or request.headers.get("Origin") not in (None, request.host_url.rstrip("/")):
        abort(403)
    maj.restart()
    threading.Timer(1, lambda: os._exit(0)).start()
    return jsonify(ok=True)


def _local_post():
    return is_local() and request.headers.get("Origin") in (None, request.host_url.rstrip("/"))


@app.route("/api/backups")
def api_backups():
    if not is_local():
        abort(403)
    return jsonify(backup.listing())


@app.route("/api/backups/now", methods=["POST"])
def api_backups_now():
    if not _local_post():
        abort(403)
    try:
        return jsonify(ok=True, name=backup.make(time.strftime("-%H%M%S")))
    except Exception as ex:
        return jsonify(error=str(ex)), 500


@app.route("/api/backups/restore", methods=["POST"])
def api_backups_restore():
    """Remet une sauvegarde puis redémarre Nightloop (la mémoire du serveur repart des fichiers restaurés)."""
    if not _local_post():
        abort(403)
    try:
        n = backup.restore((request.get_json(silent=True) or {}).get("name"))
    except Exception as ex:
        return jsonify(error=str(ex)), 400
    if os.environ.get("AURA_NO_RESTART") != "1":
        maj.restart()
        threading.Timer(.3, lambda: os._exit(0)).start()
    return jsonify(ok=True, files=n)


@app.route("/api/app/status")
def api_app_status():
    """Téléphones de mon profil dont l'appli est plus ancienne que celle du PC."""
    pid, latest = current_profile(), app_latest()
    if not pid or not latest:
        return jsonify(latest=latest, outdated=[])
    phones = [(k, v) for k, v in PROF["devices"].items() if v.get("profile") == pid and v.get("appv")]
    best = {}                       # un même téléphone peut avoir laissé d'anciennes fiches : on garde la plus récente par nom
    for k, v in phones:
        n = (v.get("name") or "").strip().lower()
        if n not in best or int(v["appv"]) > int(best[n][1]["appv"]):
            best[n] = (k, v)
    if phones and max(int(v["appv"]) for _, v in phones) >= latest["code"] and len(best) > 1:
        best = {}                   # le téléphone est déjà à jour (les autres fiches sont d'anciennes installations)
    out = [{"id": k, "name": v.get("name"), "appv": v.get("appv")} for k, v in best.values() if int(v["appv"]) < latest["code"]]
    return jsonify(latest=latest, outdated=out)


@app.route("/api/profiles/leave", methods=["POST"])
def api_profiles_leave():
    dev = dev_id()
    PROF["devices"].pop(dev, None)
    save_prof()
    with clients_lock:
        if dev in clients:
            clients[dev]["profile"] = None
    broadcast_devices()
    return jsonify(ok=True)


@app.route("/api/profiles/devices")
def api_profiles_devices():
    pid = current_profile()
    if not pid:
        abort(403)
    with clients_lock:
        online = {k for k, v in clients.items() if v.get("profile") == pid}
    return jsonify([{"id": k, "name": v.get("name"), "kind": v.get("kind"), "online": k in online, "me": k == dev_id()}
                    for k, v in PROF["devices"].items() if v.get("profile") == pid])


@app.route("/api/profiles/devices/<dev>", methods=["DELETE"])
def api_profiles_device_remove(dev):
    pid = current_profile()
    if not pid or PROF["devices"].get(dev, {}).get("profile") != pid:
        abort(403)
    PROF["devices"].pop(dev, None)
    save_prof()
    with clients_lock:
        if dev in clients:
            clients[dev]["profile"] = None
            clients[dev]["q"].put({"type": "unlinked"})
    broadcast_devices()
    return jsonify(ok=True)


# ---- appairage d'un nouvel appareil sans QR (appli Android) : validé sur le PC
@app.route("/api/pair/request", methods=["POST"])
def api_pair_request():
    j = request.get_json(silent=True) or {}
    rid, code = secrets.token_hex(8), f"{secrets.randbelow(10000):04d}"
    PAIRS[rid] = {"name": str(j.get("name") or "Téléphone")[:40], "kind": str(j.get("kind") or "phone")[:10],
                  "code": code, "state": "pending", "t": time.time()}
    push({"type": "pair-request", "id": rid, "code": code, "name": PAIRS[rid]["name"], "kind": PAIRS[rid]["kind"]}, local_only=True)
    return jsonify(id=rid, code=code)


@app.route("/api/pair/request/<rid>")
def api_pair_request_state(rid):
    r = PAIRS.get(rid)
    if not r:
        abort(404)
    if r["state"] == "pending" and time.time() - r["t"] > 180:
        r["state"] = "expired"
    out = {"state": r["state"]}
    if r["state"] == "ok" and not r.get("given"):
        r["given"] = True                       # le jeton n'est remis qu'une seule fois
        out["token"] = CFG["token"]
    return jsonify(out)


@app.route("/api/pair/answer/<rid>", methods=["POST"])
def api_pair_answer(rid):
    r = PAIRS.get(rid)
    if not is_local() or not r or r["state"] != "pending":
        abort(404)
    r["state"] = "ok" if (request.get_json(silent=True) or {}).get("ok") else "denied"
    push({"type": "pair-done", "id": rid}, local_only=True)
    return jsonify(ok=True)


@app.route("/api/events")
def api_events():
    dev = request.args.get("device", "")[:64] or dev_id() or secrets.token_hex(6)
    guest = not (is_local() or is_paired())
    kind = "guest" if guest else request.args.get("kind", "pc")
    pid = None if guest else current_profile()
    q = queue.Queue()
    with clients_lock:
        old = clients.get(dev, {})
        clients[dev] = {"q": q, "name": (request.args.get("name") or "Appareil")[:40],
                        "kind": kind, "state": old.get("state"), "profile": pid, "local": is_local(),
                        "appv": int(request.args.get("appv") or 0)}
    if pid and dev in PROF["devices"] and request.args.get("name"):
        PROF["devices"][dev]["name"] = request.args.get("name")[:40]
    if pid and dev in PROF["devices"]:
        PROF["devices"][dev]["seen"] = time.time()
        if prune_dups(dev):
            save_prof()
    if pid and dev in PROF["devices"] and request.args.get("appv"):
        if PROF["devices"][dev].get("appv") != int(request.args.get("appv")):
            PROF["devices"][dev]["appv"] = int(request.args.get("appv"))
            save_prof()
    broadcast_devices()
    if JAM["code"]:
        q.put({"type": "jam", "jam": jam_info()})
    if is_local() and time.time() - JOINLINK["t"] < 90:      # lien de Jam ouvert dans le navigateur avant le lancement de Nightloop
        q.put({"type": "song-link", "id": JOINLINK["id"]} if JOINLINK["id"] else {"type": "jam-link", "url": JOINLINK["url"]})
        JOINLINK["t"] = 0

    def gen():
        try:
            yield "retry: 3000\n\n"
            while True:
                try:
                    msg = q.get(timeout=15)
                    yield f"data: {json.dumps(msg, ensure_ascii=False)}\n\n"
                except queue.Empty:
                    yield ": ping\n\n"
        finally:
            with clients_lock:
                if clients.get(dev, {}).get("q") is q:
                    del clients[dev]
            if guest and dev in JAM["guests"] and dev not in clients:
                JAM["guests"].pop(dev, None)
                broadcast_jam()
            elif JAM["code"] and dev == JAM["host"]:
                broadcast_jam()
            broadcast_devices()
    return Response(gen(), mimetype="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.route("/api/state", methods=["POST"])
def api_state():
    j = request.get_json(silent=True) or {}
    if j.get("device") not in tv.TVS:
        set_state(j.get("device"), j.get("state"))
    return jsonify(ok=True)


def set_state(dev, st, owner=None):
    """Enregistre ce que joue un appareil et prévient les autres (owner : profil qui utilise la télé)."""
    if st:
        st["_at"] = time.time()                           # heure du rapport : la position avance depuis
    with clients_lock:
        c = clients.get(dev)
        if c:
            c["state"] = st
            p = c.get("profile") or owner
            if st and st.get("track") and not st.get("paused") and p:
                ACTIVE[p] = dev
    broadcast_devices()
    discord_rpc.poke()
    if JAM["code"]:
        st = st or {}
        if dev == jam_host() and st.get("track") and not st.get("paused"):
            t = st["track"]
            if not JAM["played"] or JAM["played"][-1]["id"] != t.get("id"):
                JAM["played"].append({k: t.get(k) for k in ("id", "title", "artist", "thumb", "by")})
                JAM["played"] = JAM["played"][-30:]
                JAM["nplayed"] += 1
        broadcast_jam()


@app.route("/api/cmd", methods=["POST"])
def api_cmd():
    j = request.get_json(silent=True) or {}
    frm, to = j.get("from"), j.get("to")
    if to in tv.TVS and to in clients:
        p = clients.get(frm, {}).get("profile")
        if not p or tv.TVS[to].owner not in (None, p):
            abort(403)
        tv.TVS[to].owner = p
    elif clients.get(frm, {}).get("profile") != clients.get(to, {}).get("profile") or not clients.get(to, {}).get("profile"):
        abort(403)                     # on ne pilote que ses propres appareils
    push({"type": "cmd", "cmd": j.get("cmd"), "data": j.get("data"), "from": frm,
          "fromName": clients.get(frm, {}).get("name", "un appareil")}, only=j.get("to"))
    return jsonify(ok=True)

YDL_BASE = {"quiet": True, "no_warnings": True, "noprogress": True}
# YouTube peut bloquer l'IPv6 de la box (« Sign in to confirm you're not a bot ») alors que l'IPv4 passe : on bascule
# alors tout (yt-dlp et lecture des flux) en IPv4 pendant 6 h. YDL_BASE est lu à chaque appel, donc tout suit.
BOT = re.compile(r"confirm you.?re not a bot|sign in to confirm", re.I)
_v4_until = 0


def v4_check():
    global _v4_until
    if _v4_until and time.time() > _v4_until:
        _v4_until = 0
        YDL_BASE.pop("source_address", None)
    return "source_address" in YDL_BASE


def v4_on():
    global _v4_until
    _v4_until = time.time() + 6 * 3600
    YDL_BASE["source_address"] = "0.0.0.0"
    print("YouTube bloque l'IPv6 : passage en IPv4 pour 6 h", flush=True)


import http.client


class _V4Https(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(lambda host, **kw: http.client.HTTPSConnection(host, source_address=("0.0.0.0", 0), **kw), req, context=self._context)


V4 = urllib.request.build_opener(_V4Https())
import sources
VALID_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")

# ---------------------------------------------------------------- utilitaires
_info_cache = {}           # id -> (expire_ts, info dict réduit)
_info_lock = threading.Lock()
_search_cache = {}


def purge_caches():
    """Toutes les 10 minutes : oublie les résultats périmés, sinon ils restent en mémoire tant que Nightloop tourne."""
    while True:
        time.sleep(600)
        for c in (_info_cache, _search_cache, sources._cache, getattr(music, "_cache", {}) if music else {}):
            now = time.time()
            for k, v in list(c.items()):
                if v[0] < now:
                    c.pop(k, None)


threading.Thread(target=purge_caches, daemon=True).start()


def check_id(vid):
    if not VALID_ID.match(vid or "") and not sources.is_ext(vid):
        abort(400)
    return vid


def thumb(vid):
    return f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"


NOISE = re.compile(r"\s*[\(\[](official|officiel|clip|video|vidéo|audio|lyrics?|paroles|visualizer|visualiser|hd|hq|4k|music video|lyric video|audio officiel|clip officiel)[^\)\]]*[\)\]]", re.I)


def split_title(title, channel):
    """'Artiste - Titre (Official Video)' -> (artiste, titre propre)."""
    t = NOISE.sub("", title or "").strip()
    t = re.sub(r"\s*\|\s*.*$", "", t).strip()
    ch = (channel or "").replace(" - Topic", "").replace("VEVO", "").strip()
    m = re.match(r"^(.+?)\s+[-–—]\s+(.+)$", t)
    if m:
        return m.group(1).strip(), m.group(2).strip()
    return ch or "Artiste inconnu", t


def to_track(e):
    vid = e.get("id")
    if not vid or not VALID_ID.match(vid):
        return None
    dur = e.get("duration")
    if dur and dur > 60 * 20:          # on écarte les mix d'1h, lives interminables…
        return None
    artist, title = split_title(e.get("title"), e.get("channel") or e.get("uploader"))
    return {
        "id": vid, "title": title, "artist": artist,
        "raw": e.get("title"), "channel": e.get("channel") or e.get("uploader") or "",
        "duration": dur or 0, "thumb": thumb(vid),
        "views": e.get("view_count") or 0,
    }


def get_info(vid):
    """Résout les URLs de flux (audio + vidéo seule) — mis en cache ~4 h."""
    now = time.time()
    with _info_lock:
        c = _info_cache.get(vid)
        if c and c[0] > now:
            return c[1]
    if vid.startswith("rs_"):
        url = sources.page_url(vid)
        data = {"audio_url": url, "audio_headers": dict(sources.UA), "audio_ext": url.split("?")[0].rsplit(".", 1)[-1][:4],
                "video_url": None, "video_headers": {}, "video_height": None, "duration": None, "title": "", "channel": ""}
        with _info_lock:
            _info_cache[vid] = (now + 24 * 3600, data)
        return data
    fmt = "bestaudio[ext=m4a]/bestaudio" if not vid.startswith(("sc_", "sp_")) else "bestaudio[protocol=https][ext=mp3]/bestaudio[protocol=https]/bestaudio[protocol=http]/bestaudio"
    v4 = v4_check()
    try:
        try:
            with yt_dlp.YoutubeDL({**YDL_BASE, "format": fmt}) as y:
                i = y.extract_info(sources.page_url(vid), download=False)
        except Exception as ex:
            if v4 or not BOT.search(str(ex)):
                raise
            v4_on(); v4 = True                            # IPv6 bloquée : on réessaie en IPv4
            with yt_dlp.YoutubeDL({**YDL_BASE, "format": fmt}) as y:
                i = y.extract_info(sources.page_url(vid), download=False)
    except Exception as ex:
        if not vid.startswith(("sc_", "sp_")) and not GONE.search(str(ex)) and online(3):
            ytup.fail()                                   # YouTube a peut-être changé : yt-dlp se met à jour
        raise
    fmts = i.get("formats") or []
    vids = [f for f in fmts if f.get("vcodec") not in (None, "none") and f.get("acodec") in (None, "none")
            and f.get("ext") == "mp4" and f.get("protocol") in ("https", "http") and (f.get("height") or 0) <= 1080 and str(f.get("vcodec", "")).startswith("avc1")]
    vids.sort(key=lambda f: (f.get("height") or 0, f.get("tbr") or 0))
    video = vids[-1] if vids else None
    data = {
        "audio_url": i["url"], "audio_headers": i.get("http_headers") or {},
        "audio_ext": i.get("ext"), "audio_kbps": round(i.get("abr") or i.get("tbr") or 0), "audio_codec": (i.get("acodec") or "").split(".")[0],
        "video_url": video["url"] if video else None,
        "video_headers": (video or {}).get("http_headers") or {},
        "video_height": (video or {}).get("height"),
        "duration": i.get("duration"),
        "title": i.get("title"), "channel": i.get("channel"),
        # YouTube (client TV) : l'adresse n'est utilisable qu'à partir de cette heure (~5 s après), sinon 403
        "available_at": max(i.get("available_at") or 0, (video or {}).get("available_at") or 0),
        "v4": v4,                                        # adresse obtenue en IPv4 : elle doit être lue en IPv4
    }
    with _info_lock:
        _info_cache[vid] = (now + (15 * 60 if vid.startswith(("sc_", "sp_")) else 4 * 3600), data)
    return data


def downloaded_file(vid):
    """MP3 déjà téléchargé sur ce PC (Musique/Aura) : on le lit directement, sans passer par Internet."""
    st = _downloads.get(vid) or {}
    p = st.get("file") if st.get("state") == "done" else DLMAP.get(vid)
    return p if p and os.path.isfile(p) and os.path.getsize(p) > 0 else None


def cached_audio(vid):
    hits = [p for p in glob.glob(os.path.join(CACHE, vid + ".*")) if not p.endswith((".part", ".ytdl", ".temp")) and "Frag" not in p and ".part" not in p]
    return hits[0] if hits else None


_prefetching = set()


def prefetch(vid, wait=False):
    if cached_audio(vid) or downloaded_file(vid) or vid.startswith("rs_"):
        return
    if vid in _prefetching:
        while wait and vid in _prefetching:
            time.sleep(.2)
        return
    _prefetching.add(vid)
    try:
        with yt_dlp.YoutubeDL({**YDL_BASE, "format": "bestaudio[ext=m4a]/bestaudio",
                               "outtmpl": os.path.join(CACHE, vid + ".%(ext)s")}) as y:
            y.download([sources.page_url(vid)])
    except Exception as ex:
        print("prefetch failed", vid, ex)
    finally:
        _prefetching.discard(vid)


def wait_ready(info):
    """Attend que YouTube accepte l'adresse du flux (champ available_at de yt-dlp, quelques secondes au plus)."""
    w = (info.get("available_at") or 0) - time.time()
    if w > 0:
        time.sleep(min(w + .3, 12))


def proxy(url, headers, ctype_default, v4=False):
    """Proxy HTTP avec support Range (seek), même origine -> Web Audio + canvas OK."""
    h = {k: v for k, v in headers.items() if k.lower() in ("user-agent", "accept-language", "accept")}
    rng = request.headers.get("Range")
    if rng:
        h["Range"] = rng
    up = (V4.open if v4 else urllib.request.urlopen)(urllib.request.Request(url, headers=h), timeout=20)
    out = {"Accept-Ranges": "bytes", "Content-Type": up.headers.get("Content-Type", ctype_default),
           "Cache-Control": "no-store"}
    for k in ("Content-Length", "Content-Range"):
        if up.headers.get(k):
            out[k] = up.headers[k]

    def gen():
        try:
            while True:
                chunk = up.read(64 * 1024)
                if not chunk:
                    break
                yield chunk
        finally:
            up.close()
    return Response(stream_with_context(gen()), status=up.status, headers=out, direct_passthrough=True)


# ---------------------------------------------------------------- JAM (écoute entre amis)
def _qr(url):
    try:
        import qrcode, qrcode.image.svg, io
        img = qrcode.make(url, image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=1)
        buf = io.BytesIO(); img.save(buf); return buf.getvalue().decode("utf-8")
    except Exception:
        return None


JOINLINK = {"url": "", "id": "", "t": 0}
OPEN_PAGE = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Jam · Nightloop</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#060608;color:#f5f5f7;font-family:system-ui;text-align:center;padding:24px;box-sizing:border-box}
i{display:block;width:90px;height:90px;margin:0 auto 24px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,#8b5cf6 45%,#ec4899);box-shadow:0 0 60px #8b5cf6}
h1{font-weight:800;letter-spacing:-.03em;margin:0 0 8px}p{opacity:.7;margin:0 0 26px;line-height:1.5}
a{display:block;max-width:320px;margin:0 auto 12px;padding:16px 22px;border-radius:99px;font-weight:700;text-decoration:none;color:#fff;background:rgba(255,255,255,.1)}a.p{background:#fff;color:#000}</style>
<div><i></i><h1>Jam de @@NAME@@</h1><p>Rejoins avec ton compte dans l'appli Nightloop,<br>ou directement ici.</p>
<a class=p href="@@APP@@">Ouvrir dans Nightloop</a><a href="@@WEB@@">Continuer dans le navigateur</a></div>
<script>setTimeout(function(){location.href=document.querySelector('a.p').href},400);
if(!/Android/.test(navigator.userAgent)){var t=setTimeout(function(){if(document.hasFocus())location.replace("@@WEB@@")},6000);addEventListener('blur',function(){clearTimeout(t)});addEventListener('click',function(){clearTimeout(t)})}</script>"""


@app.route("/jam/<code>")
def jam_join_page(code):
    if not JAM["code"] or not same(code.upper(), JAM["code"]):
        return Response(page_lang(LOCKED_PAGE.replace("Appareil non connecté", "Cette Jam est terminée"), LOCKED_EN), status=404, mimetype="text/html")
    ua = request.headers.get("User-Agent", "")
    if request.args.get("web") != "1" and ("Android" in ua or "Windows" in ua):      # appli installée : elle s'ouvre, sinon le navigateur prend le relais
        host = f"{lan_ip()}:{PORT}"
        web = f"http://{host}/jam/{JAM['code']}?web=1"
        path = f"jam/{host}/{JAM['code']}"
        to = f"intent://{path}#Intent;scheme=aura;package=com.aura.app;S.browser_fallback_url={urllib.parse.quote(web, safe='')};end" if "Android" in ua else f"aura://{path}"
        name = re.sub(r"[<>&\"]", "", jam_host_label()[0])
        return Response(page_lang(OPEN_PAGE, OPEN_EN).replace("@@NAME@@", name).replace("@@APP@@", to).replace("@@WEB@@", web), mimetype="text/html")
    r = redirect("/?jam=1")
    r.set_cookie("aura_jam", JAM["code"], max_age=12 * 3600, httponly=True, samesite="Lax")
    return r


JAM_LINK = re.compile(r"^http://[\d.]{7,15}:\d{2,5}/jam/[A-Z0-9]{6}$")


@app.route("/api/jam/open", methods=["POST"])
def api_jam_open():
    """Lien aura:// cliqué sur ce PC : la fenêtre Nightloop ouverte propose de rejoindre."""
    u = str((request.get_json(silent=True) or {}).get("url") or "")
    if not is_local() or not JAM_LINK.match(u):
        abort(403)
    with clients_lock:
        there = any(v.get("local") for v in clients.values())
    if there:
        push({"type": "jam-link", "url": u}, local_only=True)
    else:
        JOINLINK.update(url=u, id="", t=time.time())
    return jsonify(ok=True)


@app.route("/api/song/open", methods=["POST"])
def api_song_open():
    """Lien aura://s/<identifiant> cliqué sur ce PC : le son s'ouvre dans la fenêtre de Nightloop."""
    i = str((request.get_json(silent=True) or {}).get("id") or "")
    if not is_local() or not re.fullmatch(r"[\w-]{11}", i):
        abort(403)
    with clients_lock:
        there = any(v.get("local") for v in clients.values())
    if there:
        push({"type": "song-link", "id": i}, local_only=True)
    else:
        JOINLINK.update(url="", id=i, t=time.time())
    return jsonify(ok=True)


TRIES = {}


@app.route("/api/jam/enter", methods=["POST"])
def api_jam_enter():
    """Une autre appli Nightloop veut rejoindre : Jam publique, mot de passe, ou code (lien / QR)."""
    if not JAM["code"]:
        abort(404)
    j, ip, now = request.get_json(silent=True) or {}, request.remote_addr, time.time()
    if len(TRIES) > 500:
        TRIES.clear()
    bad = TRIES[ip] = [t for t in TRIES.get(ip, []) if now - t < 60]
    if len(bad) >= 6:
        return jsonify(error="wait"), 429
    code, pwd = str(j.get("code") or "").upper(), str(j.get("pwd") or "")
    if same(code, JAM["code"]) if code else not JAM["pwd"] or same(pwd, JAM["pwd"]):
        return jsonify(key=JAM["code"], name=jam_host_label()[0])
    if code or pwd:
        bad.append(now)
    return jsonify(error="code" if code else "pwd"), 403


def near_info():
    """Ce que les autres Nightloop du réseau voient de la Jam d'ici."""
    return {"name": jam_host_label()[0], "n": len(JAM["guests"]) + 1, "lock": bool(JAM["pwd"])} if JAM["code"] else None


@app.route("/api/jam/near")
def api_jam_near():
    """Jams ouvertes sur le réseau."""
    if not (is_local() or is_paired()):
        abort(403)
    out, sk = {}, socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    if JAM["code"]:
        out[lan_ip(), str(PORT)] = {"host": lan_ip(), "port": str(PORT), "jam": near_info()}
    try:
        sk.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sk.settimeout(.3)
        ip = lan_ip()
        for t in {"255.255.255.255", ip.rsplit(".", 1)[0] + ".255"}:
            try:
                sk.sendto(b"AURA?", (t, 5174))
            except OSError:
                pass
        end = time.time() + 1.4
        while time.time() < end:
            try:
                data, addr = sk.recvfrom(1024)
                r = json.loads(data)
            except (socket.timeout, ValueError, OSError):
                continue
            if isinstance(r, dict) and isinstance(r.get("jam"), dict):
                out.setdefault((addr[0], str(r.get("port"))), {"host": addr[0], "port": str(r.get("port")), "jam": r["jam"]})
    finally:
        sk.close()
    return jsonify(list(out.values()))


@app.route("/jam/leave")
def jam_leave():
    r = Response(page_lang(LOCKED_PAGE.replace("Appareil non connecté", "Tu as quitté la Jam 👋"), LOCKED_EN), mimetype="text/html")
    r.delete_cookie("aura_jam")
    return r


@app.route("/api/jam")
def api_jam():
    info = jam_info()
    if info:
        info["chat"] = JAM["chat"][-80:]
        info["game"] = jamplus.current_game()
        if is_local() or is_paired():
            info["svg"] = _qr(info["url"])
    return jsonify(info)


@app.route("/api/jam/start", methods=["POST"])
def api_jam_start():
    if not (is_local() or is_paired()):
        abort(403)
    j = request.get_json(silent=True) or {}
    if JAM["code"] and JAM["profile"] and JAM["profile"] != (clients.get(j.get("device"), {}).get("profile") or current_profile()):
        return jsonify(error="busy", name=jam_host_label()[0]), 409        # un autre profil de ce PC a déjà sa Jam
    if not JAM["code"]:
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        JAM.update(code="".join(secrets.choice(alphabet) for _ in range(6)), guests={}, started=time.time(), control=True,
                   chat=[], votes={}, tracks={}, played=[], pwd=str(j.get("pwd") or "").strip()[:30], **jamplus.fresh())
    JAM["card"] = clean_card(j.get("card"))
    JAM["host"] = j.get("device")
    JAM["profile"] = clients.get(j.get("device"), {}).get("profile") or current_profile()
    broadcast_jam()
    return api_jam()


@app.route("/api/jam/stop", methods=["POST"])
def api_jam_stop():
    if not (is_local() or is_paired()):
        abort(403)
    if JAM["code"]:
        push({"type": "jam-recap", "recap": jamplus.recap()})
    JAM.update(code=None, host=None, profile=None, pwd="", card=None, guests={}, chat=[], votes={}, tracks={}, played=[], **jamplus.fresh())
    push({"type": "jam", "jam": None})
    return jsonify(ok=True)


@app.route("/api/jam/settings", methods=["POST"])
def api_jam_settings():
    if not (is_local() or is_paired()):
        abort(403)
    j = request.get_json(silent=True) or {}
    on = bool(j.get("control"))
    if "pwd" in j:                                     # Jam privée (mot de passe) ou publique
        JAM["pwd"] = str(j["pwd"] or "").strip()[:30]
    elif "card" in j:
        JAM["card"] = clean_card(j["card"])
    elif "sort" in j:                                  # file triée par les votes
        JAM["sort"] = bool(j["sort"])
    elif "limit" in j:                                 # sons en attente par personne (0 = illimité)
        JAM["limit"] = min(10, max(0, int(j["limit"] or 0)))
    elif j.get("gid"):                                   # un invité en particulier
        g = JAM["guests"].get(j["gid"])
        if g:
            g["control"] = on
    else:                                              # tout le monde (et les prochains arrivants)
        JAM["control"] = on
        for g in JAM["guests"].values():
            g["control"] = on
    broadcast_jam()
    return jsonify(ok=True)


def _guest():
    j = request.get_json(silent=True) or {}
    if not JAM["code"]:
        abort(404)
    g = JAM["guests"].get(j.get("gid"))
    if not g:
        if is_local() or is_paired():
            hname, hemoji = jam_host_label()
            g = {"name": hname, "emoji": hemoji, "host": True}
        else:
            g = {"name": "Un ami", "emoji": "🎧"}
    return j, g


@app.route("/api/jam/join", methods=["POST"])
def api_jam_join():
    j, _ = _guest()
    gid = str(j.get("gid", ""))[:64]
    if gid:
        old = JAM["guests"].get(gid, {})
        JAM["guests"][gid] = {"name": str(j.get("name") or "").strip()[:24] or "Un ami", "emoji": str(j.get("emoji") or "🎧")[:4],
                              "control": old.get("control", JAM["control"]), "card": clean_card(j.get("card"))}
        JAM["names"][gid] = JAM["guests"][gid]["name"]
        push({"type": "jam-event", "kind": "join", "by": JAM["guests"][gid]})
        broadcast_jam()
    return jsonify(jam_info())


@app.route("/api/jam/add", methods=["POST"])
def api_jam_add():
    j, g = _guest()
    t = j.get("track") or {}
    if not VALID_ID.match(str(t.get("id", ""))) and not sources.is_ext(str(t.get("id", ""))):
        abort(400)
    gid = str(j.get("gid", ""))[:64]
    if gid in JAM["guests"] and jamplus.over_limit(gid):
        return jsonify(error="limit", limit=JAM["limit"]), 429
    t["by"] = g["name"]
    m = jam_track_meta(t, g["name"], g.get("emoji"), added=True)
    if not m.get("gid") and gid in JAM["guests"] and m.get("by") == g["name"]:
        m["gid"] = gid
    m["addedAt"] = time.time()
    broadcast_jam()
    push({"type": "cmd", "cmd": "queue", "data": {"track": t, "front": False, "jam": True}, "from": j.get("gid"), "fromName": g["name"]}, only=jam_host())
    push({"type": "jam-event", "kind": "add", "by": g, "track": t}, exclude=jam_host())
    return jsonify(ok=True)


@app.route("/api/jam/cmd", methods=["POST"])
def api_jam_cmd():
    j, g = _guest()
    can = is_local() or is_paired() or JAM["guests"].get(j.get("gid"), {}).get("control", JAM["control"])
    if not can or j.get("cmd") not in ("toggle", "next", "prev", "seek"):
        abort(403)
    push({"type": "cmd", "cmd": j["cmd"], "data": j.get("data"), "from": j.get("gid"), "fromName": g["name"]}, only=jam_host())
    return jsonify(ok=True)


@app.route("/api/jam/chat", methods=["POST"])
def api_jam_chat():
    j, g = _guest()
    text = str(j.get("text") or "").strip()[:300]
    if not text:
        abort(400)
    m = {"id": secrets.token_hex(4), "gid": str(j.get("gid", ""))[:64], "name": g["name"], "emoji": g.get("emoji", "🎧"),
         "host": bool(g.get("host")), "text": text, "at": time.time()}
    JAM["chat"].append(m)
    JAM["msgs"][g["name"]] = JAM["msgs"].get(g["name"], 0) + 1
    JAM["chat"] = JAM["chat"][-150:]
    push({"type": "jam-chat", "msg": m})
    return jsonify(ok=True)


@app.route("/api/jam/vote", methods=["POST"])
def api_jam_vote():
    j, g = _guest()
    t = j.get("track") or {}
    gid = str(j.get("gid", ""))[:64]
    v = int(j.get("v") or 0)
    if not gid or v not in (-1, 0, 1) or not jam_track_meta(t):
        abort(400)
    votes = JAM["votes"].setdefault(t["id"], {})
    if v:
        votes[gid] = v
    else:
        votes.pop(gid, None)
    broadcast_jam()
    return jsonify(ok=True)


@app.route("/api/jam/react", methods=["POST"])
def api_jam_react():
    j, g = _guest()
    JAM["reacts"][g["name"]] = JAM["reacts"].get(g["name"], 0) + 1
    push({"type": "react", "emoji": str(j.get("emoji", "🔥"))[:4], "by": g})
    return jsonify(ok=True)


jamplus.init(app, types.SimpleNamespace(
    JAM=JAM, push=push, clients=clients, guest=_guest, admin=lambda: is_local() or is_paired(), jam_host=jam_host, jam_host_label=jam_host_label,
    jam_board=jam_board, jam_track_meta=jam_track_meta, broadcast_jam=broadcast_jam,
    valid_track=lambda t: isinstance(t, dict) and bool(VALID_ID.match(str(t.get("id", ""))) or sources.is_ext(str(t.get("id", ""))))))


tv.init(app, types.SimpleNamespace(
    PORT=PORT, CACHE=CACHE, ACTIVE=ACTIVE, clients=clients, clients_lock=clients_lock, push=push, set_state=set_state, broadcast_devices=broadcast_devices, lan_ip=lan_ip,
    check_id=check_id, downloaded_file=downloaded_file, cached_audio=cached_audio, prefetch=prefetch,
    radio=lambda vid: music.radio(vid) if music and not sources.is_ext(vid) else [], stream=lambda vid: api_stream(vid), img=lambda: api_img()))


# ---------------------------------------------------------------- Aura.exe (icône près de l'horloge)
def _tray_target():
    """L'appareil à piloter : la fenêtre de Nightloop de ce PC, de préférence celle qui joue."""
    with clients_lock:
        loc = [(k, v) for k, v in clients.items() if v.get("local") and v.get("kind") == "pc"]
    loc.sort(key=lambda kv: (bool((kv[1].get("state") or {}).get("track")), kv[0] in ACTIVE.values()), reverse=True)
    return loc[0] if loc else (None, {})


@app.route("/api/tray", methods=["GET", "POST"])
def api_tray():
    if not is_local() or request.headers.get("Origin") not in (None, request.host_url.rstrip("/")):
        abort(403)
    dev, c = _tray_target()
    if request.method == "POST":
        cmd = request.args.get("cmd")
        if not dev or cmd not in ("toggle", "next", "prev"):
            abort(409)
        push({"type": "cmd", "cmd": cmd, "data": {}, "from": None, "fromName": "Nightloop"}, only=dev)
    st = c.get("state") or {}
    t = st.get("track") or {}
    # une ligne par info : l'exe n'a pas besoin de lire du JSON
    return Response("\n".join([t.get("title", ""), t.get("artist", ""), "pause" if st.get("paused", True) else "play"]), mimetype="text/plain")


@app.route("/api/hotkeys", methods=["POST"])
def api_hotkeys():
    """Raccourcis globaux : seule la fenêtre de Nightloop de ce PC peut les activer ou les couper."""
    if not is_local() or request.headers.get("Origin") not in (None, request.host_url.rstrip("/")):
        abort(403)
    hotkeys.enable((request.get_json(silent=True) or {}).get("on"))
    time.sleep(.15)
    return jsonify(ok=True, failed=hotkeys.failed())


@app.route("/api/discord", methods=["POST"])
def api_discord():
    """Activité Discord : seule la fenêtre de Nightloop de ce PC peut l'activer ou la couper."""
    if not is_local() or request.headers.get("Origin") not in (None, request.host_url.rstrip("/")):
        abort(403)
    discord_rpc.enable((request.get_json(silent=True) or {}).get("on"))
    time.sleep(.3)
    return jsonify(discord_rpc.status())


def _presence_state():
    """Ce qu'écoute le propriétaire de ce PC (profil de la fenêtre de Nightloop locale), sur n'importe lequel de ses
    appareils : PC, téléphone relié, télé. Jamais les sons d'un autre profil."""
    with clients_lock:
        profs = {v.get("profile") for v in clients.values() if v.get("local") and v.get("kind") == "pc"}
        profs.discard(None)
        if not profs and not any(v.get("local") and v.get("kind") == "pc" for v in clients.values()):
            return None
        cands = [(k, v.get("state")) for k, v in clients.items()
                 if (v.get("profile") in profs if profs else (v.get("local") and v.get("kind") == "pc"))]
        active = {ACTIVE.get(p) for p in profs}
    playing = [(k, s) for k, s in cands if s and s.get("track") and not s.get("paused")]
    if not playing:
        return None
    playing.sort(key=lambda kv: (kv[0] in active, kv[1].get("_at", 0)), reverse=True)
    st = dict(playing[0][1])
    st["t"] = float(st.get("t") or 0) + max(0, time.time() - st.get("_at", time.time()))
    return st


def _hotkey(k):
    dev, _ = _tray_target()
    if dev:
        push({"type": "hotkey", "k": k}, only=dev)


# ---------------------------------------------------------------- routes
@app.route("/")
def index():
    r = send_from_directory(os.path.join(STATIC, "en") if ui_lang() == "en" else STATIC, "index.html")
    r.headers["Cache-Control"] = "no-cache"
    return r


@app.route("/static/<path:p>")
def static_files(p):
    r = send_from_directory(STATIC, p)
    r.headers["Cache-Control"] = "no-cache"
    return r


@app.route("/api/search")
def api_search():
    q = (request.args.get("q") or "").strip()
    n = min(int(request.args.get("n", 24)), 40)
    if not q:
        return jsonify([])
    if music and request.args.get("src") != "yt":
        try:
            res = music.search_songs(q, n)
            if res:
                return jsonify(res)
        except Exception as ex:
            print("music search", ex)
    key = (q.lower(), n)
    if key in _search_cache and _search_cache[key][0] > time.time():
        return jsonify(_search_cache[key][1])
    with yt_dlp.YoutubeDL({**YDL_BASE, "extract_flat": True}) as y:
        r = y.extract_info(f"ytsearch{n}:{q}", download=False)
    tracks = [t for t in (to_track(e) for e in r.get("entries") or []) if t]
    _search_cache[key] = (time.time() + 1800, tracks)
    return jsonify(tracks)


def _music(fn, *a):
    if not music:
        abort(503)
    try:
        return jsonify(fn(*a))
    except Exception as ex:
        print("music", fn.__name__, ex)
        abort(502)


@app.route("/api/music/search")
def api_music_search():
    q = (request.args.get("q") or "").strip()
    return _music(music.search_all, q) if q else jsonify({})


@app.route("/api/music/artist/<aid>")
def api_music_artist(aid):
    if not re.match(r"^[\w-]{10,40}$", aid):
        abort(400)
    return _music(music.artist, aid)


@app.route("/api/music/artist/<aid>/<kind>")
def api_music_artist_albums(aid, kind):
    if kind not in ("albums", "singles") or not re.match(r"^[\w-]{10,40}$", aid):
        abort(400)
    return _music(music.artist_albums, aid, kind)


@app.route("/api/music/album/<bid>")
def api_music_album(bid):
    if not re.match(r"^[\w-]{10,60}$", bid):
        abort(400)
    return _music(music.album, bid)


@app.route("/api/music/playlist/<pid>")
def api_music_playlist(pid):
    if not re.match(r"^[\w-]{10,80}$", pid):
        abort(400)
    return _music(music.playlist, pid)


@app.route("/api/music/podcasts")
def api_music_podcasts():
    q = (request.args.get("q") or "podcast").strip()
    f_yt = sources.pool.submit(music.search_podcasts, q) if music else None
    try:
        apple = sources.it_search(q)
    except Exception as ex:
        print("itunes", ex)
        apple = []
    try:
        yt = f_yt.result(timeout=20) if f_yt else {"podcasts": [], "episodes": []}
    except Exception as ex:
        print("music podcasts", ex)
        yt = {"podcasts": [], "episodes": []}
    return jsonify({**yt, "podcasts": sources.merge_podcasts(yt.get("podcasts"), apple)})


@app.route("/api/music/podcast/<pid>")
def api_music_podcast(pid):
    if re.match(r"^it\d{3,15}$", pid):
        try:
            return jsonify(sources.rss_podcast(pid))
        except Exception as ex:
            print("rss", pid, ex)
            abort(502)
    if not re.match(r"^[\w-]{10,80}$", pid):
        abort(400)
    return _music(music.podcast, pid)


# ---------------------------------------------------------------- envoi par câble USB (PC -> téléphone)
import usb


def usb_fetch(vid):
    p = cached_audio(vid)
    if p:
        return p
    if vid.startswith("rs_"):
        url = sources.page_url(vid)
        ext = os.path.splitext(url.split("?")[0])[1].lower()
        return usb.fetch_direct(url, os.path.join(CACHE, vid + (ext if ext in (".mp3", ".m4a", ".aac", ".ogg") else ".mp3")))
    prefetch(vid, wait=True)
    return cached_audio(vid)


@app.route("/api/usb/send", methods=["POST"])
def api_usb_send():
    if not is_local():
        abort(403)
    j = request.get_json(silent=True) or {}
    tracks = [t for t in (j.get("tracks") or []) if isinstance(t, dict) and (VALID_ID.match(str(t.get("id", ""))) or sources.is_ext(str(t.get("id", ""))))]
    return jsonify(usb.start(tracks[:3000], usb_fetch))


@app.route("/api/usb/status")
def api_usb_status():
    return jsonify(usb.status())


@app.route("/api/usb/stop", methods=["POST"])
def api_usb_stop():
    if not is_local():
        abort(403)
    usb.stop()
    return jsonify(ok=True)


@app.route("/api/usb/seen", methods=["POST"])
def api_usb_seen():
    usb.STATE["seen"] = True
    return jsonify(ok=True)


@app.route("/api/phone/have", methods=["POST"])
def api_phone_have():
    if not (is_local() or is_paired()):
        abort(403)
    ids = (request.get_json(silent=True) or {}).get("ids") or []
    usb.PHONE_HAVE.update(str(x) for x in ids[:20000])
    return jsonify(ok=True, n=len(usb.PHONE_HAVE))


@app.route("/api/sc/search")
def api_sc_search():
    q = (request.args.get("q") or "").strip()
    if not q:
        return jsonify([])
    try:
        return jsonify((sources.ia_search if request.args.get("src") == "ia" else sources.sc_search)(q, min(int(request.args.get("n", 12)), 30)))
    except Exception as ex:
        print("soundcloud", ex)
        return jsonify([])


@app.route("/api/import")
def api_import():
    """Lit une playlist publique Spotify, Deezer ou YouTube."""
    try:
        r = sources.import_list((request.args.get("url") or "").strip())
        if r and r.get("yt"):
            r = music.playlist_all(r["yt"])
    except Exception as ex:
        print("import", ex)
        return jsonify(error="Playlist illisible. Vérifie qu'elle est publique."), 502
    if not r:
        return jsonify(error="Lien non reconnu. Nightloop lit les playlists Spotify, Deezer et YouTube."), 400
    return jsonify(r)


@app.route("/api/translate", methods=["POST"])
def api_translate():
    j = request.get_json(silent=True) or {}
    text = (j.get("text") or "")[:6000]
    if not text.strip():
        return jsonify(text="", src="")
    try:
        return jsonify(sources.translate(text, j.get("to") or "fr"))
    except Exception as ex:
        print("translate", ex)
        abort(502)


@app.route("/api/radio/<vid>")
def api_radio(vid):
    """Mix YouTube (RD) = morceaux similaires -> autoplay façon radio."""
    check_id(vid)
    if sources.is_ext(vid):
        return jsonify([])
    if music:
        try:
            res = music.radio(vid)
            if res:
                return jsonify(res)
        except Exception as ex:
            print("music radio", ex)
    try:
        with yt_dlp.YoutubeDL({**YDL_BASE, "extract_flat": True, "playlistend": 30}) as y:
            r = y.extract_info(f"https://www.youtube.com/watch?v={vid}&list=RD{vid}", download=False)
        tracks = [t for t in (to_track(e) for e in r.get("entries") or []) if t and t["id"] != vid]
    except Exception as ex:
        print("radio failed", ex)
        tracks = []
    return jsonify(tracks)


@app.route("/api/stream/<vid>")
def api_stream(vid):
    check_id(vid)
    dl = downloaded_file(vid)
    # net=1 : la lecture a commencé avant le téléchargement. On ne change pas de fichier en route : pas le même format,
    # la fin du son se bloquerait. Le fichier téléchargé ne sert alors que si Internet ne répond pas, au tout début.
    if dl and request.args.get("net"):
        try:
            return _stream_net(vid)
        except Exception:
            if not re.match(r"bytes=0-|$", request.headers.get("Range", "")):
                raise
    if dl:
        return send_file(dl, conditional=True, mimetype=mimetypes.guess_type(dl)[0] or "audio/mpeg")
    return _stream_net(vid)


def _stream_net(vid):
    if vid.startswith(("sc_", "sp_")) and not cached_audio(vid):
        prefetch(vid, wait=True)          # SoundCloud = flux HLS découpé -> fichier complet d'abord (quelques secondes)
    p = cached_audio(vid)
    if p:
        return send_file(p, conditional=True, mimetype=mimetypes.guess_type(p)[0] or "audio/mp4")
    try:
        info = get_info(vid)
        wait_ready(info)
        return proxy(info["audio_url"], info["audio_headers"], "audio/mp4", info.get("v4"))
    except urllib.error.HTTPError as ex:
        if ex.code == 403:                          # URL expirée -> on retente une fois
            _info_cache.pop(vid, None)
            info = get_info(vid)
            wait_ready(info)
            return proxy(info["audio_url"], info["audio_headers"], "audio/mp4", info.get("v4"))
        raise


GONE = re.compile(r"unavailable|private|removed|terminated|copyright|not available|does not exist|members|sign in to confirm your age|age.restricted|404", re.I)


def online(timeout=4):
    for u in ("https://www.gstatic.com/generate_204", "https://1.1.1.1/cdn-cgi/trace"):
        try:
            urllib.request.urlopen(u, timeout=timeout).close()
            return True
        except Exception:
            pass
    return False


def local_quality(p, src):
    return {"src": src, "codec": os.path.splitext(p)[1][1:].lower().replace("m4a", "aac").replace("webm", "opus"), "bytes": os.path.getsize(p)}


@app.route("/api/playable/<vid>")
def api_playable(vid):
    """Après une panne de lecture : le titre est-il lisible (ok), introuvable (gone), ou le réseau est-il en cause (net) ?
    Donne aussi la qualité du son (téléchargé, en cache ou en ligne)."""
    check_id(vid)
    dl, ca = downloaded_file(vid), cached_audio(vid)
    if dl or ca:
        return jsonify(state="ok", q=local_quality(dl or ca, "download" if dl else "cache"))
    if request.args.get("fresh") == "1":
        _info_cache.pop(vid, None)
    try:
        i = get_info(vid)
        return jsonify(state="ok", q={"src": "stream", "codec": {"mp4a": "aac"}.get(i.get("audio_codec"), i.get("audio_codec") or i.get("audio_ext") or ""), "kbps": i.get("audio_kbps") or 0})
    except Exception as ex:
        if not online():
            return jsonify(state="net")
        if BOT.search(str(ex)):                          # YouTube limite ce PC pour l'instant : ce n'est pas le son qui manque
            return jsonify(state="busy", why=str(ex)[:200])
        return jsonify(state="gone" if GONE.search(str(ex)) else "err", why=str(ex)[:200])


@app.route("/api/prepare/<vid>")
def api_prepare(vid):
    """Résout l'info + pré-télécharge en arrière-plan (morceau suivant)."""
    check_id(vid)
    if downloaded_file(vid) or cached_audio(vid):
        return jsonify(ok=True, local=True)      # déjà sur le disque : aucune requête à faire
    if request.args.get("fresh") == "1":         # la lecture vient d'échouer : on redemande une adresse
        _info_cache.pop(vid, None)
    pool.submit(get_info, vid)
    if request.args.get("light") != "1":
        pool.submit(prefetch, vid)
    return jsonify(ok=True)


@app.route("/api/img")
def api_img():
    """Proxy des pochettes (pour lire les pixels -> couleurs dynamiques)."""
    u = request.args.get("u", "")
    if not re.match(r"^https://(i\d?\.ytimg\.com|yt\d\.ggpht\.com|(lh|yt)\d\.googleusercontent\.com)/", u):
        abort(400)
    try:
        r = urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=10)
        return Response(r.read(), headers={"Content-Type": r.headers.get("Content-Type", "image/jpeg"),
                                           "Cache-Control": "public, max-age=604800"})
    except Exception:
        abort(404)


@app.route("/api/lyrics")
def api_lyrics():
    """Paroles synchronisées via lrclib.net (gratuit, sans clé)."""
    artist = request.args.get("artist", "")
    title = request.args.get("title", "")
    dur = request.args.get("duration", "")
    ua = {"User-Agent": "Aura-local-player/1.0"}

    def fetch(url):
        return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=ua), timeout=10))
    try:
        if artist and title:
            try:
                q = urllib.parse.urlencode({"artist_name": artist, "track_name": title, "duration": dur})
                d = fetch("https://lrclib.net/api/get?" + q)
                if d.get("syncedLyrics") or d.get("plainLyrics"):
                    return jsonify(synced=d.get("syncedLyrics"), plain=d.get("plainLyrics"))
            except Exception:
                pass
        q = urllib.parse.urlencode({"q": f"{artist} {title}".strip()})
        res = fetch("https://lrclib.net/api/search?" + q)
        res = sorted(res, key=lambda d: (not d.get("syncedLyrics"),
                                          abs((d.get("duration") or 0) - float(dur or 0))))
        if res:
            return jsonify(synced=res[0].get("syncedLyrics"), plain=res[0].get("plainLyrics"))
    except Exception as ex:
        print("lyrics", ex)
    return jsonify(synced=None, plain=None)


# ---------------------------------------------------------------- téléchargements
_downloads = {}   # id -> {state, progress, file, error}


def safe_name(s):
    return re.sub(r'[\\/:*?"<>|]+', "", s).strip()[:120] or "piste"


def do_download(vid, artist, title):
    st = _downloads[vid]

    def hook(d):
        if d.get("status") == "downloading":
            tot = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            st["progress"] = round(d.get("downloaded_bytes", 0) / tot * 90, 1) if tot else st["progress"]
        elif d.get("status") == "finished":
            st["progress"] = 92
            st["state"] = "converting"
    base = safe_name(f"{artist} - {title}")
    opts = {**YDL_BASE, "format": "bestaudio/best", "outtmpl": os.path.join(DL_DIR, base + ".%(ext)s"),
            "progress_hooks": [hook], "writethumbnail": True,
            "postprocessors": [
                {"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": "0"},
                {"key": "FFmpegMetadata", "add_metadata": True},
                {"key": "EmbedThumbnail"},
            ],
            "postprocessor_args": {"ffmpegmetadata": ["-metadata", f"artist={artist}", "-metadata", f"title={title}"]}}
    try:
        with yt_dlp.YoutubeDL(opts) as y:
            y.download([sources.page_url(vid)])
        st.update(state="done", progress=100, file=os.path.join(DL_DIR, base + ".mp3"))
        DLMAP[vid] = st["file"]
        save_json(DLMAP_PATH, DLMAP)
    except Exception as ex:
        st.update(state="error", error=str(ex)[:200])


@app.route("/api/download/<vid>", methods=["POST"])
def api_download(vid):
    check_id(vid)
    j = request.get_json(silent=True) or {}
    if vid in _downloads and _downloads[vid]["state"] in ("queued", "downloading", "converting", "done"):
        return jsonify(_downloads[vid])
    _downloads[vid] = {"state": "downloading", "progress": 0, "file": None, "error": None}
    pool.submit(do_download, vid, j.get("artist", "Artiste"), j.get("title", vid))
    return jsonify(_downloads[vid])


@app.route("/api/download/<vid>", methods=["DELETE"])
def api_download_delete(vid):
    """Retire un titre téléchargé. Le fichier reste si un autre profil l'a aussi téléchargé."""
    check_id(vid)
    if not is_local():
        abort(403)
    me = current_profile()
    if any(vid in (get_lib(p["id"])["data"].get("downloads") or {}) for p in PROF["profiles"] if p["id"] != me):
        return jsonify(ok=True, kept=True)
    path = downloaded_file(vid)
    _downloads.pop(vid, None)
    if DLMAP.pop(vid, None):
        save_json(DLMAP_PATH, DLMAP)
    if path and os.path.dirname(os.path.abspath(path)) == os.path.abspath(DL_DIR):
        pool.submit(remove_file, path)
    return jsonify(ok=True)


def remove_file(path):
    for _ in range(60):                       # en cours de lecture : Windows refuse, on réessaie un peu plus tard
        if path in DLMAP.values():            # encore utilisé, ou téléchargé à nouveau entre-temps
            return
        try:
            os.remove(path)
            return
        except FileNotFoundError:
            return
        except OSError:
            time.sleep(5)


@app.route("/api/download/<vid>/status")
def api_download_status(vid):
    check_id(vid)
    return jsonify(_downloads.get(vid) or {"state": "none"})


@app.route("/api/download/<vid>/file")
def api_download_file(vid):
    check_id(vid)
    st = _downloads.get(vid) or {}
    path = st.get("file") if st.get("state") == "done" else DLMAP.get(vid)
    if not path or not os.path.exists(path):
        abort(404)
    return send_file(path, as_attachment=True, download_name=os.path.basename(path))


MEMOIRE = os.path.join(DATA, "memoire.json")


@app.route("/memoire")
def memoire_page():
    """Ouverte une fois dans l'ancienne fenêtre (Edge) : donne sa mémoire à la fenêtre en Rust, puis se ferme."""
    if not is_local():
        abort(403)
    return Response("<!doctype html><meta charset=utf-8><title>Nightloop</title><body style='background:#060608;color:#fff;font:16px system-ui;display:grid;place-items:center;height:90vh'>Je reprends tes réglages…"
                    "<script>fetch('/api/memoire',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...localStorage})}).finally(()=>close())</script>", mimetype="text/html")


@app.route("/api/memoire", methods=["GET", "POST"])
def api_memoire():
    if not is_local() or request.headers.get("Origin") not in (None, request.host_url.rstrip("/")):
        abort(403)
    if request.method == "POST":
        d = request.get_json(silent=True)
        if not isinstance(d, dict):
            abort(400)
        save_json(MEMOIRE, {k: v for k, v in d.items() if isinstance(v, str) and k.startswith("aura")})
        return jsonify(ok=True)
    return jsonify(load_json(MEMOIRE, {}))


@app.route("/api/quit", methods=["POST"])
def api_quit():
    """Arrête Nightloop sur ce PC (raccourci « Quitter Nightloop »)."""
    if not is_local():
        abort(403)
    threading.Timer(0.5, lambda: os._exit(0)).start()
    return jsonify(ok=True)


@app.route("/api/open-downloads", methods=["POST"])
def api_open_downloads():
    if not is_local():
        abort(403)
    os.startfile(DL_DIR)
    return jsonify(ok=True)


def open_app_window(url):
    """Ouvre Nightloop dans sa propre fenêtre (mode appli d'Edge/Chrome, sans barre d'adresse)."""
    import subprocess, shutil
    cands = [
        shutil.which("msedge"),
        os.path.expandvars(r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
        os.path.expandvars(r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"),
        os.path.expandvars(r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%LocalAppData%\Google\Chrome\Application\chrome.exe"),
    ]
    for exe in cands:
        if exe and os.path.exists(exe):
            subprocess.Popen([exe, f"--app={url}", "--window-size=1440,900", "--autoplay-policy=no-user-gesture-required"])
            return
    webbrowser.open(url)


def discovery_responder():
    """Répond aux appareils Nightloop qui cherchent le PC sur le réseau local (UDP 5174)."""
    try:
        sk = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sk.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sk.bind(("0.0.0.0", 5174))
    except Exception as ex:
        print("découverte indisponible :", ex)
        return
    while True:
        try:
            data, addr = sk.recvfrom(256)
            if data.startswith(b"AURA?"):
                sk.sendto(json.dumps({"aura": 1, "name": socket.gethostname(), "port": PORT, **({"jam": near_info()} if JAM["code"] else {})}).encode(), addr)
        except Exception:
            time.sleep(1)


def register_links():
    """Windows : les liens aura:// (invitation à une Jam) ouvrent l'appli."""
    if os.name != "nt":
        return
    try:
        import winreg
        py = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
        cmd = f'"{py if os.path.isfile(py) else sys.executable}" "{os.path.join(ROOT, "outils", "lien.py")}" "%1"'
        for path, name, val in ((r"Software\Classes\aura", "", "URL:Nightloop"), (r"Software\Classes\aura", "URL Protocol", ""), (r"Software\Classes\aura\shell\open\command", "", cmd)):
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER, path) as k:
                winreg.SetValueEx(k, name, 0, winreg.REG_SZ, val)
    except Exception as ex:
        print("liens aura:// indisponibles :", ex)


if __name__ == "__main__":
    if os.environ.get("AURA_LOCAL_ONLY") != "1":
        register_links()
        threading.Thread(target=discovery_responder, daemon=True).start()
        threading.Thread(target=tv.watch, daemon=True).start()
        ytup.start()
        backup.start()
        if os.name == "nt" and not os.path.exists(os.path.join(BASE_DIR, ".git")) and not os.path.isfile(os.path.join(BASE_DIR, "Nightloop.exe")):
            # mise à jour depuis une version 1.x : on récupère Nightloop.exe, utilisé à la prochaine ouverture
            subprocess.Popen(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", os.path.join(BASE_DIR, "outils", "creer-exe.ps1")], cwd=BASE_DIR,
                             creationflags=subprocess.CREATE_NO_WINDOW, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    hotkeys.start(_hotkey)
    discord_rpc.start(_presence_state)
    port = PORT
    print(f"\n  ♪  Nightloop tourne sur http://127.0.0.1:{port}")
    print(f"     Téléphone (même Wi-Fi) : appairage par QR code depuis Nightloop sur le PC")
    print(f"     Adresse réseau : http://{lan_ip()}:{port}")
    print(f"     Téléchargements : {DL_DIR}\n")
    if os.environ.get("AURA_NO_BROWSER") != "1":
        threading.Timer(1.2, open_app_window, args=(f"http://127.0.0.1:{port}",)).start()
    host = "127.0.0.1" if os.environ.get("AURA_LOCAL_ONLY") == "1" else "0.0.0.0"
    app.run(host=host, port=port, threaded=True, debug=False)
