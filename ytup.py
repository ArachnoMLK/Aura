# -*- coding: utf-8 -*-
"""Lecteur YouTube (yt-dlp) toujours à jour sur PC.
- une fois par jour, yt-dlp est mis à jour en arrière-plan (pip) ;
- si plusieurs sons refusent de se lancer d'affilée (YouTube a changé quelque chose), la mise à jour part tout de suite ;
- la nouvelle version sert au prochain démarrage d'Aura ; l'interface propose de redémarrer si des sons échouent entre-temps."""
import json, os, subprocess, sys, threading, time
from importlib import metadata

import yt_dlp

ROOT = os.path.dirname(os.path.abspath(__file__))
STATE = os.path.join(ROOT, "data", "ytdlp.json")
RUNNING = yt_dlp.version.__version__
_fails = []
_lock = threading.Lock()
_busy = False


def installed():
    try:
        return metadata.version("yt-dlp")
    except Exception:
        return RUNNING


def _state():
    try:
        with open(STATE, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def _save(**kw):
    st = {**_state(), **kw}
    try:
        os.makedirs(os.path.dirname(STATE), exist_ok=True)
        with open(STATE, "w", encoding="utf-8") as f:
            json.dump(st, f)
    except Exception:
        pass


def update(why="quotidienne"):
    """pip install -U yt-dlp, sans fenêtre. Une seule à la fois."""
    global _busy
    with _lock:
        if _busy:
            return
        _busy = True
    try:
        before = installed()
        r = subprocess.run([sys.executable, "-m", "pip", "install", "-q", "-U", "yt-dlp"], capture_output=True, text=True, timeout=300,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        after = installed()
        _save(at=time.time(), why=why, ok=r.returncode == 0, before=before, after=after)
        print(f"yt-dlp : mise à jour {why} {'réussie' if r.returncode == 0 else 'échouée'} ({before} -> {after})", flush=True)
    except Exception as ex:
        _save(at=time.time(), why=why, ok=False)
        print("yt-dlp : mise à jour impossible", ex, flush=True)
    finally:
        _busy = False


def fail():
    """Un son n'a pas pu être lu pour une raison inconnue (pas « vidéo supprimée ») : 3 en 10 min -> mise à jour immédiate."""
    now = time.time()
    _fails.append(now)
    del _fails[:-20]
    recent = [t for t in _fails if now - t < 600]
    if len(recent) >= 3 and now - _state().get("urgent", 0) > 6 * 3600:
        _save(urgent=now)
        threading.Thread(target=update, args=("urgente",), daemon=True).start()


def status():
    now = time.time()
    inst = installed()
    return {"running": RUNNING, "installed": inst, "restart": inst != RUNNING, "busy": _busy,
            "fails": len([t for t in _fails if now - t < 600]), "last": _state().get("at")}


def start():
    if os.environ.get("AURA_NO_YTUP") == "1":
        return

    def loop():
        time.sleep(120)                       # laisse Aura démarrer tranquillement
        while True:
            if time.time() - _state().get("at", 0) > 20 * 3600:
                update()
            time.sleep(3600)
    threading.Thread(target=loop, daemon=True).start()
