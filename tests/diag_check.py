# -*- coding: utf-8 -*-
"""Vérifie outils/diagnostics.py avec de faux tickets (dont des tickets piégés). Lancé par tests/pc.py (partie m)."""
import json, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(os.path.dirname(HERE), "outils", "diagnostics.py")
ok = ko = 0


def check(name, cond, info=""):
    global ok, ko
    ok, ko = ok + bool(cond), ko + (not cond)
    print(("  OK  " if cond else "  ÉCHEC ") + name + (f"  — {info}" if info and not cond else ""))


def rep(i, ram, ms, **k):
    return {"s": 1, "id": f"app{i}", "v": 49, "jours": 3, "appareil": {"app": "Android", "modele": f"Tel {i}", "ram_go": ram}, "reglages": {"effets": True},
            "mesures": {"page home": [20, ms, ms * 3]}, "boutons": {"btn-play": 10}, "lents": {}, "erreurs": {}, **k}


def issue(n, title, r):
    return {"number": n, "title": title, "createdAt": f"2026-12-{n:02}", "body": "Texte\n```json\n" + (r if isinstance(r, str) else json.dumps(r)) + "\n```"}


def run(items):
    with tempfile.TemporaryDirectory() as t:
        p = os.path.join(t, "t.json")
        json.dump(items, open(p, "w", encoding="utf-8"))
        r = subprocess.run([sys.executable, TOOL, p], capture_output=True, text=True, encoding="utf-8")
        return r.returncode, r.stdout + r.stderr


l = [issue(i, "[Diagnostic] x", rep(i, 3 if i < 4 else 8, 300 if i < 4 else 100)) for i in range(1, 7)]
c, o = run(l)
check("6 diagnostics relus", c == 0 and "6 diagnostic(s)" in o, o[-300:])
check("la lenteur est reliée au peu de mémoire (3 fois plus lent)", "page home : 3.0 fois plus lent avec « mémoire ≤ 4 Go »" in o, o[-600:])
check("les clics sont additionnés", "btn-play" in o and "60" in o)
c, o = run(l + [issue(8, "[Diagnostic] x", rep(1, 3, 310))])
check("un appareil qui renvoie un rapport ne compte qu'une fois", "6 diagnostic(s)" in o)
c, o = run(l[:2])
check("trop peu d'appareils : pas de conclusion", "Pas assez d'appareils" in o)
c, o = run([issue(1, "[Diagnostic] x", "{cassé"), issue(2, "[Diagnostic] x", {"s": 1, "mesures": {"a": ["x", {}, None]}}), {"number": 3, "title": "[Diagnostic] vide", "body": None},
            {"number": 4, "title": "Autre ticket", "body": "rien"}, {"number": 5, "title": "[Suggestion] Un \x1b[31mthème clair", "body": "Merci\x07"}])
check("tickets cassés ou piégés : ignorés sans planter", c == 0 and "1 suggestion(s)" in o and "\x1b" not in o and "\x07" not in o, o[-300:])
c, o = run([issue(1, "[Diagnostic] x", {**rep(1, 3, 300), "id": "K7QX2M"}), {"number": 2, "title": "[Suggestion] #K7QX2M · Un thème clair", "body": "Merci"}, {"number": 3, "title": "[Suggestion] #ABCDEF · Autre", "body": ""}])
check("le tag sépare les utilisateurs et relie suggestion et appareil", "#K7QX2M (Tel 1)\n    ticket 2 : Un thème clair" in o and "#ABCDEF\n    ticket 3" in o, o[-400:])
print(f"{ok} réussis, {ko} échoués")
sys.exit(1 if ko else 0)
