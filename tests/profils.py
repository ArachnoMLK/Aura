# -*- coding: utf-8 -*-
"""Fabrique de faux exports (aucune vraie donnée) pour tester « Transférer tout un profil » : Spotify, Google Takeout, Apple Music.
Usage : python tests/profils.py dossier"""
import json, os, sys, zipfile


def main(d):
    os.makedirs(d, exist_ok=True)
    tr = lambda t, a: {"track": {"trackName": t, "artistName": a, "albumName": "", "trackUri": "spotify:track:x"}, "episode": None, "localTrack": None, "addedDate": "2026-01-01"}
    with zipfile.ZipFile(os.path.join(d, "spotify.zip"), "w", zipfile.ZIP_DEFLATED) as z:
        p = "Spotify Account Data/"
        z.writestr(p + "YourLibrary.json", json.dumps({"tracks": [{"artist": "Stromae", "album": "", "track": "Papaoutai", "uri": ""}, {"artist": "Angèle", "album": "", "track": "Balance ton quoi", "uri": ""},
            {"artist": "米津玄師", "album": "", "track": "感電", "uri": ""}, {"artist": "Zzqxw Vvbnm", "album": "", "track": "Qqqwxz Introuvable", "uri": ""}],
            "albums": [{"artist": "Stromae", "album": "Racine carrée", "uri": ""}], "shows": [], "episodes": [], "bannedTracks": [], "artists": [{"name": "Stromae", "uri": ""}, {"name": "Angèle", "uri": ""}], "bannedArtists": [], "other": []}, ensure_ascii=False))
        z.writestr(p + "Playlist1.json", json.dumps({"playlists": [{"name": "Été 2025", "items": [tr("Alors on danse", "Stromae"), tr("Tout oublier", "Angèle")]}, {"name": "Vide", "items": []}, {"name": "Route", "items": [tr("Get Lucky", "Daft Punk")]}]}, ensure_ascii=False))
        z.writestr(p + "StreamingHistory_music_0.json", json.dumps([{"endTime": "2026-01-01 10:00", "artistName": "X", "trackName": "Y", "msPlayed": 1}]))
        z.writestr(p + "Userdata.json", json.dumps({"username": "essai"}))
    with zipfile.ZipFile(os.path.join(d, "takeout.zip"), "w") as z:           # sans compression, comme certains exports
        p = "Takeout/YouTube et YouTube Music/"
        z.writestr(p + "playlists/playlists.csv", "ID de la playlist,Titre\nPLabcdefghijklmnop,Soirée\n")
        z.writestr(p + "playlists/Soirée-vidéos.csv", "ID de la vidéo,Horodatage\ndQw4w9WgXcQ,2026-01-01T00:00:00+00:00\n5NV6Rdv1a3I,2026-01-01T00:00:00+00:00\nAAAAAAAAAAA,2026-01-01T00:00:00+00:00\n")
        z.writestr(p + "abonnements/abonnements.csv", "ID des chaînes,URL des chaînes,Titres des chaînes\nUCx,http://www.youtube.com/channel/UCx,Daft Punk\n")
    t = lambda i, n, a, x="": f"<key>{i}</key><dict><key>Track ID</key><integer>{i}</integer><key>Name</key><string>{n}</string><key>Artist</key><string>{a}</string><key>Total Time</key><integer>232000</integer>{x}</dict>"
    open(os.path.join(d, "apple.xml"), "w", encoding="utf-8").write('<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>Tracks</key><dict>'
        + t(1, "Papaoutai", "Stromae", "<key>Loved</key><true/>") + t(2, "Rock &amp; Roll", "Led Zeppelin")
        + "</dict><key>Playlists</key><array><dict><key>Name</key><string>Bibliothèque</string><key>Master</key><true/></dict><dict><key>Name</key><string>Sport</string><key>Playlist Items</key><array><dict><key>Track ID</key><integer>2</integer></dict></array></dict></array></dict></plist>")


if __name__ == "__main__":
    main(sys.argv[1])
