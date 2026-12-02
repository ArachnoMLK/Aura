"""Envoi par câble USB : le PC télécharge vite les titres puis les copie (adb) dans le dossier
privé d'Aura sur le téléphone ; l'appli les importe toute seule (fichier <id>.json déposé en dernier)."""
import glob, json, os, shutil, subprocess, tempfile, threading, urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

REMOTE = "/sdcard/Android/data/com.aura.app/files/usb"
NOWIN = 0x08000000 if os.name == "nt" else 0          # pas de fenêtre noire sous Windows
STATE = {"state": "idle", "done": 0, "errors": 0, "skipped": 0, "total": 0, "device": "", "error": None, "seen": True}
PHONE_HAVE = set()           # titres déjà sur le téléphone (envoyé par l'appli)
_stop = threading.Event()
_lock = threading.Lock()


def find_adb():
    home = os.path.expanduser("~")
    cands = [shutil.which("adb"),
             os.path.join(os.environ.get("LOCALAPPDATA", ""), "Android", "Sdk", "platform-tools", "adb.exe")]
    cands += glob.glob(os.path.join(home, "Documents", "*", "platform-tools", "adb.exe"))
    cands += glob.glob(os.path.join(home, "Documents", "*", "*", "platform-tools", "adb.exe"))
    return next((c for c in cands if c and os.path.isfile(c)), None)


def adb(exe, *args, timeout=120):
    r = subprocess.run([exe, *args], capture_output=True, text=True, timeout=timeout, creationflags=NOWIN)
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout).strip()[:200])
    return r.stdout


def status():
    return dict(STATE)


def stop():
    _stop.set()


def start(tracks, fetch_audio):
    """fetch_audio(id) -> chemin du fichier audio local (téléchargé si besoin)."""
    with _lock:
        if STATE["state"] == "running":
            return {**STATE, "error": "Un envoi est déjà en cours."}
        exe = find_adb()
        if not exe:
            return {"error": "Outil adb introuvable sur ce PC (dossier platform-tools)."}
        try:
            out = adb(exe, "devices", "-l", timeout=15)
        except Exception as ex:
            return {"error": f"adb ne répond pas : {ex}"}
        devs = [l for l in out.splitlines()[1:] if "\tdevice" in l or " device " in l]
        if not devs:
            return {"error": "Aucun téléphone branché. Branche-le en USB, déverrouille-le et autorise le débogage USB."}
        model = next((p.split(":", 1)[1].replace("_", " ") for p in devs[0].split() if p.startswith("model:")), "ton téléphone")
        STATE.update(state="running", done=0, errors=0, skipped=0, total=0, device=model, error=None, seen=False)
        _stop.clear()
    threading.Thread(target=_run, args=(exe, tracks, fetch_audio), daemon=True).start()
    return status()


def _run(exe, tracks, fetch_audio):
    try:
        adb(exe, "shell", "mkdir", "-p", REMOTE, timeout=20)
        there = set(adb(exe, "shell", "ls", REMOTE, timeout=30).split())
        seen, todo = set(), []
        for t in tracks:
            vid = t.get("id")
            if not vid or vid in seen:
                continue
            seen.add(vid)
            if vid in PHONE_HAVE or f"{vid}.json" in there:
                STATE["skipped"] += 1
                continue
            todo.append(t)
        STATE["total"] = len(todo)
        tmp = tempfile.mkdtemp(prefix="aura-usb-")
        with ThreadPoolExecutor(4) as ex:
            futs = {ex.submit(fetch_audio, t["id"]): t for t in todo}
            for f in as_completed(futs):
                if _stop.is_set():
                    break
                t = futs[f]
                try:
                    path = f.result()
                    if not path or not os.path.isfile(path):
                        raise RuntimeError("téléchargement raté")
                    ext = os.path.splitext(path)[1].lower() or ".m4a"
                    name = t["id"] + ext
                    adb(exe, "push", path, f"{REMOTE}/{name}")
                    mime = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".webm": "audio/webm", ".opus": "audio/ogg", ".ogg": "audio/ogg"}.get(ext, "audio/mp4")
                    meta = {k: t[k] for k in ("title", "artist", "thumb", "duration", "channel", "album", "albumId", "artistId", "sq", "vt", "src", "ep", "podcastId") if t.get(k) is not None}
                    meta.update(file=name, size=os.path.getsize(path), mime=mime)
                    jp = os.path.join(tmp, t["id"] + ".json")
                    with open(jp, "w", encoding="utf-8") as fh:
                        json.dump(meta, fh, ensure_ascii=False)
                    adb(exe, "push", jp, f"{REMOTE}/{t['id']}.json")       # en dernier = fichier complet
                    os.remove(jp)
                    PHONE_HAVE.add(t["id"])
                    STATE["done"] += 1
                except Exception as e:
                    print("usb", t.get("id"), e)
                    STATE["errors"] += 1
            if _stop.is_set():
                for f in futs:
                    f.cancel()
        shutil.rmtree(tmp, ignore_errors=True)
        STATE["state"] = "done"
    except Exception as ex:
        STATE.update(state="error", error=str(ex)[:200])


def fetch_direct(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=60) as r, open(dest + ".part", "wb") as out:
        shutil.copyfileobj(r, out, 1 << 16)
    os.replace(dest + ".part", dest)
    return dest
