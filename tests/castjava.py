# -*- coding: utf-8 -*-
"""Teste sur le PC le Chromecast de l'appli Android (téléphone seul) : compile Cast.java, CastHub.java… avec le JDK
des outils Android et les fait parler au faux Chromecast (fakecast.py). Lancé par tests/pc.py ; seul : python tests/castjava.py"""
import glob, os, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ANDROID = os.path.join(os.path.dirname(HERE), "android")


def jdk():
    txt = os.path.join(ANDROID, "outils.txt")
    outils = open(txt, encoding="utf-8").read().strip() if os.path.exists(txt) else os.path.join(ANDROID, "outils")
    found = sorted(glob.glob(os.path.join(outils, "jdk", "jdk-*")))
    return found[-1] if found else None


def run():
    j = jdk()
    ossl = shutil.which("openssl") or next((p for p in [r"C:\Program Files\Git\usr\bin\openssl.exe", r"C:\Program Files\Git\mingw64\bin\openssl.exe"] if os.path.exists(p)), None)
    if not j or not ossl:
        print("  (Chromecast du téléphone non testé : JDK ou openssl introuvable)")
        return True
    src = os.path.join(ANDROID, "src", "com", "aura", "app")
    libs = os.path.join(ANDROID, "libs", "nanojson.jar")
    with tempfile.TemporaryDirectory() as tmp:
        out = os.path.join(tmp, "classes")
        files = [os.path.join(src, f) for f in ("Cast.java", "CastHub.java", "Http.java", "J.java")] + [os.path.join(HERE, "CastTest.java")]
        r = subprocess.run([os.path.join(j, "bin", "javac.exe"), "-nowarn", "-encoding", "UTF-8", "-cp", libs, "-d", out, *files],
                           capture_output=True, text=True, encoding="utf-8", errors="replace")
        if r.returncode:
            print("  ÉCHEC compilation du Chromecast Android\n" + (r.stdout + r.stderr)[-2000:])
            return False
        cert, key = os.path.join(tmp, "c.pem"), os.path.join(tmp, "c.key")
        subprocess.run([ossl, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=fakecast"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        fake = subprocess.Popen([sys.executable, os.path.join(HERE, "fakecast.py"), cert, key, "18019", "18020"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            r = subprocess.run([os.path.join(j, "bin", "java.exe"), "-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-cp", out + os.pathsep + libs, "CastTest", "18020", "18019"],
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=240)
            print(r.stdout.rstrip())
            if r.stderr.strip():
                print(r.stderr[-1500:])
            return r.returncode == 0
        except subprocess.TimeoutExpired:
            print("  ÉCHEC le test du Chromecast Android ne s'est pas terminé")
            return False
        finally:
            fake.kill()


if __name__ == "__main__":
    sys.exit(0 if run() else 1)
