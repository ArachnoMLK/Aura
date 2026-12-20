"""Fabrique les sons d'essai du fondu enchaîné : tempo, silences et fins connus à l'avance. Usage : sons_fondu.py <dossier>"""
import array, math, os, random, subprocess, sys

R = 48000


def note(buf, t, f, dur, amp):
    a = int(t * R)
    for i in range(int(dur * R)):
        if a + i >= len(buf):
            return
        buf[a + i] += amp * math.sin(2 * math.pi * f * i / R) * math.exp(-4 * i / R / dur)


def rythme(dur, bpm, debut=0.0, fin=None, racine=110, seed=1, nappe=.10):
    """grosse caisse sur chaque temps, charley à contretemps, nappe continue"""
    rnd = random.Random(seed)
    n = int(dur * R); b = array.array('d', bytes(8 * n)); fin = fin or dur
    p = 60 / bpm; k = 0
    while debut + k * p < fin - .02:
        t = debut + k * p
        note(b, t, 55, .18, .55); note(b, t, 1800, .012, .25)
        note(b, t + p / 2, 6000, .03, .10)
        k += 1
    for i in range(int(debut * R), min(n, int(fin * R))):
        x = i / R
        b[i] += nappe * (math.sin(2 * math.pi * racine * 2 * x) + math.sin(2 * math.pi * racine * 3 * x) * .7 + (rnd.random() - .5) * .5)
    return b


def eteint(b, duree):
    n = len(b); m = int(duree * R)
    for i in range(m):
        b[n - m + i] *= (1 - i / m) ** 2
    return b


def monte(b, duree):
    m = int(duree * R)
    for i in range(m):
        b[i] *= .05 + .95 * (i / m) ** 2
    return b


def ecrit(d, nom, b, fmt):
    raw = array.array('f', (max(-1, min(1, v)) for v in b)).tobytes()
    ext, args = {'webm': ('webm', ['-c:a', 'libopus', '-b:a', '128k', '-cluster_time_limit', '5000']),
                 'm4a': ('m4a', ['-c:a', 'aac', '-b:a', '128k', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '5000000', '-f', 'mp4']),
                 'bloc': ('m4a', ['-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-f', 'mp4']),
                 'mp3': ('mp3', ['-c:a', 'libmp3lame', '-b:a', '192k'])}[fmt]
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(R), '-ac', '1', '-i', 'pipe:0', *args, os.path.join(d, f'{nom}.{ext}')], input=raw, check=True)


def main(d):
    os.makedirs(d, exist_ok=True)
    ecrit(d, 'essaiRyth01', rythme(64, 124, fin=60.97), 'webm')                       # 124 BPM, fin nette puis 3 s de silence
    ecrit(d, 'essaiRyth08', rythme(64, 124, debut=.3, racine=98, seed=8), 'm4a')
    ecrit(d, 'essaiRyth02', rythme(62, 126, debut=.8, racine=98, seed=2), 'm4a')         # 126 BPM, 0,8 s de silence au début
    ecrit(d, 'essaiEtein3', eteint(rythme(60, 90, racine=130, seed=3), 9), 'mp3')       # s'éteint tout seul sur 9 s
    ecrit(d, 'essaiSilen4', rythme(60, 140, debut=2.5, racine=123, seed=4), 'webm')     # 2,5 s de silence puis début direct
    ecrit(d, 'essaiDoux05', monte(rythme(60, 104, racine=87, seed=5), 8), 'bloc')       # monte doucement, fichier d'un seul bloc
    n = 80 * R; c = [.3 * math.sin(2 * math.pi * 220 * i / R) for i in range(n)]       # une note continue, coupée en deux pistes d'album
    ecrit(d, 'essaiAlbu06', c[:40 * R], 'webm'); ecrit(d, 'essaiAlbu07', c[40 * R:], 'webm')


if __name__ == '__main__':
    main(sys.argv[1])
    print('ok')
