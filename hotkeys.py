# -*- coding: utf-8 -*-
"""Raccourcis clavier globaux (Windows) : ils marchent même quand la fenêtre d'Aura est cachée ou derrière
une autre, et sur les claviers sans touches multimédia. Ctrl+Alt+Espace (ou P) lecture/pause, Ctrl+Alt+→/← son
suivant/précédent, Ctrl+Alt+↑/↓ volume, Ctrl+Alt+L j'aime.

La touche est envoyée à la fenêtre d'Aura de ce PC (de préférence celle qui joue) : c'est elle qui agit,
y compris quand elle pilote un autre appareil (téléphone, télé). Réglages > Lecture > « Raccourcis globaux »."""
import ctypes, os, threading
from ctypes import wintypes

KEYS = {1: (0x20, "toggle"), 7: (0x50, "toggle"), 2: (0x27, "next"), 3: (0x25, "prev"), 4: (0x26, "vol-up"), 5: (0x28, "vol-down"), 6: (0x4C, "like")}
MOD = 0x0001 | 0x0002 | 0x4000              # Alt + Ctrl, sans répétition quand la touche reste enfoncée
WM_HOTKEY, WM_APP = 0x0312, 0x8000
_tid, _want, _failed = None, False, []
_ready = threading.Event()
_target = None                               # fonction (touche) -> envoie à la fenêtre d'Aura


def failed():
    return list(_failed)


def enable(on):
    """Active ou coupe les raccourcis (appelé par l'interface au démarrage et depuis les réglages)."""
    global _want
    _want = bool(on)
    if _tid:
        ctypes.windll.user32.PostThreadMessageW(_tid, WM_APP, 1 if _want else 0, 0)


def _loop():
    global _tid
    u = ctypes.windll.user32
    _tid = ctypes.windll.kernel32.GetCurrentThreadId()
    msg = wintypes.MSG()
    u.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)   # crée la file de messages du fil
    _ready.set()
    on = False

    def apply(w):
        nonlocal on
        if w == on:
            return
        ok = set()
        for i, (vk, name) in KEYS.items():
            if not w:
                u.UnregisterHotKey(None, i)
            elif u.RegisterHotKey(None, i, MOD, vk):
                ok.add(name)
        _failed[:] = sorted({n for _, n in KEYS.values()} - ok) if w else []   # touches déjà prises par une autre appli
        on = w

    apply(_want)
    while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
        if msg.message == WM_APP:
            apply(bool(msg.wParam))
        elif msg.message == WM_HOTKEY and msg.wParam in KEYS and _target:
            try:
                _target(KEYS[msg.wParam][1])
            except Exception as ex:
                print("raccourci", ex)


def start(target):
    global _target
    if os.name != "nt" or os.environ.get("AURA_NO_HOTKEYS") == "1":
        return
    _target = target
    threading.Thread(target=_loop, daemon=True, name="raccourcis").start()
    _ready.wait(3)
