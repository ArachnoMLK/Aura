//! Démarre et arrête le serveur de Nightloop.
use crate::{dir, win};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::Duration;

/// Petite requête vers notre propre serveur ; renvoie le code HTTP.
fn call(port: u16, method: &str, path: &str) -> Option<u16> {
    let mut s = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(800)).ok()?;
    s.set_read_timeout(Some(Duration::from_millis(2500))).ok()?;
    write!(s, "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").ok()?;
    let mut b = [0u8; 64];
    let n = s.read(&mut b).ok()?;
    std::str::from_utf8(&b[..n]).ok()?.split(' ').nth(1)?.parse().ok()
}
pub fn alive(port: u16) -> bool { call(port, "GET", "/api/app/latest").is_some() }
pub fn quit(port: u16) { call(port, "POST", "/api/quit"); }

fn works(py: &str) -> bool { win::hidden(py).args(["-c", "import sys; sys.exit(sys.version_info < (3, 9))"]).status().is_ok_and(|s| s.success()) }

pub fn ensure(port: u16) -> bool {
    if alive(port) { return true }
    let install = |why: &str| {
        if win::ask(why) { let _ = std::process::Command::new("powershell").args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]).arg(dir().join("outils").join("installer-pc.ps1")).spawn(); }
        false
    };
    let saved = std::fs::read_to_string(dir().join("python.txt")).unwrap_or_default();
    let Some(py) = [saved.trim(), "python"].into_iter().find(|p| !p.is_empty() && works(p)).map(String::from) else {
        return install("Nightloop a besoin de Python (gratuit), et il n'est pas installé sur ce PC.\n\nL'installer maintenant ?");
    };
    let _ = std::fs::create_dir_all(dir().join("data"));
    let Ok(log) = std::fs::File::create(dir().join("data").join("server.log")) else { return false };
    let Ok(log2) = log.try_clone() else { return false };
    let _ = win::hidden(&py).arg("server.py").current_dir(dir()).env("PYTHONIOENCODING", "utf-8").env("AURA_NO_BROWSER", "1").stdout(log).stderr(log2).spawn();
    for _ in 0..90 { std::thread::sleep(Duration::from_millis(500)); if alive(port) { return true } }
    install("Nightloop n'a pas réussi à démarrer (détails dans data\\server.log).\n\nRelancer l'installation pour réparer ?")
}
