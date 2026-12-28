//! Les adresses du serveur : qui a le droit, et qui répond.
use crate::etat::{self, ALL, To, admin, core, dev_id, guest};
use crate::http::*;
use crate::outils::*;
use crate::{PORT, discord, jam, media, perso, raccourcis, services, sources, tele, win, ytmusic};
use serde_json::{Value, json};
use std::path::{Component, Path};
use std::sync::atomic::Ordering::SeqCst;

const SYNC: [&str; 14] = ["liked", "playlists", "downloads", "recents", "plays", "searches", "follows", "albums", "inbox", "podcasts", "epPos", "hist", "offline", "stats"];
const GUEST: [&str; 11] = ["/api/music/", "/api/search", "/api/img", "/api/cover/", "/api/stream/", "/api/lyrics", "/api/prepare/", "/api/radio/", "/api/events", "/api/jam", "/api/whoami"];

// ---------------------------------------------------------------- petites pages
fn english(q: &Req) -> bool {
    match q.cookie("aura_lang").as_str() { "fr" => false, "en" => true, _ => { let a = q.header("accept-language").trim().to_lowercase(); !a.is_empty() && !a.starts_with("fr") } }
}
fn page(title: &str, body: &str) -> String {
    format!("<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><title>Nightloop</title>\
<style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#060608;color:#f5f5f7;font-family:system-ui;text-align:center;padding:24px;box-sizing:border-box}}img{{width:96px;height:96px;border-radius:24px;margin-bottom:24px}}\
h1{{font-weight:800;letter-spacing:-.03em;margin:0 0 8px}}p{{opacity:.7;max-width:340px;margin:0 auto 26px;line-height:1.5}}a{{display:block;max-width:320px;margin:0 auto 12px;padding:16px 22px;border-radius:99px;font-weight:700;text-decoration:none;color:#fff;background:rgba(255,255,255,.1)}}a.p{{background:#fff;color:#000}}</style>\
<div><img src=/static/icons/icon-192.png alt=\"\"><h1>{title}</h1>{body}</div>")
}
fn locked(q: &Req, fr: &str, en: &str) -> String {
    if english(q) { page(en, "<p>On your PC, open Nightloop → <b>Devices</b> button (or Settings) → <b>Connect a phone</b>, then scan the QR code with the camera.</p>") }
    else { page(fr, "<p>Sur ton PC, ouvre Nightloop → bouton <b>Appareils</b> (ou Réglages) → <b>Connecter un téléphone</b>, puis scanne le QR code avec l'appareil photo.</p>") }
}
fn not_paired(q: &Req) -> Resp { Resp::html(401, locked(q, "Appareil non connecté", "Device not connected")) }
/// QR code en SVG, noir sur transparent (la page met le fond blanc).
pub fn qr(text: &str) -> Option<String> {
    let c = qrcode::QrCode::new(text.as_bytes()).ok()?;
    let w = c.width();
    let d: String = c.to_colors().iter().enumerate().filter(|(_, c)| **c == qrcode::Color::Dark).map(|(i, _)| format!("M{} {}h1v1h-1z", i % w + 1, i / w + 1)).collect();
    Some(format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {0} {0}\" shape-rendering=\"crispEdges\"><path d=\"{d}\" fill=\"#000\"/></svg>", w + 2))
}
fn statics(q: &Req, p: &str) -> R {
    need(!p.contains(['\\', ':']) && Path::new(p).components().all(|c| matches!(c, Component::Normal(_))), 404)?;
    let f = crate::dir().join("static").join(p);
    file(q, &f, mime(&f))
}
/// Pochettes : passent par ici pour que la page puisse lire leurs couleurs.
pub fn image(q: &Req) -> R {
    let u = q.arg("u");
    if let Some(id) = u.strip_prefix("/api/cover/") { return perso::cover(q, id) }
    need(re!(r"^https://(i\d?\.ytimg\.com|yt\d\.ggpht\.com|(lh|yt)\d\.googleusercontent\.com)/").is_match(u), 400)?;
    let r = get(u, &[], 12).map_err(|_| abort(404))?;
    let k = r.headers().get("content-type").and_then(|v| v.to_str().ok()).filter(|k| k.starts_with("image/")).unwrap_or("image/jpeg").to_string();
    Ok(Resp::new(200, &k, bytes(r, 20 << 20).map_err(|_| abort(404))?).with("cache-control", "public, max-age=604800"))
}

// ---------------------------------------------------------------- entrée
pub fn route(q: &Req) -> Resp {
    let r = if q.method == "OPTIONS" { Resp::new(200, "text/plain", "") } else { guard(q).and_then(|_| answer(q)).unwrap_or_else(|e| e) };
    // une autre appli Nightloop du réseau peut parler à la Jam d'ici (seulement la Jam, et seulement en invité)
    let o = q.header("origin");
    let jk = q.query.contains_key("jk") && (q.path.starts_with("/api/jam") || q.path.starts_with("/api/events"));
    if !o.is_empty() && (q.path == "/api/jam/enter" || jk) && re!(r"^http://(localhost|127\.0\.0\.1|10\.[\d.]+|192\.168\.[\d.]+|172\.(1[6-9]|2\d|3[01])\.[\d.]+|100\.[\d.]+)(:\d+)?$").is_match(o) {
        return r.with("access-control-allow-origin", o).with("access-control-allow-headers", "Content-Type").with("access-control-allow-private-network", "true").with("vary", "Origin")
    }
    r
}
/// Ce PC a tous les droits ; les autres appareils doivent être appairés.
fn guard(q: &Req) -> Result<(), Resp> {
    let p = q.path.as_str();
    let open = p == "/api/jam/enter" || p == "/static/manifest.webmanifest" || ["/pair/", "/jam/", "/api/pair/request", "/static/icons/"].iter().any(|x| p.starts_with(x)) || p.strip_prefix("/tv/").is_some_and(|x| x.split('/').next().is_some_and(|t| same(t, tele::secret())));
    if open || admin(q) { return Ok(()) }
    if guest(q) && (p == "/" || p.starts_with("/static/") || GUEST.iter().any(|x| p.starts_with(x))) { return Ok(()) }
    Err(if p.starts_with("/api/") { abort(401) } else { not_paired(q) })
}
fn found(r: Res<Value>, what: &str) -> R { r.map(js).map_err(|e| { log!("{what} : {e}"); abort(502) }) }
fn is_id(s: &str, max: usize) -> Result<(), Resp> { need((10..=max).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'), 400) }

fn answer(q: &Req) -> R {
    let p: Vec<&str> = q.path.trim_start_matches('/').split('/').collect();
    let local = || need(q.local(), 403);
    let own = || need(q.own(), 403);
    match (q.method.as_str(), p.as_slice()) {
        ("GET", [""]) => statics(q, if english(q) { "en/index.html" } else { "index.html" }),
        ("GET", ["static", ..]) => statics(q, &q.path["/static/".len()..]),
        ("GET", ["tv", _, rest @ ..]) => tele::serve(q, &rest.join("/")),
        ("GET", ["pair", tok]) => {
            let c = core();
            if !same(tok, c.token()) { return Err(not_paired(q)) }
            Ok(redirect("/?paired=1").with("set-cookie", format!("aura_token={}; Max-Age=315360000; Path=/; HttpOnly; SameSite=Lax", c.token())))
        }
        ("GET", ["jam", "leave"]) => Ok(Resp::html(200, locked(q, "Tu as quitté la Jam 👋", "You left the Jam 👋")).with("set-cookie", "aura_jam=; Max-Age=0; Path=/")),
        ("GET", ["jam", code]) => jam_page(q, code),
        ("GET", ["memoire"]) => { local()?; Ok(Resp::html(200, "<!doctype html><meta charset=utf-8><title>Nightloop</title><body style='background:#060608;color:#fff;font:16px system-ui;display:grid;place-items:center;height:90vh'>Je reprends tes réglages…<script>fetch('/api/memoire',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...localStorage})}).finally(()=>close())</script>".into())) }
        ("GET" | "POST", ["api", "jam", rest @ ..]) => jam::route(q, &rest.join("/")).unwrap_or(Err(abort(404))),

        // ---- catalogue
        ("GET", ["api", "search"]) => search(q),
        ("GET", ["api", "music", rest @ ..]) => music(q, rest),
        ("GET", ["api", "sc", "search"]) => {
            let (s, n) = (q.arg("q").trim(), q.arg("n").parse().unwrap_or(12).min(30));
            if s.is_empty() { return Ok(js(json!([]))) }
            Ok(js(if q.arg("src") == "ia" { sources::ia_search(s, n) } else { sources::sc_search(s, n) }.unwrap_or_else(|e| { log!("recherche en plus : {e}"); json!([]) })))
        }
        ("GET", ["api", "import"]) => {
            if !q.arg("ids").is_empty() {
                let ids: Vec<&str> = q.arg("ids").split(',').filter(|i| sources::is_yt(i)).take(50).collect();
                return found(ytmusic::by_ids(&ids).map(Value::from), "titres YouTube")
            }
            let r = sources::import(q.arg("url").trim()).and_then(|r| if r.yes("yt") { ytmusic::playlist_all(r.s("yt")) } else { Ok(r) });
            match r {
                Ok(Value::Null) => Err(js(json!({ "error": "Lien non reconnu. Nightloop lit les profils et playlists Spotify, Deezer et YouTube." })).status(400)),
                Ok(r) => Ok(js(r)),
                Err(e) => { log!("import : {e}"); Err(js(json!({ "error": "Lien illisible. Vérifie que le profil ou la playlist est public." })).status(502)) }
            }
        }
        ("POST", ["api", "translate"]) => {
            let j = q.json();
            let t = j.cut("text", 6000);
            if t.trim().is_empty() { return Ok(js(json!({ "text": "", "src": "" }))) }
            found(sources::translate(&t, if j.yes("to") { j.s("to") } else { "fr" }), "traduction")
        }
        ("GET", ["api", "radio", id]) => radio(id),
        ("GET", ["api", "lyrics"]) => Ok(js(sources::lyrics(q.arg("artist"), q.arg("title"), q.arg("duration")))),
        ("GET", ["api", "img"]) => image(q),

        // ---- fichiers de l'utilisateur
        (_, ["api", "own", rest @ ..]) => perso::route(q, rest),
        ("GET", ["api", "cover", id]) => perso::cover(q, id),

        // ---- lecture
        ("GET", ["api", "stream", id]) => media::stream(q, id),
        ("GET", ["api", "playable", id]) => { media::check(id)?; Ok(js(media::playable(id, q.arg("fresh") == "1"))) }
        ("GET", ["api", "prepare", id]) => {
            media::check(id)?;
            if media::downloaded(id).is_some() || media::cached_audio(id).is_some() { return Ok(js(json!({ "ok": true, "local": true }))) }
            if q.arg("fresh") == "1" { media::forget(id) }                 // la lecture vient d'échouer : on redemande une adresse
            let (id, full) = (id.to_string(), q.arg("light") != "1");
            spawn(move || { if let Err(e) = media::info(&id) { log!("préparation de {id} : {e}") } else if full { media::prefetch(&id) } });
            ok()
        }
        ("POST", ["api", "download", id]) => { media::check(id)?; let j = q.json(); let or = |k, d: &str| if j.yes(k) { j.cut(k, 200) } else { d.to_string() }; Ok(js(media::download(id, &or("artist", "Artiste"), &or("title", id)))) }
        ("DELETE", ["api", "download", id]) => {
            media::check(id)?; local()?;
            let mut c = core();
            let me = c.who(q);
            if perso::is(id) { drop(c); if perso::leave(id, &me) { media::remove(id); } return ok() }
            let others: Vec<String> = c.prof.list("profiles").iter().map(|p| p.s("id").to_string()).filter(|p| *p != me).collect();
            let kept = others.iter().any(|p| c.lib(p)["data"]["downloads"].yes(id));          // le fichier reste si un autre profil l'a aussi
            drop(c);
            if kept { return Ok(js(json!({ "ok": true, "kept": true }))) }
            media::remove(id);
            ok()
        }
        ("GET", ["api", "download", id, "status"]) => { media::check(id)?; Ok(js(media::status(id))) }
        ("GET", ["api", "download", id, "file"]) => {
            media::check(id)?;
            let f = media::downloaded(id).ok_or(abort(404))?;
            let n = f.file_name().unwrap_or_default().to_string_lossy().into_owned();
            Ok(file(q, &f, mime(&f))?.with("content-disposition", format!("attachment; filename*=UTF-8''{}", quote(&n))))
        }
        ("POST", ["api", "open-downloads"]) => { own()?; let _ = std::fs::create_dir_all(media::dl_dir()); win::open_path(&media::dl_dir()); ok() }

        // ---- ce qui joue, et où
        ("GET", ["api", "events"]) => etat::events(q),
        ("POST", ["api", "state"]) => { let j = q.json(); let mut c = core(); let d = j.s("device"); if c.client(d).is_none_or(|x| x.kind != "tv") { c.set_state(d, j["state"].clone()) } ok() }
        ("POST", ["api", "cmd"]) => {
            let j = q.json();
            let (from, to) = (j.s("from"), j.s("to"));
            let mut c = core();
            let p = c.profile_of(from).to_string();
            let name = c.client(from).map_or("un appareil".into(), |x| x.name.clone());
            let t = c.clients.get_mut(to).ok_or(abort(403))?;
            need(!p.is_empty() && if t.kind == "tv" { t.owner.is_empty() || t.owner == p } else { t.profile == p }, 403)?;      // on ne pilote que ses propres appareils
            if t.kind == "tv" { t.owner = p; }
            c.push(json!({ "type": "cmd", "cmd": j["cmd"], "data": j["data"], "from": from, "fromName": name }), To { only: Some(to), ..ALL });
            ok()
        }
        ("POST", ["api", "tv", "scan"]) => { spawn(tele::scan); ok() }
        ("GET" | "POST", ["api", "tray"]) => {
            own()?;
            let c = core();
            let w = c.window();
            if q.method == "POST" { need(["toggle", "next", "prev"].contains(&q.arg("cmd")), 409)?; let (d, _) = w.ok_or(abort(409))?; c.push(json!({ "type": "cmd", "cmd": q.arg("cmd"), "data": {}, "from": null, "fromName": "Nightloop" }), To { only: Some(d), ..ALL }); }
            let st = w.map(|x| &x.1.state).unwrap_or(&Value::Null);
            Ok(Resp::new(200, "text/plain; charset=utf-8", format!("{}\n{}\n{}", st["track"].s("title"), st["track"].s("artist"), if st["paused"] == false { "play" } else { "pause" })))
        }
        ("POST", ["api", "hotkeys"]) => { own()?; raccourcis::enable(q.json().yes("on")); sleep(0.15); Ok(js(json!({ "ok": true, "failed": raccourcis::failed() }))) }
        ("POST", ["api", "discord"]) => { own()?; discord::enable(q.json().yes("on")); sleep(0.3); Ok(js(discord::status())) }
        ("POST", ["api", "song", "open"]) => { let id = q.json().cut("id", 20); need(q.local() && sources::is_yt(&id), 403)?; jam::hand_link(json!({ "type": "song-link", "id": id })); ok() }

        // ---- appairage
        ("GET", ["api", "pair"]) => { local()?; let url = format!("http://{}:{}/pair/{}", lan_ip(), PORT.load(SeqCst), core().token()); Ok(js(json!({ "url": url, "svg": qr(&url), "ip": lan_ip(), "port": PORT.load(SeqCst) }))) }
        ("POST", ["api", "pair", "reset"]) => { own()?; let mut c = core(); c.new_token(); c.push(json!({ "type": "revoked" }), ALL); ok() }
        ("POST", ["api", "pair", "request"]) => {
            let j = q.json();
            let (id, code) = (hex(8), format!("{:04}", below(10000)));
            let or = |k, n, d: &str| if j.yes(k) { j.cut(k, n) } else { d.to_string() };
            let (name, kind) = (or("name", 40, "Téléphone"), or("kind", 10, "phone"));
            let mut c = core();
            let n = now();
            c.pairs.retain(|_, r| n - r.f("t") < 900.);
            need(c.pairs.len() < 60, 429)?;
            c.pairs.insert(id.clone(), json!({ "name": name, "kind": kind, "code": code, "state": "pending", "t": n }));
            c.push(json!({ "type": "pair-request", "id": id, "code": code, "name": name, "kind": kind }), To { local: true, ..ALL });
            Ok(js(json!({ "id": id, "code": code })))
        }
        ("GET", ["api", "pair", "request", id]) => {
            let mut c = core();
            let tok = c.token().to_string();
            let r = c.pairs.get_mut(*id).ok_or(abort(404))?;
            if r["state"] == "pending" && now() - r.f("t") > 180. { r["state"] = "expired".into(); }
            let mut o = json!({ "state": r["state"] });
            if r["state"] == "ok" && !r.yes("given") { r["given"] = true.into(); o["token"] = tok.into(); }          // le jeton n'est remis qu'une seule fois
            Ok(js(o))
        }
        ("POST", ["api", "pair", "answer", id]) => {
            own()?;
            let mut c = core();
            let r = c.pairs.get_mut(*id).filter(|r| r["state"] == "pending").ok_or(abort(404))?;
            r["state"] = if q.json().yes("ok") { "ok" } else { "denied" }.into();
            c.push(json!({ "type": "pair-done", "id": id }), To { local: true, ..ALL });
            ok()
        }
        ("GET", ["api", "whoami"]) => { let (a, g) = (admin(q), guest(q)); Ok(js(json!({ "local": q.local(), "paired": a, "guest": !a && g, "jam": jam::info(&core()) }))) }

        // ---- bibliothèque
        ("GET", ["api", "library"]) => {
            let mut c = core();
            let pid = profile(&mut c, q)?;
            let mut l = c.lib(&pid).clone();
            l["profile"] = pid.into();
            Ok(js(l))
        }
        ("PUT", ["api", "library", key]) => {
            need(SYNC.contains(key), 400)?;
            need(q.body.len() <= 8 << 20, 413)?;
            let mut c = core();
            let pid = profile(&mut c, q)?;
            let j: Value = serde_json::from_slice(&q.body).map_err(|_| abort(400))?;
            let rev = c.lib_set(&pid, key, j["value"].clone(), if j.yes("ts") { j.f("ts") } else { (now() * 1000.).floor() });
            let dev = j.s("device");
            let name = c.client(dev).map_or("un appareil", |x| &x.name);
            c.push(json!({ "type": "lib", "key": key, "value": j["value"], "rev": rev, "from": dev, "fromName": name }), To { not: dev, profile: &pid, ..ALL });
            Ok(js(json!({ "rev": rev })))
        }
        ("POST", ["api", "taste"]) => {
            let pid = core().who(q);
            let j = q.json();
            if pid.is_empty() || j.s("profile") != pid { return Err(js(json!({ "needProfile": true })).status(409)) }
            let (r, n) = services::taste(&pid, &j);
            if n > 0 { core().push(json!({ "type": "taste" }), To { not: &dev_id(q), profile: &pid, ..ALL }); }
            Ok(js(r))
        }
        ("POST", ["api", "share"]) => share(q),
        ("GET", ["api", "me"]) => Ok(me(&mut core(), q)),
        ("POST", ["api", "blend", "optin"]) => {
            let mut c = core();
            let pid = c.who(q);
            let on = q.json().yes("on");
            c.profile_mut(&pid).ok_or(abort(403))?["blend"] = on.into();
            c.save_prof();
            Ok(js(json!({ "ok": true, "blend": on })))
        }
        ("GET", ["api", "blend", other]) => {
            let mut c = core();
            let pid = c.who(q);
            let (a, b) = (c.profile(&pid).cloned(), c.profile(other).cloned());
            let (Some(a), Some(b)) = (a, b.filter(|_| *other != pid)) else { return Err(js(json!({ "error": "profil introuvable" })).status(404)) };
            if !a.yes("blend") { return Err(js(json!({ "error": "moi" })).status(403)) }
            if !b.yes("blend") { return Err(js(json!({ "error": "eux", "name": b["name"] })).status(403)) }
            Ok(js(json!({ "me": etat::summary(&mut c, &pid), "them": etat::summary(&mut c, other) })))
        }
        (_, ["api", "profiles", rest @ ..]) => profiles(q, rest),

        // ---- câble USB
        ("POST", ["api", "usb", "send"]) => { local()?; Ok(js(services::usb_start(q.json().list("tracks").iter().filter(|t| sources::valid(t.s("id"))).take(3000).cloned().collect()))) }
        ("GET", ["api", "usb", "status"]) => Ok(js(services::usb_status())),
        ("POST", ["api", "usb", "stop"]) => { local()?; services::usb_stop(); ok() }
        ("POST", ["api", "usb", "seen"]) => { services::usb_seen(); ok() }
        ("POST", ["api", "phone", "have"]) => Ok(js(json!({ "ok": true, "n": services::phone_has(q.json().list("ids")) }))),

        // ---- versions, sauvegardes, ce PC
        ("GET", ["api", "app", "latest"]) => Ok(js(apk())),
        ("GET", ["api", "app", "apk"]) => { let f = crate::dir().join("android").join("Aura.apk"); Ok(file(q, &f, "application/vnd.android.package-archive")?.with("content-disposition", "attachment; filename=Nightloop.apk")) }
        ("GET", ["api", "app", "status"]) => Ok(js(phones(q))),
        ("GET", ["api", "update"]) => { local()?; Ok(js(services::update_check(q.arg("force") == "1", q.arg("beta") == "1").unwrap_or_else(|e| json!({ "available": false, "mine": services::mine(), "error": e })))) }
        ("POST", ["api", "update", "install"]) => {
            own()?;
            static BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
            if BUSY.swap(true, SeqCst) { return Err(js(json!({ "error": "mise à jour déjà en cours" })).status(409)) }
            match services::update_install(q.arg("beta") == "1") {
                Ok(code) => { services::restart(); Ok(js(json!({ "ok": true, "code": code }))) }
                Err(e) => { BUSY.store(false, SeqCst); Err(js(json!({ "error": e })).status(502)) }
            }
        }
        ("GET", ["api", "ytdlp"]) => Ok(js(media::tool_status())),
        ("POST", ["api", "ytdlp", "restart"]) => { own()?; services::restart(); ok() }
        ("GET", ["api", "backups"]) => { local()?; Ok(js(services::backups().into())) }
        ("POST", ["api", "backups", "now"]) => { own()?; services::backup(&format!("-{}", clock(now()))).map(|n| js(json!({ "ok": true, "name": n }))).map_err(|e| js(json!({ "error": e })).status(500)) }
        ("POST", ["api", "backups", "restore"]) => { own()?; let n = { let _c = core(); services::restore(q.json().s("name")) }.map_err(|e| js(json!({ "error": e })).status(400))?; services::restart(); Ok(js(json!({ "ok": true, "files": n }))) }
        ("GET", ["api", "errlog"]) => { local()?; Ok(js(services::errlog())) }
        ("GET", ["api", "device"]) => { local()?; Ok(js(services::device())) }
        ("GET" | "POST", ["api", "memoire"]) => {
            own()?;
            let f = data().join("memoire.json");
            if q.method == "GET" { return Ok(js(load(&f, json!({})))) }
            let mut d: Value = serde_json::from_slice(&q.body).map_err(|_| abort(400))?;
            d.as_object_mut().ok_or(abort(400))?.retain(|k, v| v.is_string() && k.starts_with("aura"));
            save(&f, &d);
            ok()
        }
        ("POST", ["api", "quit"]) => { own()?; spawn(|| { sleep(0.4); crate::quit() }); ok() }
        _ => Err(abort(404)),
    }
}

fn jam_page(q: &Req, code: &str) -> R {
    let c = core();
    if !jam::on(&c) || !same(&code.to_uppercase(), c.jam.s("code")) { return Err(Resp::html(404, locked(q, "Cette Jam est terminée", "This Jam is over"))) }
    let (code, ua) = (c.jam.s("code"), q.header("user-agent"));
    if q.arg("web") != "1" && (ua.contains("Android") || ua.contains("Windows")) {      // appli installée : elle s'ouvre, sinon le navigateur prend le relais
        let host = format!("{}:{}", lan_ip(), PORT.load(SeqCst));
        let web = format!("http://{host}/jam/{code}?web=1");
        let path = format!("jam/{host}/{code}");
        let to = if ua.contains("Android") { format!("intent://{path}#Intent;scheme=aura;package=com.aura.app;S.browser_fallback_url={};end", quote(&web)) } else { format!("aura://{path}") };
        let name = re!(r#"[<>&"]"#).replace_all(&jam::host_name(&c), "").into_owned();
        let (t, sub, a, b) = if english(q) { (format!("{name}'s Jam"), "Join with your account in the Nightloop app,<br>or right here.", "Open in Nightloop", "Continue in the browser") } else { (format!("Jam de {name}"), "Rejoins avec ton compte dans l'appli Nightloop,<br>ou directement ici.", "Ouvrir dans Nightloop", "Continuer dans le navigateur") };
        return Ok(Resp::html(200, page(&t, &format!("<p>{sub}</p><a class=p href=\"{to}\">{a}</a><a href=\"{web}\">{b}</a><script>setTimeout(function(){{location.href=document.querySelector('a.p').href}},400);\
if(!/Android/.test(navigator.userAgent)){{var t=setTimeout(function(){{if(document.hasFocus())location.replace(\"{web}\")}},6000);addEventListener('blur',function(){{clearTimeout(t)}});addEventListener('click',function(){{clearTimeout(t)}})}}</script>"))))
    }
    Ok(redirect("/?jam=1").with("set-cookie", format!("aura_jam={code}; Max-Age=43200; Path=/; HttpOnly; SameSite=Lax")))
}

// ---------------------------------------------------------------- catalogue
fn split_title(title: &str, channel: &str) -> (String, String) {
    let t = re!(r"(?i)\s*[\(\[](official|officiel|clip|video|vidéo|audio|lyrics?|paroles|visualizer|visualiser|hd|hq|4k|music video|lyric video|audio officiel|clip officiel)[^\)\]]*[\)\]]").replace_all(title, "");
    let t = re!(r"\s*\|\s*.*$").replace(t.trim(), "").trim().to_string();
    if let Some(m) = re!(r"^(.+?)\s+[-–—]\s+(.+)$").captures(&t) { return (m[1].trim().into(), m[2].trim().into()) }
    let c = channel.replace(" - Topic", "").replace("VEVO", "").trim().to_string();
    (if c.is_empty() { "Artiste inconnu".into() } else { c }, t)
}
fn to_tracks(r: &Value) -> Vec<Value> {
    r.list("entries").iter().filter(|e| sources::is_yt(e.s("id")) && e.f("duration") <= 1200.).map(|e| {           // on écarte les mix d'1 h et les directs
        let ch = if e.yes("channel") { e.s("channel") } else { e.s("uploader") };
        let (artist, title) = split_title(e.s("title"), ch);
        json!({ "id": e["id"], "title": title, "artist": artist, "raw": e["title"], "channel": ch, "duration": e.f("duration") as i64, "thumb": format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", e.s("id")), "views": e.f("view_count") as i64 })
    }).collect()
}
fn search(q: &Req) -> R {
    let (s, n) = (q.arg("q").trim(), q.arg("n").parse::<usize>().unwrap_or(24).clamp(1, 40));
    if s.is_empty() { return Ok(js(json!([]))) }
    if q.arg("src") != "yt" { match ytmusic::search_songs(s, n) { Ok(r) if truthy(&r) => return Ok(js(r)), Ok(_) => {} Err(e) => log!("recherche : {e}") } }
    found(cached(format!("yt/{n}/{}", s.to_lowercase()), 1800, || Ok(to_tracks(&media::flat(&format!("ytsearch{n}:{s}"), &[])?).into())), "recherche")
}
fn radio(id: &str) -> R {
    media::check(id)?;
    if !sources::is_yt(id) { return Ok(js(json!([]))) }
    match ytmusic::radio(id) { Ok(r) if truthy(&r) => return Ok(js(r)), Ok(_) => {} Err(e) => log!("radio : {e}") }
    let mut l = media::flat(&format!("https://www.youtube.com/watch?v={id}&list=RD{id}"), &["--playlist-end", "30"]).map(|r| to_tracks(&r)).unwrap_or_default();
    l.retain(|t| t.s("id") != id);
    Ok(js(l.into()))
}
fn music(q: &Req, p: &[&str]) -> R {
    let s = q.arg("q").trim();
    match p {
        ["search"] => if s.is_empty() { Ok(js(json!({}))) } else { found(ytmusic::search_all(s), "recherche") },
        ["artist", id] => { is_id(id, 40)?; found(ytmusic::artist(id), "artiste") }
        ["artist", id, kind @ ("albums" | "singles")] => { is_id(id, 40)?; found(ytmusic::artist_albums(id, kind), "albums") }
        ["album", id] => { is_id(id, 60)?; found(ytmusic::album(id), "album") }
        ["playlist", id] => { is_id(id, 80)?; found(ytmusic::playlist(id), "playlist") }
        ["podcasts"] => Ok(js(sources::podcasts(if s.is_empty() { "podcast" } else { s }))),
        ["podcast", id] if re!(r"^it\d{3,15}$").is_match(id) => found(sources::rss(id), "podcast"),
        ["podcast", id] => { is_id(id, 80)?; found(ytmusic::podcast(id), "podcast") }
        _ => Err(abort(404)),
    }
}

// ---------------------------------------------------------------- profils
fn profile(c: &mut etat::Core, q: &Req) -> Result<String, Resp> { let p = c.who(q); if p.is_empty() { Err(js(json!({ "needProfile": true })).status(409)) } else { Ok(p) } }
fn me(c: &mut etat::Core, q: &Req) -> Resp {
    let pid = c.who(q);
    js(json!({ "device": dev_id(q), "profile": c.profile(&pid).map(|x| c.public(x)), "profiles": c.prof.list("profiles").iter().map(|x| c.public(x)).collect::<Vec<_>>(), "local": q.local() }))
}
fn pin(j: &Value) -> Value { let p = j.cut("pin", 8); if re!(r"^\d{4}$").is_match(p.trim()) { p.trim().into() } else { Value::Null } }
fn profiles(q: &Req, p: &[&str]) -> R {
    let j = q.json();
    let dev = dev_id(q);
    let mut c = core();
    match (q.method.as_str(), p) {
        ("POST", []) => {
            let name = cut(j.s("name").trim(), 24);
            need(!name.is_empty() && !dev.is_empty(), 400)?;
            let id = format!("p{}", hex(4));
            let or = |k, n, d: &str| if j.yes(k) { j.cut(k, n) } else { d.to_string() };
            let x = json!({ "id": id, "name": name, "emoji": or("emoji", 4, "🎧"), "color": or("color", 9, "#8b5cf6"), "pin": pin(&j), "created": now() });
            c.prof["profiles"].as_array_mut().unwrap().push(x);
            c.link(&dev, &id, &j.cut("deviceName", 40), &j.cut("kind", 10));
            c.tell_devices();
            Ok(me(&mut c, q))
        }
        ("POST", ["leave"]) => { c.forget_device(&dev); c.tell_devices(); ok() }
        ("GET", ["devices"]) => {
            let pid = c.who(q);
            need(!pid.is_empty(), 403)?;
            Ok(js(c.prof["devices"].as_object().into_iter().flatten().filter(|(_, v)| v.s("profile") == pid).map(|(k, v)| json!({ "id": k, "name": v["name"], "kind": v["kind"], "online": c.profile_of(k) == pid, "me": *k == dev })).collect::<Vec<_>>().into()))
        }
        ("DELETE", ["devices", d]) => {
            let pid = c.who(q);
            need(!pid.is_empty() && c.device(d).s("profile") == pid, 403)?;
            c.forget_device(d);
            c.push(json!({ "type": "unlinked" }), To { only: Some(d), ..ALL });
            c.tell_devices();
            ok()
        }
        ("GET", ["join", id]) => {
            let r = c.joins.get_mut(*id).filter(|r| r.s("device") == dev).ok_or(abort(404))?;
            if r["state"] == "pending" && now() - r.f("t") > 180. { r["state"] = "expired".into(); }
            Ok(js(json!({ "state": r["state"] })))
        }
        ("POST", ["join", id, "answer"]) => {
            let pid = c.who(q);
            let r = c.joins.get_mut(*id).filter(|r| r.s("profile") == pid && r["state"] == "pending").ok_or(abort(404))?;
            let yes = j.yes("ok");
            r["state"] = if yes { "ok" } else { "denied" }.into();
            let r = r.clone();
            if yes { c.link(r.s("device"), &pid, r.s("name"), r.s("kind")); }
            c.push(json!({ "type": "join-done", "id": id, "ok": yes }), To { profile: &pid, ..ALL });
            ok()
        }
        ("PATCH", [pid]) => {
            need(c.who(q) == *pid, 403)?;
            let x = c.profile_mut(pid).ok_or(abort(403))?;
            if j.yes("name") { x["name"] = cut(j.s("name").trim(), 24).into(); }
            if j.yes("emoji") { x["emoji"] = j.cut("emoji", 4).into(); }
            if j.yes("color") { x["color"] = j.cut("color", 9).into(); }
            if j.as_object().unwrap().contains_key("pin") { x["pin"] = pin(&j); }
            c.save_prof();
            let x = c.public(c.profile(pid).unwrap());
            c.push(json!({ "type": "profile", "profile": x }), To { profile: pid, ..ALL });
            Ok(me(&mut c, q))
        }
        ("POST", [pid, "join"]) => {
            let x = c.profile(pid).filter(|_| !dev.is_empty()).cloned().ok_or(abort(404))?;
            let or = |k, n, d: &str| if j.yes(k) { j.cut(k, n) } else { d.to_string() };
            let (name, kind) = (or("deviceName", 40, "Appareil"), or("kind", 10, "pc"));
            if x.yes("pin") && !same(&j.cut("pin", 8), x.s("pin")) { return Err(js(json!({ "state": "badpin" })).status(403)) }
            let online = c.clients.iter().any(|(k, v)| v.profile == *pid && *k != dev);
            if x.yes("pin") || !online { c.link(&dev, pid, &name, &kind); return Ok(js(json!({ "state": "ok" }))) }        // code bon, ou personne pour confirmer
            let (id, code, n) = (hex(6), format!("{:04}", below(10000)), now());
            c.joins.retain(|_, r| n - r.f("t") < 900.);
            c.joins.insert(id.clone(), json!({ "profile": pid, "device": dev, "name": name, "kind": kind, "code": code, "state": "pending", "t": n }));
            c.push(json!({ "type": "join-request", "id": id, "code": code, "name": name, "kind": kind }), To { profile: pid, ..ALL });
            Ok(js(json!({ "state": "pending", "id": id, "code": code })))
        }
        _ => Err(abort(404)),
    }
}
/// Envoie un titre, une playlist ou un album dans la boîte « Reçus » d'un autre profil.
fn share(q: &Req) -> R {
    let j = q.json();
    need(q.body.len() <= 2 << 20, 413)?;
    let mut c = core();
    let pid = c.who(q);
    let (src, to) = (c.profile(&pid).cloned().ok_or(abort(400))?, j.s("to"));
    need(c.profile(to).is_some() && to != pid && ["track", "playlist", "album", "artist"].contains(&j.s("kind")), 400)?;
    let mut l = c.lib(to)["data"].list("inbox").to_vec();
    l.insert(0, json!({ "id": hex(6), "from": src["name"], "emoji": if src.yes("emoji") { src.s("emoji") } else { "🎧" }, "kind": j["kind"], "item": j["item"], "note": j.cut("note", 200), "at": (now() * 1000.).floor() }));
    l.truncate(100);
    let rev = c.lib_set(to, "inbox", l.clone().into(), (now() * 1000.).floor());
    c.push(json!({ "type": "lib", "key": "inbox", "value": l, "rev": rev, "from": null, "fromName": src["name"] }), To { profile: to, ..ALL });
    c.push(json!({ "type": "shared", "from": src["name"], "emoji": src["emoji"], "kind": j["kind"], "item": j["item"] }), To { profile: to, ..ALL });
    ok()
}

// ---------------------------------------------------------------- appli du téléphone
fn apk() -> Value {
    let (code, f) = (services::mine(), crate::dir().join("android").join("Aura.apk"));
    match f.metadata() { Ok(m) if code > 0 => json!({ "code": code, "name": services::vname(code), "size": m.len() }), _ => Value::Null }
}
/// Téléphones de mon profil dont l'appli est plus ancienne que celle du PC.
fn phones(q: &Req) -> Value {
    let mut c = core();
    let (pid, latest) = (c.who(q), apk());
    let none = json!({ "latest": latest, "outdated": [] });
    if pid.is_empty() || latest.is_null() { return none }
    let mut best: indexmap::IndexMap<String, (String, Value)> = Default::default();          // un même téléphone peut avoir laissé d'anciennes fiches : la plus récente par nom
    for (k, v) in c.prof["devices"].as_object().into_iter().flatten().filter(|(_, v)| v.s("profile") == pid && v.yes("appv")) {
        let n = v.s("name").trim().to_lowercase();
        if best.get(&n).is_none_or(|b| v.f("appv") > b.1.f("appv")) { best.insert(n, (k.clone(), v.clone())); }
    }
    let top = latest.f("code");
    if best.len() > 1 && best.values().any(|b| b.1.f("appv") >= top) { return none }          // le téléphone est déjà à jour (le reste : d'anciennes installations)
    json!({ "latest": latest, "outdated": best.values().filter(|b| b.1.f("appv") < top).map(|(k, v)| json!({ "id": k, "name": v["name"], "appv": v["appv"] })).collect::<Vec<_>>() })
}
