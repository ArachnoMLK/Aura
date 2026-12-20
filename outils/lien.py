# -*- coding: utf-8 -*-
"""Ouvre un lien aura://jam/<adresse>/<code> (invitation) ou aura://s/<identifiant> (son partagé) dans Aura (appelé par Windows)."""
import json, os, re, subprocess, sys, urllib.request

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
link = sys.argv[1] if len(sys.argv) > 1 else ""
m = re.match(r"^aura://jam/([\d.]{7,15}:\d{2,5})/([A-Z0-9]{6})/?$", link)
son = re.match(r"^aura://s/([\w-]{11})/?$", link)
if m or son:
    exe = next((e for e in (os.path.join(BASE, n) for n in ("Nightloop.exe", "Aura.exe")) if os.path.isfile(e)), "")
    if os.path.isfile(exe):
        subprocess.Popen([exe], cwd=BASE)                        # démarre Aura, ou remet sa fenêtre devant
    else:
        os.startfile(os.path.join(BASE, "Aura.vbs"))
    path, data = ("song", {"id": son[1]}) if son else ("jam", {"url": f"http://{m[1]}/jam/{m[2]}"})
    body = json.dumps(data).encode()
    import time
    for _ in range(60):
        try:
            urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:5173/api/{path}/open", body, {"Content-Type": "application/json"}), timeout=3)
            break
        except OSError:
            time.sleep(1)
