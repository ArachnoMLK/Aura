# Nightloop

*(anciennement Aura : l'adresse du projet et quelques fichiers gardent ce nom pour que les mises à jour continuent de marcher)*

Un lecteur de musique personnel façon Spotify, pour **PC Windows**, **Android** et **iPhone**.
Recherche, bibliothèque, playlists, téléchargements hors ligne, paroles, Jam entre amis, jeux et succès.

[![Version](https://img.shields.io/github/v/release/ArachnoMLK/Aura?label=version&color=8b5cf6)](https://github.com/ArachnoMLK/Aura/releases/latest)
[![Téléchargements Android](https://img.shields.io/github/downloads/ArachnoMLK/Aura/total?label=t%C3%A9l%C3%A9chargements%20Android&color=ec4899)](https://github.com/ArachnoMLK/Aura/releases)
[![Étoiles](https://img.shields.io/github/stars/ArachnoMLK/Aura?label=%C3%A9toiles&color=eab308)](https://github.com/ArachnoMLK/Aura/stargazers)

![Nightloop sur PC et sur téléphone](captures/accueil.jpg)

| ![Blind test, avec et sans le mode daltonien](captures/jeux.jpg) | ![Page des succès](captures/succes.jpg) |
| --- | --- |

> Projet personnel et non commercial. La musique vient de sources publiques (YouTube / YouTube Music) via `yt-dlp` et `ytmusicapi` : respecte les droits des artistes et les conditions des services.

## Fonctionnalités

- **Recherche** classée selon tes goûts (artistes écoutés, likes, abonnements), et **recherche hors ligne** dans tes sons téléchargés
- **Bibliothèque** : titres likés, playlists, artistes suivis, historique, synchronisés entre le PC et le téléphone
- **Téléchargements** : un son téléchargé est toujours lu depuis la mémoire, sans réseau
- **Mode hors ligne automatique** : l'appli détecte la coupure, grise ce qui n'est pas téléchargé et bloque ce qui a besoin d'Internet
- **Recommandations** : Nightloop apprend de tes écoutes (ce que tu finis, ce que tu passes, l'heure, le jour, l'ambiance du moment) et te propose une sélection « Pour toi ». Le même moteur sert aux mix du jour, à l'aléatoire intelligent, à la radio et à la recherche
- **Mes goûts** : vois ce que Nightloop a compris, coupe ce que tu ne veux pas partager avec le moteur, ou efface tout. Les données d'écoute restent sur tes appareils
- **Lecture en cours** : pochette, paroles synchronisées
- **Jam** : tes amis rejoignent ta session depuis leur appli Nightloop (avec leur compte) ou leur navigateur, par le réseau, un lien, un code ou un QR code. Jam publique ou protégée par mot de passe. Chacun ajoute des sons, vote, discute ; tu choisis qui peut contrôler la lecture. Vote pour passer, file triée par les votes, limite par personne, dédicaces, sondages, mode grand écran et récap de fin
- **Transfert de playlists** : depuis un lien Spotify, Deezer ou YouTube, un fichier CSV / M3U ou une simple liste, et d'un Nightloop à un autre avec un code à copier-coller
- **Jeux musicaux**, seul ou en Jam : blind test, voix d'écureuil, pochette floue, paroles à trou, le plus écouté, qui l'a ajouté, tournoi de sons
- **Succès** : niveau, paliers et récompenses pour l'écoute et pour les parties jouées contre les autres ; tout reste sur ton profil
- **Personnalisation** : couleur, fond, visualiseur, pochette vinyle, police, tailles, rubriques de l'accueil
- **Mode daltonien** : couleurs faciles à distinguer et formes sur les réponses des jeux, les interrupteurs et les votes
- **Télés et enceintes** : celles du Wi-Fi compatibles DLNA apparaissent dans *Appareils*, rien à installer dessus (Nightloop doit tourner sur le PC)
- **Mode paysage** (quand un deuxième appareil est connecté) : tourne ton téléphone à l'horizontale, il devient une télécommande à gros boutons pour le PC (ou l'appareil qui joue)
- **Android** : appli autonome (fonctionne sans le PC), notification et contrôles casque, widget

## Installer sur le PC (Windows)

1. Télécharge **`Nightloop-windows.zip`** dans les [Releases](../../releases/latest), puis décompresse-le (par exemple dans Documents). Ne déplace plus le dossier ensuite.
2. Double-clique sur **`Installer Nightloop (PC).bat`**. S'il manque Python, il propose de l'installer. Python sert seulement à faire tourner `yt-dlp`. Il ajoute aussi FFmpeg et crée les raccourcis Bureau / menu Démarrer.
3. Lance **Nightloop** depuis le Bureau. Au premier lancement, autorise Nightloop sur les **réseaux privés** (nécessaire pour le téléphone et la Jam).

Une icône près de l'horloge permet de rouvrir la fenêtre, mettre en pause, changer de titre ou masquer la fenêtre sans couper la musique.

Pour arrêter Nightloop : clic droit sur cette icône > *Quitter Nightloop*, ou tape « Quitter Nightloop » dans la recherche Windows.

## Installer sur Android (depuis le PC)

1. Sur le téléphone, active le **débogage USB** : *Paramètres > À propos du téléphone > Informations sur le logiciel*, touche 7 fois « Numéro de version », puis *Options de développement > Débogage USB*.
2. Branche le téléphone au PC en USB.
3. Double-clique sur **`Installer sur Android.bat`**.

Le script récupère `adb` (les outils officiels de Google) s'il n'est pas déjà sur le PC, prend la dernière version de Nightloop publiée dans les [Releases](../../releases/latest), attend le téléphone, installe l'appli et la lance. Pour mettre à jour, relance-le : tes données sont gardées.
Android 14 ou plus récent est nécessaire.

Options : `outils\installer-android.ps1 -Apk chemin\vers\Aura.apk` pour installer un APK précis, `-Adb chemin\vers\adb.exe` pour utiliser un adb existant.

Sans PC : télécharge `Aura.apk` depuis les [Releases](../../releases/latest) directement sur le téléphone et ouvre-le (autorise l'installation depuis cette source).

## Mises à jour

Nightloop vérifie au démarrage si une version plus récente est publiée dans les [Releases](../../releases/latest), et propose de l'installer. Tu peux aussi vérifier dans *Réglages > Mises à jour*.

- **PC** : Nightloop remplace ses fichiers puis redémarre. `data/` n'est pas touché, et l'ancienne version est gardée dans `data/version-precedente`. Un dossier cloné avec Git n'est jamais modifié : utilise `git pull`.
- **Android** : l'appli prend la version la plus récente, sur GitHub ou sur ton PC, puis Android demande de confirmer.
- **Android par câble** : relance `Installer sur Android.bat`.

## Utiliser sur iPhone

L'iPhone passe par Nightloop sur le PC (même Wi-Fi) :

1. Sur le PC, dans Nightloop : *Réglages > Connecter un téléphone*.
2. Sur l'iPhone, scanne le QR code : Nightloop s'ouvre dans Safari.
3. *Partager > Sur l'écran d'accueil* pour l'avoir comme une appli.

## Fabriquer l'APK soi-même

L'appli Android est en Java, construite sans Gradle ni Android Studio par `android/build.py`.
Il faut un JDK 17, les build-tools Android (d8, aapt2, zipalign, apksigner) et `android.jar` de la plateforme 36, rangés ainsi :

```
<outils>/jdk/jdk-17…/
<outils>/bt/android-16/
<outils>/plat/android-36/android.jar
```

Indique ce dossier avec la variable `AURA_OUTILS`, ou écris son chemin dans `android/outils.txt`, ou place-le dans `android/outils`. Puis :

```
python android/build.py
```

L'APK sort dans `android/Aura.apk` (une clé de signature locale est créée au premier build ; garde-la pour pouvoir mettre à jour l'appli sans la désinstaller).

## Organisation

| Dossier / fichier | Rôle |
|---|---|
| `rust/` | Nightloop pour Windows : le serveur (port 5173), la fenêtre et l'icône dans un seul programme |
| `server.py` et les autres `.py` | ancien serveur en Python, gardé en secours si Windows refuse `Nightloop.exe` |
| `static/` | interface (partagée par le PC, l'appli Android et l'iPhone) |
| `android/` | appli Android (Java) et son script de build |
| `outils/` | scripts d'installation PC et Android, fabrication de `Nightloop.exe` (`paquet.py`) |
| `data/` | tes données (bibliothèque, réglages) : créé au lancement, jamais publié |
