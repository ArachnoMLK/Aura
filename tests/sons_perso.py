# -*- coding: utf-8 -*-
"""Petits fichiers audio et vidéo fabriqués par ffmpeg, pour tester l'import de fichiers (tests/pc.py, partie o)."""
import os, subprocess, sys

D = sys.argv[1]; os.makedirs(D, exist_ok=True)
def ff(out, *a): subprocess.run(["ffmpeg", "-y", "-v", "error", *a, os.path.join(D, out)], check=True)
def son(hz, s=12): return ["-f", "lavfi", "-i", f"sine=frequency={hz}:duration={s}"]
IMG = ["-f", "lavfi", "-i", "testsrc=size=320x240:rate=10:duration=12"]
TAGS = ["-metadata", "title=Été à Dakar", "-metadata", "artist=Zoé Ñ", "-metadata", "album=Mes démos"]
ff("rouge.jpg", "-f", "lavfi", "-i", "color=red:size=300x300", "-frames:v", "1")
P = ["-i", os.path.join(D, "rouge.jpg")]
ff("tags3.mp3", *son(300), *P, "-map", "0", "-map", "1", "-c:v", "copy", "-id3v2_version", "3", "-disposition:v", "attached_pic", *TAGS)
ff("tags4.mp3", *son(310), "-id3v2_version", "4", *TAGS)
ff("tags.flac", *son(320), *P, "-map", "0", "-map", "1", "-c:v", "copy", "-disposition:v", "attached_pic", *TAGS)
ff("tags.m4a", *son(330), *P, "-map", "0", "-map", "1", "-c:v", "copy", "-disposition:v", "attached_pic", *TAGS)
ff("tags.ogg", *son(340), "-c:a", "libvorbis", *TAGS)
ff("tags.opus", *son(350), "-c:a", "libopus", *TAGS)
ff("03 - Nina X - Sans infos (Official Video).wav", *son(360))
ff("vieux.wma", *son(370))
ff("studio.aiff", *son(380))
V = ["-c:v", "libx264", "-pix_fmt", "yuv420p"]
ff("Lou - Clip.mp4", *IMG, *son(400), *V, "-c:a", "aac")
ff("film.mkv", *IMG, *son(410), *V, "-c:a", "ac3")
ff("web.webm", *IMG, *son(420), "-c:v", "libvpx", "-c:a", "libopus")
ff("vieux.avi", *IMG, *son(430), "-c:v", "mpeg4", "-c:a", "libmp3lame")
ff("muet.mp4", *IMG, *V)
open(os.path.join(D, "casse.mp3"), "wb").write(os.urandom(50000))
ff("long.wav", *son(440, 90))                         # plus de 4 Mo : envoyé en plusieurs morceaux
