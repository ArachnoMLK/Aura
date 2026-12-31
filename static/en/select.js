/* =====================================================================
   AURA — sélection de plusieurs titres dans une liste, et raccourcis
   clavier façon Spotify.
   Ctrl + clic : un titre · Maj + clic : jusqu'ici · Ctrl + A : tout.
   Dès qu'un titre est choisi, un simple clic (ou un toucher) en ajoute
   ou en enlève un. (Chargé avant app.js.)
   ===================================================================== */
'use strict';
const PK = { key: null, on: '', sel: new Map(), last: -1, clip: [], undo: null };      // on = page où la sélection a été faite

const pkHas = (key, id) => key === PK.key && PK.sel.has(id);
const pkMain = () => $('#view .trow[data-ctx]')?.dataset.ctx || null;
/** Les titres choisis, dans l'ordre affiché (puis ceux que le filtre cache). */
function pkTracks() { const seen = new Set(), l = (lists[PK.key]?.tracks || []).filter(t => PK.sel.has(t.id) && !seen.has(t.id) && seen.add(t.id)); return [...l, ...[...PK.sel.values()].filter(t => !seen.has(t.id))]; }
function pkClear() { if (!PK.sel.size) return; PK.sel.clear(); PK.last = -1; pkPaint(); }
function pkUse(key) { if (PK.key !== key) { PK.sel.clear(); PK.last = -1; } PK.key = key; PK.on = JSON.stringify(route); }
function pkPick(key, i, range = false) {
  pkUse(key); const l = lists[key]?.tracks, t = l?.[i]; if (!t) return;
  if (range && PK.last >= 0) for (let k = Math.min(PK.last, i); k <= Math.max(PK.last, i); k++) l[k] && PK.sel.set(l[k].id, l[k]);
  else if (PK.sel.has(t.id)) PK.sel.delete(t.id); else PK.sel.set(t.id, t);
  PK.last = i; pkPaint();
}
function pkAll() { const key = pkMain(); if (!key) return; pkUse(key); lists[key].tracks.forEach(t => PK.sel.set(t.id, t)); pkPaint(); }
/** Page redessinée : la sélection reste si c'est la même page, sinon elle s'efface. */
function pkSync() { if (PK.sel.size && PK.on !== JSON.stringify(route)) PK.sel.clear(); pkPaint(); }
/** La playlist (ou « likés ») d'où l'on peut retirer des titres. */
const pkFrom = () => route?.v !== 'collection' ? null : route.kind === 'liked' ? 'liked' : route.kind === 'playlist' ? S.playlists.find(p => p.id === route.id) || null : null;

function pkPaint() {
  $$('#view .trow[data-ctx]').forEach(r => r.classList.toggle('pick', pkHas(r.dataset.ctx, r.dataset.id)));
  let b = $('#pk-bar'); const n = PK.sel.size;
  if (!n) { b?.remove(); return; }
  if (!b) {
    b = document.createElement('div'); b.id = 'pk-bar'; b.setAttribute('role', 'toolbar'); b.setAttribute('aria-label', "Selected songs");
    const a = (k, ic, t) => `<button class="icon-btn" data-pk="${k}" data-tip="${t}" aria-label="${t}">${icon(ic)}</button>`;
    b.innerHTML = `<b></b><button class="btn small" data-pk="all">All</button>${a('play', 'play', "Play selection")}${a('queue', 'queue', "Add to queue")}${a('add', 'plus', "Add to a playlist")}${a('like', 'heart', "Add to Liked songs")}${a('dl', 'download', "Download")}${pkFrom() ? a('rm', 'trash', "Remove from here") : ''}${a('no', 'close', "Clear selection")}`;
    b.onclick = e => { const x = e.target.closest('[data-pk]'); if (x) PKDO[x.dataset.pk](e); };
    document.body.appendChild(b);
  }
  b.firstChild.textContent = `${n} song${n > 1 ? 's' : ''}`;
}
const PKDO = {
  all: pkAll, no: pkClear,
  play: () => { const l = pkTracks(); pkClear(); playList(l, S.settings.shuffle ? -1 : 0, "My selection"); },
  queue: () => pkQueue(false), next: () => pkQueue(true),
  add: e => { const l = pkTracks(); openMenu(e, [{ title: "Add to a playlist" }, { ic: 'plus', t: "New playlist…", fn: () => { newPlaylistModal(l); pkClear(); } }, ...plSorted().filter(p => p.id !== route?.id).map(p => ({ ic: 'music', t: p.name, fn: () => { addToPlaylist(p.id, l); pkClear(); } }))]); },
  like: () => { const l = pkTracks(); pkClear(); pkLike(l); },
  dl: () => { const l = pkTracks(); pkClear(); downloadAll(l); },
  rm: () => pkRemove(),
};
function pkLike(all) {
    const l = all.filter(t => !isLiked(t.id)).map(dated);
    if (!l.length) return toast("Already in your Liked Songs", 'heart-f');
    S.liked.unshift(...l); save('liked'); l.slice(0, 30).forEach(t => rxFeel('like', t)); renderSidebar(); if (P.track) renderNowPlaying(false); rerender();
    toast(l.length > 1 ? `${l.length} songs added to Liked Songs` : "Added to Liked songs", 'heart-f', l[0]);
}
/* ---------- glisser vers la barre de gauche : playlists, « Titres likés » et « Téléchargés » ---------- */
/** Ce qu'on commence à glisser : { route?, get } ; get() donne les titres. null = rien à déposer. */
function dragOf(e) {
  const el = e.target.closest?.('.trow[data-ctx], .card, .top-card, .tile, .pl-left'); if (!el) return null;
  if (el.classList.contains('pick') && PK.sel.size > 1) return { many: true, get: async () => pkTracks() };
  if (el.dataset.ctx) { const t = lists[el.dataset.ctx]?.tracks[+el.dataset.i]; return t ? { get: async () => [t] } : null; }
  if (el.classList.contains('pl-left')) { const t = P.track; return t ? { get: async () => [t] } : null; }
  const go = el.dataset.go || $('[data-go]', el)?.dataset.go; if (!go) return null; const r = JSON.parse(go);
  if (r.v === 'album') return { route: go, get: async () => (await mapi(`/api/music/album/${r.id}`)).tracks };
  if (r.v === 'ytpl') return { route: go, get: async () => (await mapi(`/api/music/playlist/${r.id}`)).tracks };
  if (r.v !== 'collection') return null;
  return { route: go, get: async () => { const d = collectionData(r); return !d ? [] : d.mix ? search(d.mix.q, 40) : d.load ? d.load() : d.tracks; } };
}
async function dropOn(side, d) {
  if (!d || d.route === side.dataset.go) return;
  let l; try { l = ((await d.get()) || []).filter(t => t?.id); } catch { return toast("These songs can't be read. Check your connection.", 'close'); }
  if (!l.length) return toast("Nothing to add", 'music');
  if (d.many) pkClear();
  const to = side.dataset.drop; if (to === '*liked') pkLike(l); else if (to === '*dl') { const n = l.filter(t => !S.downloads[t.id]); if (n.length === 1 && !STANDALONE) download(n[0]); else downloadAll(l); } else addToPlaylist(to, l);
}
async function pkQueue(front) {
  const l = pkTracks().map(slim); pkClear(); if (!l.length) return;
  if (remoteDev() || jamGuest()) { for (const t of front ? [...l].reverse().slice(-100) : l.slice(0, 100)) await viaRemote('queue', { track: t, front }); }
  else { front ? P.user.unshift(...l) : P.user.push(...l); reportState(); refreshRightPanel(); if (!P.track) next(); }
  toast(l.length > 1 ? `${l.length} songs added to queue` : "Added to queue", 'queue', l[0]);
}
function pkRemove() {
  const from = pkFrom(), ids = new Set(PK.sel.keys()); if (!ids.size) return;
  if (!from) return toast("Songs can't be removed here", 'close');
  const liked = from === 'liked', l = liked ? S.liked : from.tracks, gone = l.map((t, i) => ({ i, t })).filter(x => ids.has(x.t.id));
  if (liked) S.liked = l.filter(t => !ids.has(t.id)); else from.tracks = l.filter(t => !ids.has(t.id));
  PK.undo = { pl: liked ? null : from.id, gone }; pkClear(); save(liked ? 'liked' : 'playlists'); renderSidebar(); if (P.track) renderNowPlaying(false); rerender();
  toast(gone.length > 1 ? `${gone.length} songs removed` : "Song removed", 'trash', null, { label: "Cancel", fn: pkUndo });
}
/** Remet les titres retirés à leur place, sans toucher à ce qui a changé entre-temps. */
function pkUndo() {
  const u = PK.undo; if (!u) return; PK.undo = null;
  const l = u.pl ? S.playlists.find(p => p.id === u.pl)?.tracks : S.liked; if (!l) return toast("This playlist no longer exists", 'close');
  const here = new Set(l.map(t => t.id)); for (const { i, t } of u.gone) if (!here.has(t.id)) l.splice(Math.min(i, l.length), 0, t);
  save(u.pl ? 'playlists' : 'liked'); renderSidebar(); if (P.track) renderNowPlaying(false); rerender(); toast("Songs put back", 'check');
}
function pkCopy() { const l = pkTracks(); PK.clip = l.map(slim); copyText(l.map(t => `${t.artist} - ${t.title}`).join('\n')); toast(l.length > 1 ? `${l.length} songs copied` : "Song copied", 'check'); }
function pkPaste() {
  if (!PK.clip.length) return; const p = pkFrom();
  if (!p || p === 'liked') return toast("Open one of your playlists to paste the songs", 'music');
  addToPlaylist(p.id, PK.clip);
}
/** Déplace les titres choisis juste avant celui de la ligne « to ». */
function pkMove(p, to) {
  const ids = new Set(PK.sel.keys()), at = p.tracks[to]; if (!at || ids.has(at.id)) return;
  const mv = p.tracks.filter(t => ids.has(t.id)), rest = p.tracks.filter(t => !ids.has(t.id)); rest.splice(rest.indexOf(at), 0, ...mv);
  p.tracks = rest; save('playlists'); rerender();
}
function pkMenu(e) {
  openMenu(e, [{ title: `${PK.sel.size} songs` }, { ic: 'play', t: "Play selection", fn: PKDO.play }, { ic: 'next', t: "Play next", fn: PKDO.next }, { ic: 'queue', t: "Add to queue", fn: PKDO.queue }, '-',
    { ic: 'heart', t: "Add to Liked songs", fn: PKDO.like }, { ic: 'download', t: "Download", fn: PKDO.dl }, ...(pkFrom() ? [{ ic: 'trash', t: "Remove from here", fn: pkRemove }] : []),
    '-', { title: "Add to a playlist" }, { ic: 'plus', t: "New playlist…", fn: () => { newPlaylistModal(pkTracks()); pkClear(); } }, ...plSorted().filter(p => p.id !== route?.id).slice(0, 8).map(p => ({ ic: 'music', t: p.name, fn: () => { addToPlaylist(p.id, pkTracks()); pkClear(); } }))]);
}
/** Raccourcis de Spotify. true = la touche a servi. */
function pkKey(e) {
  const k = e.key.toLowerCase(), ctrl = (e.ctrlKey || e.metaKey) && !e.altKey, n = PK.sel.size;
  if (e.altKey && !e.ctrlKey && !e.metaKey) { if (k === 'arrowleft') return back(), true; if (k === 'arrowright') return forward(), true; return false; }
  if (!ctrl) {
    if (e.altKey || !n || $('#np.open')) return false;
    if (k === 'escape') return pkClear(), true;
    if (k === 'delete') return pkRemove(), true;
    if (k === 'enter' && !e.target.closest?.('button, a')) return PKDO.play(), true;
    return false;
  }
  if (k === 'a') return $('#np.open') || pkAll(), true;
  if (k === 'c') { if (!n || String(getSelection())) return false; return pkCopy(), true; }
  if (k === 'x') { if (!n) return false; if (!pkFrom()) return pkCopy(), true; pkCopy(); return pkRemove(), true; }
  if (k === 'v') { if (!PK.clip.length) return false; return pkPaste(), true; }
  if (k === 'z') { if (!PK.undo) return false; return pkUndo(), true; }
  if (e.shiftKey) { if (k === 'arrowdown' || k === 'arrowup') return $('#btn-mute').click(), true; return false; }
  const act = { f: () => { if ($('#np.open')) closeNP(); $('#search-input').focus(); $('#search-input').select(); }, n: () => newPlaylistModal(), s: toggleShuffle, r: cycleRepeat, p: () => { closeNP(); go({ v: 'settings' }); }, q: null,
    arrowright: () => next(), arrowleft: prev, arrowup: () => setVolume(volNow() + .05), arrowdown: () => setVolume(volNow() - .05) }[k];
  if (!act) return false; act(); return true;
}
function selectInit() {
  let eat = 0;
  window.addEventListener('click', e => {                       // avant tous les autres : un clic avec Ctrl ou Maj ne doit pas lancer le son
    const r = e.target.closest?.('#view .trow[data-ctx]'); if (!r) return;
    const mod = e.ctrlKey || e.metaKey || e.shiftKey; if (!mod && (!PK.sel.size || r.dataset.ctx !== PK.key || e.target.closest('[data-act]'))) return;
    e.preventDefault(); e.stopImmediatePropagation(); if (performance.now() < eat) return;
    pkPick(r.dataset.ctx, +r.dataset.i, e.shiftKey);
  }, true);
  window.addEventListener('mousedown', e => { if (e.shiftKey && e.target.closest?.('#view .trow')) e.preventDefault(); }, true);      // pas de texte surligné en bleu
  window.addEventListener('contextmenu', e => {
    const r = e.target.closest?.('#view .trow.pick'); if (!r || PK.sel.size < 2) return;
    e.preventDefault(); e.stopImmediatePropagation(); eat = performance.now() + 500; pkMenu(e);
  }, true);
  window.addEventListener('keydown', e => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range' || document.activeElement?.isContentEditable) return;
    if ($('#modal-root .backdrop:not(.out)') || $('#ctx-menu.show') || $('#deck') || $('#who')) return;
    if (pkKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
}
