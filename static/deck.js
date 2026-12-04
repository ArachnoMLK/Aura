/* ============================ MODE PAYSAGE (télécommande façon Stream Deck) ============================ */
/* Téléphone tourné à l'horizontale : de gros boutons pour piloter l'appareil qui joue (le PC, la télé, ou ce téléphone). */
const DK_LAND = matchMedia('(orientation: landscape) and (max-height: 520px) and (min-width: 480px) and (pointer: coarse)');
const DK = { el: null, off: false, hold: 0, seekHold: 0, seq: 0, lock: null };
const dkCall = (fn, v) => { try { window.AuraNative?.[fn]?.(v); } catch { } };

/* bouton « Mode paysage » : tourne l'écran même si la rotation automatique est coupée (appli Android) */
const deckOk = () => devices.some(d => d.kind !== 'tv') || !!remoteDev();         // il faut un deuxième appareil à piloter
function deckOpen() {
  if (!deckOk()) return toast('Connecte un deuxième appareil pour utiliser le mode paysage', 'devices');
  DK.off = false;
  if (window.AuraNative?.landscape) dkCall('landscape', true);
  else if (!DK_LAND.matches) toast('Tourne ton téléphone à l\'horizontale (rotation automatique activée)', 'phone');
  deckTick();
}
function deckClose() { DK.off = true; dkCall('landscape', false); deckTick(); }
function deckBack() {
  if (!DK.el) return false;
  if (DK.el.classList.contains('find')) deckFind(false); else deckClose();
  return true;
}
async function deckAwake(on) {
  dkCall('immersive', on); dkCall('awake', on);
  try { if (on) DK.lock = await navigator.wakeLock?.request('screen'); else { await DK.lock?.release(); DK.lock = null; } } catch { }
}
function deckTick() {
  const land = DK_LAND.matches, ok = deckOk();
  if (!land) DK.off = false;
  if (ok !== DK.ok) { DK.ok = ok; document.body.classList.toggle('deck-ok', ok); dkCall('rotate', ok); }   // sans deuxième appareil, le téléphone reste en portrait
  const show = land && ok && !DK.off && !$('#game') && !$('#who') && !document.body.classList.contains('lyr-full');
  if (show !== !!DK.el) show ? deckBuild() : deckDrop();
  if (DK.el) deckSync();
}
function deckDrop() { DK.el.remove(); DK.el = null; document.body.classList.remove('deck'); deckAwake(false); }

function deckBuild() {
  const el = DK.el = document.createElement('section'); el.id = 'deck';
  el.innerHTML = `
    <header class="dk-top"><button class="dk-pill dk-dev" aria-label="Appareils">${icon('devices')}<span></span></button>
      <button class="dk-pill dk-search">${icon('search')}<span>Rechercher</span></button>
      <button class="dk-pill dk-x" aria-label="Quitter le mode paysage">${icon('close')}</button></header>
    <div class="dk-keys">
      <button class="dk-k" data-k="shuffle" aria-label="Aléatoire">${icon('shuffle')}</button>
      <button class="dk-k" data-k="prev" aria-label="Précédent">${icon('prev')}</button>
      <button class="dk-k main" data-k="play" aria-label="Lecture ou pause">${icon('play')}</button>
      <button class="dk-k" data-k="next" aria-label="Suivant">${icon('next')}</button>
      <button class="dk-k" data-k="like" aria-label="J'aime">${icon('heart')}</button></div>
    <footer class="dk-now"><div class="dk-cov"></div><div class="dk-t"><b></b><span></span></div>
      <small class="dk-cur">0:00</small><div class="dk-seek"><i></i></div><small class="dk-dur">0:00</small></footer>
    <div class="dk-vol" role="slider" aria-label="Volume"><i></i>${icon('vol')}<em></em></div>
    <div class="dk-find"><form><button type="button" class="dk-pill" aria-label="Retour">${icon('chev-left')}</button><input type="search" enterkeyhint="search" placeholder="Que veux-tu écouter ?" autocomplete="off"></form><div class="dk-res"></div></div>`;
  document.body.appendChild(el); document.body.classList.add('deck');
  deckAwake(true);
  $('.dk-dev', el).onclick = devicesModal;
  $('.dk-x', el).onclick = deckClose;
  $('.dk-search', el).onclick = () => deckFind(true);
  $('.dk-find form button', el).onclick = () => deckFind(false);
  const inp = $('input', el), run = debounce(() => DK.el && deckResults(inp.value), 350);
  inp.oninput = run;
  $('form', el).onsubmit = e => { e.preventDefault(); inp.blur(); };
  $('.dk-keys', el).onclick = e => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    navigator.vibrate?.(12);
    if (b.dataset.k !== 'shuffle' && !P.track) return deckFind(true);          // rien en lecture : on propose quoi lancer
    ({ shuffle: toggleShuffle, prev, play: togglePlay, next: () => next(), like: () => toggleLike(P.track, b) })[b.dataset.k]();
    deckSync();
  };
  deckDrag($('.dk-seek', el), (e, r) => {
    const f = clamp((e.clientX - r.left) / r.width, 0, 1); DK.seekHold = performance.now() + 900;
    $('.dk-seek i', el).style.width = f * 100 + '%'; $('.dk-cur', el).textContent = fmt(f * duration()); return f;
  }, f => P.track && seekAbs(f * duration()));
  // volume : on glisse à partir du niveau actuel, un simple contact ne fait donc jamais hurler les enceintes
  let y0 = 0, v0 = 0;
  deckDrag($('.dk-vol', el), (e, r, start) => {
    if (start) { y0 = e.clientY; v0 = deckVol(); }
    const v = clamp(v0 + (y0 - e.clientY) / r.height, 0, 1); DK.hold = performance.now() + 900;
    if (!start) { setVolume(v); deckVolUI(v); } return v;
  });
}
function deckDrag(el, move, done) {
  let id = null, last;
  el.addEventListener('pointerdown', e => { if (id !== null) return; id = e.pointerId; el.setPointerCapture(id); last = move(e, el.getBoundingClientRect(), true); });
  el.addEventListener('pointermove', e => { if (e.pointerId === id) last = move(e, el.getBoundingClientRect()); });
  el.addEventListener('pointerup', e => { if (e.pointerId === id) { id = null; done?.(last); } });
  el.addEventListener('pointercancel', e => { if (e.pointerId === id) id = null; });
}
const deckVol = () => !remoteDev() && S.settings.muted ? 0 : volNow();
function deckVolUI(v) { $('.dk-vol i', DK.el).style.height = v * 100 + '%'; $('.dk-vol em', DK.el).textContent = Math.round(v * 100); }
function deckSync() {
  const el = DK.el, t = P.track, now = performance.now(), rd = remoteDev();
  const set = (k, v, fn) => { if (el['_' + k] !== v) { el['_' + k] = v; fn(v); } };
  const use = (k, ic) => $(`[data-k=${k}] use`, el).setAttribute('href', '#i-' + ic);
  set('t', t?.id || '', () => {
    $('.dk-cov', el).innerHTML = coverHTML(t);
    $('.dk-t b', el).textContent = t?.title || 'Rien en lecture'; $('.dk-t span', el).textContent = t?.artist || 'Touche 🔍 pour lancer un son';
  });
  set('p', !P.paused && !!t, v => use('play', v ? 'pause' : 'play'));
  set('l', !!t && isLiked(t.id), v => { use('like', v ? 'heart-f' : 'heart'); $('[data-k=like]', el).classList.toggle('on', v); });
  set('s', rd && M ? !!M.shuffle : !!S.settings.shuffle, v => $('[data-k=shuffle]', el).classList.toggle('on', v));
  set('d', rd ? rd.name : 'Ce téléphone', v => $('.dk-dev span', el).textContent = v);
  if (now > DK.hold) set('v', Math.round(deckVol() * 100) + '|' + DK.hold, () => deckVolUI(deckVol()));
  if (now > DK.seekHold) {
    const d = duration(), c = Math.min(curTime(), d || 1e9);
    $('.dk-seek i', el).style.width = (d ? c / d * 100 : 0) + '%'; $('.dk-cur', el).textContent = fmt(c); $('.dk-dur', el).textContent = fmt(d);
  }
}

/* ---- recherche et playlists ---- */
function deckFind(on) {
  const inp = $('.dk-find input', DK.el);
  DK.el.classList.toggle('find', on);
  if (!on) return inp.blur();
  inp.value = ''; deckResults('');
}
async function deckResults(q) {
  const box = $('.dk-res', DK.el), n = ++DK.seq; q = q.trim();
  const row = (cov, a, b, attr, more = '') => `<div class="dk-r"><button class="dk-go" ${attr}>${cov}<span><b>${esc(a)}</b><small>${esc(b)}</small></span></button>${more}</div>`;
  box.scrollTop = 0;
  if (!q) {
    const ls = [{ name: 'Titres likés', tracks: S.liked, cov: specialCover('liked'), r: { v: 'collection', kind: 'liked' } },
      ...S.playlists.map(p => ({ name: p.name, tracks: p.tracks, cov: plCover(p), r: { v: 'collection', kind: 'playlist', id: p.id } }))].filter(l => l.tracks.length);
    box.innerHTML = ls.length ? ls.map((l, i) => row(l.cov, l.name, `${l.tracks.length} titre${l.tracks.length > 1 ? 's' : ''}`, `data-i="${i}"`)).join('') : '<p>Tape le nom d\'un son ou d\'un artiste.</p>';
    box.onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; const l = ls[b.dataset.i]; playList(l.tracks, -1, l.name, l.r); deckFind(false); };
    return;
  }
  box.innerHTML = '<p>Recherche…</p>';
  let res;
  try { res = OFFLINE ? localSearch(q) : personalize(q, [...await search(q, 24)]); } catch { res = localSearch(q); }
  if (n !== DK.seq || !DK.el) return;
  box.innerHTML = res.length ? res.map((t, i) => row(coverHTML(t), t.title, t.artist || '', `data-i="${i}"`, `<button class="dk-add" data-add="${i}" aria-label="Ajouter à la file">${icon('plus')}</button>`)).join('') : `<p>Aucun résultat pour « ${esc(q)} »</p>`;
  box.onclick = e => {
    const a = e.target.closest('[data-add]'); if (a) return addToQueue(res[a.dataset.add]);
    const b = e.target.closest('[data-i]'); if (!b) return;
    rememberSearch(q);
    P.track ? playNow(res[b.dataset.i]) : playList([res[b.dataset.i]], 0, `Recherche « ${q} »`);
    deckFind(false);
  };
}
