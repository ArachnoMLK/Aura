# -*- coding: utf-8 -*-
"""Mises à jour de Nightloop (PC) depuis les releases GitHub."""
import io, json, os, re, shutil, subprocess, time, urllib.request, zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
REPO = "ArachnoMLK/Aura"
API = f"https://api.github.com/repos/{REPO}/releases/latest"
ALL = f"https://api.github.com/repos/{REPO}/releases?per_page=15"     # versions d'essai comprises
ZIP = f"https://github.com/{REPO}/archive/refs/tags/{{tag}}.zip"
KEEP = {"data", "cache", "python.txt", ".git"}          # jamais touchés par une mise à jour
_last = {"at": 0, "tag": None, "beta": None, "pre": False}


def _get(url, timeout):
    req = urllib.request.Request(url, headers={"User-Agent": "Aura"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def mine():
    try:
        with open(os.path.join(ROOT, "android", "version.txt")) as f:
            return int(f.read().strip())
    except Exception:
        return 0


def vname(code):
    """1.0 à 1.59, puis 2.0 à partir du numéro 60 (les étiquettes GitHub restent v1.<numéro>)."""
    return f"1.{code}" if code < 60 else f"2.{code - 60}"


def _newest(rels):
    """La release la plus récente (numéro le plus haut) parmi une liste, brouillons exclus."""
    best = None
    for r in rels:
        tag = r.get("tag_name") or ""
        if r.get("draft") or not re.fullmatch(r"v1\.\d+", tag):
            continue
        if not best or int(tag[3:]) > int(best["tag_name"][3:]):
            best = r
    return best


def check(force=False, beta=False):
    """Compare la version installée à la dernière release (réponse gardée 10 min).
    beta : prend aussi les versions d'essai (« pre-release » sur GitHub), pour les tester avant tout le monde."""
    if force or time.time() - _last["at"] > 600 or _last["beta"] != beta:
        rel = _newest(json.loads(_get(ALL, 10))) if beta else json.loads(_get(API, 10))
        tag = (rel or {}).get("tag_name") or ""
        if not re.fullmatch(r"v1\.\d+", tag):
            raise ValueError("version GitHub illisible")
        _last.update(at=time.time(), tag=tag, beta=beta, pre=bool(rel.get("prerelease")))
    code = int(_last["tag"][3:])
    # un dossier Git est une copie de travail : on ne l'écrase jamais
    return {"mine": mine(), "code": code, "name": vname(code), "available": code > mine(), "pre": _last["pre"],
            "dev": os.path.exists(os.path.join(ROOT, ".git"))}


def install(beta=False):
    """Télécharge la dernière version et remplace les fichiers ; l'ancienne est gardée dans data/version-precedente."""
    st = check(force=True, beta=beta)
    if st["dev"]:
        raise RuntimeError("ce dossier est une copie Git, mets-le à jour avec « git pull »")
    if not st["available"]:
        raise RuntimeError("Nightloop est déjà à jour")
    files = {}
    with zipfile.ZipFile(io.BytesIO(_get(ZIP.format(tag=_last["tag"]), 60))) as z:
        for e in z.infolist():
            rel = e.filename.partition("/")[2]           # retire le dossier « Aura-1.x/ »
            if e.is_dir() or not rel or rel.split("/")[0] in KEEP:
                continue
            dst = os.path.abspath(os.path.join(ROOT, rel))
            if not dst.startswith(ROOT + os.sep):
                raise RuntimeError("archive invalide")
            files[rel] = z.read(e)
    if "server.py" not in files or "static/app.js" not in files:
        raise RuntimeError("archive incomplète")
    for rel, b in files.items():
        if rel.endswith(".py"):
            compile(b, rel, "exec")                      # un fichier abîmé arrête tout avant le remplacement

    old = os.path.join(ROOT, "data", "version-precedente")
    shutil.rmtree(old, ignore_errors=True)
    done = []
    try:
        for rel, b in files.items():
            dst, bak = os.path.join(ROOT, rel), os.path.join(old, rel)
            had = os.path.exists(dst)
            if had:
                os.makedirs(os.path.dirname(bak), exist_ok=True)
                shutil.copy2(dst, bak)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            done.append((dst, bak if had else None))
            with open(dst, "wb") as f:
                f.write(b)
    except Exception:
        for dst, bak in done:                            # échec en cours de route : on remet l'ancienne version
            if bak:
                shutil.copy2(bak, dst)
            elif os.path.exists(dst):
                os.remove(dst)
        raise
    # l'ancien APK ne correspond plus à version.txt : les téléphones prendront celui de GitHub
    for n in ("Aura.apk", "Aura.apk.idsig"):
        try:
            os.remove(os.path.join(ROOT, "android", n))
        except OSError:
            pass
    return st


def restart():
    """Relance Nightloop en arrière-plan quelques secondes après l'arrêt du serveur actuel."""
    subprocess.Popen("ping -n 4 127.0.0.1 >nul & wscript Aura.vbs", shell=True, cwd=ROOT,
                     env=dict(os.environ, AURA_NO_BROWSER="1"), creationflags=subprocess.CREATE_NO_WINDOW,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
