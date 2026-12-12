# -*- coding: utf-8 -*-
"""Vérifie l'activité Discord construite par discord_rpc, sans jamais parler au vrai Discord.
Lancé par tests/pc.py (partie d) ; code de sortie 0 si tout passe."""
import os, sys, time
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import discord_rpc as d

ok = ko = 0


def check(name, cond, info=""):
    global ok, ko
    ok, ko = ok + bool(cond), ko + (not cond)
    print(("  OK  " if cond else "  ÉCHEC ") + name + (f"  — {info}" if info else ""))


T = {"id": "xHxaa2pdLDE", "title": "Papaoutai", "artist": "Stromae", "thumb": "https://i.ytimg.com/vi/xHxaa2pdLDE/hqdefault.jpg", "duration": 230, "album": "Racine carrée"}
a = d.activity({"track": T, "paused": False, "t": 30, "duration": 230})
check("« Écoute 🎵Titre - Artiste - Aura », album en dessous", a and a["type"] == 2 and a["details"] == "🎵Papaoutai - Stromae - Aura" and a["status_display_type"] == 2 and a["state"] == "Racine carrée", a)
lg = d.activity({"track": dict(T, title="x" * 200), "paused": False})
check("titre très long : coupé, « - Aura » toujours visible (128 caractères max)", len(lg["details"]) <= 128 and lg["details"].endswith("… - Aura"), len(lg["details"]))
ts = a["timestamps"]
check("barre de progression juste (30 s écoulées sur 3:50)", abs((time.time() * 1000 - ts["start"]) - 30000) < 2500 and ts["end"] - ts["start"] == 230000, ts)
check("pochette et nom de l'album", a["assets"].get("large_image") == T["thumb"] and a["assets"]["large_text"] == "Racine carrée")
check("bouton « Écouter sur YouTube »", a["buttons"][0]["url"].endswith("xHxaa2pdLDE"))
check("rien en pause", d.activity({"track": T, "paused": True}) is None)
check("rien sans son", d.activity(None) is None and d.activity({"track": None}) is None)
o = d.activity({"track": {"id": "sc_123", "title": "A", "artist": "", "thumb": "http://x/y.jpg"}, "paused": False})
check("titres très courts, sans artiste, pochette non https, autre source : acceptés par Discord", o["details"] == "🎵A - Aura" and "state" not in o and "large_image" not in o["assets"] and "buttons" not in o and "timestamps" not in o, o)
b = d.activity({"track": T, "paused": False, "t": 31, "duration": 230})
check("le simple rapport toutes les 5 s n'est pas renvoyé à Discord", d._same(a, b))
check("un autre son est renvoyé", not d._same(a, d.activity({"track": dict(T, title="Alors on danse"), "paused": False, "t": 0})))
check("le serveur de test ne parle jamais au vrai Discord", d._pipe is None)
print(f"{ok} réussis, {ko} échoués")
sys.exit(1 if ko else 0)
