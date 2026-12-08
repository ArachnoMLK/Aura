# -*- coding: utf-8 -*-
"""Faux Chromecast pour les tests (tests/pc.py le lance) : il parle le protocole Cast (TLS + messages protobuf),
télécharge vraiment le son qu'Aura lui donne, et raconte ce qu'il a reçu sur http://127.0.0.1:<port web>/state.
/finish simule la fin du son. Usage : python fakecast.py cert.pem cle.pem port_cast port_web"""
import json, socket, ssl, struct, sys, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CERT, KEY, PORT, WEB = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
ST = {"app": False, "volume": .5, "loads": [], "bytes": 0, "player": "IDLE", "idle": None, "t": 0, "at": 0, "msgs": [], "stops": 0}
lock = threading.Lock()


def varint(n):
    out = bytearray()
    while True:
        b, n = n & 0x7F, n >> 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)


def field(num, s):
    b = s.encode()
    return varint(num << 3 | 2) + varint(len(b)) + b


def rvar(b, o):
    n = sh = 0
    while True:
        x = b[o]; o += 1
        n |= (x & 0x7F) << sh; sh += 7
        if not x & 0x80:
            return n, o


def dec(b):
    out, o = {}, 0
    while o < len(b):
        k, o = rvar(b, o)
        if k & 7 == 0:
            out[k >> 3], o = rvar(b, o)
        else:
            n, o = rvar(b, o)
            out[k >> 3], o = b[o:o + n].decode(), o + n
    return out


def now():
    return ST["t"] + (time.time() - ST["at"] if ST["player"] == "PLAYING" else 0)


def rstatus(rid):
    apps = [{"appId": "CC1AD845", "transportId": "web-7", "sessionId": "sess-7", "displayName": "Default Media Receiver"}] if ST["app"] else []
    return {"type": "RECEIVER_STATUS", "requestId": rid, "status": {"applications": apps, "volume": {"level": ST["volume"], "muted": False}}}


def mstatus(rid):
    s = [] if not ST["loads"] else [{"mediaSessionId": 3, "playerState": ST["player"], "currentTime": now(), "idleReason": ST["idle"],
                                     "media": {"duration": 200}}]
    if s and not ST["idle"]:
        del s[0]["idleReason"]
    return {"type": "MEDIA_STATUS", "requestId": rid, "status": s}


def fetch(url):
    try:
        r = urllib.request.urlopen(url, timeout=60)
        n = len(r.read(200000))
        with lock:
            ST["bytes"] = n
    except Exception as ex:
        ST["msgs"].append("fetch " + str(ex))


def handle(conn):
    def send(src, ns, obj):
        d = varint(8) + varint(0) + field(2, src) + field(3, "sender-0") + field(4, ns) + varint(40) + varint(0) + field(6, json.dumps(obj))
        conn.sendall(struct.pack(">I", len(d)) + d)
    buf = b""
    while True:
        c = conn.recv(65536)
        if not c:
            return
        buf += c
        while len(buf) >= 4 and len(buf) >= 4 + struct.unpack(">I", buf[:4])[0]:
            n = struct.unpack(">I", buf[:4])[0]
            m, buf = dec(buf[4:4 + n]), buf[4 + n:]
            ns, dst, p = m.get(4), m.get(3), json.loads(m.get(6) or "{}")
            typ, rid = p.get("type"), p.get("requestId")
            with lock:
                ST["msgs"].append(typ)
                if typ == "PING":
                    send(dst, ns, {"type": "PONG"})
                elif ns.endswith(".receiver"):
                    if typ == "LAUNCH":
                        ST["app"] = True
                    elif typ == "SET_VOLUME":
                        ST["volume"] = p["volume"]["level"]
                    elif typ == "STOP":
                        ST["app"], ST["player"], ST["stops"] = False, "IDLE", ST["stops"] + 1
                    send("receiver-0", ns, rstatus(rid))
                elif ns.endswith(".media") and dst == "web-7":
                    if typ == "LOAD":
                        url = p["media"]["contentId"]
                        ST["loads"].append({"url": url, "title": p["media"]["metadata"].get("title"), "at": p.get("currentTime")})
                        ST["player"], ST["idle"], ST["t"], ST["at"] = "PLAYING", None, p.get("currentTime") or 0, time.time()
                        threading.Thread(target=fetch, args=(url,), daemon=True).start()
                    elif typ == "PAUSE":
                        ST["t"], ST["player"] = now(), "PAUSED"
                    elif typ == "PLAY":
                        ST["player"], ST["at"] = "PLAYING", time.time()
                    elif typ == "SEEK":
                        ST["t"], ST["at"] = p["currentTime"], time.time()
                    send("web-7", ns, mstatus(rid))


class Web(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/finish":
            with lock:
                ST["t"], ST["player"], ST["idle"] = 200, "IDLE", "FINISHED"
        with lock:
            body = json.dumps({**ST, "msgs": ST["msgs"][-30:]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(CERT, KEY)
srv = socket.socket()
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", PORT))
srv.listen(5)
threading.Thread(target=ThreadingHTTPServer(("127.0.0.1", WEB), Web).serve_forever, daemon=True).start()
while True:
    c, _ = srv.accept()
    try:
        threading.Thread(target=handle, args=(ctx.wrap_socket(c, server_side=True),), daemon=True).start()
    except Exception as ex:
        print("faux cast", ex)
