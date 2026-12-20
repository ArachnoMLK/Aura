//! Activité Discord (« Écoute Nightloop ») par le tuyau local de Discord, sans compte ni dépendance.
//! Un fil regarde toutes les 2 s ce qui joue et ne renvoie que les changements. Discord fermé : on réessaie toutes les 20 s.
use crate::etat::core;
use crate::outils::*;
use serde_json::{Value, json};
use std::fs::File;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Condvar, Mutex};
use std::time::Duration;

const CLIENT_ID: &str = "1580696518241820745";            // application Discord « Nightloop » (identifiant public, pas un secret)
static ON: AtomicBool = AtomicBool::new(true);
static CONNECTED: AtomicBool = AtomicBool::new(false);
static WAKE: (Mutex<bool>, Condvar) = (Mutex::new(false), Condvar::new());

/// L'état a changé : mise à jour tout de suite.
pub fn poke() { *lock(&WAKE.0) = true; WAKE.1.notify_one(); }
pub fn enable(on: bool) { ON.store(on, SeqCst); poke(); }
pub fn status() -> Value { json!({ "on": ON.load(SeqCst), "connected": CONNECTED.load(SeqCst) }) }

fn send(p: &mut File, op: i32, v: &Value) -> Res<Value> {
    let b = v.to_string();
    let mut f = op.to_le_bytes().to_vec();
    f.extend((b.len() as i32).to_le_bytes());
    f.extend(b.as_bytes());
    let go = |p: &mut File| -> std::io::Result<(i32, Vec<u8>)> {
        p.write_all(&f)?;
        let mut h = [0u8; 8];
        p.read_exact(&mut h)?;
        let n = i32::from_le_bytes(h[4..].try_into().unwrap()).clamp(0, 1 << 20) as usize;
        let mut b = vec![0u8; n];
        p.read_exact(&mut b)?;
        Ok((i32::from_le_bytes(h[..4].try_into().unwrap()), b))
    };
    let (op, b) = go(p).map_err(|e| e.to_string())?;
    let r: Value = serde_json::from_slice(&b).unwrap_or_default();
    if op == 2 || r["evt"] == "ERROR" { return Err("Discord a refusé".into()) }
    Ok(r)
}
fn connect() -> Option<File> {
    (0..10).find_map(|i| {
        let mut p = std::fs::OpenOptions::new().read(true).write(true).open(format!(r"\\.\pipe\discord-ipc-{i}")).ok()?;
        (send(&mut p, 0, &json!({ "v": 1, "client_id": CLIENT_ID })).ok()?["evt"] == "READY").then_some(p)
    })
}
fn activity(st: &Value) -> Value {
    let t = &st["track"];
    if !truthy(t) || st.yes("paused") { return Value::Null }
    let (title, artist, album) = (if t.yes("title") { t.s("title").trim() } else { "Son sans titre" }, t.s("artist").trim(), t.s("album").trim());
    // la ligne vue par tous : « Écoute 🎵 Titre - Artiste - Nightloop » ; « Écoute » est imposé par Discord
    let mut line = format!("🎵{title}{}", if artist.is_empty() { String::new() } else { format!(" - {artist}") });
    if line.chars().count() > 119 { line = cut(&line, 118).trim_end().to_string() + "…"; }
    let mut a = json!({ "type": 2, "details": line + " - Nightloop", "status_display_type": 2 });         // 128 max, 🎵 compte double
    if album.chars().count() >= 2 { a["state"] = cut(album, 128).into(); }
    let dur = if st.yes("duration") { st.f("duration") } else { t.f("duration") };
    if dur > 0. {
        let start = ((now() - st.f("t")) / 2.).round() as i64 * 2000;        // à 2 s près : le son avance de lui-même dans Discord
        a["timestamps"] = json!({ "start": start, "end": start + (dur * 1000.) as i64 });
    }
    a["assets"] = json!({ "large_text": cut(if album.is_empty() { title } else { album }, 128) });
    let th = t.s("thumb");
    if th.starts_with("https://") && th.len() <= 256 { a["assets"]["large_image"] = th.into(); }
    if crate::sources::is_yt(t.s("id")) && !t.yes("ep") { a["buttons"] = json!([{ "label": "Écouter sur YouTube", "url": format!("https://music.youtube.com/watch?v={}", t.s("id")) }]); }
    a
}
/// Même activité, à 3 s près sur la position.
fn close(a: &Value, b: &Value) -> bool {
    if a.is_null() || b.is_null() { return a == b }
    let strip = |x: &Value| { let mut x = x.clone(); x.as_object_mut().map(|o| o.shift_remove("timestamps")); x };
    strip(a) == strip(b) && (a["timestamps"].f("start") - b["timestamps"].f("start")).abs() <= 3000.
}
pub fn start() {
    if env("AURA_NO_DISCORD") == "1" { return }
    spawn(|| {
        let (mut pipe, mut last, mut retry): (Option<File>, Option<Value>, f64) = (None, None, 0.);
        loop {
            let want = if ON.load(SeqCst) { activity(&core().presence()) } else { Value::Null };
            if pipe.is_none() && !want.is_null() && now() >= retry { pipe = connect(); last = None; if pipe.is_none() { retry = now() + 20.; } }
            if let Some(p) = &mut pipe && !last.as_ref().is_some_and(|l| close(&want, l)) {
                if send(p, 1, &json!({ "cmd": "SET_ACTIVITY", "args": { "pid": std::process::id(), "activity": want }, "nonce": hex(16) })).is_ok() { last = Some(want) } else { pipe = None; retry = now() + 5.; }
            }
            CONNECTED.store(pipe.is_some(), SeqCst);
            let g = lock(&WAKE.0);
            let (mut g, _) = WAKE.1.wait_timeout_while(g, Duration::from_secs(2), |w| !*w).unwrap_or_else(|e| e.into_inner());
            *g = false;
        }
    });
}
