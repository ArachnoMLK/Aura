# -*- coding: utf-8 -*-
"""Télés (et enceintes) du réseau : la musique est envoyée par DLNA, sans rien installer dessus.

Chaque télé trouvée devient un appareil de la liste « Appareils ». Elle n'a pas d'interface Aura :
c'est ce PC qui tient la file d'attente, lui donne l'adresse du son à lire et surveille la fin du titre."""
import glob, html, mimetypes, os, queue, random, re, secrets, shutil, socket, subprocess, threading, time, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from flask import abort, jsonify, request, send_file

C = None                                     # contexte donné par server.py
TOKEN = secrets.token_urlsafe(12)            # la télé ne sait pas s'appairer : adresse secrète, valable jusqu'à l'arrêt d'Aura
TVS = {}                                     # id -> Tv (ou cast.Cast)
EXTRA = []                                   # autres recherches d'appareils (cast.py)
_scan_lock = threading.Lock()
AVT, RC = "urn:schemas-upnp-org:service:AVTransport:1", "urn:schemas-upnp-org:service:RenderingControl:1"


def allowed(path):
    return path.startswith(f"/tv/{TOKEN}/")


def hms(s):
    s = max(0, int(s or 0))
    return f"{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}"


def secs(t):
    m = re.match(r"(\d+):(\d+):(\d+)", t or "")
    return int(m[1]) * 3600 + int(m[2]) * 60 + int(m[3]) if m else 0


# ---------------------------------------------------------------- le fichier son donné à la télé
def tv_file(vid):
    """Fichier complet lisible par une télé (MP3, ou AAC avec l'index au début)."""
    src = C.downloaded_file(vid)
    if not src:
        C.prefetch(vid, wait=True)
        src = C.cached_audio(vid)
    if not src or src.lower().endswith(".mp3"):
        return src
    d = os.path.join(C.CACHE, "tv")
    os.makedirs(d, exist_ok=True)
    aac = src.lower().endswith((".m4a", ".mp4"))
    out = os.path.join(d, vid + (".m4a" if aac else ".mp3"))
    if not os.path.isfile(out) and shutil.which("ffmpeg"):
        tmp = out + ".tmp" + os.path.splitext(out)[1]
        codec = ["-c:a", "copy", "-movflags", "+faststart"] if aac else ["-c:a", "libmp3lame", "-b:a", "320k"]
        r = subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", src, "-vn", *codec, tmp], stdin=subprocess.DEVNULL,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if r.returncode == 0:
            os.replace(tmp, out)
        for old in sorted(glob.glob(os.path.join(d, "*")), key=os.path.getmtime)[:-30]:
            try:
                os.remove(old)
            except OSError:
                pass
    return out if os.path.isfile(out) else src


# ---------------------------------------------------------------- une télé
class Tv:
    def __init__(self, tid, name, host, ctl):
        self.id, self.name, self.host, self.ctl = tid, name, host, ctl
        self.q = queue.Queue()
        self.seen = time.time()
        self.owner = None                    # profil qui l'utilise
        self.reset()
        threading.Thread(target=self.run, daemon=True).start()

    def reset(self):
        self.track = None
        self.list, self.order, self.pos, self.user = [], [], 0, []
        self.ctx, self.shuffle, self.repeat = "", False, "off"
        self.paused, self.t, self.at, self.dur, self.vol = True, 0, 0, 0, None
        self.load = None                     # position où démarrer le titre (None = rien à charger)
        self.started, self.loaded, self.since, self.sent = False, False, 0, 0

    # ---- commandes UPnP
    def soap(self, svc, action, args=None, timeout=6):
        a = "".join(f"<{k}>{html.escape(str(v))}</{k}>" for k, v in [("InstanceID", 0), *(args or {}).items()])
        body = ('<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
                f's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:{action} xmlns:u="{svc}">{a}</u:{action}></s:Body></s:Envelope>')
        r = urllib.request.Request(self.ctl[svc], body.encode(), {"Content-Type": 'text/xml; charset="utf-8"', "SOAPACTION": f'"{svc}#{action}"'})
        x = ET.fromstring(urllib.request.urlopen(r, timeout=timeout).read())
        return {e.tag.split("}")[-1]: e.text or "" for e in x.iter()}

    def quiet(self, *a, **k):
        try:
            return self.soap(*a, **k)
        except Exception:
            return None

    # ---- file d'attente
    def rest(self):
        return [self.list[i] for i in self.order[self.pos + 1:] if i < len(self.list)]

    def up(self):
        return self.user + self.rest()

    def go(self, t, at=0):
        self.track, self.load, self.paused = t, at, False
        self.t, self.at, self.dur, self.started, self.loaded = at, 0, t.get("duration") or 0, False, False
        self.report()

    def set_list(self, l, idx=0):
        self.list, self.order, self.pos = list(l), list(range(len(l))), idx
        if self.shuffle:
            self.mix()

    def mix(self):
        r = self.order[self.pos + 1:]
        random.shuffle(r) if self.shuffle else r.sort()
        self.order[self.pos + 1:] = r

    def next(self, auto=False):
        if auto and self.repeat == "one" and self.track:
            return self.go(self.track)
        if self.user:
            return self.go(self.user.pop(0))
        if self.pos + 1 >= len(self.order):
            if self.repeat == "all" and self.order:
                self.pos = -1
            elif self.track:                 # fin de la file : des titres similaires
                have = {t["id"] for t in self.list}
                new = [t for t in C.radio(self.track["id"]) if t["id"] not in have and t["id"] != self.track["id"]]
                n = len(self.list)
                self.list += new
                self.order += range(n, n + len(new))
        if self.pos + 1 < len(self.order):
            self.pos += 1
            return self.go(self.list[self.order[self.pos]])
        self.stop()

    def prev(self):
        if self.now() > 5 or self.pos <= 0:
            return self.seek(0)
        self.pos -= 1
        self.go(self.list[self.order[self.pos]])

    def now(self):
        return self.t + (time.time() - self.at if self.at and not self.paused else 0)

    def seek(self, t):
        self.t, self.at = max(0, float(t or 0)), time.time()
        if self.loaded:
            self.do_seek(self.t)
        elif self.load is not None:
            self.load = self.t

    def pause(self):
        self.t, self.at, self.paused = self.now(), time.time(), True
        if self.loaded:
            self.do_pause()

    def stop(self):
        """Arrête la télé et la rend disponible."""
        if self.loaded or self.started:
            self.do_stop()
        self.reset()
        self.report()
        self.owner = None

    def handle(self, m):
        cmd, d = m.get("cmd"), m.get("data") or {}
        t = d.get("track")
        if cmd == "play-session" and t:
            self.ctx = d.get("ctxName") or ""
            self.list, self.order, self.pos = d.get("list") or [t], d.get("order") or [0], d.get("pos") or 0
            self.user = d.get("user") or []
            self.go(t, d.get("t") or 0)
        elif cmd == "play-list" and d.get("list"):
            i = min(int(d.get("idx") or 0), len(d["list"]) - 1)
            self.ctx = d.get("ctxName") or ""
            self.set_list(d["list"], i)
            self.go(d["list"][i])
        elif cmd == "radio" and t:
            self.ctx, self.user = f"Radio · {t.get('title', '')}", []
            self.set_list([t])
            self.go(t)
        elif cmd in ("queue", "jam-front") and t:
            if d.get("now"):
                return self.go(t)
            if cmd == "jam-front" or d.get("front"):
                self.user.insert(0, t)
            else:
                self.user.append(t)
            if not self.track:
                self.next()
        elif cmd in ("queue-play", "queue-remove"):
            i, n = int(d.get("i", -1)), len(self.user)
            if not 0 <= i < len(self.up()):
                return
            if i < n:
                x = self.user.pop(i)
            elif cmd == "queue-remove":
                x = self.order.pop(self.pos + 1 + i - n)
            else:
                self.pos += 1 + i - n
                x = self.list[self.order[self.pos]]
            if cmd == "queue-play":
                self.go(x)
        elif not self.track:
            return
        elif cmd == "toggle":
            if not self.paused:
                self.pause()
            elif self.loaded:
                self.paused, self.at = False, time.time()
                self.do_play()
            else:
                self.go(self.track, self.t)
        elif cmd == "next":
            self.next()
        elif cmd == "prev":
            self.prev()
        elif cmd == "seek":
            self.seek(d.get("t"))
        elif cmd == "volume":
            self.vol = min(1, max(0, float(d.get("v") or 0)))
            self.do_vol(self.vol)
        elif cmd == "shuffle":
            self.shuffle = not self.shuffle
            self.mix()
        elif cmd == "repeat":
            self.repeat = {"off": "all", "all": "one"}.get(self.repeat, "off")
        elif cmd == "transfer-to":
            snap = {"track": self.track, "list": self.list[:300], "order": self.order[:300], "pos": self.pos, "user": self.user,
                    "ctxName": self.ctx, "ctxRoute": None, "t": self.now()}
            C.push({"type": "cmd", "cmd": "play-session", "data": snap, "from": self.id, "fromName": self.name}, only=d.get("to"))
            return self.stop()

    # ---- commandes envoyées à l'appareil (cast.Cast les remplace)
    def do_play(self):
        self.quiet(AVT, "Play", {"Speed": 1})

    def do_pause(self):
        self.quiet(AVT, "Pause")

    def do_seek(self, t):
        self.quiet(AVT, "Seek", {"Unit": "REL_TIME", "Target": hms(t)})

    def do_stop(self):
        self.quiet(AVT, "Stop")

    def do_vol(self, v):
        self.quiet(RC, "SetVolume", {"Channel": "Master", "DesiredVolume": round(v * 100)})

    def media(self, t):
        """Adresse du son (vue par l'appareil), son type et l'adresse de la pochette."""
        vid = t["id"]
        if vid.startswith("rs_"):
            ext, mime = "mp3", "audio/mpeg"
        else:
            f = tv_file(vid)
            if not f:
                raise RuntimeError("son introuvable")
            ext = os.path.splitext(f)[1].lstrip(".").lower()
            mime = "audio/mpeg" if ext == "mp3" else "audio/mp4" if ext in ("m4a", "mp4") else mimetypes.guess_type(f)[0] or "audio/mpeg"
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect((self.host, 9))            # adresse de ce PC vue par la télé (aucun paquet n'est envoyé)
        root = f"http://{s.getsockname()[0]}:{C.PORT}/tv/{TOKEN}/"
        s.close()
        art = f"{root}art?u={urllib.parse.quote(t['thumb'], safe='')}" if t.get("thumb") else ""
        return f"{root}{vid}.{ext}", mime, art

    # ---- lecture
    def start(self):
        """Donne à la télé l'adresse du titre, puis lance la lecture."""
        t, at, self.load = self.track, self.load, None
        url, mime, art = self.media(t)
        if not self.q.empty():               # une autre commande est arrivée pendant le chargement
            self.load = at
            return
        e = html.escape
        art = f"<upnp:albumArtURI>{e(art)}</upnp:albumArtURI>" if art else ""
        flags = "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000"
        meta = ('<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" '
                'xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1">'
                f"<dc:title>{e(t.get('title', ''))}</dc:title><dc:creator>{e(t.get('artist', ''))}</dc:creator><upnp:artist>{e(t.get('artist', ''))}</upnp:artist>{art}"
                f'<upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo="http-get:*:{mime}:{flags}" duration="{hms(self.dur)}">{e(url)}</res></item></DIDL-Lite>')
        self.quiet(AVT, "Stop")
        self.soap(AVT, "SetAVTransportURI", {"CurrentURI": url, "CurrentURIMetaData": meta}, timeout=15)
        self.soap(AVT, "Play", {"Speed": 1}, timeout=15)
        self.loaded, self.started, self.since, self.t, self.at = True, False, time.time(), at, 0
        self.want = at if at > 3 else 0
        if self.vol is None:
            v = self.quiet(RC, "GetVolume", {"Channel": "Master"})
            self.vol = int((v or {}).get("CurrentVolume") or 20) / 100
        nx = (self.up() or [None])[0]
        if nx:
            threading.Thread(target=C.prefetch, args=(nx["id"],), daemon=True).start()

    def poll(self):
        st = self.soap(AVT, "GetTransportInfo").get("CurrentTransportState")
        self.seen = time.time()
        if st == "PLAYING":
            p = self.soap(AVT, "GetPositionInfo")
            if not self.started and self.want:
                self.quiet(AVT, "Seek", {"Unit": "REL_TIME", "Target": hms(self.want)})
                self.t = self.want
            else:
                rel = secs(p.get("RelTime"))
                if rel or not self.dur or self.now() < self.dur - 5:   # certaines télés reviennent à 0 juste avant de s'arrêter
                    self.t = rel
                else:
                    self.t = self.now()
            self.dur = secs(p.get("TrackDuration")) or self.dur
            changed = not self.started or self.paused
            self.at, self.started, self.paused = time.time(), True, False
            if changed or time.time() - self.sent > 5:
                self.report()
        elif st == "PAUSED_PLAYBACK" and self.started and not self.paused:   # pause avec la télécommande de la télé
            self.t, self.paused = self.now(), True
            self.report()
        elif st in ("STOPPED", "NO_MEDIA_PRESENT"):
            if self.started and not self.paused:
                end = self.now()
                self.loaded = False
                if not self.dur or end >= self.dur - 5:
                    self.next(auto=True)
                else:                        # arrêt avec la télécommande : on garde la position
                    self.t, self.paused, self.started = end, True, False
                    self.report()
            elif not self.started and time.time() - self.since > 25:
                raise RuntimeError("la télé n'a pas lancé le son")

    def report(self):
        self.sent = time.time()
        st = {"track": self.track, "paused": self.paused, "t": self.now(), "duration": self.dur, "ctxName": self.ctx, "up": self.up()[:30],
              "shuffle": self.shuffle, "repeat": self.repeat, "volume": self.vol} if self.track else None
        C.set_state(self.id, st, self.owner)

    def run(self):
        fails = 0
        while True:
            try:
                m = self.q.get(timeout=.05 if self.load is not None and not self.paused else 1 if self.track and not self.paused else 3 if self.track else 30)
            except queue.Empty:
                m = None
            try:
                if m is not None:
                    if m.get("type") == "cmd":
                        self.handle(m)
                        if self.track:
                            self.report()
                elif self.load is not None and not self.paused:
                    self.start()
                elif self.track and self.loaded:
                    a = C.ACTIVE.get(self.owner)
                    if a and a != self.id and not self.paused and self.started and time.time() - self.since > 4:   # un autre appareil a pris la main
                        self.stop()
                    else:
                        self.poll()
                fails = 0
            except Exception as ex:
                fails += 1
                print("tv", self.name, ex)
                if self.track and (fails >= 4 or not self.loaded):
                    C.push({"type": "tv-error", "name": self.name}, profile=self.owner)
                    self.stop()
                    fails = 0


# ---------------------------------------------------------------- recherche sur le réseau
def add(loc):
    """Ajoute (ou rafraîchit) la télé décrite à cette adresse."""
    x = ET.fromstring(urllib.request.urlopen(loc, timeout=4).read())
    tag = lambda e: e.tag.split("}")[-1]
    for dev in (e for e in x.iter() if tag(e) == "device"):
        info = {tag(c): (c.text or "").strip() for c in dev}
        if ":MediaRenderer:" not in info.get("deviceType", ""):
            continue
        ctl = {}
        for s in (e for e in dev.iter() if tag(e) == "service"):
            v = {tag(c): (c.text or "").strip() for c in s}
            ctl[v.get("serviceType")] = urllib.parse.urljoin(loc, v.get("controlURL", ""))
        if AVT not in ctl or RC not in ctl:
            return None
        tid = "tv-" + re.sub(r"\W+", "", info.get("UDN", loc))[-32:]
        tv = TVS.get(tid)
        if tv:
            tv.seen, tv.ctl, tv.host = time.time(), ctl, urllib.parse.urlparse(loc).hostname
        else:
            name = re.sub(r"^\[TV\]\s*", "", info.get("friendlyName") or "Télé")[:40]
            tv = TVS[tid] = Tv(tid, name, urllib.parse.urlparse(loc).hostname, ctl)
        with C.clients_lock:
            new = tid not in C.clients
            C.clients.setdefault(tid, {"q": tv.q, "name": tv.name, "kind": "tv", "state": None, "profile": None, "local": False, "appv": 0})
        return new
    return None


def scan():
    """Demande aux télés et enceintes du réseau de se signaler."""
    if not _scan_lock.acquire(blocking=False):
        return
    try:
        locs, socks = set(), []
        try:
            ips = {i[4][0] for i in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)}
        except OSError:
            ips = set()
        for ip in ips | {C.lan_ip()}:
            try:
                s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                s.bind((ip, 0))
                s.setblocking(False)
                for _ in range(2):
                    s.sendto(b'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\n'
                             b'ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n', ("239.255.255.250", 1900))
                socks.append(s)
            except OSError:
                pass
        end = time.time() + 3
        while time.time() < end:
            for s in socks:
                try:
                    d, a = s.recvfrom(4096)
                    m = re.search(rb"^location:\s*(\S+)", d, re.I | re.M)
                    # l'adresse doit être celle de l'appareil qui répond
                    if m and urllib.parse.urlparse(m[1].decode()).hostname == a[0]:
                        locs.add(m[1].decode())
                except OSError:
                    pass
            time.sleep(.05)
        for s in socks:
            s.close()
        changed = False
        for l in locs:
            try:
                changed |= bool(add(l))
            except Exception as ex:
                print("tv", l, ex)
        for more in EXTRA:                   # Chromecast & co
            try:
                changed |= bool(more())
            except Exception as ex:
                print("tv", ex)
        for tid, tv in list(TVS.items()):    # télé éteinte ou débranchée
            if not tv.track and time.time() - tv.seen > 400:
                with C.clients_lock:
                    changed |= C.clients.pop(tid, None) is not None
        if changed:
            C.broadcast_devices()
    finally:
        _scan_lock.release()


def watch():
    while True:
        try:
            if any(v["kind"] != "tv" for v in list(C.clients.values())):
                scan()
        except Exception as ex:
            print("tv", ex)
        time.sleep(120)


def init(app, ctx):
    global C
    C = ctx

    @app.route("/api/tv/scan", methods=["POST"])
    def tv_scan():
        threading.Thread(target=scan, daemon=True).start()
        return jsonify(ok=True)

    @app.route(f"/tv/{TOKEN}/art")
    def tv_art():
        return C.img()

    @app.route(f"/tv/{TOKEN}/<vid>.<ext>")
    def tv_audio(vid, ext):
        C.check_id(vid)
        if vid.startswith("rs_"):
            return C.stream(vid)
        f = tv_file(vid)
        if not f:
            abort(404)
        r = send_file(f, conditional=True, mimetype="audio/mpeg" if f.endswith(".mp3") else "audio/mp4")
        r.headers["transferMode.dlna.org"] = "Streaming"
        r.headers["contentFeatures.dlna.org"] = "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000"
        return r
