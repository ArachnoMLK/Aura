# -*- coding: utf-8 -*-
"""
Fabrique l'APK Aura (sans Android Studio ni Gradle).
Outils : JDK 17 + build-tools Android (d8, aapt2, zipalign, apksigner) + android.jar de la plateforme 36,
rangés comme ceci : <outils>/jdk/jdk-17*, <outils>/bt/android-16, <outils>/plat/android-36/android.jar
Usage : python build.py   (ou double-clic sur build.bat)
"""
import glob, os, re, shutil, subprocess, sys, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
# dossier des outils : variable AURA_OUTILS, sinon le chemin écrit dans outils.txt (fichier local, non publié), sinon android/outils
_txt = os.path.join(HERE, "outils.txt")
OUTILS = os.environ.get("AURA_OUTILS") or (open(_txt, encoding="utf-8").read().strip() if os.path.exists(_txt) else os.path.join(HERE, "outils"))
JDK = sorted(glob.glob(os.path.join(OUTILS, "jdk", "jdk-*")))[-1]
BT = os.path.join(OUTILS, "bt", "android-16")
PLAT = os.path.join(OUTILS, "plat", "android-36", "android.jar")
B = os.path.join(HERE, "build")
LIBS = sorted(glob.glob(os.path.join(HERE, "libs", "*.jar")))
ENV = dict(os.environ, JAVA_HOME=JDK, PATH=os.path.join(JDK, "bin") + os.pathsep + os.environ["PATH"])


def run(*cmd):
    r = subprocess.run(list(cmd), env=ENV, capture_output=True, text=True, encoding="utf-8", errors="replace", shell=cmd[0].endswith(".bat"))
    out = (r.stdout + r.stderr).strip()
    lines = [l for l in out.splitlines() if "warning: [options]" not in l and l.strip()]
    if r.returncode != 0:
        print("\n".join(lines[-40:]))
        sys.exit("ÉCHEC : " + os.path.basename(cmd[0]))
    return lines


def vname(c):                                  # même règle que static/news.js
    return f"1.{c}" if c < 60 else f"2.{c - 60}"


def step(n, msg):
    print(f"[{n}/7] {msg}")


# version
vf = os.path.join(HERE, "version.txt")
code = int(open(vf).read().strip()) + 1 if os.path.exists(vf) else 1
news = re.search(r"\{ v: (\d+)", open(os.path.join(HERE, "..", "static", "news.js"), encoding="utf-8").read())
if not news or int(news.group(1)) != code:
    sys.exit(f"Ajoute d'abord les nouveautés de la version {vname(code)} en haut de static/news.js (elles s'affichent à l'ouverture).")
# tests PC obligatoires (sur une copie neuve d'Aura) ; AURA_SANS_TESTS=1 seulement pour un essai local jamais publié
if os.environ.get("AURA_SANS_TESTS") != "1":
    print("Tests PC (obligatoires avant publication)…")
    if subprocess.run([sys.executable, os.path.join(HERE, "..", "tests", "pc.py")]).returncode != 0:
        sys.exit("Tests PC échoués : construction bloquée. Corrige puis relance.")
open(vf, "w").write(str(code))
name = vname(code)

shutil.rmtree(B, ignore_errors=True)
os.makedirs(os.path.join(B, "classes"))
os.makedirs(os.path.join(B, "gen"))
os.makedirs(os.path.join(B, "dex"))

step(1, "Copie de l'interface (Aura/static -> assets/www)")
www = os.path.join(HERE, "assets", "www")
shutil.rmtree(www, ignore_errors=True)
run("node", "--expose-internals", os.path.join(HERE, "..", "outils", "lang", "traduire.js"))      # interface anglaise (static/en)
shutil.copytree(os.path.join(HERE, "..", "static"), www)

step(2, "Ressources Android")
run(os.path.join(BT, "aapt2.exe"), "compile", "--dir", os.path.join(HERE, "res"), "-o", os.path.join(B, "res.zip"))
run(os.path.join(BT, "aapt2.exe"), "link", "-o", os.path.join(B, "app-unsigned.apk"), "-I", PLAT,
    "--manifest", os.path.join(HERE, "AndroidManifest.xml"), "-A", os.path.join(HERE, "assets"),
    "--min-sdk-version", "34", "--target-sdk-version", "34", "--version-code", str(code), "--version-name", name,
    "--java", os.path.join(B, "gen"), os.path.join(B, "res.zip"))

step(3, "Compilation Java")
srcs = glob.glob(os.path.join(HERE, "src", "**", "*.java"), recursive=True) + glob.glob(os.path.join(B, "gen", "**", "*.java"), recursive=True)
run(os.path.join(JDK, "bin", "javac.exe"), "-nowarn", "-source", "8", "-target", "8", "-encoding", "UTF-8",
    "-bootclasspath", PLAT + os.pathsep + os.path.join(BT, "core-lambda-stubs.jar"),
    "-cp", os.pathsep.join(LIBS), "-d", os.path.join(B, "classes"), *srcs)

step(4, "Conversion DEX (code de l'appli + NewPipe et bibliothèques)")
run(os.path.join(JDK, "bin", "jar.exe"), "cf", os.path.join(B, "classes.jar"), "-C", os.path.join(B, "classes"), ".")
run(os.path.join(BT, "d8.bat"), "--release", "--min-api", "34", "--lib", PLAT, "--output", os.path.join(B, "dex"),
    os.path.join(B, "classes.jar"), *LIBS)

step(5, "Assemblage")
with zipfile.ZipFile(os.path.join(B, "app-unsigned.apk"), "a", zipfile.ZIP_DEFLATED) as apk:
    names = set(apk.namelist())
    for dex in sorted(glob.glob(os.path.join(B, "dex", "classes*.dex"))):
        apk.write(dex, os.path.basename(dex))
    # ressources Java des bibliothèques (ex. tables d'entités de jsoup, messages de Rhino)
    for lib in LIBS:
        with zipfile.ZipFile(lib) as z:
            for e in z.infolist():
                n = e.filename
                if e.is_dir() or n.endswith(".class") or n.upper().startswith("META-INF/") or n in names or n.endswith(".proto"):
                    continue
                apk.writestr(n, z.read(n))
                names.add(n)
aligned = os.path.join(B, "app-aligned.apk")
run(os.path.join(BT, "zipalign.exe"), "-f", "-p", "4", os.path.join(B, "app-unsigned.apk"), aligned)

step(6, "Signature")
ks = os.path.join(HERE, "aura.keystore")
if not os.path.exists(ks):
    run(os.path.join(JDK, "bin", "keytool.exe"), "-genkeypair", "-keystore", ks, "-alias", "aura", "-keyalg", "RSA", "-keysize", "2048",
        "-validity", "10000", "-storepass", "aura-local", "-keypass", "aura-local", "-dname", "CN=Aura")
out = os.path.join(HERE, "Aura.apk")
run(os.path.join(BT, "apksigner.bat"), "sign", "--ks", ks, "--ks-pass", "pass:aura-local", "--key-pass", "pass:aura-local", "--out", out, aligned)

step(7, f"OK : {out}  (version {name}, {os.path.getsize(out) // 1024} Ko)")
