//! Nightloop pour Windows : le serveur, la fenêtre, l'icône près de l'horloge et les boutons de la barre des tâches.
#![windows_subsystem = "windows"]
#[cfg(test)]
mod essais;
mod discord;
mod etat;
mod http;
mod jam;
mod media;
#[macro_use]
mod outils;
mod perso;
mod raccourcis;
mod routes;
mod serveur;
mod services;
mod sources;
mod taskbar;
mod tele;
mod win;
mod ytmusic;

use serde_json::{Value, json};
use std::path::PathBuf;
use tao::dpi::{LogicalSize, PhysicalPosition, PhysicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::platform::run_return::EventLoopExtRunReturn;
use tao::platform::windows::{IconExtWindows, WindowExtWindows};
use tao::window::{Icon, Theme, WindowBuilder};
use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use wry::{NewWindowResponse, WebContext, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

pub static PORT: std::sync::atomic::AtomicU16 = std::sync::atomic::AtomicU16::new(5173);
static LOOP: std::sync::OnceLock<tao::event_loop::EventLoopProxy<Msg>> = std::sync::OnceLock::new();
/// Arrête Nightloop proprement (la fenêtre note d'abord sa position).
pub fn quit() {
    if let Some(p) = LOOP.get() && p.send_event(Msg::Quit).is_ok() { std::thread::sleep(std::time::Duration::from_secs(4)); }
    std::process::exit(0)
}

enum Msg { Show, Cmd(&'static str), Hide, Quit, Page(String), Title(String), Seen(bool) }

pub fn dir() -> PathBuf {
    std::env::var_os("NIGHTLOOP_DIR").map(PathBuf::from).or_else(|| std::env::current_exe().ok()?.parent().map(PathBuf::from)).unwrap_or_default()
}

/// Premier lancement : reprend la mémoire de l'ancienne fenêtre (réglages, identifiant de l'appareil…), gardée par Edge ou Chrome.
fn reprise(url: &str) {
    let f = dir().join("data").join("memoire.json");
    if f.exists() || dir().join("data").join("fenetre").exists() { return }
    if let Some(h) = win::old_window() { win::close(h); std::thread::sleep(std::time::Duration::from_millis(900)); }
    for b in ["msedge", "chrome"] {
        let ok = win::hidden("cmd").args(["/c", "start", "", b, &format!("--app={url}/memoire"), "--window-size=360,200"]).status().is_ok_and(|s| s.success());
        if !ok { continue }
        for _ in 0..40 { std::thread::sleep(std::time::Duration::from_millis(250)); if f.exists() { return } }
        return;
    }
}

const INIT: &str = r#"(() => {
  if (location.origin !== ORIGIN || window !== top) return;
  try {
    if (!localStorage.getItem('aura.device')) {
      const r = new XMLHttpRequest(); r.open('GET', '/api/memoire', false); r.send();
      if (r.status === 200) for (const [k, v] of Object.entries(JSON.parse(r.responseText))) localStorage.setItem(k, v);
    }
  } catch { }
  window.NIGHTLOOP_WIN = true;
})();"#;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--check") { return }                       // « est-ce que Windows accepte de me lancer ? »
    let port: u16 = std::env::var("NIGHTLOOP_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(5173);
    let url = format!("http://127.0.0.1:{port}");
    win::quiet_errors();
    std::panic::set_hook(Box::new(|i| log!("erreur : {i}")));
    let link = args.iter().find_map(|a| services::parse_link(a));
    let relaunch = args.iter().any(|a| a == "--relance");
    let pass = |l: &Option<(&str, Value)>| if let Some((p, b)) = l { serveur::call(port, p, Some(b)); };
    if args.iter().any(|a| a == "--serveur") {                              // sans fenêtre (essais)
        if serveur::start(port, None) { loop { std::thread::park() } }
        return
    }
    let mut events = EventLoopBuilder::<Msg>::with_user_event().build();
    let proxy = events.create_proxy();
    let _ = LOOP.set(proxy.clone());
    let p = proxy.clone();
    if !win::first(port, relaunch, move || { let _ = p.send_event(Msg::Show); }) { pass(&link); return }
    win::app_id();
    win::close_old_icon();
    if !serveur::start(port, None) {
        win::tell(win::t("Nightloop n'a pas pu démarrer : un autre programme utilise déjà son port (5173).", "Nightloop could not start: another program is already using its port (5173)."));
        return
    }
    pass(&link);
    reprise(&url);

    let data = dir().join("data");
    let state_file = data.join("fenetre.json");
    let st: Value = std::fs::read(&state_file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(json!({}));
    let num = |k: &str| st[k].as_i64();
    let ico = dir().join("aura.ico");
    let mut wb = WindowBuilder::new().with_title("Nightloop").with_theme(Some(Theme::Dark)).with_min_inner_size(LogicalSize::new(380., 560.))
        .with_window_icon(Icon::from_path(&ico, Some(PhysicalSize::new(32, 32))).ok()).with_visible(false);
    wb = match (num("w"), num("h")) {
        (Some(w), Some(h)) => wb.with_inner_size(PhysicalSize::new(w.clamp(380, 8000) as u32, h.clamp(400, 8000) as u32)),
        _ => wb.with_inner_size(LogicalSize::new(1440., 900.)),
    };
    let window = wb.build(&events).expect("fenêtre");
    if let (Some(x), Some(y)) = (num("x"), num("y")) {                      // seulement si cet écran est toujours branché
        let on = window.available_monitors().any(|m| { let (p, s) = (m.position(), m.size()); x + 120 > p.x as i64 && x + 80 < p.x as i64 + s.width as i64 && y >= p.y as i64 - 10 && y + 40 < p.y as i64 + s.height as i64 });
        if on { window.set_outer_position(PhysicalPosition::new(x as i32, y as i32)); }
    }
    if st["max"] == true { window.set_maximized(true); }

    let mut ctx = WebContext::new(Some(data.join("fenetre")));
    let (p1, p2, u1, u2) = (proxy.clone(), proxy.clone(), url.clone(), url.clone());
    let view = WebViewBuilder::new_with_web_context(&mut ctx)
        .with_url(&url)
        .with_background_color((6, 6, 8, 255))
        .with_initialization_script(INIT.replace("ORIGIN", &format!("'{url}'")))
        .with_additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows")
        .with_hotkeys_zoom(true).with_clipboard(true).with_devtools(cfg!(debug_assertions))
        .with_navigation_handler(move |u| { let ok = u.starts_with(&u1) || !u.starts_with("http"); if !ok { win::open_url(&u) } ok })
        .with_new_window_req_handler(move |u, _| { if !u.starts_with(&u2) || u.contains("/api/") { win::open_url(&u) } NewWindowResponse::Deny })
        .with_ipc_handler(move |r| { let _ = p1.send_event(Msg::Page(r.into_body())); })
        .with_document_title_changed_handler(move |t| { let _ = p2.send_event(Msg::Title(t)); })
        .build(&window);
    let view = match view {
        Ok(v) => v,
        Err(e) => { win::tell(&format!("{} ({e})", win::t("La fenêtre n'a pas pu s'ouvrir. Nightloop va s'ouvrir dans ton navigateur.", "The window could not open. Nightloop will open in your browser."))); win::open_url(&url); return }
    };

    let p = proxy.clone();
    let mut bar = taskbar::Taskbar::new(window.hwnd(), move |id| { let _ = p.send_event(Msg::Cmd(match id { taskbar::PREV => "prev", taskbar::NEXT => "next", _ => "toggle" })); });

    let now = MenuItem::new(win::t("Rien en lecture", "Nothing playing"), false, None);
    let item = |t: &str| MenuItem::new(t, true, None);
    let (open, play, next, prev, hide, quit) = (item(win::t("Ouvrir Nightloop", "Open Nightloop")), item(win::t("Lecture", "Play")), item(win::t("Suivant", "Next")), item(win::t("Précédent", "Previous")), item(win::t("Masquer la fenêtre (la musique continue)", "Hide the window (music keeps playing)")), item(win::t("Quitter Nightloop", "Quit Nightloop")));
    let menu = Menu::new();
    let _ = menu.append_items(&[&open, &PredefinedMenuItem::separator(), &now, &play, &next, &prev, &PredefinedMenuItem::separator(), &hide, &quit]);
    let tray = TrayIconBuilder::new().with_menu(Box::new(menu)).with_menu_on_left_click(false).with_tooltip("Nightloop")
        .with_icon(tray_icon::Icon::from_path(&ico, Some((32, 32))).unwrap_or_else(|_| tray_icon::Icon::from_rgba(vec![200; 16 * 16 * 4], 16, 16).unwrap())).build().ok();
    let ids = [open.id().clone(), play.id().clone(), next.id().clone(), prev.id().clone(), hide.id().clone(), quit.id().clone()];
    let p = proxy.clone();
    MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |e: MenuEvent| {
        let m = match ids.iter().position(|i| *i == e.id) { Some(0) => Msg::Show, Some(1) => Msg::Cmd("toggle"), Some(2) => Msg::Cmd("next"), Some(3) => Msg::Cmd("prev"), Some(4) => Msg::Hide, Some(5) => Msg::Quit, _ => return };
        let _ = p.send_event(m);
    })));
    let p = proxy.clone();
    TrayIconEvent::set_event_handler(Some(move |e| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e { let _ = p.send_event(Msg::Show); }
    }));

    let show = || { window.set_visible(true); window.set_minimized(false); window.set_focus(); };
    if !args.iter().any(|a| a == "--fond") { show(); }
    let save = || {
        if !window.is_visible() || window.is_minimized() { return }
        let max = window.is_maximized();
        let mut s: Value = std::fs::read(&state_file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(json!({}));
        if !max && let Ok(p) = window.outer_position() { let z = window.inner_size(); s = json!({ "x": p.x, "y": p.y, "w": z.width, "h": z.height }); }
        s["max"] = json!(max);
        let _ = std::fs::write(&state_file, s.to_string());
    };
    let mut told = data.join("fenetre").join("masquee").exists();
    // fenêtre recouverte (un jeu, une autre appli), réduite ou masquée : l'affichage s'arrête, la musique continue
    let p = proxy.clone();
    let (mut seen, mut wait, mut drawn) = (true, false, true);
    win::watch(window.hwnd(), move |seen| p.send_event(Msg::Seen(seen)).is_ok());

    events.run_return(|e, _, flow| {
        *flow = ControlFlow::Wait;
        match e {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } | Event::UserEvent(Msg::Hide) => {
                save(); window.set_visible(false);                           // la musique continue ; on quitte depuis l'icône près de l'horloge
                if !told { told = true; let _ = std::fs::write(data.join("fenetre").join("masquee"), ""); std::thread::spawn(|| win::tell(win::t("Nightloop reste ouvert près de l'horloge, et la musique continue.\n\nPour l'arrêter : clic droit sur son icône, puis « Quitter ».", "Nightloop stays open near the clock, and the music keeps playing.\n\nTo stop it: right-click its icon, then \"Quit\"."))); }
            }
            Event::UserEvent(Msg::Show) => show(),
            Event::UserEvent(Msg::Cmd(c)) => { let _ = view.evaluate_script(&format!("window.auraWin && auraWin('{c}')")); }
            Event::UserEvent(Msg::Seen(s)) => seen = s,
            Event::UserEvent(Msg::Title(t)) => window.set_title(if t.is_empty() { "Nightloop" } else { &t }),
            Event::UserEvent(Msg::Page(m)) => {
                let v: Value = serde_json::from_str(&m).unwrap_or(Value::Null);
                let playing = v["playing"] == true;
                wait = v["wait"] == true;                                    // premier son pas encore parti : il ne se chargerait pas dans une page cachée
                let t = v["title"].as_str().filter(|t| !t.is_empty()).map(|t| format!("{t} · {}", v["artist"].as_str().unwrap_or("")));
                bar.set_playing(playing);
                play.set_text(if playing { "Pause" } else { win::t("Lecture", "Play") });
                now.set_text(t.as_deref().unwrap_or(win::t("Rien en lecture", "Nothing playing")).replace('&', "&&"));
                if let Some(tr) = &tray { let _ = tr.set_tooltip(Some(t.unwrap_or("Nightloop".into()).chars().take(62).collect::<String>())); }
            }
            Event::UserEvent(Msg::Quit) => { save(); *flow = ControlFlow::Exit; }
            _ => {}
        }
        if drawn != (seen || wait) {
            drawn = !drawn;
            let _ = unsafe { view.controller().SetIsVisible(drawn) };
            if seen && window.is_focused() { let _ = view.focus(); }         // le clavier revient dans la page
        }
    });
    drop(view);
    drop(tray);
    std::process::exit(0)
}
