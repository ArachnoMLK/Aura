# -*- coding: utf-8 -*-
"""Jam, suite : vote pour passer, limite par personne, dédicaces, sondages, jeux et récap de fin.

Les jeux tournent sur l'appareil qui les lance (il connaît les réponses) ; le serveur ne fait que
transmettre l'état du jeu aux invités et leurs réponses à cet appareil."""
import secrets, threading, time
from flask import request, jsonify, abort

C = None            # contexte donné par server.py (JAM, push, clients…)


def fresh():
    """Valeurs de départ d'une Jam."""
    return {"sort": False, "limit": 0, "skip": {"id": None, "by": []}, "poll": None, "game": None, "gamehost": None,
            "names": {}, "reacts": {}, "msgs": {}, "wins": {}, "nplayed": 0}


def _state():
    return C.clients.get(C.jam_host(), {}).get("state") or {}


def _gid(j):
    """Identifiant du participant qui envoie la requête (un invité inscrit, ou un appareil de l'hôte)."""
    gid = str(j.get("gid", ""))[:64]
    if not gid or (gid not in C.JAM["guests"] and not C.admin()):
        abort(403)
    return gid if gid in C.JAM["guests"] else "host"


# ---------------------------------------------------------------- infos envoyées avec la Jam
def _skip_need():
    return max(2, (len(C.JAM["guests"]) + 1) // 2 + 1) if C.JAM["guests"] else 1


def _skip_by():
    """Votes « passer » encore valables : le titre n'a pas changé et la personne est toujours là."""
    s, cur = C.JAM["skip"], (_state().get("track") or {}).get("id")
    return [g for g in s["by"] if g == "host" or g in C.JAM["guests"]] if cur and s["id"] == cur else []


def public():
    return {"sort": C.JAM["sort"], "limit": C.JAM["limit"], "skip": {"by": _skip_by(), "need": _skip_need()}, "poll": {**C.JAM["poll"], "left": max(0, C.JAM["poll"]["end"] - time.time())} if C.JAM["poll"] else None}


def current_game():
    return {"game": C.JAM["game"], "host": C.JAM["gamehost"]} if C.JAM["game"] and C.JAM["gamehost"] in C.clients else None


def over_limit(gid):
    """Vrai si cette personne a déjà assez de sons en attente."""
    lim = C.JAM["limit"]
    if not lim:
        return False
    up = {t.get("id") for t in _state().get("up") or []}
    now = time.time()
    n = sum(1 for tid, m in C.JAM["tracks"].items()
            if m.get("gid") == gid and m.get("added") and (tid in up or now - m.get("addedAt", 0) < 6))
    return n >= lim


# ---------------------------------------------------------------- récap de fin
def recap():
    J = C.JAM
    tops = []
    for tid, votes in J["votes"].items():
        sc, m = sum(votes.values()), J["tracks"].get(tid)
        if m and sc > 0:
            tops.append({"title": m["title"], "artist": m["artist"], "by": m.get("by"), "score": sc})
    best = lambda d: max(d.items(), key=lambda x: x[1]) if d else None
    return {"host": C.jam_host_label()[0], "minutes": max(1, round((time.time() - J["started"]) / 60)), "played": J["nplayed"],
            "people": len(J["names"]) + 1, "board": C.jam_board()[:3], "tops": sorted(tops, key=lambda t: -t["score"])[:5],
            "react": best(J["reacts"]), "talk": best(J["msgs"]), "gamer": best(J["wins"])}


# ---------------------------------------------------------------- sondages
def _close_poll(pid):
    p = C.JAM["poll"]
    if not p or p["id"] != pid or p["done"]:
        return
    n = [sum(1 for v in p["votes"].values() if v == i) for i in range(len(p["options"]))]
    top = max(n)
    p["done"], p["winner"] = True, secrets.choice([i for i, x in enumerate(n) if x == top]) if top else None
    if p["winner"] is not None:
        o = p["options"][p["winner"]]
        C.push({"type": "jam-event", "kind": "poll", "text": o["t"], "q": p["q"]})
        if o.get("track"):
            C.push({"type": "cmd", "cmd": "jam-front", "data": {"track": o["track"]}, "from": None, "fromName": "Le sondage"}, only=C.jam_host())
    C.broadcast_jam()


def init(app, ctx):
    global C
    C = ctx
    J = C.JAM

    @app.route("/api/jam/skip", methods=["POST"])
    def jam_skip():
        j, g = C.guest()
        gid, cur = _gid(j), (_state().get("track") or {}).get("id")
        if not cur:
            abort(409)
        by = _skip_by()
        by = [x for x in by if x != gid] if gid in by else by + [gid]
        J["skip"] = {"id": cur, "by": by}
        if len(by) >= _skip_need():
            J["skip"] = {"id": None, "by": []}
            C.push({"type": "cmd", "cmd": "next", "data": {}, "from": None, "fromName": "La Jam"}, only=C.jam_host())
            C.push({"type": "jam-event", "kind": "skip"})
        C.broadcast_jam()
        return jsonify(ok=True)

    @app.route("/api/jam/note", methods=["POST"])
    def jam_note():
        """Dédicace attachée à un son qu'on a ajouté."""
        j, g = C.guest()
        gid = _gid(j)
        m = C.jam_track_meta(j.get("track") or {})
        if not m:
            abort(400)
        if gid != "host" and m.get("gid") != gid or gid == "host" and m.get("gid"):
            abort(403)                       # chacun ne dédicace que ses propres sons
        m["note"] = str(j.get("text") or "").strip()[:140] or None
        m["noteBy"] = g["name"]
        C.broadcast_jam()
        return jsonify(ok=True)

    @app.route("/api/jam/poll", methods=["POST"])
    def jam_poll():
        j, g = C.guest()
        _gid(j)
        if J["poll"] and not J["poll"]["done"]:
            return jsonify(error="Un sondage est déjà en cours"), 409
        opts = []
        for o in (j.get("options") or [])[:4]:
            t = o.get("track") if isinstance(o, dict) else None
            if t:
                if not C.valid_track(t):
                    abort(400)
                t = {k: t.get(k) for k in ("id", "title", "artist", "duration", "thumb", "channel", "sq", "by", "src") if t.get(k) is not None}
                opts.append({"t": str(t.get("title", ""))[:80], "s": str(t.get("artist", ""))[:60], "track": t})
            elif str(o).strip():
                opts.append({"t": str(o).strip()[:80]})
        q = str(j.get("q") or "").strip()[:120]
        if not q or len(opts) < 2:
            abort(400)
        secs = min(120, max(10, int(j.get("secs") or 30)))
        pid = secrets.token_hex(4)
        J["poll"] = {"id": pid, "q": q, "options": opts, "votes": {}, "by": g["name"], "secs": secs, "end": time.time() + secs, "done": False, "winner": None}
        t = threading.Timer(secs, _close_poll, (pid,))
        t.daemon = True
        t.start()
        C.push({"type": "jam-event", "kind": "poll-new", "q": q, "by": g})
        C.broadcast_jam()
        return jsonify(ok=True)

    @app.route("/api/jam/poll/vote", methods=["POST"])
    def jam_poll_vote():
        j, _ = C.guest()
        gid, p, i = _gid(j), J["poll"], int(j.get("i", -1))
        if not p or p["done"] or not 0 <= i < len(p["options"]):
            abort(409)
        p["votes"][gid] = i
        C.broadcast_jam()
        if len(p["votes"]) >= len(J["guests"]) + 1:
            _close_poll(p["id"])
        return jsonify(ok=True)

    # ---- jeux
    @app.route("/api/jam/game", methods=["POST"])
    def jam_game():
        if not C.admin() or not J["code"]:
            abort(403)
        j = request.get_json(silent=True) or {}
        g = j.get("game")
        J["game"], J["gamehost"] = g, str(j.get("device", ""))[:64] if g else None
        if g and g.get("phase") == "end" and g.get("scores") and g["scores"][0].get("score"):
            n = str(g["scores"][0].get("name", ""))[:24]
            J["wins"][n] = J["wins"].get(n, 0) + 1
        C.push({"type": "jam-game", "game": g, "host": J["gamehost"]}, exclude=str(j.get("device", "")))
        return jsonify(ok=True)

    @app.route("/api/jam/game/answer", methods=["POST"])
    def jam_game_answer():
        j, g = C.guest()
        gid = _gid(j)
        if not J["gamehost"] or gid == "host":
            abort(409)
        C.push({"type": "jam-game-answer", "gid": gid, "name": g["name"], "emoji": g.get("emoji", "🎧"), "n": j.get("n"), "i": j.get("i")}, only=J["gamehost"])
        return jsonify(ok=True)
