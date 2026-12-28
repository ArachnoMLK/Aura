# -*- coding: utf-8 -*-
"""Import de fichiers sur le téléphone et échange avec le PC : le vrai code Android tourne dans Java sur ce PC,
relié à une copie neuve de Nightloop.   Usage : AURA_EXE=<Nightloop.exe> python tests/perso_java.py"""
import base64, glob, json, os, shutil, subprocess, sys, tempfile, time, urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__)); A = os.path.join(os.path.dirname(HERE), "android")
O = open(os.path.join(A, "outils.txt"), encoding="utf-8").read().strip()
JDK = sorted(glob.glob(os.path.join(O, "jdk", "jdk-*")))[-1]; PLAT = os.path.join(O, "plat", "android-36", "android.jar")
PC, TEL = 5198, 5197
ko = 0


def check(n, v, x=""):
    global ko; ko += not v; print(("  OK  " if v else "  ÉCHEC ") + n + (f"  — {x}" if x and not v else ""), flush=True)


def req(port, path, method="GET", body=None, h=None):
    d = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
    r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=d, method=method, headers={"Content-Type": "application/json", "Cookie": "aura_dev=teltest" if port == TEL else "aura_dev=pctest", **(h or {})})
    try:
        with urllib.request.urlopen(r, timeout=20) as x: return x.status, x.read(), dict((k.lower(), v) for k, v in x.headers.items())
    except urllib.error.HTTPError as e: return e.code, e.read(), {}


def j(*a, **k):
    c, b, _ = req(*a, **k); return json.loads(b or b"null")


def until(f, s=25):
    t = time.time()
    while time.time() - t < s:
        try:
            if f(): return True
        except Exception: pass
        time.sleep(.3)
    return False


def put(port, tok, data, **meta):
    for at in range(0, len(data), 4 << 20):
        c, _, _ = req(port, f"/api/own/part?t={tok}&at={at}", "POST", data[at:at + (4 << 20)]); assert c == 200, c
    return req(port, f"/api/own/done?t={tok}", "POST", meta)


def main():
    exe = os.environ["AURA_EXE"]; tmp = tempfile.mkdtemp(prefix="nightloop-perso-"); procs = []
    try:
        son = os.path.join(tmp, "sons"); copy = os.path.join(tmp, "pc"); cls = os.path.join(tmp, "cls"); tel = os.path.join(tmp, "tel")
        for d in (copy, cls, os.path.join(tel, "data")): os.makedirs(d)
        subprocess.run([sys.executable, os.path.join(HERE, "sons_perso.py"), son], check=True)
        cp = os.pathsep.join(glob.glob(os.path.join(A, "libs", "*.jar")))
        src = [f for f in glob.glob(os.path.join(A, "src", "**", "*.java"), recursive=True)] + glob.glob(os.path.join(A, "build", "gen", "**", "*.java"), recursive=True)
        subprocess.run([os.path.join(JDK, "bin", "javac.exe"), "-nowarn", "-encoding", "UTF-8", "-cp", cp + os.pathsep + PLAT, "-d", cls, *src, os.path.join(HERE, "PersoTest.java")], check=True, stderr=subprocess.DEVNULL)
        env = dict(os.environ, AURA_DL_DIR=os.path.join(tmp, "musique"), AURA_NO_BROWSER="1", AURA_NO_YTUP="1", AURA_NO_RESTART="1", AURA_LOCAL_ONLY="1", AURA_NO_DISCORD="1", AURA_NO_HOTKEYS="1", NIGHTLOOP_DIR=copy, NIGHTLOOP_PORT=str(PC))
        def pc():
            p = subprocess.Popen([exe, "--serveur"], cwd=copy, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); procs.append(p); assert until(lambda: req(PC, "/api/whoami")[0] == 200); return p
        p1 = pc()
        prof = j(PC, "/api/profiles", "POST", {"name": "Essai", "deviceName": "PC", "kind": "pc"})["profile"]["id"]
        req(PC, f"/api/profiles/{prof}/join", "POST", {"deviceName": "Tel", "kind": "phone"}, {"Cookie": "aura_dev=teltest"})
        tok = j(PC, "/api/pair")["url"].rsplit("/", 1)[1]                     # jeton de la copie d'essai
        json.dump({"host": "127.0.0.1", "port": str(PC), "token": tok, "name": "essai"}, open(os.path.join(tel, "data", "pc.json"), "w"))
        procs.append(subprocess.Popen([os.path.join(JDK, "bin", "java.exe"), "-cp", os.pathsep.join([cls, cp, PLAT]), "PersoTest", tel, str(TEL)], stdout=open(os.path.join(tmp, "tel.log"), "w"), stderr=subprocess.STDOUT))
        assert until(lambda: j(TEL, "/api/whoami")["pc"]["online"]), "téléphone pas relié"
        rd = lambda n: open(os.path.join(son, n), "rb").read()
        jpg = base64.b64encode(rd("rouge.jpg")).decode(); wav = rd("long.wav")

        c, b, _ = put(TEL, "00000000000000a1", wav, name="long.wav", title="Du téléphone", artist="Moi", duration=90, cover=jpg); t = json.loads(b)
        check("importé sur le téléphone", c == 200 and t["title"] == "Du téléphone" and t["duration"] == 90, b)
        check("lu depuis le téléphone, entier", req(TEL, f"/api/stream/{t['id']}?net=1")[1] == wav)
        c, b, h = req(TEL, f"/api/stream/{t['id']}", h={"Range": "bytes=1000-1999"}); check("avance rapide", c == 206 and b == wav[1000:2000], c)
        check("pochette", req(TEL, t["thumb"])[1] == rd("rouge.jpg"))
        check("arrivé tout seul sur le PC, même identifiant", until(lambda: [x["id"] for x in j(PC, "/api/own/list")] == [t["id"]]), j(PC, "/api/own/list"))
        check("le PC a le même son et la même pochette", req(PC, f"/api/stream/{t['id']}")[1] == wav and req(PC, t["thumb"])[1] == rd("rouge.jpg"))
        c, b, _ = put(TEL, "00000000000000a2", wav, name="copie.wav", title="x"); check("deux fois le même : reconnu", json.loads(b).get("dup") is True)

        c, b, _ = put(TEL, "00000000000000a3", rd("Lou - Clip.mp4"), name="Lou - Clip.mp4", title="Clip", artist="Lou", conv=True); v = json.loads(b)
        c, b, h = req(TEL, f"/api/stream/{v['id']}"); check("vidéo : seul le son est gardé", h["content-type"] == "audio/mp4" and len(b) < len(rd("Lou - Clip.mp4")) * .8, h)
        check("et le PC le reçoit sous le même identifiant", until(lambda: len(j(PC, "/api/own/list")) == 2) and req(PC, f"/api/stream/{v['id']}")[1] == b)
        c, b, _ = put(TEL, "00000000000000a4", rd("muet.mp4"), name="muet.mp4", title="m", conv=True); check("vidéo muette refusée", c == 422, (c, b))

        fl = rd("tags.flac"); c, b, _ = put(PC, "00000000000000b1", fl, name="tags.flac", title="Du PC", artist="Moi", duration=12, cover=jpg); f = json.loads(b)
        check("un son du PC se lit sur le téléphone", req(TEL, f"/api/stream/{f['id']}?net=1")[1] == fl and j(TEL, f"/api/playable/{f['id']}")["state"] == "ok")
        req(TEL, f"/api/download/{f['id']}", "POST", {"title": "Du PC", "artist": "Moi"})
        check("il se télécharge, au bon format", until(lambda: j(TEL, f"/api/download/{f['id']}/status")["state"] == "done") and req(TEL, f"/api/stream/{f['id']}")[2]["content-type"] == "audio/flac")
        r = j(TEL, f"/api/download/{f['id']}", method="DELETE"); check("retiré du téléphone, gardé sur le PC", r.get("kept") is True and req(PC, f"/api/stream/{f['id']}")[0] == 200, r)

        req(PC, "/api/quit", "POST", {}); p1.wait(10)
        assert until(lambda: not j(TEL, "/api/whoami")["pc"]["online"], 40)
        check("PC éteint : le son du téléphone se lit toujours", req(TEL, f"/api/stream/{t['id']}")[1] == wav)
        check("PC éteint : un son resté sur le PC est signalé absent", req(TEL, f"/api/stream/{f['id']}")[0] == 502 and j(TEL, f"/api/playable/{f['id']}")["state"] == "gone")
        c, b, _ = put(TEL, "00000000000000a5", rd("tags4.mp3"), name="tags4.mp3", title="Hors ligne", artist="Moi", duration=12); h = json.loads(b)
        pc(); check("importé PC éteint : envoyé au retour du PC", until(lambda: h["id"] in [x["id"] for x in j(PC, "/api/own/list")], 40))
        check("les fichiers du PC ont survécu au redémarrage", len(j(PC, "/api/own/list")) == 4)
    finally:
        try: req(PC, "/api/quit", "POST", {})
        except Exception: pass
        time.sleep(1)
        for p in procs:
            if p.poll() is None: p.kill()
        if ko: print(open(os.path.join(tmp, "tel.log"), errors="replace").read()[-1500:])
        time.sleep(.5); shutil.rmtree(tmp, ignore_errors=True)
    print("ÉCHEC" if ko else "tout est bon"); return ko


if __name__ == "__main__":
    sys.exit(1 if main() else 0)
