# -*- coding: utf-8 -*-
"""Activité Discord (« Écoute Nightloop ») : titre, artiste, pochette et barre de progression du son en cours.

Parle au Discord ouvert sur ce PC par son tuyau local (Rich Presence, \\\\.\\pipe\\discord-ipc-N), sans aucune
dépendance ni compte. Un fil vérifie toutes les 2 s ce que joue Nightloop (fonction donnée à start) et ne renvoie
l'activité à Discord que si elle a changé. Discord fermé : on réessaie toutes les 20 s, sans bruit.
Réglages > Lecture > « Afficher dans Discord »."""
import json, os, struct, threading, time, uuid

CLIENT_ID = "1580696518241820745"            # application Discord « Nightloop » (identifiant public, pas un secret)
_on = True
_get = None                                  # fonction () -> état du son en cours (dict) ou None
_pipe = None
_last = None                                 # dernière activité envoyée (pour n'envoyer que les changements)
_retry_at = 0
_lock = threading.Lock()
_wake = threading.Event()


def enable(on):
    global _on
    _on = bool(on)
    _wake.set()


def status():
    return {"on": _on, "connected": _pipe is not None}


def _frame(op, data):
    b = json.dumps(data, ensure_ascii=False).encode("utf-8")
    return struct.pack("<ii", op, len(b)) + b


def _read():
    head = _pipe.read(8)
    if len(head) < 8:
        raise OSError("Discord a fermé la connexion")
    op, n = struct.unpack("<ii", head)
    body = _pipe.read(n)
    return op, json.loads(body.decode("utf-8") or "{}")


def _send(op, data):
    _pipe.write(_frame(op, data))
    _pipe.flush()
    op, r = _read()
    if op == 2:                              # CLOSE
        raise OSError(r.get("message") or "Discord a refusé")
    if r.get("evt") == "ERROR":
        raise ValueError((r.get("data") or {}).get("message") or "Discord a refusé l'activité")
    return r


def _connect():
    global _pipe
    for i in range(10):
        try:
            p = open(r"\\.\pipe\discord-ipc-%d" % i, "r+b", buffering=0)
        except OSError:
            continue
        _pipe = p
        try:
            r = _send(0, {"v": 1, "client_id": CLIENT_ID})
            if r.get("evt") == "READY":
                return True
        except Exception:
            pass
        _close()
    return False


def _close():
    global _pipe
    try:
        if _pipe:
            _pipe.close()
    except Exception:
        pass
    _pipe = None


def activity(st):
    """Construit l'activité Discord à partir de l'état de Nightloop (None = rien à afficher)."""
    if not st or not st.get("track") or st.get("paused"):
        return None
    t = st["track"]
    title = (t.get("title") or "Son sans titre").strip()
    artist = (t.get("artist") or "").strip()
    # la ligne vue par tous (liste des membres) : « Écoute 🎵 Titre - Artiste - Nightloop » ; « Écoute » est imposé par Discord
    line = "🎵" + title + (" - " + artist if artist else "")
    line = (line[:118].rstrip() + "…" if len(line) > 119 else line) + " - Nightloop"   # 128 max, 🎵 compte double
    a = {"type": 2, "details": line, "status_display_type": 2}
    if len((t.get("album") or "").strip()) >= 2:
        a["state"] = t["album"].strip()[:128]
    dur, pos = float(st.get("duration") or t.get("duration") or 0), float(st.get("t") or 0)
    if dur > 0:
        # arrondi à 2 s : le son avance de lui-même dans Discord, inutile de le renvoyer à chaque instant
        start = int(round((time.time() - pos) / 2) * 2 * 1000)
        a["timestamps"] = {"start": start, "end": start + int(dur * 1000)}
    assets = {"large_text": (t.get("album") or title)[:128]}
    thumb = t.get("thumb") or ""
    if thumb.startswith("https://") and len(thumb) <= 256:
        assets["large_image"] = thumb
    a["assets"] = assets
    vid = t.get("id") or ""
    if vid and not vid.startswith(("sc_", "sp_", "local_")) and not t.get("ep") and len(vid) == 11:
        a["buttons"] = [{"label": "Écouter sur YouTube", "url": "https://music.youtube.com/watch?v=" + vid}]
    return a


def _same(a, b):
    """Même activité, à 3 s près sur la position (évite de renvoyer à chaque rapport de l'interface)."""
    if a is None or b is None:
        return a is b
    sa, sb = (a.get("timestamps") or {}).get("start", 0), (b.get("timestamps") or {}).get("start", 0)
    strip = lambda x: {k: v for k, v in x.items() if k != "timestamps"}
    return strip(a) == strip(b) and abs(sa - sb) <= 3000


def _tick():
    global _last, _retry_at
    want = None
    if _on and _get:
        try:
            want = activity(_get())
        except Exception:
            want = None
    if _pipe is None:
        if want is None or time.time() < _retry_at:
            _last = None
            return
        if not _connect():
            _retry_at = time.time() + 20
            return
        _last = "?"                          # nouvelle connexion : tout renvoyer
    if _last != "?" and _same(want, _last):
        return
    try:
        _send(1, {"cmd": "SET_ACTIVITY", "args": {"pid": os.getpid(), "activity": want}, "nonce": str(uuid.uuid4())})
        _last = want
    except Exception:
        _close()
        _retry_at = time.time() + 5


def _loop():
    while True:
        with _lock:
            try:
                _tick()
            except Exception:
                _close()
        _wake.wait(2)
        _wake.clear()


def start(getter):
    global _get
    _get = getter
    threading.Thread(target=_loop, daemon=True, name="discord").start()


def poke():
    """L'état a changé (pause, son suivant) : mise à jour tout de suite."""
    _wake.set()
