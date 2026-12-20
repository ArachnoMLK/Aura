//! Raccourcis clavier globaux : Ctrl+Alt+Espace (ou P) lecture/pause, →/← suivant/précédent, ↑/↓ volume, L j'aime.
//! La touche va à la fenêtre de Nightloop de ce PC : c'est elle qui agit, même quand elle pilote un autre appareil.
use crate::etat::{ALL, To, core};
use crate::outils::*;
use serde_json::json;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::SeqCst};
use windows::Win32::Foundation::*;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;

const KEYS: [(i32, u32, &str); 7] = [(1, 0x20, "toggle"), (7, 0x50, "toggle"), (2, 0x27, "next"), (3, 0x25, "prev"), (4, 0x26, "vol-up"), (5, 0x28, "vol-down"), (6, 0x4c, "like")];
static THREAD: AtomicU32 = AtomicU32::new(0);
static WANT: AtomicBool = AtomicBool::new(false);
static FAILED: Mutex<Vec<&'static str>> = Mutex::new(vec![]);

pub fn failed() -> Vec<&'static str> { lock(&FAILED).clone() }
pub fn enable(on: bool) {
    WANT.store(on, SeqCst);
    let t = THREAD.load(SeqCst);
    if t != 0 { unsafe { let _ = PostThreadMessageW(t, WM_APP, WPARAM(0), LPARAM(0)); } }
}
pub fn start() {
    if env("AURA_NO_HOTKEYS") == "1" { return }
    spawn(|| unsafe {
        let mut m = MSG::default();
        let _ = PeekMessageW(&mut m, None, 0, 0, PM_NOREMOVE);                // crée la file de messages du fil
        THREAD.store(GetCurrentThreadId(), SeqCst);
        let mut on = false;
        loop {
            let want = WANT.load(SeqCst);
            if want != on {
                let mut free = vec![];
                for (i, vk, name) in KEYS {
                    if !want { let _ = UnregisterHotKey(None, i); } else if RegisterHotKey(None, i, MOD_ALT | MOD_CONTROL | MOD_NOREPEAT, vk).is_ok() { free.push(name) }
                }
                let mut f: Vec<_> = if want { KEYS.iter().map(|k| k.2).filter(|n| !free.contains(n)).collect() } else { vec![] };     // déjà prises par une autre appli
                f.sort(); f.dedup();
                *lock(&FAILED) = f;
                on = want;
            }
            if GetMessageW(&mut m, None, 0, 0).0 <= 0 { return }
            if m.message == WM_HOTKEY && let Some(k) = KEYS.iter().find(|k| k.0 as usize == m.wParam.0) {
                let c = core();
                if let Some((d, _)) = c.window() { c.push(json!({ "type": "hotkey", "k": k.2 }), To { only: Some(d), ..ALL }); }
            }
        }
    });
}
