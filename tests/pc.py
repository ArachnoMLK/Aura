# -*- coding: utf-8 -*-
"""
Tests automatiques d'Aura PC, obligatoires avant chaque publication (android/build.py les lance).
Une copie neuve d'Aura tourne dans un dossier temporaire, sur le port 5199, sans tes données ni tes
téléchargements ; Chrome (invisible) y joue le rôle d'un utilisateur. Rien n'est écrit dans Aura/data.
Usage : python tests/pc.py [lettres des parties]   ->  code de sortie 0 si tout passe.
"""
import os, shutil, subprocess, sys, tempfile, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
AURA = os.path.dirname(HERE)
PORT = 5199
CHROME = next((p for p in [r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                           os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe")] if os.path.exists(p)), None)


def up(timeout=40):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/whoami", timeout=2).close()
            return True
        except Exception:
            time.sleep(.5)
    return False


def main():
    if not CHROME or not shutil.which("node"):
        sys.exit("Tests impossibles : il faut Google Chrome et Node.js sur ce PC.")
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/whoami", timeout=2).close()
        sys.exit(f"Le port {PORT} est déjà pris (une autre copie de test tourne ?).")
    except Exception:
        pass
    with tempfile.TemporaryDirectory(prefix="aura-tests-") as tmp:
        copy = os.path.join(tmp, "Aura")
        os.makedirs(copy)
        for f in os.listdir(AURA):
            if f.endswith(".py"):
                shutil.copy2(os.path.join(AURA, f), copy)
        shutil.copytree(os.path.join(AURA, "static"), os.path.join(copy, "static"))
        os.makedirs(os.path.join(copy, "android"))
        shutil.copy2(os.path.join(AURA, "android", "version.txt"), os.path.join(copy, "android"))
        env = dict(os.environ, AURA_DL_DIR=os.path.join(tmp, "musique"), AURA_NO_BROWSER="1", AURA_NO_YTUP="1", AURA_NO_RESTART="1", PYTHONIOENCODING="utf-8")
        log = open(os.path.join(tmp, "serveur.log"), "w", encoding="utf-8")
        srv = subprocess.Popen([sys.executable, "-c", f"import server; server.PORT = {PORT}; import tv; tv.C.PORT = {PORT}; server.app.run(host='127.0.0.1', port={PORT}, threaded=True)"],
                               cwd=copy, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            if not up():
                log.close(); print(open(os.path.join(tmp, "serveur.log"), encoding="utf-8").read()[-3000:])
                sys.exit("La copie de test d'Aura n'a pas démarré.")
            r = subprocess.run(["node", os.path.join(HERE, "pc.mjs"), os.path.join(tmp, "chrome"), " ".join(sys.argv[1:]), CHROME, str(PORT)])
            code = r.returncode
        finally:
            try:
                urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{PORT}/api/quit", method="POST"), timeout=3)
            except Exception:
                pass
            try:
                srv.wait(8)
            except Exception:
                srv.kill()
            log.close()
            time.sleep(1.5)                       # Chrome lâche ses fichiers avant le nettoyage du dossier temporaire
    print("\nTESTS PC :", "tout est bon" if code == 0 else "ÉCHEC", flush=True)
    return code


if __name__ == "__main__":
    sys.exit(main())
