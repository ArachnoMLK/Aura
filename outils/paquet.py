# -*- coding: utf-8 -*-
"""Fabrique Nightloop.exe et Nightloop-windows.zip (le fichier à joindre à chaque version publiée).
Usage : python outils/paquet.py   (cargo doit être dans le PATH ; à lancer après android/build.py, qui fixe le numéro)"""
import glob, os, shutil, subprocess, sys, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
# les chemins de ce PC ne doivent pas se retrouver dans le programme publié
home = os.environ.get("CARGO_HOME") or os.path.expanduser("~/.cargo")
flags = [f"--remap-path-prefix={p}={n}" for p, n in ((os.path.expanduser("~"), "~"), (ROOT, "nightloop"), (home, "cargo"))]
env = dict(os.environ, CARGO_ENCODED_RUSTFLAGS="\x1f".join(flags))
if subprocess.run(["cargo", "build", "--release"], cwd="rust", env=env).returncode:
    sys.exit("Compilation impossible.")
target = os.path.join(os.environ.get("CARGO_TARGET_DIR") or os.path.join(ROOT, "rust", "target"), "release")
dll = max(glob.glob(os.path.join(glob.escape(target), "build", "webview2-com-sys", "*", "out", "x64", "WebView2Loader.dll")) + glob.glob(os.path.join(glob.escape(target), "build", "webview2-com-sys-*", "out", "x64", "WebView2Loader.dll")), key=os.path.getmtime)
for src, dst in ((os.path.join(target, "nightloop.exe"), "Nightloop.exe"), (dll, "WebView2Loader.dll")):
    if os.path.exists(dst):                        # en cours d'utilisation : Windows accepte de le renommer, pas de l'écraser
        for n in range(1, 20):                     # un ancien encore ouvert ne s'efface pas : on prend le nom suivant
            old = os.path.splitext(dst)[0] + (f".{n}" if n > 1 else "") + ".ancien"
            try:
                os.replace(dst, old)
                break
            except PermissionError:
                continue
        else:
            sys.exit(f"Impossible de remplacer {dst}.")
    shutil.copyfile(src, dst)
if os.path.basename(os.path.expanduser("~")).encode() in open("Nightloop.exe", "rb").read():
    sys.exit("Le programme contient encore un chemin de ce PC.")
if subprocess.run([os.path.join(ROOT, "Nightloop.exe"), "--check"]).returncode:
    sys.exit("Windows refuse de lancer Nightloop.exe.")
files = subprocess.run(["git", "ls-files", "-z"], capture_output=True, check=True).stdout.decode().split("\0")
keep = [f for f in files if f and (f.startswith(("static/", "outils/")) or f == "android/version.txt" or ("/" not in f and not f.startswith(".git")))]
with zipfile.ZipFile("Nightloop-windows.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for f in ["Nightloop.exe", "WebView2Loader.dll"] + keep:
        z.write(f, f)
print("OK : Nightloop-windows.zip", os.path.getsize("Nightloop-windows.zip") // 1024, "Ko,", len(keep) + 2, "fichiers")
