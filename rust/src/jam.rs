//! Jam : écouter entre amis. File commune, votes, sondages, jeux, discussion et récap de fin.
//! Les jeux tournent sur l'appareil qui les lance (il connaît les réponses) ; ici on ne fait que transmettre.
use crate::etat::*;
use crate::http::*;
use crate::outils::*;
use crate::{PORT, re, routes, sources};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Mutex;

/// Une Jam arrêtée (et les valeurs de départ d'une nouvelle).
pub fn empty() -> Value {
    json!({ "code": null, "host": null, "guests": {}, "control": true, "started": 0, "profile": null, "chat": [], "votes": {}, "tracks": {}, "played": [], "pwd": "", "card": null,
        "sort": false, "limit": 0, "skip": { "id": null, "by": [] }, "poll": null, "game": null, "gamehost": null, "names": {}, "reacts": {}, "msgs": {}, "wins": {}, "nplayed": 0 })
}
pub fn on(c: &Core) -> bool { c.jam.yes("code") }
/// La Jam suit l'appareil qui joue (sinon celui qui l'a lancée).
pub fn host(c: &Core) -> String { c.active.get(c.jam.s("profile")).filter(|a| c.clients.contains_key(*a)).cloned().unwrap_or_else(|| c.jam.s("host").into()) }
pub fn host_name(c: &Core) -> String { c.profile(c.jam.s("profile")).map(|p| p.s("name")).filter(|n| !n.is_empty()).unwrap_or("Hôte").into() }
fn state(c: &Core) -> Value { c.client(&host(c)).map(|x| x.state.clone()).unwrap_or_default() }
fn guests(c: &Core) -> usize { c.jam["guests"].as_object().map_or(0, |g| g.len()) }
fn is_guest(c: &Core, gid: &str) -> bool { !gid.is_empty() && c.jam["guests"][gid].is_object() }
fn votes_of<'a>(c: &'a Core, id: &str) -> impl Iterator<Item = i64> + 'a { c.jam["votes"][id].as_object().into_iter().flatten().filter_map(|v| v.1.as_i64()) }

/// Carte de joueur (niveau, victoires…) envoyée par un participant : on ne garde que le prévu.
fn card(c: &Value) -> Value {
    if !c.is_object() { return Value::Null }
    let n = |k: &str| c[k].as_f64().unwrap_or(0.).clamp(0., 1e8) as i64;
    let t = |r: &regex::Regex, k: &str, m| cut(&r.replace_all(c.s(k), ""), m);
    json!({ "lvl": n("lvl"), "xp": n("xp"), "wins": n("wins"), "games": n("games"), "ach": n("ach"), "sec": n("sec"),
        "title": t(re!(r#"[<>"&]"#), "title", 30), "frame": t(re!(r"[^a-z]"), "frame", 12), "pid": t(re!(r"[^\w-]"), "pid", 40) })
}

/// Classement des DJ : somme des votes reçus par les sons que chacun a ajoutés.
fn board(c: &Core) -> Vec<Value> {
    let hn = host_name(c);
    let mut b: Vec<Value> = vec![];
    for (id, m) in c.jam["tracks"].as_object().into_iter().flatten() {
        let v: Vec<i64> = votes_of(c, id).collect();
        if v.is_empty() && !m.yes("added") { continue }
        let name = if m.yes("by") { m.s("by") } else { &hn };
        let i = b.iter().position(|e| e.s("name") == name).unwrap_or_else(|| { b.push(json!({ "name": name, "emoji": if m.yes("emoji") { m.s("emoji") } else { "👑" }, "score": 0, "up": 0, "down": 0, "adds": 0 })); b.len() - 1 });
        let mut plus = |k: &str, n: i64| b[i][k] = (b[i].f(k) as i64 + n).into();
        if m.yes("added") { plus("adds", 1) }
        for x in v { plus("score", x); plus(if x > 0 { "up" } else { "down" }, 1) }
    }
    b.sort_by_key(|e| [-e.f("score") as i64, -e.f("up") as i64, -e.f("adds") as i64]);
    b
}
fn skip_need(c: &Core) -> usize { let n = guests(c); if n == 0 { 1 } else { 2.max(n.div_ceil(2) + 1) } }
/// Votes « passer » encore valables : le titre n'a pas changé et la personne est toujours là.
fn skip_by(c: &Core) -> Vec<String> {
    let cur = state(c)["track"].s("id").to_string();
    if cur.is_empty() || c.jam["skip"]["id"] != cur { return vec![] }
    c.jam["skip"].list("by").iter().filter_map(|g| g.as_str()).filter(|g| *g == "host" || is_guest(c, g)).map(String::from).collect()
}
pub fn info(c: &Core) -> Value {
    if !on(c) { return Value::Null }
    let j = &c.jam;
    let h = host(c);
    let cl = c.client(&h);
    let played = j.list("played");
    let mut poll = j["poll"].clone();
    if poll.is_object() { poll["left"] = (poll.f("end") - now()).max(0.).into(); }
    json!({ "code": j["code"], "host": h, "hostName": host_name(c), "hostEmoji": "👑", "hostDevice": cl.map_or("", |x| &x.name), "hostOnline": cl.is_some(), "state": cl.map(|x| &x.state), "control": j["control"],
        "profile": j["profile"], "lock": j.yes("pwd"), "hostCard": j["card"],
        "guests": j["guests"].as_object().into_iter().flatten().map(|(k, v)| { let mut g = json!({ "id": k }); for (a, b) in v.as_object().into_iter().flatten() { g[a] = b.clone(); } g }).collect::<Vec<_>>(),
        "url": format!("http://{}:{}/jam/{}", lan_ip(), PORT.load(std::sync::atomic::Ordering::Relaxed), j.s("code")), "votes": j["votes"], "tracks": j["tracks"], "played": played[played.len().saturating_sub(12)..], "board": board(c),
        "sort": j["sort"], "limit": j["limit"], "skip": { "by": skip_by(c), "need": skip_need(c) }, "poll": poll })
}
/// L'appareil hôte joue un nouveau son : il entre dans l'historique de la Jam.
pub fn heard(c: &mut Core, dev: &str, st: &Value) {
    let t = &st["track"];
    if dev != host(c) || !truthy(t) || st.yes("paused") || c.jam.list("played").last().is_some_and(|p| p["id"] == t["id"]) { return }
    let mut x = json!({});
    for k in ["id", "title", "artist", "thumb", "by"] { x[k] = t[k].clone(); }
    let p = c.jam["played"].as_array_mut().unwrap();
    p.push(x);
    if p.len() > 30 { p.remove(0); }
    bump(&mut c.jam, "nplayed");
}
fn bump(v: &mut Value, k: &str) { v[k] = (v.f(k) as i64 + 1).into() }

/// Fiche d'un son de la Jam, créée au premier besoin. `None` si le son n'a pas d'identifiant.
fn meta(c: &mut Core, t: &Value, by: Option<&Value>) -> Option<String> {
    let id = cut(t.s("id"), 900);
    if id.is_empty() { return None }
    let m = &mut c.jam["tracks"][&id];
    if !m.is_object() {
        *m = json!({ "id": id, "title": t.cut("title", 120), "artist": t.cut("artist", 120), "thumb": t.cut("thumb", 500), "by": by.map(|g| &g["name"]), "emoji": by.map(|g| &g["emoji"]), "added": by.is_some(), "at": now() });
        let all = c.jam["tracks"].as_object().unwrap();
        if all.len() > 400 {                                               // on garde la Jam légère
            let mut old: Vec<(f64, String)> = all.iter().map(|(k, m)| (m.f("at"), k.clone())).collect();
            old.sort_by(|a, b| a.0.total_cmp(&b.0));
            for (_, k) in old.iter().take(50) { if c.jam["votes"][k].is_null() { c.jam["tracks"].as_object_mut().unwrap().shift_remove(k); } }
        }
    } else if let Some(g) = by && !m.yes("added") { m["by"] = g["name"].clone(); m["emoji"] = g["emoji"].clone(); m["added"] = true.into(); }
    Some(id)
}
fn valid_track(t: &Value) -> bool { sources::valid(t.s("id")) }
fn over_limit(c: &Core, gid: &str) -> bool {
    let lim = c.jam.f("limit") as usize;
    let st = state(c);
    let up: Vec<&str> = st.list("up").iter().map(|t| t.s("id")).collect();
    lim > 0 && c.jam["tracks"].as_object().into_iter().flatten().filter(|(id, m)| m.s("gid") == gid && m.yes("added") && (up.contains(&id.as_str()) || now() - m.f("addedAt") < 6.)).count() >= lim
}
fn recap(c: &Core) -> Value {
    let j = &c.jam;
    let mut tops: Vec<Value> = j["votes"].as_object().into_iter().flatten().filter_map(|(id, _)| {
        let (s, m) = (votes_of(c, id).sum::<i64>(), &j["tracks"][id]);
        (m.is_object() && s > 0).then(|| json!({ "title": m["title"], "artist": m["artist"], "by": m["by"], "score": s }))
    }).collect();
    tops.sort_by_key(|t| -t.f("score") as i64);
    tops.truncate(5);
    let best = |k: &str| j[k].as_object().into_iter().flatten().rev().max_by_key(|x| num(x.1) as i64).map(|(n, v)| json!([n, v]));
    let mut b = board(c);
    b.truncate(3);
    json!({ "host": host_name(c), "minutes": ((now() - j.f("started")) / 60.).round().max(1.) as i64, "played": j["nplayed"], "people": j["names"].as_object().map_or(0, |n| n.len()) + 1, "board": b, "tops": tops,
        "react": best("reacts"), "talk": best("msgs"), "gamer": best("wins") })
}
fn close_poll(c: &mut Core, pid: &str) {
    let p = c.jam["poll"].clone();
    if p.s("id") != pid || p.yes("done") { return }
    let opts = p.list("options");
    let n: Vec<usize> = (0..opts.len()).map(|i| p["votes"].as_object().into_iter().flatten().filter(|v| v.1.as_u64() == Some(i as u64)).count()).collect();
    let top = n.iter().copied().max().unwrap_or(0);
    let best: Vec<usize> = (0..n.len()).filter(|i| n[*i] == top).collect();
    c.jam["poll"]["done"] = true.into();
    if top > 0 {
        let w = best[below(best.len())];
        c.jam["poll"]["winner"] = w.into();
        let o = &opts[w];
        c.push(json!({ "type": "jam-event", "kind": "poll", "text": o["t"], "q": p["q"] }), ALL);
        if o.yes("track") { c.push(json!({ "type": "cmd", "cmd": "jam-front", "data": { "track": o["track"] }, "from": null, "fromName": "Le sondage" }), To { only: Some(&host(c)), ..ALL }); }
    }
    c.tell_jam();
}
/// Ce que les autres Nightloop du réseau voient de la Jam d'ici.
pub fn near(c: &Core) -> Value { if on(c) { json!({ "name": host_name(c), "n": guests(c) + 1, "lock": c.jam.yes("pwd") }) } else { Value::Null } }

/// Celui qui parle : un invité inscrit, l'hôte, ou un ami pas encore inscrit.
fn speaker(q: &Req) -> Result<(Value, Value), Resp> {
    let (j, adm) = (q.json(), admin(q));
    let c = core();
    need(on(&c), 404)?;
    let g = &c.jam["guests"][j.s("gid")];
    let g = if g.is_object() { g.clone() } else if adm { json!({ "name": host_name(&c), "emoji": "👑", "host": true }) } else { json!({ "name": "Un ami", "emoji": "🎧" }) };
    Ok((j, g))
}
/// Identifiant du participant (« host » pour les appareils de l'hôte).
fn gid(q: &Req, c: &Core, j: &Value, adm: bool) -> Result<String, Resp> {
    let g = j.cut("gid", 64);
    let _ = q;
    if is_guest(c, &g) { return Ok(g) }
    need(!g.is_empty() && adm, 403)?;
    Ok("host".into())
}
fn fresh_info(q: &Req) -> Value {
    let adm = admin(q);
    let c = core();
    let mut i = info(&c);
    if i.is_object() {
        let chat = c.jam.list("chat");
        i["chat"] = chat[chat.len().saturating_sub(80)..].into();
        i["game"] = if c.jam.yes("game") && c.clients.contains_key(c.jam.s("gamehost")) { json!({ "game": c.jam["game"], "host": c.jam["gamehost"] }) } else { Value::Null };
        if adm { i["svg"] = routes::qr(i.s("url")).into(); }
    }
    i
}

static TRIES: Mutex<Option<HashMap<IpAddr, Vec<f64>>>> = Mutex::new(None);

pub fn route(q: &Req, what: &str) -> Option<R> {
    let post = q.method == "POST";
    Some(match (post, what) {
        (false, "") => Ok(js(fresh_info(q))),
        (false, "near") => search(q),
        (true, "open") => open(q),
        (true, "enter") => enter(q),
        (true, "start") => start(q),
        (true, "stop") => stop(q),
        (true, "settings") => settings(q),
        (true, w) => return act(q, w),
        _ => return None,
    })
}

fn open(q: &Req) -> R {
    let u = q.json().cut("url", 80);
    need(q.local() && re!(r"^http://[\d.]{7,15}:\d{2,5}/jam/[A-Z0-9]{6}$").is_match(&u), 403)?;
    hand_link(json!({ "type": "jam-link", "url": u }));
    ok()
}
/// Donne un lien à la fenêtre de ce PC, ou le garde pour son ouverture.
pub fn hand_link(m: Value) {
    let mut c = core();
    if c.clients.values().any(|x| x.local) { c.push(m, To { local: true, ..ALL }) } else { c.link = Some((now(), m)) }
}

/// Une autre appli Nightloop veut rejoindre : Jam publique, mot de passe, ou code (lien / QR).
fn enter(q: &Req) -> R {
    let c = core();
    need(on(&c), 404)?;
    let (j, n) = (q.json(), now());
    let mut t = lock(&TRIES);
    let t = t.get_or_insert_default();
    if t.len() > 500 { t.clear(); }
    let bad = t.entry(q.ip).or_default();
    bad.retain(|x| n - x < 60.);
    if bad.len() >= 6 { return Err(js(json!({ "error": "wait" })).status(429)) }
    let (code, pwd, want) = (j.cut("code", 20).to_uppercase(), j.cut("pwd", 60), c.jam.s("pwd"));
    if if code.is_empty() { want.is_empty() || same(&pwd, want) } else { same(&code, c.jam.s("code")) } { return Ok(js(json!({ "key": c.jam["code"], "name": host_name(&c) }))) }
    if !code.is_empty() || !pwd.is_empty() { bad.push(n); }
    Err(js(json!({ "error": if code.is_empty() { "pwd" } else { "code" } })).status(403))
}

/// Jams ouvertes sur le réseau.
fn search(q: &Req) -> R {
    need(admin(q), 403)?;
    let ip = lan_ip();
    let port = PORT.load(std::sync::atomic::Ordering::Relaxed).to_string();
    let mut out: Vec<Value> = vec![];
    { let c = core(); if on(&c) { out.push(json!({ "host": ip, "port": port, "jam": near(&c) })); } }
    if let Ok(s) = std::net::UdpSocket::bind("0.0.0.0:0") {
        let _ = s.set_broadcast(true);
        let _ = s.set_read_timeout(Some(std::time::Duration::from_millis(300)));
        for t in ["255.255.255.255".to_string(), format!("{}.255", ip.rsplit_once('.').map_or("", |x| x.0))] { let _ = s.send_to(b"AURA?", (t.as_str(), 5174)); }
        let end = now() + 1.4;
        let mut b = [0u8; 1024];
        while now() < end {
            let Ok((n, a)) = s.recv_from(&mut b) else { continue };
            let Ok(r) = serde_json::from_slice::<Value>(&b[..n]) else { continue };
            let (h, p) = (a.ip().to_string(), num(&r["port"]).to_string());
            if r["jam"].is_object() && !out.iter().any(|o| o.s("host") == h && o.s("port") == p) { out.push(json!({ "host": h, "port": p, "jam": r["jam"] })); }
        }
    }
    Ok(js(out.into()))
}

fn start(q: &Req) -> R {
    need(admin(q), 403)?;
    let j = q.json();
    {
        let mut c = core();
        let dev = j.cut("device", 64);
        let mut p = c.profile_of(&dev).to_string();
        if p.is_empty() { p = c.who(q); }
        if on(&c) && c.jam.yes("profile") && c.jam.s("profile") != p { return Err(js(json!({ "error": "busy", "name": host_name(&c) })).status(409)) }      // un autre profil de ce PC a déjà sa Jam
        if !on(&c) {
            c.jam = empty();
            c.jam["code"] = (0..6).map(|_| b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[below(32)] as char).collect::<String>().into();
            c.jam["started"] = now().into();
            c.jam["pwd"] = cut(j.s("pwd").trim(), 30).into();
        }
        c.jam["card"] = card(&j["card"]);
        c.jam["host"] = dev.into();
        c.jam["profile"] = if p.is_empty() { Value::Null } else { p.into() };
        c.tell_jam();
    }
    Ok(js(fresh_info(q)))
}
fn stop(q: &Req) -> R {
    need(admin(q), 403)?;
    let mut c = core();
    if on(&c) { c.push(json!({ "type": "jam-recap", "recap": recap(&c) }), ALL); }
    c.jam = empty();
    c.push(json!({ "type": "jam", "jam": null }), ALL);
    ok()
}
fn settings(q: &Req) -> R {
    need(admin(q), 403)?;
    let j = q.json();
    let has = |k: &str| j.as_object().unwrap().contains_key(k);
    let mut c = core();
    let on: Value = j.yes("control").into();
    if has("pwd") { c.jam["pwd"] = cut(j.s("pwd").trim(), 30).into(); }                    // Jam privée (mot de passe) ou publique
    else if has("card") { c.jam["card"] = card(&j["card"]); }
    else if has("sort") { c.jam["sort"] = j.yes("sort").into(); }                           // file triée par les votes
    else if has("limit") { c.jam["limit"] = (j.f("limit").clamp(0., 10.) as i64).into(); }  // sons en attente par personne (0 = illimité)
    else if j.yes("gid") { if is_guest(&c, j.s("gid")) { c.jam["guests"][j.s("gid")]["control"] = on; } }
    else { c.jam["control"] = on.clone(); for g in c.jam["guests"].as_object_mut().unwrap().values_mut() { g["control"] = on.clone(); } }
    c.tell_jam();
    ok()
}

/// Les actions des participants.
fn act(q: &Req, what: &str) -> Option<R> {
    if !["join", "add", "cmd", "chat", "vote", "react", "skip", "note", "poll", "poll/vote", "game", "game/answer"].contains(&what) { return None }
    Some((|| {
        let (j, g) = speaker(q)?;
        let adm = admin(q);
        let id = j.cut("gid", 64);
        let mut c = core();
        let h = host(&c);
        let to_host = To { only: Some(&h), ..ALL };
        match what {
            "join" => {
                if !id.is_empty() {
                    let ctl = c.jam["guests"][&id]["control"].as_bool().unwrap_or(c.jam.yes("control"));
                    let (n, e) = (cut(j.s("name").trim(), 24), j.cut("emoji", 4));
                    let g = json!({ "name": if n.is_empty() { "Un ami" } else { &n }, "emoji": if e.is_empty() { "🎧" } else { &e }, "control": ctl, "card": card(&j["card"]) });
                    c.jam["names"][&id] = g["name"].clone();
                    c.jam["guests"][&id] = g.clone();
                    c.push(json!({ "type": "jam-event", "kind": "join", "by": g }), ALL);
                    c.tell_jam();
                }
                return Ok(js(info(&c)))
            }
            "add" => {
                let mut t = j["track"].clone();
                need(valid_track(&t), 400)?;
                let known = is_guest(&c, &id);
                if known && over_limit(&c, &id) { return Err(js(json!({ "error": "limit", "limit": c.jam["limit"] })).status(429)) }
                t["by"] = g["name"].clone();
                let k = meta(&mut c, &t, Some(&g)).ok_or(abort(400))?;
                let m = &mut c.jam["tracks"][&k];
                if known && !m.yes("gid") && m["by"] == g["name"] { m["gid"] = id.as_str().into(); }
                m["addedAt"] = now().into();
                c.tell_jam();
                c.push(json!({ "type": "cmd", "cmd": "queue", "data": { "track": t, "front": false, "jam": true }, "from": id, "fromName": g["name"] }), to_host);
                c.push(json!({ "type": "jam-event", "kind": "add", "by": g, "track": t }), To { not: &h, ..ALL });
            }
            "cmd" => {
                let can = adm || c.jam["guests"][&id]["control"].as_bool().unwrap_or(c.jam.yes("control"));
                need(can && ["toggle", "next", "prev", "seek"].contains(&j.s("cmd")), 403)?;
                c.push(json!({ "type": "cmd", "cmd": j["cmd"], "data": j["data"], "from": id, "fromName": g["name"] }), to_host);
            }
            "chat" => {
                let text = cut(j.s("text").trim(), 300);
                need(!text.is_empty(), 400)?;
                let m = json!({ "id": hex(4), "gid": id, "name": g["name"], "emoji": if g.yes("emoji") { g.s("emoji") } else { "🎧" }, "host": g.yes("host"), "text": text, "at": now() });
                let l = c.jam["chat"].as_array_mut().unwrap();
                l.push(m.clone());
                if l.len() > 150 { l.remove(0); }
                bump(&mut c.jam["msgs"], g.s("name"));
                c.push(json!({ "type": "jam-chat", "msg": m }), ALL);
            }
            "vote" => {
                let v = j.f("v") as i64;
                need(!id.is_empty() && (-1..=1).contains(&v), 400)?;
                let k = meta(&mut c, &j["track"], None).ok_or(abort(400))?;
                if !c.jam["votes"][&k].is_object() { c.jam["votes"][&k] = json!({}); }
                let l = c.jam["votes"][&k].as_object_mut().unwrap();
                if v == 0 { l.shift_remove(&id); } else { l.insert(id, v.into()); }
                c.tell_jam();
            }
            "react" => {
                bump(&mut c.jam["reacts"], g.s("name"));
                let e = j.cut("emoji", 4);
                c.push(json!({ "type": "react", "emoji": if e.is_empty() { "🔥" } else { &e }, "by": g }), ALL);
            }
            "skip" => {
                let id = gid(q, &c, &j, adm)?;
                let cur = state(&c)["track"].s("id").to_string();
                need(!cur.is_empty(), 409)?;
                let mut by = skip_by(&c);
                if by.contains(&id) { by.retain(|x| *x != id) } else { by.push(id) }
                if by.len() >= skip_need(&c) {
                    c.jam["skip"] = json!({ "id": null, "by": [] });
                    c.push(json!({ "type": "cmd", "cmd": "next", "data": {}, "from": null, "fromName": "La Jam" }), to_host);
                    c.push(json!({ "type": "jam-event", "kind": "skip" }), ALL);
                } else { c.jam["skip"] = json!({ "id": cur, "by": by }); }
                c.tell_jam();
            }
            "note" => {                                                    // dédicace attachée à un son qu'on a ajouté
                let id = gid(q, &c, &j, adm)?;
                let k = meta(&mut c, &j["track"], None).ok_or(abort(400))?;
                let m = &mut c.jam["tracks"][&k];
                need(if id == "host" { !m.yes("gid") } else { m["gid"] == id }, 403)?;          // chacun ne dédicace que ses propres sons
                let t = cut(j.s("text").trim(), 140);
                m["note"] = if t.is_empty() { Value::Null } else { t.into() };
                m["noteBy"] = g["name"].clone();
                c.tell_jam();
            }
            "poll" => {
                gid(q, &c, &j, adm)?;
                if c.jam["poll"].is_object() && !c.jam["poll"].yes("done") { return Err(js(json!({ "error": "Un sondage est déjà en cours" })).status(409)) }
                let mut opts = vec![];
                for o in j.list("options").iter().take(4) {
                    let t = &o["track"];
                    if truthy(t) { need(valid_track(t), 400)?; opts.push(json!({ "t": t.cut("title", 80), "s": t.cut("artist", 60), "track": pick(t, &["id", "title", "artist", "duration", "thumb", "channel", "sq", "by", "src"]) })); }
                    else if let Some(s) = o.as_str().map(str::trim).filter(|s| !s.is_empty()) { opts.push(json!({ "t": cut(s, 80) })); }
                }
                let text = cut(j.s("q").trim(), 120);
                need(!text.is_empty() && opts.len() >= 2, 400)?;
                let secs = if j.yes("secs") { j.f("secs").clamp(10., 120.) } else { 30. };
                let pid = hex(4);
                c.jam["poll"] = json!({ "id": pid, "q": text, "options": opts, "votes": {}, "by": g["name"], "secs": secs as i64, "end": now() + secs, "done": false, "winner": null });
                spawn(move || { sleep(secs); close_poll(&mut core(), &pid) });
                c.push(json!({ "type": "jam-event", "kind": "poll-new", "q": text, "by": g }), ALL);
                c.tell_jam();
            }
            "poll/vote" => {
                let id = gid(q, &c, &j, adm)?;
                let i = j["i"].as_i64().unwrap_or(-1);
                let p = &mut c.jam["poll"];
                need(p.is_object() && !p.yes("done") && i >= 0 && (i as usize) < p.list("options").len(), 409)?;
                p["votes"][&id] = i.into();
                let (n, pid) = (p["votes"].as_object().unwrap().len(), p.s("id").to_string());
                c.tell_jam();
                if n > guests(&c) { close_poll(&mut c, &pid); }
            }
            "game" => {
                need(adm, 403)?;
                let (g, dev) = (&j["game"], j.cut("device", 64));
                c.jam["game"] = g.clone();
                c.jam["gamehost"] = if truthy(g) { dev.as_str().into() } else { Value::Null };
                if g.s("phase") == "end" && g["scores"][0].yes("score") { bump(&mut c.jam["wins"], &g["scores"][0].cut("name", 24)); }
                c.push(json!({ "type": "jam-game", "game": g, "host": c.jam["gamehost"] }), To { not: &dev, ..ALL });
            }
            _ => {
                let id = gid(q, &c, &j, adm)?;
                let gh = c.jam.s("gamehost").to_string();
                need(!gh.is_empty() && id != "host", 409)?;
                c.push(json!({ "type": "jam-game-answer", "gid": id, "name": g["name"], "emoji": if g.yes("emoji") { g.s("emoji") } else { "🎧" }, "n": j["n"], "i": j["i"] }), To { only: Some(&gh), ..ALL });
            }
        }
        ok()
    })())
}
