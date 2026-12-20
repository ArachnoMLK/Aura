//! Petites choses utiles partout : journal, heure, JSON, hasard, requêtes vers Internet.
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub type Res<T> = Result<T, String>;

#[macro_export]
macro_rules! log { ($($a:tt)*) => { $crate::outils::write_log(&format!($($a)*)) } }
/// Expression régulière compilée une seule fois.
#[macro_export]
macro_rules! re { ($s:expr) => {{ static R: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new(); R.get_or_init(|| regex::Regex::new($s).unwrap()) }} }

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }
pub fn now() -> f64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0., |d| d.as_secs_f64()) }
pub fn data() -> PathBuf { crate::dir().join("data") }
pub fn cache() -> PathBuf { crate::dir().join("cache") }
pub fn env(k: &str) -> String { std::env::var(k).unwrap_or_default() }

/// Journal (data/server.log), remis à zéro à chaque démarrage.
pub fn write_log(s: &str) {
    static F: OnceLock<Mutex<Option<std::fs::File>>> = OnceLock::new();
    let f = F.get_or_init(|| { let _ = std::fs::create_dir_all(data()); Mutex::new(std::fs::File::create(data().join("server.log")).ok()) });
    let t = local_time(now());
    if let Some(f) = lock(f).as_mut() { let _ = writeln!(f, "{:02}:{:02}:{:02} {s}", t.3, t.4, t.5); }
}

/// Date et heure locales : année, mois, jour, heure, minute, seconde.
pub fn local_time(t: f64) -> (i32, u32, u32, u32, u32, u32) {
    use windows::Win32::System::Time::*;
    let ft = (t * 1e7) as u64 + 116_444_736_000_000_000;
    let f = windows::Win32::Foundation::FILETIME { dwLowDateTime: ft as u32, dwHighDateTime: (ft >> 32) as u32 };
    let (mut u, mut l) = Default::default();
    unsafe { let _ = FileTimeToSystemTime(&f, &mut u); let _ = SystemTimeToTzSpecificLocalTime(None, &u, &mut l); }
    (l.wYear as i32, l.wMonth as u32, l.wDay as u32, l.wHour as u32, l.wMinute as u32, l.wSecond as u32)
}
pub fn day(t: f64) -> String { let d = local_time(t); format!("{}-{:02}-{:02}", d.0, d.1, d.2) }
pub fn clock(t: f64) -> String { let d = local_time(t); format!("{:02}{:02}{:02}", d.3, d.4, d.5) }

// ---------------------------------------------------------------- JSON
pub fn load(p: &Path, or: Value) -> Value { std::fs::read(p).ok().and_then(|b| serde_json::from_slice(b.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&b)).ok()).unwrap_or(or) }
/// Écrit à côté puis remplace : un arrêt brutal ne laisse jamais un fichier à moitié écrit.
pub fn save(p: &Path, v: &Value) { if let Err(e) = write_safe(p, v.to_string().as_bytes()) { log!("écriture de {} impossible : {e}", p.display()) } }
pub fn write_safe(p: &Path, b: &[u8]) -> std::io::Result<()> {
    if let Some(d) = p.parent() { std::fs::create_dir_all(d)?; }
    let tmp = PathBuf::from(format!("{}.tmp", p.display()));
    { let mut f = std::fs::File::create(&tmp)?; f.write_all(b)?; f.sync_all()?; }
    for i in 0.. { match std::fs::rename(&tmp, p) { Err(_) if i < 8 => std::thread::sleep(Duration::from_millis(60)), r => return r } }
    unreachable!()
}
pub trait Json {
    /// Texte, ou "" si absent.
    fn s(&self, k: &str) -> &str;
    /// Nombre (accepte « "12" »), ou 0.
    fn f(&self, k: &str) -> f64;
    /// Vrai comme en Python : présent, non vide, différent de 0.
    fn yes(&self, k: &str) -> bool;
    fn list(&self, k: &str) -> &[Value];
    /// Texte d'une valeur quelconque, coupé à n caractères.
    fn cut(&self, k: &str, n: usize) -> String;
}
impl Json for Value {
    fn s(&self, k: &str) -> &str { self[k].as_str().unwrap_or("") }
    fn f(&self, k: &str) -> f64 { num(&self[k]) }
    fn yes(&self, k: &str) -> bool { truthy(&self[k]) }
    fn list(&self, k: &str) -> &[Value] { self[k].as_array().map_or(&[], |a| a) }
    fn cut(&self, k: &str, n: usize) -> String { cut(&match &self[k] { Value::String(s) => s.clone(), Value::Null | Value::Bool(false) => String::new(), v => v.to_string() }, n) }
}
pub fn num(v: &Value) -> f64 { v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())).filter(|x| x.is_finite()).unwrap_or(0.) }
pub fn truthy(v: &Value) -> bool { match v { Value::Null => false, Value::Bool(b) => *b, Value::Number(n) => n.as_f64() != Some(0.), Value::String(s) => !s.is_empty(), Value::Array(a) => !a.is_empty(), Value::Object(o) => !o.is_empty() } }
pub fn cut(s: &str, n: usize) -> String { s.chars().take(n).collect() }
/// Ne garde que les clés voulues, si elles ont une valeur.
pub fn pick(v: &Value, keys: &[&str]) -> Value { let mut o = json!({}); for k in keys { if !v[*k].is_null() { o[*k] = v[*k].clone(); } } o }

// ---------------------------------------------------------------- hasard
pub fn random(n: usize) -> Vec<u8> { let mut b = vec![0u8; n]; getrandom::fill(&mut b).expect("hasard"); b }
pub fn hex(n: usize) -> String { random(n).iter().map(|b| format!("{b:02x}")).collect() }
pub fn below(n: usize) -> usize { (u64::from_le_bytes(random(8).try_into().unwrap()) % n.max(1) as u64) as usize }
pub fn token(n: usize) -> String { use base64::Engine; base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random(n)) }
pub fn shuffle<T>(v: &mut [T]) { for i in (1..v.len()).rev() { v.swap(i, below(i + 1)); } }
/// Comparaison en temps constant (codes et jetons).
pub fn same(a: &str, b: &str) -> bool { a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |x, (a, b)| x | (a ^ b)) == 0 }

// ---------------------------------------------------------------- mémoire des réponses
pub fn cached(key: String, ttl: u64, f: impl FnOnce() -> Res<Value>) -> Res<Value> {
    static C: Mutex<Option<HashMap<String, (Instant, Value)>>> = Mutex::new(None);
    if let Some((t, v)) = lock(&C).get_or_insert_default().get(&key) && *t > Instant::now() { return Ok(v.clone()) }
    let v = f()?;
    let mut c = lock(&C);
    let c = c.get_or_insert_default();
    if c.len() > 150 { let n = Instant::now(); c.retain(|_, (t, _)| *t > n); }
    c.insert(key, (Instant::now() + Duration::from_secs(ttl), v.clone()));
    Ok(v)
}

// ---------------------------------------------------------------- Internet
pub const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
pub fn agent(v4: bool) -> &'static ureq::Agent {
    static A: [OnceLock<ureq::Agent>; 2] = [const { OnceLock::new() }; 2];
    A[v4 as usize].get_or_init(|| ureq::Agent::config_builder()
        .tls_config(ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build())
        .ip_family(if v4 { ureq::config::IpFamily::Ipv4Only } else { ureq::config::IpFamily::Any })
        .timeout_connect(Some(Duration::from_secs(10))).timeout_recv_response(Some(Duration::from_secs(20))).user_agent(UA).build().into())
}
pub type Web = ureq::http::Response<ureq::Body>;
pub fn get(url: &str, headers: &[(&str, &str)], secs: u64) -> Result<Web, ureq::Error> {
    let mut r = agent(false).get(url).config().timeout_global(Some(Duration::from_secs(secs))).build();
    for (k, v) in headers { r = r.header(*k, *v); }
    r.call()
}
pub fn bytes(r: Web, max: u64) -> Res<Vec<u8>> { let mut b = vec![]; r.into_body().into_reader().take(max).read_to_end(&mut b).map_err(|e| e.to_string())?; Ok(b) }
pub fn get_text(url: &str, secs: u64) -> Res<String> { Ok(String::from_utf8_lossy(&bytes(get(url, &[], secs).map_err(|e| e.to_string())?, 40 << 20)?).into_owned()) }
pub fn get_json(url: &str, secs: u64) -> Res<Value> { serde_json::from_str(&get_text(url, secs)?).map_err(|e| e.to_string()) }
pub fn post_json(url: &str, body: &Value, headers: &[(&str, &str)], secs: u64) -> Res<Value> {
    let mut r = agent(false).post(url).config().timeout_global(Some(Duration::from_secs(secs))).build().header("content-type", "application/json");
    for (k, v) in headers { r = r.header(*k, *v); }
    serde_json::from_slice(&bytes(r.send(body.to_string().as_bytes()).map_err(|e| e.to_string())?, 40 << 20)?).map_err(|e| e.to_string())
}
pub fn online() -> bool { ["https://www.gstatic.com/generate_204", "https://1.1.1.1/cdn-cgi/trace"].iter().any(|u| get(u, &[], 4).is_ok()) }

/// Adresse de ce PC sur le réseau, telle que la voit `to` (aucun paquet n'est envoyé).
pub fn ip_for(to: &str) -> String {
    std::net::UdpSocket::bind("0.0.0.0:0").and_then(|s| { s.connect((to, 9))?; s.local_addr() }).map_or("127.0.0.1".into(), |a| a.ip().to_string())
}
pub fn lan_ip() -> String { ip_for("10.255.255.255") }
pub fn spawn(f: impl FnOnce() + Send + 'static) { std::thread::spawn(f); }
pub fn sleep(secs: f64) { std::thread::sleep(Duration::from_secs_f64(secs.max(0.))); }
