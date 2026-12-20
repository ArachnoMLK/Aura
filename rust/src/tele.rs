//! Télés et enceintes du réseau (DLNA), Chromecast et Google Home (Cast). Elles n'ont pas l'interface de Nightloop :
//! c'est ce PC qui tient la file d'attente, leur donne l'adresse du son à lire et surveille la fin du titre.
use crate::etat::{ALL, To, core};
use crate::http::*;
use crate::outils::*;
use crate::{PORT, media, sources, ytmusic};
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::net::{TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::Duration;

/// La télé ne sait pas s'appairer : adresse secrète, valable jusqu'à l'arrêt de Nightloop.
pub fn secret() -> &'static str { static T: OnceLock<String> = OnceLock::new(); T.get_or_init(|| token(12)) }
const AVT: &str = "urn:schemas-upnp-org:service:AVTransport:1";
const RC: &str = "urn:schemas-upnp-org:service:RenderingControl:1";
const FLAGS: &str = "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000";

fn hms(s: f64) -> String { let s = s.max(0.) as i64; format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60) }
fn secs(t: &str) -> f64 { re!(r"^(\d+):(\d+):(\d+)").captures(t).map_or(0., |m| (1..4).fold(0., |v, i| v * 60. + m[i].parse::<f64>().unwrap_or(0.))) }
fn esc(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#x27;") }

/// Ce que la recherche sur le réseau met à jour pendant que la télé joue.
#[derive(Clone)]
struct Place { seen: f64, host: String, port: u16, avt: String, rc: String }
type Shared = Arc<Mutex<Place>>;
fn known() -> &'static Mutex<HashMap<String, (Shared, Arc<AtomicBool>)>> { static K: OnceLock<Mutex<HashMap<String, (Shared, Arc<AtomicBool>)>>> = OnceLock::new(); K.get_or_init(Default::default) }

struct Tv {
    id: String, name: String, place: Shared, cast: Option<Cast>, rx: Receiver<Value>, wait: VecDeque<Value>, busy: Arc<AtomicBool>,
    track: Value, list: Vec<Value>, order: Vec<usize>, pos: i64, user: Vec<Value>, ctx: String, shuffle: bool, repeat: &'static str,
    paused: bool, t: f64, at: f64, dur: f64, vol: Option<f64>,
    /// position où démarrer le titre (rien à charger : None)
    load: Option<f64>, started: bool, loaded: bool, since: f64, sent: f64, want: f64,
}
fn tracks(v: &Value) -> Vec<Value> { v.as_array().into_iter().flatten().filter(|t| sources::valid(t.s("id"))).cloned().collect() }

impl Tv {
    fn new(id: &str, name: &str, place: Shared, cast: Option<Cast>, rx: Receiver<Value>, busy: Arc<AtomicBool>) -> Tv {
        Tv { id: id.into(), name: name.into(), place, cast, rx, wait: VecDeque::new(), busy, track: Value::Null, list: vec![], order: vec![], pos: 0, user: vec![], ctx: String::new(), shuffle: false, repeat: "off",
            paused: true, t: 0., at: 0., dur: 0., vol: None, load: None, started: false, loaded: false, since: 0., sent: 0., want: 0. }
    }
    fn reset(&mut self) {
        self.track = Value::Null; self.list.clear(); self.order.clear(); self.pos = 0; self.user.clear(); self.ctx.clear(); self.shuffle = false; self.repeat = "off";
        self.paused = true; self.t = 0.; self.at = 0.; self.dur = 0.; self.vol = None; self.load = None; self.started = false; self.loaded = false; self.since = 0.; self.sent = 0.;
    }
    fn on(&self) -> bool { truthy(&self.track) }
    fn owner(&self) -> String { core().client(&self.id).map(|c| c.owner.clone()).unwrap_or_default() }

    // ---- commandes UPnP
    fn soap(&self, svc: &str, action: &str, args: &[(&str, String)], secs: u64) -> Res<HashMap<String, String>> {
        let p = lock(&self.place).clone();
        let a: String = std::iter::once(("InstanceID", "0".to_string())).chain(args.iter().cloned()).map(|(k, v)| format!("<{k}>{}</{k}>", esc(&v))).collect();
        let body = format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body><u:{action} xmlns:u=\"{svc}\">{a}</u:{action}></s:Body></s:Envelope>");
        let r = agent(false).post(if svc == AVT { &p.avt } else { &p.rc }).config().timeout_global(Some(Duration::from_secs(secs))).build()
            .header("content-type", "text/xml; charset=\"utf-8\"").header("soapaction", format!("\"{svc}#{action}\"")).send(body.as_bytes()).map_err(|e| e.to_string())?;
        let x = String::from_utf8_lossy(&bytes(r, 1 << 20)?).into_owned();
        let d = roxmltree::Document::parse(x.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())?;
        Ok(d.descendants().filter(|n| n.is_element()).map(|n| (n.tag_name().name().to_string(), n.text().unwrap_or("").to_string())).collect())
    }
    fn quiet(&self, svc: &str, action: &str, args: &[(&str, String)]) { let _ = self.soap(svc, action, args, 6); }

    // ---- file d'attente
    fn up(&self) -> Vec<Value> { self.user.iter().cloned().chain(self.order.iter().skip((self.pos + 1).max(0) as usize).filter_map(|i| self.list.get(*i).cloned())).collect() }
    fn go(&mut self, t: Value, at: f64) {
        self.dur = t.f("duration"); self.track = t; self.load = Some(at); self.paused = false; self.t = at; self.at = 0.; self.started = false; self.loaded = false;
        self.report();
    }
    fn mix(&mut self) { let i = ((self.pos + 1).max(0) as usize).min(self.order.len()); if self.shuffle { shuffle(&mut self.order[i..]) } else { self.order[i..].sort() } }
    fn set_list(&mut self, l: Vec<Value>, i: usize) { self.order = (0..l.len()).collect(); self.list = l; self.pos = i as i64; if self.shuffle { self.mix() } }
    fn next(&mut self, auto: bool) {
        if auto && self.repeat == "one" && self.on() { return self.go(self.track.clone(), 0.) }
        if !self.user.is_empty() { let t = self.user.remove(0); return self.go(t, 0.) }
        if self.pos + 1 >= self.order.len() as i64 {
            if self.repeat == "all" && !self.order.is_empty() { self.pos = -1 }
            else if self.on() && sources::is_yt(self.track.s("id")) {       // fin de la file : des titres similaires
                let new: Vec<Value> = tracks(&ytmusic::radio(self.track.s("id")).unwrap_or_default()).into_iter().filter(|t| t["id"] != self.track["id"] && !self.list.iter().any(|x| x["id"] == t["id"])).collect();
                let n = self.list.len();
                self.order.extend(n..n + new.len());
                self.list.extend(new);
            }
        }
        if self.pos + 1 < self.order.len() as i64 {
            self.pos += 1;
            if let Some(t) = self.list.get(self.order[self.pos as usize]).cloned() { return self.go(t, 0.) }
        }
        self.stop()
    }
    fn prev(&mut self) {
        if self.now() > 5. || self.pos <= 0 { return self.seek(0.) }
        self.pos -= 1;
        if let Some(t) = self.order.get(self.pos as usize).and_then(|i| self.list.get(*i)).cloned() { self.go(t, 0.) }
    }
    fn now(&self) -> f64 { self.t + if self.at > 0. && !self.paused { now() - self.at } else { 0. } }
    fn seek(&mut self, t: f64) { self.t = t.max(0.); self.at = now(); if self.loaded { self.do_seek(self.t) } else if self.load.is_some() { self.load = Some(self.t) } }
    fn pause(&mut self) { self.t = self.now(); self.at = now(); self.paused = true; if self.loaded { self.do_pause() } }
    /// Arrête la télé et la rend disponible.
    fn stop(&mut self) {
        if self.loaded || self.started { self.do_stop() }
        self.reset();
        self.report();
        if let Some(c) = core().clients.get_mut(&self.id) { c.owner.clear(); }
    }
    fn handle(&mut self, m: &Value) {
        let (cmd, d) = (m.s("cmd"), &m["data"]);
        let t = d["track"].clone();
        let is = sources::valid(t.s("id"));
        match cmd {
            "play-session" if is => {
                self.ctx = d.cut("ctxName", 200);
                self.list = if d["list"].is_array() { d["list"].as_array().unwrap().clone() } else { vec![t.clone()] };
                self.order = if d["order"].is_array() { d.list("order").iter().filter_map(|x| x.as_u64()).map(|x| x as usize).collect() } else { vec![0] };
                self.pos = d.f("pos") as i64;
                self.user = tracks(&d["user"]);
                self.go(t, d.f("t"));
            }
            "play-list" => {
                let l = tracks(&d["list"]);
                if l.is_empty() { return }
                let i = (d.f("idx").max(0.) as usize).min(l.len() - 1);
                self.ctx = d.cut("ctxName", 200);
                let x = l[i].clone();
                self.set_list(l, i);
                self.go(x, 0.);
            }
            "radio" if is => { self.ctx = format!("Radio · {}", t.s("title")); self.user.clear(); self.set_list(vec![t.clone()], 0); self.go(t, 0.) }
            "queue" | "jam-front" if is => {
                if d.yes("now") { return self.go(t, 0.) }
                if cmd == "jam-front" || d.yes("front") { self.user.insert(0, t) } else { self.user.push(t) }
                if !self.on() { self.next(false) }
            }
            "queue-play" | "queue-remove" => {
                let (i, n) = (d["i"].as_i64().unwrap_or(-1), self.user.len() as i64);
                if i < 0 || i >= self.up().len() as i64 { return }
                let x = if i < n { self.user.remove(i as usize) } else {
                    let k = (self.pos + 1 + i - n) as usize;
                    if k >= self.order.len() { return }
                    let o = if cmd == "queue-remove" { self.order.remove(k) } else { self.pos = k as i64; self.order[k] };
                    self.list.get(o).cloned().unwrap_or_default()
                };
                if cmd == "queue-play" && truthy(&x) { self.go(x, 0.) }
            }
            _ if !self.on() => {}
            "toggle" => if !self.paused { self.pause() } else if self.loaded { self.paused = false; self.at = now(); self.do_play() } else { let t = self.t; self.go(self.track.clone(), t) },
            "next" => self.next(false),
            "prev" => self.prev(),
            "seek" => self.seek(d.f("t")),
            "volume" => { let v = d.f("v").clamp(0., 1.); self.vol = Some(v); self.do_vol(v) }
            "shuffle" => { self.shuffle = !self.shuffle; self.mix() }
            "repeat" => self.repeat = match self.repeat { "off" => "all", "all" => "one", _ => "off" },
            "transfer-to" => {
                let cut = |n: usize| n.min(300);
                let snap = json!({ "track": self.track, "list": self.list[..cut(self.list.len())], "order": self.order[..cut(self.order.len())], "pos": self.pos, "user": self.user, "ctxName": self.ctx, "ctxRoute": null, "t": self.now() });
                core().push(json!({ "type": "cmd", "cmd": "play-session", "data": snap, "from": self.id, "fromName": self.name }), To { only: Some(d.s("to")), ..ALL });
                self.stop()
            }
            _ => {}
        }
    }

    // ---- commandes envoyées à l'appareil
    fn do_play(&mut self) { match &self.cast { Some(c) => c.media("PLAY", json!({})), None => self.quiet(AVT, "Play", &[("Speed", "1".into())]) } }
    fn do_pause(&mut self) { match &self.cast { Some(c) => c.media("PAUSE", json!({})), None => self.quiet(AVT, "Pause", &[]) } }
    fn do_seek(&mut self, t: f64) { match &self.cast { Some(c) => c.media("SEEK", json!({ "currentTime": t })), None => self.quiet(AVT, "Seek", &[("Unit", "REL_TIME".into()), ("Target", hms(t))]) } }
    fn do_stop(&mut self) { match &mut self.cast { Some(c) => c.stop(), None => self.quiet(AVT, "Stop", &[]) } }
    fn do_vol(&mut self, v: f64) { match &self.cast { Some(c) => c.volume(v), None => self.quiet(RC, "SetVolume", &[("Channel", "Master".into()), ("DesiredVolume", ((v * 100.).round() as i64).to_string())]) } }

    /// Adresse du son (vue par l'appareil), son type et l'adresse de la pochette.
    fn address(&self) -> Res<(String, &'static str, String)> {
        let id = self.track.s("id");
        let (ext, kind) = if id.starts_with("rs_") && !sources::is_yt(id) { ("mp3".to_string(), "audio/mpeg") } else {
            let f = media::tv_file(id).ok_or("son introuvable")?;
            (f.extension().map_or(String::new(), |e| e.to_string_lossy().to_lowercase()), mime(&f))
        };
        let root = format!("http://{}:{}/tv/{}/", ip_for(&lock(&self.place).host), PORT.load(SeqCst), secret());
        let art = if self.track.yes("thumb") { format!("{root}art?u={}", quote(self.track.s("thumb"))) } else { String::new() };
        Ok((format!("{root}{id}.{ext}"), kind, art))
    }
    /// Donne à l'appareil l'adresse du titre, puis lance la lecture.
    fn start(&mut self) -> Res<()> {
        let at = self.load.take().unwrap_or(0.);
        let (url, kind, art) = self.address()?;
        while let Ok(m) = self.rx.try_recv() { self.wait.push_back(m) }
        if !self.wait.is_empty() { self.load = Some(at); return Ok(()) }             // une autre commande est arrivée pendant le chargement
        let (title, artist) = (self.track.s("title"), self.track.s("artist"));
        let mut playing = false;
        if let Some(c) = &mut self.cast {
            c.launch(&self.place)?;
            let mut meta = json!({ "metadataType": 3, "title": title, "artist": artist, "albumName": if self.track.yes("album") { self.track.s("album") } else { "Nightloop" } });
            if !art.is_empty() { meta["images"] = json!([{ "url": art }]); }
            let r = c.ask_media(json!({ "type": "LOAD", "autoplay": true, "currentTime": at, "sessionId": c.session, "media": { "contentId": url, "contentUrl": url, "contentType": kind, "streamType": "BUFFERED",
                "duration": if self.dur > 0. { json!(self.dur) } else { Value::Null }, "metadata": meta } }), 30)?;
            if r["type"] != "MEDIA_STATUS" { return Err(format!("son refusé : {}", r["type"])) }
            playing = r["status"][0]["playerState"] == "PLAYING";
            self.vol = c.level().or(self.vol);
        } else {
            let pic = if art.is_empty() { String::new() } else { format!("<upnp:albumArtURI>{}</upnp:albumArtURI>", esc(&art)) };
            let meta = format!("<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\"><item id=\"0\" parentID=\"-1\" restricted=\"1\">\
                <dc:title>{}</dc:title><dc:creator>{a}</dc:creator><upnp:artist>{a}</upnp:artist>{pic}<upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo=\"http-get:*:{kind}:{FLAGS}\" duration=\"{}\">{}</res></item></DIDL-Lite>", esc(title), hms(self.dur), esc(&url), a = esc(artist));
            self.quiet(AVT, "Stop", &[]);
            self.soap(AVT, "SetAVTransportURI", &[("CurrentURI", url), ("CurrentURIMetaData", meta)], 15)?;
            self.soap(AVT, "Play", &[("Speed", "1".into())], 15)?;
            if self.vol.is_none() { self.vol = Some(self.soap(RC, "GetVolume", &[("Channel", "Master".into())], 6).ok().and_then(|r| r.get("CurrentVolume")?.parse::<f64>().ok()).unwrap_or(20.) / 100.); }
        }
        self.loaded = true; self.started = playing; self.since = now(); self.t = at; self.at = if playing { now() } else { 0. };
        self.want = if at > 3. && self.cast.is_none() { at } else { 0. };
        if let Some(n) = self.up().first() { let id = n.s("id").to_string(); spawn(move || media::prefetch(&id)); }
        Ok(())
    }
    fn seen(&self) { lock(&self.place).seen = now() }
    fn playing(&mut self) { let changed = !self.started || self.paused; self.at = now(); self.started = true; self.paused = false; if changed || now() - self.sent > 5. { self.report() } }
    /// L'appareil s'est arrêté : titre fini (on enchaîne), ou arrêt à la télécommande (on garde la position).
    fn ended(&mut self, finished: bool) -> Res<()> {
        if self.started && !self.paused || finished && self.loaded {
            let end = self.now();
            self.loaded = false;
            if finished || (self.dur <= 0. && self.cast.is_none()) || (self.dur > 0. && end >= self.dur - 5.) { self.next(true) } else { self.t = end; self.paused = true; self.started = false; self.report() }
        } else if !self.started && now() - self.since > 25. { return Err("l'appareil n'a pas lancé le son".into()) }
        Ok(())
    }
    fn poll(&mut self) -> Res<()> {
        if let Some(c) = &mut self.cast {
            let r = c.ask_media(json!({ "type": "GET_STATUS" }), 6)?;
            let st = r["status"][0].clone();
            if let Some(v) = c.level() { self.vol = Some(v); }
            self.seen();
            match st.s("playerState") {
                "PLAYING" | "BUFFERING" => {
                    self.t = st.f("currentTime");
                    if st["media"].f("duration") > 0. { self.dur = st["media"].f("duration"); }
                    if st["playerState"] == "PLAYING" { self.playing() } else { self.at = if self.started { now() } else { 0. } }
                }
                "PAUSED" => if self.started && !self.paused { self.t = if st.yes("currentTime") { st.f("currentTime") } else { self.now() }; self.paused = true; self.report() },     // pause depuis Google Home ou la télécommande
                "" | "IDLE" => { if st["idleReason"] == "ERROR" { return Err("l'appareil Cast n'a pas pu lire le son".into()) } return self.ended(st["idleReason"] == "FINISHED") }
                _ => {}
            }
            return Ok(())
        }
        let st = self.soap(AVT, "GetTransportInfo", &[], 6)?.remove("CurrentTransportState").unwrap_or_default();
        self.seen();
        match st.as_str() {
            "PLAYING" => {
                let p = self.soap(AVT, "GetPositionInfo", &[], 6)?;
                let g = |k: &str| p.get(k).map_or(0., |s| secs(s));
                if !self.started && self.want > 0. { self.quiet(AVT, "Seek", &[("Unit", "REL_TIME".into()), ("Target", hms(self.want))]); self.t = self.want }
                else if g("RelTime") > 0. || self.dur <= 0. || self.now() < self.dur - 5. { self.t = g("RelTime") }        // certaines télés reviennent à 0 juste avant de s'arrêter
                else { self.t = self.now() }
                if g("TrackDuration") > 0. { self.dur = g("TrackDuration"); }
                self.playing();
            }
            "PAUSED_PLAYBACK" if self.started && !self.paused => { self.t = self.now(); self.paused = true; self.report() }
            "STOPPED" | "NO_MEDIA_PRESENT" => return self.ended(false),
            _ => {}
        }
        Ok(())
    }
    fn report(&mut self) {
        self.sent = now();
        let up = self.up();
        let st = if self.on() { json!({ "track": self.track, "paused": self.paused, "t": self.now(), "duration": self.dur, "ctxName": self.ctx, "up": up[..up.len().min(30)], "shuffle": self.shuffle, "repeat": self.repeat, "volume": self.vol }) } else { Value::Null };
        self.busy.store(self.on(), SeqCst);
        core().set_state(&self.id, st);
    }
    fn run(mut self) {
        let mut fails = 0;
        loop {
            let d = if self.load.is_some() && !self.paused { 0.05 } else if self.on() { if self.paused { 3. } else { 1. } } else { 30. };
            let m = match self.wait.pop_front() { Some(m) => Some(m), None => match self.rx.recv_timeout(Duration::from_secs_f64(d)) { Ok(m) => Some(m), Err(RecvTimeoutError::Timeout) => None, Err(_) => return } };
            let r = if let Some(m) = m {
                if m["type"] == "cmd" { self.handle(&m); if self.on() { self.report() } }
                Ok(())
            } else if self.load.is_some() && !self.paused { self.start() } else if self.on() && self.loaded {
                let o = self.owner();
                let other = { let c = core(); c.active.get(&o).is_some_and(|a| *a != self.id) };
                if other && !self.paused && self.started && now() - self.since > 4. { self.stop(); Ok(()) } else { self.poll() }       // un autre appareil a pris la main
            } else { Ok(()) };
            match r {
                Ok(()) => fails = 0,
                Err(e) => {
                    fails += 1;
                    log!("télé : {e}");
                    if self.on() && (fails >= 4 || !self.loaded) {
                        let o = self.owner();
                        if !o.is_empty() { core().push(json!({ "type": "tv-error", "name": self.name }), To { profile: &o, ..ALL }); }
                        self.stop();
                        fails = 0;
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- Cast (Chromecast, Google Home / Nest, Google TV)
const CONN: &str = "urn:x-cast:com.google.cast.tp.connection";
const BEAT: &str = "urn:x-cast:com.google.cast.tp.heartbeat";
const RCV: &str = "urn:x-cast:com.google.cast.receiver";
const MEDIA: &str = "urn:x-cast:com.google.cast.media";
const APP: &str = "CC1AD845";                              // lecteur multimédia par défaut de Google

#[derive(Default)]
struct Line { tls: Mutex<Option<native_tls::TlsStream<TcpStream>>>, got: Mutex<Got>, ring: Condvar }
#[derive(Default)]
struct Got { rid: i64, answers: HashMap<i64, Value>, app: String, msid: Value, vol: Option<f64>, dead: bool }
struct Cast { line: Option<Arc<Line>>, session: Value }

fn varint(mut n: usize, out: &mut Vec<u8>) { loop { let b = (n & 0x7f) as u8; n >>= 7; out.push(b | if n > 0 { 0x80 } else { 0 }); if n == 0 { return } } }
fn encode(dst: &str, ns: &str, p: &str) -> Vec<u8> {                                  // protobuf écrit à la main
    let mut b = vec![8, 0];
    for (k, s) in [(2, "sender-0"), (3, dst), (4, ns)] { varint(k << 3 | 2, &mut b); varint(s.len(), &mut b); b.extend(s.as_bytes()); }
    b.extend([40, 0]);
    varint(6 << 3 | 2, &mut b); varint(p.len(), &mut b); b.extend(p.as_bytes());
    let mut f = (b.len() as u32).to_be_bytes().to_vec();
    f.extend(b);
    f
}
fn decode(b: &[u8]) -> Option<HashMap<usize, Vec<u8>>> {
    let (mut o, mut out) = (0, HashMap::new());
    let num = |o: &mut usize| -> Option<usize> { let (mut n, mut s) = (0usize, 0); loop { let x = *b.get(*o)? as usize; *o += 1; n |= (x & 0x7f) << s; s += 7; if x & 0x80 == 0 { return Some(n) } if s > 35 { return None } } };
    while o < b.len() {
        let k = num(&mut o)?;
        match k & 7 { 0 => { num(&mut o)?; } 2 => { let n = num(&mut o)?; out.insert(k >> 3, b.get(o..o.checked_add(n)?)?.to_vec()); o += n; } _ => return None }
    }
    Some(out)
}
impl Line {
    fn send(&self, dst: &str, ns: &str, v: &Value) -> Res<()> {
        let mut t = lock(&self.tls);
        let t = t.as_mut().ok_or("appareil Cast déconnecté")?;
        t.write_all(&encode(dst, ns, &v.to_string())).and_then(|_| t.flush()).map_err(|e| e.to_string())
    }
    fn close(&self) { *lock(&self.tls) = None; lock(&self.got).dead = true; self.ring.notify_all(); }
    /// Lecture et écriture chiffrées jamais en même temps : petites attentes, sous le même verrou que les envois.
    fn read(self: Arc<Line>) {
        let (mut buf, mut ping) = (Vec::<u8>::new(), now());
        loop {
            if now() - ping > 5. { ping = now(); if self.send("receiver-0", BEAT, &json!({ "type": "PING" })).is_err() { break } }
            let mut b = [0u8; 16384];
            let r = match lock(&self.tls).as_mut() { Some(t) => t.read(&mut b), None => break };
            match r {
                Ok(0) => break,
                Ok(n) => buf.extend(&b[..n]),
                Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut | std::io::ErrorKind::Interrupted) => { sleep(0.01); continue }
                Err(e) => { log!("cast : {e}"); break }
            }
            while buf.len() >= 4 {
                let n = u32::from_be_bytes(buf[..4].try_into().unwrap()) as usize;
                if n > 1 << 20 { return self.close() }
                if buf.len() < 4 + n { break }
                let m = decode(&buf[4..4 + n]);
                buf.drain(..4 + n);
                if let Some(m) = m { self.message(&m) }
            }
        }
        self.close()
    }
    fn message(&self, m: &HashMap<usize, Vec<u8>>) {
        let s = |k: usize| String::from_utf8_lossy(m.get(&k).map_or(&[][..], |v| v)).into_owned();
        let (src, ns) = (s(2), s(4));
        let Ok(p) = serde_json::from_str::<Value>(&s(6)) else { return };
        if ns == BEAT { if p["type"] == "PING" { let _ = self.send(&src, BEAT, &json!({ "type": "PONG" })); } return }
        let mut g = lock(&self.got);
        if ns == CONN && p["type"] == "CLOSE" && src == g.app { g.app.clear(); g.msid = Value::Null; }       // le lecteur a été fermé (autre appli, télécommande)
        if p["type"] == "RECEIVER_STATUS" && let Some(v) = p["status"]["volume"]["level"].as_f64() { g.vol = Some((v * 100.).round() / 100.); }
        if p["type"] == "MEDIA_STATUS" && p["status"][0].yes("mediaSessionId") { g.msid = p["status"][0]["mediaSessionId"].clone(); }
        if let Some(i) = p["requestId"].as_i64().filter(|i| *i > 0) { if g.answers.len() > 50 { g.answers.clear(); } g.answers.insert(i, p); self.ring.notify_all(); }
    }
    fn fire(&self, dst: &str, ns: &str, mut v: Value) -> Res<i64> { let id = { let mut g = lock(&self.got); g.rid += 1; g.rid }; v["requestId"] = id.into(); self.send(dst, ns, &v)?; Ok(id) }
    fn ask(&self, dst: &str, ns: &str, v: Value, secs: u64) -> Res<Value> {
        let id = self.fire(dst, ns, v)?;
        let (mut g, _) = self.ring.wait_timeout_while(lock(&self.got), Duration::from_secs(secs), |g| !g.dead && !g.answers.contains_key(&id)).unwrap_or_else(|e| e.into_inner());
        g.answers.remove(&id).ok_or("l'appareil Cast ne répond pas".into())
    }
}
impl Cast {
    fn live(&self) -> Option<&Arc<Line>> { self.line.as_ref().filter(|l| !lock(&l.got).dead) }
    fn level(&self) -> Option<f64> { lock(&self.live()?.got).vol }
    fn connect(&mut self, at: &Shared) -> Res<Arc<Line>> {
        if let Some(l) = self.live() { return Ok(l.clone()) }
        let p = lock(at).clone();
        let er = |e: &dyn std::fmt::Display| e.to_string();
        let a = std::net::ToSocketAddrs::to_socket_addrs(&(p.host.as_str(), p.port)).map_err(|e| er(&e))?.next().ok_or("adresse inconnue")?;
        let s = TcpStream::connect_timeout(&a, Duration::from_secs(6)).map_err(|e| er(&e))?;
        s.set_read_timeout(Some(Duration::from_secs(6))).map_err(|e| er(&e))?;
        let c = native_tls::TlsConnector::builder().danger_accept_invalid_certs(true).danger_accept_invalid_hostnames(true).build().map_err(|e| er(&e))?;      // certificat de l'appareil, signé par Google
        let t = c.connect(&p.host, s).map_err(|e| er(&e))?;
        t.get_ref().set_read_timeout(Some(Duration::from_millis(150))).map_err(|e| er(&e))?;
        let l = Arc::new(Line { tls: Mutex::new(Some(t)), ..Default::default() });
        l.send("receiver-0", CONN, &json!({ "type": "CONNECT" }))?;
        let r = l.clone();
        spawn(move || r.read());
        self.line = Some(l.clone());
        Ok(l)
    }
    /// Ouvre le lecteur de Google sur l'appareil (s'il ne l'est pas déjà) et s'y connecte.
    fn launch(&mut self, at: &Shared) -> Res<()> {
        let l = self.connect(at)?;
        let t0 = now();
        let mut asked = false;
        let mut r = l.ask("receiver-0", RCV, json!({ "type": "GET_STATUS" }), 8)?;
        let app = loop {
            if let Some(a) = r["status"].list("applications").iter().find(|a| a["appId"] == APP && a.yes("transportId")) { break a.clone() }
            if now() - t0 > 25. { return Err("le lecteur Cast ne s'ouvre pas".into()) }
            r = l.ask("receiver-0", RCV, if asked { json!({ "type": "GET_STATUS" }) } else { json!({ "type": "LAUNCH", "appId": APP }) }, 20)?;
            asked = true;
            if r["type"] == "LAUNCH_ERROR" { return Err(format!("lancement refusé : {}", r["reason"])) }
            sleep(0.3);
        };
        let id = app.s("transportId");
        if lock(&l.got).app != id {
            l.send(id, CONN, &json!({ "type": "CONNECT" }))?;
            { let mut g = lock(&l.got); g.app = id.into(); g.msid = Value::Null; }
            self.session = app["sessionId"].clone();
        }
        Ok(())
    }
    fn ask_media(&self, v: Value, secs: u64) -> Res<Value> {
        let l = self.live().ok_or("appareil Cast déconnecté")?;
        let app = lock(&l.got).app.clone();
        if app.is_empty() { return Err("appareil Cast déconnecté".into()) }
        l.ask(&app, MEDIA, v, secs)
    }
    fn media(&self, what: &str, mut v: Value) {
        let Some(l) = self.live() else { return };
        let (app, id) = { let g = lock(&l.got); (g.app.clone(), g.msid.clone()) };
        if app.is_empty() || id.is_null() { return }
        v["type"] = what.into(); v["mediaSessionId"] = id;
        let _ = l.fire(&app, MEDIA, v);
    }
    fn volume(&self, v: f64) { if let Some(l) = self.live() { let _ = l.fire("receiver-0", RCV, json!({ "type": "SET_VOLUME", "volume": { "level": v } })); } }
    fn stop(&mut self) {
        if let Some(l) = self.live() { if truthy(&self.session) { let _ = l.fire("receiver-0", RCV, json!({ "type": "STOP", "sessionId": self.session })); } let mut g = lock(&l.got); g.app.clear(); g.msid = Value::Null; }
        self.session = Value::Null;
    }
}

// ---------------------------------------------------------------- recherche sur le réseau
/// Ajoute (ou rafraîchit) un appareil ; vrai s'il vient d'apparaître dans la liste.
fn add(id: &str, name: &str, p: Place, is_cast: bool) -> bool {
    let mut k = lock(known());
    if let Some((pl, _)) = k.get(id) && core().clients.contains_key(id) { *lock(pl) = p; return false }
    let (tx, rx) = channel();
    let (place, busy) = (Arc::new(Mutex::new(p)), Arc::new(AtomicBool::new(false)));
    let tv = Tv::new(id, name, place.clone(), is_cast.then_some(Cast { line: None, session: Value::Null }), rx, busy.clone());
    k.insert(id.into(), (place, busy));
    spawn(move || tv.run());
    core().add_tv(id, name, tx)
}
fn add_dlna(loc: &str) -> Res<bool> {
    let x = get_text(loc, 5)?;
    let d = roxmltree::Document::parse(x.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())?;
    let host = re!(r"^http://([^/:]+)").captures(loc).map(|m| m[1].to_string()).ok_or("adresse")?;
    let base = re!(r"^http://[^/]+").find(loc).map_or("", |m| m.as_str());
    let kid = |n: roxmltree::Node, k: &str| n.children().find(|c| c.tag_name().name() == k).and_then(|c| c.text()).unwrap_or("").trim().to_string();
    for dev in d.descendants().filter(|n| n.tag_name().name() == "device" && kid(*n, "deviceType").contains(":MediaRenderer:")) {
        let ctl = |svc: &str| dev.descendants().find(|s| s.tag_name().name() == "service" && kid(*s, "serviceType") == svc).map(|s| { let u = kid(s, "controlURL"); if u.starts_with("http") { u } else if u.starts_with('/') { format!("{base}{u}") } else { format!("{}/{u}", loc.rsplit_once('/').map_or(base, |x| x.0)) } });
        let (Some(avt), Some(rc)) = (ctl(AVT), ctl(RC)) else { return Ok(false) };
        let udn = re!(r"\W+").replace_all(&kid(dev, "UDN"), "").into_owned();
        let name = kid(dev, "friendlyName");
        let name = cut(name.strip_prefix("[TV]").unwrap_or(&name).trim(), 40);
        return Ok(add(&format!("tv-{}", &udn[udn.len().saturating_sub(32)..]), if name.is_empty() { "Télé" } else { &name }, Place { seen: now(), host, port: 0, avt, rc }, false))
    }
    Ok(false)
}
fn name_at(b: &[u8], mut o: usize) -> Option<(String, usize)> {
    let (mut l, mut end) = (vec![], None);
    for _ in 0..128 {
        let n = *b.get(o)? as usize;
        if n == 0 { o += 1; break }
        if n & 0xc0 == 0xc0 { end.get_or_insert(o + 2); o = (n & 0x3f) << 8 | *b.get(o + 1)? as usize; continue }
        l.push(String::from_utf8_lossy(b.get(o + 1..o + 1 + n)?).into_owned());
        o += 1 + n;
    }
    Some((l.join("."), end.unwrap_or(o)))
}
/// Réponse mDNS : note le port, le nom et l'identifiant de chaque appareil Cast.
fn mdns(b: &[u8], from: &str, out: &mut HashMap<String, Value>) -> Option<()> {
    let n16 = |o: usize| Some(u16::from_be_bytes(b.get(o..o + 2)?.try_into().ok()?) as usize);
    let mut o = 12;
    for _ in 0..n16(4)? { o = name_at(b, o)?.1 + 4; }
    for _ in 0..n16(6)? + n16(8)? + n16(10)? {
        let (name, p) = name_at(b, o)?;
        let (typ, n) = (n16(p)?, n16(p + 8)?);
        let r = p + 10;
        o = r + n;
        let key = if typ == 12 { name_at(b, r)?.0 } else { name };
        if !key.contains("_googlecast") || ![12, 16, 33].contains(&typ) || (typ == 12 && key.starts_with("_googlecast")) { continue }
        let e = out.entry(key).or_insert(json!({}));
        e["host"] = from.into();
        if typ == 33 { e["port"] = n16(r + 4)?.into(); }
        if typ == 16 { let mut i = r; while i < o { let l = *b.get(i)? as usize; if let Some((k, v)) = String::from_utf8_lossy(b.get(i + 1..i + 1 + l)?).split_once('=') { e[k] = v.into(); } i += 1 + l; } }
    }
    Some(())
}
fn my_ips() -> Vec<std::net::Ipv4Addr> {
    let mut v: Vec<_> = std::net::ToSocketAddrs::to_socket_addrs(&(env("COMPUTERNAME").as_str(), 0)).into_iter().flatten().filter_map(|a| match a.ip() { std::net::IpAddr::V4(i) => Some(i), _ => None }).chain(lan_ip().parse()).collect();
    v.sort(); v.dedup();
    v
}
/// Demande aux télés, enceintes et Chromecast du réseau de se signaler.
pub fn scan() {
    static BUSY: AtomicBool = AtomicBool::new(false);
    if BUSY.swap(true, SeqCst) { return }
    let mut changed = false;
    for s in env("AURA_CAST_HOSTS").split(',').filter(|s| !s.is_empty()) {                     // pour les tests : hôte:port:nom
        let p: Vec<&str> = s.splitn(3, ':').collect();
        if p.len() > 1 { changed |= add(&format!("cast-{}-{}", p[0], p[1]), p.get(2).unwrap_or(&"Appareil Cast"), Place { seen: now(), host: p[0].into(), port: p[1].parse().unwrap_or(8009), avt: String::new(), rc: String::new() }, true); }
    }
    let mut query = vec![0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    for p in ["_googlecast", "_tcp", "local"] { query.push(p.len() as u8); query.extend(p.as_bytes()); }
    query.extend([0, 0, 12, 0x80, 1]);                                     // PTR, réponse directe à ce PC
    let socks: Vec<UdpSocket> = if env("AURA_LOCAL_ONLY") == "1" { vec![] } else { my_ips().into_iter().filter_map(|ip| {
        let s = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::DGRAM, None).ok()?;
        s.bind(&std::net::SocketAddrV4::new(ip, 0).into()).ok()?;
        let _ = s.set_multicast_if_v4(&ip);
        s.set_nonblocking(true).ok()?;
        let s: UdpSocket = s.into();
        for _ in 0..2 {
            let _ = s.send_to(b"M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n", "239.255.255.250:1900");
            let _ = s.send_to(&query, "224.0.0.251:5353");
        }
        Some(s)
    }).collect() };
    let (mut locs, mut casts) = (std::collections::HashSet::new(), HashMap::new());
    let end = now() + if socks.is_empty() { 0. } else { 3.5 };
    let mut b = [0u8; 9000];
    while now() < end {
        for s in &socks {
            while let Ok((n, a)) = s.recv_from(&mut b) {
                let from = a.ip().to_string();
                if b[..n].starts_with(b"HTTP") {
                    let t = String::from_utf8_lossy(&b[..n]).into_owned();
                    // l'adresse doit être celle de l'appareil qui répond
                    if let Some(m) = re!(r"(?im)^location:\s*(http://([^/:\s]+)\S*)").captures(&t) && m[2] == from { locs.insert(m[1].to_string()); }
                } else { mdns(&b[..n], &from, &mut casts); }
            }
        }
        sleep(0.05);
    }
    for l in locs { match add_dlna(&l) { Ok(c) => changed |= c, Err(e) => log!("télé {l} : {e}") } }
    for (inst, v) in casts {
        let own = inst.split("._googlecast").next().unwrap_or("").to_string();
        let id: String = (if v.yes("id") { v.s("id") } else { &inst }).chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        let name = cut(if v.yes("fn") { v.s("fn").trim() } else { &own }, 40);
        changed |= add(&format!("cast-{}", &id[id.len().saturating_sub(32)..]), if name.is_empty() { "Appareil Cast" } else { &name }, Place { seen: now(), host: v.s("host").into(), port: if v.yes("port") { v.f("port") as u16 } else { 8009 }, avt: String::new(), rc: String::new() }, true);
    }
    // télé éteinte ou débranchée : elle quitte la liste (son fil s'arrête avec)
    lock(known()).retain(|id, (p, busy)| { let keep = busy.load(SeqCst) || now() - lock(p).seen <= 400.; if !keep { core().clients.shift_remove(id); changed = true; } keep });
    if changed { core().tell_devices() }
    BUSY.store(false, SeqCst);
}
pub fn watch() { spawn(|| loop { if core().clients.values().any(|c| c.kind != "tv") { scan() } sleep(120.); }) }

/// Le son ou la pochette demandés par une télé.
pub fn serve(q: &Req, what: &str) -> R {
    if what == "art" { return crate::routes::image(q) }
    let (id, _) = what.rsplit_once('.').ok_or(abort(404))?;
    media::check(id)?;
    if id.starts_with("rs_") && !sources::is_yt(id) { return media::stream(q, id) }
    let f = media::tv_file(id).ok_or(abort(404))?;
    Ok(file(q, &f, mime(&f))?.with("transfermode.dlna.org", "Streaming").with("contentfeatures.dlna.org", FLAGS))
}
