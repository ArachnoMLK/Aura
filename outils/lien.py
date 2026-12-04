# -*- coding: utf-8 -*-
"""Ouvre un lien d'invitation aura://jam/<adresse>/<code> dans Aura (appelé par Windows)."""
import json, os, re, subprocess, sys, urllib.request

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
m = re.match(r"^aura://jam/([\d.]{7,15}:\d{2,5})/([A-Z0-9]{6})/?$", sys.argv[1] if len(sys.argv) > 1 else "")
if m:
    exe = os.path.join(BASE, "Aura.exe")
    if os.path.isfile(exe):
        subprocess.Popen([exe], cwd=BASE)                        # démarre Aura, ou remet sa fenêtre devant
    else:
        os.startfile(os.path.join(BASE, "Aura.vbs"))
    body = json.dumps({"url": f"http://{m[1]}/jam/{m[2]}"}).encode()
    import time
    for _ in range(60):
        try:
            urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:5173/api/jam/open", body, {"Content-Type": "application/json"}), timeout=3)
            break
        except OSError:
            time.sleep(1)
