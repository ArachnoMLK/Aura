//! Petits services de Windows : une seule copie à la fois, ouvrir un lien, fermer l'ancienne fenêtre Edge, message.
use std::os::windows::process::CommandExt;
use std::process::Command;
use windows::Win32::Foundation::*;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{BOOL, HSTRING, PCWSTR, w};

/// Texte dans la langue de Windows : français, sinon anglais.
pub fn t(fr: &'static str, en: &'static str) -> &'static str {
    static FR: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    if *FR.get_or_init(|| unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() } & 0x3ff == 0x0c) { fr } else { en }
}

pub const NO_WINDOW: u32 = 0x0800_0000;

/// Vrai si Nightloop n'était pas déjà lancé. Sinon, l'autre copie est prévenue et montre sa fenêtre.
/// `wait` : après une mise à jour, on attend que l'ancienne copie ait fini de s'arrêter.
pub fn first(port: u16, wait: bool, on_wake: impl Fn() + Send + 'static) -> bool {
    let tag = if port == 5173 { String::new() } else { format!("-{port}") };
    unsafe {
        let wake = CreateEventW(None, false, false, &HSTRING::from(format!("Nightloop-ouvrir{tag}"))).unwrap_or_default();
        let mut tries = if wait { 60 } else { 0 };
        loop {
            let m = CreateMutexW(None, true, &HSTRING::from(format!("Nightloop-icone{tag}")));             // gardé jusqu'à la fin du programme
            if GetLastError() != ERROR_ALREADY_EXISTS { break }
            if let Ok(m) = m { let _ = CloseHandle(m); }
            if tries == 0 { let _ = SetEvent(wake); return false }
            tries -= 1;
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        let h = wake.0 as usize;
        std::thread::spawn(move || loop { WaitForSingleObject(HANDLE(h as *mut _), INFINITE); on_wake() });
        true
    }
}

/// Nom sous lequel Windows regroupe les fenêtres et affiche la lecture en cours.
pub fn app_id() { unsafe { let _ = SetCurrentProcessExplicitAppUserModelID(w!("Nightloop.Musique")); } }

/// Ouvre une adresse dans le navigateur habituel (http et https seulement).
pub fn open_url(u: &str) {
    if u.starts_with("https://") || u.starts_with("http://") {
        unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(u), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL); }
    }
}

pub fn ask(text: &str) -> bool { unsafe { MessageBoxW(None, &HSTRING::from(text), w!("Nightloop"), MB_YESNO | MB_ICONQUESTION) == IDYES } }
pub fn tell(text: &str) { unsafe { MessageBoxW(None, &HSTRING::from(text), w!("Nightloop"), MB_OK | MB_ICONINFORMATION); } }

/// Fenêtre de l'ancienne version (Edge ou Chrome en mode appli), reconnue à son titre.
pub fn old_window() -> Option<isize> {
    unsafe extern "system" fn each(h: HWND, l: LPARAM) -> BOOL {
        unsafe {
            let mut b = [0u16; 512];
            let n = GetClassNameW(h, &mut b) as usize;
            if String::from_utf16_lossy(&b[..n]) != "Chrome_WidgetWin_1" { return true.into() }
            let n = GetWindowTextW(h, &mut b) as usize;
            let t = String::from_utf16_lossy(&b[..n]);
            if !(t == "Nightloop" || t == "Aura" || t.ends_with("— Nightloop") || t.ends_with("— Aura")) { return true.into() }
            *(l.0 as *mut isize) = h.0 as isize;
            false.into()
        }
    }
    let mut found = 0isize;
    unsafe { let _ = EnumWindows(Some(each), LPARAM(&mut found as *mut _ as isize)); }
    (found != 0).then_some(found)
}
pub fn close(h: isize) { unsafe { let _ = PostMessageW(Some(HWND(h as *mut _)), WM_CLOSE, WPARAM(0), LPARAM(0)); } }

/// Lance un programme sans fenêtre noire.
pub fn hidden(exe: &str) -> Command { let mut c = Command::new(exe); c.creation_flags(NO_WINDOW); c }

pub fn open_path(p: &std::path::Path) { unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(p), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL); } }

/// Pas de fenêtre d'erreur Windows si un programme lancé par yt-dlp plante au démarrage : on réessaie simplement.
pub fn quiet_errors() { unsafe { let _ = windows::Win32::System::Diagnostics::Debug::SetErrorMode(windows::Win32::System::Diagnostics::Debug::THREAD_ERROR_MODE(0x8003)); } }

// ---------------------------------------------------------------- registre et mémoire
use windows::Win32::System::Registry::*;
fn reg_raw(path: &str, name: &str) -> Vec<u8> {
    let mut n = 0u32;
    unsafe {
        let (p, k) = (HSTRING::from(path), HSTRING::from(name));
        if RegGetValueW(HKEY_LOCAL_MACHINE, &p, &k, RRF_RT_ANY, None, None, Some(&mut n)).is_err() { return vec![] }
        let mut b = vec![0u8; n as usize];
        if RegGetValueW(HKEY_LOCAL_MACHINE, &p, &k, RRF_RT_ANY, None, Some(b.as_mut_ptr() as *mut _), Some(&mut n)).is_err() { return vec![] }
        b.truncate(n as usize);
        b
    }
}
pub fn reg_text(path: &str, name: &str) -> String { let w: Vec<u16> = reg_raw(path, name).chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|c| *c != 0).collect(); String::from_utf16_lossy(&w) }
pub fn reg_num(path: &str, name: &str) -> Option<u32> { Some(u32::from_le_bytes(reg_raw(path, name).get(..4)?.try_into().ok()?)) }
pub fn reg_keys(path: &str) -> Vec<String> {
    let mut out = vec![];
    unsafe {
        let mut k = HKEY::default();
        if RegOpenKeyExW(HKEY_LOCAL_MACHINE, &HSTRING::from(path), None, KEY_READ, &mut k).is_err() { return out }
        for i in 0..200 {
            let (mut b, mut n) = ([0u16; 256], 256u32);
            if RegEnumKeyExW(k, i, Some(windows::core::PWSTR(b.as_mut_ptr())), &mut n, None, None, None, None).is_err() { break }
            out.push(String::from_utf16_lossy(&b[..n as usize]));
        }
        let _ = RegCloseKey(k);
    }
    out
}
pub fn reg_set(path: &str, name: &str, v: &str) {
    let w: Vec<u16> = v.encode_utf16().chain([0]).collect();
    unsafe { let _ = RegSetKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(path), &HSTRING::from(name), REG_SZ.0, Some(w.as_ptr() as *const _), (w.len() * 2) as u32); }
}
/// Mémoire de ce PC en Go : totale, libre.
pub fn memory() -> (f64, f64) {
    use windows::Win32::System::SystemInformation::*;
    let mut m = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    unsafe { let _ = GlobalMemoryStatusEx(&mut m); }
    let g = |x: u64| (x as f64 / (1u64 << 30) as f64 * 10.).round() / 10.;
    (g(m.ullTotalPhys), g(m.ullAvailPhys))
}
/// Ferme l'ancienne icône (Aura.exe) de ce dossier : elle ferait doublon.
pub fn close_old_icon() {
    let exe = crate::dir().join("Aura.exe");
    if !exe.is_file() { return }
    let s = format!("Get-Process Aura -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -eq '{}' }} | Stop-Process -Force", exe.display().to_string().replace('\'', "''"));
    let _ = hidden("powershell").args(["-NoProfile", "-Command", &s]).status();
}
