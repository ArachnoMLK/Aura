"""Journal d'écoutes d'Aura : une ligne par évènement, jamais modifiée.
Chaque appareil envoie ce que le PC n'a pas et reçoit ce qu'il n'a pas. Chaque
évènement a un identifiant unique : rien n'est perdu ni compté deux fois, même
si deux appareils ont écouté hors ligne pendant des jours."""
import json
import os
import secrets
import threading

KEEP = 25000          # un nouvel appareil reçoit les écoutes récentes (et toutes les fiches de titres)
PART = 1500
_lock = threading.Lock()
_mem = {}


def _load(root, pid):
    key = (root, pid)
    if key in _mem:
        return _mem[key]
    b = {"path": os.path.join(root, f"{pid}.jsonl"), "ev": [], "ids": set(), "cut": 0, "epoch": secrets.token_hex(4)}
    try:
        with open(b["path"], encoding="utf-8") as f:
            for line in f:
                try:
                    e = json.loads(line)
                    if "epoch" in e:
                        b["epoch"] = e["epoch"]
                    elif e["i"] not in b["ids"]:
                        b["ids"].add(e["i"])
                        b["ev"].append(e)
                        if e["k"] == "x":
                            b["cut"] = max(b["cut"], e["t"])
                except (ValueError, KeyError, TypeError):
                    continue        # ligne coupée (PC éteint pendant l'écriture)
    except FileNotFoundError:
        _rewrite(b)
    _mem[key] = b
    return b


def _rewrite(b):
    os.makedirs(os.path.dirname(b["path"]), exist_ok=True)
    tmp = b["path"] + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        for e in [{"epoch": b["epoch"]}] + b["ev"]:
            f.write(json.dumps(e, ensure_ascii=False, separators=(",", ":")) + "\n")
    os.replace(tmp, b["path"])


def _valid(e):
    return (isinstance(e, dict) and isinstance(e.get("i"), str) and 0 < len(e["i"]) <= 80 and e.get("k") in ("p", "m", "f", "s", "x")
            and isinstance(e.get("t"), (int, float)) and len(json.dumps(e)) < 3000)


def sync(root, pid, body):
    """-> (réponse, nombre d'évènements nouveaux)"""
    with _lock:
        b = _load(root, pid)
        new = []
        for e in body.get("ev") or []:
            if not _valid(e) or e["i"] in b["ids"]:
                continue
            if e["k"] != "x" and e["t"] <= b["cut"]:      # écouté avant un « tout effacer »
                continue
            b["ids"].add(e["i"])
            new.append(e)
        wipe = [e["t"] for e in new if e["k"] == "x"]
        if new:
            b["ev"] += new
            if wipe:
                b["cut"] = max([b["cut"]] + wipe)
                b["ev"] = [e for e in b["ev"] if e["k"] == "x" or e["t"] > b["cut"]]
                b["ids"] = {e["i"] for e in b["ev"]}
                b["epoch"] = secrets.token_hex(4)
                _rewrite(b)
            else:
                with open(b["path"], "a", encoding="utf-8") as f:
                    f.write("".join("\n" + json.dumps(e, ensure_ascii=False, separators=(",", ":")) for e in new) + "\n")
        cur = body.get("cur") if body.get("epoch") == b["epoch"] else 0
        cur = cur if isinstance(cur, int) and 0 <= cur <= len(b["ev"]) else 0
        old, out, i = len(b["ev"]) - KEEP, [], cur
        while i < len(b["ev"]) and len(out) < PART:
            e = b["ev"][i]
            if i >= old or e["k"] in "msx":
                out.append(e)
            i += 1
        return {"epoch": b["epoch"], "cur": i, "more": i < len(b["ev"]), "ev": out}, len(new)
