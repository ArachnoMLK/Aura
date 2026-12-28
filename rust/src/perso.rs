//! Les fichiers de l'utilisateur (MP3, FLAC, vidéos…) : reçus par morceaux, rangés dans Musique\Aura\Mes fichiers, puis lus comme un son téléchargé.
//! Identifiant : « up_<empreinte du fichier d'origine><sa taille> » : le même fichier garde le même identifiant sur tous les appareils.
use crate::etat::{admin, core};
use crate::http::*;
use crate::outils::*;
use crate::{media, win};
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;

const MAX: u64 = 4 << 30;
static INDEX: Mutex<()> = Mutex::new(());

pub fn is(id: &str) -> bool { re!(r"^up_[0-9a-f]{17,28}$").is_match(id) }
pub fn dir() -> PathBuf { media::dl_dir().join("Mes fichiers") }
fn index() -> PathBuf { data().join("perso.json") }
fn cover_path(id: &str) -> PathBuf { data().join("perso").join(format!("{id}.jpg")) }
fn part(t: &str) -> Result<PathBuf, Resp> { need(re!(r"^[0-9a-f]{16}$").is_match(t), 400)?; Ok(cache().join(format!("envoi-{t}.part"))) }
fn sorry(code: u16, why: &str) -> Resp { js(json!({ "error": why })).status(code) }

pub fn route(q: &Req, p: &[&str]) -> R {
    need(admin(q) && (q.own() || !q.local()), 403)?;                         // pas un autre site ouvert dans le navigateur
    match (q.method.as_str(), p) {
        ("POST", ["part"]) => {
            let f = part(q.arg("t"))?;
            let at: u64 = q.arg("at").parse().map_err(|_| abort(400))?;
            let _ = std::fs::create_dir_all(cache());
            if at == 0 { old_parts(); }
            let mut o = if at == 0 { std::fs::File::create(&f) } else { std::fs::OpenOptions::new().append(true).open(&f) }.map_err(|_| abort(409))?;
            need(o.metadata().map_or(0, |m| m.len()) == at, 409)?;
            need(at + q.body.len() as u64 <= MAX, 413)?;
            if let Err(e) = o.write_all(&q.body) { drop(o); let _ = std::fs::remove_file(&f); log!("fichier perso : {e}"); return Err(sorry(507, "plein")) }
            ok()
        }
        ("POST", ["done"]) => {
            let f = part(q.arg("t"))?;
            let r = add(q, &f);
            let _ = std::fs::remove_file(&f);
            r.map(js).map_err(|e| { log!("fichier perso : {e}"); sorry(422, &e) })
        }
        ("GET", ["list"]) => {
            let me = core().who(q);
            let ix = load(&index(), json!({}));
            Ok(js(ix.as_object().into_iter().flatten().filter(|(id, x)| x.list("by").iter().any(|b| *b == me.as_str()) && media::downloaded(id).is_some()).map(|(_, x)| x["track"].clone()).collect::<Vec<_>>().into()))
        }
        _ => Err(abort(404)),
    }
}
pub fn cover(q: &Req, id: &str) -> R { need(is(id), 400)?; Ok(file(q, &cover_path(id), "image/jpeg")?.with("cache-control", "public, max-age=86400")) }

/// Envois abandonnés en route : effacés après un jour.
fn old_parts() {
    for e in std::fs::read_dir(cache()).into_iter().flatten().flatten() {
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|d| d.as_secs() > 86400);
        if old && e.file_name().to_string_lossy().starts_with("envoi-") { let _ = std::fs::remove_file(e.path()); }
    }
}
/// FNV-1a 64 bits, suivie de la taille : assez pour reconnaître le même fichier (Perso.java fait le même calcul).
fn mark(p: &Path) -> Res<String> {
    let mut f = std::fs::File::open(p).map_err(|e| e.to_string())?;
    let (mut b, mut h, mut n) = (vec![0u8; 1 << 20], 0xcbf29ce484222325u64, 0u64);
    loop {
        let k = f.read(&mut b).map_err(|e| e.to_string())?;
        if k == 0 { break }
        for x in &b[..k] { h = (h ^ *x as u64).wrapping_mul(0x100000001b3); }
        n += k as u64;
    }
    if n == 0 { return Err("vide".into()) }
    Ok(format!("up_{h:016x}{n:x}"))
}

/// Codec du son et durée, d'après ffmpeg. (None : pas de son dans ce fichier)
fn probe(p: &Path) -> Res<(Option<String>, f64)> {
    let o = win::hidden("ffmpeg").args(["-hide_banner", "-protocol_whitelist", "file", "-i"]).arg(p).stdin(Stdio::null()).output().map_err(|_| "ffmpeg")?;
    let t = String::from_utf8_lossy(&o.stderr).into_owned();
    if !t.contains("Stream #") { return Err("illisible".into()) }
    let d = re!(r"Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)").captures(&t).map_or(0., |m| m[1].parse::<f64>().unwrap_or(0.) * 3600. + m[2].parse::<f64>().unwrap_or(0.) * 60. + m[3].parse::<f64>().unwrap_or(0.));
    Ok((re!(r"Stream #\S+.*?: Audio: (\w+)").captures(&t).map(|m| m[1].to_string()), d))
}
/// Garde seulement le son, sans le réencoder quand c'est possible.
fn extract(src: &Path) -> Res<(PathBuf, &'static str, f64)> {
    let (codec, dur) = probe(src)?;
    let codec = codec.ok_or("muet")?;
    let (ext, how): (&str, &[&str]) = match codec.as_str() {
        "aac" => ("m4a", &["-c:a", "copy", "-movflags", "+faststart"]),
        "mp3" => ("mp3", &["-c:a", "copy"]),
        "opus" | "vorbis" => ("ogg", &["-c:a", "copy"]),
        "flac" => ("flac", &["-c:a", "copy"]),
        "alac" => ("flac", &["-c:a", "flac"]),
        c if c.starts_with("pcm_") => ("flac", &["-c:a", "flac"]),
        _ => ("mp3", &["-c:a", "libmp3lame", "-q:a", "0"]),
    };
    let out = src.with_extension(ext);
    let mut c = win::hidden("ffmpeg");
    c.args(["-y", "-v", "error", "-protocol_whitelist", "file", "-i"]).arg(src).args(["-map", "0:a:0", "-vn", "-sn", "-dn", "-map_metadata", "-1"]).args(how).arg(&out).stdin(Stdio::null());
    if let Err(e) = media::run(c, 1800) { let _ = std::fs::remove_file(&out); log!("extraction du son : {e}"); return Err("illisible".into()) }
    Ok((out, ext, dur))
}

fn add(q: &Req, f: &Path) -> Res<Value> {
    let j = q.json();
    let id = if is(j.s("id")) && !q.header("x-aura-token").is_empty() { j.s("id").to_string() } else { mark(f)? };      // le téléphone envoie un son déjà extrait : il donne l'identifiant d'origine
    let me = core().who(q);
    let _g = lock(&INDEX);
    let mut ix = load(&index(), json!({}));
    if ix[&id].is_object() && media::downloaded(&id).is_some() {
        if !ix[&id].list("by").iter().any(|b| *b == me.as_str()) { ix[&id]["by"].as_array_mut().ok_or("index")?.push(me.into()); save(&index(), &ix); }
        let mut t = ix[&id]["track"].clone();
        t["dup"] = true.into();
        return Ok(t)
    }
    let ext = j.s("name").rsplit_once('.').map_or(String::new(), |x| x.1.to_lowercase());
    let plain = ["mp3", "m4a", "aac", "ogg", "oga", "opus", "flac", "wav"].iter().find(|e| **e == ext).filter(|_| !j.yes("conv"));
    let (src, ext, dur) = match plain { Some(e) => (f.to_path_buf(), if *e == "oga" { "ogg" } else { *e }, 0.), None => extract(f)? };
    let or = |k, d: &str| { let s = j.cut(k, 200); let s = s.trim(); if s.is_empty() { d.to_string() } else { s.to_string() } };
    let (title, artist) = (or("title", "Sans titre"), or("artist", "Artiste inconnu"));
    std::fs::create_dir_all(dir()).map_err(|e| e.to_string())?;
    let base = media::safe_name(&format!("{artist} - {title}"));
    let to = (1..).map(|n| dir().join(if n > 1 { format!("{base} ({n}).{ext}") } else { format!("{base}.{ext}") })).find(|p| !p.exists()).unwrap();
    if std::fs::rename(&src, &to).is_err() {                                  // Musique sur un autre disque
        let r = std::fs::copy(&src, &to);
        let _ = std::fs::remove_file(&src);
        if r.is_err() { let _ = std::fs::remove_file(&to); return Err("plein".into()) }
    }
    use base64::Engine;
    if let Some(b) = base64::engine::general_purpose::STANDARD.decode(j.s("cover")).ok().filter(|b| b.starts_with(&[0xff, 0xd8])) { let _ = write_safe(&cover_path(&id), &b); }
    let mut t = json!({ "id": id, "title": title, "artist": artist, "duration": if j.f("duration") > 0. { j.f("duration") } else { dur }.round() as i64, "thumb": format!("/api/cover/{id}"), "channel": "", "sq": true, "src": "up", "at": (now() * 1000.).floor() });
    let al = j.cut("album", 200);
    if !al.trim().is_empty() { t["album"] = al.trim().into(); }
    media::register(&id, &to);
    ix[&id] = json!({ "track": t, "by": [me] });
    save(&index(), &ix);
    Ok(t)
}
/// Le profil n'en veut plus. Vrai si personne d'autre ne s'en sert.
pub fn leave(id: &str, me: &str) -> bool {
    let _g = lock(&INDEX);
    let mut ix = load(&index(), json!({}));
    let Some(by) = ix[id]["by"].as_array_mut() else { return true };
    by.retain(|b| *b != me);
    let last = by.is_empty();
    if last { ix.as_object_mut().unwrap().shift_remove(id); let _ = std::fs::remove_file(cover_path(id)); }
    save(&index(), &ix);
    last
}
