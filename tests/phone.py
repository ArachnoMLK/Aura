# -*- coding: utf-8 -*-
"""
Tests d'Aura sur le vrai téléphone (branché en USB, débogage USB autorisé), à lancer à la main :
    python tests/phone.py [lettres des parties]      (voir tests/phone.mjs)
Une copie d'essai « Aura Essai » (paquet com.aura.essai, ses propres données) est faite à partir de la dernière
construction (android/build.py) et installée À CÔTÉ de la vraie appli, qui est arrêtée pendant les tests (même port
local) puis relancée. Rien n'est touché dans le profil ni la bibliothèque de la vraie appli.
Option --garder : laisse Aura Essai installée à la fin (sinon elle est désinstallée).
"""
import glob, os, re, shutil, subprocess, sys, time, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
A = os.path.join(os.path.dirname(HERE), "android")
OUTILS = open(os.path.join(A, "outils.txt"), encoding="utf-8").read().strip()
JDK = glob.glob(os.path.join(OUTILS, "jdk", "jdk-17*"))[0]
BT = os.path.join(OUTILS, "bt", "android-16"); PLAT = os.path.join(OUTILS, "plat", "android-36", "android.jar")
B = os.path.join(A, "build")
ADB = shutil.which("adb") or os.path.expanduser(r"~\Documents\Optimisation Galaxy A16\platform-tools\adb.exe")
PKG = "com.aura.essai"
env = dict(os.environ, JAVA_HOME=JDK, PATH=os.path.join(JDK, "bin") + os.pathsep + os.environ["PATH"])


def run(*a):
    subprocess.run(a, check=True, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def essai():
    """APK « Aura Essai » à partir de build/ (res.zip + dex de la dernière construction)."""
    tmp = os.path.join(B, "essai"); shutil.rmtree(tmp, ignore_errors=True); os.makedirs(tmp)
    man = open(os.path.join(A, "AndroidManifest.xml"), encoding="utf-8").read().replace('android:label="Nightloop"', 'android:label="Nightloop Essai"')
    # sinon Android restaure une vieille sauvegarde juste après l'installation : il efface les données et ferme l'appli en plein test
    man = re.sub(r'\s+android:allowBackup="[^"]*"', "", man).replace("<application", '<application android:allowBackup="false"', 1)
    open(os.path.join(tmp, "AndroidManifest.xml"), "w", encoding="utf-8").write(man)
    code = open(os.path.join(A, "version.txt")).read().strip()
    un = os.path.join(tmp, "u.apk")
    run(os.path.join(BT, "aapt2.exe"), "link", "-o", un, "-I", PLAT, "--manifest", os.path.join(tmp, "AndroidManifest.xml"), "-A", os.path.join(A, "assets"),
        "--min-sdk-version", "34", "--target-sdk-version", "34", "--version-code", code, "--version-name", f"1.{code}-essai",
        "--rename-manifest-package", PKG, os.path.join(B, "res.zip"))
    with zipfile.ZipFile(un, "a", zipfile.ZIP_DEFLATED) as apk:
        names = set(apk.namelist())
        for dex in sorted(glob.glob(os.path.join(B, "dex", "classes*.dex"))):
            apk.write(dex, os.path.basename(dex))
        for lib in sorted(glob.glob(os.path.join(A, "libs", "*.jar"))):
            with zipfile.ZipFile(lib) as z:
                for e in z.infolist():
                    n = e.filename
                    if e.is_dir() or n.endswith(".class") or n.upper().startswith("META-INF/") or n in names or n.endswith(".proto"):
                        continue
                    apk.writestr(n, z.read(n)); names.add(n)
    al = os.path.join(tmp, "a.apk")
    run(os.path.join(BT, "zipalign.exe"), "-f", "-p", "4", un, al)
    out = os.path.join(tmp, "AuraEssai.apk")
    run(os.path.join(BT, "apksigner.bat"), "sign", "--ks", os.path.join(A, "aura.keystore"), "--ks-pass", "pass:aura-local", "--key-pass", "pass:aura-local", "--out", out, al)
    return out


def adb(*a):
    return subprocess.run([ADB, *a], capture_output=True, text=True, encoding="utf-8", errors="replace").stdout


def clean():
    """Efface de Musique/Aura les sons téléchargés par Aura Essai, et seulement ceux-là (avant la 1.52 ils y restaient en double)."""
    adb("shell", f"content delete --uri content://media/external/audio/media --where \"owner_package_name='{PKG}'\"")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if "device" not in adb("devices"):
        sys.exit("Aucun téléphone branché (ou débogage USB pas autorisé).")
    adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    if "isKeyguardShowing=true" in adb("shell", "dumpsys", "window"):
        sys.exit("Téléphone verrouillé : déverrouille-le puis relance (derrière l'écran de verrouillage, Android bride l'appli et tout échoue).")
    apk = essai()
    stay = adb("shell", "settings", "get", "global", "stay_on_while_plugged_in").strip() or "0"
    clean()
    adb("uninstall", PKG)                            # toujours une appli neuve : des restes d'une série précédente fausseraient les tests
    print("Aura Essai :", adb("install", "-r", apk).strip().splitlines()[-1])
    adb("shell", "pm", "grant", PKG, "android.permission.POST_NOTIFICATIONS")
    time.sleep(25)                                   # Samsung ouvre puis ferme l'appli tout seul après une installation (optimisation)
    vol = (adb("shell", "cmd", "media_session", "volume", "--stream", "3", "--get").split("volume is ") + ["9"])[1].split()[0]
    real = bool(adb("shell", "pidof", "com.aura.app").strip())
    adb("shell", "am", "force-stop", "com.aura.app")
    adb("shell", "cmd", "media_session", "volume", "--stream", "3", "--set", "1")         # tests presque en silence
    adb("shell", "svc", "power", "stayon", "true")                                       # l'écran reste allumé pendant les tests
    try:
        code = subprocess.run(["node", os.path.join(HERE, "phone.mjs"), ADB, PKG, " ".join(args)]).returncode
    finally:
        adb("shell", "settings", "put", "global", "stay_on_while_plugged_in", stay)
        adb("shell", "svc", "wifi", "enable")
        adb("shell", "am", "force-stop", PKG)
        clean()
        if "--garder" not in sys.argv:
            adb("uninstall", PKG)
        adb("shell", "cmd", "media_session", "volume", "--stream", "3", "--set", vol)
        adb("forward", "--remove-all")
        if real:
            adb("shell", "am", "start", "-n", "com.aura.app/.MainActivity")   # jamais « monkey » : il active la rotation automatique du téléphone
    print("\nTESTS TÉLÉPHONE :", "tout est bon" if code == 0 else "ÉCHEC")
    return code


if __name__ == "__main__":
    sys.exit(main())
