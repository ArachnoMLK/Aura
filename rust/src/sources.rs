//! En plus de YouTube Music : SoundCloud, Internet Archive, podcasts RSS (annuaire Apple), import de playlists, traduction.
//! Identifiants : « sc_<n° SoundCloud> » et « rs_<adresse du MP3 en base64url> ».
use crate::http::quote;
use crate::outils::*;
use crate::media;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use serde_json::{Value, json};

pub fn is_yt(id: &str) -> bool { re!(r"^[A-Za-z0-9_-]{11}$").is_match(id) }
pub fn is_ext(id: &str) -> bool { re!(r"^(sc_\d{3,15}|sp_[A-Za-z0-9_-]{4,400}|rs_[A-Za-z0-9_-]{8,900})$").is_match(id) }
pub fn valid(id: &str) -> bool { is_yt(id) || is_ext(id) || crate::perso::is(id) }
fn unb64(s: &str) -> String { B64.decode(s.trim_end_matches('=')).ok().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default() }
fn rs(url: &str) -> String { format!("rs_{}", B64.encode(url)) }

/// Adresse que yt-dlp sait lire (YouTube, SoundCloud) ou fichier audio direct (RSS).
pub fn page_url(id: &str) -> String {
    if let Some(n) = id.strip_prefix("sc_").filter(|n| n.bytes().all(|b| b.is_ascii_digit())) { return format!("https://api.soundcloud.com/tracks/{n}") }
    if is_ext(id) {
        if let Some(x) = id.strip_prefix("sp_") { return format!("https://soundcloud.com/{}", unb64(x)) }
        if let Some(x) = id.strip_prefix("rs_") { let u = unb64(x); return if u.starts_with("http") { u } else { String::new() } }
    }
    format!("https://www.youtube.com/watch?v={id}")
}

// ------------------------------------------------------------------ SoundCloud
pub fn sc_search(q: &str, n: usize) -> Res<Value> {
    cached(format!("sc/{n}/{q}"), 1800, || {
        let r = media::flat(&format!("scsearch{n}:{q}"), &[])?;
        Ok(r.list("entries").iter().filter_map(|e| {
            let id = e.cut("id", 20);
            let dur = e.f("duration");
            if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) || (dur > 0. && ((29.0..=31.).contains(&dur) || dur > 1200.)) { return None }   // extraits de 30 s / mix d'1 h
            let (mut title, mut artist) = (e.s("title").to_string(), e.s("uploader").to_string());
            if let Some(m) = re!(r"^(.+?)\s+[-–—]\s+(.+)$").captures(&title.clone()) && m[1].chars().count() < 40 { artist = m[1].trim().into(); title = m[2].trim().into(); }
            let th = e.list("thumbnails").iter().rev().map(|t| t.s("url")).find(|u| !u.contains("default_avatar"))
                .map(|u| re!(r"-(mini|tiny|small|badge|t67x67|large|t300x300|crop|t500x500|original)\.").replace(u, "-t500x500.").into_owned());
            Some(json!({ "id": format!("sc_{id}"), "title": title, "artist": artist, "duration": dur as i64, "thumb": th, "channel": e.s("uploader"), "src": "sc", "sq": true }))
        }).collect::<Vec<_>>().into())
    })
}

// ------------------------------------------------------------------ Internet Archive (netlabels, concerts : écoute libre)
fn ia_item(d: &Value) -> Res<Vec<Value>> {
    let iid = quote(d.s("identifier"));
    let by = d["creator"].as_str().or(d["creator"][0].as_str()).unwrap_or("Internet Archive");
    let m = get_json(&format!("https://archive.org/metadata/{iid}"), 12)?;
    Ok(m.list("files").iter().filter_map(|f| {
        let name = f.s("name");
        let low = name.to_lowercase();
        if !low.ends_with(".mp3") || low.ends_with("_64kb.mp3") || low.ends_with("_vbr.mp3") { return None }
        let dur = dur(f.s("length"));
        if !(40..=1200).contains(&dur) { return None }
        let id = rs(&format!("https://archive.org/download/{iid}/{}", quote(name)));
        let or = |a: &str, b: &str| if a.is_empty() { b.to_string() } else { a.to_string() };
        is_ext(&id).then(|| json!({ "id": id, "title": or(f.s("title"), &name[..name.len() - 4]), "artist": or(f.s("artist"), &or(f.s("creator"), by)), "album": d.cut("title", 100), "duration": dur,
            "thumb": format!("https://archive.org/services/img/{iid}"), "channel": "Internet Archive", "src": "ia", "sq": true }))
    }).take(4).collect())
}
pub fn ia_search(q: &str, n: usize) -> Res<Value> {
    cached(format!("ia/{n}/{q}"), 3600, || {
        let low = q.to_lowercase();
        let c: Vec<_> = re!(r"\w+").find_iter(&low).take(6).map(|w| format!("(title:{0} OR creator:{0})", w.as_str())).collect();
        if c.is_empty() { return Ok(json!([])) }
        let r = get_json(&format!("https://archive.org/advancedsearch.php?rows=5&output=json&sort%5B%5D=downloads+desc&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&q={}",
            quote(&format!("{} AND collection:(netlabels OR etree OR freemusicarchive)", c.join(" AND ")))), 12)?;
        let mut out: Vec<Value> = std::thread::scope(|s| {
            let h: Vec<_> = r["response"].list("docs").iter().map(|d| s.spawn(move || ia_item(d))).collect();
            h.into_iter().filter_map(|h| h.join().ok()?.ok()).flatten().collect()
        });
        out.truncate(n);
        Ok(out.into())
    })
}

// ------------------------------------------------------------------ podcasts RSS (Apple)
pub fn it_search(q: &str) -> Res<Value> {
    cached(format!("it/{q}"), 3600, || Ok(get_json(&format!("https://itunes.apple.com/search?media=podcast&country=FR&limit=20&term={}", quote(q)), 12)?.list("results").iter().filter(|x| x.yes("feedUrl"))
        .map(|x| json!({ "id": format!("it{}", x["collectionId"]), "title": x.s("collectionName"), "author": x.s("artistName"), "thumb": if x.yes("artworkUrl600") { x.s("artworkUrl600") } else { x.s("artworkUrl100") }, "src": "rss" })).collect::<Vec<_>>().into()))
}
fn dur(s: &str) -> i64 { s.trim().split(':').try_fold(0i64, |v, p| p.trim().parse::<f64>().ok().map(|x| v * 60 + x as i64)).unwrap_or(0) }
fn clean(s: &str, n: usize) -> String {
    let mut t = s.to_string();
    for (a, b) in [("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", " "), ("&#39;", "'"), ("&rsquo;", "’"), ("&quot;", "\""), ("&amp;", "&")] { t = t.replace(a, b); }
    cut(re!(r"\s+").replace_all(&re!(r"<[^>]+>").replace_all(&t, " "), " ").trim(), n)
}
fn date(s: &str) -> String {
    const EN: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const FR: [&str; 12] = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
    re!(r"(\d{1,2})\s+([A-Z][a-z]{2})[a-z]*\s+(\d{4})").captures(s).and_then(|m| Some(format!("{} {} {}", m[1].trim_start_matches('0'), FR[EN.iter().position(|x| *x == &m[2])?], &m[3]))).unwrap_or_else(|| cut(s, 16))
}
pub fn rss(pid: &str) -> Res<Value> {
    cached(format!("rss/{pid}"), 1800, || {
        let j = get_json(&format!("https://itunes.apple.com/lookup?id={}&entity=podcast", &pid[2..]), 12)?;
        let x = &j["results"][0];
        if !x.yes("feedUrl") { return Err("pas de flux".into()) }
        let raw = get_text(x.s("feedUrl"), 25)?;
        let opt = roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() };
        let doc = roxmltree::Document::parse_with_options(raw.trim_start_matches('\u{feff}').trim_start(), opt).map_err(|e| e.to_string())?;
        const IT: &str = "http://www.itunes.com/dtds/podcast-1.0.dtd";
        let sub = |n: roxmltree::Node, tag: &str, it: bool| n.children().find(|c| c.tag_name().name() == tag && (c.tag_name().namespace().is_some_and(|u| u.eq_ignore_ascii_case(IT)) == it))
            .map(|c| c.descendants().filter(|d| d.is_text()).filter_map(|d| d.text()).collect::<String>().trim().to_string()).unwrap_or_default();
        let ch = doc.root_element().children().find(|c| c.has_tag_name("channel")).ok_or("flux illisible")?;
        let mut title = sub(ch, "title", false);
        if title.is_empty() { title = x.s("collectionName").into(); }
        let img = x.s("artworkUrl600");
        let eps: Vec<Value> = ch.children().filter(|c| c.has_tag_name("item")).take(300).filter_map(|i| {
            let url = i.children().find(|c| c.has_tag_name("enclosure"))?.attribute("url")?;
            let ei = i.children().find(|c| c.tag_name().name() == "image").and_then(|c| c.attribute("href")).unwrap_or(img);
            let mut d = sub(i, "description", false);
            if d.is_empty() { d = sub(i, "summary", true); }
            Some(json!({ "id": rs(url), "title": sub(i, "title", false), "artist": title, "podcastId": pid, "duration": dur(&sub(i, "duration", true)), "thumb": ei, "sq": true, "ep": true,
                "date": date(&sub(i, "pubDate", false)), "desc": clean(&d, 300), "channel": "", "src": "rss" }))
        }).collect();
        Ok(json!({ "id": pid, "title": title, "author": x.s("artistName"), "authorId": null, "thumb": img, "description": clean(&sub(ch, "description", false), 800), "episodes": eps, "src": "rss" }))
    })
}
/// Résultats YouTube + Apple, sans doublons (même nom).
pub fn podcasts(q: &str) -> Value {
    let (yt, apple) = std::thread::scope(|s| { let a = s.spawn(|| crate::ytmusic::search_podcasts(q)); let b = it_search(q); (a.join().unwrap_or(Err("".into())), b) });
    let mut out = yt.unwrap_or_else(|e| { log!("podcasts {e}"); json!({ "podcasts": [], "episodes": [] }) });
    let apple = apple.unwrap_or(json!([]));
    let ap = apple.as_array().unwrap();
    let n = ap.len().min(12);
    let mut seen = std::collections::HashSet::new();
    let l: Vec<Value> = ap[..n].iter().chain(out.list("podcasts")).chain(&ap[n..]).filter(|c| seen.insert(re!(r"\W+").replace_all(&c.s("title").to_lowercase(), "").into_owned())).cloned().collect();
    out["podcasts"] = l.into();
    out
}

// ------------------------------------------------------------------ traduction des paroles
pub fn translate(text: &str, to: &str) -> Res<Value> {
    cached(format!("tr/{to}/{text}"), 86400, || {
        let j = get_json(&format!("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl={}&dt=t&q={}", quote(to), quote(text)), 15)?;
        let t: String = j[0].as_array().map_or(String::new(), |a| a.iter().filter_map(|s| s[0].as_str()).collect());
        Ok(json!({ "text": t, "src": j[2].as_str().unwrap_or("") }))
    })
}

// ------------------------------------------------------------------ import de playlists (pages publiques, sans compte)
fn page(url: &str) -> Res<(String, String)> {
    use ureq::ResponseExt;
    let r = get(url, &[("user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0")], 20).map_err(|e| e.to_string())?;
    Ok((r.get_uri().to_string(), String::from_utf8_lossy(&bytes(r, 20 << 20)?).into_owned()))
}
/// Lien d'un profil public -> {profile: {app, name, pls: [{name, url, n}], artists, albums}} ; None si ce n'est pas un profil.
fn profile(url: &str) -> Res<Option<Value>> {
    if let Some(m) = re!(r"^https?://(?:www\.)?deezer\.com/(?:\w\w(?:-\w\w)?/)?profile/(\d+)").captures(url) {
        let base = format!("https://api.deezer.com/user/{}", &m[1]);
        let u = get_json(&base, 15)?;
        if u.yes("error") { return Err("profil Deezer introuvable".into()) }
        let list = |k: &str| -> Vec<Value> {
            let mut l: Vec<Value> = vec![];
            while l.len() < 2000 { let Ok(p) = get_json(&format!("{base}/{k}?limit=100&index={}", l.len()), 15) else { break }; let d = p.list("data"); l.extend(d.iter().cloned()); if d.is_empty() || !p.yes("next") { break } }
            l
        };
        let mut pls: Vec<Value> = list("playlists").iter().filter(|p| !p.yes("is_loved_track")).map(|p| json!({ "name": p.s("title"), "url": format!("https://www.deezer.com/playlist/{}", p.f("id") as i64), "n": p.f("nb_tracks") as i64 })).collect();
        let n = get_json(&format!("{base}/tracks?limit=1"), 15).map_or(0, |t| t.f("total") as i64);
        if n > 0 { pls.insert(0, json!({ "name": "Coups de cœur", "liked": true, "url": format!("https://www.deezer.com/user/{}", &m[1]), "n": n })); }
        let artists: Vec<Value> = list("artists").iter().map(|a| json!({ "name": a.s("name") })).collect();
        let albums: Vec<Value> = list("albums").iter().map(|a| json!({ "title": a.s("title"), "artist": a["artist"].s("name") })).collect();
        return Ok(Some(json!({ "profile": { "app": "Deezer", "name": u.s("name"), "pls": pls, "artists": artists, "albums": albums } })))
    }
    if let Some(m) = re!(r"^https?://open\.spotify\.com/(?:intl-\w+/)?user/([^/?#]+)").captures(url) {
        let p = String::from_utf8_lossy(&bytes(get(&format!("https://open.spotify.com/user/{}", &m[1]), &[("user-agent", "Nightloop")], 20).map_err(|e| e.to_string())?, 20 << 20)?).into_owned();      // à un navigateur récent, Spotify envoie une page vide
        let b = re!(r#"<script id="initialState" type="text/plain">([^<]*)"#).captures(&p).ok_or("profil Spotify illisible")?[1].to_string();
        let d: Value = serde_json::from_slice(&base64::engine::general_purpose::STANDARD.decode(b.trim()).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let u = d.pointer("/entities/items").and_then(|x| x.as_object()).and_then(|x| x.values().find(|v| v["__typename"] == "User")).ok_or("profil Spotify introuvable")?;
        let l = &u["publicPlaylistsV2"];
        let pls: Vec<Value> = l.list("items").iter().map(|x| &x["data"]).filter(|x| x.s("uri").starts_with("spotify:playlist:")).map(|x| json!({ "name": x.s("name"), "url": format!("https://open.spotify.com/playlist/{}", &x.s("uri")[17..]) })).collect();
        return Ok(Some(json!({ "profile": { "app": "Spotify", "name": u.s("name"), "pls": pls, "all": l.f("totalCount") as i64 } })))
    }
    if let Some(m) = re!(r"^https?://(?:(?:www|music|m)\.)?youtube\.com/(@[^/?#]+|channel/UC[\w-]+|c/[^/?#]+|user/[^/?#]+)").captures(url) {
        let r = get(&format!("https://www.youtube.com/{}/playlists", &m[1]), &[("user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0"), ("cookie", "SOCS=CAI")], 20).map_err(|e| e.to_string())?;
        let p = String::from_utf8_lossy(&bytes(r, 20 << 20)?).into_owned();
        let d: Value = serde_json::from_str(&re!(r"(?s)var ytInitialData = (\{.*?\});</script>").captures(&p).ok_or("chaîne YouTube illisible")?[1]).map_err(|e| e.to_string())?;
        let mut seen = std::collections::HashSet::new();
        let pls: Vec<Value> = crate::ytmusic::all(&d, "lockupViewModel", 200).into_iter().filter(|x| x.s("contentId").starts_with("PL") && seen.insert(x.s("contentId").to_string()))
            .map(|x| json!({ "name": x.pointer("/metadata/lockupMetadataViewModel/title/content").and_then(|t| t.as_str()).unwrap_or("Playlist YouTube"), "url": format!("https://www.youtube.com/playlist?list={}", x.s("contentId")) })).collect();
        let more = if pls.len() >= 30 { pls.len() + 1 } else { pls.len() };
        return Ok(Some(json!({ "profile": { "app": "YouTube", "name": d.pointer("/metadata/channelMetadataRenderer/title").and_then(|t| t.as_str()).unwrap_or(""), "pls": pls, "all": more } })))
    }
    Ok(None)
}
/// Lien Spotify ou Deezer -> {name, items} ; lien YouTube -> {yt} ; Null si le lien n'est pas reconnu.
pub fn import(url: &str) -> Res<Value> {
    let mut url = url.to_string();
    if re!(r"^https://(link\.deezer\.com|deezer\.page\.link|spotify\.link|spotify\.app\.link)/").is_match(&url) {          // liens courts de partage
        let (to, p) = page(&url)?;
        url = re!(r"https://(?:open\.spotify\.com|www\.deezer\.com)/[\w/-]*(?:playlist|album|user|profile)/[\w.%-]+").find(&format!("{to} {p}")).map(|m| m.as_str().into()).unwrap_or_default();
    }
    if let Some(p) = profile(&url)? { return Ok(p) }
    if let Some(m) = re!(r"^https?://open\.spotify\.com/(?:intl-\w+/)?(playlist|album)/(\w+)").captures(&url) {
        let p = page(&format!("https://open.spotify.com/embed/{}/{}", &m[1], &m[2]))?.1;
        let d: Value = serde_json::from_str(&re!(r#"(?s)<script id="__NEXT_DATA__"[^>]*>(.*?)</script>"#).captures(&p).ok_or("page Spotify illisible")?[1]).map_err(|e| e.to_string())?;
        let e = d.pointer("/props/pageProps/state/data/entity").ok_or("playlist Spotify illisible")?;
        let items: Vec<Value> = e.list("trackList").iter().map(|t| json!({ "title": t.s("title"), "artist": t.s("subtitle").replace('\u{a0}', " "), "duration": (t.f("duration") / 1000.).round() as i64 })).collect();
        let note = (items.len() >= 100).then_some("Spotify ne montre que les 100 premiers titres. Pour tout récupérer, exporte la playlist en CSV (exportify.net) et choisis ce fichier ici.");
        // le vrai nombre de titres est sur la page publique : l'appli prévient avant d'importer une liste coupée
        let all = if note.is_some() { get(&format!("https://open.spotify.com/{}/{}", &m[1], &m[2]), &[("user-agent", "Nightloop")], 20).ok().and_then(|r| bytes(r, 20 << 20).ok()).and_then(|b| re!(r#"music:song_count" content="(\d+)"#).captures(&String::from_utf8_lossy(&b)).and_then(|c| c[1].parse::<i64>().ok())) } else { None };
        return Ok(json!({ "name": if e.yes("name") { e.s("name") } else { "Playlist Spotify" }, "items": items, "note": note, "all": all }))
    }
    if let Some(m) = re!(r"^https?://(?:www\.)?deezer\.com/(?:\w\w/)?(playlist|album|user)/(\d+)").captures(&url) {          // user = ses coups de cœur
        let base = format!("https://api.deezer.com/{}/{}", &m[1], &m[2]);
        let d = get_json(&base, 15)?;
        if d.yes("error") { return Err("playlist Deezer illisible".into()) }
        let mut items: Vec<Value> = vec![];
        while items.len() < 5000 {
            let p = get_json(&format!("{base}/tracks?limit=100&index={}", items.len()), 15)?;
            let l = p.list("data");
            items.extend(l.iter().map(|t| json!({ "title": t.s("title"), "artist": t["artist"].s("name"), "duration": t.f("duration") as i64 })));
            if l.is_empty() || !p.yes("next") { break }
        }
        return Ok(json!({ "name": if d.yes("title") { d.s("title") } else { "Playlist Deezer" }, "items": items }))
    }
    Ok(re!(r"^https?://(?:(?:www|music|m)\.)?(?:youtube\.com|youtu\.be)/.*[?&]list=([\w-]+)").captures(&url).map_or(Value::Null, |m| json!({ "yt": &m[1] })))
}

/// Paroles synchronisées (lrclib.net, gratuit, sans clé).
pub fn lyrics(artist: &str, title: &str, dur: &str) -> Value {
    let out = |d: &Value| json!({ "synced": d["syncedLyrics"], "plain": d["plainLyrics"] });
    if !artist.is_empty() && !title.is_empty() && let Ok(d) = get_json(&format!("https://lrclib.net/api/get?artist_name={}&track_name={}&duration={}", quote(artist), quote(title), quote(dur)), 10) && (d.yes("syncedLyrics") || d.yes("plainLyrics")) { return out(&d) }
    let want: f64 = dur.parse().unwrap_or(0.);
    match get_json(&format!("https://lrclib.net/api/search?q={}", quote(format!("{artist} {title}").trim())), 10) {
        Ok(Value::Array(l)) => l.iter().min_by(|a, b| { let k = |d: &Value| (!d.yes("syncedLyrics")) as u8 as f64 * 1e6 + (d.f("duration") - want).abs(); k(a).total_cmp(&k(b)) }).map_or(out(&Value::Null), out),
        _ => out(&Value::Null),
    }
}
