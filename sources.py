"""Sources en plus de YouTube Music : SoundCloud (titres introuvables ailleurs)
et flux RSS des podcasts (annuaire Apple Podcasts, épisodes en MP3 direct)."""
import base64, html, json, re, time, threading, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

import yt_dlp

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36"}
_cache, _lock = {}, threading.Lock()

# Identifiants : « sc_<n° SoundCloud> » et « rs_<adresse du MP3 en base64url> ».
EXT_ID = re.compile(r"^(sc_\d{3,15}|sp_[A-Za-z0-9_-]{4,400}|rs_[A-Za-z0-9_-]{8,900})$")


def cached(ttl):
    def deco(fn):
        def wrap(*a):
            k = (fn.__name__,) + a
            with _lock:
                hit = _cache.get(k)
                if hit and hit[0] > time.time():
                    return hit[1]
            v = fn(*a)
            with _lock:
                _cache[k] = (time.time() + ttl, v)
            return v
        wrap.__name__ = fn.__name__
        return wrap
    return deco


def b64(s):
    return base64.urlsafe_b64encode(s.encode()).decode().rstrip("=")


def unb64(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4)).decode()


def is_ext(vid):
    return bool(EXT_ID.match(vid or ""))


def page_url(vid):
    """Adresse que yt-dlp sait lire (YouTube, SoundCloud) ou fichier audio direct (RSS)."""
    if vid.startswith("sc_"):
        return f"https://api.soundcloud.com/tracks/{vid[3:]}"
    if vid.startswith("sp_"):
        return "https://soundcloud.com/" + unb64(vid[3:])
    if vid.startswith("rs_"):
        return unb64(vid[3:])
    return f"https://www.youtube.com/watch?v={vid}"


def get_json(url, timeout=12):
    return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout))


# ------------------------------------------------------------------ SoundCloud
def _sc_thumb(e):
    ths = [t for t in e.get("thumbnails") or [] if "default_avatar" not in t.get("url", "")]
    if not ths:
        return None
    u = ths[-1]["url"]
    return re.sub(r"-(mini|tiny|small|badge|t67x67|large|t300x300|crop|t500x500|original)\.", "-t500x500.", u)


def sc_track(e):
    sid = str(e.get("id") or "")
    dur = e.get("duration") or 0
    if not sid.isdigit() or (dur and (29 <= dur <= 31 or dur > 20 * 60)):   # extraits de 30 s (comptes payants) / mix d'1 h
        return None
    title, artist = e.get("title") or "", e.get("uploader") or ""
    m = re.match(r"^(.+?)\s+[-–—]\s+(.+)$", title)
    if m and len(m.group(1)) < 40:
        artist, title = m.group(1).strip(), m.group(2).strip()
    return {"id": "sc_" + sid, "title": title, "artist": artist, "duration": int(dur), "thumb": _sc_thumb(e),
            "channel": e.get("uploader") or "", "src": "sc", "sq": True}


@cached(1800)
def sc_search(q, n=12):
    with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "extract_flat": True}) as y:
        r = y.extract_info(f"scsearch{n}:{q}", download=False)
    return [t for t in (sc_track(e) for e in r.get("entries") or []) if t]


# ------------------------------------------------------------------ Internet Archive (netlabels, concerts : écoute libre)
IA_COLL = "(netlabels OR etree OR freemusicarchive)"


def _ia_item(d):
    iid = d["identifier"]
    files = [f for f in get_json("https://archive.org/metadata/" + urllib.parse.quote(iid)).get("files") or []
             if str(f.get("name", "")).lower().endswith(".mp3") and not re.search(r"(_64kb|_vbr)\.mp3$", f["name"], re.I)]
    artist = d.get("creator") or "Internet Archive"
    artist = artist[0] if isinstance(artist, list) else artist
    out = []
    for f in files:
        url = f"https://archive.org/download/{urllib.parse.quote(iid)}/{urllib.parse.quote(f['name'])}"
        dur = _dur(f.get("length"))
        if 40 <= dur <= 20 * 60:
            out.append({"id": "rs_" + b64(url), "title": f.get("title") or re.sub(r"\.mp3$", "", f["name"], flags=re.I), "artist": f.get("artist") or f.get("creator") or artist,
                        "album": str(d.get("title") or "")[:100], "duration": dur, "thumb": f"https://archive.org/services/img/{urllib.parse.quote(iid)}",
                        "channel": "Internet Archive", "src": "ia", "sq": True})
    return out


@cached(3600)
def ia_search(q, n=12):
    words = re.findall(r"\w+", q.lower())[:6]
    if not words:
        return []
    cond = " AND ".join(f"(title:{w} OR creator:{w})" for w in words)
    url = "https://archive.org/advancedsearch.php?" + urllib.parse.urlencode(
        [("q", f"{cond} AND collection:{IA_COLL}"), ("rows", 5), ("output", "json"), ("sort[]", "downloads desc"),
         ("fl[]", "identifier"), ("fl[]", "title"), ("fl[]", "creator")])
    out = []
    for f in [pool.submit(_ia_item, d) for d in get_json(url)["response"]["docs"]]:
        try:
            out += f.result(timeout=15)[:4]
        except Exception as ex:
            print("archive", ex)
    return [t for t in out if is_ext(t["id"])][:n]


# ------------------------------------------------------------------ Podcasts RSS (Apple)
def _itunes_card(x):
    if not x.get("feedUrl"):
        return None
    return {"id": f"it{x['collectionId']}", "title": x.get("collectionName") or "", "author": x.get("artistName") or "",
            "thumb": x.get("artworkUrl600") or x.get("artworkUrl100") or "", "src": "rss"}


@cached(3600)
def it_search(q, n=20):
    j = get_json("https://itunes.apple.com/search?" + urllib.parse.urlencode({"term": q, "media": "podcast", "country": "FR", "limit": n}))
    return [c for c in (_itunes_card(x) for x in j.get("results") or []) if c]


def _dur(s):
    s = (s or "").strip()
    if not s:
        return 0
    try:
        p = [int(float(x)) for x in s.split(":")]
    except ValueError:
        return 0
    v = 0
    for x in p:
        v = v * 60 + x
    return v


def _text(el, path, ns):
    x = el.find(path, ns)
    return (x.text or "").strip() if x is not None and x.text else ""


def _clean(s, n):
    s = re.sub(r"<[^>]+>", " ", html.unescape(s or ""))
    return re.sub(r"\s+", " ", s).strip()[:n]


def _date(s):
    try:
        from email.utils import parsedate_to_datetime
        d = parsedate_to_datetime(s)
        mois = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]
        return f"{d.day} {mois[d.month - 1]} {d.year}"
    except Exception:
        return s[:16]


@cached(1800)
def rss_podcast(pid, limit=300):
    cid = pid[2:]
    j = get_json(f"https://itunes.apple.com/lookup?id={cid}&entity=podcast")
    x = (j.get("results") or [{}])[0]
    feed = x.get("feedUrl")
    if not feed:
        raise ValueError("pas de flux")
    raw = urllib.request.urlopen(urllib.request.Request(feed, headers=UA), timeout=20).read()
    root = ET.fromstring(raw)
    ns = {"itunes": "http://www.itunes.com/dtds/podcast-1.0.dtd"}
    ch = root.find("channel")
    title = _text(ch, "title", ns) or x.get("collectionName") or ""
    img = x.get("artworkUrl600") or ""
    eps = []
    for it in ch.findall("item")[:limit]:
        enc = it.find("enclosure")
        url = enc.get("url") if enc is not None else None
        if not url:
            continue
        ei = it.find("itunes:image", ns)
        eps.append({"id": "rs_" + b64(url), "title": _text(it, "title", ns), "artist": title, "podcastId": pid,
                    "duration": _dur(_text(it, "itunes:duration", ns)),
                    "thumb": (ei.get("href") if ei is not None and ei.get("href") else img), "sq": True, "ep": True,
                    "date": _date(_text(it, "pubDate", ns)), "desc": _clean(_text(it, "description", ns) or _text(it, "itunes:summary", ns), 300),
                    "channel": "", "src": "rss"})
    return {"id": pid, "title": title, "author": x.get("artistName") or "", "authorId": None, "thumb": img,
            "description": _clean(_text(ch, "description", ns), 800), "episodes": eps, "src": "rss"}


def merge_podcasts(yt, apple):
    """Résultats YouTube + Apple, sans doublons (même nom)."""
    seen, out = set(), []
    for c in apple[:12] + (yt or []) + apple[12:]:
        k = re.sub(r"\W+", "", (c.get("title") or "").lower())
        if k in seen:
            continue
        seen.add(k)
        out.append(c)
    return out


# ------------------------------------------------------------------ Traduction des paroles
@cached(86400)
def translate(text, to="fr"):
    url = "https://translate.googleapis.com/translate_a/single?" + urllib.parse.urlencode(
        {"client": "gtx", "sl": "auto", "tl": to, "dt": "t", "q": text})
    j = get_json(url, 15)
    out = "".join(seg[0] for seg in j[0] if seg and seg[0])
    return {"text": out, "src": j[2] if len(j) > 2 else ""}


pool = ThreadPoolExecutor(4)


# ------------------------------------------------------------------ import de playlists (pages publiques, sans compte)
def _import_get(url):
    r = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0"}), timeout=15)
    return r.geturl(), r.read().decode("utf-8", "replace")


def import_list(url):
    """Lien Spotify ou Deezer -> {name, items}. Lien YouTube -> {yt: id}. None si le lien n'est pas reconnu."""
    if re.match(r"https://(link\.deezer\.com|deezer\.page\.link|spotify\.link|spotify\.app\.link)/", url):     # liens courts de partage
        final, page = _import_get(url)
        m = re.search(r"https://(?:open\.spotify\.com|www\.deezer\.com)/[\w/-]*(?:playlist|album)/\w+", final + " " + page)
        url = m[0] if m else ""
    m = re.match(r"https?://open\.spotify\.com/(?:intl-\w+/)?(playlist|album)/(\w+)", url)
    if m:
        _, page = _import_get(f"https://open.spotify.com/embed/{m[1]}/{m[2]}")
        d = json.loads(re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', page, re.S)[1])
        e = d["props"]["pageProps"]["state"]["data"]["entity"]
        items = [{"title": t.get("title") or "", "artist": (t.get("subtitle") or "").replace("\u00a0", " "), "duration": round((t.get("duration") or 0) / 1000)} for t in e.get("trackList") or []]
        note = "Spotify ne montre que les 100 premiers titres. Pour tout récupérer, exporte la playlist en CSV (exportify.net) et choisis ce fichier ici." if len(items) >= 100 else None
        return {"name": e.get("name") or "Playlist Spotify", "items": items, "note": note}
    m = re.match(r"https?://(?:www\.)?deezer\.com/(?:\w\w/)?(playlist|album)/(\d+)", url)
    if m:
        base = f"https://api.deezer.com/{m[1]}/{m[2]}"
        d = json.loads(_import_get(base)[1])
        if d.get("error"):
            raise ValueError("playlist Deezer illisible")
        items = []
        while len(items) < 5000:
            p = json.loads(_import_get(f"{base}/tracks?limit=100&index={len(items)}")[1])
            new = p.get("data") or []
            items += [{"title": t["title"], "artist": t["artist"]["name"], "duration": t.get("duration") or 0} for t in new]
            if not new or not p.get("next"):
                break
        return {"name": d.get("title") or "Playlist Deezer", "items": items}
    m = re.match(r"https?://(?:(?:www|music|m)\.)?(?:youtube\.com|youtu\.be)/.*[?&]list=([\w-]+)", url)
    return {"yt": m[1]} if m else None
