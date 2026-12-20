//! Démarre le serveur dans le même programme, en prenant la place de l'ancien serveur Python s'il tourne encore.
use crate::outils::*;
use crate::{PORT, discord, http, jam, media, raccourcis, routes, services, tele, win};
use serde_json::Value;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::atomic::Ordering::SeqCst;
use std::time::Duration;

/// Petite requête vers un serveur de ce PC ; renvoie le code HTTP.
pub fn call(port: u16, path: &str, body: Option<&Value>) -> Option<u16> {
    let mut s = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(800)).ok()?;
    s.set_read_timeout(Some(Duration::from_millis(2500))).ok()?;
    let b = body.map(|b| b.to_string()).unwrap_or_default();
    write!(s, "{} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}", if body.is_some() { "POST" } else { "GET" }, b.len()).ok()?;
    let mut b = [0u8; 64];
    let n = s.read(&mut b).ok()?;
    std::str::from_utf8(&b[..n]).ok()?.split(' ').nth(1)?.parse().ok()
}

/// Vrai quand le serveur répond sur son port.
pub fn start(port: u16, link: Option<Value>) -> bool {
    PORT.store(port, SeqCst);
    let local = env("AURA_LOCAL_ONLY") == "1";
    if call(port, "/api/app/latest", None).is_some() { call(port, "/api/quit", Some(&Value::Null)); sleep(0.9); }        // ancien serveur Python
    for d in ["data", "cache"] { let _ = std::fs::create_dir_all(crate::dir().join(d)); }
    log!("Nightloop {} démarre", services::vname(services::mine()));
    if let Some(l) = link { jam::hand_link(l) }
    let (tx, rx) = std::sync::mpsc::channel();
    spawn(move || http::serve(port, local, routes::route, tx));
    if !rx.recv().unwrap_or(false) { log!("le port {port} est pris"); return false }
    if !local { services::register_links(); services::discovery(); tele::watch(); media::keep_fresh(); services::daily_backup(); }
    raccourcis::start();
    discord::start();
    spawn(|| if !media::ready() && win::ask(win::t("Nightloop a besoin de Python et de yt-dlp (gratuits) pour lire la musique, et ils manquent sur ce PC.\n\nLes installer maintenant ?", "Nightloop needs Python and yt-dlp (free) to play music, and they are missing on this PC.\n\nInstall them now?")) {
        let _ = std::process::Command::new("powershell").args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]).arg(crate::dir().join("outils").join("installer-pc.ps1")).spawn();
    });
    true
}
