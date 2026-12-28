//! Journal d'écoutes, sauvegardes, mises à jour, envoi par câble USB, infos sur ce PC, liens aura://, découverte sur le réseau.
use crate::etat::core;
use crate::outils::*;
use crate::{PORT, jam, media, win};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

// ---------------------------------------------------------------- journal d'écoutes (recommandations)
// Une ligne par évènement, jamais modifiée. Chaque appareil envoie ce que le PC n'a pas et reçoit ce qu'il n'a pas.
// Chaque évènement a un identifiant unique : rien n'est perdu ni compté deux fois.
const KEEP: usize = 25000;                 // un nouvel appareil reçoit les écoutes récentes (et toutes les fiches de titres)
const PART: usize = 1500;
struct Taste { path: PathBuf, ev: Vec<Value>, ids: HashSet<String>, cut: f64, epoch: String }
impl Taste {
    fn open(pid: &str) -> Taste {
        let mut b = Taste { path: data().join("taste").join(format!("{pid}.jsonl")), ev: vec![], ids: HashSet::new(), cut: 0., epoch: hex(4) };
        let Ok(t) = std::fs::read(&b.path) else { b.rewrite(); return b };
        for l in t.split(|c| *c == b'\n') {
            let Ok(e) = serde_json::from_slice::<Value>(l) else { continue };          // ligne coupée (PC éteint pendant l'écriture)
            if e.yes("epoch") { b.epoch = e.s("epoch").into(); }
            else if e["i"].is_string() && e["k"].is_string() && e["t"].is_number() && b.ids.insert(e.s("i").into()) { if e["k"] == "x" { b.cut = b.cut.max(e.f("t")); } b.ev.push(e); }
        }
        b
    }
    fn rewrite(&self) {
        let mut s = json!({ "epoch": self.epoch }).to_string() + "\n";
        for e in &self.ev { s += &e.to_string(); s.push('\n'); }
        if let Err(e) = write_safe(&self.path, s.as_bytes()) { log!("journal d'écoutes : {e}") }
    }
}
/// -> (réponse, nombre d'évènements nouveaux)
pub fn taste(pid: &str, body: &Value) -> (Value, usize) {
    static MEM: Mutex<Option<HashMap<String, Taste>>> = Mutex::new(None);
    let mut m = lock(&MEM);
    let b = m.get_or_insert_default().entry(pid.into()).or_insert_with(|| Taste::open(pid));
    let mut new = vec![];
    for e in body.list("ev") {
        let k = e.s("k");
        let id = e.s("i");
        if id.is_empty() || id.len() > 80 || !["p", "m", "f", "s", "x"].contains(&k) || !e["t"].is_number() || e.to_string().len() >= 3000 { continue }
        if k != "x" && e.f("t") <= b.cut || !b.ids.insert(id.into()) { continue }           // écouté avant un « tout effacer », ou déjà connu
        new.push(e.clone());
    }
    let n = new.len();
    if n > 0 {
        let wipe = new.iter().filter(|e| e["k"] == "x").map(|e| e.f("t")).fold(None, |a: Option<f64>, t| Some(a.map_or(t, |a| a.max(t))));
        let text: String = new.iter().map(|e| format!("\n{e}")).collect::<String>() + "\n";
        b.ev.extend(new);
        if let Some(t) = wipe {
            b.cut = b.cut.max(t);
            let c = b.cut;
            b.ev.retain(|e| e["k"] == "x" || e.f("t") > c);
            b.ids = b.ev.iter().map(|e| e.s("i").to_string()).collect();
            b.epoch = hex(4);
            b.rewrite();
        } else if let Err(e) = std::fs::OpenOptions::new().append(true).create(true).open(&b.path).and_then(|mut f| f.write_all(text.as_bytes())) { log!("journal d'écoutes : {e}") }
    }
    let cur = if body.s("epoch") == b.epoch { body["cur"].as_u64().unwrap_or(0) as usize } else { 0 };
    let mut i = if cur <= b.ev.len() { cur } else { 0 };
    let old = b.ev.len().saturating_sub(KEEP);
    let mut out = vec![];
    while i < b.ev.len() && out.len() < PART {
        let e = &b.ev[i];
        if i >= old || "msx".contains(e.s("k")) { out.push(e.clone()); }
        i += 1;
    }
    (json!({ "epoch": b.epoch, "cur": i, "more": i < b.ev.len(), "ev": out }), n)
}

// ---------------------------------------------------------------- sauvegardes : un zip par jour, les 10 derniers gardés
// Jamais dedans : config.json (jeton d'appairage), journal, cache audio.
fn bdir() -> PathBuf { data().join("sauvegardes") }
fn good(n: &str) -> bool { re!(r"^aura-\d{4}-\d{2}-\d{2}(-\d{6})?\.zip$").is_match(n) }
pub fn backups() -> Vec<Value> {
    let mut l: Vec<(String, f64, u64)> = std::fs::read_dir(bdir()).into_iter().flatten().flatten().filter_map(|e| {
        let (n, m) = (e.file_name().to_string_lossy().into_owned(), e.metadata().ok()?);
        good(&n).then(|| (n, m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0., |d| d.as_secs_f64()), m.len()))
    }).collect();
    l.sort_by(|a, b| b.0.cmp(&a.0));
    l.into_iter().map(|(n, at, z)| json!({ "name": n, "at": at, "size": z })).collect()
}
pub fn backup(tag: &str) -> Res<String> {
    static L: Mutex<()> = Mutex::new(());
    let _g = lock(&L);
    let er = |e: &dyn std::fmt::Display| e.to_string();
    std::fs::create_dir_all(bdir()).map_err(|e| er(&e))?;
    let name = format!("aura-{}{tag}.zip", day(now()));
    let tmp = bdir().join(format!("{name}.part"));
    let mut z = zip::ZipWriter::new(std::fs::File::create(&tmp).map_err(|e| er(&e))?);
    let mut files: Vec<(String, PathBuf)> = vec![];
    for d in ["lib", "taste"] { for e in std::fs::read_dir(data().join(d)).into_iter().flatten().flatten() { let n = e.file_name().to_string_lossy().into_owned(); if (n.ends_with(".json") || n.ends_with(".jsonl")) && !n.contains(".backup") { files.push((format!("{d}/{n}"), e.path())); } } }
    for n in ["profiles.json", "downloads.json", "perso.json"] { files.push((n.into(), data().join(n))); }
    for (n, p) in files {
        let Ok(b) = std::fs::read(&p) else { continue };
        if n.ends_with(".json") && serde_json::from_slice::<Value>(&b).is_err() { continue }       // un fichier abîmé n'écrase pas une bonne sauvegarde
        z.start_file(n, zip::write::SimpleFileOptions::default()).map_err(|e| er(&e))?;
        z.write_all(&b).map_err(|e| er(&e))?;
    }
    z.finish().map_err(|e| er(&e))?;
    std::fs::rename(&tmp, bdir().join(&name)).map_err(|e| er(&e))?;
    for old in backups().iter().skip(10) { let _ = std::fs::remove_file(bdir().join(old.s("name"))); }
    Ok(name)
}
/// Remet les bibliothèques et les goûts d'une sauvegarde (l'état actuel est sauvegardé avant). Nightloop doit redémarrer ensuite.
pub fn restore(name: &str) -> Res<usize> {
    if !good(name) { return Err("sauvegarde inconnue".into()) }
    let mut z = zip::ZipArchive::new(std::fs::File::open(bdir().join(name)).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let mut items = vec![];
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        let n = f.name().map_err(|e| e.to_string())?.into_owned();
        if !re!(r"^(lib|taste)/[\w-]+\.jsonl?$").is_match(&n) { continue }
        let mut b = vec![];
        f.read_to_end(&mut b).map_err(|e| e.to_string())?;
        if n.ends_with(".json") { serde_json::from_slice::<Value>(&b).map_err(|_| "sauvegarde abîmée")?; }
        items.push((n, b));
    }
    if !items.iter().any(|i| i.0.starts_with("lib/")) { return Err("sauvegarde vide".into()) }
    backup(&format!("-{}", clock(now())))?;
    for (n, b) in &items { write_safe(&data().join(n), b).map_err(|e| e.to_string())?; }
    Ok(items.len())
}
pub fn daily_backup() {
    spawn(|| {
        sleep(90.);
        loop {
            let d = format!("aura-{}", day(now()));
            if !backups().iter().any(|b| b.s("name").starts_with(&d)) { match backup("") { Ok(n) => log!("sauvegarde : {n}"), Err(e) => log!("sauvegarde impossible : {e}") } }
            sleep(3600.);
        }
    });
}

// ---------------------------------------------------------------- mises à jour depuis GitHub
const REPO: &str = "https://api.github.com/repos/ArachnoMLK/Aura/releases";
const PACK: &str = "Nightloop-windows.zip";
/// Numéro affiché : les versions 1.0 à 1.59, puis 2.0 à partir du numéro interne 60 (les étiquettes GitHub restent v1.<numéro>).
pub fn vname(code: i64) -> String { if code >= 60 { format!("2.{}", code - 60) } else { format!("1.{code}") } }
pub fn mine() -> i64 { std::fs::read_to_string(crate::dir().join("android").join("version.txt")).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0) }
fn code_of(r: &Value) -> Option<i64> { if r.yes("draft") { None } else { r.s("tag_name").strip_prefix("v1.")?.parse().ok() } }
fn latest(force: bool, beta: bool) -> Res<Value> {
    static L: Mutex<Option<(f64, bool, Value)>> = Mutex::new(None);
    let mut l = lock(&L);
    if !force && let Some((t, b, v)) = &*l && now() - t < 600. && *b == beta { return Ok(v.clone()) }
    let v = if beta { get_json(&format!("{REPO}?per_page=15"), 12)?.as_array().into_iter().flatten().filter(|r| code_of(r).is_some()).max_by_key(|r| code_of(r)).cloned().unwrap_or_default() } else { get_json(&format!("{REPO}/latest"), 12)? };
    if code_of(&v).is_none() { return Err("version GitHub illisible".into()) }
    *l = Some((now(), beta, v.clone()));
    Ok(v)
}
pub fn update_check(force: bool, beta: bool) -> Res<Value> {
    let r = latest(force, beta)?;
    let (code, m) = (code_of(&r).unwrap(), mine());
    // un dossier Git est une copie de travail : on ne l'écrase jamais
    Ok(json!({ "mine": m, "code": code, "name": vname(code), "available": code > m, "pre": r.yes("prerelease"), "dev": crate::dir().join(".git").exists() }))
}
/// Télécharge la dernière version et remplace les fichiers ; l'ancienne est gardée dans data/version-precedente.
pub fn update_install(beta: bool) -> Res<i64> {
    let st = update_check(true, beta)?;
    if st.yes("dev") { return Err("ce dossier est une copie Git, mets-le à jour avec « git pull »".into()) }
    if !st.yes("available") { return Err("Nightloop est déjà à jour".into()) }
    let r = latest(false, beta)?;
    let url = r.list("assets").iter().find(|a| a.s("name") == PACK).map(|a| a.s("browser_download_url").to_string()).ok_or("cette version n'a pas de fichier pour Windows")?;
    if !url.starts_with("https://github.com/ArachnoMLK/Aura/releases/download/") { return Err("adresse inattendue".into()) }
    let pack = bytes(get(&url, &[], 600).map_err(|e| e.to_string())?, 200 << 20)?;
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(pack)).map_err(|e| e.to_string())?;
    let root = crate::dir();
    let mut files: Vec<(PathBuf, Vec<u8>)> = vec![];
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        if f.is_dir() { continue }
        let p = f.enclosed_name().ok_or("archive invalide")?;
        let head = p.components().next().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).unwrap_or_default();
        if ["data", "cache", "python.txt", ".git"].contains(&head.as_str()) { continue }                   // jamais touchés par une mise à jour
        let mut b = vec![];
        f.read_to_end(&mut b).map_err(|e| e.to_string())?;
        files.push((p, b));
    }
    for need in ["Nightloop.exe", "static/app.js", "android/version.txt"] { if !files.iter().any(|f| f.0 == Path::new(need)) { return Err("archive incomplète".into()) } }
    let old = data().join("version-precedente");
    let _ = std::fs::remove_dir_all(&old);
    let mut done: Vec<(PathBuf, Option<PathBuf>)> = vec![];
    let mut put = |rel: &Path, b: &[u8]| -> std::io::Result<()> {
        let (dst, bak) = (root.join(rel), old.join(rel));
        if std::fs::read(&dst).is_ok_and(|x| x == b) { return Ok(()) }
        std::fs::create_dir_all(dst.parent().unwrap())?;
        let had = dst.exists();
        if had {
            std::fs::create_dir_all(bak.parent().unwrap())?;
            std::fs::copy(&dst, &bak)?;
            if let Some("exe" | "dll") = dst.extension().and_then(|e| e.to_str()) {     // en cours d'utilisation : Windows accepte de le renommer, pas de l'écraser
                let aside = dst.with_extension("ancien");
                let _ = std::fs::remove_file(&aside);
                std::fs::rename(&dst, aside)?;
            }
        }
        done.push((dst.clone(), had.then_some(bak)));
        std::fs::write(&dst, b)
    };
    let r = files.iter().try_for_each(|(p, b)| put(p, b));
    if let Err(e) = r {                                                    // échec en cours de route : on remet l'ancienne version
        for (dst, bak) in done { match bak { Some(b) => { let _ = std::fs::copy(b, &dst); } None => { let _ = std::fs::remove_file(&dst); } } }
        return Err(e.to_string())
    }
    for n in ["Aura.apk", "Aura.apk.idsig"] { let _ = std::fs::remove_file(root.join("android").join(n)); }        // l'ancien APK ne correspond plus : les téléphones prendront celui de GitHub
    Ok(st.f("code") as i64)
}
/// Relance Nightloop quelques secondes après l'arrêt de cette copie.
pub fn restart() {
    if env("AURA_NO_RESTART") == "1" { return }
    if let Ok(me) = std::env::current_exe() {
        let exe = if crate::dir().join("Nightloop.exe").is_file() { crate::dir().join("Nightloop.exe") } else { me };
        let _ = win::hidden(&exe.to_string_lossy()).arg("--relance").current_dir(crate::dir()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
    }
    spawn(|| { sleep(0.5); crate::quit() });
}

// ---------------------------------------------------------------- envoi par câble USB (PC -> téléphone)
// Les titres sont copiés (adb) dans le dossier privé de l'appli, qui les importe seule (<id>.json déposé en dernier).
const REMOTE: &str = "/sdcard/Android/data/com.aura.app/files/usb";
static USB: Mutex<Value> = Mutex::new(Value::Null);
static HAVE: Mutex<Option<HashSet<String>>> = Mutex::new(None);
static STOP: AtomicBool = AtomicBool::new(false);
pub fn usb_status() -> Value { let mut s = lock(&USB); if s.is_null() { *s = json!({ "state": "idle", "done": 0, "errors": 0, "skipped": 0, "total": 0, "device": "", "error": null, "seen": true }); } s.clone() }
pub fn usb_stop() { STOP.store(true, SeqCst) }
pub fn usb_seen() { usb_status(); lock(&USB)["seen"] = true.into(); }
pub fn phone_has(ids: &[Value]) -> usize { let mut h = lock(&HAVE); let h = h.get_or_insert_default(); h.extend(ids.iter().take(20000).filter_map(|x| x.as_str()).map(String::from)); h.len() }
fn plus(k: &str) { let mut s = lock(&USB); s[k] = (s.f(k) as i64 + 1).into(); }
fn find_adb() -> Option<String> {
    let home = PathBuf::from(env("USERPROFILE")).join("Documents");
    let tail = |p: &Path| p.join("platform-tools").join("adb.exe");
    let dirs = |p: &Path| std::fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect::<Vec<_>>();
    let mut c = vec![crate::dir().join("outils").join("platform-tools").join("adb.exe"), tail(&PathBuf::from(env("LOCALAPPDATA")).join("Android").join("Sdk"))];
    c.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).map(|p| p.join("adb.exe")));
    for d in dirs(&home) { c.push(tail(&d)); for e in dirs(&d) { c.push(tail(&e)); } }
    c.into_iter().find(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned())
}
fn adb(exe: &str, args: &[&str], secs: u64) -> Res<String> { let mut c = win::hidden(exe); c.args(args).stdin(Stdio::null()); media::run(c, secs) }
pub fn usb_start(tracks: Vec<Value>) -> Value {
    let cur = usb_status();
    if cur["state"] == "running" { let mut c = cur; c["error"] = "Un envoi est déjà en cours.".into(); return c }
    let Some(exe) = find_adb() else { return json!({ "error": "Outil adb introuvable sur ce PC (dossier platform-tools)." }) };
    let out = match adb(&exe, &["devices", "-l"], 15) { Ok(o) => o, Err(e) => return json!({ "error": format!("adb ne répond pas : {e}") }) };
    let Some(d) = out.lines().skip(1).find(|l| l.contains("\tdevice") || l.contains(" device ")) else { return json!({ "error": "Aucun téléphone branché. Branche-le en USB, déverrouille-le et autorise le débogage USB." }) };
    let model = d.split_whitespace().find_map(|p| p.strip_prefix("model:")).map_or("ton téléphone".into(), |m| m.replace('_', " "));
    *lock(&USB) = json!({ "state": "running", "done": 0, "errors": 0, "skipped": 0, "total": 0, "device": model, "error": null, "seen": false });
    STOP.store(false, SeqCst);
    spawn(move || { let r = usb_run(&exe, tracks); let mut s = lock(&USB); match r { Ok(()) => s["state"] = "done".into(), Err(e) => { s["state"] = "error".into(); s["error"] = cut(&e, 200).into(); } } });
    usb_status()
}
fn usb_run(exe: &str, tracks: Vec<Value>) -> Res<()> {
    adb(exe, &["shell", "mkdir", "-p", REMOTE], 20)?;
    let there: HashSet<String> = adb(exe, &["shell", "ls", REMOTE], 30)?.split_whitespace().map(String::from).collect();
    let mut seen = HashSet::new();
    let mut todo = vec![];
    for t in tracks {
        let id = t.s("id").to_string();
        if !seen.insert(id.clone()) { continue }
        if lock(&HAVE).get_or_insert_default().contains(&id) || there.contains(&format!("{id}.json")) { plus("skipped") } else { todo.push(t) }
    }
    lock(&USB)["total"] = todo.len().into();
    let tmp = std::env::temp_dir().join(format!("nightloop-usb-{}", hex(4)));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let next = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|s| for _ in 0..4 { s.spawn(|| {
        while !STOP.load(SeqCst) && let Some(t) = todo.get(next.fetch_add(1, SeqCst)) {
            let id = t.s("id");
            let one = || -> Res<()> {
                let p = media::fetch(id).or_else(|| media::downloaded(id)).ok_or("téléchargement raté")?;
                let ext = p.extension().map_or("m4a".into(), |e| e.to_string_lossy().to_lowercase());
                let name = format!("{id}.{ext}");
                adb(exe, &["push", &p.to_string_lossy(), &format!("{REMOTE}/{name}")], 300)?;
                let mut m = pick(t, &["title", "artist", "thumb", "duration", "channel", "album", "albumId", "artistId", "sq", "vt", "src", "ep", "podcastId"]);
                m["file"] = name.into();
                m["size"] = p.metadata().map_or(0, |m| m.len()).into();
                m["mime"] = crate::http::mime(&p).into();
                let jp = tmp.join(format!("{id}.json"));
                std::fs::write(&jp, m.to_string()).map_err(|e| e.to_string())?;
                adb(exe, &["push", &jp.to_string_lossy(), &format!("{REMOTE}/{id}.json")], 120)?;       // en dernier = fichier complet
                lock(&HAVE).get_or_insert_default().insert(id.into());
                Ok(())
            };
            match one() { Ok(()) => plus("done"), Err(e) => { log!("usb {id} : {e}"); plus("errors") } }
        }
    }); });
    let _ = std::fs::remove_dir_all(tmp);
    Ok(())
}

// ---------------------------------------------------------------- ce PC, pour « Signaler un problème » (aucun nom de PC ni d'utilisateur)
fn outputs() -> Vec<String> {
    let base = r"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render";
    let mut l: Vec<String> = win::reg_keys(base).into_iter().filter(|k| win::reg_num(&format!(r"{base}\{k}"), "DeviceState") == Some(1)).map(|k| {
        let p = format!(r"{base}\{k}\Properties");
        // un nom inconnu peut être un nom choisi par la personne : seules les marques connues sont gardées
        let (name, drv) = (win::reg_text(&p, "{a45c254e-df1c-4efd-8020-67d146a850e0},2"), win::reg_text(&p, "{b3f8fa53-0004-438e-9003-51a46e139bfc},6"));
        let kind = re!(r"(?i)haut-parleur|speaker|casque|headphone|headset|écouteur|earphone|num[ée]rique|digital|hdmi|spdif|écran|monitor").find(&name).map_or("Autre".into(), |m| { let s = m.as_str().to_lowercase(); let mut c = s.chars(); c.next().map_or(String::new(), |f| f.to_uppercase().chain(c).collect()) });
        let brand = re!(r"(?i)Realtek|NVIDIA|Intel|AMD|USB|Focusrite|Steinberg|Logitech|SteelSeries|HyperX|Razer|Corsair|Sony|JBL|Bose|Samsung|Apple|VB-Audio|Voicemeeter").find(&drv);
        brand.map_or(kind.clone(), |b| format!("{kind} ({})", b.as_str()))
    }).collect();
    l.sort(); l.dedup(); l.truncate(8);
    l
}
pub fn device() -> Value {
    let build: u32 = win::reg_text(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion", "CurrentBuildNumber").parse().unwrap_or(0);
    let bios = r"HARDWARE\DESCRIPTION\System\BIOS";
    let (all, free) = win::memory();
    json!({ "os": format!("Windows {} ({build})", if build >= 22000 { 11 } else { 10 }), "modele": cut(format!("{} {}", win::reg_text(bios, "SystemManufacturer"), win::reg_text(bios, "SystemFamily")).trim(), 60),
        "puce": win::reg_text(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString").trim(), "ram_go": all, "ram_libre_go": free, "sorties": outputs() })
}
/// Fin du journal pour le rapport de problème (chemins perso et jetons masqués).
pub fn errlog() -> Value {
    let t = std::fs::read(data().join("server.log")).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let l: Vec<&str> = t.lines().collect();
    let s = l[l.len().saturating_sub(80)..].join("\n").replace(&env("USERPROFILE"), "~");
    json!({ "v": mine(), "log": re!(r#"(?i)(token|pin|key|jk)=[^&\s"]+"#).replace_all(&s, "$1=…") })
}

// ---------------------------------------------------------------- liens aura:// et découverte
/// Windows : les liens aura:// (invitation à une Jam, son partagé) ouvrent l'appli.
pub fn register_links() {
    let Ok(me) = std::env::current_exe() else { return };
    let cmd = format!("\"{}\" \"%1\"", me.display());
    for (p, n, v) in [(r"Software\Classes\aura", "", "URL:Nightloop"), (r"Software\Classes\aura", "URL Protocol", ""), (r"Software\Classes\aura\shell\open\command", "", &cmd)] { win::reg_set(p, n, v); }
}
/// aura://jam/<adresse>/<code> ou aura://s/<identifiant> -> (adresse de l'API, corps à envoyer).
pub fn parse_link(l: &str) -> Option<(&'static str, Value)> {
    if let Some(m) = re!(r"^aura://jam/([\d.]{7,15}:\d{2,5})/([A-Z0-9]{6})/?$").captures(l) { return Some(("/api/jam/open", json!({ "url": format!("http://{}/jam/{}", &m[1], &m[2]) }))) }
    re!(r"^aura://s/([\w-]{11})/?$").captures(l).map(|m| ("/api/song/open", json!({ "id": &m[1] })))
}
/// Répond aux appareils Nightloop qui cherchent le PC sur le réseau local (UDP 5174).
pub fn discovery() {
    spawn(|| {
        let s = match std::net::UdpSocket::bind("0.0.0.0:5174") { Ok(s) => s, Err(e) => { log!("découverte indisponible : {e}"); return } };
        let mut b = [0u8; 256];
        loop {
            let Ok((n, a)) = s.recv_from(&mut b) else { sleep(1.); continue };
            if !b[..n].starts_with(b"AURA?") { continue }
            let mut r = json!({ "aura": 1, "name": env("COMPUTERNAME"), "port": PORT.load(SeqCst) });
            let j = jam::near(&core());
            if j.is_object() { r["jam"] = j; }
            let _ = s.send_to(r.to_string().as_bytes(), a);
        }
    });
}
