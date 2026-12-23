//! Catalogue YouTube Music (API « InnerTube », client WEB_REMIX) : recherche, artistes, albums, playlists, radio.
//! Les éléments sont classés par type de page (artiste, album…), quelle que soit la langue. Même logique que YtMusic.java.
use crate::outils::*;
use serde_json::{Value, json};

const P_SONGS: &str = "EgWKAQIIAWoMEA4QChADEAQQCRAF";
const P_PODCASTS: &str = "EgWKAQJQAWoMEA4QChADEAQQCRAF";
const P_EPISODES: &str = "EgWKAQJIAWoMEA4QChADEAQQCRAF";
const LABELS: [&str; 14] = ["Titre", "Titres", "Song", "Songs", "Vidéo", "Video", "Épisode", "Episode", "Morceau", "Single", "EP", "Album", "Artiste", "Artist"];
const UNKNOWN: &str = "Artiste inconnu";
fn label(s: &str) -> bool { LABELS.contains(&s) || s == "Playlist" }

// ------------------------------------------------------------------ appel
/// Identifiant de visite anonyme, demandé une fois (sans lui, YouTube répond quand même).
fn visitor() -> String {
    static V: std::sync::Mutex<(f64, String)> = std::sync::Mutex::new((0., String::new()));
    let mut v = lock(&V);
    if v.1.is_empty() && now() - v.0 > 600. {
        v.0 = now();
        // SOCS : refuse les cookies facultatifs, sinon YouTube renvoie vers sa page de consentement
        if let Ok(h) = get("https://music.youtube.com/", &[("cookie", "SOCS=CAI")], 12).map_err(|e| e.to_string()).and_then(|r| bytes(r, 10 << 20)) && let Some(m) = re!(r#""VISITOR_DATA":"([^"]+)""#).captures(&String::from_utf8_lossy(&h)) { v.1 = m[1].into(); }
    }
    v.1.clone()
}
fn call(endpoint: &str, mut body: Value) -> Res<Value> {
    let d = now() as i64 / 86400;                                        // date du jour en temps universel (algorithme de Hinnant)
    let z = d + 719_468; let era = z / 146_097; let doe = z - era * 146_097; let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); let mp = (5 * doy + 2) / 153;
    let (day, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let y = yoe + era * 400 + (m <= 2) as i64;
    body["context"] = json!({ "client": { "clientName": "WEB_REMIX", "clientVersion": format!("1.{y}{m:02}{day:02}.01.00"), "hl": "fr", "gl": "FR" }, "user": {} });
    let v = visitor();
    let mut h = vec![("origin", "https://music.youtube.com"), ("referer", "https://music.youtube.com/"), ("accept-language", "fr-FR,fr;q=0.9"), ("cookie", "SOCS=CAI")];
    if !v.is_empty() { h.push(("x-goog-visitor-id", &v)); }
    post_json(&format!("https://music.youtube.com/youtubei/v1/{endpoint}?prettyPrint=false"), &body, &h, 20)
}

// ------------------------------------------------------------------ lecture des réponses
fn at<'a>(v: &'a Value, path: &str) -> &'a Value { v.pointer(path).unwrap_or(&Value::Null) }
fn txt(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        _ if v["simpleText"].is_string() => v.s("simpleText").into(),
        _ => v.list("runs").iter().map(|r| r.s("text")).collect(),
    }
}
/// Tous les objets nommés `key`, dans l'ordre de la page.
pub fn all<'a>(v: &'a Value, key: &str, max: usize) -> Vec<&'a Value> {
    fn go<'a>(v: &'a Value, key: &str, max: usize, out: &mut Vec<&'a Value>) {
        if out.len() >= max { return }
        match v {
            Value::Object(o) => for (k, x) in o { if k == key && x.is_object() { if out.len() < max { out.push(x); } } else { go(x, key, max, out) } },
            Value::Array(a) => for x in a { go(x, key, max, out) },
            _ => {}
        }
    }
    let mut out = vec![];
    go(v, key, max, &mut out);
    out
}
fn first<'a>(v: &'a Value, key: &str) -> &'a Value { all(v, key, 1).first().copied().unwrap_or(&Value::Null) }
fn last_thumb(v: &Value) -> Option<String> {
    match v {
        Value::Object(o) => match o.get("thumbnails") {
            Some(Value::Array(a)) => a.last().and_then(|t| t["url"].as_str()).map(String::from),
            _ => o.values().find_map(last_thumb),
        },
        Value::Array(a) => a.iter().find_map(last_thumb),
        _ => None,
    }
}
pub fn big(u: Option<String>, n: u32) -> Value {
    let Some(u) = u else { return Value::Null };
    if !(u.contains("googleusercontent.com") || u.contains("ggpht.com")) { return u.into() }
    if re!(r"=s\d+$").is_match(&u) { return re!(r"=s\d+$").replace(&u, format!("=s{n}")).into_owned().into() }
    if re!(r"=w\d+-h\d+.*$").is_match(&u) { return re!(r"=w\d+-h\d+.*$").replace(&u, format!("=w{n}-h{n}-l90-rj")).into_owned().into() }
    format!("{u}=w{n}-h{n}-l90-rj").into()
}
fn square(u: &str) -> bool { ["googleusercontent.com", "ggpht.com", "podcasts_artwork", "square_thumbnail"].iter().any(|x| u.contains(x)) }
fn is_dur(s: &str) -> bool { re!(r"^\d{1,2}:\d{2}(:\d{2})?$").is_match(s.trim()) }
fn is_year(s: &str) -> bool { re!(r"^(19|20)\d{2}$").is_match(s.trim()) }
fn seconds(s: &str) -> i64 { if is_dur(s) { s.trim().split(':').fold(0, |v, p| v * 60 + p.parse::<i64>().unwrap_or(0)) } else { 0 } }
/// « 1 h 05 min », « 26 min » -> secondes.
fn dur_text(t: &str) -> i64 {
    let t = t.replace('\u{a0}', " ");
    let g = |r: &regex::Regex, k| r.captures(&t).and_then(|m| m[1].parse::<i64>().ok()).unwrap_or(0) * k;
    let v = g(re!(r"(\d+)\s*h"), 3600) + g(re!(r"(\d+)\s*min"), 60) + g(re!(r"(\d+)\s*s\b"), 1);
    if v > 0 { v } else { seconds(&t) }
}
fn page(nav: &Value) -> &str { at(nav, "/browseEndpoint/browseEndpointContextSupportedConfigs/browseEndpointContextMusicConfig/pageType").as_str().unwrap_or("") }
fn bid(nav: &Value) -> &str { at(nav, "/browseEndpoint/browseId").as_str().unwrap_or("") }
fn opt(s: &str) -> Value { if s.is_empty() { Value::Null } else { s.into() } }
fn sep(t: &str) -> bool { ["", "•", "&", ",", "et", "and"].contains(&t.trim()) }
fn noise(t: &str) -> bool { let x = t.to_lowercase(); ["vues", "views", "lectures", "plays", "abonnés", "subscribers", "auditeurs"].iter().any(|n| x.contains(n)) }
fn plain_author(sub: &str) -> String {
    sub.split('•').map(str::trim).find(|p| !p.is_empty() && !label(p) && !noise(p) && !is_year(p) && !is_dur(p)).unwrap_or("").into()
}
fn pod(id: &str) -> &str { id.strip_prefix("MPSP").unwrap_or(id) }
fn list_id(id: &str) -> &str { id.strip_prefix("VL").unwrap_or(id) }

type Who = (String, String);
struct T<'a> { id: &'a str, title: String, who: Vec<Who>, plain: String, album: String, album_id: String, dur: i64, thumb: Option<String>, mvt: &'a str }
fn track(t: T) -> Value {
    let name = t.who.iter().map(|w| w.0.as_str()).collect::<Vec<_>>().join(", ");
    let artist = if !name.is_empty() { name } else if !t.plain.is_empty() { t.plain } else { UNKNOWN.into() };
    let mut o = json!({ "id": t.id, "title": t.title, "artist": artist });
    if let Some(w) = t.who.iter().find(|w| !w.1.is_empty()) { o["artistId"] = w.1.as_str().into(); }
    if !t.album.is_empty() { o["album"] = t.album.into(); }
    if !t.album_id.is_empty() { o["albumId"] = t.album_id.into(); }
    o["duration"] = t.dur.into();
    let th = match big(t.thumb, 544) { Value::String(s) => s, _ => format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", t.id) };
    o["sq"] = square(&th).into();
    o["thumb"] = th.into();
    o["channel"] = "".into();
    if t.mvt.contains("ATV") { o["vt"] = "ATV".into(); } else if t.mvt.contains("OMV") || t.mvt.contains("UGC") { o["vt"] = "OMV".into(); }
    o
}
const MVT: &str = "/watchEndpointMusicSupportedConfigs/watchEndpointMusicConfig/musicVideoType";

/// Ligne de liste : (genre, objet). `ctx` : l'album de la page, pour les titres qui ne répètent pas l'artiste.
fn item(r: &Value, ctx: Option<&Value>) -> Option<(&'static str, Value)> {
    let col = |c: &Value| at(c, "/musicResponsiveListItemFlexColumnRenderer/text").clone();
    let cols: Vec<Value> = r.list("flexColumns").iter().map(col).collect();
    let head = cols.first()?;
    let title = txt(head);
    let mut we = at(r, "/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint");
    if we.is_null() { we = at(head, "/runs/0/navigationEndpoint/watchEndpoint"); }
    let id = at(r, "/playlistItemData/videoId").as_str().or(we["videoId"].as_str());
    let mvt = at(we, MVT).as_str().unwrap_or("");
    let mut thumb = last_thumb(&r["thumbnail"]);
    if let Some(id) = id {
        let (mut who, mut plain): (Vec<Who>, Vec<String>) = (vec![], vec![]);
        let (mut album, mut album_id, mut pod_name, mut pod_id, mut dur) = (String::new(), String::new(), String::new(), String::new(), 0);
        for run in cols[1..].iter().flat_map(|c| c.list("runs")) {
            let t = run.s("text");
            let nav = &run["navigationEndpoint"];
            let (pt, b) = (page(nav), bid(nav));
            if pt.contains("ARTIST") || pt.contains("USER_CHANNEL") { who.push((t.into(), b.into())) }
            else if pt.contains("ALBUM") { album = t.into(); album_id = b.into() }
            else if pt.contains("PODCAST") { pod_name = t.into(); pod_id = b.into() }
            else if is_dur(t) { dur = seconds(t) }
            else if !sep(t) && !noise(t) { plain.push(t.trim().into()) }
        }
        if dur == 0 { dur = seconds(&txt(at(r, "/fixedColumns/0/musicResponsiveListItemFixedColumnRenderer/text"))); }
        let mut by = plain.iter().find(|p| !label(p) && **p != album).cloned().unwrap_or_default();
        if let Some(c) = ctx {
            if who.is_empty() && by.is_empty() { who.push((c.s("artist").into(), c.s("artistId").into())); }
            if album.is_empty() { album = c.s("title").into(); album_id = c.s("id").into(); }
            if thumb.is_none() { thumb = c["thumb"].as_str().map(String::from); }
        }
        let ep = mvt.contains("PODCAST");
        if ep && !pod_name.is_empty() { by = pod_name.clone(); }
        let mut o = track(T { id, title, who, plain: by, album, album_id, dur, thumb, mvt });
        if ep {
            o["ep"] = true.into();
            if !pod_name.is_empty() { o["artist"] = pod_name.into(); }
            if !pod_id.is_empty() { o["podcastId"] = pod(&pod_id).into(); }
            if let Some(d) = plain.into_iter().next() { o["date"] = d.into(); }
        }
        return Some(("track", o))
    }
    let nav = &r["navigationEndpoint"];
    let (pt, b) = (page(nav), bid(nav));
    if b.is_empty() { return None }
    let sub = cols.get(1).map(txt).unwrap_or_default();
    if pt.contains("ARTIST") {
        let subs = sub.split('•').map(str::trim).filter(|p| noise(p)).next_back().unwrap_or("");
        return Some(("artist", json!({ "id": b, "name": title, "thumb": big(thumb, 400), "subs": subs })))
    }
    card(pt, b, title, cols.get(1).unwrap_or(&Value::Null), thumb)
}
fn card(pt: &str, b: &str, title: String, sub: &Value, thumb: Option<String>) -> Option<(&'static str, Value)> {
    if pt.contains("ALBUM") { return Some(("album", album_card(b, title, sub, thumb))) }
    let by = plain_author(&txt(sub));
    if pt.contains("PODCAST") { return Some(("podcast", json!({ "id": pod(b), "title": title, "author": by, "thumb": big(thumb, 544) }))) }
    if pt.contains("PLAYLIST") { return Some(("playlist", json!({ "id": list_id(b), "title": title, "author": by, "thumb": big(thumb, 544) }))) }
    None
}
fn album_card(b: &str, title: String, sub: &Value, thumb: Option<String>) -> Value {
    let (mut kind, mut year, mut artist, mut aid, mut head) = (String::from("Album"), String::new(), String::new(), String::new(), true);
    for run in sub.list("runs") {
        let t = run.s("text");
        if sep(t) { continue }
        let nav = &run["navigationEndpoint"];
        if page(nav).contains("ARTIST") { if !artist.is_empty() { artist += ", "; } artist += t; if aid.is_empty() { aid = bid(nav).into(); } }
        else if is_year(t) { year = t.trim().into() }
        else if head && label(t.trim()) { kind = t.trim().into() }
        else if artist.is_empty() && !noise(t) { artist = t.trim().into() }
        head = false;
    }
    json!({ "id": b, "title": title, "artist": artist, "artistId": opt(&aid), "year": year, "type": kind, "thumb": big(thumb, 544) })
}
/// Carte d'un carrousel.
fn two_row(r: &Value) -> Option<(&'static str, Value)> {
    let title = txt(&r["title"]);
    let nav = &r["navigationEndpoint"];
    let thumb = last_thumb(&r["thumbnailRenderer"]);
    let we = &nav["watchEndpoint"];
    if let Some(id) = we["videoId"].as_str() {
        let who = at(r, "/subtitle").list("runs").iter().filter(|x| page(&x["navigationEndpoint"]).contains("ARTIST")).map(|x| (x.s("text").into(), bid(&x["navigationEndpoint"]).into())).collect();
        return Some(("track", track(T { id, title, who, plain: plain_author(&txt(&r["subtitle"])), album: String::new(), album_id: String::new(), dur: 0, thumb, mvt: at(we, MVT).as_str().unwrap_or("") })))
    }
    let (pt, b) = (page(nav), bid(nav));
    if b.is_empty() { return None }
    if pt.contains("ARTIST") { return Some(("artist", json!({ "id": b, "name": title, "thumb": big(thumb, 400), "subs": txt(&r["subtitle"]) }))) }
    card(pt, b, title, &r["subtitle"], thumb)
}
fn rows(shelf: &Value) -> impl Iterator<Item = &Value> { shelf.list("contents").iter().map(|c| &c["musicResponsiveListItemRenderer"]).filter(|r| r.is_object()) }
fn tracks<'a>(it: impl Iterator<Item = &'a Value>, ctx: Option<&Value>) -> Vec<Value> { it.filter_map(|r| item(r, ctx)).filter(|x| x.0 == "track").map(|x| x.1).collect() }
fn sign(x: &mut Value, name: &str, id: &str, unknown: &str) { if x.s("artist") == unknown { x["artist"] = name.into(); if !id.is_empty() { x["artistId"] = id.into(); } } }

// ------------------------------------------------------------------ ce que le reste de Nightloop demande
pub fn search_songs(q: &str, n: usize) -> Res<Value> {
    cached(format!("songs/{n}/{q}"), 1800, || {
        let r = call("search", json!({ "query": q, "params": P_SONGS }))?;
        let mut l: Vec<Value> = all(&r, "musicShelfRenderer", 10).into_iter().flat_map(|s| tracks(rows(s), None)).collect();
        l.truncate(n);
        Ok(l.into())
    })
}

pub fn search_all(q: &str) -> Res<Value> {
    cached(format!("all/{q}"), 1800, || {
        let r = call("search", json!({ "query": q }))?;
        let mut out = json!({ "top": null, "songs": [], "artists": [], "albums": [], "playlists": [], "videos": [], "podcasts": [], "episodes": [] });
        let mut seen = std::collections::HashSet::new();
        let top = first(&r, "musicCardShelfRenderer");
        if top.is_object() {
            let nav = at(top, "/title/runs/0/navigationEndpoint");
            let (title, sub, thumb) = (txt(&top["title"]), &top["subtitle"], last_thumb(&top["thumbnail"]));
            let we = &nav["watchEndpoint"];
            let found = if let Some(id) = we["videoId"].as_str() {
                let who = sub.list("runs").iter().filter(|x| page(&x["navigationEndpoint"]).contains("ARTIST")).map(|x| (x.s("text").into(), bid(&x["navigationEndpoint"]).into())).collect();
                let dur = sub.list("runs").iter().map(|x| seconds(x.s("text"))).max().unwrap_or(0);
                Some(("song", track(T { id, title, who, plain: plain_author(&txt(sub)), album: String::new(), album_id: String::new(), dur, thumb, mvt: at(we, MVT).as_str().unwrap_or("") })))
            } else if page(nav).contains("ARTIST") {
                let st = txt(sub);
                let subs = st.split('•').map(str::trim).filter(|p| noise(p)).next_back().unwrap_or("").to_string();
                Some(("artist", json!({ "id": bid(nav), "name": title, "thumb": big(thumb, 400), "subs": subs })))
            } else if bid(nav).is_empty() { None } else { card(page(nav), bid(nav), title, sub, thumb) };
            if let Some((k, x)) = found {
                if k != "song" { seen.insert(x.s("id").to_string()); out[format!("{k}s")].as_array_mut().unwrap().push(x.clone()); }
                out["top"] = json!({ "kind": k, "item": x });
            }
        }
        let mut add = |k: &str, x: Value| {
            let dest = match k { "track" if x["ep"] == true => "episodes", "track" if x.s("vt") == "OMV" => "videos", "track" => "songs", "artist" => "artists", "album" => "albums", "playlist" => "playlists", "podcast" => "podcasts", _ => return };
            if seen.insert(x.s("id").into()) { out[dest].as_array_mut().unwrap().push(x); }
        };
        for r in all(&r["contents"], "musicResponsiveListItemRenderer", 120) { if let Some((k, x)) = item(r, None) { add(k, x) } }
        if let Ok(s) = search_songs(q, 20) && truthy(&s) { out["songs"] = s; }               // la recherche filtrée « titres » est la plus fiable
        if at(&out, "/top/kind") == "song" && at(&out, "/top/item/artist") == UNKNOWN && truthy(&out["songs"]) { out["top"]["item"] = out["songs"][0].clone(); }
        Ok(out)
    })
}

pub fn artist(id: &str) -> Res<Value> {
    cached(format!("artist/{id}"), 3600, || {
        let r = call("browse", json!({ "browseId": id }))?;
        let h = ["musicImmersiveHeaderRenderer", "musicVisualHeaderRenderer"].iter().map(|k| first(&r["header"], k)).find(|h| h.is_object()).unwrap_or(&Value::Null);
        let name = txt(&h["title"]);
        let thumb = big(last_thumb(&h["thumbnail"]), 1200);
        let mut desc = txt(&h["description"]);
        let mut o = json!({ "id": id, "name": name, "thumb": thumb, "banner": thumb, "description": "", "subs": txt(at(h, "/subscriptionButton/subscribeButtonRenderer/subscriberCountText")), "listeners": txt(&h["monthlyListenerCount"]), "views": "",
            "top": [], "albums": [], "singles": [], "videos": [], "playlists": [], "related": [], "songsId": null, "albumsParams": null, "albumsBrowse": null, "singlesParams": null, "singlesBrowse": null });
        for s in first(&r, "sectionListRenderer").list("contents") {
            let shelf = &s["musicShelfRenderer"];
            if shelf.is_object() && !truthy(&o["top"]) {
                let mut l = tracks(rows(shelf), None);
                l.iter_mut().for_each(|x| sign(x, &name, id, UNKNOWN));
                o["top"] = l.into();
                let b = at(shelf, "/title/runs/0/navigationEndpoint/browseEndpoint/browseId");
                o["songsId"] = if b.is_null() { at(shelf, "/bottomEndpoint/browseEndpoint/browseId").clone() } else { b.clone() };
            } else if s["musicCarouselShelfRenderer"].is_object() {
                let c = &s["musicCarouselShelfRenderer"];
                let hd = at(c, "/header/musicCarouselShelfBasicHeaderRenderer");
                let mut more = at(hd, "/title/runs/0/navigationEndpoint/browseEndpoint");
                if more.is_null() { more = at(hd, "/moreContentButton/buttonRenderer/navigationEndpoint/browseEndpoint"); }
                let l: Vec<_> = c.list("contents").iter().filter_map(|x| two_row(&x["musicTwoRowItemRenderer"])).collect();
                let Some(k) = l.first().map(|x| x.0) else { continue };
                let dest = match k { "album" if !truthy(&o["albums"]) => "albums", "album" => "singles", "track" => "videos", "artist" => "related", _ => "playlists" };
                if k == "album" && !truthy(&o[dest]) { o[format!("{dest}Browse")] = more["browseId"].clone(); o[format!("{dest}Params")] = more["params"].clone(); }
                for (k, mut x) in l {
                    if k == "album" { sign(&mut x, &name, id, ""); } else if k == "track" { sign(&mut x, &name, id, UNKNOWN); }
                    o[dest].as_array_mut().unwrap().push(x);
                }
            } else if desc.is_empty() { desc = txt(at(s, "/musicDescriptionShelfRenderer/description")); }
        }
        o["description"] = cut(&desc, 600).into();
        Ok(o)
    })
}

pub fn artist_albums(id: &str, kind: &str) -> Res<Value> {
    cached(format!("artist/{id}/{kind}"), 3600, || {
        let a = artist(id)?;
        let (b, p) = (&a[format!("{kind}Browse")], &a[format!("{kind}Params")]);
        if !truthy(b) || !truthy(p) { return Ok(a[kind].clone()) }
        let r = call("browse", json!({ "browseId": b, "params": p }))?;
        Ok(all(&r, "musicTwoRowItemRenderer", 300).into_iter().filter_map(two_row).filter(|x| x.0 == "album").map(|(_, mut x)| { sign(&mut x, a.s("name"), id, ""); x }).collect::<Vec<_>>().into())
    })
}

fn header(r: &Value) -> &Value {
    ["musicResponsiveHeaderRenderer", "musicDetailHeaderRenderer", "musicEditablePlaylistDetailHeaderRenderer"].iter().map(|k| first(r, k)).find(|h| h.is_object()).unwrap_or(&Value::Null)
}
fn desc(h: &Value, n: usize) -> String { cut(&txt(at(h, "/description/musicDescriptionShelfRenderer/description")), n) }

pub fn album(id: &str) -> Res<Value> {
    cached(format!("album/{id}"), 3600, || {
        let r = call("browse", json!({ "browseId": id }))?;
        let h = header(&r);
        let (title, thumb) = (txt(&h["title"]), big(last_thumb(&h["thumbnail"]), 544));
        let (mut kind, mut year, mut artist, mut aid) = (String::from("Album"), String::new(), String::new(), String::new());
        for run in h["subtitle"].list("runs") {
            let t = run.s("text").trim();
            if is_year(t) { year = t.into() } else if label(t) { kind = t.into() }
            if page(&run["navigationEndpoint"]).contains("ARTIST") { artist = t.into(); aid = bid(&run["navigationEndpoint"]).into(); }
        }
        for run in h["straplineTextOne"].list("runs") {
            let (t, nav) = (run.s("text"), &run["navigationEndpoint"]);
            if sep(t) { continue }
            if page(nav).contains("ARTIST") { if aid.is_empty() { aid = bid(nav).into(); } if artist.is_empty() { artist = t.into() } else if artist != t { artist = format!("{artist}, {t}") } }
            else if artist.is_empty() { artist = t.into() }
        }
        let ctx = json!({ "id": id, "title": title, "artist": artist, "artistId": aid, "thumb": thumb });
        let mut l = tracks(rows(first(&r, "musicShelfRenderer")), Some(&ctx));
        for x in &mut l { sign(x, &artist, &aid, UNKNOWN); x["thumb"] = thumb.clone(); x["sq"] = true.into(); }
        Ok(json!({ "id": id, "title": title, "artist": artist, "artistId": opt(&aid), "year": year, "type": kind, "thumb": thumb, "description": desc(h, 400), "duration": "", "tracks": l }))
    })
}

/// Titres d'une playlist (YouTube la donne par pages de 100).
fn pages(r: Value, max: usize) -> Vec<Value> {
    let mut l = vec![];
    let mut part = ["musicPlaylistShelfRenderer", "musicShelfRenderer"].iter().map(|k| first(&r, k)).find(|s| s.is_object()).cloned().unwrap_or_default();
    for _ in 0..50 {
        l.extend(tracks(all(&part, "musicResponsiveListItemRenderer", 200).into_iter(), None));
        let tok = first(&part, "continuationCommand").s("token").to_string();
        if tok.is_empty() || l.len() >= max { break }
        match call("browse", json!({ "continuation": tok })) { Ok(r) => part = first(&r, "appendContinuationItemsAction").clone(), Err(_) => break }
    }
    l.truncate(max);
    l
}
pub fn playlist(id: &str) -> Res<Value> {
    cached(format!("playlist/{id}"), 1800, || {
        let r = call("browse", json!({ "browseId": format!("VL{}", list_id(id)) }))?;
        let h = header(&r);
        let mut by = txt(&h["straplineTextOne"]);
        if by.is_empty() { by = txt(at(h, "/facepile/avatarStackViewModel/text/content")); }
        if by.is_empty() { by = plain_author(&txt(&h["subtitle"])); }
        let mut o = json!({ "id": list_id(id), "title": txt(&h["title"]), "author": by, "thumb": big(last_thumb(&h["thumbnail"]), 544), "description": desc(h, 400), "count": "" });
        o["tracks"] = pages(r, 200).into();
        Ok(o)
    })
}
pub fn playlist_all(id: &str) -> Res<Value> {
    let r = call("browse", json!({ "browseId": format!("VL{}", list_id(id)) }))?;
    let t = txt(&header(&r)["title"]);
    Ok(json!({ "name": if t.is_empty() { "Playlist YouTube".into() } else { t }, "tracks": pages(r, 5000) }))
}

pub fn radio(id: &str) -> Res<Value> {
    cached(format!("radio/{id}"), 1800, || {
        let mut l = panel(&call("next", json!({ "videoId": id, "playlistId": format!("RDAMVM{id}"), "isAudioOnly": true, "tunerSettingValue": "AUTOMIX_SETTING_NORMAL" }))?, 60);
        l.retain(|t| t.s("id") != id);
        l.truncate(40);
        Ok(l.into())
    })
}
/// Titres dont on n'a que les identifiants (export Google Takeout), 50 à la fois.
/// Une seule vidéo supprimée fait refuser tout le paquet (404) : on le coupe alors en deux jusqu'à l'isoler.
pub fn by_ids(ids: &[&str]) -> Res<Vec<Value>> {
    if ids.is_empty() { return Ok(vec![]) }
    match call("music/get_queue", json!({ "videoIds": ids })) {
        Ok(r) => Ok(panel(&r, 60)),
        Err(e) if !e.contains("404") && !e.contains("400") => Err(e),
        Err(_) if ids.len() == 1 => Ok(vec![]),
        Err(_) => { let (a, b) = ids.split_at(ids.len() / 2); let mut l = by_ids(a)?; l.extend(by_ids(b)?); Ok(l) }
    }
}
fn panel(r: &Value, max: usize) -> Vec<Value> {
    let mut out = vec![];
    for x in all(r, "playlistPanelVideoRenderer", max) {
        let v = x.s("videoId");
        if v.is_empty() { continue }
        let (mut who, mut album, mut album_id) = (vec![], String::new(), String::new());
        for run in x["longBylineText"].list("runs") {
            let nav = &run["navigationEndpoint"];
            if page(nav).contains("ARTIST") { who.push((run.s("text").into(), bid(nav).into())) } else if page(nav).contains("ALBUM") { album = run.s("text").into(); album_id = bid(nav).into(); }
        }
        out.push(track(T { id: v, title: txt(&x["title"]), who, plain: txt(&x["shortBylineText"]), album, album_id, dur: seconds(&txt(&x["lengthText"])), thumb: last_thumb(&x["thumbnail"]), mvt: at(&x["navigationEndpoint"]["watchEndpoint"], MVT).as_str().unwrap_or("") }));
    }
    out
}

pub fn search_podcasts(q: &str) -> Res<Value> {
    cached(format!("podcasts/{q}"), 1800, || {
        let list = |p: &str| -> Res<Vec<(&'static str, Value)>> { Ok(all(&call("search", json!({ "query": q, "params": p }))?["contents"], "musicResponsiveListItemRenderer", 60).into_iter().filter_map(|r| item(r, None)).collect()) };
        let p: Vec<Value> = list(P_PODCASTS)?.into_iter().filter(|x| x.0 == "podcast").map(|x| x.1).collect();
        let e: Vec<Value> = list(P_EPISODES).unwrap_or_default().into_iter().filter(|x| x.0 == "track" && x.1["ep"] == true).map(|x| x.1).collect();
        Ok(json!({ "podcasts": p, "episodes": e }))
    })
}

pub fn podcast(id: &str) -> Res<Value> {
    cached(format!("podcast/{id}"), 1800, || {
        let r = call("browse", json!({ "browseId": format!("MPSP{}", pod(id)) }))?;
        let h = header(&r);
        let title = txt(&h["title"]);
        let (mut by, mut aid) = (String::new(), String::new());
        for run in h["straplineTextOne"].list("runs") { if !sep(run.s("text")) { if by.is_empty() { by = run.s("text").into(); } if aid.is_empty() { aid = bid(&run["navigationEndpoint"]).into(); } } }
        let mut eps = vec![];
        for x in all(&r, "musicMultiRowListItemRenderer", 300) {
            let v = at(x, "/onTap/watchEndpoint/videoId").as_str().or(at(x, "/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/videoId").as_str());
            let Some(v) = v else { continue };
            let (mut date, mut dur) = (String::new(), 0);
            for p in txt(&x["subtitle"]).split('•').map(str::trim) {
                let d = dur_text(p);
                if d > 0 && (p.contains("min") || p.contains('h') || is_dur(p)) { dur = d } else if date.is_empty() { date = p.into() }
            }
            if dur == 0 { dur = dur_text(&txt(at(x, "/playbackProgress/musicPlaybackProgressRenderer/durationText"))); }
            let mut t = track(T { id: v, title: txt(&x["title"]), who: vec![], plain: title.clone(), album: String::new(), album_id: String::new(), dur, thumb: last_thumb(&x["thumbnail"]), mvt: "" });
            t["sq"] = false.into(); t["ep"] = true.into(); t["podcastId"] = pod(id).into(); t["date"] = date.into(); t["desc"] = cut(&txt(&x["description"]), 300).into();
            eps.push(t);
        }
        Ok(json!({ "id": pod(id), "title": title, "author": by, "authorId": opt(&aid), "thumb": big(last_thumb(&h["thumbnail"]), 544), "description": desc(h, 800), "episodes": eps }))
    })
}
