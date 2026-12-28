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
    if subprocess.run([sys.executable, os.path.join(HERE, "scripts_check.py")]).returncode:
        sys.exit("TESTS PC : ÉCHEC (deux scripts de l'interface se gênent)")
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
        if set("c9") & set(" ".join(sys.argv[1:])) or not sys.argv[1:]:       # fondu enchaîné : sons fabriqués, au tempo connu
            subprocess.run([sys.executable, os.path.join(HERE, "sons_fondu.py"), os.path.join(copy, "cache")], check=True, stdout=subprocess.DEVNULL)
        if "s" in " ".join(sys.argv[1:]) or not sys.argv[1:]:              # faux exports Spotify, Google, Apple
            subprocess.run([sys.executable, os.path.join(HERE, "profils.py"), os.path.join(tmp, "exports")], check=True)
            os.environ["AURA_EXPORTS"] = os.path.join(tmp, "exports")
        if "0" in " ".join(sys.argv[1:]) or not sys.argv[1:]:              # fichiers perso : sons et vidéos fabriqués
            subprocess.run([sys.executable, os.path.join(HERE, "sons_perso.py"), os.path.join(copy, "static", "essai")], check=True)
        os.makedirs(os.path.join(copy, "android"))
        shutil.copy2(os.path.join(AURA, "android", "version.txt"), os.path.join(copy, "android"))
        env = dict(os.environ, AURA_DL_DIR=os.path.join(tmp, "musique"), AURA_NO_BROWSER="1", AURA_NO_YTUP="1", AURA_NO_RESTART="1", PYTHONIOENCODING="utf-8", PYTHONUNBUFFERED="1")
        fake = None                               # faux Chromecast (certificat fait par openssl, fourni avec Git)
        ossl = shutil.which("openssl") or next((p for p in [r"C:\Program Files\Git\usr\bin\openssl.exe", r"C:\Program Files\Git\mingw64\bin\openssl.exe"] if os.path.exists(p)), None)
        if ossl:
            cert, key = os.path.join(tmp, "cast.pem"), os.path.join(tmp, "cast.key")
            subprocess.run([ossl, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=fakecast"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if os.path.exists(cert):
                fake = subprocess.Popen([sys.executable, os.path.join(HERE, "fakecast.py"), cert, key, "18009", "18010"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                env["AURA_CAST_HOSTS"] = "127.0.0.1:18009:Enceinte test"
        log = open(os.path.join(tmp, "serveur.log"), "w", encoding="utf-8")
        exe = os.environ.get("AURA_EXE")             # serveur en Rust (Nightloop.exe) ; sinon le serveur Python de secours
        if exe:
            env.update(AURA_LOCAL_ONLY="1", AURA_NO_DISCORD="1", AURA_NO_HOTKEYS="1", NIGHTLOOP_DIR=copy, NIGHTLOOP_PORT=str(PORT))
        srv = subprocess.Popen([exe, "--serveur"] if exe else [sys.executable, "-c", f"import server; server.PORT = {PORT}; import tv; tv.C.PORT = {PORT}; server.app.run(host='127.0.0.1', port={PORT}, threaded=True)"],
                               cwd=copy, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            if not up():
                log.close(); print(open(os.path.join(tmp, "serveur.log"), encoding="utf-8").read()[-3000:])
                sys.exit("La copie de test d'Aura n'a pas démarré.")
            r = subprocess.run(["node", os.path.join(HERE, "pc.mjs"), os.path.join(tmp, "chrome"), " ".join(sys.argv[1:]), CHROME, str(PORT)],
                               env=dict(os.environ, AURA_FAKECAST="1" if fake else ""))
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
            if fake:
                fake.kill()
            log.close()
            if code:                              # en cas d'échec : les erreurs des télés / Chromecast du journal
                print(chr(10).join(l for l in open(os.path.join(tmp, "serveur.log"), encoding="utf-8", errors="replace").read().splitlines() if l.startswith(("tv ", "cast ")))[-1500:])
            time.sleep(1.5)                       # Chrome lâche ses fichiers avant le nettoyage du dossier temporaire
    only = " ".join(sys.argv[1:])
    if not only or "g" in only:                   # Chromecast de l'appli Android (téléphone seul), testé ici avec le JDK
        print("\n— Chromecast depuis le téléphone seul (code Android)", flush=True)
        sys.path.insert(0, HERE)
        import castjava
        if not castjava.run():
            code = code or 1
    if not only or "i" in only:                   # activité Discord (sans jamais parler au vrai Discord)
        print("\n— Activité Discord « Écoute Aura »", flush=True)
        if subprocess.run([sys.executable, os.path.join(HERE, "discord_check.py")], env=dict(os.environ, PYTHONIOENCODING="utf-8")).returncode:
            code = code or 1
    if not only or "m" in only:                   # relecture des diagnostics postés sur GitHub (faux tickets)
        print("\n— Relecture des diagnostics", flush=True)
        if subprocess.run([sys.executable, os.path.join(HERE, "diag_check.py")], env=dict(os.environ, PYTHONIOENCODING="utf-8")).returncode:
            code = code or 1
    print("\nTESTS PC :", "tout est bon" if code == 0 else "ÉCHEC", flush=True)
    return code


if __name__ == "__main__":
    sys.exit(main())
