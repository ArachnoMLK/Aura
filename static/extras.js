/* =====================================================================
   Trier et filtrer une playlist, épingler, garder la file, vitesse de lecture, son mono, thèmes tout faits,
   geste au choix, page d'ouverture. (Chargé avant app.js.)
   ===================================================================== */
'use strict';

/* ---------- playlists : filtre et tri (l'ordre d'origine n'est jamais modifié) ---------- */
const PL_SORT = { '': 'Ordre de la playlist', title: 'Titre', artist: 'Artiste', album: 'Album', dur: 'Durée', plays: 'Les plus écoutés' };
const plSorts = () => (S.settings.plSort = S.settings.plSort || {});
const foldTxt = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function sortTracks(tracks, by) {
  if (!by || !(by in PL_SORT)) return tracks;
  const txt = k => (a, b) => foldTxt(a[k]).localeCompare(foldTxt(b[k]), 'fr', { numeric: true });
  const f = { title: txt('title'), artist: (a, b) => txt('artist')(a, b) || txt('title')(a, b), album: (a, b) => (a.album ? 0 : 1) - (b.album ? 0 : 1) || txt('album')(a, b), dur: (a, b) => (a.duration || 0) - (b.duration || 0), plays: (a, b) => (S.plays[b.id] || 0) - (S.plays[a.id] || 0) }[by];
  return [...tracks].sort(f);
}
const colToolsHTML = (n, key) => n < 5 ? '' : `<div class="col-tools"><label class="col-find">${icon('search')}<input type="text" id="col-q" placeholder="Chercher dans la liste" aria-label="Chercher dans la liste" autocomplete="off"></label><button class="chip" id="col-sort">${esc(PL_SORT[plSorts()[key] || ''])}</button></div>`;
/** branche la recherche et le tri d'une page de playlist ; `box` contient les lignes */
function colTools(v, tracks, ctx, opt) {
  const box = $('#col-rows', v), q = $('#col-q', v), btn = $('#col-sort', v); if (!box) return;
  const draw = () => {
    const w = foldTxt(q?.value).split(/\s+/).filter(Boolean), by = plSorts()[ctx.key] || '';
    let l = sortTracks(tracks, by); if (w.length) l = l.filter(t => { const s = foldTxt(`${t.title} ${t.artist} ${t.album || ''}`); return w.every(x => s.includes(x)); });
    const changed = l !== tracks;                                        // triée ou filtrée : on ne peut pas y déplacer les sons à la souris
    box.innerHTML = l.length ? trackRows(l, { ...ctx, changed }, opt) : `<p class="muted col-none">Aucun son ne correspond.</p>`;
    if (!l.length) lists[ctx.key] = { tracks: [], ctx: { ...ctx, changed }, o: opt };
    vTick(); syncPlayingMarks();
  };
  let tm; if (q) q.oninput = () => { clearTimeout(tm); tm = setTimeout(draw, 120); };
  if (btn) btn.onclick = e => openMenu(e, Object.entries(PL_SORT).map(([k, n]) => ({ ic: (plSorts()[ctx.key] || '') === k ? 'check' : 'music', t: n, fn: () => { if (k) plSorts()[ctx.key] = k; else delete plSorts()[ctx.key]; save('settings'); btn.textContent = n; draw(); } })));
  if (plSorts()[ctx.key] && tracks.length >= 5) draw();
}

/* ---------- playlists épinglées, et filtres de la bibliothèque ---------- */
const plSorted = () => [...S.playlists.filter(p => p.pin), ...S.playlists.filter(p => !p.pin)];
function togglePin(p) { if (p.pin) delete p.pin; else p.pin = 1; save('playlists'); renderSidebar(); toast(p.pin ? `« ${p.name} » épinglée en haut` : 'Playlist désépinglée', 'check'); if (route.v === 'library') rerender(); }
let libKind = '';
const LIB_KINDS = [['', 'Tout'], ['pl', 'Playlists'], ['al', 'Albums'], ['ar', 'Artistes'], ['po', 'Podcasts']];
const libChips = has => `<div class="chips lib-chips">${LIB_KINDS.filter(([k]) => !k || has[k]).map(([k, n]) => `<button class="chip ${libKind === k ? 'active' : ''}" data-lk="${k}">${n}</button>`).join('')}</div>`;

/* ---------- la file d'attente devient une playlist ---------- */
function saveQueue() {
  const l = [P.track, ...upcoming()].filter((t, i, a) => t && !t.ep && a.findIndex(x => x?.id === t.id) === i);
  if (!l.length) return toast('La file est vide', 'queue'); newPlaylistModal(l.slice(0, 500));
}

/* ---------- vitesse de lecture (musique et podcasts séparés) et son mono ---------- */
const SPEEDS = [.75, 1, 1.25, 1.5, 2];
const spKey = t => t?.ep ? 'speedEp' : 'speed';
/** en Jam ou piloté à plusieurs, tout le monde doit avancer au même rythme */
const speedOf = t => JAMS || jamGuest() ? 1 : +S.settings[spKey(t)] || 1;
function applySpeed(t = P.track) { const r = speedOf(t); for (const d of E.decks) { d.audio.preservesPitch = true; d.audio.defaultPlaybackRate = d.audio.playbackRate = r; } }
function setSpeed(k, r) { S.settings[k] = r; save('settings'); applySpeed(); nativeMedia(); if (JAMS || jamGuest()) toast('En Jam, la vitesse reste normale pour tout le monde', 'users'); }
const spTxt = r => (r === 1 ? 'Normale' : '×' + String(r).replace('.', ','));
const speedMenu = e => openMenu(e, [{ title: P.track?.ep ? 'Vitesse des podcasts' : 'Vitesse de la musique' }, ...SPEEDS.map(r => ({ ic: speedOf(P.track) === r ? 'check' : 'clock', t: spTxt(r), fn: () => { setSpeed(spKey(P.track), r); if (route.v === 'settings') rerender(); } }))]);
function applyMono() { const n = E.eq?.[0]; if (!n) return; n.channelCountMode = S.settings.mono ? 'explicit' : 'max'; n.channelCount = S.settings.mono ? 1 : 2; }
const speedHTML = () => [['speed', 'Vitesse de la musique', 'La voix et les notes gardent leur hauteur.'], ['speedEp', 'Vitesse des podcasts', 'Réglée à part de la musique.']]
  .map(([k, n, d]) => `<div class="set-row"><div class="lab"><b>${n}</b><small>${d}</small></div><div class="seg">${SPEEDS.map(r => `<button data-sp="${k}" data-r="${r}" class="${(+S.settings[k] || 1) === r ? 'on' : ''}">${spTxt(r)}</button>`).join('')}</div></div>`).join('');
function speedBind(v) { $$('[data-sp]', v).forEach(b => b.onclick = () => { setSpeed(b.dataset.sp, +b.dataset.r); $$(`[data-sp="${b.dataset.sp}"]`, v).forEach(x => x.classList.toggle('on', x === b)); }); }

/* ---------- geste « glisser un son vers la droite » : action au choix ---------- */
const SWIPES = {
  '': ['File d’attente', 'queue', t => addToQueue(t)],
  next: ['Lire ensuite', 'next', t => addToQueue(t, true)],
  like: ['J’aime', 'heart', t => toggleLike(t)],
  pl: ['Ajouter à une playlist', 'plus', t => playlistMenu({ clientX: innerWidth / 2, clientY: innerHeight / 2, preventDefault() { }, stopPropagation() { } }, t)],
  off: ['Rien', 'close', null],
};
const swipeAct = () => SWIPES[S.settings.swipe || ''] || SWIPES[''];

/* ---------- thèmes tout faits : plusieurs réglages d'un coup ---------- */
const LOOKS = {
  'Origine': { theme: '', bg: '', corners: '', font: '', coverShape: '', glass: '' },
  'Minimal': { theme: '#e4e4e7', bg: 'black', corners: 'sharp', font: 'system', coverShape: 'square', glass: 'off' },
  'Néon': { theme: '#ec4899', bg: 'stars', corners: 'round', font: '', coverShape: '', glass: 'full' },
  'Vinyle': { theme: '#f97316', bg: 'soft', corners: 'sharp', font: 'serif', coverShape: 'vinyl', glass: '' },
  'Terminal': { theme: '#22c55e', bg: 'black', corners: 'sharp', font: 'mono', coverShape: 'square', glass: 'off' },
  'Océan': { theme: '#14b8a6', bg: 'soft', corners: 'round', font: '', coverShape: '', glass: 'full' },
};
const themeOn = n => Object.entries(LOOKS[n]).every(([k, v]) => (S.settings[k] || '') === v);
const STARTS = { '': 'Accueil', library: 'Bibliothèque', search: 'Recherche', liked: 'Titres likés' };
const startRoute = () => ({ library: { v: 'library' }, search: { v: 'search' }, liked: { v: 'collection', kind: 'liked' } })[S.settings.start] || { v: 'home' };
const segRow = (n, d, at, o, cur) => `<div class="set-row"><div class="lab"><b>${n}</b><small>${d}</small></div><div class="seg">${o.map(([k, t]) => `<button data-${at}="${esc(k)}" class="${cur(k) ? 'on' : ''}">${esc(t)}</button>`).join('')}</div></div>`;
const themesHTML = () => segRow('Thème tout fait', 'Change la couleur, le fond, les coins, la police et la pochette d’un coup.', 'theme', Object.keys(LOOKS).map(n => [n, tr(n)]), themeOn);
const habitsHTML = () => segRow('Page d’ouverture', 'La première page affichée quand l’appli démarre.', 'start', Object.entries(STARTS), k => (S.settings.start || '') === k)
  + (isMobile() ? segRow('Glisser un son vers la droite', 'Ce que fait le geste dans les listes.', 'swipe', Object.entries(SWIPES).map(([k, [n]]) => [k, n]), k => (S.settings.swipe || '') === k) : '');
function extrasBind(v) {
  $$('[data-theme]', v).forEach(b => b.onclick = () => {
    const st = S.settings, t = LOOKS[b.dataset.theme], was = Object.fromEntries(Object.keys(t).map(k => [k, st[k] || '']));
    const put = x => { Object.assign(st, x); save('settings'); applyCustom(); recolor(); if (route.v === 'settings') rerender(); };
    put(t); toast(`Thème « ${tr(b.dataset.theme)} »`, 'sparkle', null, { label: 'Annuler', fn: () => put(was) });
  });
  for (const k of ['start', 'swipe']) $$(`[data-${k}]`, v).forEach(b => b.onclick = () => { S.settings[k] = b.dataset[k]; save('settings'); $$(`[data-${k}]`, v).forEach(x => x.classList.toggle('on', x === b)); });
}

/* ---------- fenêtre Windows (programme en Rust) : icône près de l'horloge et boutons de la barre des tâches ---------- */
function winState() { window.ipc?.postMessage(JSON.stringify({ title: P.track?.title || '', artist: P.track?.artist || '', playing: !P.paused })); }
window.auraWin = c => ({ toggle: togglePlay, next, prev })[c]?.();
