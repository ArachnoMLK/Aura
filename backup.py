# -*- coding: utf-8 -*-
"""Sauvegarde automatique de la bibliothèque (PC) : un zip par jour dans data/sauvegardes, les 10 derniers gardés.
Contenu : bibliothèques des profils (data/lib), profils, goûts (data/taste) et liste des téléchargements.
Jamais : config.json (jeton d'appairage), journal, cache audio."""
import json, os, re, shutil, threading, time, zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
DIR = os.path.join(DATA, "sauvegardes")
KEEP = 10
NAME = re.compile(r"^aura-(\d{4}-\d{2}-\d{2})(-\d{6})?\.zip$")
_lock = threading.Lock()


def _files():
    out = []
    for sub in ("lib", "taste"):
        base = os.path.join(DATA, sub)
        for dp, _, fs in os.walk(base):
            for f in fs:
                if f.endswith(".json") and ".backup" not in f:
                    out.append(os.path.join(dp, f))
    for f in ("profiles.json", "downloads.json"):
        p = os.path.join(DATA, f)
        if os.path.isfile(p):
            out.append(p)
    return out


def listing():
    try:
        names = sorted((n for n in os.listdir(DIR) if NAME.match(n)), reverse=True)
    except FileNotFoundError:
        return []
    return [{"name": n, "at": os.path.getmtime(os.path.join(DIR, n)), "size": os.path.getsize(os.path.join(DIR, n))} for n in names]


def make(tag=""):
    """Crée une sauvegarde maintenant ; renvoie son nom."""
    with _lock:
        os.makedirs(DIR, exist_ok=True)
        name = f"aura-{time.strftime('%Y-%m-%d')}{tag}.zip"
        tmp = os.path.join(DIR, name + ".part")
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
            for p in _files():
                try:
                    with open(p, "rb") as fh:
                        b = fh.read()
                    json.loads(b)                              # un fichier abîmé n'écrase pas une bonne sauvegarde
                except Exception:
                    continue
                z.writestr(os.path.relpath(p, DATA).replace(os.sep, "/"), b)
        os.replace(tmp, os.path.join(DIR, name))
        for old in listing()[KEEP:]:
            try:
                os.remove(os.path.join(DIR, old["name"]))
            except OSError:
                pass
        return name


def restore(name):
    """Remet les bibliothèques et les goûts d'une sauvegarde (l'état actuel est sauvegardé avant). Aura doit redémarrer ensuite."""
    if not NAME.match(name or ""):
        raise ValueError("sauvegarde inconnue")
    src = os.path.join(DIR, name)
    with zipfile.ZipFile(src) as z:
        items = {n: z.read(n) for n in z.namelist() if (n.startswith(("lib/", "taste/")) and n.endswith(".json") and ".." not in n)}
    if not any(n.startswith("lib/") for n in items):
        raise ValueError("sauvegarde vide")
    make(time.strftime("-%H%M%S"))                             # filet de sécurité : l'état actuel d'abord
    for n, b in items.items():
        json.loads(b)
        dst = os.path.join(DATA, *n.split("/"))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst + ".tmp", "wb") as fh:
            fh.write(b)
        os.replace(dst + ".tmp", dst)
    return len(items)


def start():
    def loop():
        time.sleep(90)
        while True:
            today = time.strftime("%Y-%m-%d")
            if not any(b["name"].startswith(f"aura-{today}") for b in listing()):
                try:
                    print("sauvegarde :", make(), flush=True)
                except Exception as ex:
                    print("sauvegarde impossible :", ex, flush=True)
            time.sleep(3600)
    threading.Thread(target=loop, daemon=True).start()
