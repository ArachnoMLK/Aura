//! Le petit serveur web : une requête entre, une fonction simple répond. Les fils et les flux sont gérés ici.
use axum::body::Body as AxBody;
use axum::extract::{ConnectInfo, Request};
use axum::http::{HeaderMap, Response, StatusCode};
use bytes::Bytes;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::net::{IpAddr, SocketAddr};
use std::path::Path;
use std::time::Duration;
use tokio::sync::mpsc;

pub struct Req { pub method: String, pub path: String, pub query: HashMap<String, String>, pub headers: HeaderMap, pub body: Bytes, pub ip: IpAddr }
impl Req {
    pub fn arg(&self, k: &str) -> &str { self.query.get(k).map_or("", |s| s) }
    pub fn header(&self, k: &str) -> &str { self.headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or("") }
    pub fn cookie(&self, k: &str) -> String {
        self.headers.get_all("cookie").iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';'))
            .filter_map(|c| c.trim().split_once('=')).find(|(n, _)| *n == k).map(|(_, v)| unquote(v.trim_matches('"'))).unwrap_or_default()
    }
    /// Corps JSON ({} s'il est absent ou abîmé).
    pub fn json(&self) -> Value { serde_json::from_slice::<Value>(&self.body).ok().filter(|v| v.is_object()).unwrap_or(json!({})) }
    /// Ce PC (et pas un invité de Jam qui passe par lui).
    pub fn local(&self) -> bool {
        let h = self.header("host");
        let h = h.rsplit_once(':').filter(|x| x.1.bytes().all(|b| b.is_ascii_digit())).map_or(h, |x| x.0);       // un site ne peut pas se faire passer pour ce PC avec son propre nom
        self.ip.is_loopback() && !self.query.contains_key("jk") && ["127.0.0.1", "localhost", "[::1]"].contains(&h)
    }
    /// Depuis la fenêtre de Nightloop de ce PC, pas depuis un autre site ouvert dans le navigateur.
    pub fn own(&self) -> bool { let o = self.header("origin"); self.local() && (o.is_empty() || o == format!("http://{}", self.header("host"))) }
}

pub enum Body { Bytes(Vec<u8>), Read(Box<dyn Read + Send>), Events(Events) }
pub struct Resp { pub status: u16, pub headers: Vec<(&'static str, String)>, pub body: Body }
/// `Err` : réponse d'erreur, la fonction s'arrête là.
pub type R = Result<Resp, Resp>;

impl Resp {
    pub fn new(status: u16, kind: &str, b: impl Into<Vec<u8>>) -> Resp { Resp { status, headers: vec![("content-type", kind.into())], body: Body::Bytes(b.into()) } }
    pub fn html(status: u16, s: String) -> Resp { Resp::new(status, "text/html; charset=utf-8", s) }
    pub fn with(mut self, k: &'static str, v: impl Into<String>) -> Resp { self.headers.retain(|h| h.0 != k || k == "set-cookie"); self.headers.push((k, v.into())); self }
    pub fn status(mut self, s: u16) -> Resp { self.status = s; self }
}
pub fn js(v: Value) -> Resp { Resp::new(200, "application/json", v.to_string()) }
pub fn ok() -> R { Ok(js(json!({ "ok": true }))) }
pub fn abort(code: u16) -> Resp { js(json!({ "error": code })).status(code) }
pub fn need(cond: bool, code: u16) -> Result<(), Resp> { if cond { Ok(()) } else { Err(abort(code)) } }
pub fn redirect(to: &str) -> Resp { Resp::html(302, String::new()).with("location", to) }

/// Flux d'évènements vers une page : se ferme proprement quand la page s'en va.
pub struct Events { pub rx: mpsc::UnboundedReceiver<String>, pub end: Option<Box<dyn FnOnce() + Send>> }
impl Drop for Events { fn drop(&mut self) { if let Some(f) = self.end.take() { std::thread::spawn(f); } } }

pub fn unquote(s: &str) -> String { percent_encoding::percent_decode_str(s).decode_utf8_lossy().into_owned() }
pub fn quote(s: &str) -> String {
    const SAFE: percent_encoding::AsciiSet = percent_encoding::NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'~');
    percent_encoding::utf8_percent_encode(s, &SAFE).to_string()
}

pub fn mime(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8", "js" | "mjs" => "text/javascript; charset=utf-8", "css" => "text/css; charset=utf-8",
        "json" => "application/json", "webmanifest" => "application/manifest+json", "svg" => "image/svg+xml", "png" => "image/png", "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp", "ico" => "image/x-icon", "woff2" => "font/woff2", "woff" => "font/woff", "ttf" => "font/ttf", "wasm" => "application/wasm",
        "mp3" => "audio/mpeg", "m4a" | "mp4" => "audio/mp4", "webm" => "audio/webm", "opus" | "ogg" => "audio/ogg", "aac" => "audio/aac", "wav" => "audio/wav", "flac" => "audio/flac",
        "txt" | "md" => "text/plain; charset=utf-8", _ => "application/octet-stream",
    }
}

/// Envoie un fichier, en entier ou seulement le morceau demandé (avance rapide dans un son).
pub fn file(q: &Req, p: &Path, kind: &str) -> R {
    let mut f = File::open(p).map_err(|_| abort(404))?;
    let m = f.metadata().map_err(|_| abort(404))?;
    need(m.is_file(), 404)?;
    let len = m.len();
    let t = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
    let tag = format!("\"{t:x}-{len:x}\"");
    let base = Resp::new(200, kind, "").with("etag", tag.clone()).with("accept-ranges", "bytes").with("cache-control", "no-cache");
    if q.header("if-none-match") == tag { return Ok(base.status(304)) }
    let range = q.header("range").strip_prefix("bytes=").filter(|r| !r.contains(',')).and_then(|r| r.split_once('-'));
    let (a, b, status) = match range {
        Some((a, b)) if len > 0 && (q.header("if-range").is_empty() || q.header("if-range") == tag) => {
            let (x, y) = (a.parse::<u64>().ok(), b.parse::<u64>().ok());
            match (x, y) {
                (Some(x), y) if x < len => (x, y.unwrap_or(len - 1).min(len - 1), 206),
                (None, Some(n)) if n > 0 => (len.saturating_sub(n), len - 1, 206),
                _ => return Ok(abort(416).with("content-range", format!("bytes */{len}"))),
            }
        }
        _ => (0, len.saturating_sub(1), 200),
    };
    let n = if len == 0 || b < a { 0 } else { b - a + 1 };
    f.seek(SeekFrom::Start(a)).map_err(|_| abort(500))?;
    let mut r = base.status(status).with("content-length", n.to_string());
    if status == 206 { r = r.with("content-range", format!("bytes {a}-{b}/{len}")); }
    r.body = Body::Read(Box::new(f.take(n)));
    Ok(r)
}

fn stream(mut rd: Box<dyn Read + Send>) -> AxBody {
    let (tx, mut rx) = mpsc::channel::<std::io::Result<Bytes>>(4);
    tokio::task::spawn_blocking(move || loop {
        let mut b = vec![0u8; 64 * 1024];
        match rd.read(&mut b) {
            Ok(0) => return,
            Ok(n) => { b.truncate(n); if tx.blocking_send(Ok(b.into())).is_err() { return } }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(e) => { let _ = tx.blocking_send(Err(e)); return }
        }
    });
    let (tx2, rx2) = mpsc::channel(1);
    tokio::spawn(async move {
        loop {
            // 25 s sans rien recevoir : la source est bloquée, on coupe pour que le lecteur réessaie
            let x = tokio::select! { _ = tx2.closed() => return, x = tokio::time::timeout(Duration::from_secs(25), rx.recv()) => x };
            match x {
                Ok(Some(x)) => if tx2.send(x).await.is_err() { return },
                Ok(None) => return,
                Err(_) => { let _ = tx2.send(Err(std::io::ErrorKind::TimedOut.into())).await; return }
            }
        }
    });
    AxBody::from_stream(tokio_stream::wrappers::ReceiverStream::new(rx2))
}

fn events(mut e: Events) -> AxBody {
    let (tx, rx) = mpsc::channel::<Result<Bytes, std::io::Error>>(1);
    tokio::spawn(async move {
        let mut next = String::from("retry: 3000\n\n");
        loop {
            if tx.send(Ok(next.into())).await.is_err() { return }
            next = tokio::select! {
                _ = tx.closed() => return,
                m = e.rx.recv() => match m { Some(m) => format!("data: {m}\n\n"), None => return },
                _ = tokio::time::sleep(Duration::from_secs(15)) => ": ping\n\n".into(),
            };
        }
    });
    AxBody::from_stream(tokio_stream::wrappers::ReceiverStream::new(rx))
}

fn send(r: Resp, head: bool) -> Response<AxBody> {
    let mut b = Response::builder().status(StatusCode::from_u16(r.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR));
    for (k, v) in &r.headers { if let Ok(v) = axum::http::HeaderValue::from_bytes(v.as_bytes()) { b = b.header(*k, v); } }
    let body = if head || r.status == 304 { AxBody::empty() } else { match r.body { Body::Bytes(b) => AxBody::from(b), Body::Read(x) => stream(x), Body::Events(e) => events(e) } };
    b.body(body).unwrap_or_else(|_| Response::new(AxBody::empty()))
}

async fn entry(route: fn(&Req) -> Resp, ConnectInfo(addr): ConnectInfo<SocketAddr>, rq: Request) -> Response<AxBody> {
    let (p, body) = rq.into_parts();
    let Ok(body) = axum::body::to_bytes(body, 9 * 1024 * 1024).await else { return send(abort(413), false) };
    let query = p.uri.query().unwrap_or("").split('&').filter(|s| !s.is_empty()).map(|kv| { let (k, v) = kv.split_once('=').unwrap_or((kv, "")); (unquote(k), unquote(&v.replace('+', " "))) }).collect();
    let ip = match addr.ip() { IpAddr::V6(v) => v.to_ipv4_mapped().map_or(IpAddr::V6(v), IpAddr::V4), v => v };
    let head = p.method == "HEAD";
    let q = Req { method: if head { "GET".into() } else { p.method.to_string() }, path: unquote(p.uri.path()), query, headers: p.headers, body, ip };
    let line = format!("{} {}", q.method, q.path);
    let r = tokio::task::spawn_blocking(move || route(&q)).await.unwrap_or_else(|_| abort(500));
    if r.status >= 400 { crate::log!("{line} -> {}", r.status); }
    send(r, head)
}

/// Ouvre le port et répond jusqu'à la fin du programme. `ready` reçoit vrai dès que le port est à nous.
pub fn serve(port: u16, local_only: bool, route: fn(&Req) -> Resp, ready: std::sync::mpsc::Sender<bool>) {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(4).max_blocking_threads(400).enable_all().build().expect("tokio");
    rt.block_on(async move {
        let host: IpAddr = if local_only { [127, 0, 0, 1].into() } else { [0, 0, 0, 0].into() };
        let mut l = None;
        for _ in 0..24 {                                              // l'ancien serveur met un instant à rendre le port
            match tokio::net::TcpListener::bind((host, port)).await { Ok(x) => { l = Some(x); break } Err(_) => tokio::time::sleep(Duration::from_millis(250)).await }
        }
        let Some(l) = l else { let _ = ready.send(false); return };
        let _ = ready.send(true);
        let app = axum::Router::new().fallback(move |c: ConnectInfo<SocketAddr>, r: Request| entry(route, c, r));
        let _ = axum::serve(l, app.into_make_service_with_connect_info::<SocketAddr>()).await;
    });
}
