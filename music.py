# -*- coding: utf-8 -*-
"""
Catalogue YouTube Music (via ytmusicapi) : recherche propre, artistes, albums, playlists, radio.
Toutes les fonctions renvoient des dictionnaires « Aura » prêts pour l'interface.
"""
import re, time, threading
from ytmusicapi import YTMusic

_local = threading.local()
_cache = {}
_lock = threading.Lock()


def _yt():
    if not hasattr(_local, "yt"):
        _local.yt = YTMusic(language="fr", location="FR")
    return _local.yt


def cached(ttl):
    def deco(fn):
        def wrap(*a):
            k = (fn.__name__,) + a
            now = time.time()
            with _lock:
                hit = _cache.get(k)
                if hit and hit[0] > now:
                    return hit[1]
            v = fn(*a)
            with _lock:
                _cache[k] = (now + ttl, v)
            return v
        return wrap
    return deco


# ------------------------------------------------------------------ normalisation
def big_thumb(thumbs, size=544):
    if not thumbs:
        return None
    u = thumbs[-1].get("url") if isinstance(thumbs, list) else thumbs
    if not u:
        return None
    if "googleusercontent.com" in u or "ggpht.com" in u:
        u = re.sub(r"=w\d+-h\d+.*$", f"=w{size}-h{size}-l90-rj", u)
        if "=w" not in u:
            u += f"=w{size}-h{size}-l90-rj"
    return u


def is_square(u):
    return bool(u) and ("googleusercontent.com" in u or "ggpht.com" in u or "podcasts_artwork" in u or "square_thumbnail" in u)


def dur_text(t):
    """« 1 h 05 min », « 26 min », « 45 s » -> secondes."""
    t = str(t or "").replace(" ", " ")
    h = re.search(r"(\d+)\s*h", t); m = re.search(r"(\d+)\s*min", t); s_ = re.search(r"(\d+)\s*s", t)
    v = (int(h.group(1)) * 3600 if h else 0) + (int(m.group(1)) * 60 if m else 0) + (int(s_.group(1)) if s_ else 0)
    return v or None


def episode(d, pod=None):
    vid = d.get("videoId")
    if not vid:
        return None
    pd = d.get("podcast") or {}
    th = big_thumb(d.get("thumbnails")) or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
    return {"id": vid, "title": d.get("title") or "", "artist": (pod or {}).get("title") or pd.get("name") or "Podcast",
            "podcastId": ((pod or {}).get("id") or pd.get("id") or "").replace("MPSP", "") or None,
            "duration": d.get("duration_seconds") or dur_text(d.get("duration")) or 0, "thumb": th, "sq": False, "ep": True,
            "date": d.get("date") or "", "desc": (d.get("description") or "")[:300], "channel": ""}


def podcast_card(d):
    pid = (d.get("browseId") or d.get("playlistId") or "").replace("MPSP", "")
    if not pid:
        return None
    a = d.get("author")
    return {"id": pid, "title": d.get("title") or "", "author": a.get("name") if isinstance(a, dict) else (a or artists_of(d)[0]),
            "thumb": big_thumb(d.get("thumbnails"), 544)}


def artists_of(d):
    arts = [a for a in (d.get("artists") or []) if a.get("name")]
    name = ", ".join(a["name"] for a in arts) or (d.get("author") or "")
    aid = next((a.get("id") for a in arts if a.get("id")), None)
    return name, aid


def dur(d):
    if d.get("duration_seconds"):
        return int(d["duration_seconds"])
    s = d.get("duration") or d.get("length") or ""
    try:
        parts = [int(x) for x in str(s).split(":")]
        v = 0
        for p in parts:
            v = v * 60 + p
        return v
    except Exception:
        return 0


def track(d, album=None, thumb=None):
    vid = d.get("videoId")
    if not vid:
        return None
    name, aid = artists_of(d)
    th = big_thumb(d.get("thumbnails")) or thumb or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
    alb = d.get("album")
    t = {
        "id": vid, "title": d.get("title") or "", "artist": name or "Artiste inconnu", "duration": dur(d),
        "thumb": th, "sq": is_square(th), "channel": "",
    }
    if aid:
        t["artistId"] = aid
    if isinstance(alb, dict) and alb.get("name"):
        t["album"] = alb["name"]
        if alb.get("id"):
            t["albumId"] = alb["id"]
    elif album:
        t["album"] = album.get("title")
        t["albumId"] = album.get("id")
    vt = d.get("videoType") or ""
    if vt:
        t["vt"] = "ATV" if "ATV" in vt else "OMV" if "OMV" in vt or "UGC" in vt else vt[-3:]
    return t


def album_card(d):
    name, aid = artists_of(d)
    bid = d.get("browseId")
    if not bid:
        return None
    return {"id": bid, "title": d.get("title") or "", "artist": name, "artistId": aid,
            "year": d.get("year") or "", "type": d.get("type") or "Album",
            "thumb": big_thumb(d.get("thumbnails")), "explicit": bool(d.get("isExplicit"))}


def artist_card(d):
    arts = d.get("artists") or []
    aid = d.get("browseId") or d.get("channelId") or (arts[0].get("id") if arts else None)
    if not aid:
        return None
    return {"id": aid, "name": d.get("artist") or d.get("title") or d.get("name") or (arts[0].get("name") if arts else ""),
            "thumb": big_thumb(d.get("thumbnails"), 400), "subs": d.get("subscribers") or ""}


def playlist_card(d):
    pid = d.get("playlistId") or d.get("browseId")
    if not pid:
        return None
    if pid.startswith("VL"):
        pid = pid[2:]
    return {"id": pid, "title": d.get("title") or "", "author": d.get("author") or (artists_of(d)[0]),
            "thumb": big_thumb(d.get("thumbnails")), "count": d.get("itemCount") or d.get("count") or ""}


def clean(lst):
    return [x for x in lst if x]


# ------------------------------------------------------------------ API
@cached(1800)
def search_songs(q, n=24):
    return clean(track(d) for d in _yt().search(q, filter="songs", limit=n))[:n]


@cached(1800)
def search_all(q):
    res = _yt().search(q, limit=20)
    out = {"top": None, "songs": [], "artists": [], "albums": [], "playlists": [], "videos": [], "podcasts": [], "episodes": []}
    for d in res:
        rt = d.get("resultType")
        item = None
        if rt == "song":
            item = track(d)
        elif rt == "video":
            item = track(d); item and out["videos"].append(item)
        elif rt == "artist":
            item = artist_card(d); item and out["artists"].append(item)
        elif rt == "album":
            item = album_card(d); item and out["albums"].append(item)
        elif rt == "playlist":
            item = playlist_card(d); item and out["playlists"].append(item)
        elif rt == "podcast":
            item = podcast_card(d); item and out["podcasts"].append(item)
        elif rt == "episode":
            item = episode(d); item and out["episodes"].append(item)
        if d.get("category") in ("Meilleur résultat", "Top result") and out["top"] is None and item and rt in ("artist", "album", "song", "playlist", "podcast"):
            out["top"] = {"kind": rt, "item": item}
    try:                       # la recherche filtrée « titres » est la plus fiable
        out["songs"] = search_songs(q, 20)
    except Exception:
        pass
    if out["top"] and out["top"]["kind"] == "song" and out["top"]["item"]["artist"] == "Artiste inconnu" and out["songs"]:
        out["top"]["item"] = out["songs"][0]
    seen = set()
    out["artists"] = [a for a in out["artists"] if not (a["id"] in seen or seen.add(a["id"]))]
    return out


@cached(3600)
def artist(aid):
    a = _yt().get_artist(aid)
    thumb = big_thumb(a.get("thumbnails"), 1200)
    out = {"id": aid, "name": a.get("name") or "", "thumb": thumb, "banner": thumb,
           "description": (a.get("description") or "")[:600],
           "subs": a.get("subscribers") or "", "listeners": a.get("monthlyListeners") or "",
           "views": a.get("views") or "", "radioId": a.get("radioId"), "shuffleId": a.get("shuffleId"),
           "top": [], "albums": [], "singles": [], "videos": [], "playlists": [], "related": [],
           "songsId": None, "albumsParams": None, "singlesParams": None}
    songs = a.get("songs") or {}
    out["top"] = clean(track(d) for d in songs.get("results") or [])
    out["songsId"] = songs.get("browseId")
    for key in ("albums", "singles"):
        sec = a.get(key) or {}
        out[key] = clean(album_card({**d, "artists": d.get("artists") or [{"name": out["name"], "id": aid}]}) for d in sec.get("results") or [])
        out[key + "Params"] = sec.get("params")
        out[key + "Browse"] = sec.get("browseId")
    out["videos"] = clean(track(d) for d in (a.get("videos") or {}).get("results") or [])
    out["playlists"] = clean(playlist_card(d) for d in (a.get("playlists") or {}).get("results") or [])
    out["related"] = clean(artist_card(d) for d in (a.get("related") or {}).get("results") or [])
    return out


@cached(3600)
def artist_albums(aid, kind):
    a = artist(aid)
    browse, params = a.get(kind + "Browse"), a.get(kind + "Params")
    if not (browse and params):
        return a.get(kind) or []
    res = _yt().get_artist_albums(browse, params, limit=None)
    return clean(album_card({**d, "artists": d.get("artists") or [{"name": a["name"], "id": aid}]}) for d in res)


@cached(3600)
def album(bid):
    al = _yt().get_album(bid)
    name, aid = artists_of(al)
    card = {"id": bid, "title": al.get("title") or ""}
    th = big_thumb(al.get("thumbnails"))
    tracks = []
    for d in al.get("tracks") or []:
        t = track({**d, "thumbnails": None, "artists": d.get("artists") or al.get("artists")}, album=card, thumb=th)
        if t:
            t["thumb"], t["sq"] = th, True
            tracks.append(t)
    return {"id": bid, "title": al.get("title") or "", "artist": name, "artistId": aid, "year": al.get("year") or "",
            "type": al.get("type") or "Album", "thumb": th, "description": (al.get("description") or "")[:400],
            "duration": al.get("duration") or "", "tracks": tracks, "playlistId": al.get("audioPlaylistId")}


@cached(1800)
def playlist(pid):
    pl = _yt().get_playlist(pid, limit=200)
    author = pl.get("author")
    author = author.get("name") if isinstance(author, dict) else (author or "")
    return {"id": pid, "title": pl.get("title") or "", "author": author, "thumb": big_thumb(pl.get("thumbnails")),
            "description": (pl.get("description") or "")[:400], "count": pl.get("trackCount") or "",
            "tracks": clean(track(d) for d in pl.get("tracks") or [])}


def playlist_all(pid):
    """Playlist entière (pour l'importer)."""
    pl = _yt().get_playlist(pid, limit=None)
    return {"name": pl.get("title") or "Playlist YouTube", "tracks": clean(track(d) for d in pl.get("tracks") or [])}


@cached(1800)
def radio(vid):
    wp = _yt().get_watch_playlist(videoId=vid, radio=True, limit=40)
    return [t for t in clean(track(d) for d in wp.get("tracks") or []) if t["id"] != vid]


@cached(3600)
def clip_for(artist_name, title):
    """Pour un titre « audio seul » : trouve le vrai clip officiel."""
    res = _yt().search(f"{artist_name} {title}", filter="videos", limit=5)
    for d in res:
        if d.get("videoId"):
            return d["videoId"]
    return None


@cached(1800)
def search_podcasts(q):
    yt = _yt()
    return {"podcasts": clean(podcast_card(d) for d in yt.search(q, filter="podcasts", limit=20)),
            "episodes": clean(episode(d) for d in yt.search(q, filter="episodes", limit=20))}


@cached(1800)
def podcast(pid):
    p = _yt().get_podcast(pid)
    a = p.get("author") or {}
    card = {"id": pid, "title": p.get("title") or ""}
    th = big_thumb(p.get("thumbnails"), 544)
    return {"id": pid, "title": p.get("title") or "", "author": a.get("name") if isinstance(a, dict) else str(a),
            "authorId": a.get("id") if isinstance(a, dict) else None, "thumb": th,
            "description": (p.get("description") or "")[:800], "episodes": clean(episode(d, card) for d in p.get("episodes") or [])}
