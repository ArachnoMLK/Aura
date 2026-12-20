//! Boutons « précédent, lecture, suivant » dans l'aperçu de la barre des tâches de Windows.
use std::sync::OnceLock;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{CreateBitmap, DeleteObject};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::w;

pub const PREV: u32 = 1;
pub const PLAY: u32 = 2;
pub const NEXT: u32 = 3;
static CLICK: OnceLock<Box<dyn Fn(u32) + Send + Sync>> = OnceLock::new();

pub struct Taskbar { hwnd: HWND, list: Option<ITaskbarList3>, icons: [HICON; 4], created: u32, added: bool, playing: bool }

/// Dessine une icône blanche de 32 × 32 à partir d'une forme (x et y entre 0 et 32).
fn icon(shape: impl Fn(f32, f32) -> bool) -> HICON {
    const N: usize = 32;
    let mut px = vec![0u8; N * N * 4];
    for y in 0..N {
        for x in 0..N {
            let mut n = 0;
            for i in 0..16 { if shape(x as f32 + (i % 4) as f32 / 4. + 0.125, y as f32 + (i / 4) as f32 / 4. + 0.125) { n += 1 } }
            let a = (n * 255 / 16) as u8;
            px[(y * N + x) * 4..][..4].copy_from_slice(&[a, a, a, a]);
        }
    }
    unsafe {
        let color = CreateBitmap(32, 32, 1, 32, Some(px.as_ptr() as *const _));
        let mask = CreateBitmap(32, 32, 1, 1, Some([0u8; 128].as_ptr() as *const _));
        let h = CreateIconIndirect(&ICONINFO { fIcon: true.into(), hbmMask: mask, hbmColor: color, ..Default::default() }).unwrap_or_default();
        let _ = DeleteObject(color.into());
        let _ = DeleteObject(mask.into());
        h
    }
}

/// Triangle qui pointe vers la droite, de x0 à x1.
fn tri(x: f32, y: f32, x0: f32, x1: f32) -> bool { x >= x0 && x <= x1 && (y - 16.).abs() <= 9. * (x1 - x) / (x1 - x0) }

impl Taskbar {
    /// À créer après la fenêtre, sur le même fil.
    pub fn new(hwnd: isize, click: impl Fn(u32) + Send + Sync + 'static) -> Box<Self> {
        let _ = CLICK.set(Box::new(click));
        let icons = [
            icon(|x, y| (7. ..=10.).contains(&x) && (y - 16.).abs() <= 9. || tri(32. - x, y, 7., 21.)),
            icon(|x, y| tri(x, y, 9., 25.)),
            icon(|x, y| (y - 16.).abs() <= 9. && ((9. ..=13.5).contains(&x) || (18.5..=23.).contains(&x))),
            icon(|x, y| (22. ..=25.).contains(&x) && (y - 16.).abs() <= 9. || tri(x, y, 7., 21.)),
        ];
        let hwnd = HWND(hwnd as *mut _);
        let mut t = Box::new(Taskbar { hwnd, list: None, icons, created: unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) }, added: false, playing: false });
        unsafe {
            let _ = ChangeWindowMessageFilterEx(hwnd, t.created, MSGFLT_ALLOW, None);
            let _ = SetWindowSubclass(hwnd, Some(hook), 1, &mut *t as *mut Taskbar as usize);
            t.list = CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER).ok();
            if let Some(l) = &t.list { let _ = l.HrInit(); }
        }
        t
    }

    fn buttons(&self) -> [THUMBBUTTON; 3] {
        let tip = |fr: &str| { let mut b = [0u16; 260]; for (i, c) in fr.encode_utf16().take(259).enumerate() { b[i] = c } b };
        let b = |id, ic, t| THUMBBUTTON { dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS, iId: id, iBitmap: 0, hIcon: ic, szTip: tip(t), dwFlags: THBF_ENABLED };
        let (ic, t) = if self.playing { (self.icons[2], crate::win::t("Pause", "Pause")) } else { (self.icons[1], crate::win::t("Lecture", "Play")) };
        [b(PREV, self.icons[0], crate::win::t("Précédent", "Previous")), b(PLAY, ic, t), b(NEXT, self.icons[3], crate::win::t("Suivant", "Next"))]
    }

    /// Windows vient de créer le bouton de la fenêtre : c'est le seul moment où l'on peut ajouter les nôtres (rejoué si l'Explorateur redémarre).
    fn add(&mut self) {
        if let Some(l) = &self.list { self.added = unsafe { l.ThumbBarAddButtons(self.hwnd, &self.buttons()) }.is_ok(); eprintln!("boutons de la barre : {}", self.added); }
    }

    pub fn set_playing(&mut self, p: bool) {
        if self.playing == p { return }
        self.playing = p;
        if self.added && let Some(l) = &self.list { unsafe { let _ = l.ThumbBarUpdateButtons(self.hwnd, &self.buttons()); } }
    }
}

unsafe extern "system" fn hook(h: HWND, m: u32, w: WPARAM, l: LPARAM, _: usize, data: usize) -> LRESULT {
    let t = data as *mut Taskbar;
    unsafe {
        if m == (*t).created { (*t).add() }
        else if m == WM_COMMAND && (w.0 >> 16) as u32 == THBN_CLICKED {
            if let Some(f) = CLICK.get() { f((w.0 & 0xffff) as u32) }
            return LRESULT(0);
        }
        DefSubclassProc(h, m, w, l)
    }
}
