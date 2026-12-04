"""Deux appareils hors ligne en même temps : rien ne doit se perdre ni compter deux fois.
python tests/test_synchro.py"""
import os, random, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import taste


class Dev:
    def __init__(s, n): s.n, s.db, s.out, s.cur, s.ep, s.k, s.cut = n, {}, {}, 0, None, 0, 0

    def play(s, t, kind="p"):
        s.k += 1
        e = {"i": f"{s.n}.{s.k}", "k": kind, "t": t, "x": "a"}
        s.db[e["i"]] = s.out[e["i"]] = e
        if kind == "x": s.wipe(t)

    def wipe(s, t):
        s.cut = max(s.cut, t)
        for d in (s.db, s.out):
            for i in [i for i, e in d.items() if e["k"] != "x" and e["t"] <= s.cut]: del d[i]

    def sync(s, root, lost=False):
        while True:
            out = list(s.out.values())[:500]
            r, _ = taste.sync(root, "p1", {"cur": s.cur, "epoch": s.ep, "ev": out})
            if lost: return                                   # réponse perdue : l'appareil renverra tout
            for e in r["ev"]:
                if e["k"] == "x": s.db[e["i"]] = e; s.wipe(e["t"])
                elif e["t"] > s.cut: s.db[e["i"]] = e
            for e in out: s.out.pop(e["i"], None)
            s.cur, s.ep = r["cur"], r["epoch"]
            if not r["more"] and len(out) < 500: return


with tempfile.TemporaryDirectory() as root:
    R = random.Random(4); pc, tel, ip = Dev("pc"), Dev("tel"), Dev("ip"); t = 1000
    for jour in range(40):
        for d in (pc, tel, ip):
            for _ in range(R.randint(0, 90)): t += 1; d.play(t)
        for d in (pc, tel, ip):
            if R.random() < .35: d.sync(root, lost=R.random() < .3)
        if R.random() < .2: taste._mem.clear()                # PC redémarré
    total = pc.k + tel.k + ip.k
    for _ in range(2):
        for d in (pc, tel, ip): d.sync(root)
    assert pc.db.keys() == tel.db.keys() == ip.db.keys() and len(pc.db) == total, (total, len(pc.db), len(tel.db), len(ip.db))
    print("fusion :", total, "écoutes, identiques sur les 3 appareils")
    neuf = Dev("neuf"); neuf.sync(root); assert len(neuf.db) == total
    for _ in range(50): t += 1; tel.play(t)                   # le téléphone écoute hors ligne, puis on efface tout sur le PC
    t += 1; pc.play(t, "x"); pc.sync(root)
    for _ in range(7): t += 1; tel.play(t)
    for _ in range(2):
        for d in (pc, tel, ip, neuf): d.sync(root)
    taste._mem.clear(); ip.sync(root)
    assert all(len(d.db) == 8 for d in (pc, tel, ip, neuf)), [len(d.db) for d in (pc, tel, ip, neuf)]
    print("tout effacer : les anciennes écoutes ne reviennent pas, les 7 nouvelles restent")
