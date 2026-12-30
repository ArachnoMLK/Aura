/* =====================================================================
   AURA — nouveautés montrées à l'ouverture après une mise à jour.
   Une entrée par version, la plus récente en premier (android/build.py
   refuse de créer une version sans son entrée).
     items : [icône, titre, explication]      fix : petites corrections
   (Chargé avant app.js.)
   ===================================================================== */
'use strict';
/* Nom d'une version : 1.0 à 1.59, puis 2.0 à partir du numéro 60 (le numéro interne continue de monter de 1 en 1). */
const vName = n => n < 60 ? `1.${n}` : `2.${n - 60}`;
const NEWS = [
  { v: 71, items: [], fix: ["On PC, a hidden window now uses almost no power: behind a game, minimized or hidden, the display stops and the music keeps playing."] },
  { v: 70, items: [], fix: ["The Pioneer, Rainbow, Hologram and Legend frames now show even when animations are turned off."] },
  { v: 69, items: [['folder', "Import your own songs", "Library, “Import my files”: MP3, FLAC, M4A, WAV… Title, artist and cover are read automatically. On PC, you can also drop files onto the window."], ['video', "Even videos", "Choose a video: Nightloop only keeps the sound."], ['devices', "From phone to PC", "A song imported on your phone is copied to your PC when they are linked. A song imported on the PC can be played and downloaded from the phone."]], fix: [] },
  { v: 68, items: [['queue', "Remove a song from the queue", "In the queue, swipe a song left to remove it. “Undo” puts it back in place."]], fix: ["A song removed from the queue no longer comes back after a restart, or with the phone screen off.", "With “Repeat queue”, every upcoming song can now be removed."] },
  { v: 67, items: [['shuffle', "Smart shuffle: back to the earlier picks", "Suggestions stay close to your playlist and your taste. They no longer drift away as you listen, and a song you already love can come back."]], fix: ["Smart shuffle no longer runs out of suggestions when a service takes too long to answer."] },
  { v: 66, items: [['share', "Transfer your whole profile", "Library, \"Transfer\": paste your Deezer, Spotify or YouTube profile link. Playlists, liked songs, artists and albums arrive in one go, and you choose what to keep."], ['folder', "Even what is private", "Nightloop also reads the data file provided by Spotify, Google or Apple Music. Help is in the same window."]], fix: ["A long transfer can be paused, then resumed even after closing Nightloop.", "Japanese, Arabic and Korean titles are found more reliably when importing.", "On the phone, you can choose a file to import."] },
  { v: 65, items: [['music', "Crossfade, rebuilt", "Nightloop measures the end of each track and the start of the next one, then picks the transition that suits them: on the beat when tempos are close, a direct entry, or an ending left alone."], ['play', "Hear it right away", "Settings, \"Crossfade style\", \"Try it\" button: playback jumps to just before the next transition."]], fix: ["The volume no longer drops in the middle of a crossfade.", "Silences at the start and end of tracks are removed.", "Album tracks follow each other just like on the record.", "Pausing during a crossfade stops both tracks.", "\"End of track\" sleep timer: it really stops at the end, even with crossfade on."] },
  { v: 64, items: [['sparkle', "Nightloop, all the way", "The old name is gone from the screens, the widget, shared pictures and Windows shortcuts."]], fix: [] },
  { v: 63, items: [['clock', "ListenBrainz, all caught up", "In Settings, “Check my listens” compares all your devices with your profile, adds what is missing and removes duplicates."],
    ['queue', "Rearrange your queue", "Drag a track higher or lower: with the handle on the right on a phone, anywhere on the row with a mouse."]],
    fix: ["Two devices now combine their histories. Before, the last one could erase listens from the other: they have been restored.", "ListenBrainz shows the same total on all your devices."] },
  { v: 62, items: [['sparkle', "“For you” gets bolder", "More than half are songs you’ve never played: more from an album you like, an artist you heard on a feature, artists close to yours."],
    ['shuffle', "Unpredictable smart shuffle", "Suggestions now come at random instead of at a fixed pace. The longer you listen, the further they drift from your habits. Skip one and they come closer again."]],
    fix: ["Inside a playlist, the search bar at the top searches that playlist. A button lets you search everywhere.", "In Settings, the same bar finds a setting: type “alarm”, “language” or “bass”.", "Going back during a suggestion no longer loses it."] },
  { v: 61, items: [['sparkle', "Clearer ListenBrainz", "If your listens are rejected, Nightloop tells you why and what to do, such as confirming your email address."]],
    fix: ["On phones, the number of downloaded songs now correctly says “on your phone”."] },
  { v: 60, items: [['sparkle', 'Nightloop 2.0', "On Windows, the app has been completely rewritten in Rust: one small program, faster to open and to search."],
    ['devices', "A real window", "Nightloop has its own window, which keeps its size and position. Music keeps playing when you close it: the icon near the clock opens it again."],
    ['next', "Taskbar buttons", "Hover over the Nightloop icon: previous, pause and next are right there, without opening the window."],
    ['share', "The song tag within reach", "In the full player, a small button shows the song’s tag. One tap copies it."]],
    fix: ["On first launch, Windows may ask to allow Nightloop on the network: accept private networks, otherwise your phone will no longer see the PC.", "The Pioneer frame is now reserved for those who were here before 2.0. Thank you!"] },
  { v: 53, items: [['sparkle', "Nightloop, a new name", "New name and new logo: a loop shaped like a crescent moon. Same app, with your music, accounts and settings."]], fix: ["Downloaded music stays where it is: nothing to move.", "Links already shared still work."] },
  { v: 52, items: [['alarm', "A real alarm", "On Android, it rings even with the app closed and the screen locked, with its own screen. Separate volume, gentle rise, snooze and a backup ringtone: Settings > Wake up to music."],
    ['globe', "Français", "The app also exists in French: Settings > Language."],
    ['search', "Sort and filter your playlists", "By title, artist, album, length or number of plays, with a search inside the list."],
    ['library', "A tidier library", "Pin your playlists to the top, and show only playlists, albums, artists or podcasts."],
    ['queue', "Keep your queue", "One button turns the queue into a playlist."],
    ['clock', "Speed and mono sound", "Music and podcasts from ×0.75 to ×2, each with its own speed. Mono sound helps with a single earbud."],
    ['sparkle', "Ready-made themes", "Six moods in one click, your choice of start page, and of what swiping right does."],
    ['devices', "Visible sync", "A small animated card tells you what your devices just shared. The full history is in Settings."],
    ['phone', "The music doesn't stop any more", "On Android, it keeps going even if you open other heavy apps. Downloads also retry by themselves."]] },
  { v: 51, items: [['queue', "Swipe a song to the right", "On phones, in any list: it goes straight to the queue. The queue button also works again in the player."],
    ['prev', "Going back, fixed", "Going back to a song keeps its place in the history, and the songs after it replay in order."],
    ['heart-f', "Like and mode in the notification", "On Android, two more buttons: Like, and one that switches between shuffle and repeat."],
    ['share', "Links and tags", "A shared link opens in Nightloop. Each song also has a tag, the same for everyone, to type in the search."],
    ['vol', "Sound that fits your device", "Nightloop recognises bone conduction headphones, speakers, the car… and sets the equalizer. You can change it all in Settings."],
    ['sparkle', "More alive", "Covers scroll under your finger, buttons react, and a glass effect can be picked in Customization."]] },
  { v: 50, items: [['trophy', "Your listening log with ListenBrainz", "Settings > ListenBrainz: with a ListenBrainz account, your plays are kept there with statistics. You can turn it off anytime."],
    ['sparkle', "Recommended songs", "Once ListenBrainz knows you well enough, its picks get their own row on the home page, and your favourite artists there help Nightloop choose better."]] },
  { v: 49, items: [['users', "Nightloop on your Discord profile", "On PC, your friends see what you're playing, with the cover and progress. Nothing when paused, and you can turn it off in Settings > Playback."],
    ['trophy', "More rewards", "Four frames and six titles to unlock as you level up, a \"Rings\" visualizer, and a Pioneer frame for everyone who was here before 1.60."],
    ['sparkle', "A new sun", "The Sun visualizer is bigger: its core breathes with the bass and its rays turn slowly."],
    ['share', "Help Nightloop get better", "Settings > Help Nightloop: suggest an idea, or send a diagnostic of your device. Nothing is measured without your consent, and never your music."]],
    fix: ["A song downloaded while it plays no longer gets stuck at the end.", "The volume rises more gently.", "On PC, \"deno.exe\" or \"ffmpeg.exe\" error windows should no longer appear."] },
  { v: 48, items: [['wifi', "Songs filtered on mobile data", "Some mobile networks filter part of YouTube (restricted mode). Nightloop notices: the song is skipped right away without stopping your music, then it downloads by itself once you're back on Wi-Fi, so it plays anywhere."], ['wifi', "Going from Wi-Fi to mobile data", "When you leave your Wi-Fi, Nightloop no longer thinks it's offline: it checks the network before skipping a song, and songs that aren't downloaded keep playing on mobile data."], ['queue', "Queue checked in advance", "Upcoming songs are prepared while you listen: those that can't be played are greyed out with a cross, and will be skipped."]], fix: ["The \"Queue\" button in the big player shows the queue properly, on top of the player.", "On PC, if YouTube blocks your router's connection, Nightloop takes another route by itself.", "On PC, many songs no longer started: YouTube now asks for a short wait before giving the sound, and Nightloop respects it.", "A song without a cover no longer breaks the player display.", "The bitrate of Opus songs shows in \"Sound quality\".", "Small invisible errors when switching pages quickly are gone."] },
  { v: 47, items: [['download', "Offline mode whenever you want", "Settings > Offline: Nightloop stops using the Internet and only plays your downloaded songs. Handy to save data or on a plane. Tap the \"Offline\" pill to go back online."], ['tv', "Chromecast from the phone, without the PC", "With the Android app alone, the Chromecasts and Google/Nest speakers on your Wi-Fi show up in Devices: send them the music, control it from the phone, and \"Listen here\" takes it back."]] },
  { v: 46, items: [['sparkle', "The Nightloop logo while loading", "Wherever Nightloop loads something, its animated logo spins. A cover that isn't ready no longer shows the previous song's."], ['next', "Change song with a swipe, and undo", "Swipe the mini player or the cover: the bar follows your finger and shows the next or previous song. An \"Undo\" button brings you back to the song before, at the same moment."], ['music', "Wrapped with music", "Each page of your Wrapped has its own song, shown at the top left like on Instagram (with a mute button). More animations and transitions between pages."], ['gear', "Live preview in Settings", "Visualizer, full-screen cover and corners: a preview right below shows the change at once."], ['radio', "Radio: no shuffle", "A radio is already shuffled, so the shuffle button is greyed out."]], fix: ["Wrapped shows your top artists and most played songs properly, even in calm mode.", "The \"Linked accounts\" field in My taste no longer clears while you type.", "When a song has no lyrics, the message is centred, with no scroll bar."] },
  { v: 45, items: [['tv', "Chromecast and Google Home", "Your Chromecasts, Google/Nest speakers and Google TVs show up in Devices: send them the music in one click. Nightloop must be running on the PC."], ['mic', "\"Ok Google, play … on Nightloop\"", "On the phone and in Android Auto: ask for a playlist, your liked songs or an artist, and Nightloop plays it."], ['sparkle', "What's new, version by version", "If you missed several updates, each has its own title. The full history is in Settings > What's new in Nightloop."]], fix: ["A release notification tapped while the app is closed now opens the album."] },
  { v: 44, items: [['keyboard', "Shortcuts everywhere on the PC", "Ctrl+Alt+P play/pause, Ctrl+Alt+→ and ← next/previous song, Ctrl+Alt+↑ and ↓ volume, Ctrl+Alt+L like. It works even when Nightloop is hidden behind another window. Turn it off in Settings > Playback."]], fix: ["The keyboard's media keys also handle \"Stop\", fast forward and rewind."] },
  { v: 43, items: [['sparkle', "Your Wrapped", "Your year in music in full screen: minutes, favourite songs and artists, your moment, your discoveries and your musical vibe. On the home page in December and January, or in your \"This year\" recap."], ['users', 'Blend', "A playlist that blends your taste with another profile's, with the % of taste you share. Library > Blend."], ['mic', "Your DJ", "A voice introduces your songs now and then, like on the radio. Turn it on in Settings > Playback."], ['radio', "Release alerts", "A notification the day one of your artists releases a song. On the phone, even with the app closed."]], fix: ["A window opened right after closing another one no longer disappears."] },
  { v: 42, items: [['wifi', "The next song is already ready", "On the phone, the next song loads fully while you listen: on weak mobile data, the transition no longer cuts out."], ['folder', "Automatic backup", "On PC, your playlists, likes and taste are backed up every day (the last 10 are kept). Settings > Downloads to restore one."], ['download', "YouTube player always up to date", "On PC, Nightloop updates its YouTube player by itself, and right away if songs refuse to start."], ['sparkle', "Test versions", "In Settings > Updates, get new versions before everyone else to test them."], ['check', "Report a problem", "Settings > Updates: a report with recent errors, to copy or send in one tap."]], fix: ["A slow radio no longer replaces the song you started in the meantime."] },
  { v: 41, items: [['music', "A really smooth crossfade", "Songs blend without jolts or volume bumps, and a silent ending moves on right away."], ['radio', "Your radios", "On the home page: your radio, your artists' radios, radios for the moment, love, chill… They never stop."], ['wifi', "No more skipped songs on a weak network", "Nightloop waits for the connection and resumes the song where it stopped."], ['sparkle', "Smart shuffle", "Its songs are marked with a star, they also come from \"For you\", and it's adjustable in Settings > Playback."], ['queue', "Your queue", "You find it again when you reopen Nightloop, and a button clears it at once."], ['share', "Sharing links", "A link that opens for your friends in Spotify, Deezer, Apple Music or YouTube."], ['users', "Linked accounts", "In My taste, link your Deezer profile or a Spotify playlist: Nightloop learns your artists."], ['next', "Swipe the cover", "Left or right to change song, it follows your finger."], ['wifi', "Sound quality", "Shown under the title, in the big player."], ['download', "Export to Spotify, Deezer…", "In Transfer playlists, copy the list or save a file for tunemymusic.com."]] },
  { v: 40, items: [['sparkle', "What's new on opening", "After each update, Nightloop shows you what changes. You can see it again in Settings."]] },
  { v: 39, items: [['radio', "Better discoveries", "Nightloop dares more new songs, chosen from your taste."]] },
  { v: 38, items: [['pl-add', "Add to a playlist in two clicks", "Use the button next to the heart, in the player."], ['trash', "Remove a download", "Tap the song's download button again."]] },
  { v: 37, items: [['queue', "Your last 20 songs", "They're at the top of the queue. Tap a song to play it again."]] },
  { v: 36, fix: ["A short dropout no longer skips the song.", "The previous button no longer skips two songs."] },
  { v: 35, items: [['heart', "A \"For you\" selection", "On the home page, songs picked for the time of day and what you listen to."]] },
];

/** fenêtre des nouveautés : la version sort comme un disque, les changements sont la liste des titres.
    Plusieurs versions d'un coup (ou l'historique complet) : chacune garde son titre « Version 1.xx ». */
function newsOpen(since = NEWS[0].v - 1, { all = false } = {}) {
  const l = NEWS.filter(n => n.v > since);
  const block = n => (n.items || []).map(([ic, t, d]) => `<div class="nw-it">${icon(ic)}<div><b>${esc(t)}</b><p>${esc(d)}</p></div></div>`).join('')
    + (n.fix?.length ? `<div class="nw-it">${icon('check')}<div><b>Fixed</b>${n.fix.map(f => `<p>${esc(f)}</p>`).join('')}</div></div>` : '');
  const body = l.length > 1 ? l.map(n => `<h3 class="nw-v">Version ${vName(n.v)}</h3>${block(n)}`).join('') : l.map(block).join('');
  const title = all ? "Version history" : l.length > 1 ? `${l.length} updates at once` : "What's new in Nightloop";
  modal(`<div class="nw"><div class="nw-art" aria-hidden="true"><div class="nw-disc"><i></i></div><div class="nw-sleeve"><span>nightloop</span><b>${vName(NEWS[0].v)}</b></div></div>
    <div class="nw-txt"><h2>${title}</h2>
      <div class="nw-list" tabindex="0">${body}</div>
      <button class="btn solid" data-close>${all ? "Close" : "Let's go"}</button></div></div>`, m => $('.nw .btn', m).focus({ preventScroll: true }));
}
/** au démarrage : une seule fois par version, et jamais par-dessus une autre fenêtre */
async function newsCheck() {
  if (GUEST) return;
  const last = NEWS[0].v, seen = store.get('newsSeen', 0);
  if (seen >= last) return;
  if (!seen && !S.recents.length && !S.liked.length && !S.playlists.length) return store.set('newsSeen', last);      // première installation : tout est nouveau
  while (document.hidden || $('#modal-root .backdrop') || document.body.classList.contains('deck') || $('#game')) await sleep(1500);
  store.set('newsSeen', last);
  newsOpen(seen || 34);
}
