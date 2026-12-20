//! Ce que partagent les appareils : profils, bibliothèques, appareils connectés, évènements envoyés aux pages.
use crate::http::*;
use crate::outils::*;
use crate::{discord, jam, re};
use indexmap::IndexMap;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};
use tokio::sync::mpsc::UnboundedSender;

/// Où vont les messages d'un appareil : une page ouverte, ou le fil qui s'occupe d'une télé.
pub enum Out { Page(UnboundedSender<String>), Tv(std::sync::mpsc::Sender<Value>) }
/// `profile` et `owner` (profil qui utilise la télé) valent "" quand il n'y en a pas.
pub struct Client { pub id: u64, pub out: Out, pub name: String, pub kind: String, pub state: Value, pub profile: String, pub owner: String, pub local: bool }

pub struct Core {
    pub cfg: Value, pub prof: Value, libs: HashMap<String, Value>, pub clients: IndexMap<String, Client>,
    /// profil -> appareil qui a la main sur la lecture
    pub active: HashMap<String, String>,
    pub jam: Value, pub joins: HashMap<String, Value>, pub pairs: HashMap<String, Value>,
    /// lien ouvert avant que la fenêtre soit prête
    pub link: Option<(f64, Value)>, next: u64,
}

pub fn core() -> MutexGuard<'static, Core> {
    static C: OnceLock<Mutex<Core>> = OnceLock::new();
    lock(C.get_or_init(|| Mutex::new(Core::open())))
}

/// À qui envoyer un message ("" ou faux : pas de filtre).
#[derive(Default, Clone, Copy)]
pub struct To<'a> { pub only: Option<&'a str>, pub not: &'a str, pub profile: &'a str, pub local: bool }
pub const ALL: To = To { only: None, not: "", profile: "", local: false };

fn lib_path(pid: &str) -> PathBuf { data().join("lib").join(format!("{pid}.json")) }
fn low(v: &Value, k: &str) -> String { v.s(k).trim().to_lowercase() }

impl Core {
    fn open() -> Core {
        let mut cfg = load(&data().join("config.json"), json!({}));
        if !cfg.yes("token") { cfg["token"] = token(24).into(); save(&data().join("config.json"), &cfg); }
        let mut prof = load(&data().join("profiles.json"), json!({}));
        if !prof["profiles"].is_array() { prof["profiles"] = json!([]); }
        if !prof["devices"].is_object() { prof["devices"] = json!({}); }
        if prof.list("profiles").is_empty() {                              // première fois : la bibliothèque existante devient le profil principal
            prof["profiles"] = json!([{ "id": "p1", "name": "Moi", "emoji": "🎧", "color": "#8b5cf6", "pin": null, "created": now() }]);
            let old = load(&data().join("library.json"), Value::Null);
            if truthy(&old) { save(&lib_path("p1"), &old); }
            save(&data().join("profiles.json"), &prof);
        }
        Core { cfg, prof, libs: HashMap::new(), clients: IndexMap::new(), active: HashMap::new(), jam: jam::empty(), joins: HashMap::new(), pairs: HashMap::new(), link: None, next: 0 }
    }
    pub fn token(&self) -> &str { self.cfg.s("token") }
    pub fn new_token(&mut self) { self.cfg["token"] = token(24).into(); save(&data().join("config.json"), &self.cfg); }

    // ---------------------------------------------------------------- bibliothèques
    pub fn lib(&mut self, pid: &str) -> &mut Value {
        let l = self.libs.entry(pid.into()).or_insert_with(|| load(&lib_path(pid), json!({ "rev": 0, "data": {} })));
        if !l["data"].is_object() { l["data"] = json!({}); }
        l
    }
    /// Change une partie de la bibliothèque et l'enregistre ; renvoie le nouveau numéro.
    pub fn lib_set(&mut self, pid: &str, key: &str, v: Value, ts: f64) -> i64 {
        let l = self.lib(pid);
        let rev = l.f("rev") as i64 + 1;
        l["data"][key] = v;
        l["ts"][key] = ts.into();
        l["rev"] = rev.into();
        save(&lib_path(pid), l);
        rev
    }

    // ---------------------------------------------------------------- profils et appareils
    pub fn save_prof(&self) { save(&data().join("profiles.json"), &self.prof) }
    pub fn profile(&self, pid: &str) -> Option<&Value> { self.prof.list("profiles").iter().find(|x| !pid.is_empty() && x.s("id") == pid) }
    pub fn profile_mut(&mut self, pid: &str) -> Option<&mut Value> { self.prof["profiles"].as_array_mut()?.iter_mut().find(|x| !pid.is_empty() && x.s("id") == pid) }
    pub fn device(&self, dev: &str) -> &Value { &self.prof["devices"][dev] }
    pub fn forget_device(&mut self, dev: &str) { if let Some(o) = self.prof["devices"].as_object_mut() { o.shift_remove(dev); } self.save_prof(); if let Some(c) = self.clients.get_mut(dev) { c.profile.clear(); } }
    /// Un même appareil réinstallé laissait de vieilles fiches : on retire celles du même profil, même nom et même type, non connectées.
    fn prune(&mut self, dev: &str) -> bool {
        let me = self.device(dev).clone();
        if !me.is_object() { return false }
        let gone: Vec<String> = self.prof["devices"].as_object().unwrap().iter()
            .filter(|(k, v)| *k != dev && !self.clients.contains_key(*k) && low(v, "name") == low(&me, "name") && v["kind"] == me["kind"] && v["profile"] == me["profile"]).map(|x| x.0.clone()).collect();
        for k in &gone { self.prof["devices"].as_object_mut().unwrap().shift_remove(k); }
        !gone.is_empty()
    }
    pub fn link(&mut self, dev: &str, pid: &str, name: &str, kind: &str) {
        let old = self.device(dev).clone();
        let or = |a: &str, k: &str, d: &str| if !a.is_empty() { a.to_string() } else if old.yes(k) { old.s(k).into() } else { d.into() };
        self.prof["devices"][dev] = json!({ "profile": pid, "name": or(name, "name", "Appareil"), "kind": or(kind, "kind", "pc"), "linked": now() });
        self.prune(dev);
        self.save_prof();
        if let Some(c) = self.clients.get_mut(dev) { c.profile = pid.into(); }
    }
    /// Profil de l'appareil qui fait la demande ("" : aucun).
    pub fn who(&mut self, q: &Req) -> String {
        let dev = dev_id(q);
        let pid = self.device(&dev).s("profile").to_string();
        if self.profile(&pid).is_some() { return pid }
        if !dev.is_empty() && q.local() && self.prof.list("profiles").len() == 1 {          // le PC rejoint d'office l'unique profil
            let pid = self.prof["profiles"][0].s("id").to_string();
            self.link(&dev, &pid, "PC", "pc");
            return pid
        }
        String::new()
    }
    pub fn public(&self, x: &Value) -> Value {
        let id = x.s("id");
        json!({ "id": id, "name": x["name"], "emoji": if x.yes("emoji") { x.s("emoji") } else { "🎧" }, "color": if x.yes("color") { x.s("color") } else { "#8b5cf6" },
            "hasPin": x.yes("pin"), "online": self.clients.values().filter(|c| c.profile == id).count(), "blend": x.yes("blend") })
    }
    pub fn client(&self, dev: &str) -> Option<&Client> { self.clients.get(dev) }
    pub fn profile_of(&self, dev: &str) -> &str { self.clients.get(dev).map_or("", |c| &c.profile) }
    pub fn add_tv(&mut self, id: &str, name: &str, out: std::sync::mpsc::Sender<Value>) -> bool {
        if self.clients.contains_key(id) { return false }
        self.next += 1;
        self.clients.insert(id.into(), Client { id: self.next, out: Out::Tv(out), name: name.into(), kind: "tv".into(), state: Value::Null, profile: String::new(), owner: String::new(), local: false });
        true
    }

    // ---------------------------------------------------------------- messages
    pub fn push(&self, msg: Value, to: To) {
        let mut text = None;
        for (k, c) in &self.clients {
            if to.only.is_some_and(|o| o != k) || (!to.not.is_empty() && to.not == k) || (!to.profile.is_empty() && c.profile != to.profile) || (to.local && !c.local) { continue }
            match &c.out { Out::Page(tx) => { let _ = tx.send(text.get_or_insert_with(|| msg.to_string()).clone()); } Out::Tv(tx) => { let _ = tx.send(msg.clone()); } }
        }
    }
    fn devices(&self, pid: &str) -> Value {
        self.clients.iter().filter(|(_, c)| c.kind != "guest" && (c.profile == pid || c.kind == "tv" && (c.owner.is_empty() || c.owner == pid)))
            .map(|(k, c)| json!({ "id": k, "name": c.name, "kind": c.kind, "state": c.state })).collect::<Vec<_>>().into()
    }
    pub fn tell_devices(&mut self) {
        let c = &self.clients;
        self.active.retain(|_, d| c.contains_key(d));
        let mut pids: Vec<String> = self.clients.values().filter(|c| !c.profile.is_empty()).map(|c| c.profile.clone()).collect();
        pids.sort(); pids.dedup();
        for p in pids { self.push(json!({ "type": "devices", "devices": self.devices(&p), "active": self.active.get(&p) }), To { profile: &p, ..ALL }); }
    }
    /// Enregistre ce que joue un appareil et prévient les autres.
    pub fn set_state(&mut self, dev: &str, mut st: Value) {
        if truthy(&st) { st["_at"] = now().into(); } else { st = Value::Null; }
        let playing = st.yes("track") && !st.yes("paused");
        if let Some(c) = self.clients.get_mut(dev) {
            c.state = st.clone();
            let p = if c.profile.is_empty() { &c.owner } else { &c.profile };
            if playing && !p.is_empty() { self.active.insert(p.clone(), dev.into()); }
        }
        self.tell_devices();
        discord::poke();
        if jam::on(self) { jam::heard(self, dev, &st); self.tell_jam(); }
    }
    pub fn tell_jam(&self) { self.push(json!({ "type": "jam", "jam": jam::info(self) }), ALL) }
    /// L'appareil à piloter depuis Windows : la fenêtre de ce PC, de préférence celle qui joue.
    pub fn window(&self) -> Option<(&String, &Client)> {
        self.clients.iter().filter(|(_, c)| c.local && c.kind == "pc").max_by_key(|(k, c)| (c.state.yes("track"), self.active.values().any(|a| a == *k)))
    }
    /// Ce qu'écoute le propriétaire de ce PC, sur n'importe lequel de ses appareils. Jamais les sons d'un autre profil.
    pub fn presence(&self) -> Value {
        let mine: Vec<&Client> = self.clients.values().filter(|c| c.local && c.kind == "pc").collect();
        if mine.is_empty() { return Value::Null }
        let profs: Vec<&str> = mine.iter().map(|c| c.profile.as_str()).filter(|p| !p.is_empty()).collect();
        let best = self.clients.iter().filter(|(_, c)| if profs.is_empty() { c.local && c.kind == "pc" } else { profs.contains(&c.profile.as_str()) || (c.kind == "tv" && profs.contains(&c.owner.as_str())) })
            .filter(|(_, c)| c.state.yes("track") && !c.state.yes("paused"))
            .max_by(|a, b| { let k = |x: &(&String, &Client)| (profs.iter().any(|p| self.active.get(*p) == Some(x.0)) as u8 as f64) * 1e12 + x.1.state.f("_at"); k(a).total_cmp(&k(b)) });
        let Some((_, c)) = best else { return Value::Null };
        let mut st = c.state.clone();
        st["t"] = (st.f("t") + (now() - st.f("_at")).max(0.)).into();
        st
    }
}

pub fn dev_id(q: &Req) -> String {
    let c = q.cookie("aura_dev");
    cut(if !c.is_empty() { &c } else if !q.header("x-aura-device").is_empty() { q.header("x-aura-device") } else { q.arg("device") }, 64)
}
pub fn paired(q: &Req) -> bool {
    if q.query.contains_key("jk") { return false }
    let c = q.cookie("aura_token");
    let t = if c.is_empty() { q.header("x-aura-token").to_string() } else { c };
    same(&t, core().token())
}
pub fn admin(q: &Req) -> bool { q.local() || paired(q) }
pub fn guest(q: &Req) -> bool {
    let k = if q.arg("jk").is_empty() { q.cookie("aura_jam") } else { q.arg("jk").into() };
    let c = core();
    jam::on(&c) && same(&k, c.jam.s("code"))
}

/// Une page s'abonne aux évènements.
pub fn events(q: &Req) -> R {
    let mut dev = cut(q.arg("device"), 64);
    if dev.is_empty() { dev = dev_id(q); }
    if dev.is_empty() { dev = hex(6); }
    let is_guest = !admin(q);
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    let mut c = core();
    let pid = if is_guest { String::new() } else { c.who(q) };
    c.next += 1;
    let id = c.next;
    let state = c.clients.get(&dev).map(|o| o.state.clone()).unwrap_or_default();
    let name = cut(q.arg("name"), 40);
    let kind = if is_guest { "guest" } else if q.arg("kind").is_empty() { "pc" } else { q.arg("kind") };
    c.clients.insert(dev.clone(), Client { id, out: Out::Page(tx.clone()), name: if name.is_empty() { "Appareil".into() } else { name.clone() }, kind: cut(kind, 10), state, profile: pid.clone(), owner: String::new(), local: q.local() });
    if !pid.is_empty() && c.device(&dev).is_object() {
        let v = q.arg("appv").parse::<i64>().unwrap_or(0);
        let d = &mut c.prof["devices"][&dev];
        if !name.is_empty() { d["name"] = name.into(); }
        d["seen"] = now().into();
        let newer = v > 0 && d.f("appv") as i64 != v;
        if newer { d["appv"] = v.into(); }
        if c.prune(&dev) || newer { c.save_prof(); }
    }
    c.tell_devices();
    if jam::on(&c) { let _ = tx.send(json!({ "type": "jam", "jam": jam::info(&c) }).to_string()); }
    if q.local() && let Some((t, m)) = c.link.take() && now() - t < 90. { let _ = tx.send(m.to_string()); }
    drop(c);
    let end = move || {
        let mut c = core();
        if c.clients.get(&dev).is_none_or(|x| x.id != id) { return }               // la page s'est déjà reconnectée
        c.clients.shift_remove(&dev);
        if jam::on(&c) && (c.jam["guests"].as_object_mut().is_some_and(|g| is_guest && g.shift_remove(&dev).is_some()) || c.jam["host"] == dev) { c.tell_jam(); }
        c.tell_devices();
    };
    Ok(Resp { status: 200, headers: vec![("content-type", "text/event-stream; charset=utf-8".into()), ("cache-control", "no-cache".into()), ("x-accel-buffering", "no".into())], body: Body::Events(Events { rx, end: Some(Box::new(end)) }) })
}

// ---------------------------------------------------------------- Blend : une playlist qui mélange les goûts de deux profils
/// Ce qu'un profil écoute le plus (sons et artistes), sans rien d'autre de sa bibliothèque.
pub fn summary(c: &mut Core, pid: &str) -> Value {
    let d = c.lib(pid)["data"].clone();
    let mut meta: IndexMap<String, Value> = IndexMap::new();
    for t in d.list("liked").iter().chain(d.list("playlists").iter().flat_map(|p| p.list("tracks"))).chain(d.list("recents")) {
        if t.yes("id") && !t.yes("ep") && !meta.contains_key(t.s("id")) { meta.insert(t.s("id").into(), pick(t, &["id", "title", "artist", "artistId", "thumb", "sq", "dur", "album"])); }
    }
    let mut sc: IndexMap<String, f64> = IndexMap::new();
    let mut add = |id: &str, n: f64| if meta.contains_key(id) { *sc.entry(id.into()).or_default() += n };
    for (i, t) in d.list("liked").iter().take(400).enumerate() { add(t.s("id"), 3. + (2. - i as f64 / 100.).max(0.)); }     // les likés récents comptent un peu plus
    for (id, n) in d["plays"].as_object().into_iter().flatten() { add(id, num(n).min(40.) * 2.); }
    let mins = now() / 60.;
    for e in d.list("hist").iter().rev().take(3000) { if e.as_array().is_some_and(|a| a.len() > 4) { add(e[0].as_str().unwrap_or(""), if mins - num(&e[1]) < 86400. { 1.5 } else { 0.5 }); } }
    let mut tops: Vec<(String, f64)> = sc.into_iter().collect();
    tops.sort_by(|a, b| b.1.total_cmp(&a.1));
    let mut arts: IndexMap<String, f64> = IndexMap::new();
    for (id, n) in &tops {
        let a = re!(r"(?i)\s*(?:,|&|\sx\s|\sfeat\.?|\sft\.?|\set\s)\s*").split(meta[id].s("artist")).next().unwrap_or("").trim().to_string();
        if !a.is_empty() { *arts.entry(a).or_default() += n; }
    }
    let mut arts: Vec<_> = arts.into_iter().collect();
    arts.sort_by(|a, b| b.1.total_cmp(&a.1));
    let r1 = |x: f64| (x * 10.).round() / 10.;
    let p = c.profile(pid).cloned().unwrap_or_default();
    json!({ "profile": { "id": pid, "name": p["name"], "emoji": if p.yes("emoji") { p.s("emoji") } else { "🎧" }, "color": if p.yes("color") { p.s("color") } else { "#8b5cf6" } },
        "tracks": tops.iter().take(120).map(|(id, n)| { let mut m = meta[id].clone(); m["w"] = r1(*n).into(); m }).collect::<Vec<_>>(),
        "artists": arts.iter().take(40).map(|(a, n)| json!([a, r1(*n)])).collect::<Vec<_>>() })
}
