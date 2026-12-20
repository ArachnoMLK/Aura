"""Logo Nightloop : une boucle qui s'affine en croissant de lune, et un point de lecture. Usage : python outils/logo/logo.py <dossier racine>"""
import math, os, sys
import numpy as np
from PIL import Image

ROSE, VIOLET, LILAS, NUIT = (255, 92, 168), (139, 92, 246), (214, 200, 255), (11, 9, 24)


def mix(a, b, t): return a + (b - a) * t[..., None]


def logo(n, fond=True, mono=False, plein=1.0, coins=0.0):
    """n : taille en pixels ; fond : carré nuit ; plein : taille de la marque ; coins : arrondi du carré."""
    k = 4; N = n * k; y, x = np.mgrid[0:N, 0:N].astype(np.float32); x = (x + .5) / N * 2 - 1; y = (y + .5) / N * 2 - 1
    X, Y = x / plein, y / plein; e = 2 / N / plein * 1.2
    cov = lambda d: np.clip(.5 - d / e, 0, 1)                                  # bord lissé
    R, r, dx, dy = .66, .445, .125, -.125                                      # anneau décalé : épais en bas à gauche, fin en haut à droite
    ring = cov(np.hypot(X, Y) - R) * (1 - cov(np.hypot(X - dx, Y - dy) - r))
    a = math.radians(-45); px, py = math.cos(a) * .605, math.sin(a) * .605
    gap = cov(np.hypot(X - px, Y - py) - .205); dot = cov(np.hypot(X - px, Y - py) - .118)
    ring = ring * (1 - gap)
    t = np.clip((X - Y) / (2 * R) * .72 + .5, 0, 1)                             # bas gauche rose, haut droit lilas
    c = np.where((t < .5)[..., None], mix(np.array(ROSE, np.float32), np.array(VIOLET, np.float32), np.clip(t * 2, 0, 1)), mix(np.array(VIOLET, np.float32), np.array(LILAS, np.float32), np.clip(t * 2 - 1, 0, 1)))
    if mono: c = np.full_like(c, 255)
    c = c * (1 - dot[..., None]) + 255 * dot[..., None]
    m = np.maximum(ring, dot)
    if fond:
        halo = np.exp(-((np.hypot(X + .12, Y - .12) - .5) / .42) ** 2) * .34
        bg = mix(np.array(NUIT, np.float32), np.array((92, 58, 190), np.float32), halo)
        rgb = bg * (1 - m[..., None]) + c * m[..., None]; al = np.ones_like(m)
        if coins:
            q = np.hypot(np.maximum(np.abs(x) - 1 + coins, 0), np.maximum(np.abs(y) - 1 + coins, 0)) - coins; al = np.clip(.5 - q / (2 / N * 1.2), 0, 1)
    else: rgb, al = c, m
    im = np.dstack([np.clip(rgb, 0, 255), al * 255]).astype(np.uint8)
    return Image.fromarray(im, "RGBA").resize((n, n), Image.LANCZOS)


if __name__ == "__main__":
    d = sys.argv[1]; j = lambda *p: os.path.join(d, *p)
    for n in (192, 512): logo(n).convert("RGB").save(j("static", "icons", f"icon-{n}.png"), optimize=True)
    for q, n in dict(mdpi=48, hdpi=72, xhdpi=96, xxhdpi=144, xxxhdpi=192).items(): logo(n).convert("RGB").save(j("android", "res", f"mipmap-{q}", "ic_launcher.png"), optimize=True)
    tailles = [16, 20, 24, 32, 40, 48, 64, 128, 256]
    ims = [logo(n, coins=.42, plein=1.22 if n <= 32 else 1.05) for n in tailles]
    ims[-1].save(j("aura.ico"), sizes=[(n, n) for n in tailles], append_images=ims[:-1])
