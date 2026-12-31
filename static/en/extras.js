/* =====================================================================
   Trier et filtrer une playlist, épingler, garder la file, vitesse de lecture, son mono, thèmes tout faits,
   geste au choix, page d'ouverture. (Chargé avant app.js.)
   ===================================================================== */
'use strict';

/* ---------- playlists : filtre et tri (l'ordre d'origine n'est jamais modifié) ---------- */
const PL_SORT = { '': "Playlist order", added: "Date added", title: "Title", artist: "Artist", album: 'Album', dur: "Length", plays: "Most played" };
/* Date d'ajout : « ad » sur chaque titre d'une playlist ou des likés (absente = ajouté avant la 2.13) ; « at » pour les téléchargements. */
const addedAt = t => t.ad || t.at || 0;
const dated = t => ({ ...keep(t), ad: Date.now() });
function addedTxt(t) {
  const x = addedAt(t); if (!x) return '—';
  const j = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(x).setHours(0, 0, 0, 0)) / 864e5);
  return j <= 0 ? "Today" : j === 1 ? "Yesterday" : j < 7 ? `${j} days ago` : new Date(x).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
const plSorts = () => (S.settings.plSort = S.settings.plSort || {});
const foldTxt = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function sortTracks(tracks, by) {
  if (!by || !(by in PL_SORT)) return tracks;
  const txt = k => (a, b) => foldTxt(a[k]).localeCompare(foldTxt(b[k]), 'fr', { numeric: true });
  const f = { added: (a, b) => addedAt(b) - addedAt(a), title: txt('title'), artist: (a, b) => txt('artist')(a, b) || txt('title')(a, b), album: (a, b) => (a.album ? 0 : 1) - (b.album ? 0 : 1) || txt('album')(a, b), dur: (a, b) => (a.duration || 0) - (b.duration || 0), plays: (a, b) => (S.plays[b.id] || 0) - (S.plays[a.id] || 0) }[by];
  return [...tracks].sort(f);
}
const colToolsHTML = (n, key) => n < 5 ? '' : `<div class="col-tools"><label class="col-find">${icon('search')}<input type="text" id="col-q" placeholder="Search in the list" aria-label="Search in the list" autocomplete="off"></label><button class="chip" id="col-sort">${esc(PL_SORT[plSorts()[key] || ''])}</button></div>`;
/* La barre du haut cherche dans la playlist ouverte, ou dans les Réglages. FIND garde ce qui est tapé quand la page se redessine. */
const FIND = { key: '', q: '' };
const findIn = () => $('#view #col-q, #view #set-q');                     // le champ de la playlist ouverte ou des Réglages, s'il y en a un
/** la barre du haut suit la page : « Chercher dans … » sur une playlist, recherche générale ailleurs */
function findBar(name) {
  const si = $('#search-input'); if (!si) return;
  si.placeholder = name ? `Search in “${name}”` : "What do you want to hear?";
  if (name) { si.value = FIND.q; FIND.bar = true; }
}
/** texte tapé en haut : filtre la playlist ; rend false s'il faut chercher partout (pas de playlist ouverte, ou lien/tag collé) */
function findType(txt) {
  const q = findIn(); if (!q || exactId(txt.trim())) return false;
  q.value = txt; q.oninput();
  const top = q.closest('.col-tools').getBoundingClientRect().top, sc = $('#view-wrap'), y = sc.getBoundingClientRect().top + 84;
  if (top > y + 120 || top < y) sc.scrollTop += top - y;                  // la liste vient sous la barre
  return true;
}
function findAll() { const x = FIND.q.trim(); FIND.q = ''; rememberSearch(x); go({ v: 'search', q: x }); }
/* ---------- chercher un réglage ---------- */
const setFindHTML = () => `<div class="col-tools set-find"><label class="col-find">${icon('search')}<input type="text" id="set-q" placeholder="Search settings" aria-label="Search settings" autocomplete="off"></label></div><div id="set-none" hidden><p class="muted">No matching setting.</p><button class="btn col-all">${icon('search')}<span></span></button></div>`;
/** garde les lignes dont le nom, l'explication, les boutons ou la rubrique contiennent tous les mots */
function setFilter(v) {
  const q = $('#set-q', v); if (!q) return; FIND.q = q.value;
  const si = $('#search-input'); if (si !== document.activeElement) si.value = FIND.q;
  const w = foldTxt(FIND.q).split(/\s+/).filter(Boolean), ok = s => w.every(x => s.includes(x)); let n = 0;
  for (const g of $$('.settings > *', v)) {
    if (g.matches('h1, .set-find, #set-none')) continue;
    const t = $(':scope > h2', g), title = foldTxt(t?.textContent), rows = t ? [...g.children].filter(x => x !== t) : [g]; let any = 0, prev = false;
    for (const x of rows) {                                              // un bloc sans nom (curseurs, aperçu) suit la ligne au-dessus de lui
      const hit = !w.length || ok(title + ' ' + foldTxt(x.textContent)) || !x.matches('.set-row') && prev;
      if (x.matches('.set-row')) prev = hit; x.classList.toggle('set-hid', !hit); if (hit) any++;
    }
    if (t) g.classList.toggle('set-hid', !any); n += any;
  }
  const none = $('#set-none', v); none.hidden = n > 0; $('.col-all span', none).textContent = `Search “${FIND.q.trim()}” everywhere`;
}
function setFind(v) {
  const q = $('#set-q', v); if (!q) return;
  if (FIND.key !== 'settings') Object.assign(FIND, { key: 'settings', q: '' });
  q.value = FIND.q; findBar("Settings"); let tm; q.oninput = () => { clearTimeout(tm); tm = setTimeout(() => setFilter(v), 100); };
  $('#set-none .col-all', v).onclick = findAll;
  if (FIND.q) { setFilter(v); setTimeout(() => FIND.q && $('#set-q', v) === q && setFilter(v), 700); }      // des lignes arrivent un peu après
}
/** branche la recherche et le tri d'une page de playlist ; `box` contient les lignes */
function colTools(v, tracks, ctx, opt) {
  const box = $('#col-rows', v), q = $('#col-q', v), btn = $('#col-sort', v); if (!box) return;
  if (FIND.key !== ctx.key) Object.assign(FIND, { key: ctx.key, q: '' });
  if (q) { q.value = FIND.q; findBar(ctx.name); }
  const draw = () => {
    FIND.q = q?.value || ''; const si = $('#search-input'); if (q && si !== document.activeElement) si.value = FIND.q;
    const w = foldTxt(q?.value).split(/\s+/).filter(Boolean), by = plSorts()[ctx.key] || '';
    let l = sortTracks(tracks, by); if (w.length) l = l.filter(t => { const s = foldTxt(`${t.title} ${t.artist} ${t.album || ''}`); return w.every(x => s.includes(x)); });
    const changed = l !== tracks;                                        // triée ou filtrée : on ne peut pas y déplacer les sons à la souris
    box.innerHTML = l.length ? trackRows(l, { ...ctx, changed }, opt) : `<p class="muted col-none">No song matches.</p>`;
    if (!l.length) lists[ctx.key] = { tracks: [], ctx: { ...ctx, changed }, o: opt };
    if (w.length && !OFFLINE) {
      box.insertAdjacentHTML('beforeend', `<button class="btn col-all">${icon('search')}<span>Search “${esc(FIND.q.trim())}” everywhere</span></button>`);
      $('.col-all', box).onclick = findAll;
    }
    vTick(); syncPlayingMarks();
  };
  let tm; if (q) q.oninput = () => { clearTimeout(tm); tm = setTimeout(draw, 120); };
  if (btn) btn.onclick = e => openMenu(e, Object.entries(PL_SORT).map(([k, n]) => ({ ic: (plSorts()[ctx.key] || '') === k ? 'check' : 'music', t: n, fn: () => { if (k) plSorts()[ctx.key] = k; else delete plSorts()[ctx.key]; save('settings'); btn.textContent = n; draw(); } })));
  if ((plSorts()[ctx.key] || FIND.q) && tracks.length >= 5) draw();
}

/* ---------- playlists épinglées, et filtres de la bibliothèque ---------- */
const plSorted = () => [...S.playlists.filter(p => p.pin), ...S.playlists.filter(p => !p.pin)];
function togglePin(p) { if (p.pin) delete p.pin; else p.pin = 1; save('playlists'); renderSidebar(); toast(p.pin ? `"${p.name}" pinned to the top` : "Playlist unpinned", 'check'); if (route.v === 'library') rerender(); }
let libKind = '';
const LIB_KINDS = [['', "All"], ['pl', 'Playlists'], ['al', 'Albums'], ['ar', "Artists"], ['po', 'Podcasts']];
const libChips = has => `<div class="chips lib-chips">${LIB_KINDS.filter(([k]) => !k || has[k]).map(([k, n]) => `<button class="chip ${libKind === k ? 'active' : ''}" data-lk="${k}">${n}</button>`).join('')}</div>`;

/* ---------- la file d'attente devient une playlist ---------- */
function saveQueue() {
  const l = [P.track, ...upcoming()].filter((t, i, a) => t && !t.ep && a.findIndex(x => x?.id === t.id) === i);
  if (!l.length) return toast("The queue is empty", 'queue'); newPlaylistModal(l.slice(0, 500));
}

/* ---------- vitesse de lecture (musique et podcasts séparés) et son mono ---------- */
const SPEEDS = [.75, 1, 1.25, 1.5, 2];
const spKey = t => t?.ep ? 'speedEp' : 'speed';
/** en Jam ou piloté à plusieurs, tout le monde doit avancer au même rythme */
const speedOf = t => JAMS || jamGuest() ? 1 : +S.settings[spKey(t)] || 1;
function applySpeed(t = P.track) { const r = speedOf(t); for (const d of E.decks) { d.audio.preservesPitch = true; d.audio.defaultPlaybackRate = d.audio.playbackRate = r; } }
function setSpeed(k, r) { S.settings[k] = r; save('settings'); applySpeed(); nativeMedia(); if (JAMS || jamGuest()) toast("In a Jam, the speed stays normal for everyone", 'users'); }
const spTxt = r => (r === 1 ? "Normal" : '×' + String(r).replace('.', ','));
const speedMenu = e => openMenu(e, [{ title: P.track?.ep ? "Podcast speed" : "Music speed" }, ...SPEEDS.map(r => ({ ic: speedOf(P.track) === r ? 'check' : 'clock', t: spTxt(r), fn: () => { setSpeed(spKey(P.track), r); if (route.v === 'settings') rerender(); } }))]);
function applyMono() { const n = E.eq?.[0]; if (!n) return; n.channelCountMode = S.settings.mono ? 'explicit' : 'max'; n.channelCount = S.settings.mono ? 1 : 2; }
const speedHTML = () => [['speed', "Music speed", "Voices and notes keep their pitch."], ['speedEp', "Podcast speed", "Set separately from music."]]
  .map(([k, n, d]) => `<div class="set-row"><div class="lab"><b>${n}</b><small>${d}</small></div><div class="seg">${SPEEDS.map(r => `<button data-sp="${k}" data-r="${r}" class="${(+S.settings[k] || 1) === r ? 'on' : ''}">${spTxt(r)}</button>`).join('')}</div></div>`).join('');
function speedBind(v) { $$('[data-sp]', v).forEach(b => b.onclick = () => { setSpeed(b.dataset.sp, +b.dataset.r); $$(`[data-sp="${b.dataset.sp}"]`, v).forEach(x => x.classList.toggle('on', x === b)); }); }

/* ---------- geste « glisser un son vers la droite » : action au choix ---------- */
const SWIPES = {
  '': ["Queue", 'queue', t => addToQueue(t)],
  next: ["Play next", 'next', t => addToQueue(t, true)],
  like: ["Like", 'heart', t => toggleLike(t)],
  pl: ["Add to a playlist", 'plus', t => playlistMenu({ clientX: innerWidth / 2, clientY: innerHeight / 2, preventDefault() { }, stopPropagation() { } }, t)],
  off: ["Nothing", 'close', null],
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
const STARTS = { '': "Home", library: "Library", search: "Search", liked: "Liked songs" };
const startRoute = () => ({ library: { v: 'library' }, search: { v: 'search' }, liked: { v: 'collection', kind: 'liked' } })[S.settings.start] || { v: 'home' };
const segRow = (n, d, at, o, cur) => `<div class="set-row"><div class="lab"><b>${n}</b><small>${d}</small></div><div class="seg">${o.map(([k, t]) => `<button data-${at}="${esc(k)}" class="${cur(k) ? 'on' : ''}">${esc(t)}</button>`).join('')}</div></div>`;
const themesHTML = () => segRow("Ready-made theme", "Changes the colour, background, corners, font and cover at once.", 'theme', Object.keys(LOOKS).map(n => [n, tr(n)]), themeOn);
const habitsHTML = () => segRow("Start page", "The first page shown when the app starts.", 'start', Object.entries(STARTS), k => (S.settings.start || '') === k)
  + (isMobile() ? segRow("Swipe a song to the right", "What this gesture does in lists.", 'swipe', Object.entries(SWIPES).map(([k, [n]]) => [k, n]), k => (S.settings.swipe || '') === k) : '');
function extrasBind(v) {
  $$('[data-theme]', v).forEach(b => b.onclick = () => {
    const st = S.settings, t = LOOKS[b.dataset.theme], was = Object.fromEntries(Object.keys(t).map(k => [k, st[k] || '']));
    const put = x => { Object.assign(st, x); save('settings'); applyCustom(); recolor(); if (route.v === 'settings') rerender(); };
    put(t); toast(`"${tr(b.dataset.theme)}" theme`, 'sparkle', null, { label: "Cancel", fn: () => put(was) });
  });
  for (const k of ['start', 'swipe']) $$(`[data-${k}]`, v).forEach(b => b.onclick = () => { S.settings[k] = b.dataset[k]; save('settings'); $$(`[data-${k}]`, v).forEach(x => x.classList.toggle('on', x === b)); });
}

/* ---------- fenêtre Windows (programme en Rust) : icône près de l'horloge et boutons de la barre des tâches ---------- */
/* une page jamais vue ni entendue n'a pas le droit de charger un son : `wait` garde l'affichage actif jusqu'au premier son vraiment parti */
let winHeard = !window.ipc, winPos = -1;
function winState() { window.ipc?.postMessage(JSON.stringify({ title: P.track?.title || '', artist: P.track?.artist || '', playing: !P.paused, wait: !winHeard && !P.paused && !remoteDev() })); }
if (window.ipc) { const t = setInterval(() => {
  const a = E.a, on = P.track && !P.paused && a && !a.paused && a.readyState > 2, moved = on && winPos >= 0 && a.currentTime > winPos;
  winPos = on ? a.currentTime : -1;
  if (moved) { winHeard = true; clearInterval(t); winState(); }
}, 700); }
window.auraWin = c => ({ toggle: togglePlay, next, prev })[c]?.();
