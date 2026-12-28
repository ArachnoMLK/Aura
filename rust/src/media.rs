//! Les sons : adresses YouTube (yt-dlp), lecture, préchargement, téléchargements MP3, mise à jour de yt-dlp.
use crate::http::*;
use crate::outils::*;
use crate::{log, perso, re, sources, win};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub fn dl_dir() -> PathBuf {
    let e = env("AURA_DL_DIR");
    if !e.is_empty() { return e.into() }
    PathBuf::from(env("USERPROFILE")).join("Music").join("Aura")
}
pub fn check(id: &str) -> Result<(), Resp> { need(sources::valid(id), 400) }

// ---------------------------------------------------------------- yt-dlp
pub fn python() -> Option<String> {
    static P: Mutex<Option<String>> = Mutex::new(None);
    let mut p = lock(&P);
    if p.is_none() {
        let saved = std::fs::read_to_string(crate::dir().join("python.txt")).unwrap_or_default();
        *p = [saved.trim_start_matches('\u{feff}').trim(), "python"].into_iter().find(|p| !p.is_empty() && win::hidden(p).args(["-c", "import sys, yt_dlp; sys.exit(sys.version_info < (3, 9))"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())).map(String::from);
    }
    p.clone()
}
pub fn ready() -> bool { tool().is_ok() }
/// yt-dlp prêt à recevoir ses options : celui de Python, sinon l'exe officiel posé dans « outils ».
fn tool() -> Res<Command> {
    let mut c = if let Some(p) = python() { let mut c = win::hidden(&p); c.args(["-m", "yt_dlp"]); c } else {
        let exe = crate::dir().join("outils").join("yt-dlp.exe");
        if !exe.is_file() { return Err("yt-dlp introuvable sur ce PC".into()) }
        win::hidden(&exe.to_string_lossy())
    };
    c.args(["--ignore-config", "--no-warnings", "--no-playlist", "--socket-timeout", "20", "--encoding", "utf-8"]).env("PYTHONIOENCODING", "utf-8").stdin(Stdio::null());
    Ok(c)
}
/// Lance une commande et attend sa réponse (arrêtée si elle dépasse le temps donné).
pub fn run(mut c: Command, secs: u64) -> Res<String> {
    let mut p = c.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let rd = |r: Option<Box<dyn Read + Send>>| std::thread::spawn(move || { let mut b = vec![]; if let Some(mut r) = r { let _ = r.read_to_end(&mut b); } String::from_utf8_lossy(&b).into_owned() });
    let (o, e) = (rd(p.stdout.take().map(|x| Box::new(x) as _)), rd(p.stderr.take().map(|x| Box::new(x) as _)));
    let end = Instant::now() + Duration::from_secs(secs);
    let st = loop {
        if let Some(s) = p.try_wait().map_err(|e| e.to_string())? { break Some(s) }
        if Instant::now() > end { let _ = p.kill(); break None }
        std::thread::sleep(Duration::from_millis(15));
    };
    let Some(st) = st else { return Err("trop long".into()) };
    let (o, e) = (o.join().unwrap_or_default(), e.join().unwrap_or_default());
    if st.success() { Ok(o) } else { Err(cut(e.lines().rev().find(|l| l.contains("ERROR")).unwrap_or(if e.trim().is_empty() { o.trim() } else { e.trim() }), 400)) }
}
/// Liste de résultats, sans ouvrir chaque vidéo.
pub fn flat(what: &str, more: &[&str]) -> Res<Value> {
    let mut c = tool()?;
    c.args(["--yes-playlist", "--flat-playlist", "-J"]).args(more).args(["--", what]);
    serde_json::from_str(&run(c, 60)?).map_err(|e| e.to_string())
}

// YouTube peut bloquer l'IPv6 de la box (« confirm you're not a bot ») alors que l'IPv4 passe : tout bascule alors en IPv4 pendant 6 h.
static V4_UNTIL: AtomicU64 = AtomicU64::new(0);
fn v4() -> bool { V4_UNTIL.load(SeqCst) as f64 > now() }
pub fn is_bot(e: &str) -> bool { re!(r"(?i)confirm you.?re not a bot|sign in to confirm").is_match(e) }
pub fn is_gone(e: &str) -> bool { re!(r"(?i)unavailable|private|removed|terminated|copyright|not available|does not exist|members|sign in to confirm your age|age.restricted|404").is_match(e) }

#[derive(Clone)]
pub struct Info { pub url: String, headers: Vec<(String, String)>, pub ext: String, pub kbps: i64, pub codec: String, from: f64, v4: bool }
fn infos() -> &'static Mutex<HashMap<String, (f64, Info)>> { static I: OnceLock<Mutex<HashMap<String, (f64, Info)>>> = OnceLock::new(); I.get_or_init(Default::default) }
pub fn forget(id: &str) { lock(infos()).remove(id); }
/// Un seul calcul à la fois par son : les autres demandes attendent le résultat du premier.
fn alone(id: &str) -> Arc<Mutex<()>> {
    static L: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    let mut l = lock(L.get_or_init(Default::default));
    l.retain(|_, a| Arc::strong_count(a) > 1);
    l.entry(id.into()).or_default().clone()
}
fn direct(id: &str) -> bool { id.starts_with("rs_") && !sources::is_yt(id) }
fn sc(id: &str) -> bool { (id.starts_with("sc_") || id.starts_with("sp_")) && !sources::is_yt(id) }
const AUDIO: &str = "bestaudio[ext=m4a]/bestaudio";

pub fn info(id: &str) -> Res<Info> {
    let hit = || lock(infos()).get(id).filter(|c| c.0 > now()).map(|c| c.1.clone());
    if let Some(i) = hit() { return Ok(i) }
    if perso::is(id) { return Err("not available : fichier personnel absent de ce PC".into()) }
    let a = alone(id);
    let _g = lock(&a);
    if let Some(i) = hit() { return Ok(i) }
    let (i, ttl) = if direct(id) {
        let url = sources::page_url(id);
        need(!url.is_empty(), 400).map_err(|_| "adresse invalide")?;
        let ext = cut(url.split('?').next().unwrap_or("").rsplit('.').next().unwrap_or(""), 4);
        (Info { url, headers: vec![("user-agent".into(), UA.into())], ext, kbps: 0, codec: String::new(), from: 0., v4: false }, 24 * 3600)
    } else {
        let fmt = if sc(id) { "bestaudio[protocol=https][ext=mp3]/bestaudio[protocol=https]/bestaudio[protocol=http]/bestaudio" } else { AUDIO };
        let ask = |v4: bool| -> Res<Value> {
            let mut c = tool()?;
            if v4 { c.arg("--force-ipv4"); }
            c.args(["-j", "-f", fmt, "--", &sources::page_url(id)]);
            serde_json::from_str(run(c, 90)?.lines().next().unwrap_or("")).map_err(|e| e.to_string())
        };
        let mut four = v4();
        let mut r = ask(four);
        if !four && r.as_ref().is_err_and(|e| is_bot(e)) { log!("YouTube bloque l'IPv6 : passage en IPv4 pour 6 h"); V4_UNTIL.store(now() as u64 + 6 * 3600, SeqCst); four = true; r = ask(true); }
        let j = r.inspect_err(|e| if !sc(id) && !is_gone(e) && online() { failed() })?;
        let h = j["http_headers"].as_object().into_iter().flatten().filter(|(k, _)| ["user-agent", "accept-language", "accept"].contains(&k.to_lowercase().as_str())).filter_map(|(k, v)| Some((k.to_lowercase(), v.as_str()?.to_string()))).collect();
        let kb = if j.f("abr") > 0. { j.f("abr") } else { j.f("tbr") };
        (Info { url: j.s("url").into(), headers: h, ext: j.s("ext").into(), kbps: kb.round() as i64, codec: j.s("acodec").split('.').next().unwrap_or("").into(), from: j.f("available_at"), v4: four }, if sc(id) { 900 } else { 4 * 3600 })
    };
    let mut l = lock(infos());
    let n = now();
    l.retain(|_, c| c.0 > n);
    l.insert(id.into(), (n + ttl as f64, i.clone()));
    Ok(i)
}

// ---------------------------------------------------------------- fichiers
fn dlmap() -> &'static Mutex<Value> { static D: OnceLock<Mutex<Value>> = OnceLock::new(); D.get_or_init(|| Mutex::new(load(&data().join("downloads.json"), json!({})))) }
fn jobs() -> &'static Mutex<HashMap<String, Value>> { static J: OnceLock<Mutex<HashMap<String, Value>>> = OnceLock::new(); J.get_or_init(Default::default) }
/// MP3 déjà téléchargé sur ce PC : il est lu directement, sans passer par Internet.
pub fn downloaded(id: &str) -> Option<PathBuf> {
    let p = PathBuf::from(lock(dlmap())[id].as_str()?);
    p.metadata().ok().filter(|m| m.is_file() && m.len() > 0).map(|_| p)
}
pub fn cached_audio(id: &str) -> Option<PathBuf> {
    std::fs::read_dir(cache()).ok()?.flatten().map(|e| e.path()).find(|p| {
        let n = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
        n.strip_prefix(id).is_some_and(|r| r.starts_with('.') && !r.contains(".part") && !r.ends_with(".ytdl") && !r.ends_with(".temp") && !r.contains("Frag")) && p.is_file()
    })
}
/// Garde le son complet sur le disque, pour qu'il parte tout de suite.
pub fn prefetch(id: &str) {
    if !sources::valid(id) || direct(id) || perso::is(id) { return }
    let a = alone(&format!("fichier {id}"));
    let _g = lock(&a);
    if cached_audio(id).is_some() || downloaded(id).is_some() { return }
    let go = || -> Res<String> {
        let mut c = tool()?;
        if v4() { c.arg("--force-ipv4"); }
        c.args(["-q", "-f", AUDIO, "-o", &format!("{}\\{id}.partiel.%(ext)s", cache().to_string_lossy().replace('%', "%%")), "--", &sources::page_url(id)]);
        run(c, 600)?;
        // le bon nom seulement une fois le fichier complet : sinon la lecture pourrait l'ouvrir trop tôt
        let (from, ext) = std::fs::read_dir(cache()).map_err(|e| e.to_string())?.flatten().find_map(|e| { let n = e.file_name().to_string_lossy().into_owned(); let x = n.strip_prefix(&format!("{id}.partiel."))?; (!x.contains('.') && x != "part" && x != "ytdl").then(|| (e.path(), x.to_string())) }).ok_or("fichier absent")?;
        std::fs::rename(from, cache().join(format!("{id}.{ext}"))).map(|_| String::new()).map_err(|e| e.to_string())
    };
    if let Err(e) = go() { log!("préchargement de {id} : {e}") }
}
/// Fichier complet d'un son (téléchargé s'il le faut), pour l'envoi USB.
pub fn fetch(id: &str) -> Option<PathBuf> {
    if perso::is(id) { return downloaded(id) }
    if let Some(p) = cached_audio(id) { return Some(p) }
    if !direct(id) { prefetch(id); return cached_audio(id) }
    let url = sources::page_url(id);
    let ext = url.split('?').next()?.rsplit('.').next().map(str::to_lowercase).filter(|e| ["mp3", "m4a", "aac", "ogg"].contains(&e.as_str())).unwrap_or("mp3".into());
    let (dst, tmp) = (cache().join(format!("{id}.{ext}")), cache().join(format!("{id}.part")));
    let r = agent(false).get(&url).call().ok()?;
    std::io::copy(&mut r.into_body().into_reader(), &mut std::fs::File::create(&tmp).ok()?).ok()?;
    std::fs::rename(tmp, &dst).ok()?;
    Some(dst)
}

// ---------------------------------------------------------------- lecture
fn pass(q: &Req, i: &Info) -> Result<Resp, ureq::Error> {
    let wait = i.from - now();
    if wait > 0. { sleep((wait + 0.3).min(12.)) }                         // YouTube n'accepte l'adresse qu'à partir de cette heure
    let mut r = agent(i.v4).get(&i.url).header("accept-encoding", "identity");
    for (k, v) in &i.headers { r = r.header(k, v); }
    if !q.header("range").is_empty() { r = r.header("range", q.header("range")); }
    let up = r.call()?;
    let h = |k: &str| up.headers().get(k).and_then(|v| v.to_str().ok()).map(String::from);
    let mut out = Resp::new(up.status().as_u16(), &h("content-type").unwrap_or("audio/mp4".into()), "").with("accept-ranges", "bytes").with("cache-control", "no-store");
    for k in ["content-length", "content-range"] { if let Some(v) = h(k) { out = out.with(k, v); } }
    out.body = Body::Read(Box::new(up.into_body().into_reader()));
    Ok(out)
}
fn from_net(q: &Req, id: &str) -> R {
    need(!perso::is(id), 404)?;
    if sc(id) && cached_audio(id).is_none() { prefetch(id); }               // SoundCloud : flux découpé, il faut d'abord le fichier complet
    if let Some(p) = cached_audio(id) { return file(q, &p, mime(&p)) }
    for again in [true, false] {
        let i = info(id).map_err(|e| { log!("lecture de {id} : {e}"); abort(502) })?;
        match pass(q, &i) {
            Ok(r) => return Ok(r),
            Err(ureq::Error::StatusCode(416)) => return Err(abort(416)),
            Err(ureq::Error::StatusCode(403)) if again => forget(id),        // adresse périmée : on en redemande une
            Err(e) => { log!("lecture de {id} : {e}"); return Err(abort(502)) }
        }
    }
    Err(abort(502))
}
pub fn stream(q: &Req, id: &str) -> R {
    check(id)?;
    let Some(p) = downloaded(id) else { return from_net(q, id) };
    // net=1 : la lecture a commencé avant le téléchargement. On ne change pas de fichier en route (pas le même format),
    // sauf si Internet ne répond pas au tout début.
    if q.query.contains_key("net") && !perso::is(id) {
        let r = from_net(q, id);
        if r.is_ok() || !(q.header("range").is_empty() || q.header("range").starts_with("bytes=0-")) { return r }
    }
    file(q, &p, mime(&p))
}
/// Après une panne : le titre est-il lisible (ok), introuvable (gone), ou le réseau est-il en cause (net) ?
pub fn playable(id: &str, fresh: bool) -> Value {
    let own = |p: &Path, src: &str| json!({ "state": "ok", "q": { "src": src, "codec": match p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase().as_str() { "m4a" => "aac".into(), "webm" => "opus".into(), e => e.to_string() }, "bytes": p.metadata().map_or(0, |m| m.len()) } });
    if let Some(p) = downloaded(id) { return own(&p, "download") }
    if let Some(p) = cached_audio(id) { return own(&p, "cache") }
    if fresh { forget(id) }
    match info(id) {
        Ok(i) => json!({ "state": "ok", "q": { "src": "stream", "codec": if i.codec == "mp4a" { "aac" } else if i.codec.is_empty() { &i.ext } else { &i.codec }, "kbps": i.kbps } }),
        Err(_) if !online() => json!({ "state": "net" }),
        Err(e) => json!({ "state": if is_bot(&e) && !e.contains("age") { "busy" } else if is_gone(&e) { "gone" } else { "err" }, "why": cut(&e, 200) }),
    }
}

// ---------------------------------------------------------------- téléchargements MP3
pub fn safe_name(s: &str) -> String { let t = cut(re!(r#"[\\/:*?"<>|\x00-\x1f]+"#).replace_all(s, "").trim(), 120); let t = t.trim_end_matches(['.', ' ']); if t.is_empty() { "piste".into() } else { t.into() } }
pub fn register(id: &str, p: &Path) { let mut d = lock(dlmap()); d[id] = p.to_string_lossy().as_ref().into(); save(&data().join("downloads.json"), &d); }
pub fn status(id: &str) -> Value { if perso::is(id) { return if downloaded(id).is_some() { json!({ "state": "done", "progress": 100 }) } else { json!({ "state": "error", "error": "fichier absent" }) } } lock(jobs()).get(id).cloned().unwrap_or(json!({ "state": "none" })) }
pub fn download(id: &str, artist: &str, title: &str) -> Value {
    if perso::is(id) { return status(id) }
    {
        let mut j = lock(jobs());
        if let Some(s) = j.get(id) && s.s("state") != "error" { return s.clone() }
        j.insert(id.into(), json!({ "state": "downloading", "progress": 0, "file": null, "error": null }));
    }
    let (i, a, t) = (id.to_string(), artist.to_string(), title.to_string());
    spawn(move || {
        static TURN: AtomicU64 = AtomicU64::new(0);
        while TURN.try_update(SeqCst, SeqCst, |n| (n < 6).then_some(n + 1)).is_err() { sleep(0.3) }      // six à la fois
        let r = do_download(&i, &a, &t);
        TURN.fetch_sub(1, SeqCst);
        match r {
            Ok(p) => {
                let p = p.to_string_lossy().into_owned();
                { let mut d = lock(dlmap()); d[&i] = p.as_str().into(); save(&data().join("downloads.json"), &d); }
                lock(jobs()).insert(i, json!({ "state": "done", "progress": 100, "file": p, "error": null }));
            }
            Err(e) => { log!("téléchargement de {i} : {e}"); lock(jobs()).insert(i, json!({ "state": "error", "progress": 0, "file": null, "error": cut(&e, 200) })); }
        }
    });
    status(id)
}
fn do_download(id: &str, artist: &str, title: &str) -> Res<PathBuf> {
    let dir = dl_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let base = safe_name(&format!("{artist} - {title}"));
    let arg = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
    let mut c = tool()?;
    if v4() { c.arg("--force-ipv4"); }
    c.args(["-q", "--progress", "--newline", "--progress-template", "download:[p] %(progress.status)s %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s",
        "-f", "bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "0", "--embed-metadata", "--embed-thumbnail", "--force-overwrites"])
        .arg("--ppa").arg(format!("Metadata:-metadata \"artist={}\" -metadata \"title={}\"", arg(artist), arg(title)))
        .arg("-o").arg(format!("{}.%(ext)s", dir.join(&base).to_string_lossy().replace('%', "%%"))).args(["--", &sources::page_url(id)]);
    let mut p = c.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let mut err = p.stderr.take().unwrap();
    let eh = std::thread::spawn(move || { let mut b = vec![]; let _ = err.read_to_end(&mut b); String::from_utf8_lossy(&b).into_owned() });
    for l in BufReader::new(p.stdout.take().unwrap()).split(b'\n').map_while(Result::ok) {
        let l = String::from_utf8_lossy(&l).into_owned();
        let w: Vec<&str> = l.trim().split(' ').collect();
        if w.first() != Some(&"[p]") || w.len() < 5 { continue }
        let mut j = lock(jobs());
        let Some(s) = j.get_mut(id) else { continue };
        let n = |i: usize| w[i].parse::<f64>().unwrap_or(0.);
        let tot = if n(3) > 0. { n(3) } else { n(4) };
        if w[1] == "finished" { s["progress"] = 92.into(); s["state"] = "converting".into(); } else if tot > 0. { s["progress"] = ((n(2) / tot * 900.).round() / 10.).into(); }
    }
    let st = p.wait().map_err(|e| e.to_string())?;
    let e = eh.join().unwrap_or_default();
    let out = dir.join(format!("{base}.mp3"));
    if st.success() && out.is_file() { Ok(out) } else { Err(if e.trim().is_empty() { "fichier absent".into() } else { e.lines().rev().find(|l| l.contains("ERROR")).unwrap_or(e.trim()).to_string() }) }
}
/// Retire un titre téléchargé (seulement s'il est dans notre dossier).
pub fn remove(id: &str) {
    let path = downloaded(id);
    lock(jobs()).remove(id);
    { let mut d = lock(dlmap()); if d.as_object_mut().and_then(|o| o.shift_remove(id)).is_some() { save(&data().join("downloads.json"), &d); } }
    let Some(p) = path.filter(|p| p.parent() == Some(&dl_dir()) || p.parent() == Some(&perso::dir())) else { return };
    spawn(move || for _ in 0..60 {                                        // en cours de lecture : Windows refuse, on réessaie un peu plus tard
        if lock(dlmap()).as_object().is_some_and(|o| o.values().any(|v| v.as_str() == p.to_str())) { return }
        match std::fs::remove_file(&p) { Err(e) if e.kind() != std::io::ErrorKind::NotFound => sleep(5.), _ => return }
    });
}

// ---------------------------------------------------------------- un fichier lisible par une télé (MP3, ou AAC avec l'index au début)
pub fn tv_file(id: &str) -> Option<PathBuf> {
    let src = downloaded(id).or_else(|| cached_audio(id)).or_else(|| { prefetch(id); cached_audio(id) })?;
    let ext = src.extension()?.to_str()?.to_lowercase();
    if ext == "mp3" { return Some(src) }
    let d = cache().join("tv");
    let _ = std::fs::create_dir_all(&d);
    let aac = ext == "m4a" || ext == "mp4";
    let e = if aac { "m4a" } else { "mp3" };
    let out = d.join(format!("{id}.{e}"));
    let a = alone(&format!("télé {id}"));
    let _g = lock(&a);
    if !out.is_file() {
        let tmp = d.join(format!("{id}.tmp.{e}"));
        let mut c = win::hidden("ffmpeg");
        c.args(["-y", "-v", "error", "-i"]).arg(&src).arg("-vn").args(if aac { ["-c:a", "copy", "-movflags", "+faststart"] } else { ["-c:a", "libmp3lame", "-b:a", "320k"] }).arg(&tmp).stdin(Stdio::null());
        if run(c, 300).is_ok() { let _ = std::fs::rename(&tmp, &out); }
        let mut l: Vec<_> = std::fs::read_dir(&d).into_iter().flatten().flatten().filter_map(|f| Some((f.metadata().ok()?.modified().ok()?, f.path()))).collect();
        l.sort();
        for (_, p) in l.iter().rev().skip(30) { let _ = std::fs::remove_file(p); }
    }
    Some(if out.is_file() { out } else { src })
}

// ---------------------------------------------------------------- yt-dlp toujours à jour
static FAILS: Mutex<Vec<f64>> = Mutex::new(vec![]);
static BUSY: AtomicBool = AtomicBool::new(false);
fn state_path() -> PathBuf { data().join("ytdlp.json") }
fn note(kv: Value) { let mut s = load(&state_path(), json!({})); for (k, v) in kv.as_object().unwrap() { s[k] = v.clone(); } save(&state_path(), &s); }
fn version() -> String { tool().and_then(|mut c| { c.arg("--version"); run(c, 30) }).map(|s| s.trim().into()).unwrap_or_default() }
fn update(why: &str) {
    if BUSY.swap(true, SeqCst) { return }
    let before = version();
    let r = match python() {
        Some(p) => { let mut c = win::hidden(&p); c.args(["-m", "pip", "install", "-q", "-U", "yt-dlp"]).stdin(Stdio::null()); run(c, 300) }
        None => tool().and_then(|mut c| { c.arg("-U"); run(c, 300) }),
    };
    let after = version();
    log!("yt-dlp : mise à jour {why} {} ({before} -> {after})", if r.is_ok() { "réussie" } else { "échouée" });
    note(json!({ "at": now(), "why": why, "ok": r.is_ok(), "before": before, "after": after }));
    BUSY.store(false, SeqCst);
}
/// Un son n'a pas pu être lu pour une raison inconnue : 3 fois en 10 min, la mise à jour part tout de suite.
fn failed() {
    let n = now();
    let many = { let mut f = lock(&FAILS); f.push(n); f.retain(|t| n - t < 600.); f.len() >= 3 };
    if many && n - load(&state_path(), json!({})).f("urgent") > 6. * 3600. { note(json!({ "urgent": n })); spawn(|| update("urgente")); }
}
pub fn tool_status() -> Value {
    let v = version();
    let n = now();
    json!({ "running": v, "installed": v, "restart": false, "busy": BUSY.load(SeqCst), "fails": lock(&FAILS).iter().filter(|t| n - **t < 600.).count(), "last": load(&state_path(), json!({}))["at"] })
}
pub fn keep_fresh() {
    if env("AURA_NO_YTUP") == "1" { return }
    spawn(|| { sleep(120.); loop { if now() - load(&state_path(), json!({})).f("at") > 20. * 3600. { update("quotidienne"); } sleep(3600.); } });
}
