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
pub fn first(on_wake: impl Fn() + Send + 'static) -> bool {
    unsafe {
        let wake = CreateEventW(None, false, false, w!("Nightloop-ouvrir")).unwrap_or_default();
        let _ = CreateMutexW(None, true, w!("Nightloop-icone"));          // gardé jusqu'à la fin du programme
        if GetLastError() == ERROR_ALREADY_EXISTS { let _ = SetEvent(wake); return false }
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
