# -*- coding: utf-8 -*-
"""Chromecast, Google Home / Nest et télés Google TV : la musique y est envoyée par le protocole Cast,
sans rien installer (Python seul, aucune bibliothèque en plus).

Chaque appareil Cast trouvé sur le réseau devient un appareil de la liste « Appareils », comme les télés
DLNA (tv.py) : c'est ce PC qui tient la file d'attente. L'appareil lance le « lecteur multimédia par défaut »
de Google, qui lit l'adresse du son que lui donne Nightloop."""
import json, os, socket, ssl, struct, threading, time
import tv

NS_CONN = "urn:x-cast:com.google.cast.tp.connection"
NS_HB = "urn:x-cast:com.google.cast.tp.heartbeat"
NS_RCV = "urn:x-cast:com.google.cast.receiver"
NS_MEDIA = "urn:x-cast:com.google.cast.media"
APP = "CC1AD845"                             # lecteur multimédia par défaut de Google


# ---------------------------------------------------------------- messages Cast (protobuf écrit à la main)
def _varint(n):
    out = bytearray()
    while True:
        b, n = n & 0x7F, n >> 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)


def _str(num, s):
    b = s.encode("utf-8")
    return _varint(num << 3 | 2) + _varint(len(b)) + b


def encode(src, dst, ns, payload):
    return (_varint(1 << 3) + _varint(0) + _str(2, src) + _str(3, dst) + _str(4, ns)
            + _varint(5 << 3) + _varint(0) + _str(6, payload))


def decode(b):
    out, o = {}, 0
    while o < len(b):
        key, o = _rvarint(b, o)
        num, wt = key >> 3, key & 7
        if wt == 0:
            out[num], o = _rvarint(b, o)
        elif wt == 2:
            n, o = _rvarint(b, o)
            out[num], o = b[o:o + n], o + n
        else:
            raise ValueError("message Cast inattendu")
    return out


def _rvarint(b, o):
    n = shift = 0
    while True:
        x = b[o]
        o += 1
        n |= (x & 0x7F) << shift
        shift += 7
        if not x & 0x80:
            return n, o


# ---------------------------------------------------------------- un appareil Cast
class Cast(tv.Tv):
    def __init__(self, cid, name, host, port):
        self.port, self.sock, self.lock = port, None, threading.Lock()
        self.rid, self.waits = 0, {}
        self.app = self.session = self.msid = None
        tv.Tv.__init__(self, cid, name, host, None)

    # ---- connexion
    def connect(self):
        if self.sock:
            return
        ctx = ssl.create_default_context()
        ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE   # certificat de l'appareil, signé par Google
        s = ctx.wrap_socket(socket.create_connection((self.host, self.port), 6))
        self.sock, self.app = s, None
        self.send("receiver-0", NS_CONN, {"type": "CONNECT"})
        threading.Thread(target=self.reader, args=(s,), daemon=True).start()

    def close(self, s=None):
        s = s or self.sock
        if s is self.sock:
            self.sock, self.app, self.msid = None, None, None
        try:
            s and s.close()
        except OSError:
            pass
        for w in list(self.waits.values()):
            w[0].set()

    def send(self, dst, ns, obj, s=None):
        s = s or self.sock
        if not s:
            raise RuntimeError("appareil Cast déconnecté")
        data = encode("sender-0", dst, ns, json.dumps(obj))
        with self.lock:
            s.sendall(struct.pack(">I", len(data)) + data)

    def req(self, dst, ns, obj, timeout=8):
        self.rid += 1
        rid, ev = self.rid, threading.Event()
        self.waits[rid] = [ev, None]
        try:
            self.send(dst, ns, {**obj, "requestId": rid})
            ev.wait(timeout)
            r = self.waits[rid][1]
        finally:
            self.waits.pop(rid, None)
        if r is None:
            raise RuntimeError("l'appareil Cast ne répond pas")
        return r

    def fire(self, dst, ns, obj):
        self.rid += 1
        self.send(dst, ns, {**obj, "requestId": self.rid})

    def reader(self, s):
        buf, ping = b"", time.time()
        s.settimeout(.15)                    # lecture et écriture chiffrées jamais en même temps (sinon TLS se corrompt) :
        try:                                 # on lit par petites attentes, sous le même verrou que send()
            while self.sock is s:
                if time.time() - ping > 5:                # battement de cœur, sinon l'appareil coupe
                    self.send("receiver-0", NS_HB, {"type": "PING"}, s)
                    ping = time.time()
                try:
                    with self.lock:
                        chunk = s.recv(65536)
                except (socket.timeout, ssl.SSLWantReadError):
                    time.sleep(.01)          # laisse passer les envois en attente
                    continue
                if not chunk:
                    break
                buf += chunk
                while len(buf) >= 4 and len(buf) >= 4 + struct.unpack(">I", buf[:4])[0]:
                    n = struct.unpack(">I", buf[:4])[0]
                    m, buf = decode(buf[4:4 + n]), buf[4 + n:]
                    self.on_msg(m, s)
        except Exception as ex:
            print("cast", self.name, ex)
        self.close(s)

    def on_msg(self, m, s):
        ns, src = m.get(4, b"").decode(), m.get(2, b"").decode()
        try:
            p = json.loads(m.get(6, b"{}").decode("utf-8"))
        except ValueError:
            return
        typ = p.get("type")
        if ns == NS_HB and typ == "PING":
            return self.send(src, NS_HB, {"type": "PONG"}, s)
        if ns == NS_CONN and typ == "CLOSE" and src == self.app:   # le lecteur a été fermé (autre appli, télécommande)
            self.app = self.msid = None
        if typ == "RECEIVER_STATUS":
            lvl = ((p.get("status") or {}).get("volume") or {}).get("level")
            if isinstance(lvl, (int, float)):
                self.vol = round(lvl, 2)
        if typ == "MEDIA_STATUS" and p.get("status"):
            self.msid = p["status"][0].get("mediaSessionId") or self.msid
        w = self.waits.get(p.get("requestId"))
        if w:
            w[1] = p
            w[0].set()

    def launch(self):
        """Ouvre le lecteur de Google sur l'appareil (s'il ne l'est pas déjà) et s'y connecte."""
        self.connect()
        t0 = time.time()
        r = self.req("receiver-0", NS_RCV, {"type": "GET_STATUS"})
        while True:
            app = next((a for a in (r.get("status") or {}).get("applications") or [] if a.get("appId") == APP and a.get("transportId")), None)
            if app:
                break
            if time.time() - t0 > 25:
                raise RuntimeError("le lecteur Cast ne s'ouvre pas")
            r = self.req("receiver-0", NS_RCV, {"type": "LAUNCH", "appId": APP} if time.time() - t0 < 1 else {"type": "GET_STATUS"}, timeout=20)
            if r.get("type") == "LAUNCH_ERROR":
                raise RuntimeError("lancement refusé : " + str(r.get("reason")))
            time.sleep(.3)
        if app["transportId"] != self.app:
            self.send(app["transportId"], NS_CONN, {"type": "CONNECT"})
            self.app, self.session, self.msid = app["transportId"], app.get("sessionId"), None

    # ---- ce qui diffère d'une télé DLNA
    def do_play(self):
        if self.app and self.msid:
            self.fire(self.app, NS_MEDIA, {"type": "PLAY", "mediaSessionId": self.msid})

    def do_pause(self):
        if self.app and self.msid:
            self.fire(self.app, NS_MEDIA, {"type": "PAUSE", "mediaSessionId": self.msid})

    def do_seek(self, t):
        if self.app and self.msid:
            self.fire(self.app, NS_MEDIA, {"type": "SEEK", "mediaSessionId": self.msid, "currentTime": t})

    def do_vol(self, v):
        if self.sock:
            self.fire("receiver-0", NS_RCV, {"type": "SET_VOLUME", "volume": {"level": v}})

    def do_stop(self):
        if self.sock and self.session:
            try:
                self.fire("receiver-0", NS_RCV, {"type": "STOP", "sessionId": self.session})
            except Exception:
                pass
        self.app = self.session = self.msid = None

    def start(self):
        t, at, self.load = self.track, self.load, None
        url, mime, art = self.media(t)
        if not self.q.empty():               # une autre commande est arrivée pendant le chargement
            self.load = at
            return
        self.launch()
        meta = {"metadataType": 3, "title": t.get("title", ""), "artist": t.get("artist", ""), "albumName": t.get("album") or "Nightloop"}
        if art:
            meta["images"] = [{"url": art}]
        r = self.req(self.app, NS_MEDIA, {"type": "LOAD", "autoplay": True, "currentTime": at, "sessionId": self.session,
                                          "media": {"contentId": url, "contentUrl": url, "contentType": mime, "streamType": "BUFFERED",
                                                    "duration": self.dur or None, "metadata": meta}}, timeout=30)
        if r.get("type") != "MEDIA_STATUS":
            raise RuntimeError("son refusé : " + str(r.get("type")))
        self.loaded, self.started, self.since, self.t, self.at, self.want = True, False, time.time(), at, 0, 0
        if ((r.get("status") or [{}])[0] or {}).get("playerState") == "PLAYING":   # déjà parti
            self.started, self.at = True, time.time()
        nx = (self.up() or [None])[0]
        if nx:
            threading.Thread(target=tv.C.prefetch, args=(nx["id"],), daemon=True).start()

    def poll(self):
        if not self.sock or not self.app:
            raise RuntimeError("appareil Cast déconnecté")
        r = self.req(self.app, NS_MEDIA, {"type": "GET_STATUS"}, timeout=6)
        st = (r.get("status") or [None])[0]
        self.seen = time.time()
        ps = (st or {}).get("playerState")
        if st and st.get("mediaSessionId"):
            self.msid = st["mediaSessionId"]
        if ps in ("PLAYING", "BUFFERING"):
            self.t = float(st.get("currentTime") or 0)
            self.dur = float(((st.get("media") or {}).get("duration")) or 0) or self.dur
            if ps == "PLAYING":
                changed = not self.started or self.paused
                self.at, self.started, self.paused = time.time(), True, False
                if changed or time.time() - self.sent > 5:
                    self.report()
            else:
                self.at = time.time() if self.started else 0
        elif ps == "PAUSED" and self.started and not self.paused:   # pause depuis Google Home ou la télécommande
            self.t, self.paused = float(st.get("currentTime") or self.now()), True
            self.report()
        elif ps in (None, "IDLE"):
            why = (st or {}).get("idleReason")
            if why == "ERROR":
                raise RuntimeError("l'appareil Cast n'a pas pu lire le son")
            if (self.started and not self.paused) or (why == "FINISHED" and self.loaded):
                end = self.now()
                self.loaded = False
                if why == "FINISHED" or (self.dur and end >= self.dur - 5):
                    self.next(auto=True)
                else:                        # arrêté depuis un autre appareil : on garde la position
                    self.t, self.paused, self.started = end, True, False
                    self.report()
            elif not self.started and time.time() - self.since > 25:
                raise RuntimeError("l'appareil Cast n'a pas lancé le son")


# ---------------------------------------------------------------- recherche sur le réseau (mDNS)
def _name(b, o):
    labels, end = [], None
    for _ in range(128):
        n = b[o]
        if n == 0:
            o += 1
            break
        if n & 0xC0 == 0xC0:
            if end is None:
                end = o + 2
            o = (n & 0x3F) << 8 | b[o + 1]
            continue
        labels.append(b[o + 1:o + 1 + n].decode("utf-8", "replace"))
        o += 1 + n
    return ".".join(labels), (end if end is not None else o)


def parse(b):
    """Réponse mDNS -> {instance: {"port": …, "txt": {…}}}."""
    qd, an, ns, ar = struct.unpack(">4H", b[4:12])
    o, out = 12, {}
    for _ in range(qd):
        o = _name(b, o)[1] + 4
    for _ in range(an + ns + ar):
        name, o = _name(b, o)
        typ, _c, _ttl, n = struct.unpack(">HHIH", b[o:o + 10])
        o += 10
        rd, ro = b[o:o + n], o
        o += n
        if typ == 12:                        # PTR : un appareil Cast
            out.setdefault(_name(b, ro)[0], {})
        elif typ == 33:                      # SRV : son port
            out.setdefault(name, {})["port"] = struct.unpack(">H", rd[4:6])[0]
        elif typ == 16:                      # TXT : son nom, son identifiant
            txt, i = {}, 0
            while i < len(rd):
                s = rd[i + 1:i + 1 + rd[i]].decode("utf-8", "replace")
                i += 1 + rd[i]
                k, _, v = s.partition("=")
                txt[k] = v
            out.setdefault(name, {})["txt"] = txt
    return {k: v for k, v in out.items() if "_googlecast" in k}


QUERY = (struct.pack(">6H", 0, 0, 1, 0, 0, 0) + b"".join(bytes([len(p)]) + p for p in (b"_googlecast", b"_tcp", b"local"))
         + b"\x00" + struct.pack(">HH", 12, 0x8001))   # PTR, réponse directe à ce PC


def add(cid, name, host, port):
    c = tv.TVS.get(cid)
    if c:
        c.seen, c.host, c.port = time.time(), host, port
        return False
    c = tv.TVS[cid] = Cast(cid, name, host, port)
    with tv.C.clients_lock:
        new = cid not in tv.C.clients
        tv.C.clients.setdefault(cid, {"q": c.q, "name": c.name, "kind": "tv", "state": None, "profile": None, "local": False, "appv": 0})
    return new


def scan():
    """Cherche les appareils Cast (appelé par tv.scan, toutes les 2 minutes et à l'ouverture de « Appareils »)."""
    changed = False
    for spec in filter(None, (os.environ.get("AURA_CAST_HOSTS") or "").split(",")):   # pour les tests : hôte:port:nom
        h, p, n = (spec.split(":", 2) + ["Appareil Cast"])[:3]
        changed |= add(f"cast-{h}-{p}", n, h, int(p))
    socks = []
    try:
        ips = {i[4][0] for i in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)}
    except OSError:
        ips = set()
    for ip in ips | {tv.C.lan_ip()}:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.bind((ip, 0))
            s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(ip))
            s.setblocking(False)
            for _ in range(2):
                s.sendto(QUERY, ("224.0.0.251", 5353))
            socks.append(s)
        except OSError:
            pass
    found, end = {}, time.time() + 3
    while time.time() < end:
        for s in socks:
            try:
                d, a = s.recvfrom(9000)
                for inst, v in parse(d).items():
                    f = found.setdefault(inst, {"host": a[0]})
                    f.update({k: x for k, x in v.items() if x})
            except (OSError, ValueError, IndexError, struct.error):
                pass
        time.sleep(.05)
    for s in socks:
        s.close()
    for inst, v in found.items():
        txt = v.get("txt") or {}
        name = (txt.get("fn") or inst.split("._googlecast")[0]).strip()[:40] or "Appareil Cast"
        cid = "cast-" + "".join(ch for ch in (txt.get("id") or inst) if ch.isalnum())[-32:]
        try:
            changed |= add(cid, name, v["host"], int(v.get("port") or 8009))
        except Exception as ex:
            print("cast", inst, ex)
    return changed


tv.EXTRA.append(scan)
