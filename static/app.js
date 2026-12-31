/* =====================================================================
   AURA — application
   ===================================================================== */
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = s => { if (!isFinite(s) || s < 0) s = 0; s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const uid = () => Math.random().toString(36).slice(2, 10);
const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;
let USER = 'Moi', ME = null;

/* ============================ STOCKAGE ============================ */
const store = {
  get(k, d) { try { const v = localStorage.getItem('aura.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem('aura.' + k, JSON.stringify(v)); },
};
const S = {
  liked: store.get('liked', []),
  playlists: store.get('playlists', []),
  recents: store.get('recents', []),
  downloads: store.get('downloads', {}),
  plays: store.get('plays', {}),
  searches: store.get('searches', []),
  follows: store.get('follows', []),
  albums: store.get('albums', []),
  inbox: store.get('inbox', []),
  podcasts: store.get('podcasts', []),
  epPos: store.get('epPos', {}),
  hist: store.get('hist', []),
  stats: store.get('stats', {}),
  wifiLater: store.get('wifiLater', []),         // sons filtrés par le réseau mobile, à télécharger en Wi-Fi
  settings: Object.assign({
    crossfade: 6, volume: .8, norm: true, muted: false, autoplay: true, effects: true, calm: false, cursor: true, linked: true, syncCard: true, perf: 'auto',
    viz: true, eq: [0, 0, 0], eqPreset: 'flat', shuffle: false, repeat: 'off', autoTop: true, eqByOut: true, eqOut: {},
    alarm: { on: false, time: '07:30', days: [1, 2, 3, 4, 5], pl: 'liked', fade: 60, vol: 70, snooze: 9, vib: true },
  }, store.get('settings', {})),
};
/* --- identité de l'appareil + synchro de la bibliothèque --- */
const IS_PHONE = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
const IS_LAN = !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
const DEV = store.get('device', null) || { id: uid() + uid(), name: (window.AuraNative && AuraNative.deviceName && AuraNative.deviceName()) || (IS_PHONE ? (/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : 'Téléphone') : 'PC'), kind: IS_PHONE ? 'phone' : 'pc' };
if (window.AuraNative?.deviceId) { try { const nid = AuraNative.deviceId(); if (nid && DEV.id !== nid) { DEV.id = nid; store.set('device', DEV); } } catch { } }   // téléphone : identifiant gardé par Android
store.set('device', DEV);
document.cookie = `aura_dev=${DEV.id}; path=/; max-age=315360000; samesite=lax`;
let GUEST = false, JAMS = null, STANDALONE = false, OFFLINE = false;   // STANDALONE = appli téléphone autonome   // invité d'une Jam / infos de la Jam en cours
const SYNC_KEYS = ['liked', 'playlists', 'downloads', 'recents', 'plays', 'searches', 'follows', 'albums', 'inbox', 'podcasts', 'epPos', 'hist', 'stats'];
const EMPTY = { liked: [], playlists: [], downloads: {}, recents: [], plays: {}, searches: [], follows: [], albums: [], inbox: [], podcasts: [], epPos: {}, hist: [], stats: {} };
const pushT = {};
function pushKey(k) {
  clearTimeout(pushT[k]);
  pushT[k] = setTimeout(() => fetch(`/api/library/${k}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: S[k], device: DEV.id }) })
    .then(r => { setSync(r.ok); if (r.ok) syOut(k); }).catch(() => setSync(false)), 350);
}
const syncKeys = () => STANDALONE ? SYNC_KEYS.filter(k => k !== 'downloads') : SYNC_KEYS;
const save = k => { store.set(k, S[k]); if (syncKeys().includes(k) && !GUEST) pushKey(k); };
const isLiked = id => S.liked.some(t => t.id === id);
const keep = t => { const o = slim(t); delete o.sugg; return o; };   // copie gardée dans la bibliothèque : sans la marque « suggestion »
const slim = t => { const o = { id: t.id, title: t.title, artist: t.artist, duration: t.duration, thumb: t.thumb, channel: t.channel || '' }; for (const k of ['by', 'artistId', 'album', 'albumId', 'sq', 'vt', 'ep', 'podcastId', 'date', 'src', 'sugg']) if (t[k]) o[k] = t[k]; return o; };

/* ============================ API ============================ */
const memo = new Map();
async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error(r.status);
  return r.json();
}
async function search(q, n = 24) {
  const k = q + '|' + n;
  if (!memo.has(k)) memo.set(k, api(`/api/search?q=${encodeURIComponent(q)}&n=${n}`).catch(e => { memo.delete(k); throw e; }));
  return memo.get(k);
}
async function radio(id) {
  if (/^up_/.test(id)) return ownRadio(id);
  const k = 'radio|' + id;
  if (!memo.has(k)) memo.set(k, api(`/api/radio/${id}`).then(l => { rxSee(id, l); return l; }).catch(e => { memo.delete(k); throw e; }));
  return memo.get(k);
}

/* ============================ COULEURS DYNAMIQUES ============================ */
const colorCache = new Map();
function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6;
  }
  return [h, s, l];
}
const hsl = (h, s, l) => `hsl(${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
function getColors(t) {
  if (!t) return Promise.resolve(null);
  if (colorCache.has(t.id)) return colorCache.get(t.id);
  const p = new Promise(res => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = 48; c.height = 48;
        const x = c.getContext('2d', { willReadFrequently: true });
        // zone carrée centrale, sans les bandes noires du 4:3
        const sw = img.naturalWidth, sh = img.naturalHeight, side = t.sq ? Math.min(sw, sh) : Math.min(sw, sh * .75);
        x.drawImage(img, (sw - side) / 2, (sh - side) / 2, side, side, 0, 0, 48, 48);
        const d = x.getImageData(0, 0, 48, 48).data;
        const B = Array.from({ length: 24 }, () => ({ w: 0, s: 0, l: 0, n: 0 }));
        let satSum = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const [h, s, l] = rgb2hsl(d[i], d[i + 1], d[i + 2]);
          if (l < .07 || l > .96) continue;
          satSum += s; n++;
          const w = s * s * (1 - Math.abs(l - .5) * 1.4) + .01;
          const b = B[Math.floor(h * 24) % 24]; b.w += w; b.s += s * w; b.l += l * w; b.n++;
          b.h = (b.h || 0) + h * w;
        }
        const ranked = B.map((b, i) => ({ ...b, i, h: b.w ? b.h / b.w : i / 24, s: b.w ? b.s / b.w : 0, l: b.w ? b.l / b.w : .5 })).sort((a, b) => b.w - a.w);
        const c1 = ranked[0];
        const c2 = ranked.find(b => b.w > c1.w * .08 && Math.min(Math.abs(b.i - c1.i), 24 - Math.abs(b.i - c1.i)) >= 3) || { ...c1, h: (c1.h + .1) % 1 };
        if (!n || satSum / n < .1) return res({ accent: '#e4e4e7', accent2: '#a1a1aa', deep: '#1c1c20', rgb: [228, 228, 231], rgb2: [161, 161, 170] });
        const a1 = [c1.h, clamp(c1.s * 1.2, .55, .92), clamp(c1.l, .58, .7)];
        const a2 = [c2.h, clamp(c2.s * 1.2, .5, .9), clamp(c2.l, .5, .66)];
        res({ accent: hsl(...a1), accent2: hsl(...a2), deep: hsl(c1.h, .5, .13), rgb: hsl2rgb(...a1), rgb2: hsl2rgb(...a2) });
      } catch { res(null); }
    };
    img.onerror = () => res(null);
    img.src = `/api/img?u=${encodeURIComponent(t.thumb)}`;
  });
  colorCache.set(t.id, p);
  return p;
}
function hsl2rgb(h, s, l) {
  const k = n => (n + h * 12) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map(v => Math.round(v * 255));
}
let palette = { rgb: [139, 92, 246], rgb2: [236, 72, 153] };
function applyColors(c) {
  c = themeColors() || c;                                          // couleur choisie dans Personnalisation
  if (!c) return;
  const prev = palette;
  palette = c;
  const r = document.documentElement.style;
  if (prev?.deep && prev.deep !== c.deep && !document.hidden) {     // fondu doux de l'ancienne teinte vers la nouvelle
    let v = $('#tint-veil'); if (!v) { v = document.createElement('div'); v.id = 'tint-veil'; document.body.prepend(v); }
    v.style.setProperty('--veil', prev.deep); v.classList.remove('go'); void v.offsetWidth; v.classList.add('go');
  }
  r.setProperty('--accent', c.accent); r.setProperty('--accent2', c.accent2); r.setProperty('--deep', c.deep);
  $('meta[name=theme-color]')?.setAttribute('content', c.deep);
}

/* ============================ COMPOSANTS ============================ */
/** Le logo de Nightloop animé : remplace les roues de chargement partout. */
const AURA_LOAD = '<span class="aura-load" role="progressbar" aria-label="Chargement"></span>';
function coverHTML(t, cls = '') {
  if (!t) return `<div class="cover empty ${cls}">${icon('music')}</div>`;
  return `<div class="cover ${t.sq ? 'sq' : ''} ${cls}"><img src="${esc(t.thumb)}" alt="" loading="lazy" decoding="async"></div>`;
}
const hiRes = (u, n = 1200) => String(u || '').replace(/=w\d+-h\d+[^/]*$/, `=w${n}-h${n}-l90-rj`);
const artLink = t => t.ep && t.podcastId ? `<span class="lnk" data-podcast="${esc(t.podcastId)}">${esc(t.artist)}</span>` : t.artistId ? `<span class="lnk" data-artist="${esc(t.artistId)}">${esc(t.artist)}</span>` : esc(t.artist);
const albLink = t => t.albumId ? `<span class="lnk" data-album="${esc(t.albumId)}">${esc(t.album || '')}</span>` : esc(t.album || t.channel || '');
function plCover(pl, cls = '') {
  const uniq = []; for (const t of pl.tracks) { if (!uniq.find(u => u.id === t.id)) uniq.push(t); if (uniq.length === 4) break; }
  if (uniq.length >= 4) return `<div class="cover mosaic ${cls}">${uniq.map(t => coverHTML(t)).join('')}</div>`;
  if (uniq.length) return coverHTML(uniq[0], cls);
  return `<div class="cover empty ${cls}">${icon('music')}</div>`;
}
const specialCover = (kind, cls = '') => ({
  liked: `<div class="cover grad liked-cover ${cls}">${icon('heart-f')}</div>`,
  downloads: `<div class="cover grad dl-cover ${cls}">${icon('download')}</div>`,
  history: `<div class="cover grad hist-cover ${cls}">${icon('clock')}</div>`,
  own: `<div class="cover grad own-cover ${cls}">${icon('folder')}</div>`,
}[kind]);
const mixCover = (m, cls = '') => `<div class="cover grad mix-cover ${cls}" style="--mc:${m.c}"><span>${m.emoji}</span><b>${esc(m.name)}</b></div>`;

const MIXES = [
  { id: 'rapfr', name: 'Rap FR', q: 'rap français 2026 clip officiel', emoji: '🎤', c: '#e11d48' },
  { id: 'afro', name: 'Afro Vibes', q: 'afrobeats hits 2026', emoji: '🌍', c: '#f59e0b' },
  { id: 'pop', name: 'Pop Hits', q: 'pop hits 2026 official music video', emoji: '✨', c: '#ec4899' },
  { id: 'chill', name: 'Chill & Lo-fi', q: 'lofi chill beats song', emoji: '🌙', c: '#6366f1' },
  { id: 'rnb', name: 'R&B Soirée', q: 'rnb hits official audio', emoji: '🍷', c: '#9333ea' },
  { id: 'electro', name: 'Électro', q: 'electro house hits official', emoji: '⚡', c: '#0891b2' },
  { id: 'sport', name: 'Sport', q: 'workout motivation rap song', emoji: '🔥', c: '#dc2626' },
  { id: 'focus', name: 'Focus', q: 'deep focus ambient music track', emoji: '🧠', c: '#059669' },
  { id: 'kompa', name: 'Kompa & Zouk', q: 'kompa zouk 2026', emoji: '🌴', c: '#0d9488' },
  { id: 'classics', name: 'Années 80-90', q: 'greatest hits 80s 90s official video', emoji: '📼', c: '#7c3aed' },
  { id: 'jazz', name: 'Jazz', q: 'jazz classics song', emoji: '🎷', c: '#b45309' },
  { id: 'rapus', name: 'Rap US', q: 'hip hop hits 2026 official video', emoji: '🗽', c: '#2563eb' },
  { id: 'drill', name: 'Drill', q: 'drill hits 2026', emoji: '🧊', c: '#475569' },
  { id: 'latin', name: 'Latino', q: 'reggaeton hits 2026', emoji: '💃', c: '#db2777' },
  { id: 'rock', name: 'Rock', q: 'rock classics official video', emoji: '🎸', c: '#991b1b' },
  { id: 'piano', name: 'Piano', q: 'beautiful piano music piece', emoji: '🎹', c: '#334155' },
];

/* pré-résout les liens des premiers titres d'une liste (YouTube met ~2 s à répondre) */
const warmed = new Set();
function warm(tracks, n = 4) {
  let k = 0;
  for (const t of tracks || []) {
    if (k >= n) break;
    if (!t?.id || warmed.has(t.id)) continue;
    warmed.add(t.id);
    setTimeout(() => fetch(`/api/prepare/${t.id}?light=1`).catch(() => { }), 150 + k++ * 300);
  }
}

/* registre des listes affichées (pour savoir quoi jouer quand on clique) */
const lists = {};
const srcBadge = t => t.sugg ? '<span class="badge-v sugg" title="Suggestion de l\'aléatoire intelligent">✦ SUGGESTION</span>' : t.src === 'sc' || /^s[cp]_/.test(t.id || '') ? '<span class="badge-v src-sc" title="Trouvé sur SoundCloud">SOUNDCLOUD</span>' : '';
/* Longues listes : seules les lignes proches de l'écran existent dans la page (les autres sont créées en défilant). */
const VROW = 60, VMIN = 80;                                   // hauteur d'une ligne ; taille à partir de laquelle on découpe
function trackRows(tracks, ctx, o = {}) {
  const l = lists[ctx.key] = { tracks, ctx, o };
  if (o.compact || tracks.length <= VMIN) return rowsHTML(l, 0, tracks.length);
  return `<div class="vrows" data-vk="${esc(ctx.key)}" style="height:${tracks.length * VROW}px"><div class="vin" data-a="0" data-b="40">${rowsHTML(l, 0, 40)}</div></div>`;
}
function vTick() {
  const sc = $('#view-wrap'), top = sc.getBoundingClientRect().top, h = sc.clientHeight;
  for (const v of $$('.vrows', sc)) {
    const l = lists[v.dataset.vk], el = v.firstElementChild; if (!l) continue;
    const n = l.tracks.length, y = top - v.getBoundingClientRect().top;
    let a = clamp(Math.floor(y / VROW) - 15, 0, Math.max(0, n - 30)), b = clamp(Math.ceil((y + h) / VROW) + 15, Math.min(n, 30), n);
    const A = +el.dataset.a, B = +el.dataset.b;
    if (a === A && b === B || a && b < n && Math.abs(a - A) < 6 && Math.abs(b - B) < 6) continue;
    if (el.querySelector('.dragging')) { a = Math.min(a, A); b = Math.max(b, B); }      // la ligne qu'on déplace doit rester
    if (a >= B || b <= A) el.innerHTML = rowsHTML(l, a, b);
    else {                                                                             // on garde les lignes déjà là : pas de clignotement
      for (let i = A; i < a; i++) el.firstElementChild.remove();
      for (let i = b; i < B; i++) el.lastElementChild.remove();
      if (a < A) el.insertAdjacentHTML('afterbegin', rowsHTML(l, a, A));
      if (b > B) el.insertAdjacentHTML('beforeend', rowsHTML(l, B, b));
    }
    el.dataset.a = a; el.dataset.b = b; el.style.top = a * VROW + 'px';
  }
}
function rowsHTML({ tracks, ctx, o: { start = 0, playlist = null, compact = false, added = false } }, from, to) {
  const cur = P.track?.id;
  return tracks.slice(from, to).map((t, k) => {
    const i = from + k;
    const dl = S.downloads[t.id];
    if (compact) return `
      <div class="trow ${S.downloads?.[t.id] ? '' : 'nodl'}${t.id === cur ? ' current' : ''}${pkHas(ctx.key, t.id) ? ' pick' : ''}" data-ctx="${ctx.key}" data-i="${i}" data-id="${t.id}" draggable="true" style="--i:${i}">
        <div class="info">${coverHTML(t)}<div style="min-width:0"><div class="tt">${esc(t.title)}</div><div class="ta">${srcBadge(t)}${artLink(t)}</div></div></div>
        <div class="acts"><button class="icon-btn like-btn ${isLiked(t.id) ? 'liked' : ''}" data-act="like">${icon(isLiked(t.id) ? 'heart-f' : 'heart')}</button></div>
        <div class="dur">${t.duration ? fmt(t.duration) : ''}</div>
      </div>`;
    return `
    <div class="trow ${S.downloads?.[t.id] ? '' : 'nodl'}${t.id === cur ? ' current' : ''}${pkHas(ctx.key, t.id) ? ' pick' : ''}" data-ctx="${ctx.key}" data-i="${i}" data-id="${t.id}" draggable="true" ${playlist ? `data-pl="${playlist}"` : ''} style="--i:${Math.min(i, 20)}">
      <div class="num"><span>${start + i + 1}</span>${icon('play', 'p')}<div class="eq"><i></i><i></i><i></i><i></i></div></div>
      <div class="info">${coverHTML(t)}<div style="min-width:0"><div class="tt">${esc(t.title)}</div><div class="ta">${srcBadge(t)}${artLink(t)}</div></div></div>
      <div class="ch">${albLink(t)}</div>${added ? `<div class="ad">${addedTxt(t)}</div>` : ''}
      <div class="acts">
        <button class="icon-btn like-btn ${isLiked(t.id) ? 'liked' : ''}" data-act="like" data-tip="J'aime">${icon(isLiked(t.id) ? 'heart-f' : 'heart')}</button>
        <button class="icon-btn ${dl ? 'done' : ''}" data-act="dl" data-dl="${t.id}" data-tip="${dl ? 'Téléchargé' : 'Télécharger'}">${icon(dl ? 'downloaded' : 'download')}</button>
        <button class="icon-btn" data-act="more" data-tip="Plus">${icon('more')}</button>
      </div>
      <div class="dur">${t.duration ? fmt(t.duration) : ''}</div>
    </div>`;
  }).join('');
}
const tracksHead = added => `<div class="tracks-head"><div style="text-align:center">#</div><div>Titre</div><div>Album</div>${added ? '<div>Ajouté le</div>' : ''}<div></div><div style="text-align:right">${icon('clock')}</div></div>`;
const skRows = n => Array.from({ length: n }, () => '<div class="sk sk-row"></div>').join('');
const skCards = n => Array.from({ length: n }, () => '<div class="sk sk-card"></div>').join('');

function trackCard(t, ctx, i) {
  lists[ctx.key] = lists[ctx.key] || { tracks: ctx.tracks, ctx };
  return `<div class="card" draggable="true" data-ctx="${ctx.key}" data-i="${i}" data-id="${t.id}" style="--i:${i}">
    <div class="cover-box">${coverHTML(t)}<button class="play-btn accent" data-act="play">${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button></div>
    <div class="t">${esc(t.title)}</div><div class="s">${artLink(t)}</div></div>`;
}
function linkCard(cover, title, sub, route, i, extra = '') {
  return `<div class="card" draggable="true" data-go='${esc(JSON.stringify(route))}' style="--i:${i}" ${extra}>
    <div class="cover-box">${cover}<button class="play-btn accent" data-act="playroute">${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button></div>
    <div class="t">${esc(title)}</div><div class="s">${esc(sub)}</div></div>`;
}

/* ============================ MOTEUR AUDIO (3 platines + fondu enchaîné, voir fondu.js) ============================ */
const E = {
  ctx: null, decks: [], active: 0, master: null, analyser: null, eq: [], freq: null, wave: null,
  init() {
    for (let i = 0; i < 3; i++) {
      const a = new Audio(); a.preload = 'auto';
      this.decks.push({ audio: a, gain: null, i });
      a.addEventListener('ended', () => i === this.active && onEnded());
      a.addEventListener('error', () => i === this.active && a.src && onAudioError(this.decks[i]));
      a.addEventListener('waiting', () => i === this.active && setLoading(true));
      a.addEventListener('playing', () => { if (i === this.active) { setLoading(false); P.errors = 0; P._filt = 0; dgPlayed(); } });   // ça joue vraiment : on remet le compteur d'erreurs à zéro
      a.addEventListener('canplay', () => i === this.active && setLoading(false));
      a.addEventListener('progress', () => i === this.active && updateBuffer());
      if (window.AuraNative) {   // téléphone : pause/reprise décidée par Android (appel…) reflétée dans l'interface
        a.addEventListener('pause', () => { const d = this.decks[i]; if (i === this.active && !P.paused && !a.ended && !d.pauseTok && a.src) setPaused(true); });
        a.addEventListener('play', () => { if (i === this.active && P.paused) setPaused(false); });
      }
    }
  },
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
    const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 110;
    const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1100; mid.Q.value = .8;
    const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 7500;
    this.eq = [low, mid, high];
    this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 2048; this.analyser.smoothingTimeConstant = .8;
    this.master = ctx.createGain();
    low.connect(mid); mid.connect(high); high.connect(this.analyser); this.analyser.connect(this.master);
    this.limiter = ctx.createDynamicsCompressor();                 // garde-fou quand le volume égalisé remonte un titre trop calme
    Object.assign(this.limiter, {}); this.limiter.threshold.value = -2; this.limiter.knee.value = 0; this.limiter.ratio.value = 20;
    this.limiter.attack.value = .003; this.limiter.release.value = .25;
    this.duck = ctx.createGain();                                   // baisse la musique quand « Ton DJ » parle
    this.master.connect(this.duck); this.duck.connect(this.limiter); this.limiter.connect(ctx.destination);
    for (const d of this.decks) {
      d.src = ctx.createMediaElementSource(d.audio);
      d.gain = ctx.createGain(); d.gain.gain.value = 0;
      d.norm = ctx.createGain(); d.an = ctx.createAnalyser(); d.an.fftSize = 2048;
      d.lo = ctx.createBiquadFilter(); d.lo.type = 'lowshelf'; d.lo.frequency.value = 180; d.lo.gain.value = 0;      // basses de cette platine (neutre hors fondu)
      d.src.connect(d.norm); d.src.connect(d.an); d.norm.connect(d.lo); d.lo.connect(d.gain); d.gain.connect(low);
    }
    this.freq = new Uint8Array(this.analyser.frequencyBinCount);
    this.wave = new Uint8Array(this.analyser.fftSize);
    applyEq(); applyVolume(); applyMono();
  },
  get a() { return this.decks[this.active].audio; },
  /** va au volume `to` en `dur` secondes, à puissance constante (deux sons qui se croisent gardent le volume d'un seul) */
  fade(d, to, dur) {
    if (!this.ctx) return;
    const g = d.gain.gain, now = this.ctx.currentTime, from = g.value;
    g.cancelScheduledValues(now);
    if (dur < .03 || Math.abs(from - to) < .001) { g.setValueAtTime(to, now); return; }
    const c = XF.curve(to > from ? XF.up : XF.down, dur, 1);
    for (let i = 0; i < c.length; i++) c[i] = to > from ? from + (to - from) * c[i] : to + (from - to) * c[i];
    g.setValueCurveAtTime(c, now, dur);
  },
  /** remet les basses d'une platine à plat */
  flat(d) { const g = d.lo?.gain; if (!g) return; const now = this.ctx.currentTime, v = g.value; g.cancelScheduledValues(now); g.setValueAtTime(v, now); g.linearRampToValueAtTime(0, now + .12); },
  url: id => `/api/stream/${id}${S.downloads?.[id] ? '' : '?net=1'}`,     // net=1 : téléchargé pendant qu'il joue, il garde sa source (l'autre fichier n'a pas le même format)
  /** platine libre : à l'arrêt de préférence, sinon celle qu'on entend le moins */
  spare() {
    const l = this.decks.filter(d => d.i !== this.active);
    return l.find(d => d.audio.paused && !d.pre) || l.find(d => d.audio.paused) || l.sort((a, b) => a.gain.gain.value - b.gain.gain.value)[0];
  },
  /** fait taire les platines qui finissaient leur fondu */
  hush(but, dur = .2) {
    for (const d of this.decks) if (d !== but && d.i !== this.active && !d.audio.paused) { this.fade(d, 0, dur); d.stopAt = this.ctx ? this.ctx.currentTime + dur + .03 : 0; }
  },
  /** charge un titre ; fade = durée du fondu enchaîné (s) */
  async load(track, { fade = 0, startAt = 0, autoplay = true } = {}) {
    this.ensure();
    const ready = autoplay && !startAt ? xfTake(track.id) : (xfDrop(), null);        // transition préparée par fondu.js : le son suivant joue déjà
    if (ready) {
      const d = ready.deck, token = d.token; this.active = d.i;
      for (const o of this.decks) if (o !== d && o !== ready.old && !o.audio.paused) { this.fade(o, 0, .15); o.stopAt = this.ctx.currentTime + .2; }
      setLoading(d.audio.readyState < 3); updateBuffer();
      try { await ready.ok; } catch (e) { if (d.token === token && e.name !== 'AbortError') { if (e.name === 'NotAllowedError') playbackBlocked(); else onAudioError(d); } }
      return;
    }
    const old = this.decks[this.active];
    const wasPlaying = !old.audio.paused && old.audio.src;
    const pre = this.decks.find(d => d.pre === track.id && d.i !== this.active && !d.audio.error && d.audio.src.endsWith(this.url(track.id)));
    const nxt = pre || this.spare();
    for (const d of this.decks) if (d !== nxt && d !== old && !d.audio.paused) { this.fade(d, 0, .15); d.stopAt = this.ctx.currentTime + .2; }
    this.active = nxt.i;
    const token = nxt.token = uid();
    nxt.pauseTok = null; nxt.startAt = startAt; nxt.pre = null; nxt.stopAt = 0; old.stopAt = 0;
    nxt.audio.preservesPitch = true; nxt.audio.defaultPlaybackRate = speedOf(track);
    this.fade(nxt, 0, 0); this.flat(nxt);
    if (!pre) nxt.audio.src = this.url(track.id);
    nxt.audio.playbackRate = speedOf(track);
    applyNorm(nxt, track.id, true);
    const blanc = !startAt && autoplay && wasPlaying && fade && S.settings.xfStyle !== 'simple' ? xaGet(track.id)?.h?.s || 0 : 0;      // silence du début déjà mesuré : sauté
    if (startAt || blanc > .3) nxt.audio.currentTime = startAt || blanc - .05; else if (pre && nxt.audio.currentTime) nxt.audio.currentTime = 0;
    if (!autoplay) { this.fade(nxt, 1, 0); this.fade(old, 0, .2); setTimeout(() => { if (this.active !== old.i) old.audio.pause(); }, 250); return; }
    setLoading(true);
    try { await nxt.audio.play(); } catch (e) {
      if (nxt.token === token) { if (e.name === 'NotAllowedError') playbackBlocked(); else if (e.name !== 'AbortError') onAudioError(nxt); }
      return;
    }
    if (nxt.token !== token) return;
    if (this.ctx.state !== 'running') {   // pas encore de geste utilisateur sur cet appareil
      await Promise.race([this.ctx.resume().catch(() => { }), sleep(400)]);
      if (this.ctx.state !== 'running') { nxt.audio.pause(); return playbackBlocked(); }
    }
    const f = wasPlaying ? fade : .15;
    this.fade(nxt, 1, f);
    if (wasPlaying) {
      this.fade(old, 0, f);
      const ot = old.token = uid();
      setTimeout(() => { if (old.token === ot && this.active !== old.i) old.audio.pause(); }, f * 1000 + 80);
      X.until = this.ctx.currentTime + f;
    } else old.audio.pause();
  },
  async play() {
    this.ensure();
    const d = this.decks[this.active];
    if (!d.audio.src) return;
    d.pauseTok = null;
    try { await d.audio.play(); } catch { }
    this.fade(d, 1, .35);
  },
  pause() {
    const d = this.decks[this.active];
    if (!this.ctx) return d.audio.pause();
    xfDrop(); this.hush(d); X.until = 0;                           // en plein fondu, la pause arrête les deux sons
    this.fade(d, 0, .28);
    const pk = d.pauseTok = uid();
    setTimeout(() => { if (d.pauseTok === pk) d.audio.pause(); }, 300);
  },
};
/* ---------- volume égalisé : chaque titre est ramené au même niveau sonore ---------- */
const LOUD = store.get('loud', {});
let loudAcc = { id: null, sum: 0, n: 0 };
function normGain(id) {
  if (S.settings.norm === false) return 1;
  const db = LOUD[id];
  return db == null ? 1 : Math.min(2, Math.max(.4, Math.pow(10, (-17 - db) / 20)));
}
function applyNorm(d, id, now = false) {
  if (!E.ctx || !d?.norm) return;
  d.norm.gain.setTargetAtTime(normGain(id), E.ctx.currentTime, now ? .01 : 1.2);
}
const normBuf = new Float32Array(2048);
setInterval(() => {
  if (!E.ctx || P.paused || !P.track || xfBusy()) return;          // pendant un fondu, le niveau ne bouge pas
  const d = E.decks[E.active]; if (!d?.an) return;
  d.an.getFloatTimeDomainData(normBuf);
  let sum = 0; for (let i = 0; i < normBuf.length; i++) sum += normBuf[i] * normBuf[i];
  const rms = Math.sqrt(sum / normBuf.length); if (rms < .004) return;           // silence / début
  const id = P.track.id; if (loudAcc.id !== id) loudAcc = { id, sum: 0, n: 0, from: LOUD[id] == null ? 8 : 80 };      // niveau déjà connu : une intro calme ne le fait plus monter
  loudAcc.sum += 20 * Math.log10(rms); loudAcc.n++;
  if (loudAcc.n >= (loudAcc.from || 8) && loudAcc.n % 4 === 0) {
    LOUD[id] = Math.round(loudAcc.sum / loudAcc.n * 10) / 10; applyNorm(d, id);
    if (loudAcc.n % 40 === 0) { const k = Object.keys(LOUD); if (k.length > 4000) k.slice(0, 1000).forEach(x => delete LOUD[x]); store.set('loud', LOUD); }
  }
}, 400);
function applyEq() {
  const st = S.settings;
  if (st.eqByOut && OUT.key) { st.eqOut = st.eqOut || {}; st.eqOut[OUT.key] = { eq: [...st.eq], eqPreset: st.eqPreset, name: OUT.name, ...(st.eqOut[OUT.key]?.auto ? { auto: 1 } : {}) }; }
  if (!E.ctx) return; st.eq.forEach((v, i) => E.eq[i].gain.setTargetAtTime(v, E.ctx.currentTime, .05));
}
/* sortie audio actuelle : chaque casque / enceinte garde son propre réglage d'égaliseur */
const OUT = { key: '', name: '' };
function onAudioOut(key, name) {
  if (!key || key === OUT.key) return;
  const first = !OUT.key; OUT.key = key; OUT.name = name || key;
  const st = S.settings, saved = st.eqOut?.[key];
  if (eqAuto(key, OUT.name)) { /* réglage adapté à ce type d'appareil */ }
  else if (st.eqByOut && saved) {
    const changed = JSON.stringify(saved.eq) !== JSON.stringify(st.eq);
    st.eq = [...saved.eq]; st.eqPreset = saved.eqPreset; save('settings'); applyEq();
    if (changed && !first) toast(`Égaliseur de « ${OUT.name} » appliqué`, 'vol');
  } else { applyEq(); save('settings'); }
  if (route?.v === 'settings') rerender();
}
window.auraOut = onAudioOut;
async function watchAudioOut() {
  if (window.AuraNative?.audioOut) { try { const o = JSON.parse(AuraNative.audioOut()); onAudioOut(o.key, o.name); } catch { } return; }
  try {   // PC : sortie par défaut du système
    const ds = await navigator.mediaDevices?.enumerateDevices?.();
    const d = ds?.find(x => x.kind === 'audiooutput' && x.deviceId === 'default') || ds?.find(x => x.kind === 'audiooutput');
    onAudioOut(d ? 'pc:' + (d.groupId || d.deviceId || 'default') : 'pc:default', d?.label?.replace(/^(Par défaut|Default)\s*-\s*/i, '') || 'Sortie du PC');
  } catch { onAudioOut('pc:default', 'Sortie du PC'); }
}
navigator.mediaDevices?.addEventListener?.('devicechange', () => setTimeout(watchAudioOut, 400));
function applyVolume() {
  const v = S.settings.muted ? 0 : S.settings.volume ** 3;     // courbe cubique : l'oreille entend le volume en décibels, pas en ligne droite
  if (E.master) E.master.gain.setTargetAtTime(v, E.ctx.currentTime, .04);
  const b = $('#btn-mute use'); b.setAttribute('href', S.settings.muted || S.settings.volume === 0 ? '#i-mute' : S.settings.volume < .5 ? '#i-vol-low' : '#i-vol');
  setSlider($('#vol'), S.settings.muted ? 0 : S.settings.volume);
}

/* ============================ LECTEUR / FILE ============================ */
const P = {
  track: null, list: [], order: [], pos: -1, user: [], ctxName: '', ctxRoute: null,
  paused: true, xfading: false, errors: 0, radioLoading: false, sugg: [], smartN: 0, gaps: [],
  back: [], cur: 'list',   // back = titres déjà joués (pour « précédent ») ; cur = d'où vient le titre en cours
};
/** retient le titre en cours avant d'en lancer un autre (bouton « précédent ») */
function pushBack() {
  if (!P.track || P.bad === P.track.id) return;      // un titre illisible n'a pas été écouté : « précédent » ne doit pas y revenir
  P.back.push({ t: P.track, pos: P.pos, list: P.list, cur: P.cur });
  if (P.back.length > 100) P.back.shift();
}
function buildOrder(keepIdx) {
  P.hand = false;
  P.order = P.list.map((_, i) => i);
  if (S.settings.shuffle) {
    for (let i = P.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [P.order[i], P.order[j]] = [P.order[j], P.order[i]]; }
    if (keepIdx != null) { P.order.splice(P.order.indexOf(keepIdx), 1); P.order.unshift(keepIdx); }
  }
  P.pos = keepIdx == null ? 0 : P.order.indexOf(keepIdx);
}
function playList(tracks, idx = 0, ctxName = '', ctxRoute = null) {
  if (!tracks.length) return;
  if (remoteDev() || jamGuest()) {                                     // 300 titres maximum envoyés : on garde ceux autour du titre choisi
    let list = tracks, i = idx;
    if (list.length > 300 && idx >= 0) { const a = clamp(idx - 20, 0, list.length - 300); list = list.slice(a, a + 300); i = idx - a; }
    else if (list.length > 300) { if (M?.shuffle) { list = [...list]; for (let k = 0; k < 300; k++) { const j = k + Math.floor(Math.random() * (list.length - k)); [list[k], list[j]] = [list[j], list[k]]; } } list = list.slice(0, 300); }
    if (viaRemote('play-list', { list: list.map(slim), idx: i, ctxName, ctxRoute })) return;
  }
  pushBack(); P.cur = 'list'; RX.why = 'c'; P.radioFrom = /^(Pour toi|Mix du jour)/.test(ctxName) ? 0 : null; P.arr = 0;   // listes faites par Nightloop : elles s'adaptent quand tu passes des titres
  P.list = tracks.map(slim); P.ctxName = ctxName; P.ctxRoute = ctxRoute; P.sugg = []; P.smartN = 0; P.gaps = [];
  loadSmart();
  buildOrder(S.settings.shuffle && idx === -1 ? Math.floor(Math.random() * tracks.length) : Math.max(0, idx));
  playTrack(P.list[P.order[P.pos]], { fade: Math.min(1.2, S.settings.crossfade) });
}
function upcoming() {
  let rest = P.order.slice(P.pos + 1).map(i => P.list[i]);
  if (S.settings.repeat === 'all') rest.push(...P.order.slice(0, P.pos).map(i => P.list[i]));
  if (smartOn() && P.sugg?.length) {          // aléatoire intelligent : des suggestions, à des moments tirés au hasard
    const out = [], g = smartGaps(P.sugg.length); let k = 0, n = g[0];
    for (const t of rest) { while (n <= 0 && P.sugg[k]) { out.push(P.sugg[k++]); n = g[k] ?? 1e9; } out.push(t); n--; }
    rest = out;
  }
  return [...P.user, ...rest].filter(Boolean);
}
/* ---------- aléatoire intelligent : des sons qui ne sont pas dans la playlist, dans le même esprit ---------- */
/** P.gaps : titres de la liste à jouer avant chaque suggestion. Tirés au hasard une fois, pour que la file affichée soit bien celle qui sera jouée. */
function smartGaps(n = 1) { const g = P.gaps || (P.gaps = []); while (g.length < n) g.push(Reco.gap(S.settings.smartEvery || 3, !g.length && !P.smartN)); return g; }
/** la suggestion k s'en va : les titres prévus avant elle passent avant la suivante */
function smartDrop(k) { const [g] = smartGaps(k + 2).splice(k, 1); P.gaps[k] += g; }
const smartOn = () => S.settings.shuffle && S.settings.smart && P.list.length >= 4 && !P.list[0]?.ep;
let smartBusy = false;
async function loadSmart() {
  if (!smartOn() || smartBusy || OFFLINE || (P.sugg?.length || 0) >= 6) return;
  smartBusy = true;
  const list = P.list, inList = new Set(list.map(t => t.id));
  try {
    // graines : le titre en cours, les derniers gardés, et les titres de la liste qui vont le mieux avec le moment
    const yt = t => t && !/^(rs_|sc_|sp_)/.test(t.id), recentIn = (P.back || []).slice(-3).map(x => x.t).filter(t => t && inList.has(t.id)).reverse();
    const favs = rxRank(list.filter(yt), { n: 5, perArtist: 1, explore: .8 }).map(s => s.t);
    const seeds = []; for (const t of [P.track, ...recentIn, ...favs]) if (yt(t) && !seeds.some(x => x.id === t.id) && seeds.length < 5) seeds.push(t);
    const radios = await Promise.all(seeds.map(t => rxWait(radio(t.id))));
    if (P.list !== list) return;
    const variantRe = /\b(remix|live|sped ?up|slowed|nightcore|karaok|instrumental|cover|8d|reverb)\b/i, listHasVariants = list.some(t => variantRe.test(t.title));
    const cand = new Map(), rel = {}, had = new Set([...list, ...(P.sugg || []), P.track, ...P.back.slice(-40).map(b => b.t)].filter(Boolean).map(rxSong));   // déjà dans la liste, déjà prévu ou tout juste entendu
    radios.forEach(res => (res || []).forEach((t, pos) => {
      if (!t?.id || inList.has(t.id) || t.ep || had.has(rxSong(t))) return;
      if (!listHasVariants && variantRe.test(t.title)) return;
      cand.set(t.id, t); rel[t.id] = (rel[t.id] || 0) + .35 + Math.max(0, .3 - pos / 80);   // proche de plusieurs titres de la liste = dans l'esprit
    }));
    // et tes propres sons du moment qui vont avec cette liste (« Pour toi » ne montre plus que des découvertes : on part de ta bibliothèque)
    const arts = new Set(list.map(t => Reco.main(t.artist)));
    for (const s of rxRank([...libPool().values()], { n: 20, perArtist: 2 })) if (!had.has(rxSong(s.t)) && !cand.has(s.t.id) && !s.t.ep) { cand.set(s.t.id, s.t); rel[s.t.id] = (rel[s.t.id] || 0) + (arts.has(Reco.main(s.t.artist)) ? .3 : .12); }
    const best = rxRank([...cand.values()].filter((t, i, l) => l.findIndex(x => rxSong(x) === rxSong(t)) === i), { n: 60, perArtist: 2, fresh: .7, rel }), known = rxKnown(), neufs = best.filter(s => !known(s.t)).slice(0, 14);
    // au moins une suggestion sur deux est un son nouveau (s'il y en a assez), le reste vient de ce que tu aimes déjà
    const mix = Reco.weave(neufs, best.filter(s => known(s.t)).slice(0, neufs.length ? Math.min(12, neufs.length) : 12)).map(s => ({ ...slim(s.t), sugg: true }));
    P.sugg = [...(P.sugg || []), ...mix].slice(0, 30);
    refreshRightPanel();
  } finally { smartBusy = false; if (P.list !== list) setTimeout(loadSmart, 0); }   // la liste a changé pendant la recherche : on recommence pour la nouvelle
}
function peekNext() { return upcoming()[0] || null; }

async function playTrack(t, { fade = 0, startAt = 0, autoplay = true, back = false } = {}) {
  t = slim(t);
  // hors ligne détecté tout seul (pas choisi) : on revérifie avant de sauter un son, le réseau a pu revenir (passage Wi-Fi -> 4G)
  if (OFFLINE && autoplay && !S.settings.offline && !S.downloads?.[t.id] && Date.now() - (netCheck.at || 0) > 4000) await netCheck();
  if (OFFLINE && autoplay && !S.downloads?.[t.id] && !remoteDev()) {
    P._offSkip = (P._offSkip || 0) + 1;
    if (P._offSkip === 1) toast('Hors ligne : seuls les sons téléchargés sont lus', 'download');
    if (P._offSkip <= 300 && upcoming().length) { P.track = t; setTimeout(() => next({ auto: true }), 0); return; }
    P._offSkip = 0; setPaused(true); E.pause();
    return toast('Hors ligne : aucun son téléchargé à lire ici', 'download');
  }
  P._offSkip = 0;
  if (t.ep && !startAt) { const sp = S.epPos?.[t.id]; if (sp && sp.t > 15 && !sp.done) { startAt = sp.t; toast(`Reprise à ${fmt(sp.t)}`, 'clock'); } }
  const changed = P.track?.id !== t.id;
  if (changed) djStop();
  P.track = t; P.xfading = false; P.bad = null;
  setPaused(!autoplay);
  if (autoplay) {
    // retour en arrière : le son garde sa place dans l'historique, qui montre alors ce qui avait été écouté avant lui
    if (!back || !S.recents.some(r => r.id === t.id)) { S.recents = [keep(t), ...S.recents.filter(r => r.id !== t.id)].slice(0, 60); save('recents'); }
    S.plays[t.id] = (S.plays[t.id] || 0) + 1; save('plays');
    histAdd(t); rxStart(t, startAt); rxArrange();
  }
  renderNowPlaying(changed);
  queueCheckSoon();
  getColors(t).then(c => { if (P.track?.id === t.id) applyColors(c); });
  if (autoplay) dgPlayStart(t); else dgPlay = null;
  await E.load(t, { fade, startAt, autoplay });
  if (autoplay && changed && P.track?.id === t.id) djOnTrack(t, { first: DJ.n === 0 });
  persistSession();
  reportState();
  // pré-charge le suivant pour une transition instantanée
  const n = peekNext(); if (n && (!OFFLINE || S.downloads?.[n.id])) fetch(`/api/prepare/${n.id}`).catch(() => { });
  if (!n && (S.settings.autoplay || isRadioCtx())) extendWithRadio();
  else if (isRadioCtx() && P.order.length - P.pos < 4) extendWithRadio();
  loadLyrics(t);
}
function next({ auto = false } = {}) {
  if (gameBusy()) return;
  if (!auto && viaRemote('next')) return;
  if (!P.track && !P.user.length) return;
  const fade = auto ? (P.xfLen ?? S.settings.crossfade) : Math.min(1.2, S.settings.crossfade || .3); P.xfLen = null;
  RX.why = auto ? RX.why || 'a' : RX.why === 'c' ? 'c' : 'n';
  if (P.user.length) { pushBack(); P.cur = 'user'; return playTrack(P.user.shift(), { fade }); }
  if (smartOn()) {
    P.smartN = (P.smartN || 0) + 1; if (!P.sugg?.length) loadSmart();
    const g = smartGaps(), more = P.pos + 1 < P.order.length || S.settings.repeat === 'all';
    if (g[0] > 0) { if (more) g[0]--; }
    else if (P.sugg?.length && more) { g.shift(); const sg = P.sugg.shift(); if (P.sugg.length < 3) loadSmart(); pushBack(); P.cur = 'sugg'; return playTrack(sg, { fade }); }
  }
  if (P.pos + 1 < P.order.length) { pushBack(); P.cur = 'list'; P.pos++; return playTrack(P.list[P.order[P.pos]], { fade }); }
  if (S.settings.repeat === 'all' && P.order.length) { pushBack(); P.cur = 'list'; P.pos = 0; return playTrack(P.list[P.order[0]], { fade }); }
  if (S.settings.autoplay || isRadioCtx()) { pushBack(); P.cur = 'list'; return extendWithRadio(true, fade); }
  if (auto) { setPaused(true); E.pause(); }
}
/** recule d'un cran dans ce qui a vraiment été joué (sans lancer la lecture) ; rend le son à jouer */
function stepBack() {
  const b = P.back.pop(); if (!b) return null;
  const same = b.list === P.list;
  // le son quitté redevient « le suivant » s'il ne l'est pas déjà dans la liste
  if (P.cur === 'sugg' && same) { P.sugg.unshift(P.track); smartGaps().unshift(0); }
  else if (P.cur !== 'list' || !same) P.user.unshift(P.track);
  if (same) {
    if (P.cur === 'list' && smartOn()) smartGaps()[0]++;             // le titre quitté reviendra avant la suggestion prévue
    const at = P.list[P.order[b.pos]]?.id === b.t.id ? b.pos : P.order.findIndex(x => P.list[x]?.id === b.t.id);      // l'ordre a pu changer (aléatoire activé entre-temps)
    P.pos = b.cur === 'list' && at >= 0 ? at : Math.min(b.pos, P.order.length - 1);
  }
  P.cur = same ? b.cur : 'user';
  return b.t;
}
function prev({ force = false } = {}) {
  if (gameBusy()) return;
  if (viaRemote('prev')) return;
  if (!P.track) return;
  const fade = Math.min(.8, S.settings.crossfade || .3);
  if (E.a.currentTime > 3 && !force) { seekAbs(0); return; }
  RX.why = 'b';
  const t = stepBack(); if (t) return playTrack(t, { fade, back: true });
  if (P.pos <= 0) { E.a.currentTime = 0; return; }
  P.pos--; P.cur = 'list'; playTrack(P.list[P.order[P.pos]], { fade, back: true });
}
/** son touché dans « Derniers sons écoutés » : on remonte jusqu'à lui, et les sons d'après se rejouent ensuite dans l'ordre */
function backTo(x) {
  if (gameBusy() || !x) return;
  if (remoteDev() || jamGuest() || !P.track) return playNow(x);
  const n = [...P.back].reverse().findIndex(b => b.t.id === x.id);
  RX.why = 'c'; const fade = Math.min(1.2, S.settings.crossfade || .3);
  if (n < 0) { pushBack(); P.cur = 'user'; return playTrack(x, { fade, back: true }); }
  for (let k = 0; k <= n; k++) { const t = stepBack(); if (k < n) P.track = t; else x = t; }
  playTrack(x, { fade, back: true });
}
const isRadioCtx = () => /^Radio ·/.test(P.ctxName || '');
async function extendWithRadio(thenPlay = false, fade = 1) {
  if (P.radioLoading || !P.track) return;
  P.radioLoading = true;
  try {
    const list = P.list, more = await rxNext(P.track);
    if (more.length && P.list === list) {
      const base = P.list.length; P.radioFrom = P.radioFrom ?? base;
      P.list.push(...more.map(slim)); P.order.push(...more.map((_, i) => base + i));
      if (!P.ctxName.includes('Radio')) P.ctxName = (P.ctxName ? P.ctxName + ' · ' : '') + 'Radio auto';
      if (thenPlay) { P.pos++; playTrack(P.list[P.order[P.pos]], { fade }); }
      else fetch(`/api/prepare/${P.list[P.order[P.pos + 1]]?.id}`).catch(() => { });
      refreshRightPanel();
    }
  } catch { } finally { P.radioLoading = false; }
}
function startRadio(t) {
  if (OFFLINE) return offlineToast();
  if (viaRemote('radio', { track: slim(t) })) return toast(`Radio lancée sur ${remoteName()}`, 'radio');
  toast(`Radio lancée à partir de « ${t.title} »`, 'radio');
  RX.why = 'c'; P.radioFrom = null;
  P.hand = false; P.list = [slim(t)]; P.order = [0]; P.pos = 0; P.user = []; P.ctxName = `Radio · ${t.artist}`;
  playTrack(t, { fade: 1 }).then(() => extendWithRadio());
}
function addToQueue(t, front = false) {
  if (viaRemote('queue', { track: slim(t), front })) return toast(`Ajouté à la file sur ${remoteName()}`, 'queue', t);
  front ? P.user.unshift(slim(t)) : P.user.push(slim(t));
  reportState();
  toast(front ? 'Lu juste après' : 'Ajouté à la file d\'attente', 'queue', t);
  refreshRightPanel();
  if (!P.track) next();
}
function onEnded() {
  if (P.track?.ep) { S.epPos[P.track.id] = { t: 0, d: duration(), done: true, at: Date.now() }; save('epPos'); }
  if (P.xfading || jamGuest()) return;
  if (S.settings.repeat === 'one') { RX.why = 'r'; rxStart(P.track); E.a.currentTime = 0; E.play(); return; }
  if (sleepEndOfTrack) { sleepEndOfTrack = false; setPaused(true); toast('Bonne nuit 🌙', 'moon'); return; }
  next({ auto: true });
}
/** Une panne de lecture. Le navigateur la signale souvent deux fois (évènement + promesse) : on ne la traite qu'une fois. */
function onAudioError(d = E.decks[E.active]) {
  if (d.i !== E.active || d.bad === d.token) return;
  d.bad = d.token; setLoading(false); dgPlayFail();
  const t = P.track;
  if (!t || jamGuest() || P.paused) return;          // en pause : le titre sera rechargé à la reprise
  if (OFFLINE && !S.downloads?.[t.id]) return playTrack(t);
  if (P.retry?.id !== t.id || Date.now() - P.retry.at > 60000) P.retry = { id: t.id, n: 0 };
  const still = () => P.track === t && !P.paused && E.active === d.i && d.bad === d.token;
  if (STANDALONE && !P.retry.n && !P.retry.cyc) {     // téléphone : ce titre est-il filtré par le réseau mobile ? (alors inutile de réessayer)
    setLoading(true);
    api(`/api/playable/${t.id}`).catch(() => null).then(r => {
      if (!still()) return;
      if (r?.state === 'filtered') return filteredSkip(t, still);
      P.retry.n = 0; P.retry.cyc = 0; P.retry.chk = 1; onAudioRetry(d, t, still);
    });
    return;
  }
  onAudioRetry(d, t, still);
}
function onAudioRetry(d, t, still) {
  if (P.retry.n < 2) {                               // coupure passagère : même titre, même endroit, avec une adresse neuve
    P.retry.n++; P.retry.at = Date.now(); setLoading(true);
    const at = d.audio.currentTime || d.startAt || 0;
    setTimeout(async () => {
      if (still()) await fetch(`/api/prepare/${t.id}?light=1&fresh=1`).catch(() => { });
      if (still()) { E.load(t, { startAt: at }); if (RX.cur?.x === t.id) RX.cur.a = RX.cur.pos = null; } else if (P.paused) setLoading(false);
    }, P.retry.n === 1 ? 500 : 2500);
    return;
  }
  // toujours en panne : réseau trop faible (on attend) ou titre vraiment illisible (on passe) ?
  const at = d.audio.currentTime || d.startAt || 0;
  setLoading(true);
  api(`/api/playable/${t.id}?fresh=1`).catch(() => null).then(r => {
    if (!still()) return;
    P.retry.cyc = (P.retry.cyc || 0) + 1;
    if (r?.state === 'filtered') return filteredSkip(t, still);
    if (r?.state === 'gone' || r?.state === 'err' || (r?.state === 'ok' && P.retry.cyc > 6)) return unreadable(t, still);
    waitNet(t, at);                                  // pas de réponse, pas de réseau, ou réseau trop lent pour le flux
  });
}
/* Le réseau mobile filtre ce titre (mode restreint YouTube imposé par l'opérateur) : on passe au suivant sans arrêter
   la lecture, et on le garde pour le télécharger dès que le téléphone repasse en Wi-Fi (là, YouTube le donne). */
function filteredSkip(t, still = () => P.track === t) {
  setLoading(false); QCHK.set(t.id, { st: 'filtered', at: Date.now() });
  P.bad = t.id; RX.cur = null; P.retry = null;
  S.wifiLater = [slim(t), ...(S.wifiLater || []).filter(x => x.id !== t.id)].slice(0, 300); save('wifiLater');
  P._filt = (P._filt || 0) + 1;
  if (P._filt === 1) toast('Ton réseau mobile filtre certains sons (mode restreint YouTube). Ils sont passés, et se téléchargeront dès que tu seras en Wi-Fi', 'wifi', null, null, 7000);
  if (P._filt > 40) { P._filt = 0; setPaused(true); return toast('Ton réseau mobile filtre tous ces sons : lecture en pause. Écoute tes sons téléchargés ou repasse en Wi-Fi', 'wifi', null, null, 0); }
  setTimeout(() => still() && next({ auto: true }), 300);
}
function unreadable(t, still = () => P.track === t) {
  setLoading(false); QCHK.set(t.id, { st: 'gone', at: Date.now() });
  if (isOwn(t) && STANDALONE) toast('Ce son est sur ton PC : allume-le, ou télécharge le son sur ton téléphone', 'laptop', t);
  P.errors++; P.bad = t.id; RX.cur = null; P.retry = null;      // titre illisible : ce n'est pas un titre passé
  if (P.errors < 3) { toast("Ce titre n'est pas disponible — on passe au suivant", 'close'); setTimeout(() => still() && next(), 900); }
  else { setPaused(true); toast("Plusieurs titres d'affilée ne sont pas disponibles : lecture arrêtée.", 'close'); }
  ytHealth();
}
/* ---------- PC : sauvegardes automatiques de la bibliothèque (data/sauvegardes, une par jour, 10 gardées) ---------- */
const bkDate = t => new Date(t * 1000).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
async function bkRow(v) {
  const g = $('#set-data-row', v); if (!g) return;
  const row = document.createElement('div'); row.className = 'set-row'; row.id = 'set-bk';
  const l = await api('/api/backups').catch(() => null);
  row.innerHTML = `<div class="lab"><b>Sauvegardes automatiques</b><small>Tes playlists, likés et goûts sont sauvegardés chaque jour sur ce PC (les 10 dernières sont gardées).${l?.length ? ` Dernière : ${esc(bkDate(l[0].at))}.` : ' Première sauvegarde dans quelques minutes.'}</small></div>
    <button class="btn" id="bk-now">Sauvegarder</button>${l?.length ? '<button class="btn ghost" id="bk-rest">Restaurer…</button>' : ''}`;
  g.after(row);
  $('#bk-now', row).onclick = async () => {
    const r = await fetch('/api/backups/now', { method: 'POST' }).then(x => x.json()).catch(() => null);
    toast(r?.ok ? 'Bibliothèque sauvegardée ✓' : 'Sauvegarde impossible', r?.ok ? 'check' : 'close'); if (r?.ok) { row.remove(); bkRow(v); }
  };
  $('#bk-rest', row)?.addEventListener('click', () => bkRestore(l));
}
function bkRestore(l) {
  modal(`<h2>Restaurer une sauvegarde</h2>
    <p class="muted">Tes playlists, likés et goûts reviennent à l’état de ce jour-là. L’état actuel est sauvegardé juste avant, tu peux donc revenir en arrière. Nightloop redémarre ensuite.</p>
    <div class="bk-list">${l.map(b => `<button class="bk-it" data-bk="${esc(b.name)}"><b>${esc(bkDate(b.at))}</b><small>${Math.max(1, Math.round(b.size / 1024))} Ko</small></button>`).join('')}</div>
    <div class="row"><button class="btn ghost" data-close>Annuler</button></div>`, m => {
    $$('[data-bk]', m).forEach(b => b.onclick = async () => {
      if (b.classList.contains('sure')) {
        b.disabled = true; b.innerHTML = '<span class="pulse-txt">Restauration…</span>';
        const r = await fetch('/api/backups/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: b.dataset.bk }) }).then(x => x.json()).catch(() => null);
        if (!r?.ok) { closeModal(); return toast(`Restauration impossible : ${r?.error || 'erreur'}`, 'close'); }
        for (let i = 0; i < 40; i++) { await sleep(1500); if (i > 1 && await fetch('/api/whoami', { cache: 'no-store' }).then(x => x.ok).catch(() => false)) return location.reload(); }
        closeModal(); return toast('Nightloop ne répond pas : relance-le depuis le Bureau', 'close');
      }
      $$('.bk-it.sure', m).forEach(x => { x.classList.remove('sure'); x.querySelector('small').textContent = x.dataset.size; });
      b.dataset.size = b.querySelector('small').textContent; b.classList.add('sure'); b.querySelector('small').textContent = 'Clique encore pour confirmer';
    });
  });
}
/* PC : si yt-dlp vient d'être mis à jour (YouTube a changé quelque chose), on propose de redémarrer Nightloop pour l'utiliser. */
let ytAsked = false;
async function ytHealth() {
  if (STANDALONE || IS_LAN || GUEST || ytAsked) return;
  await sleep(1500);
  const y = await api('/api/ytdlp').catch(() => null);
  if (!y?.restart || ytAsked) return;
  ytAsked = true;
  toast('Le lecteur YouTube a été mis à jour : redémarre Nightloop pour que les sons repassent', 'download', null, { label: 'Redémarrer', fn: ytRestart }, 0);
}
async function ytRestart() {
  const r = await fetch('/api/ytdlp/restart', { method: 'POST' }).then(x => x.json()).catch(() => null);
  if (!r?.ok) return toast('Redémarrage impossible : relance Nightloop depuis le Bureau', 'close');
  toast('Nightloop redémarre…', 'download', null, null, 0);
  for (let i = 0; i < 40; i++) {
    await sleep(1500);
    if (i > 1 && await fetch('/api/whoami', { cache: 'no-store' }).then(x => x.ok).catch(() => false)) return location.reload();
  }
  toast('Nightloop ne répond pas : relance-le depuis le Bureau', 'close');
}
/** Réseau trop faible : on garde le son et on attend que la connexion revienne, sans rien passer. */
async function waitNet(t, at) {
  if (P.waitNet?.id === t.id) return;
  const w = P.waitNet = { id: t.id }, t0 = Date.now();
  setLoading(true);
  const bar = toast('Connexion trop faible : Nightloop attend le réseau pour reprendre ce son', 'wifi', null, { label: 'Passer', fn: () => { if (P.waitNet === w) { P.waitNet = null; next(); } } }, 0);
  const end = () => { if (P.waitNet === w) P.waitNet = null; bar(); };
  for (let k = 0; ; k++) {
    await Promise.race([sleep(Math.min(2500 + k * 1000, 8000)), new Promise(r => addEventListener('online', r, { once: true }))]);
    if (P.waitNet !== w || P.track?.id !== t.id) return end();      // on a changé de son entre-temps
    if (P.paused) { end(); return setLoading(false); }                // en pause : la reprise relancera le son
    const r = await api(`/api/playable/${t.id}?fresh=1`).catch(() => null);
    if (P.waitNet !== w || P.track?.id !== t.id) return end();
    if (r?.state === 'ok') { end(); toast('Connexion retrouvée, la lecture reprend', 'check'); return E.load(t, { startAt: at }); }
    if (r?.state === 'gone') { end(); return unreadable(t); }
    if (Date.now() - t0 > 15 * 60000) { end(); setLoading(false); setPaused(true); return toast('Toujours pas de réseau : lecture en pause', 'close'); }
  }
}
/** le lecteur a-t-il déjà ce son chargé ? (l'adresse peut finir par « ?net=1 ») */
const srcIs = id => (E.a.src || '').split('?')[0].endsWith('/' + id);
function togglePlay() {
  if (gameBusy()) return;
  if (viaRemote('toggle')) { if (M) { M.t = remoteTime(); M.rx = performance.now(); M.paused = !M.paused; setPaused(M.paused, { silent: true }); } return; }
  E.ensure();
  if (!P.track) { const r = S.recents[0]; if (r) playList(S.recents, 0, 'Écoutés récemment'); return; }
  if (P.waitNet && !P.paused) { P.waitNet = null; setLoading(false); return setPaused(true); }   // en attente du réseau : pause = on arrête d'attendre
  if (E.a.error && !jamGuest()) { const at = E.a.currentTime || E.decks[E.active].startAt || 0; P.errors = 0; P.retry = null; return playTrack(P.track, { startAt: at }); }
  if (!srcIs(P.track.id)) return playTrack(P.track, { startAt: S._resumeAt || 0 });
  if (P.paused) { setPaused(false); E.play(); } else { setPaused(true); E.pause(); }
}
function playbackBlocked() {
  setLoading(false); setPaused(true);
  toast('Appuie sur lecture pour écouter sur cet appareil', 'play', null, { label: 'Lecture', fn: togglePlay });
}
function setPaused(p, { silent = false } = {}) {
  P.paused = p;
  if (p) djStop();
  setTimeout(nativeMedia, 0); winState();
  if (!silent) reportState();
  document.body.classList.toggle('paused', p);
  $$('#btn-play, #np-play').forEach(b => b.classList.toggle('playing', !p));
  $('#btn-play').dataset.tip = p ? 'Lecture' : 'Pause';
  syncPlayingMarks();
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = p ? 'paused' : 'playing';
}
function setLoading(on) { $$('#btn-play, #np-play').forEach(b => b.classList.toggle('loading', on)); }
function seekTo(frac) { seekAbs(frac * duration()); }
function seekAbs(t) {
  t = Math.max(0, t || 0);
  if (viaRemote('seek', { t })) { if (M) { M.t = t; M.rx = performance.now(); } return; }
  if (!E.a.src) { S._resumeAt = t; return; }
  xfDrop(); E.hush(); X.until = 0;
  E.a.currentTime = Math.min(t, duration() - .5); P.xfading = false; reportState();
}
const duration = () => remoteDev() && M ? (M.dur || P.track?.duration || 0) : (isFinite(E.a.duration) && E.a.duration > 0) ? E.a.duration : (P.track?.duration || 0);
const curTime = () => remoteDev() && M ? remoteTime() : (E.a.currentTime || 0);
function updateBuffer() {
  const a = E.a, d = duration(); if (!d || !a.buffered.length) return;
  const end = a.buffered.end(a.buffered.length - 1);
  $$('#seek .buffer, #np-seek .buffer').forEach(b => b.style.width = (end / d * 100) + '%');
}

/* ============================ SAUVEGARDE DE SESSION ============================ */
function persistSession() {
  // on garde la suite réelle de lecture (50 avant, 150 après) dans l'ordre : l'ordre reste valable au redémarrage
  const from = Math.max(0, P.pos - 50), seq = P.order.slice(from, P.pos + 151).map(i => P.list[i]).filter(Boolean);
  store.set('session', { track: P.track, list: seq, order: seq.map((_, i) => i), pos: Math.min(P.pos - from, seq.length - 1), ctxName: P.ctxName, ctxRoute: P.ctxRoute || null, t: E.a.currentTime || 0,
    user: P.user.slice(0, 200).map(slim), sugg: (P.sugg || []).slice(0, 30).map(slim), cur: P.cur, smartN: P.smartN || 0, gaps: (P.gaps || []).slice(0, 30), hand: !!P.hand, sv: 2 });
}
setInterval(() => P.track && !P.paused && !JR && !remoteDev() && persistSession(), 5000);
addEventListener('pagehide', () => P.track && !JR && !remoteDev() && persistSession());   // un titre joué sur un autre appareil n'est pas sauvegardé ici
function restoreSession() {
  const s = store.get('session', null);
  if (!s?.track?.id || !s.track.title || !s.track.artist) { if (s) store.set('session', null); return; }
  const list = s.list?.length ? s.list : [s.track];
  let order = (s.order || []).filter(i => list[i]);                 // anciennes sessions : indices hors de la liste
  if (!order.length) order = list.map((_, i) => i);
  let pos = order.findIndex(i => list[i]?.id === s.track.id); if (pos < 0) pos = 0;
  Object.assign(P, { list, order, pos, ctxName: s.ctxName || '', ctxRoute: s.ctxRoute || null, track: s.track, user: (s.user || []).filter(t => t?.id && t.title), sugg: s.sv === 2 ? (s.sugg || []).filter(t => t?.id) : [], cur: s.cur || 'list', smartN: s.smartN || 0, gaps: (s.gaps || []).filter(x => x >= 0), hand: !!s.hand });
  S._resumeAt = s.t || 0;
  renderNowPlaying(true);
  getColors(s.track).then(applyColors);
  $('#t-cur').textContent = $('#np-cur').textContent = fmt(S._resumeAt);
  const d = s.track.duration || 1; setSlider($('#seek'), S._resumeAt / d); setSlider($('#np-seek'), S._resumeAt / d);
  $('#t-dur').textContent = $('#np-dur').textContent = fmt(s.track.duration);
  loadLyrics(s.track);
}

/* ============================ AFFICHAGE "EN COURS" ============================ */
/* ---------- qualité du son écouté (téléchargé, en cache ou en ligne) ---------- */
const Q = { id: null, q: null };
const CODEC = { aac: 'AAC', mp3: 'MP3', opus: 'Opus', m4a: 'AAC', webm: 'Opus', ogg: 'Ogg' };
function qKbps(q, t) { return q.kbps || (q.bytes && t?.duration ? Math.round(q.bytes * 8 / t.duration / 1000) : 0); }
function qLabel(q, t) {
  const k = qKbps(q, t), c = CODEC[q.codec] || (q.codec || '').toUpperCase();
  const lvl = !k ? '' : k >= 240 ? 'Très haute qualité' : k >= 150 ? 'Haute qualité' : k >= 110 ? 'Qualité normale' : 'Qualité réduite';
  return { src: q.src === 'download' ? 'Téléchargé' : q.src === 'cache' ? 'Préchargé' : 'En ligne', lvl, tech: [c, k ? `${k} kb/s` : ''].filter(Boolean).join(' · ') };
}
async function loadQuality(t = P.track) {
  const el = $('#np-q'); if (!el) return;
  if (!t || remoteDev() || jamGuest() || t.ep || /^rs_/.test(t.id)) { el.hidden = true; return; }
  if (Q.id !== t.id) { Q.id = t.id; Q.q = null; el.hidden = true; }
  const r = await api(`/api/playable/${t.id}`).catch(() => null);
  if (P.track?.id !== t.id || r?.state !== 'ok' || !r.q) return;
  Q.q = r.q; const l = qLabel(r.q, t);
  el.innerHTML = `${icon(r.q.src === 'download' ? 'downloaded' : 'wifi')}<span>${esc(l.src)}${l.tech ? ' · ' + esc(l.tech) : ''}</span>`; el.hidden = false;
}
function qualityInfo() {
  const t = P.track, q = Q.id === t.id && Q.q; if (!q) return toast('Qualité en cours de lecture…', 'clock');
  const l = qLabel(q, t);
  modal(`<h2>Qualité du son</h2><div class="qi"><b>${esc(l.lvl || l.src)}</b><p>${esc(l.tech)}</p>
    <p class="dim">${q.src === 'download' ? 'Ce son est enregistré sur cet appareil : il se lit sans Internet, toujours dans cette qualité.' : q.src === 'cache' ? 'Ce son a été préchargé sur cet appareil : la lecture ne dépend plus du réseau.' : 'Ce son arrive par Internet, dans la meilleure qualité proposée par YouTube Music. Un téléchargement garde la même qualité.'}</p></div>
    <div class="row"><button class="btn ghost" data-close>Fermer</button></div>`);
}
function renderNowPlaying(changed) {
  const t = P.track; if (!t) return;
  syncModeButtons();
  const liked = isLiked(t.id);
  if (changed) {
    const pc = $('#pl-cover');
    pc.innerHTML = coverHTML(t);
    pc.firstElementChild.classList.add('swap-in');
    const sg = P.cur === 'sugg' ? `<i class="sg-mark" title="Ajouté par l'aléatoire intelligent">${icon('sparkle')}</i>` : '';
    const title = $('#pl-title'); title.innerHTML = `<span>${sg}${esc(t.title)}</span>`; title.classList.add('swap-in');
    $('#pl-artist').innerHTML = `<span class="swap-in" style="display:inline-block">${artLink(t)}</span>`;
    setTimeout(() => title.classList.remove('swap-in'), 700);
    requestAnimationFrame(() => setMarquee(title));
    npTag(t);
    $('#np-title').innerHTML = sg + esc(t.title); $('#np-artist').innerHTML = artLink(t) + (t.album ? ` <span class="dim">·</span> ${albLink(t)}` : '');
    $('#np-from').innerHTML = P.cur === 'sugg' ? `Ajouté par l'aléatoire intelligent<br><span style="color:#fff">${esc(P.ctxName || '')}</span>` : P.ctxName ? `Lecture depuis<br><span style="color:#fff">${esc(P.ctxName)}</span>` : '';
    setBigCover(t);
    setTimeout(() => P.track === t && loadQuality(t), 1500);
    document.title = `${t.title} · ${t.artist} — Nightloop`; winState();
    $('#t-dur').textContent = $('#np-dur').textContent = fmt(t.duration);
    if ('mediaSession' in navigator) {
      // son sans pochette (épisode, fichier envoyé…) : une image vide ferait planter la fiche et la suite de l'affichage
      const art = (t.sq ? [{ src: t.thumb && hiRes(t.thumb, 512), sizes: '512x512', type: 'image/jpeg' }] : [{ src: t.thumb, sizes: '480x360', type: 'image/jpeg' }, ...(/^[\w-]{11}$/.test(t.id) ? [{ src: `https://i.ytimg.com/vi/${t.id}/maxresdefault.jpg`, sizes: '1280x720', type: 'image/jpeg' }] : [])]).filter(a => a.src);
      try { navigator.mediaSession.metadata = new MediaMetadata({ title: t.title || '', artist: t.artist || '', album: P.ctxName || 'Nightloop', artwork: art }); }
      catch { try { navigator.mediaSession.metadata = new MediaMetadata({ title: t.title || '', artist: t.artist || '', album: P.ctxName || 'Nightloop' }); } catch { } }
    }
  }
  $$('#pl-like, #np-like').forEach(b => { b.classList.toggle('liked', liked); b.querySelector('use').setAttribute('href', liked ? '#i-heart-f' : '#i-heart'); });
  updateDlButtons(t.id);
  syncPlayingMarks();
  refreshRightPanel();
  nativeMedia();
}
function setMarquee(el) {
  el.classList.remove('run');
  const sp = el.firstElementChild; if (!sp) return;
  const over = sp.scrollWidth - el.clientWidth;
  if (over > 4) { el.style.setProperty('--mq', `-${over + 20}px`); el.style.setProperty('--mq-dur', `${6 + over / 25}s`); el.classList.add('run'); }
}
function setBigCover(t) {
  const box = $('#np-cover');
  const olds = () => [...box.querySelectorAll('img:not(.cover-swap-out)')];
  const out = () => olds().forEach(o => { o.classList.add('cover-swap-out'); setTimeout(() => o.remove(), 450); });
  if (olds().length && box.dataset.id !== t.id) {           // l'ancienne pochette s'efface tout de suite : on montre le logo qui charge
    out();
    if (!box.querySelector('.aura-load')) box.insertAdjacentHTML('beforeend', AURA_LOAD.replace('aura-load"', 'aura-load cv-al"'));
  }
  box.dataset.id = t.id;
  const show = (src, wide) => {
    box.querySelector('.cv-al')?.remove();
    const img = document.createElement('img');
    img.src = src; if (wide) img.classList.add('wide');
    img.onload = () => img.classList.add('loaded');
    out();
    img.classList.add('cover-swap-in');
    box.classList.remove('empty'); box.querySelector('svg')?.remove();
    box.appendChild(img);
    paintNpBg(t.thumb);
  };
  if (t.sq) { const big = hiRes(t.thumb); const pr = new Image(); pr.onload = () => P.track?.id === t.id && box.dataset.id === t.id && show(big, true); pr.onerror = () => P.track?.id === t.id && box.dataset.id === t.id && show(t.thumb, true); pr.src = big; return; }
  const max = `https://i.ytimg.com/vi/${t.id}/maxresdefault.jpg`;
  const probe = new Image();
  probe.onload = () => P.track?.id === t.id && box.dataset.id === t.id && show(probe.naturalWidth > 200 ? max : t.thumb, probe.naturalWidth > 200);
  probe.onerror = () => P.track?.id === t.id && box.dataset.id === t.id && show(t.thumb, false);
  probe.src = max;
}
function syncPlayingMarks() {
  const id = P.track?.id;
  $$('.trow.current, .ep-row.current, .card.playing, .tile.playing, .mini-row.current').forEach(e => { e.classList.remove('current', 'playing'); e.querySelector('.ep-foot .play-btn')?.classList.remove('playing'); });
  if (!id) return;
  $$(`.trow[data-id="${id}"], .ep-row[data-id="${id}"]`).forEach(e => { e.classList.add('current'); e.querySelector('.play-btn')?.classList.toggle('playing', !P.paused); });
  $$(`.card[data-id="${id}"], .tile[data-id="${id}"]`).forEach(e => { e.classList.add('playing'); e.querySelector('.play-btn')?.classList.toggle('playing', !P.paused); });
  $$('.card:not(.playing) .play-btn.playing, .tile:not(.playing) .play-btn.playing').forEach(b => b.classList.remove('playing'));
  // carte/route du contexte en cours
  if (P.ctxRoute) {
    const key = JSON.stringify(P.ctxRoute);
    $$('[data-go]').forEach(e => { const on = e.dataset.go === key; e.classList.toggle('playing', on); e.querySelector('.play-btn')?.classList.toggle('playing', on && !P.paused); });
    const hb = $('#hero-play'); if (hb) hb.classList.toggle('playing', hb.dataset.route === key && !P.paused);
  }
  $$('.side-pl').forEach(e => e.classList.toggle('playing', !!P.ctxRoute && e.dataset.go === JSON.stringify(P.ctxRoute)));
}

/* ============================ J'AIME / PLAYLISTS ============================ */
function toggleLike(t, btn) {
  t = keep(t);
  if (isLiked(t.id)) { S.liked = S.liked.filter(x => x.id !== t.id); toast('Retiré des Titres likés', 'heart'); }
  else { S.liked.unshift(dated(t)); toast('Ajouté aux Titres likés', 'heart-f', t); if (btn) burst(btn); }
  save('liked');
  const liked = isLiked(t.id); rxFeel(liked ? 'like' : 'unlike', t);
  $$(`[data-id="${t.id}"] [data-act=like]`).forEach(b => { b.classList.toggle('liked', liked); b.querySelector('use').setAttribute('href', liked ? '#i-heart-f' : '#i-heart'); });
  if (P.track?.id === t.id) renderNowPlaying(false);
  if (btn) { btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop'); }
  renderSidebar();
  if (route.v === 'collection' && route.kind === 'liked') rerender();
}
function burst(el) {
  const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (let i = 0; i < 12; i++) {
    const b = document.createElement('i'); b.className = 'burst';
    const a = i / 12 * Math.PI * 2, d = 26 + Math.random() * 22;
    b.style.cssText = `left:${cx - 3}px;top:${cy - 3}px;--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d}px;background:${i % 2 ? 'var(--accent2)' : 'var(--accent)'}`;
    document.body.appendChild(b); setTimeout(() => b.remove(), 750);
  }
}
function createPlaylist(name, tracks = []) {
  const pl = { id: uid(), name: name || `Ma playlist n°${S.playlists.length + 1}`, tracks: tracks.map(dated), created: Date.now() };
  S.playlists.unshift(pl); save('playlists'); renderSidebar();
  return pl;
}
function addToPlaylist(plId, tracks) {
  const pl = S.playlists.find(p => p.id === plId); if (!pl) return;
  const add = tracks.filter(t => !pl.tracks.some(x => x.id === t.id)).map(dated);
  pl.tracks.push(...add); add.slice(0, 30).forEach(t => rxFeel('pl', t)); save('playlists'); renderSidebar(); if (pl.offline) syncOffline();
  toast(add.length ? `Ajouté à « ${pl.name} »` : `Déjà dans « ${pl.name} »`, 'check', add[0]);
  if (route.v === 'collection' && route.id === plId) rerender();
}
function newPlaylistModal(tracks = []) {
  modal(`<h2>Nouvelle playlist</h2><input type="text" id="pl-name" placeholder="Nom de la playlist" maxlength="80">
    <div class="row"><button class="btn ghost" data-close>Annuler</button><button class="btn solid" id="pl-ok">Créer</button></div>`, m => {
    const inp = $('#pl-name', m); inp.focus();
    const ok = () => { const pl = createPlaylist(inp.value.trim(), tracks); closeModal(); go({ v: 'collection', kind: 'playlist', id: pl.id }); toast(`Playlist « ${pl.name} » créée`, 'plus'); };
    $('#pl-ok', m).onclick = ok; inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
  });
}
function renamePlaylist(pl) {
  modal(`<h2>Renommer</h2><input type="text" id="pl-name" value="${esc(pl.name)}" maxlength="80">
    <div class="row"><button class="btn ghost" data-close>Annuler</button><button class="btn solid" id="pl-ok">Enregistrer</button></div>`, m => {
    const inp = $('#pl-name', m); inp.focus(); inp.select();
    const ok = () => { pl.name = inp.value.trim() || pl.name; save('playlists'); renderSidebar(); closeModal(); rerender(); };
    $('#pl-ok', m).onclick = ok; inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
  });
}
function deletePlaylist(pl) {
  modal(`<h2>Supprimer « ${esc(pl.name)} » ?</h2><p style="color:var(--sub)">La playlist sera supprimée de ta bibliothèque. Les fichiers téléchargés restent sur ton PC.</p>
    <div class="row"><button class="btn ghost" data-close>Annuler</button><button class="btn solid" id="pl-ok">Supprimer</button></div>`, m => {
    $('#pl-ok', m).onclick = () => { S.playlists = S.playlists.filter(p => p.id !== pl.id); save('playlists'); renderSidebar(); closeModal(); go({ v: 'library' }); toast('Playlist supprimée', 'trash'); };
  });
}

/* ============================ TÉLÉCHARGEMENTS ============================ */
const dlActive = {};
async function download(t, quiet = false) {                      // quiet : fait partie d'un lot, un seul message à la fin
  if (isOwn(t) && S.downloads[t.id] && !IS_LAN) return removeOwn(t);
  if (OFFLINE) return offlineToast();
  t = slim(t);
  const toPhone = () => { const a = document.createElement('a'); a.href = `/api/download/${t.id}/file`; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); };
  if (S.downloads[t.id] && IS_LAN) { toPhone(); toast('Enregistrement sur ce téléphone…', 'download', t); return; }
  if (S.downloads[t.id]) return removeDownload(t);
  if (dlActive[t.id]) return;
  dlActive[t.id] = 0; updateDlButtons(t.id); rxFeel('dl', t);
  acSet(t, 'run'); if (!quiet) toast(`Téléchargement de « ${t.title} »…`, 'download', t);
  try {
    await api(`/api/download/${t.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artist: t.artist, title: t.title }) });
    while (true) {
      await sleep(700);
      const st = await api(`/api/download/${t.id}/status`);
      dlActive[t.id] = st.progress || 0; updateDlButtons(t.id);
      if (st.state === 'done') {
        delete dlActive[t.id]; S.downloads[t.id] = { ...t, at: Date.now() }; if (STANDALONE) store.set('phoneDl', S.downloads); else save('downloads'); updateDlButtons(t.id); renderSidebar(); acSet(t, 'done');
        if (quiet && !IS_LAN) return;
        if (STANDALONE) { toast(`« ${t.title} » est sur ton téléphone ✓`, 'downloaded', t); return; }
        if (IS_LAN) { toPhone(); toast(`« ${t.title} » enregistré sur ce téléphone ✓`, 'downloaded', t); return; }
        toast(`« ${t.title} » est prêt en MP3 ✓`, 'downloaded', t, { label: 'Ouvrir le dossier', fn: () => fetch('/api/open-downloads', { method: 'POST' }) });
        return;
      }
      if (st.state === 'error') throw new Error(st.error);
    }
  } catch (e) {
    delete dlActive[t.id]; updateDlButtons(t.id); acSet(t, 'err');
    if (!quiet) toast('Échec du téléchargement', 'close', t);
  }
}
function removeDownload(t) {
  const kept = S.playlists.some(p => p.offline && p.tracks.some(x => x.id === t.id));
  modal(`<h2>Retirer ce téléchargement ?</h2><p style="color:var(--sub);line-height:1.6">Le fichier de « ${esc(t.title)} » sera supprimé de ${STANDALONE ? 'ton téléphone' : 'ce PC'}. Le son reste dans tes playlists et se lit par Internet.${kept ? '<br>Il est dans une playlist « toujours hors ligne » : il sera téléchargé à nouveau.' : ''}</p>
    <div class="row"><button class="btn ghost" data-close>Annuler</button><button class="btn solid" id="dl-rm">Retirer</button></div>`, m => {
    $('#dl-rm', m).onclick = async () => {
      closeModal();
      try { await api(`/api/download/${t.id}`, { method: 'DELETE' }); } catch { return toast('Impossible de retirer ce téléchargement', 'close', t); }
      delete S.downloads[t.id]; if (STANDALONE) store.set('phoneDl', S.downloads); else save('downloads');
      updateDlButtons(t.id); renderSidebar(); if (route?.kind === 'downloads') rerender();
      toast('Téléchargement retiré', 'trash', t);
    };
  });
}
/* Tout télécharger : sur le téléphone, une file gérée par l'appli (3 à la fois, continue écran éteint,
   reprend si l'appli est fermée) ; sur le PC, l'un après l'autre. */
function downloadAll(tracks) {
  const todo = tracks.filter(t => t.id && !S.downloads[t.id] && !t.ep);
  if (!todo.length) return toast('Tout est déjà téléchargé ✓', 'check');
  if (STANDALONE) {
    api('/api/dlqueue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tracks: todo.map(slim) }) })
      .then(st => { dlAuto = false; toast(`${todo.length} titres en file`, 'download'); dlWatch(st); })
      .catch(() => toast('Impossible de lancer les téléchargements', 'close'));
    return;
  }
  toast(`${todo.length} titres en file de téléchargement`, 'download', null, { label: 'Suivre', fn: () => { closeNP(); go({ v: 'activity' }); } });
  dlBatch(todo);
}
/** Six à la fois ; ce qui attend peut être arrêté dans l'onglet « Activité ». */
async function dlBatch(l) {
  if (OFFLINE) return offlineToast();
  l = l.filter(t => !['wait', 'run'].includes(AC.dl.get(t.id)?.st)).map(slim); l.forEach(t => acSet(t, 'wait')); if (!l.length) return;
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (i < l.length) { const t = l[i++]; if (AC.dl.get(t.id)?.st !== 'wait') continue; if (S.downloads[t.id]) acSet(t, 'done'); else if (dlActive[t.id] != null) AC.dl.set(t.id, { t, st: 'run' }); else await download(t, true); } }));
  const ok = l.filter(t => AC.dl.get(t.id)?.st === 'done').length, bad = l.filter(t => AC.dl.get(t.id)?.st === 'err').length;
  if (ok || bad) toast(`${ok} titre${ok > 1 ? 's' : ''} téléchargé${ok > 1 ? 's' : ''}${bad ? ` · ${bad} échec${bad > 1 ? 's' : ''}` : ''}`, bad ? 'close' : 'downloaded', null, { label: 'Voir', fn: () => { closeNP(); go({ v: 'activity' }); } });
}
let dlTimer = null, dlSeen = -1, dlAuto = false;               // dlAuto : titres gardés hors ligne tout seuls, sans message ni pastille
async function mergePhoneDl() {
  const all = await api('/api/dlqueue/list').catch(() => null);
  if (!all) return;
  const fresh = [];
  for (const [id, d] of Object.entries(all)) if (!S.downloads[id]) { S.downloads[id] = { ...slim({ ...d, id }), at: d.at || Date.now() }; fresh.push(id); }
  if (!fresh.length) return;
  store.set('phoneDl', S.downloads);
  fresh.forEach(updateDlButtons);
  renderSidebar();
}
function dlPill(st, kind = 'phone') {
  AC[kind] = st; acTick();
  let el = $('#dl-pill');
  if (el && el._kind !== kind && st) { el.remove(); el = null; }
  if (!st || (!st.active && !st.pending)) { el?.classList.add('out'); setTimeout(() => el?.remove(), 400); return; }
  if (!el) {
    el = document.createElement('button'); el.id = 'dl-pill'; el._kind = kind; document.body.appendChild(el);
    if (kind === 'usb') el.onclick = () => modal(`<div class="upd"><div class="jam-orb">${icon('phone')}</div><h2>Envoi par câble</h2>
      <p style="color:var(--sub);line-height:1.6" id="dl-pill-txt"></p>
      <div class="row"><button class="btn ghost" id="dl-stop">Arrêter</button><button class="btn solid" data-close>Continuer</button></div></div>`, m => {
      const st2 = el._st || {};
      $('#dl-pill-txt', m).innerHTML = `<b>${st2.done || 0}</b> sur <b>${st2.total || 0}</b> titres copiés sur <b>${esc(st2.device || 'ton téléphone')}</b>${st2.skipped ? ` (${st2.skipped} déjà dessus)` : ''}.<br>Laisse le câble branché ; ouvre Nightloop sur le téléphone pour les voir arriver.`;
      $('#dl-stop', m).onclick = async () => { await fetch('/api/usb/stop', { method: 'POST' }).catch(() => { }); closeModal(); toast('Envoi arrêté', 'close'); };
    });
    else el.onclick = () => modal(`<div class="upd"><div class="jam-orb">${icon('download')}</div><h2>Téléchargements</h2>
      <p style="color:var(--sub);line-height:1.6" id="dl-pill-txt"></p>
      <div class="row"><button class="btn ghost" id="dl-stop">Tout arrêter</button><button class="btn solid" data-close>Continuer</button></div></div>`, m => {
      const st2 = el._st || {};
      $('#dl-pill-txt', m).innerHTML = `<b>${st2.done || 0}</b> sur <b>${st2.total || 0}</b> titres sont sur ton téléphone${st2.errors ? ` (${st2.errors} échec${st2.errors > 1 ? 's' : ''})` : ''}.<br>Ça continue même écran éteint ; si tu fermes l'appli, ça reprend à la prochaine ouverture.`;
      $('#dl-stop', m).onclick = async () => { const s2 = await api('/api/dlqueue', { method: 'DELETE' }).catch(() => null); closeModal(); toast('Téléchargements arrêtés', 'close'); dlPill(s2); };
    });
  }
  el._st = st;
  const pct = st.total ? Math.round((st.done + st.errors) / st.total * 100) : 0;
  el.innerHTML = `<svg class="dl-ring" viewBox="0 0 36 36"><circle cx="18" cy="18" r="16" stroke-dasharray="100.5" style="stroke-dashoffset:${100.5 * (1 - pct / 100)}"/></svg>${icon(kind === 'usb' ? 'phone' : 'download')}<span>${st.done + st.errors} / ${st.total}</span>`;
}
async function dlWatch(first) {
  if (!STANDALONE) return;
  clearTimeout(dlTimer); dlTimer = 0;
  const st = first || await api('/api/dlqueue').catch(() => null);
  if (dlAuto) { AC.phone = st; acTick(); } else dlPill(st);
  if (!st) return;
  if (st.done !== dlSeen) { dlSeen = st.done; mergePhoneDl(); }
  if (st.active || st.pending) { dlTimer = setTimeout(() => dlWatch(), 2500); return; }
  if (st.total && !dlAuto) toast(`Téléchargements terminés : ${st.done} titres hors ligne${st.errors ? ` · ${st.errors} échec${st.errors > 1 ? 's' : ''}` : ''} ✓`, 'downloaded');
}

function updateDlButtons(id) {
  const done = !!S.downloads[id], prog = dlActive[id];
  const btns = $$(`[data-dl="${id}"]`);
  if (P.track?.id === id) btns.push($('#btn-dl'), $('#np-dl'));
  for (const b of btns) {
    if (!b) continue;
    b.classList.toggle('done', done); b.classList.toggle('on', done);
    b.querySelector('use').setAttribute('href', done ? '#i-downloaded' : '#i-download');
    let ring = b.querySelector('.dl-ring');
    if (prog != null) {
      if (!ring) { b.insertAdjacentHTML('beforeend', `<svg class="dl-ring" viewBox="0 0 36 36"><circle cx="18" cy="18" r="16" stroke-dasharray="100.5" stroke-dashoffset="100.5"/></svg>`); ring = b.querySelector('.dl-ring'); }
      ring.querySelector('circle').style.strokeDashoffset = 100.5 * (1 - Math.max(.04, prog / 100));
      b.classList.add('busy'); b.style.opacity = 1;
    } else { ring?.remove(); b.classList.remove('busy'); b.style.opacity = ''; }
  }
}

/* ============================ PAROLES ============================ */
const L = { id: null, lines: null, plain: null, state: 'idle', idx: -1, tr: null, trOn: false, trBusy: false };
function cleanForLyrics(t) {
  const title = t.title.replace(/\s*[\(\[]?(feat\.?|ft\.?|prod\.?)\s.*$/i, '').replace(/[\(\[].*?[\)\]]/g, '').trim();
  const artist = t.artist.split(/\s*(?:,|&|\sx\s|\sfeat\.?|\sft\.?|\set\s)\s*/i)[0].trim();
  return { title, artist };
}
async function loadLyrics(t) {
  if (L.id === t.id) return;
  Object.assign(L, { id: t.id, lines: null, plain: null, state: 'loading', idx: -1, tr: null, trBusy: false });
  if (OFFLINE) { L.state = 'none'; return renderLyrics(); }
  renderLyrics();
  try {
    const q = cleanForLyrics(t);
    const d = await api(`/api/lyrics?artist=${encodeURIComponent(q.artist)}&title=${encodeURIComponent(q.title)}&duration=${t.duration || ''}`);
    if (L.id !== t.id) return;
    if (d.synced) {
      L.lines = d.synced.split('\n').map(l => { const m = l.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/); return m ? { t: +m[1] * 60 + +m[2], x: m[3].trim() } : null; }).filter(Boolean);
    }
    L.plain = d.plain; L.state = (L.lines?.length || L.plain) ? 'ok' : 'none'; rxLyrics(t, L.plain || L.lines?.map(l => l.x).join(' '));
  } catch { L.state = 'none'; }
  renderLyrics();
  if (L.trOn && L.state === 'ok') translateLyrics();
}
function lyricsHTML() {
  if (L.state === 'loading') return `<div class="note" style="margin-top:0">Recherche des paroles…</div>${skRows(6)}`;
  const trBtn = `<div class="lyr-tools"><button class="chip lyr-tr ${L.trOn ? 'on' : ''}" data-lyr-tr>${icon('globe')}${L.trBusy ? 'Traduction…' : L.trOn ? 'Masquer la traduction' : 'Traduire en français'}</button>${L.lines?.length ? `<button class="chip lyr-share-btn" data-lyr-share>${icon('share')}Story</button>` : ''}<button class="chip lyr-full-btn" data-lyr-full>${icon('expand')}${document.body.classList.contains('lyr-full') ? 'Quitter le plein écran' : 'Plein écran'}</button></div>`;
  const trOf = i => L.trOn && L.tr?.lines?.[i] ? `<small class="tr">${esc(L.tr.lines[i])}</small>` : '';
  if (L.lines?.length) return trBtn + L.lines.map((l, i) => `<div class="ln ${l.x ? '' : 'gap'}" data-t="${l.t}" data-li="${i}"><span class="kx">${l.x ? esc(l.x) : '♪ ♪ ♪'}</span>${l.x ? trOf(i) : ''}</div>`).join('') + `<div class="note">Paroles synchronisées · lrclib.net${L.trOn && L.tr ? ' · traduction automatique' : ''}</div>`;
  if (L.plain) return trBtn + `<div class="plain">${esc(L.plain)}</div>${L.trOn && L.tr?.text ? `<div class="plain tr-plain">${esc(L.tr.text)}</div>` : ''}<div class="note">Paroles non synchronisées · lrclib.net</div>`;
  return `<div class="empty-state" style="padding:40px 10px"><div class="big-ic">${icon('mic')}</div><h3>Pas de paroles</h3><p>On n'a pas trouvé les paroles de ce titre. Laisse-toi porter par la musique 🎶</p></div>`;
}
function renderLyrics() {
  L.idx = -1;
  for (const box of lyricBoxes()) { box.innerHTML = lyricsHTML(); box.classList.toggle('synced', !!L.lines?.length); const none = L.state !== 'loading' && !L.lines?.length && !L.plain; box.classList.toggle('nolyr', none); box.closest('.np-lyrics-pane')?.classList.toggle('nolyr', none); }
}
function lyricBoxes() { return [$('#np-lyrics'), rpTab === 'lyrics' ? $('#rp-lyrics') : null].filter(Boolean); }
async function translateLyrics() {
  if (L.tr || L.trBusy || L.state !== 'ok') return renderLyrics();
  const id = L.id; L.trBusy = true; renderLyrics();
  const src = L.lines?.length ? L.lines.map(l => l.x || '…').join('\n') : (L.plain || '');
  try {
    const r = await api('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: src.slice(0, 4500), to: 'fr' }) });
    if (L.id !== id) return;
    if (r.src === 'fr') { L.trOn = false; toast('Ces paroles sont déjà en français', 'globe'); }
    else { const lines = r.text.split('\n'); L.tr = { text: r.text, lines: L.lines?.length && lines.length === L.lines.length ? lines : null }; if (L.lines?.length && !L.tr.lines) L.tr.lines = L.lines.map((_, i) => lines[i] || ''); }
  } catch { toast('Traduction indisponible', 'close'); L.trOn = false; }
  L.trBusy = false; renderLyrics(); tickLyrics(E.a.currentTime || 0);
}
/* paroles en plein écran : rien d'autre que les paroles, en très grand */
function lyricsFull(on) {
  on = on ?? !document.body.classList.contains('lyr-full');
  if (on && !$('#np').classList.contains('open')) openNP('lyrics');
  if (on) setNPMode('lyrics');
  document.body.classList.toggle('lyr-full', on);
  try { window.AuraNative?.immersive?.(on); } catch { }
  try {
    if (!window.AuraNative) {
      if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => { });
      if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => { });
    }
  } catch { }
  renderLyrics(); L.idx = -1; tickLyrics(E.a.currentTime || 0);
  if (on) toast('Touche l\'écran pour quitter le plein écran', 'mic');
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-lyr-full]')) { e.stopPropagation(); return lyricsFull(); }
  if (document.body.classList.contains('lyr-full') && e.target.closest('#np') && !e.target.closest('[data-lyr-tr]')) return lyricsFull(false);
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('lyr-full')) { e.stopPropagation(); lyricsFull(false); } }, true);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('lyr-full') && !window.AuraNative) lyricsFull(false); });
document.addEventListener('click', e => {
  if (!e.target.closest('[data-lyr-tr]')) return;
  L.trOn = !L.trOn; S.settings.lyricsTr = L.trOn; save('settings');
  if (L.trOn) translateLyrics(); else { renderLyrics(); tickLyrics(E.a.currentTime || 0); }
});
function tickLyrics(time) {
  if (!L.lines?.length) return;
  let i = -1; const tt = time + .25;
  for (let k = 0; k < L.lines.length; k++) { if (L.lines[k].t <= tt) i = k; else break; }
  if (i >= 0) {        // karaoké : la ligne en cours se remplit au rythme du chant
    const a = L.lines[i].t, b = L.lines[i + 1]?.t ?? a + 4, pr = Math.min(1, Math.max(0, (tt - a) / Math.max(.6, b - a)));
    for (const box of lyricBoxes()) box.querySelector(`[data-li="${i}"]`)?.style.setProperty('--kp', pr.toFixed(3));
  }
  if (i === L.idx) return;
  L.idx = i;
  for (const box of lyricBoxes()) {
    $$('.ln', box).forEach((el, k) => { el.classList.toggle('active', k === i); el.classList.toggle('past', k < i); });
    const el = box.querySelector(`[data-li="${i}"]`);
    const sc = box.closest('.np-lyrics-pane') || $('#rp-body');
    if (el && sc && !sc._userScroll) sc.scrollTo({ top: el.offsetTop - sc.clientHeight * .38, behavior: 'smooth' });
  }
}

let npMode = 'cover';

/* ============================ PLEIN ÉCRAN ============================ */
function openNP(mode) {
  if (!P.track) return toast('Lance un titre d\'abord 🎧', 'music');
  $('#np').classList.add('open'); $('#np').setAttribute('aria-hidden', 'false');
  if (isMobile() && document.body.classList.contains('rp-open')) toggleRP();      // téléphone : la file ouverte cacherait le lecteur
  setNPMode(mode || npMode); rpOver = false; rpHost();
}
function closeNP() {
  if (document.body.classList.contains('lyr-pick')) lyricsPick(false);
  if (document.body.classList.contains('lyr-full')) lyricsFull(false);
  $('#np').classList.remove('open'); $('#np').setAttribute('aria-hidden', 'true'); rpOver = false; rpHost();
  $$('#btn-lyrics').forEach(b => b.classList.remove('on'));
}
function setNPMode(m) {
  npMode = m;
  $$('.np-mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  $$('.np-pane').forEach(p => p.classList.toggle('active', p.dataset.pane === m));
  const b = $(`.np-mode-btn[data-mode="${m}"]`), ink = $('.np-mode-ink');
  if (!b) return setNPMode('cover');
  ink.style.left = b.offsetLeft + 'px'; ink.style.width = b.offsetWidth + 'px';
  if (m === 'lyrics') { L.idx = -1; tickLyrics(E.a.currentTime || 0); }
}

/* ============================ PANNEAU DROIT ============================ */
let rpTab = store.get('rpTab', 'np');
function toggleRP(tab) {
  const open = document.body.classList.contains('rp-open');
  if (open && (!tab || tab === rpTab)) { document.body.classList.remove('rp-open'); store.set('rpOpen', false); }
  else { document.body.classList.add('rp-open'); store.set('rpOpen', true); setRPTab(tab || rpTab); }
  syncRPButtons(); rpHost();
}
/* Lecteur en grand ouvert (PC) : le bouton « File d'attente » fait sortir le panneau de droite de #app (qui passe dessous)
   pour l'afficher par-dessus le lecteur. */
let rpOver = false;
function rpHost() {
  if (isMobile()) return;                                        // téléphone : la file reste toujours au-dessus (voir bindMobile)
  const rp = $('#rightpanel'), over = rpOver && !isMobile() && !!$('#np.open') && document.body.classList.contains('rp-open');
  if (over && rp.parentElement !== document.body) document.body.appendChild(rp);
  else if (!over && rp.parentElement === document.body) $('#app').appendChild(rp);
}
function setRPTab(tab) {
  rpTab = tab; store.set('rpTab', tab);
  $$('.rp-tab').forEach(b => b.classList.toggle('active', b.dataset.rp === tab));
  requestAnimationFrame(() => { const b = $(`.rp-tab[data-rp="${tab}"]`), ink = $('.rp-ink'); ink.style.left = b.offsetLeft + 'px'; ink.style.width = b.offsetWidth + 'px'; });
  refreshRightPanel(true); syncRPButtons();
}
function syncRPButtons() {
  const open = document.body.classList.contains('rp-open');
  $('#btn-queue').classList.toggle('on', open && rpTab === 'queue');
  $('#btn-lyrics').classList.toggle('on', open && rpTab === 'lyrics');
}
let rpN = 60;                                                 // la file s'allonge en défilant, au lieu de tout créer d'un coup
function queueRows(up, a, b) {
  const rd = remoteDev();
  return up.slice(a, b).map((x, k) => { const i = a + k; return (!rd && i === P.user.length && up.length > P.user.length ? `<div class="rp-sub">Ensuite${P.ctxName ? ` · <small>${esc(P.ctxName)}</small>` : ''}</div>` : '') + miniRow(x, i); }).join('');
}
const lastPlayed = () => { const i = S.recents.findIndex(x => x.id === P.track?.id); return S.recents.slice(i + 1, i + 21); };      // ce qui a été écouté avant le son en cours
function playedRows() {                                       // les 20 derniers sons écoutés, du plus récent au plus ancien
  const l = lastPlayed(); if (!l.length) return '';
  return `<details class="rp-played" ${store.get('rpPlayed', false) ? 'open' : ''}><summary class="rp-sub"><span>Derniers sons écoutés <small>${l.length}</small></span>${icon('chev-down')}</summary>${l.map((x, k) => `<div class="mini-row" data-h="${k}" data-id="${x.id}">${coverHTML(x)}<div><div class="tt">${esc(x.title)}</div><div class="ta">${esc(x.artist)}</div></div></div>`).join('')}</details>`;
}
document.addEventListener('toggle', e => e.target.classList?.contains('rp-played') && store.set('rpPlayed', e.target.open), true);
function moreQueue() {
  const el = $('#rp-q'), up = lists.rpq?.tracks; if (!el || !up || rpN >= up.length) return;
  el.insertAdjacentHTML('beforeend', queueRows(up, rpN, rpN + 60)); rpN += 60;
}
/** Vide tout ce qui suit le son en cours (file perso, reste de la liste, suggestions). Annulable. */
function clearQueue() {
  if (!P.track) return;
  const snap = { list: P.list, order: P.order, pos: P.pos, user: P.user, sugg: P.sugg };
  P.user = []; P.sugg = []; P.list = [P.track]; P.order = [0]; P.pos = 0; P.cur = 'list';
  persistSession(); refreshRightPanel(); reportState();
  toast('File d\'attente vidée', 'trash', null, { label: 'Annuler', fn: () => { Object.assign(P, snap); persistSession(); refreshRightPanel(); reportState(); } });
}
function refreshRightPanel(anim) {
  if (qDrag || qSwipe) { (qDrag || qSwipe).late = true; return; }                  // un son est en train d'être déplacé ou retiré : on redessinera après
  if (!document.body.classList.contains('rp-open')) return;
  const b = $('#rp-body'), t = P.track;
  if (b.scrollTop < 1500) rpN = 60;
  if (rpTab === 'lyrics') {
    b.innerHTML = `<div class="lyrics" id="rp-lyrics"></div>`; renderLyrics(); tickLyrics(E.a.currentTime || 0);
  } else if (rpTab === 'queue') {
    const rd = remoteDev(), up = rd ? (M?.up || []) : upcoming();
    lists.rpq = { tracks: up, ctx: { key: 'rpq' } };
    queueCheckSoon();
    b.innerHTML = `${playedRows()}${t ? `<div class="rp-sub">En cours</div>${miniRow(t, -1, true)}` : ''}
      ${rd ? `<div class="rp-sub">Ensuite sur ${esc(rd.name)}</div>` : P.user.length ? `<div class="rp-sub">File d'attente <small>${P.user.length}</small></div>` : ''}
      ${!rd && up.length ? `<div class="rp-clear"><button class="btn ghost" id="rp-save">${icon('plus')}En faire une playlist</button><button class="btn ghost" id="rp-clear">${icon('trash')}Vider la file d'attente</button></div>` : ''}
      <div id="rp-q">${queueRows(up, 0, rpN)}</div>
      ${!up.length ? `<div class="empty-state" style="padding:40px 10px"><p>La file est vide.<br>La radio auto prendra le relais ✨</p></div>` : ''}`;
  } else {
    if (!t) { b.innerHTML = `<div class="empty-state"><div class="big-ic">${icon('music')}</div><h3>Rien en lecture</h3><p>Choisis un titre pour commencer.</p></div>`; return; }
    const nx = remoteDev() ? M?.up?.[0] : peekNext();
    b.innerHTML = `<div class="rp-np ${anim ? 'view-anim' : ''}">${coverHTML(t)}<h2>${esc(t.title)}</h2><p>${esc(t.artist)}</p>
      <div class="rp-card"><h4>À propos</h4>
        <div class="stat"><span>Durée</span><b>${fmt(t.duration)}</b></div>
        <div class="stat"><span>Chaîne</span><b>${esc(t.channel || '—')}</b></div>
        <div class="stat"><span>Tes écoutes</span><b>${S.plays[t.id] || 0}</b></div>
        <div class="stat"><span>Fondu enchaîné</span><b>${S.settings.crossfade ? S.settings.crossfade + ' s' : 'désactivé'}</b></div>
      </div>
      ${nx ? `<div class="rp-card"><h4>Ensuite</h4>${miniRow(nx, 0)}</div>` : ''}
      <div class="rp-card" style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn" data-rpact="radio">${icon('radio')}Radio</button>
        <button class="btn" data-rpact="dl">${icon('download')}MP3</button>
      </div></div>`;
    lists.rpq = { tracks: upcoming(), ctx: { key: 'rpq' } };
  }
}
function miniRow(t, i, current = false) {
  const bad = !current && qBad(t.id);
  return `<div class="mini-row ${current ? 'current' : ''}${bad ? ' bad' : ''}" data-q="${i}" data-id="${t.id}">${coverHTML(t)}<div><div class="tt">${esc(t.title)}</div><div class="ta">${esc(t.artist)}</div></div>
    ${bad ? qBadMark(t.id) : ''}${t.by ? `<span class="by-chip">${esc(t.by)}</span>` : ''}${i >= 0 ? `<button class="icon-btn sm x" data-qrm="${i}" data-tip="Retirer">${icon('close')}</button>${jamGuest() ? '' : `<button class="icon-btn sm q-grip" data-tip="Glisser pour déplacer" aria-label="Déplacer avec les flèches">${icon('grip')}</button>`}` : `<div class="eq" style="display:flex;margin-left:auto"><i></i><i></i><i></i><i></i></div>`}</div>`;
}
/* ---------- Sons à venir vérifiés en avance : ceux qui ne pourront pas être lus sont grisés avec une croix ----------
   (introuvable sur YouTube, ou filtré par le réseau mobile). La vérification prépare aussi le son : il démarre plus vite. */
const QCHK = new Map();          // id -> { st: 'ok' | 'gone' | 'err' | 'filtered', at }
const qBad = id => ['gone', 'filtered'].includes(QCHK.get(id)?.st) && !S.downloads?.[id];      // une erreur passagère ne compte pas
const qBadMark = id => `<span class="q-bad" data-tip="${QCHK.get(id)?.st === 'filtered' ? 'Filtré par ton réseau mobile : sera passé (lisible en Wi-Fi)' : 'Ce son ne peut pas être lu : il sera passé'}">${icon('close')}</span>`;
let qChkBusy = false, qChkTm = 0;
function queueCheckSoon() { clearTimeout(qChkTm); qChkTm = setTimeout(queueCheck, 1500); }
async function queueCheck() {
  if (qChkBusy || OFFLINE || GUEST || remoteDev() || !P.track) return;
  qChkBusy = true;
  try {
    const todo = upcoming().slice(0, STANDALONE ? 10 : 5).filter(t => t?.id && !S.downloads?.[t.id] && !t.ep && !(Date.now() - (QCHK.get(t.id)?.at || 0) < (QCHK.get(t.id)?.st === 'ok' ? 30 : 10) * 60000));
    for (const t of todo) {
      if (OFFLINE || !P.track) break;
      const r = await api(`/api/playable/${t.id}`).catch(() => null);
      if (!r || !['ok', 'gone', 'filtered'].includes(r.state)) continue;   // réseau, YouTube qui limite, erreur passagère : on ne juge pas
      const st = r.state === 'ok' ? 'ok' : r.state, was = qBad(t.id);
      QCHK.set(t.id, { st, at: Date.now() });
      if (qDrag || qSwipe) (qDrag || qSwipe).late = true; else if (qBad(t.id) !== was) $$(`#rp-q .mini-row[data-id="${t.id}"]`).forEach(row => { const i = +row.dataset.q; row.outerHTML = miniRow(t, i); });
    }
  } finally { qChkBusy = false; }
}
function playFromQueue(i) {
  if (viaRemote('queue-play', { i })) return;
  const up = upcoming(), t = up[i]; if (!t) return;
  pushBack();
  if (t.sugg && i >= P.user.length) { const k = P.sugg.indexOf(t); if (k >= 0) { smartDrop(k); P.sugg = P.sugg.filter(x => x !== t); } P.cur = 'sugg'; return playTrack(t, { fade: Math.min(1.2, S.settings.crossfade) }); }
  if (i < P.user.length) { P.user.splice(i, 1); P.cur = 'user'; }
  else {
    const j = i - P.user.length;
    const idx = P.list.indexOf(t); const op = P.order.indexOf(idx);
    if (op >= 0) P.pos = op; else P.pos += j + 1;
    P.cur = 'list';
  }
  playTrack(t, { fade: Math.min(1.2, S.settings.crossfade) });
}
/** Déplace un son à venir. La file affichée (sons ajoutés, reste de la liste, suggestions) est recomposée telle quelle : ce qu'on voit est ce qui sera joué. */
function moveInQueue(from, to) {
  if (from === to) return;
  if (viaRemote('queue-move', { from, to })) { if (M?.up) { M.up.splice(to, 0, ...M.up.splice(from, 1)); refreshRightPanel(); } return; }
  const all = upcoming(); if (!all[from] || !(to >= 0 && to < all.length)) return;
  const rep = S.settings.repeat === 'all', smart = smartOn() && P.sugg?.length, g = smart ? [...smartGaps(P.sugg.length)] : [], R = [];
  let k = 0, n = g[0];
  for (const i of [...P.order.slice(P.pos + 1), ...(rep ? P.order.slice(0, P.pos) : [])].filter(i => P.list[i])) {
    if (smart) { while (n <= 0 && P.sugg[k]) { R.push({ s: P.sugg[k++] }); n = g[k] ?? 1e9; } n--; }
    R.push({ i });
  }
  const user = [...P.user], mine = from < user.length, x = mine ? { u: user.splice(from, 1)[0] } : R.splice(from - user.length, 1)[0], u = user.length;
  const add = t => ({ i: P.list.push({ ...t, sugg: undefined }) - 1 });
  if (mine ? to <= u : to < u) user.splice(to, 0, x.u || { ...(x.s || P.list[x.i]), sugg: undefined });
  else R.splice(to - u, 0, x.u ? add(x.u) : x);
  for (let z = R.length - 1; z >= 0 && R[z].s; z--) R[z] = add(R[z].s);                        // tout à la fin : une suggestion n'y serait pas jouée, elle devient un son de la file
  const l = R.filter(e => e.i != null).map(e => e.i);
  if (rep) { P.order = [P.order[P.pos], ...l]; P.pos = 0; } else P.order = [...P.order.slice(0, P.pos + 1), ...l];
  if (smart) {
    const sg = [], gaps = [], left = P.sugg.slice(k); let c = 0;
    for (const e of R) if (e.s) { sg.push(e.s); gaps.push(c); c = 0; } else c++;
    P.sugg = [...sg, ...left]; P.gaps = [...gaps, ...(left.length ? [c + Math.max(0, n), ...g.slice(k + 1)] : g.slice(k))];
  }
  P.user = user; P.hand = true;                                                                // ordre choisi à la main : l'appli ne le réarrange plus
  persistSession(); refreshRightPanel(); reportState(); if (window.AuraNative) nativePlan();
}
/** Retire un son à venir (croix, ou ligne glissée vers la gauche). « Annuler » le remet à sa place, même si la lecture a avancé entre-temps. */
let rmToast = null;                                                                            // un seul message à la fois : empilés, ils couvriraient la file
function removeFromQueue(i) {
  const said = back => { if (FORCE_LOCAL) return; rmToast?.(); rmToast = toast('Retiré de la file d\'attente', 'trash', null, back && { label: 'Annuler', fn: back }); };
  const s = $('#rp-body')?.scrollTop || 0, show = () => { refreshRightPanel(); if (rpTab === 'queue' && $('#rp-body')) $('#rp-body').scrollTop = s; };
  if (viaRemote('queue-remove', { i })) { if (M?.up) { M.up.splice(i, 1); show(); } return said(); }
  const up = upcoming(), t = up[i]; if (!t) return;
  const list = P.list, done = () => { persistSession(); show(); reportState(); if (window.AuraNative) nativePlan(); }; let back;
  if (i < P.user.length) {
    const nx = P.user[i + 1]; P.user.splice(i, 1);
    back = () => { const k = P.user.indexOf(nx); P.user.splice(k >= 0 ? k : P.user.length, 0, t); };
  } else if (t.sugg) {
    const k = P.sugg.indexOf(t); if (k < 0) return; const g = smartGaps(k + 2)[k];
    smartDrop(k); P.sugg = P.sugg.filter(x => x !== t);
    back = () => { if (!smartOn()) return P.user.push({ ...t, sugg: undefined }); const n = Math.min(k, P.sugg.length), w = Math.min(g, smartGaps(n + 1)[n]); P.gaps[n] -= w; P.gaps.splice(n, 0, w); P.sugg.splice(n, 0, t); };
  } else {
    const x = P.list.indexOf(t), op = P.order.indexOf(x); if (op < 0 || op === P.pos) return;
    const nx = P.order[op + 1], past = op < P.pos;                                           // « répéter la file » : la suite reprend au début de la liste
    P.order.splice(op, 1); if (past) P.pos--;
    back = () => { if (P.order.includes(x)) return; const n = P.order.indexOf(nx), at = n < 0 ? P.order.length : n; if (past && at <= P.pos) { P.order.splice(at, 0, x); P.pos++; } else P.order.splice(Math.max(at, P.pos + 1), 0, x); };
  }
  done(); said(() => { if (P.list === list) back(); else P.user.push({ ...t, sugg: undefined }); done(); });
}

/* ============================ ROUTEUR & VUES ============================ */
let route = { v: 'home' };
const hist = [], fwd = [];
function go(r, { push = true, replace = false } = {}) {
  if (OFFLINE && needsNet(r)) return offlineToast();
  if (push && !replace && JSON.stringify(r) !== JSON.stringify(route)) { hist.push(route); fwd.length = 0; }
  route = r;
  saveSpot(0);
  dgPage(r.v);
  const run = () => { render(); $('#view-wrap').scrollTo({ top: 0, behavior: 'instant' }); };
  if (document.startViewTransition && S.settings.effects && !S.settings.calm && !document.body.classList.contains('perf') && !replace) { const vt = document.startViewTransition(run); [vt.ready, vt.finished, vt.updateCallbackDone].forEach(p => p?.catch(() => { })); }
  else run();
  $('#btn-back').disabled = !hist.length; $('#btn-fwd').disabled = !fwd.length;
}
/* retour dans l'appli après être passé sur une autre : on revient exactement là où on était */
function saveSpot(y) {
  if (GUEST || !route) return;
  store.set('spot', { route, y: typeof y === 'number' ? y : $('#view-wrap')?.scrollTop || 0, np: $('#np')?.classList.contains('open') ? (npMode || 'cover') : null, at: Date.now() });
}
document.addEventListener('visibilitychange', () => { if (document.hidden) saveSpot(); });
window.addEventListener('pagehide', () => saveSpot());
function restoreSpot() {
  const sp = store.get('spot', null);
  if (!sp?.route || Date.now() - sp.at > 12 * 3600e3 || ['search'].includes(sp.route.v) && !sp.route.q) return false;
  go(sp.route, { replace: true });
  setTimeout(() => { $('#view-wrap').scrollTop = sp.y || 0; }, 400);
  setTimeout(() => { $('#view-wrap').scrollTop = sp.y || 0; }, 1500);     // les rangées chargées après coup
  if (sp.np && P.track) setTimeout(() => openNP(sp.np), 50);
  return true;
}
function back() { if (!hist.length) return; fwd.push(route); route = hist.pop(); go(route, { push: false }); }
function forward() { if (!fwd.length) return; hist.push(route); route = fwd.pop(); go(route, { push: false }); }
function rerender() {   // mise à jour sur place : pas d'animation d'apparition (sinon on croirait que la page se recharge)
  const y = $('#view-wrap').scrollTop; render(); $('#view-wrap').scrollTop = y;
  $$('#view .stagger').forEach(e => e.classList.remove('stagger'));
}

let renderToken = 0;
function render() {
  const tk = ++renderToken;
  const v = $('#view');
  $$('.nav-item, .tab-item').forEach(n => n.classList.toggle('active', n.dataset.nav === route.v || (route.v === 'collection' && n.dataset.nav === 'library' && route.kind !== 'mix') || (route.v === 'podcast' && n.dataset.nav === 'podcasts')));
  $$('.side-pl').forEach(e => e.classList.toggle('active', e.dataset.go === JSON.stringify(route)));
  if (!['collection', 'ytpl', 'settings'].includes(route.v)) Object.assign(FIND, { key: '', q: '' });
  if (FIND.bar) { FIND.bar = false; $('#search-input').value = route.v === 'search' ? route.q || '' : ''; } findBar('');      // on quitte une playlist : son filtre ne devient pas une recherche
  const views = { recap: viewRecap, home: viewHome, search: viewSearch, library: viewLibrary, collection: viewCollection, settings: viewSettings, artist: viewArtist, album: viewAlbum, ytpl: viewYtPlaylist, discog: viewDiscog, podcasts: viewPodcasts, podcast: viewPodcast, awards: viewAwards, taste: viewTaste, activity: viewActivity };
  (views[route.v] || viewHome)(v, () => tk === renderToken);
  if (route.v === 'home') homeFilter(v);
  syncPlayingMarks(); pkSync();
}

/* ---------- ACCUEIL ---------- */
function viewHome(v, alive) {
  const h = new Date().getHours();
  const hello = h < 5 ? 'Bonne nuit' : h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
  const sub = h < 5 ? 'Les nuits blanches méritent une bonne bande-son.' : h < 12 ? 'Un café, un son, et c\'est parti.' : h < 18 ? 'Garde le rythme jusqu\'au soir.' : 'Laisse retomber la pression.';
  const tiles = [];
  tiles.push({ cover: specialCover('liked'), t: 'Titres likés', route: { v: 'collection', kind: 'liked' } });
  plSorted().slice(0, 3).forEach(p => tiles.push({ cover: plCover(p), t: p.name, route: { v: 'collection', kind: 'playlist', id: p.id } }));
  MIXES.slice(0, 8 - tiles.length).forEach(m => tiles.push({ cover: mixCover(m).replace('<b>' + esc(m.name) + '</b>', ''), t: 'Mix ' + m.name, route: { v: 'collection', kind: 'mix', id: m.id }, c: m.c }));
  const recents = S.recents.slice(0, 14);
  const top = Object.entries(S.plays).sort((a, b) => b[1] - a[1]).map(([id]) => S.recents.find(r => r.id === id) || S.liked.find(r => r.id === id)).filter(Boolean).slice(0, 12);
  lists.recents = { tracks: recents, ctx: { key: 'recents', name: 'Écoutés récemment' } };
  lists.top = { tracks: top, ctx: { key: 'top', name: 'Ton top' } };
  v.innerHTML = `
    <div class="greet view-anim"><h1>${hello}, <em>${USER}</em></h1><p>${sub}</p></div>
    <div class="quick stagger">${tiles.map((x, i) => `<div class="tile" data-go='${esc(JSON.stringify(x.route))}' style="--i:${i};${x.c ? `--c:${x.c}` : ''}">${x.cover}<div class="t">${esc(x.t)}</div><button class="play-btn accent" data-act="playroute">${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button></div>`).join('')}</div>
    ${rxHomeHTML()}
    ${lbHomeHTML()}
    ${rdHomeHTML()}
    ${(() => { const dm = dailyMixes(); return dm.length ? `<section class="section"><div class="section-head"><h2>Tes mix du jour</h2><span class="more" style="cursor:default">Renouvelés chaque matin</span></div><div class="row-scroll stagger">${dm.map((m, i) => linkCard(dailyCover(m), m.name, m.artists.join(', ') + ' et plus', { v: 'collection', kind: 'daily', id: m.id }, i)).join('')}</div></section>` : ''; })()}
    ${wrBanner()}
    ${recapBanner()}
    ${(() => { const f = store.get('relFeed', []); return f.length ? `<section class="section"><div class="section-head"><h2>Nouveautés de tes artistes</h2></div><div class="row-scroll stagger">${f.slice(0, 16).map((a, i) => albumCard(a, i)).join('')}</div></section>` : ''; })()}
    ${recents.length ? `<section class="section"><div class="section-head"><h2>Écoutés récemment</h2><span class="more" data-go='{"v":"collection","kind":"history"}'>Tout afficher</span></div>
      <div class="row-scroll stagger">${recents.map((t, i) => trackCard(t, { key: 'recents', tracks: recents }, i)).join('')}</div></section>` : ''}
    ${S.recents[0] ? `<section class="section"><div class="section-head"><h2>Inspiré de <em style="font-family:'Instrument Serif';font-weight:400">${esc(S.recents[0].title)}</em></h2></div><div class="row-scroll stagger" id="home-radio">${skCards(6)}</div></section>` : ''}
    ${(() => { const cur = inProgress(); return cur.length ? `<section class="section"><div class="section-head"><h2>Reprendre l'écoute</h2><span class="more" data-nav="podcasts">Podcasts</span></div><div class="row-scroll stagger">${cur.map((t, i) => trackCard(t, { key: 'resume', tracks: cur }, i)).join('')}</div></section>` : ''; })()}
    ${S.podcasts.length ? `<section class="section"><div class="section-head"><h2>Tes podcasts</h2><span class="more" data-nav="podcasts">Tout afficher</span></div><div class="row-scroll stagger">${S.podcasts.map(podcastCard).join('')}</div></section>` : ''}
    ${S.follows.length ? `<section class="section"><div class="section-head"><h2>Tes artistes</h2><span class="more" data-nav="library">Tout afficher</span></div><div class="row-scroll stagger">${S.follows.map((a, i) => artistCard(a, i)).join('')}</div></section>` : ''}
    <section class="section"><div class="section-head"><h2>Tes mixes</h2><span class="more" data-nav="search">Parcourir</span></div>
      <div class="row-scroll stagger">${MIXES.map((m, i) => linkCard(mixCover(m), 'Mix ' + m.name, 'Une sélection fraîche, renouvelée à chaque écoute.', { v: 'collection', kind: 'mix', id: m.id }, i, `style="--i:${i};--c:${m.c}"`)).join('')}</div></section>
    <section class="section"><div class="section-head"><h2>Tendances du moment</h2></div><div class="row-scroll stagger" id="home-trend">${skCards(6)}</div></section>
    ${top.length >= 4 ? `<section class="section"><div class="section-head"><h2>Ton top</h2></div><div class="row-scroll stagger">${top.map((t, i) => trackCard(t, { key: 'top', tracks: top }, i)).join('')}</div></section>` : ''}
    <section class="section"><div class="section-head"><h2>Nouveautés rap FR</h2></div><div class="row-scroll stagger" id="home-new">${skCards(6)}</div></section>`;
  const fill = async (sel, key, name, p) => {
    try {
      const tr = (await p).slice(0, 16); if (!alive()) return;
      lists[key] = { tracks: tr, ctx: { key, name } }; warm(tr, 2);
      const el = $(sel); if (el) { el.innerHTML = tr.map((t, i) => trackCard(t, { key, tracks: tr }, i)).join(''); syncPlayingMarks(); }
    } catch { const el = $(sel); if (el) el.innerHTML = '<p style="color:var(--dim)">Impossible de charger cette section.</p>'; }
  };
  if (!GUEST) { rxHomeFill(v, alive); lbHomeFill(); }
  if (S.recents[0]) fill('#home-radio', 'home-radio', 'Radio · ' + S.recents[0].artist, radio(S.recents[0].id));
  fill('#home-trend', 'home-trend', 'Tendances', search('top hits 2026 clip officiel', 20));
  fill('#home-new', 'home-new', 'Nouveautés rap FR', search('nouveauté rap fr clip officiel 2026', 20));
}

/* ---------- RECHERCHE ---------- */
/* ---------- recherche hors connexion : dans les sons téléchargés sur cet appareil ---------- */
const fold = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function localSearch(q, n = 60) {
  const words = fold(q).split(' ').filter(Boolean); if (!words.length) return [];
  const out = [];
  for (const t of Object.values(S.downloads || {})) {
    if (!t?.id) continue;
    const title = fold(t.title), artist = fold(t.artist || t.channel), hay = title + ' ' + artist;
    if (!words.every(w => hay.includes(w))) continue;
    const full = words.join(' ');
    // titre exact > début du titre > artiste > le reste
    const score = (title === full ? 50 : 0) + (title.startsWith(full) ? 20 : 0) + (artist.startsWith(full) ? 15 : 0) + (title.includes(full) ? 10 : 0) + (artist.includes(full) ? 8 : 0) + (S.plays?.[t.id] || 0) * .2;
    out.push([score, t]);
  }
  return out.sort((a, b) => b[0] - a[0]).slice(0, n).map(x => x[1]);
}
const tasteOf = a => rxTaste(a);
/** Tes propres titres (likés, playlists, historique, téléchargés) qui correspondent à la recherche. */
function librarySearch(q, n = 8) {
  const words = fold(q).split(' ').filter(Boolean); if (!words.length) return [];
  const pool = libPool(); for (const t of Object.values(S.downloads || {})) if (t?.id && !pool.has(t.id)) pool.set(t.id, t);
  const out = [];
  for (const t of pool.values()) { const hay = fold(t.title) + ' ' + fold(t.artist || t.channel); if (words.every(w => hay.includes(w))) out.push(t); }
  return out.sort((a, b) => (S.plays?.[b.id] || 0) - (S.plays?.[a.id] || 0)).slice(0, n);
}
/** Reclasse les résultats : pertinence par rapport à la recherche + tes goûts, en gardant l'ordre du service comme base. */
function personalize(q, tracks) {
  const full = fold(q), words = full.split(' ').filter(Boolean);
  const mine = librarySearch(q), liked = new Set((S.liked || []).map(t => t.id));
  const seen = new Set(), all = [];
  [...mine.map(t => ({ ...t, _mine: true })), ...(tracks || [])].forEach(t => { if (t?.id && !seen.has(t.id)) { seen.add(t.id); all.push(t); } });
  const N = all.length;
  const score = (t, i) => {
    const title = fold(t.title), artist = fold(t.artist || t.channel), hay = title + ' ' + artist;
    let sc = (N - i) * .6;                                        // ordre d'origine (sert de départage)
    if (words.length && words.every(w => hay.includes(w))) sc += 8; // tous les mots trouvés
    if (title === full) sc += 12; else if (title.startsWith(full)) sc += 6;
    if (artist === full || fold(mainArtist(t.artist)) === full) sc += 10;
    sc += Math.min(18, Math.log2(1 + tasteOf(t.artist)) * 3);       // artistes que tu écoutes
    if (liked.has(t.id)) sc += 6;
    if (S.downloads?.[t.id]) sc += 3;
    sc += Math.min(10, (S.plays?.[t.id] || 0) * 1.5);
    if (t._mine) sc += 4;
    if (/\b(karaok|instrumental|cover|reaction|tuto)/i.test(t.title) && !/karaok|instrumental|cover/i.test(q)) sc -= 10;
    return sc;
  };
  return all.map((t, i) => [score(t, i), t]).sort((a, b) => b[0] - a[0]).map(x => { const t = x[1]; delete t._mine; return t; });
}
function drawLocalSearch(v, q, why) {
  const res = localSearch(q);
  const banner = `<div class="offline-banner">${icon('download')}<div><b>${why === 'offline' ? 'Hors connexion' : 'Recherche en ligne indisponible'}</b><small>Résultats parmi tes ${Object.keys(S.downloads || {}).length} sons téléchargés : ils se lisent sans Internet.</small></div></div>`;
  if (!res.length) { v.innerHTML = `<div style="height:84px"></div>${banner}<div class="empty-state"><div class="big-ic">${icon('search')}</div><h3>Aucun son téléchargé pour « ${esc(q)} »</h3><p>Hors connexion, seuls les sons téléchargés sur cet appareil sont disponibles.</p></div>`; return; }
  const ctx = { key: 'search', name: `Téléchargés · « ${q} »` };
  lists.search = { tracks: res, ctx };
  v.innerHTML = `<div style="height:84px"></div>${banner}
    <section class="section view-anim"><div class="section-head"><h2>Dans tes téléchargements</h2><span class="more">${res.length} titre${res.length > 1 ? 's' : ''}</span></div></section>
    <div class="tracks stagger">${tracksHead()}${trackRows(res, ctx)}</div>`;
  syncPlayingMarks();
}
function viewSearch(v, alive) {
  const q = (route.q || '').trim();
  if (!q) {
    v.innerHTML = `<div style="height:84px"></div>
      ${S.searches.length ? `<section class="section"><div class="section-head"><h2>Recherches récentes</h2><span class="more" id="clear-searches">Effacer</span></div><div class="chips" style="padding:0">${S.searches.map(s => `<button class="chip" data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div></section>` : ''}
      <section class="section"><div class="section-head"><h2>Parcourir tout</h2></div>
      <div class="grid stagger" style="grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:16px">${MIXES.map((m, i) => `<div class="cat" style="--c:${m.c};--i:${i}" data-go='${esc(JSON.stringify({ v: 'collection', kind: 'mix', id: m.id }))}'><h3>${esc(m.name)}</h3><span class="emoji">${m.emoji}</span></div>`).join('')}</div></section>`;
    $('#clear-searches', v)?.addEventListener('click', () => { S.searches = []; save('searches'); rerender(); });
    return;
  }
  if (OFFLINE) return drawLocalSearch(v, q, 'offline');
  v.innerHTML = `<div style="height:84px"></div><div class="search-top"><div class="sk" style="height:250px;border-radius:16px"></div><div>${skRows(4)}</div></div><section class="section"><div class="section-head"><h2>Titres</h2></div>${skRows(8)}</section>`;
  const exact = exactId(q);                                      // tag ou lien collé : on montre ce son-là, rien d'autre
  if (!exact) setTimeout(() => addScRow(v, q, alive), 50);
  Promise.all(exact ? [findTrack(exact).then(t => t ? [t] : []), null] : [search(q, 30), mapi(`/api/music/search?q=${encodeURIComponent(q)}`).catch(() => null)]).then(([res, all]) => {
    if (!alive()) return;
    if (all && (all.artists?.length || all.albums?.length || all.playlists?.length)) return drawSearchAll(v, q, res, all);
    return res;
  }).then(res => {
    if (!res) return;
    if (!alive()) return;
    res = [...res];
    res = personalize(q, res);
    if (!res.length) { v.innerHTML = `<div style="height:84px"></div><div class="empty-state"><div class="big-ic">${icon('search')}</div><h3>Aucun résultat pour « ${esc(q)} »</h3><p>Vérifie l'orthographe ou essaie d'autres mots-clés.</p></div>`; return; }
    const top = res[0], ctx = { key: 'search', name: `Recherche « ${q} »` };
    lists.search = { tracks: res, ctx }; warm(res, 5);
    v.innerHTML = `<div style="height:84px"></div>
      <div class="search-top view-anim">
        <div><div class="section-head"><h2>Meilleur résultat</h2></div>
          <div class="top-card" data-ctx="search" data-i="0" data-id="${top.id}">${coverHTML(top)}<h3>${esc(top.title)}</h3><div class="s">${esc(top.artist)}<b>Titre</b></div>
          <button class="play-btn accent lg" data-act="play">${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button></div></div>
        <div><div class="section-head"><h2>Titres</h2></div><div class="tracks stagger">${trackRows(res.slice(1, 5), { key: 'search-top', name: ctx.name }, { compact: true })}</div></div>
      </div>
      <section class="section"><div class="section-head"><h2>Tous les résultats</h2></div></section>
      <div class="tracks stagger">${tracksHead()}${trackRows(res, ctx)}</div>`;
    lists['search-top'] = { tracks: res.slice(1, 5), ctx: { key: 'search-top', name: ctx.name } };
    getColors(top).then(c => { const tc = $('.top-card', v); if (c && tc) tc.style.setProperty('--c', c.accent); });
    syncPlayingMarks();
  }).catch(() => { if (alive()) drawLocalSearch(v, q, OFFLINE ? 'offline' : 'failed'); });   // pas de réseau : on cherche dans les téléchargements
}
function rememberSearch(q) {
  q = q.trim(); if (q.length < 2) return;
  S.searches = [q, ...S.searches.filter(s => s.toLowerCase() !== q.toLowerCase())].slice(0, 10); save('searches');
}

/* ---------- BIBLIOTHÈQUE ---------- */
function viewLibrary(v) {
  const dls = Object.values(S.downloads), own = dls.filter(isOwn).length;
  const has = { pl: 1, al: S.albums.length, ar: S.follows.length, po: S.podcasts.length }; if (libKind && !has[libKind]) libKind = '';
  const of = (k, l) => !libKind || libKind === k ? l : [], pls = plSorted();
  const cards = [...of('pl', [
    linkCard(specialCover('liked'), 'Titres likés', `${S.liked.length} titre${S.liked.length > 1 ? 's' : ''}`, { v: 'collection', kind: 'liked' }, 0),
    linkCard(specialCover('downloads'), 'Téléchargés', STANDALONE ? `${dls.length} MP3 sur ton téléphone` : `${dls.length} MP3 sur ton PC`, { v: 'collection', kind: 'downloads' }, 1),
    ...(own ? [linkCard(specialCover('own'), 'Mes fichiers', `${own} son${own > 1 ? 's' : ''} importé${own > 1 ? 's' : ''}`, { v: 'collection', kind: 'own' }, 2)] : []),
    linkCard(specialCover('history'), 'Historique', `${S.recents.length} écoutes récentes`, { v: 'collection', kind: 'history' }, 2),
    ...pls.map((p, i) => linkCard(plCover(p), p.name, `${p.pin ? '📌 ' : ''}Playlist · ${p.tracks.length} titre${p.tracks.length > 1 ? 's' : ''}`, { v: 'collection', kind: 'playlist', id: p.id }, i + 3)),
    ]),
    ...of('al', S.albums.map((a, i) => albumCard(a, i + 3))),
    ...of('ar', S.follows.map((a, i) => artistCard(a, i + 3))),
    ...of('po', S.podcasts.map((a, i) => podcastCard(a, i + 3))),
  ];
  const inbox = S.inbox || [];
  const inboxHTML = inbox.length ? `<section class="section"><div class="section-head"><h2>Reçus <span class="count-pill">${inbox.length}</span></h2></div><div class="inbox stagger">${inbox.map((it, i) => {
    const x = it.item || {}, th = x.thumb || x.tracks?.[0]?.thumb, title = x.title || x.name || '';
    const what = { track: x.ep ? 'Épisode' : 'Titre', playlist: `Playlist · ${(x.tracks || []).length} titres`, album: x.type || 'Album', artist: 'Artiste', podcast: 'Podcast' }[it.kind];
    return `<div class="inbox-it" style="--i:${i}">${th ? sqCover(th, it.kind === 'artist' ? 'round' : '') : `<div class="cover empty">${icon('music')}</div>`}<div class="ib-txt"><b>${esc(title)}</b><span>${esc(what)} · de ${esc(it.emoji || '')} ${esc(it.from)}</span>${it.note ? `<em>« ${esc(it.note)} »</em>` : ''}</div>
      <button class="icon-btn" data-ib="open" data-k="${it.id}" data-tip="Écouter / voir">${icon('play')}</button><button class="btn small" data-ib="keep" data-k="${it.id}">${it.kind === 'playlist' ? 'Ajouter' : it.kind === 'artist' ? 'Suivre' : 'Garder'}</button><button class="icon-btn sm" data-ib="drop" data-k="${it.id}" data-tip="Retirer">${icon('close')}</button></div>`;
  }).join('')}</div></section>` : '';
  v.innerHTML = `<div class="lib-tabs view-anim"><h1>Ta bibliothèque</h1><button class="btn" id="lib-new">${icon('plus')}Nouvelle playlist</button><button class="btn" id="lib-tr">${icon('share')}Transférer</button><button class="btn" data-nav="activity">${icon('activity')}Activité</button>${GUEST ? '' : `<button class="btn" id="lib-own">${icon('folder')}Importer mes fichiers</button><button class="btn" id="lib-blend">${icon('users')}Blend</button>`}</div>${libChips(has)}${libKind ? '' : inboxHTML}
    <section class="section"><div class="grid stagger">${cards.join('')}</div></section>
    ${!S.playlists.length ? `<div class="empty-state" style="padding-top:30px"><p>Crée ta première playlist, ou glisse un titre sur la barre de gauche ✨</p></div>` : ''}`;
  $$('[data-lk]', v).forEach(b => b.onclick = () => { libKind = b.dataset.lk; rerender(); });
  acTick(); $('#lib-new', v).onclick = () => newPlaylistModal(); $('#lib-tr', v).onclick = () => transferModal(); $('#lib-blend', v)?.addEventListener('click', openBlend); $('#lib-own', v)?.addEventListener('click', ownPick);
  $$('[data-ib]', v).forEach(b => b.onclick = () => { const it = S.inbox.find(x => x.id === b.dataset.k); if (!it) return; ({ open: inboxOpen, keep: inboxKeep, drop: inboxDrop })[b.dataset.ib](it); });
}

/* ---------- COLLECTIONS (playlist, likés, mix, téléchargés, historique) ---------- */
function collectionData(r) {
  if (r.kind === 'liked') return { title: 'Titres likés', eyebrow: 'Playlist', cover: specialCover('liked', 'xl'), tracks: S.liked, color: { accent: '#8b5cf6', deep: '#2e1065' } };
  if (r.kind === 'downloads') return { title: 'Téléchargés', eyebrow: STANDALONE ? 'Sur ton téléphone · écoute hors connexion' : 'Sur ton PC · dossier Musique', cover: specialCover('downloads', 'xl'), tracks: Object.values(S.downloads).sort((a, b) => b.at - a.at), color: { accent: '#10b981', deep: '#052e16' } };
  if (r.kind === 'own') return { title: 'Mes fichiers', eyebrow: 'Tes sons importés', cover: specialCover('own', 'xl'), tracks: Object.values(S.downloads).filter(isOwn).sort((a, b) => b.at - a.at), color: { accent: '#38bdf8', deep: '#082f49' } };
  if (r.kind === 'history') return { title: 'Historique', eyebrow: 'Tes écoutes récentes', cover: specialCover('history', 'xl'), tracks: S.recents, color: { accent: '#f97316', deep: '#431407' } };
  if (r.kind === 'playlist') { const p = S.playlists.find(x => x.id === r.id); if (!p) return null; return { title: p.name, eyebrow: 'Playlist', cover: plCover(p, 'xl'), tracks: p.tracks, pl: p }; }
  if (r.kind === 'daily') { const m = dailyMixes().find(x => x.id === r.id); if (!m) return null; return { title: m.name, eyebrow: 'Mix du jour · ' + m.artists.join(', '), cover: dailyCover(m, 'xl'), load: () => dailyTracks(m), color: { accent: m.c, deep: `color-mix(in srgb, ${m.c} 30%, #000)` } }; }
  if (r.kind === 'mix') { const m = MIXES.find(x => x.id === r.id); if (!m) return null; return { title: 'Mix ' + m.name, eyebrow: 'Mix Nightloop', cover: mixCover(m, 'xl'), mix: m, color: { accent: m.c, deep: `color-mix(in srgb, ${m.c} 30%, #000)` } }; }
}
function viewCollection(v, alive) {
  const d = collectionData(route); if (!d) return go({ v: 'home' }, { replace: true });
  const key = 'col-' + (route.id || route.kind), rkey = JSON.stringify(route);
  const total = ts => ts.reduce((a, t) => a + (t.duration || 0), 0);
  const withAd = ['liked', 'playlist', 'downloads', 'own'].includes(route.kind);      // colonne « Ajouté le »
  const draw = tracks => {
    const ctx = { key, name: d.title };
    lists[key] = { tracks, ctx }; warm(tracks, 4);
    v.innerHTML = `
      <div class="hero view-anim" id="col-hero">${d.cover}<div class="hero-txt"><div class="eyebrow">${esc(d.eyebrow)}</div>
        <h1 class="${d.title.length > 34 ? 'xlong' : d.title.length > 16 ? 'long' : ''}">${esc(d.title)}</h1>
        <p>${d.pl?.offline ? `<span class="offline-tag">${icon('downloaded')}Hors ligne auto</span>` : ''}<b>${USER}</b> · ${tracks.length} titre${tracks.length > 1 ? 's' : ''}${tracks.length ? `, ${Math.round(total(tracks) / 60)} min` : ''}</p></div></div>
      <div class="actions-row">
        <button class="play-btn accent xl" id="hero-play" data-route='${esc(rkey)}'>${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button>
        <button class="icon-btn lg ${S.settings.shuffle ? 'on' : ''}" id="col-shuffle" data-tip="Lecture aléatoire">${icon('shuffle')}</button>
        <button class="icon-btn lg" id="col-dl" data-tip="Tout télécharger">${icon('download')}</button>
        ${route.kind === 'own' ? `<button class="icon-btn lg" id="col-own" data-tip="Importer des fichiers">${icon('plus')}</button>` : ''}
        ${d.mix ? `<button class="icon-btn lg" id="col-refresh" data-tip="Nouvelle sélection">${icon('sparkle')}</button>` : ''}
        ${d.pl ? `<button class="icon-btn lg" id="col-more" data-tip="Plus d'options">${icon('more')}</button>` : ''}
      </div>
      ${colToolsHTML(tracks.length, key)}
      ${tracks.length ? `<div class="tracks stagger ${withAd ? 'dated' : ''}">${tracksHead(withAd)}<div id="col-rows">${trackRows(tracks, ctx, { playlist: d.pl?.id, added: withAd })}</div></div>`
        : `<div class="empty-state"><div class="big-ic">${icon(route.kind === 'liked' ? 'heart' : 'music')}</div><h3>${route.kind === 'liked' ? 'Les titres que tu aimes apparaîtront ici' : route.kind === 'downloads' ? 'Aucun téléchargement pour l\'instant' : 'C\'est un peu vide ici'}</h3>
           <p>${route.kind === 'playlist' ? 'Fais un clic droit sur un titre → « Ajouter à la playlist », ou glisse-le sur la barre de gauche.' : 'Appuie sur le cœur ou la flèche à côté d\'un titre.'}</p><button class="btn solid" data-nav="search">${icon('search')}Trouver des titres</button></div>`}`;
    const hero = $('#col-hero', v);
    const setHero = c => { if (!c) return; hero.style.setProperty('--accent', c.accent); hero.style.setProperty('--deep', c.deep); };
    if (d.color) setHero(d.color); else if (tracks[0]) getColors(tracks[0]).then(setHero);
    $('#hero-play', v).onclick = () => {
      if (P.ctxRoute && JSON.stringify(P.ctxRoute) === rkey && P.track) return togglePlay();
      playList(lists[key]?.tracks?.length ? lists[key].tracks : tracks, S.settings.shuffle ? -1 : 0, d.title, route);      // l'ordre et le filtre affichés
    };
    colTools(v, tracks, ctx, { playlist: d.pl?.id, added: withAd });
    $('#col-shuffle', v).onclick = e => { toggleShuffle(); e.currentTarget.classList.toggle('on', S.settings.shuffle); };
    $('#col-dl', v).onclick = () => downloadAll(tracks);
    $('#col-own', v)?.addEventListener('click', ownPick);
    $('#col-refresh', v)?.addEventListener('click', () => { memo.delete(d.mix.q + '|40'); d.mix.seed = (d.mix.seed || 0) + 1; rerender(); });
    $('#col-more', v)?.addEventListener('click', e => openMenu(e, [
      { ic: 'check', t: d.pl.pin ? 'Désépingler' : 'Épingler en haut', fn: () => togglePin(d.pl) },
      { ic: 'gear', t: 'Renommer', fn: () => renamePlaylist(d.pl) },
      { ic: 'radio', t: 'Lancer une radio', fn: () => tracks[0] && startRadio(tracks[0]) },
      { ic: 'share', t: 'Envoyer à un ami (autre PC ou téléphone)', fn: () => transferModal(d.pl.id) },
      { ic: 'users', t: 'Envoyer à un profil…', fn: () => shareTo('playlist', { name: d.pl.name, tracks: d.pl.tracks.map(slim) }) },
      { ic: d.pl.offline ? 'downloaded' : 'download', t: d.pl.offline ? 'Ne plus garder hors ligne' : 'Toujours dispo hors ligne (téléphone)', fn: () => { d.pl.offline = !d.pl.offline; save('playlists'); toast(d.pl.offline ? 'Les nouveaux titres se téléchargeront tout seuls sur ton téléphone, en Wi-Fi' : 'Hors ligne automatique désactivé', d.pl.offline ? 'downloaded' : 'close'); syncOffline(true); rerender(); } },
      ...(!STANDALONE && !IS_LAN ? [{ ic: 'phone', t: 'Envoyer sur le téléphone (câble USB)', fn: () => usbSend(d.pl.tracks, d.pl.name) }] : []),
      { ic: 'trash', t: 'Supprimer la playlist', fn: () => deletePlaylist(d.pl) },
    ]));
    syncPlayingMarks();
  };
  if (d.mix) {
    v.innerHTML = `<div class="hero">${d.cover}<div class="hero-txt"><div class="eyebrow">Mix Nightloop</div><h1>${esc(d.title)}</h1><p>Préparation de ta sélection…</p></div></div><div class="tracks">${skRows(10)}</div>`;
    const variants = ['', ' 2026', ' best of', ' playlist', ' hits'];
    search(d.mix.q + variants[(d.mix.seed || 0) % variants.length], 40).then(ts => alive() && draw(ts)).catch(() => alive() && draw([]));
  } else if (d.load) {
    v.innerHTML = `<div class="hero">${d.cover}<div class="hero-txt"><div class="eyebrow">${esc(d.eyebrow)}</div><h1>${esc(d.title)}</h1><p>Préparation de ta sélection…</p></div></div><div class="tracks">${skRows(10)}</div>`;
    d.load().then(ts => alive() && draw(ts)).catch(() => alive() && draw([]));
  } else draw(d.tracks);
}

/* ---------- CATALOGUE : artistes, albums, playlists ---------- */
function mapi(path) {
  if (!memo.has(path)) memo.set(path, api(path).catch(e => { memo.delete(path); throw e; }));
  return memo.get(path);
}
const sqCover = (u, cls = '') => u ? `<div class="cover sq ${cls}"><img src="${esc(u)}" alt="" loading="lazy" decoding="async"></div>` : `<div class="cover empty ${cls}">${icon('music')}</div>`;
const playBtn = (act = 'playroute') => `<button class="play-btn accent" data-act="${act}">${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button>`;
function artistCard(a, i) {
  return `<div class="card artist-card" data-go='${esc(JSON.stringify({ v: 'artist', id: a.id }))}' style="--i:${i}"><div class="cover-box">${sqCover(a.thumb, 'round')}${playBtn()}</div><div class="t">${esc(a.name)}</div><div class="s">Artiste${a.subs ? ' · ' + esc(a.subs) : ''}</div></div>`;
}
function albumCard(a, i) {
  return linkCard(sqCover(a.thumb), a.title, `${a.type || 'Album'}${a.year ? ' · ' + a.year : ''}${a.artist ? ' · ' + a.artist : ''}`, { v: 'album', id: a.id }, i);
}
function ytplCard(p, i) {
  return linkCard(sqCover(p.thumb), p.title, `Playlist${p.author ? ' · ' + p.author : ''}`, { v: 'ytpl', id: p.id }, i);
}
const isFollowed = id => S.follows.some(a => a.id === id);
function toggleFollow(a, btn) {
  if (isFollowed(a.id)) { S.follows = S.follows.filter(x => x.id !== a.id); toast(`Tu ne suis plus ${a.name}`, 'users'); }
  else { S.follows.unshift({ id: a.id, name: a.name, thumb: a.thumb }); toast(`Tu suis ${a.name} ✨`, 'users'); if (btn) burst(btn); }
  save('follows'); renderSidebar();
  if (btn) { btn.classList.toggle('on', isFollowed(a.id)); btn.textContent = isFollowed(a.id) ? 'Abonné' : 'Suivre'; }
}
const isSavedAlbum = id => S.albums.some(a => a.id === id);
function toggleSaveAlbum(a, btn) {
  if (isSavedAlbum(a.id)) { S.albums = S.albums.filter(x => x.id !== a.id); toast('Retiré de ta bibliothèque', 'library'); }
  else { S.albums.unshift({ id: a.id, title: a.title, artist: a.artist, artistId: a.artistId, thumb: a.thumb, year: a.year, type: a.type }); toast('Ajouté à ta bibliothèque', 'heart-f'); if (btn) burst(btn); }
  save('albums'); renderSidebar();
  if (btn) { const on = isSavedAlbum(a.id); btn.classList.toggle('liked', on); btn.querySelector('use').setAttribute('href', on ? '#i-heart-f' : '#i-heart'); }
}
function heroColor(el, thumb, id) { getColors({ id: 'c-' + id, thumb, sq: true }).then(c => { if (c && el) { el.style.setProperty('--accent', c.accent); el.style.setProperty('--deep', c.deep); } }); }
const errBox = msg => `<div style="height:84px"></div><div class="empty-state"><div class="big-ic">${icon('close')}</div><h3>${msg}</h3><p>Vérifie ta connexion Internet, puis réessaie.</p></div>`;
const row = (title, inner, more = '') => inner ? `<section class="section"><div class="section-head"><h2>${title}</h2>${more}</div><div class="row-scroll stagger">${inner}</div></section>` : '';

function drawSearchAll(v, q, songs, all) {
  const ctx = { key: 'search', name: `Recherche « ${q} »` };
  const tracks = personalize(q, (all.songs?.length ? all.songs : songs) || []);
  // artistes : ceux que tu écoutes d'abord, et celui qui correspond exactement à la recherche
  const fq = fold(q);
  all.artists = [...(all.artists || [])].map((a, i) => [(fold(a.name) === fq ? 50 : 0) + Math.log2(1 + tasteOf(a.name)) * 4 + (all.artists.length - i) * .5, a]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
  const exactArtist = all.artists.find(a => fold(a.name) === fq);
  if (exactArtist && all.top?.kind !== 'artist') all.top = { kind: 'artist', item: exactArtist };
  else if (all.top?.kind === 'song' && tracks[0] && tracks[0].id !== all.top.item.id) all.top = { kind: 'song', item: tracks[0] };
  lists.search = { tracks, ctx }; warm(tracks, 4);
  lists['search-top'] = { tracks: tracks.slice(0, 4), ctx: { key: 'search-top', name: ctx.name } };
  const top = all.top || (all.artists[0] ? { kind: 'artist', item: all.artists[0] } : tracks[0] ? { kind: 'song', item: tracks[0] } : null);
  let topHTML = '';
  if (top?.kind === 'artist') topHTML = `<div class="top-card" data-go='${esc(JSON.stringify({ v: 'artist', id: top.item.id }))}'>${sqCover(top.item.thumb, 'round')}<h3>${esc(top.item.name)}</h3><div class="s">${esc(top.item.subs || '')}<b>Artiste</b></div><button class="play-btn accent lg" data-act="playroute">${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button></div>`;
  else if (top?.kind === 'podcast') topHTML = `<div class="top-card" data-go='${esc(JSON.stringify({ v: 'podcast', id: top.item.id }))}'>${sqCover(top.item.thumb)}<h3>${esc(top.item.title)}</h3><div class="s">${esc(top.item.author || '')}<b>Podcast</b></div><button class="play-btn accent lg" data-act="playroute">${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button></div>`;
  else if (top?.kind === 'album') topHTML = `<div class="top-card" data-go='${esc(JSON.stringify({ v: 'album', id: top.item.id }))}'>${sqCover(top.item.thumb)}<h3>${esc(top.item.title)}</h3><div class="s">${esc(top.item.artist)}<b>${esc(top.item.type || 'Album')}</b></div><button class="play-btn accent lg" data-act="playroute">${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button></div>`;
  else if (top?.item) { const t = top.item; lists['search-best'] = { tracks: [t], ctx }; topHTML = `<div class="top-card" data-ctx="search-best" data-i="0" data-id="${t.id}">${coverHTML(t)}<h3>${esc(t.title)}</h3><div class="s">${artLink(t)}<b>Titre</b></div>${playBtn('play')}</div>`; }
  v.innerHTML = `<div style="height:84px"></div>
    <div class="search-top view-anim">
      <div><div class="section-head"><h2>Meilleur résultat</h2></div>${topHTML}</div>
      <div><div class="section-head"><h2>Titres</h2></div><div class="tracks stagger">${trackRows(tracks.slice(0, 4), { key: 'search-top', name: ctx.name }, { compact: true })}</div></div>
    </div>
    ${row('Artistes', all.artists.map(artistCard).join(''))}
    ${row('Albums et singles', all.albums.map(albumCard).join(''))}
    ${row('Playlists', all.playlists.map(ytplCard).join(''))}
    ${row('Podcasts', (all.podcasts || []).map(podcastCard).join(''))}
    ${all.episodes?.length ? `<section class="section"><div class="section-head"><h2>Épisodes</h2></div><div class="ep-list stagger">${epRows(all.episodes.slice(0, 4), { key: 'search-ep', name: 'Épisodes' })}</div></section>` : ''}
    ${all.videos?.length ? row('Autres versions', all.videos.map((t, i) => trackCard(t, { key: 'search-vid', tracks: all.videos }, i)).join('')) : ''}
    ${tracks.length > 4 ? `<section class="section"><div class="section-head"><h2>Tous les titres</h2></div></section><div class="tracks stagger">${tracksHead()}${trackRows(tracks, ctx)}</div>` : ''}`;
  if (all.videos?.length) lists['search-vid'] = { tracks: all.videos, ctx: { key: 'search-vid', name: ctx.name } };
  const tc = $('.top-card', v), th = top?.kind === 'song' ? top.item : top ? { id: 'top-' + (top.item.id), thumb: top.item.thumb, sq: true } : null;
  if (tc && th) getColors(th).then(c => c && tc.style.setProperty('--c', c.accent));
  syncPlayingMarks();
}

function viewArtist(v, alive) {
  const id = route.id, rkey = JSON.stringify(route);
  v.innerHTML = `<div class="artist-hero sk-hero"><div class="artist-hero-txt"><div class="sk" style="width:340px;height:60px"></div></div></div><div class="tracks">${skRows(5)}</div>`;
  mapi(`/api/music/artist/${id}`).then(a => {
    if (!alive()) return;
    const key = 'artist-' + id; lists[key] = { tracks: a.top, ctx: { key, name: a.name } }; warm(a.top, 3);
    lists[key + '-v'] = { tracks: a.videos, ctx: { key: key + '-v', name: a.name } };
    const more = kind => `<span class="more" data-go='${esc(JSON.stringify({ v: 'discog', id, kind }))}'>Tout afficher</span>`;
    v.innerHTML = `
      <div class="artist-hero view-anim" id="artist-hero">${a.banner ? `<img class="artist-bg" src="${esc(a.banner)}" alt="">` : ''}<div class="artist-shade"></div>
        <div class="artist-hero-txt"><div class="eyebrow">${icon('sparkle')} Artiste</div><h1 class="${a.name.length > 18 ? 'long' : ''}">${esc(a.name)}</h1>
        <p>${[a.listeners && esc(a.listeners), a.subs && `${esc(a.subs)} abonnés`].filter(Boolean).join(' · ')}</p></div></div>
      <div class="actions-row">
        <button class="play-btn accent xl" id="hero-play" data-route='${esc(rkey)}'>${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button>
        <button class="icon-btn lg" id="ar-shuffle" data-tip="Lecture aléatoire">${icon('shuffle')}</button>
        <button class="btn follow-btn ${isFollowed(id) ? 'on' : ''}" id="ar-follow">${isFollowed(id) ? 'Abonné' : 'Suivre'}</button>
        <button class="icon-btn lg" id="ar-radio" data-tip="Radio de l'artiste">${icon('radio')}</button>
        <button class="icon-btn lg" id="ar-share" data-tip="Envoyer à…">${icon('users')}</button><button class="icon-btn lg" id="ar-link" data-tip="Partager le lien">${icon('share')}</button>
      </div>
      ${a.top.length ? `<section class="section"><div class="section-head"><h2>Populaires</h2>${a.songsId ? `<span class="more" data-ytpl="${esc(a.songsId.replace(/^VL/, ''))}">Tous les titres</span>` : ''}</div></section><div class="tracks stagger">${trackRows(a.top, { key, name: a.name })}</div>` : ''}
      ${row('Albums', a.albums.map(albumCard).join(''), a.albumsParams ? more('albums') : '')}
      ${row('Singles et EP', a.singles.map(albumCard).join(''), a.singlesParams ? more('singles') : '')}
      ${row('Lives et autres versions', a.videos.map((t, i) => trackCard(t, { key: key + '-v', tracks: a.videos }, i)).join(''))}
      ${row('Playlists', a.playlists.map(ytplCard).join(''))}
      ${row('Les fans aiment aussi', a.related.map(artistCard).join(''))}
      ${a.description ? `<section class="section"><div class="section-head"><h2>À propos</h2></div><div class="about-card">${a.banner ? `<img src="${esc(a.banner)}" alt="">` : ''}<div><b>${esc(a.listeners || a.subs || '')}</b><p>${esc(a.description)}</p></div></div></section>` : ''}`;
    heroColor($('#artist-hero', v), a.thumb, id);
    $('#hero-play', v).onclick = () => { if (P.ctxRoute && JSON.stringify(P.ctxRoute) === rkey && P.track) return togglePlay(); playList(a.top, 0, a.name, route); };
    $('#ar-shuffle', v).onclick = () => { const pool = [...a.top, ...a.videos]; playList(pool, Math.floor(Math.random() * pool.length), a.name, route); };
    $('#ar-follow', v).onclick = e => toggleFollow(a, e.currentTarget);
    $('#ar-radio', v).onclick = () => a.top[0] && startRadio(a.top[0]);
    $('#ar-share', v).onclick = () => shareTo('artist', { id, name: a.name, thumb: a.thumb });
    $('#ar-link', v).onclick = () => shareLink('artist', { id, name: a.name, thumb: a.thumb });
    syncPlayingMarks();
  }).catch(() => alive() && (v.innerHTML = errBox('Impossible de charger cet artiste')));
}

function viewDiscog(v, alive) {
  v.innerHTML = `<div style="height:84px"></div><section class="section"><div class="grid">${skCards(10)}</div></section>`;
  Promise.all([mapi(`/api/music/artist/${route.id}`), mapi(`/api/music/artist/${route.id}/${route.kind}`)]).then(([a, items]) => {
    if (!alive()) return;
    v.innerHTML = `<div class="lib-tabs view-anim"><h1>${route.kind === 'albums' ? 'Albums' : 'Singles et EP'} · <span class="lnk" data-artist="${esc(a.id)}">${esc(a.name)}</span></h1></div>
      <section class="section"><div class="grid stagger">${items.map(albumCard).join('')}</div></section>`;
    syncPlayingMarks();
  }).catch(() => alive() && (v.innerHTML = errBox('Impossible de charger la discographie')));
}

function viewAlbum(v, alive) { drawRemoteCollection(v, alive, 'album'); }
function viewYtPlaylist(v, alive) { drawRemoteCollection(v, alive, 'ytpl'); }
function drawRemoteCollection(v, alive, kind) {
  const id = route.id, rkey = JSON.stringify(route);
  v.innerHTML = `<div class="hero"><div class="cover xl sk"></div><div class="hero-txt"><div class="sk" style="width:300px;height:56px"></div></div></div><div class="tracks">${skRows(8)}</div>`;
  mapi(kind === 'album' ? `/api/music/album/${id}` : `/api/music/playlist/${id}`).then(d => {
    if (!alive()) return;
    const tracks = d.tracks || [], key = kind + '-' + id;
    lists[key] = { tracks, ctx: { key, name: d.title } }; warm(tracks, 3);
    const total = Math.round(tracks.reduce((x, t) => x + (t.duration || 0), 0) / 60);
    const by = kind === 'album' ? (d.artistId ? `<span class="lnk" data-artist="${esc(d.artistId)}"><b>${esc(d.artist)}</b></span>` : `<b>${esc(d.artist)}</b>`) : `<b>${esc(d.author || 'YouTube Music')}</b>`;
    v.innerHTML = `
      <div class="hero view-anim" id="col-hero">${sqCover(d.thumb, 'xl')}<div class="hero-txt"><div class="eyebrow">${kind === 'album' ? esc(d.type || 'Album') : 'Playlist'}</div>
        <h1 class="${d.title.length > 34 ? 'xlong' : d.title.length > 16 ? 'long' : ''}">${esc(d.title)}</h1>
        <p>${by}${d.year ? ' · ' + esc(d.year) : ''} · ${tracks.length} titre${tracks.length > 1 ? 's' : ''}${total ? `, ${total} min` : ''}</p></div></div>
      <div class="actions-row">
        <button class="play-btn accent xl" id="hero-play" data-route='${esc(rkey)}'>${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button>
        <button class="icon-btn lg ${S.settings.shuffle ? 'on' : ''}" id="col-shuffle" data-tip="Lecture aléatoire">${icon('shuffle')}</button>
        ${kind === 'album' ? `<button class="icon-btn lg like-btn ${isSavedAlbum(id) ? 'liked' : ''}" id="al-save" data-tip="Enregistrer dans ta bibliothèque">${icon(isSavedAlbum(id) ? 'heart-f' : 'heart')}</button>` : `<button class="icon-btn lg" id="pl-copy" data-tip="Copier dans mes playlists">${icon('plus')}</button>`}
        <button class="icon-btn lg" id="col-dl" data-tip="Tout télécharger">${icon('download')}</button>
        <button class="icon-btn lg" id="col-share" data-tip="Envoyer à…">${icon('users')}</button>${kind === 'album' ? `<button class="icon-btn lg" id="col-link" data-tip="Partager le lien">${icon('share')}</button>` : ''}
      </div>
      ${d.description ? `<p class="col-desc">${esc(d.description)}</p>` : ''}
      ${kind === 'album' ? '' : colToolsHTML(tracks.length, key)}
      <div class="tracks stagger">${tracksHead()}<div id="col-rows">${trackRows(tracks, { key, name: d.title })}</div></div>`;
    heroColor($('#col-hero', v), d.thumb, id); if (kind !== 'album') colTools(v, tracks, { key, name: d.title });
    $('#hero-play', v).onclick = () => { if (P.ctxRoute && JSON.stringify(P.ctxRoute) === rkey && P.track) return togglePlay(); playList(tracks, S.settings.shuffle ? -1 : 0, d.title, route); };
    $('#col-shuffle', v).onclick = e => { toggleShuffle(); e.currentTarget.classList.toggle('on', S.settings.shuffle); };
    $('#al-save', v)?.addEventListener('click', e => toggleSaveAlbum({ ...d, id }, e.currentTarget));
    $('#pl-copy', v)?.addEventListener('click', () => { const pl = createPlaylist(d.title, tracks); toast(`Playlist « ${pl.name} » créée`, 'plus'); });
    $('#col-dl', v).onclick = () => downloadAll(tracks);
    $('#col-link', v)?.addEventListener('click', () => shareLink('album', { id, title: d.title, artist: d.artist, thumb: d.thumb }));
    $('#col-share', v).onclick = () => kind === 'album' ? shareTo('album', { id, title: d.title, artist: d.artist, artistId: d.artistId, thumb: d.thumb, year: d.year, type: d.type }) : shareTo('playlist', { name: d.title, tracks: tracks.map(slim) });
    syncPlayingMarks();
  }).catch(() => alive() && (v.innerHTML = errBox(kind === 'album' ? 'Impossible de charger cet album' : 'Impossible de charger cette playlist')));
}

/* ---------- PODCASTS ---------- */
const POD_CATS = [['À la une', 'podcast français'], ['Histoire', 'podcast histoire'], ['Faits divers', 'podcast faits divers crime'], ['Actu', 'podcast actualité'],
  ['Humour', 'podcast humour'], ['Rap & culture', 'podcast rap culture'], ['Sport', 'podcast sport foot'], ['Tech', 'podcast tech'], ['Bien-être', 'podcast développement personnel'], ['Sciences', 'podcast science']];
function podcastCard(p, i) { return linkCard(sqCover(p.thumb), p.title, `Podcast${p.author ? ' · ' + p.author : ''}`, { v: 'podcast', id: p.id }, i); }
const isSubbed = id => S.podcasts.some(p => p.id === id);
function toggleSub(p, btn) {
  if (isSubbed(p.id)) { S.podcasts = S.podcasts.filter(x => x.id !== p.id); toast('Désabonné', 'radio'); }
  else { S.podcasts.unshift({ id: p.id, title: p.title, author: p.author, thumb: p.thumb }); toast(`Abonné à « ${p.title} » ✨`, 'radio'); if (btn) burst(btn); }
  save('podcasts'); renderSidebar();
  if (btn) { btn.classList.toggle('on', isSubbed(p.id)); btn.textContent = isSubbed(p.id) ? 'Abonné' : 'S\'abonner'; }
}
function inProgress() {
  return Object.entries(S.epPos || {}).filter(([, v]) => v && v.t > 15 && !v.done && v.tr).sort((a, b) => b[1].at - a[1].at).slice(0, 12).map(([, v]) => v.tr);
}
function epRows(eps, ctx) {
  lists[ctx.key] = { tracks: eps, ctx };
  return eps.map((t, i) => {
    const sp = S.epPos?.[t.id], d = t.duration || sp?.d || 0, pct = sp?.done ? 100 : sp && d ? Math.min(100, sp.t / d * 100) : 0;
    return `<div class="ep-row" data-ctx="${ctx.key}" data-i="${i}" data-id="${t.id}" style="--i:${Math.min(i, 20)}">
      ${coverHTML(t)}<div class="ep-txt"><div class="ep-meta">${esc(t.date || '')}${t.artist && ctx.showPod ? ' · ' + artLink(t) : ''}</div><div class="tt">${esc(t.title)}</div>${t.desc ? `<p>${esc(t.desc)}</p>` : ''}
      <div class="ep-foot"><button class="play-btn sm" data-act="play">${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button><span>${sp?.done ? 'Écouté ✓' : pct ? `Il reste ${fmt(d - sp.t)}` : d ? fmt(d) : ''}</span>${pct ? `<span class="ep-bar"><i style="width:${pct}%"></i></span>` : ''}
      <button class="icon-btn" data-act="more" data-tip="Plus">${icon('more')}</button></div></div></div>`;
  }).join('');
}
function viewPodcasts(v, alive) {
  const cat = route.q || POD_CATS[0][1], cur = inProgress();
  v.innerHTML = `<div class="lib-tabs view-anim"><h1>Podcasts</h1></div>
    ${cur.length ? `<section class="section"><div class="section-head"><h2>Reprendre l'écoute</h2></div><div class="ep-list stagger">${epRows(cur.slice(0, 4), { key: 'resume-ep', name: 'Reprendre', showPod: true })}</div></section>` : ''}
    ${S.podcasts.length ? `<section class="section"><div class="section-head"><h2>Tes abonnements</h2></div><div class="row-scroll stagger">${S.podcasts.map(podcastCard).join('')}</div></section>` : ''}
    <div class="chips">${POD_CATS.map(([l, q]) => `<button class="chip ${q === cat ? 'active' : ''}" data-pcat="${esc(q)}">${l}</button>`).join('')}</div>
    <div id="pod-res"><section class="section"><div class="grid">${skCards(8)}</div></section></div>`;
  $$('[data-pcat]', v).forEach(b => b.onclick = () => { route = { v: 'podcasts', q: b.dataset.pcat }; render(); });
  mapi(`/api/music/podcasts?q=${encodeURIComponent(cat)}`).then(r => {
    if (!alive()) return;
    $('#pod-res', v).innerHTML = `${row('Podcasts', r.podcasts.map(podcastCard).join(''))}
      ${r.episodes.length ? `<section class="section"><div class="section-head"><h2>Épisodes</h2></div><div class="ep-list stagger">${epRows(r.episodes.slice(0, 8), { key: 'pod-ep', name: 'Épisodes', showPod: true })}</div></section>` : ''}`;
    syncPlayingMarks();
  }).catch(() => alive() && ($('#pod-res', v).innerHTML = '<div class="empty-state"><h3>Impossible de charger les podcasts</h3></div>'));
}
function viewPodcast(v, alive) {
  const id = route.id, rkey = JSON.stringify(route);
  v.innerHTML = `<div class="hero"><div class="cover xl sk"></div><div class="hero-txt"><div class="sk" style="width:300px;height:56px"></div></div></div><div class="ep-list">${skRows(6)}</div>`;
  mapi(`/api/music/podcast/${id}`).then(d => {
    if (!alive()) return;
    const eps = d.episodes || [], key = 'pod-' + id;
    v.innerHTML = `<div class="hero view-anim" id="col-hero">${sqCover(d.thumb, 'xl')}<div class="hero-txt"><div class="eyebrow">Podcast</div>
        <h1 class="${d.title.length > 34 ? 'xlong' : d.title.length > 16 ? 'long' : ''}">${esc(d.title)}</h1><p><b>${d.authorId ? `<span class="lnk" data-artist="${esc(d.authorId)}">${esc(d.author)}</span>` : esc(d.author || '')}</b> · ${eps.length} épisodes</p></div></div>
      <div class="actions-row">
        <button class="play-btn accent xl" id="hero-play" data-route='${esc(rkey)}'>${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</button>
        <button class="btn follow-btn ${isSubbed(id) ? 'on' : ''}" id="pod-sub">${isSubbed(id) ? 'Abonné' : 'S\'abonner'}</button>
        <button class="icon-btn lg" id="pod-share" data-tip="Envoyer à…">${icon('users')}</button>
      </div>
      ${d.description ? `<p class="col-desc">${esc(d.description)}</p>` : ''}
      <section class="section"><div class="section-head"><h2>Épisodes</h2></div><div class="ep-list stagger">${epRows(eps, { key, name: d.title })}</div></section>`;
    heroColor($('#col-hero', v), d.thumb, id);
    $('#hero-play', v).onclick = () => { if (P.ctxRoute && JSON.stringify(P.ctxRoute) === rkey && P.track) return togglePlay(); playList(eps, 0, d.title, route); };
    $('#pod-sub', v).onclick = e => toggleSub({ id, title: d.title, author: d.author, thumb: d.thumb }, e.currentTarget);
    $('#pod-share', v).onclick = () => shareTo('podcast', { id, title: d.title, author: d.author, thumb: d.thumb });
    syncPlayingMarks();
  }).catch(() => alive() && (v.innerHTML = errBox('Impossible de charger ce podcast')));
}
/* mémorise la position des épisodes (reprise d'écoute, synchronisée entre appareils) */
setInterval(() => {
  const t = P.track; if (!t?.ep || P.paused || remoteDev()) return;
  const pos = curTime(); if (pos < 5) return;
  S.epPos[t.id] = { t: Math.floor(pos), d: Math.floor(duration()), at: Date.now(), tr: slim(t) };
  const keys = Object.keys(S.epPos); if (keys.length > 200) keys.sort((a, b) => S.epPos[a].at - S.epPos[b].at).slice(0, keys.length - 200).forEach(k => delete S.epPos[k]);
  save('epPos');
}, 10000);

/* ---------- RÉGLAGES ---------- */
const EQ_PRESETS = { flat: [0, 0, 0], bass: [7, 0, 1], vocal: [-2, 4, 2], electro: [5, -1, 4], acoustic: [2, 2, 3], night: [3, -1, -4] };
function viewSettings(v) {
  const st = S.settings;
  const sw = (k, lab, sub) => `<div class="set-row"><div class="lab"><b>${lab}</b><small>${sub}</small></div><button class="switch ${st[k] ? 'on' : ''}" data-sw="${k}"></button></div>`;
  v.innerHTML = `<div class="settings view-anim"><h1>Réglages</h1>${setFindHTML()}
    <div class="set-group"><h2>Lecture</h2>
      <div class="set-row"><div class="lab"><b>Fondu enchaîné</b><small>Les titres s’enchaînent sans blanc. C’est la durée la plus longue du mélange.</small></div><div class="slider" id="set-xf"><div class="fill"></div><div class="knob"></div></div><span class="val" id="xf-val">${st.crossfade ? st.crossfade + ' s' : 'Off'}</span></div>
      ${st.crossfade ? `<div class="set-row"><div class="lab"><b>Style du fondu</b><small>Intelligent : Nightloop écoute la fin d’un son et le début du suivant, retire les silences, cale le rythme quand les tempos sont proches et laisse les albums intacts. Simple : toujours le même croisement.</small></div><button class="btn small" id="xf-demo">Essayer</button><div class="seg" id="xf-seg">${[['', 'Intelligent'], ['simple', 'Simple']].map(([k, l]) => `<button data-xfs="${k}" class="${(st.xfStyle || '') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>` : ''}
      <div class="set-row"><div class="lab"><b>Lecture aléatoire</b><small>Le bouton aléatoire passe aussi d'un mode à l'autre. L'aléatoire intelligent glisse entre tes titres des sons qui vont avec, marqués ${icon('sparkle')}.</small></div><div class="seg" id="shuf-seg">${[['off', 'Désactivée'], ['on', 'Aléatoire'], ['smart', 'Intelligent']].map(([k, l]) => `<button data-shuf="${k}" class="${(st.shuffle ? st.smart ? 'smart' : 'on' : 'off') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${st.shuffle && st.smart ? `<div class="set-row"><div class="lab"><b>Suggestions</b><small>Des sons proches de ta liste et de tes goûts, qui arrivent à des moments imprévus.</small></div><div class="seg" id="smart-seg">${[[2, 'Souvent'], [3, 'Parfois'], [5, 'Rarement']].map(([k, l]) => `<button data-every="${k}" class="${(st.smartEvery || 3) === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>` : ''}
      ${sw('autoplay', 'Radio automatique', 'Quand la file est finie, Nightloop enchaîne sur des titres similaires.')}
      ${!IS_LAN && !STANDALONE ? `<div class="set-row"><div class="lab"><b>Afficher dans Discord</b><small>Tes amis voient « Écoute Nightloop » avec le son, l’artiste, la pochette et la progression (Discord ouvert sur ce PC). Rien n’est affiché en pause.</small></div><button class="switch ${st.discord !== false ? 'on' : ''}" id="dc-sw"></button></div>` : ''}
      ${!IS_LAN && !STANDALONE ? `<div class="set-row"><div class="lab"><b>Raccourcis globaux</b><small>Partout dans Windows, même fenêtre cachée : Ctrl+Alt+P (ou Espace) lecture/pause, Ctrl+Alt+→ / ← son suivant/précédent, Ctrl+Alt+↑ / ↓ volume, Ctrl+Alt+L j’aime.</small></div><button class="switch ${st.hotkeys !== false ? 'on' : ''}" id="hk-sw"></button></div>` : ''}
      <div class="set-row"><div class="lab"><b>Ton DJ</b><small>De temps en temps, une voix présente le son qui commence : découvertes, classiques, vieux sons qui reviennent… La musique baisse pendant qu’elle parle.</small></div><button class="btn small" id="dj-demo">Écouter</button><button class="switch ${st.dj ? 'on' : ''}" data-sw="dj"></button></div>
      ${st.dj ? `<div class="set-row"><div class="lab"><b>Le DJ parle</b><small>À quelle fréquence il présente un son.</small></div><div class="seg" id="dj-seg">${[['often', 'Souvent'], ['some', 'Parfois'], ['rare', 'Rarement']].map(([k, l]) => `<button data-djevery="${k}" class="${(st.djEvery || 'some') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>` : ''}
      ${sw('norm', 'Volume égalisé', 'Tous les titres au même niveau sonore : plus besoin de toucher au volume entre deux sons.')}
      ${speedHTML()}
      <div class="set-row"><div class="lab"><b>Minuteur de sommeil</b><small>${sleepLabel()}</small></div><div class="seg" id="sleep-seg">${[['off', 'Off'], ['15', '15 min'], ['30', '30 min'], ['45', '45 min'], ['60', '1 h'], ['end', 'Fin du titre']].map(([k, l]) => `<button data-sleep="${k}" class="${sleepMode === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    </div>
    ${GUEST ? '' : `<div class="set-group"><h2>Sorties de tes artistes</h2>
      <div class="set-row"><div class="lab"><b>Me prévenir des sorties</b><small>${STANDALONE ? 'Une notification dès qu’un artiste que tu écoutes sort un son, même appli fermée (vérifié toutes les 3 h, toutes les heures le vendredi).' : 'Une notification Windows dès qu’un artiste que tu écoutes sort un son, tant que Nightloop est ouvert.'}</small></div><button class="switch ${st.relNotif !== false ? 'on' : ''}" id="rel-notif"></button></div>
    </div>`}
    ${GUEST ? '' : `<div class="set-group"><h2>Recommandations</h2><div class="set-row"><div class="lab"><b>Mes goûts</b><small>Ce que Nightloop a compris, ce qu'elle utilise, et tout effacer.</small></div><button class="btn" data-go='{"v":"taste"}'>${icon('sparkle')}Voir</button></div></div>`}
    ${STANDALONE ? alarmSettingsHTML() : ''}
    <div class="set-group"><h2>Hors ligne</h2>
      <div class="set-row"><div class="lab"><b>Mode hors ligne</b><small>Nightloop n’utilise plus Internet : seuls tes ${Object.keys(S.downloads || {}).length} sons téléchargés sont lus. Pratique pour économiser tes données ou en avion.</small></div><button class="switch ${st.offline ? 'on' : ''}" id="off-sw"></button></div>
      ${STANDALONE ? sw('autoTop', 'Mes 200 titres préférés hors ligne', 'Les titres que tu écoutes le plus se téléchargent tout seuls en Wi-Fi, même s\'ils ne sont dans aucune playlist.') : ''}</div>
    <div class="set-group"><h2>Égaliseur</h2>
      ${sw('eqByOut', 'Un réglage par casque / enceinte', `Chaque sortie garde son égaliseur et le reprend toute seule.${OUT.name ? ` Réglé en ce moment pour : <b>${esc(OUT.name)}</b>.` : ''}`)}
      <div class="set-row"><div class="lab"><b>Préréglage</b><small>Ajuste le son à ton goût.</small></div><div class="seg" id="eq-seg">${[['flat', 'Neutre'], ['bass', 'Basses+'], ['vocal', 'Voix'], ['electro', 'Électro'], ['acoustic', 'Acoustique'], ['night', 'Nuit']].map(([k, l]) => `<button data-eq="${k}" class="${st.eqPreset === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${eqDevHTML()}
      <div class="eq-box">${['Basses', 'Médiums', 'Aigus'].map((l, i) => `<label class="eq-band"><span id="eqv${i}">${st.eq[i] > 0 ? '+' : ''}${st.eq[i]} dB</span><input type="range" min="-12" max="12" step="1" value="${st.eq[i]}" data-band="${i}">${l}</label>`).join('')}</div>
    </div>
    <div class="set-group"><h2>Accessibilité</h2>
      ${sw('cb', 'Mode daltonien', 'Couleurs faciles à distinguer, et une forme en plus partout où seule la couleur faisait la différence (réponses des jeux, interrupteurs, votes…).')}
      ${sw('mono', 'Son mono', 'Les deux oreilles entendent la même chose. Utile avec un seul écouteur.')}
    </div>
    ${langHTML()}${customHTML()}
    <div class="set-group"><h2>Effets visuels</h2>
      <div class="set-row"><div class="lab"><b>Rendu</b><small>Qualité : toutes les animations. Performance : aucune animation, le design reste beau. Auto : s'adapte à l'appareil.</small></div><div class="seg" id="perf-seg">${[['max', 'Qualité'], ['lite', 'Performance'], ['auto', 'Auto']].map(([k, l]) => `<button data-perf="${k}" class="${st.perf === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${sw('effects', 'Transitions entre les pages', 'Fondus et flous quand tu changes de menu.')}
      ${sw('viz', 'Visualiseur audio', 'Spectre animé dans la barre de lecture et en plein écran.')}
      ${sw('cursor', 'Halo lumineux du curseur', 'Une lueur colorée suit ta souris.')}
      ${sw('calm', 'Mode calme', 'Coupe la plupart des animations (PC plus léger).')}
    </div>
    ${ME?.profile ? `<div class="set-group"><h2>Profil</h2>
      <div class="set-row"><span class="who-av mid" style="--pc:${ME.profile.color}">${esc(ME.profile.emoji)}</span><div class="lab"><b>${esc(ME.profile.name)}</b><small>Ta bibliothèque et tes appareils. Ton frère ou tes amis ont leur propre profil : vos lectures ne se mélangent pas.</small></div><button class="btn" id="set-prof-edit">Modifier</button><button class="btn" id="set-prof-switch">Changer de profil</button></div>
      <div class="set-row"><div class="lab"><b>Appareils liés à ce profil</b><small id="set-prof-devs">Chargement…</small></div></div>
    </div>` : ''}
    <div class="set-group"><h2>Appareils & synchronisation</h2>
      <div class="set-row"><div class="lab"><b>Nom de cet appareil</b><small>Visible par tes autres appareils.</small></div><input class="set-input" id="dev-name" value="${esc(DEV.name)}" maxlength="30"></div>
      <div class="set-row"><div class="lab"><b>Appareils connectés</b><small>${devices.length ? devices.map(d => esc(d.name)).join(', ') : 'Aucun autre appareil pour le moment'} · bibliothèque ${syncOk ? 'synchronisée ✓' : 'hors ligne'}</small></div><button class="btn" id="set-devices">${icon('devices')}Gérer</button></div>
      <div class="set-row"><div class="lab"><b>Synchronisations</b><small>Ce que tes appareils se sont échangé, et quand.</small></div><button class="btn" id="set-sync">${icon('clock')}Voir</button></div>
      ${sw('syncCard', 'Prévenir à chaque synchronisation', 'Une petite carte dit ce qui vient d’arriver d’un autre appareil.')}
      ${STANDALONE ? `<div class="set-row"><div class="lab"><b>Mon PC</b><small id="pc-status">…</small></div><button class="btn" id="pc-link">${icon('laptop')}Relier à mon PC</button></div>` : ''}
      ${!IS_LAN && !STANDALONE ? `<div class="set-row"><div class="lab"><b>Connecter un téléphone</b><small>Scanne un QR code : playlists, likés et lecture synchronisés.</small></div><button class="btn" id="set-pair">${icon('phone')}QR code</button></div>
      <div class="set-row"><div class="lab"><b>Déconnecter tous les appareils</b><small>Les téléphones devront rescanner le QR code.</small></div><button class="btn" id="set-reset">Réinitialiser</button></div>` : ''}
      <div class="set-row"><div class="lab"><b>Jam entre amis</b><small>Écoutez ensemble, chacun ajoute ses sons.</small></div><button class="btn" id="set-jam">${icon('users')}Jam</button></div>
    </div>
    <div class="set-group"><h2>Téléchargements</h2>
      <div class="set-row"><div class="lab"><b>Dossier</b><small>${STANDALONE ? 'En qualité max, dans le dossier Musique du téléphone : écoute hors connexion.' : 'MP3 qualité max, pochette et tags inclus, dans le dossier Musique du PC.'}</small></div>${STANDALONE ? '' : `<button class="btn" id="open-dl">${icon('folder')}Ouvrir</button>`}</div>
      ${!STANDALONE && !IS_LAN ? `<div class="set-row"><div class="lab"><b>Envoyer sur le téléphone par câble</b><small>Branche ton téléphone en USB : le PC télécharge vite et copie les titres dans Nightloop du téléphone (beaucoup plus rapide que le Wi-Fi). Depuis une playlist : ⋯ → « Envoyer sur le téléphone ».</small></div><button class="btn" id="set-usb">${icon('phone')}Titres likés</button></div>` : ''}
      <div class="set-row" id="set-data-row"><div class="lab"><b>Données locales</b><small>${S.liked.length} likés · ${S.playlists.length} playlists · ${Object.keys(S.downloads).length} téléchargés</small></div><button class="btn" id="export">Exporter</button><button class="btn" id="import">Importer</button></div>
    </div>
    ${lbSettingsHTML()}
    ${GUEST ? '' : `<div class="set-group"><h2>Aider Nightloop</h2>
      <div class="set-row"><div class="lab"><b>Mesurer les performances</b><small>Vitesse, fluidité et boutons les plus utilisés. Reste sur cet appareil tant que tu n’envoies rien ; jamais ta musique ni ton nom. Couper efface les mesures.</small></div><button class="switch ${diagOn() ? 'on' : ''}" id="dg-sw"></button></div>
      <div class="set-row"><div class="lab"><b>Envoyer un diagnostic</b><small>Modèle, système, processeur, carte graphique, sorties audio et mesures, pour trouver ce qui ralentit Nightloop.</small></div><button class="btn" id="dg-open">Voir et envoyer</button></div>
      <div class="set-row"><div class="lab"><b>Suggestions</b><small>Une idée, quelque chose à améliorer ? Écris-le ici.</small></div><button class="btn" id="dg-sugg">Proposer</button></div>
    </div>
    <div class="set-group"><h2>Mises à jour</h2>
      <div class="set-row"><div class="lab"><b>Nouveautés de Nightloop</b><small>Ce qui a changé, version par version.</small></div><button class="btn" id="set-news">${icon('sparkle')}Voir</button></div>
      ${IS_LAN && !STANDALONE ? '' : sw('beta', 'Versions d’essai', 'Reçois les nouvelles versions avant tout le monde, pour les tester. Elles peuvent avoir des bugs.')}
      <div class="set-row"><div class="lab"><b>Signaler un problème</b><small>Un rapport avec les erreurs récentes et la version, à copier ou envoyer.</small></div><button class="btn" id="set-bug">Rapport</button></div>
      ${IS_LAN && !STANDALONE ? '' : `
      <div class="set-row"><div class="lab"><b>Version de Nightloop</b><small>Nightloop vérifie tout seul sur GitHub s'il existe une version plus récente.${STANDALONE ? '' : ' Pour mettre à jour le téléphone par câble : « Installer sur Android.bat », dans le dossier de Nightloop.'}</small></div><button class="btn" id="set-upd">${icon('download')}Vérifier</button></div>`}
    </div>`}</div>`;
  makeSlider($('#set-xf', v), { value: st.crossfade / 12, onInput: f => { st.crossfade = Math.round(f * 12); $('#xf-val').textContent = st.crossfade ? st.crossfade + ' s' : 'Off'; save('settings'); if (!!st.crossfade !== !!$('#xf-seg', v)) setTimeout(rerender, 400); return st.crossfade / 12; } });
  $$('[data-xfs]', v).forEach(b => b.onclick = () => { st.xfStyle = b.dataset.xfs; save('settings'); $$('[data-xfs]', v).forEach(x => x.classList.toggle('on', x === b)); });
  $('#xf-demo', v)?.addEventListener('click', e => xfDemo(e.currentTarget));
  $$('[data-perf]', v).forEach(b => b.onclick = () => { st.perf = b.dataset.perf; save('settings'); applySettings(); rerender(); });
  setFind(v); bindAlarmSettings(v); bindCustom(v);
  $('#off-sw', v).onclick = e => { e.currentTarget.classList.toggle('on'); setManualOffline(!st.offline); };
  $$('[data-sw]', v).forEach(b => b.onclick = () => { st[b.dataset.sw] = !st[b.dataset.sw]; b.classList.toggle('on'); save('settings'); applySettings(); if (b.dataset.sw === 'cb') recolor(); if (b.dataset.sw === 'mono') applyMono(); if (b.dataset.sw === 'autoTop' && st.autoTop) syncOffline(true); if (b.dataset.sw === 'norm') E.decks.forEach(d => P.track && applyNorm(d, P.track.id)); if (b.dataset.sw === 'beta' && st.beta) (STANDALONE ? checkNativeUpdate : checkPcUpdate)(true); if (b.dataset.sw === 'dj') { if (!st.dj) djStop(); rerender(); } });
  $('#set-usb', v)?.addEventListener('click', () => usbSend(S.liked, 'Titres likés'));
  $$('[data-eq]', v).forEach(b => b.onclick = () => { st.eqPreset = b.dataset.eq; st.eq = [...EQ_PRESETS[b.dataset.eq]]; save('settings'); applyEq(); rerender(); });
  eqDevBind(v); speedBind(v); extrasBind(v);
  $$('[data-band]', v).forEach(inp => inp.oninput = () => { const i = +inp.dataset.band; st.eq[i] = +inp.value; st.eqPreset = 'custom'; $(`#eqv${i}`).textContent = `${st.eq[i] > 0 ? '+' : ''}${st.eq[i]} dB`; $$('[data-eq]', v).forEach(b => b.classList.remove('on')); save('settings'); applyEq(); });
  $$('[data-shuf]', v).forEach(b => b.onclick = () => { setShuffleMode(b.dataset.shuf); rerender(); });
  $$('[data-every]', v).forEach(b => b.onclick = () => { st.smartEvery = +b.dataset.every; P.gaps = []; save('settings'); refreshRightPanel(); rerender(); });
  $$('[data-djevery]', v).forEach(b => b.onclick = () => { st.djEvery = b.dataset.djevery; save('settings'); rerender(); });
  $('#dc-sw', v)?.addEventListener('click', e => { st.discord = st.discord === false; e.currentTarget.classList.toggle('on', st.discord); save('settings'); discordSync(true); });
  $('#hk-sw', v)?.addEventListener('click', e => { st.hotkeys = st.hotkeys === false; e.currentTarget.classList.toggle('on', st.hotkeys); save('settings'); hotkeysSync(true); });
  $('#dj-demo', v)?.addEventListener('click', () => { E.ensure(); djDemo(); });
  $$('[data-sleep]', v).forEach(b => b.onclick = () => { setSleep(b.dataset.sleep); rerender(); });
  $('#dev-name', v).onchange = e => { DEV.name = e.target.value.trim() || DEV.name; store.set('device', DEV); connectEvents(); toast('Nom enregistré', 'check'); };
  $('#set-devices', v).onclick = devicesModal;
  $('#set-news', v)?.addEventListener('click', () => newsOpen(0, { all: true }));
  $('#set-bug', v)?.addEventListener('click', openErrReport);
  $('#dg-sw', v)?.addEventListener('click', e => { diagSet(!diagOn()); e.currentTarget.classList.toggle('on', diagOn()); toast(diagOn() ? 'Mesures activées, merci 💜' : 'Mesures coupées et effacées', 'check'); });
  lbSettingsBind(v);
  $('#dg-open', v)?.addEventListener('click', diagModal);
  $('#dg-sugg', v)?.addEventListener('click', suggestModal);
  $('#set-sync', v)?.addEventListener('click', syLogOpen);
  $('#rel-notif', v)?.addEventListener('click', async e => {
    const b = e.currentTarget, on = st.relNotif === false;
    if (on && !STANDALONE && window.Notification && Notification.permission === 'default') await Notification.requestPermission().catch(() => { });
    st.relNotif = on; save('settings'); b.classList.toggle('on', on);
    if (on && !STANDALONE && window.Notification?.permission === 'denied') toast('Les notifications sont bloquées pour Nightloop : tu verras les sorties dans Nightloop', 'sparkle');
  });
  if (!STANDALONE && !IS_LAN && !GUEST) bkRow(v);
  $('#set-upd', v)?.addEventListener('click', () => STANDALONE ? checkNativeUpdate(true) : checkPcUpdate(true));
  $('#set-prof-edit', v)?.addEventListener('click', editProfileModal);
  $('#set-prof-switch', v)?.addEventListener('click', switchProfile);
  if (ME?.profile) api('/api/profiles/devices').then(ds => { const el = $('#set-prof-devs'); if (!el) return; el.innerHTML = ds.map(d => `<span class="dev-chip ${d.online ? 'on' : ''}">${icon(d.kind === 'phone' ? 'phone' : 'laptop')}${esc(d.name)}${d.me ? ' (cet appareil)' : `<button class="x" data-unlink="${esc(d.id)}" data-tip="Retirer">${icon('close')}</button>`}</span>`).join('') || 'Aucun';
    $$('[data-unlink]', el).forEach(b => b.onclick = async () => { await fetch(`/api/profiles/devices/${encodeURIComponent(b.dataset.unlink)}`, { method: 'DELETE' }); toast('Appareil retiré du profil', 'check'); rerender(); }); }).catch(() => { });
  $('#set-jam', v).onclick = jamModal;
  $('#set-pair', v)?.addEventListener('click', pairModal);
  if (STANDALONE) {
    api('/api/native/pc').then(st => {
      const el = $('#pc-status'); if (!el) return;
      el.innerHTML = st.linked ? `${st.online ? '🟢 Connecté' : '⚪ Hors de portée'} à <b>${esc(st.name || st.host || 'ton PC')}</b> · tes playlists se synchronisent dès qu'il est sur le même Wi-Fi.` : 'Pas encore relié. L\'appli marche seule ; relie-la à ton PC pour synchroniser profils, playlists et télécommande.';
      const b = $('#pc-link'); if (st.linked) { b.innerHTML = `${icon('close')}Délier`; b.onclick = async () => { await fetch('/api/native/pc/unlink', { method: 'POST' }); toast('Appli déliée du PC', 'check'); rerender(); }; } else b.onclick = linkPcModal;
    }).catch(() => { });
  }
  $('#set-reset', v)?.addEventListener('click', () => modal(`<h2>Déconnecter tous les appareils ?</h2><p style="color:var(--sub)">Il faudra rescanner le QR code sur chaque téléphone.</p><div class="row"><button class="btn ghost" data-close>Annuler</button><button class="btn solid" id="rs-ok">Déconnecter</button></div>`, m => { $('#rs-ok', m).onclick = () => { fetch('/api/pair/reset', { method: 'POST' }); closeModal(); toast('Appareils déconnectés', 'check'); }; }));
  $('#open-dl', v)?.addEventListener('click', () => fetch('/api/open-downloads', { method: 'POST' }));
  $('#export', v).onclick = () => {
    const blob = new Blob([JSON.stringify({ liked: S.liked, playlists: S.playlists, downloads: S.downloads, settings: S.settings }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'nightloop-sauvegarde.json'; a.click();
  };
  $('#import', v).onclick = () => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json';
    inp.onchange = async () => { try { const d = JSON.parse(await inp.files[0].text()); ['liked', 'playlists', 'downloads'].forEach(k => { if (d[k]) { S[k] = d[k]; save(k); } }); renderSidebar(); rerender(); toast('Bibliothèque importée ✓', 'check'); } catch { toast('Fichier invalide', 'close'); } };
    inp.click();
  };
}
function applySettings() {
  const st = S.settings;
  applyCustom();
  document.body.classList.toggle('cb', !!st.cb);
  document.body.classList.toggle('calm', st.calm);
  document.body.classList.toggle('perf', st.perf === 'lite');
  if (st.perf !== 'auto') document.body.classList.remove('lite');
  document.body.classList.toggle('no-cursor', !st.cursor);
  $('#cursor-glow').style.display = st.cursor ? '' : 'none';
  $('#bar-viz').style.display = st.viz ? '' : 'none';
  $('#np-viz').style.display = st.viz ? '' : 'none';
}

/* ---------- minuteur ---------- */
let sleepMode = 'off', sleepAt = 0, sleepEndOfTrack = false;
function setSleep(m) {
  sleepMode = m; sleepEndOfTrack = m === 'end'; sleepAt = /^\d+$/.test(m) ? Date.now() + m * 60000 : 0;
  if (m !== 'off') toast(m === 'end' ? 'Arrêt à la fin du titre 🌙' : `Arrêt dans ${m} min 🌙`, 'moon');
}
function sleepLabel() { if (sleepAt) return `Arrêt dans ${Math.ceil((sleepAt - Date.now()) / 60000)} min.`; if (sleepEndOfTrack) return 'Arrêt à la fin du titre ou de l\'épisode.'; return 'Coupe la musique en douceur, même au milieu d\'un podcast.'; }
let sleepFading = false;
setInterval(() => {
  $('#btn-sleep')?.classList.toggle('on', sleepMode !== 'off');
  if (!sleepAt) return;
  const left = sleepAt - Date.now();
  if (left < 12000 && !sleepFading && !P.paused && E.ctx) { sleepFading = true; E.master.gain.setTargetAtTime(0, E.ctx.currentTime, 3); }   // fondu de 12 s
  if (left <= 0) {
    sleepAt = 0; sleepMode = 'off';
    if (!P.paused) { setPaused(true); E.pause(); toast('Bonne nuit 🌙', 'moon'); }
    setTimeout(() => { sleepFading = false; applyVolume(); }, 800);
  }
}, 1000);
function sleepMenu(e) {
  const opt = (k, t) => ({ ic: sleepMode === k ? 'check' : 'moon', t, fn: () => { setSleep(k); $('#btn-sleep')?.classList.toggle('on', k !== 'off'); } });
  openMenu(e, [opt('15', '15 minutes'), opt('30', '30 minutes'), opt('45', '45 minutes'), opt('60', '1 heure'), opt('end', P.track?.ep ? 'Fin de l\'épisode' : 'Fin du titre'), '-', opt('off', 'Désactiver')]);
}

/* ============================ SIDEBAR ============================ */
function renderSidebar() {
  const items = [
    { cover: specialCover('liked'), t: 'Titres likés', s: `Playlist · ${S.liked.length} titres`, r: { v: 'collection', kind: 'liked' }, pl: '*liked' },
    { cover: specialCover('downloads'), t: 'Téléchargés', s: `${Object.keys(S.downloads).length} titres`, r: { v: 'collection', kind: 'downloads' }, pl: '*dl' },
    ...(Object.values(S.downloads).some(isOwn) ? [{ cover: specialCover('own'), t: 'Mes fichiers', s: `${Object.values(S.downloads).filter(isOwn).length} titres`, r: { v: 'collection', kind: 'own' } }] : []),
    ...plSorted().map(p => ({ cover: plCover(p), t: p.name, s: `${p.pin ? '📌 ' : ''}Playlist · ${p.tracks.length} titres`, r: { v: 'collection', kind: 'playlist', id: p.id }, pl: p.id })),
    ...S.albums.map(a => ({ cover: sqCover(a.thumb), t: a.title, s: `${a.type || 'Album'} · ${a.artist || ''}`, r: { v: 'album', id: a.id } })),
    ...S.follows.map(a => ({ cover: sqCover(a.thumb, 'round'), t: a.name, s: 'Artiste', r: { v: 'artist', id: a.id } })),
    ...S.podcasts.map(a => ({ cover: sqCover(a.thumb), t: a.title, s: `Podcast · ${a.author || ''}`, r: { v: 'podcast', id: a.id } })),
  ];
  $('#side-list').innerHTML = items.map(x => `<div class="side-pl" data-go='${esc(JSON.stringify(x.r))}' ${x.pl ? `data-drop="${x.pl}"` : ''}>${x.cover}<div style="min-width:0"><div class="t">${esc(x.t)}</div><div class="s">${esc(x.s)}</div></div></div>`).join('');
  $$('.side-pl').forEach(e => e.classList.toggle('active', e.dataset.go === JSON.stringify(route)));
  syncPlayingMarks();
}

/* ============================ SLIDERS ============================ */
function setSlider(el, f) {
  if (!el || el.classList.contains('drag')) return;
  f = Math.round(clamp(f || 0, 0, 1) * 1000) / 1000;
  if (el._f === f) return; el._f = f;
  el.querySelector('.fill').style.width = (f * 100) + '%';
  el.querySelector('.knob').style.left = (f * 100) + '%';
}
function makeSlider(el, { value = 0, onInput, onCommit, label }) {
  const upd = f => { el.querySelector('.fill').style.width = (f * 100) + '%'; el.querySelector('.knob').style.left = (f * 100) + '%'; };
  upd(value);
  const frac = e => { const r = el.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1); };
  el.addEventListener('pointerdown', e => {
    el.setPointerCapture(e.pointerId); el.classList.add('drag');
    const mv = ev => { let f = frac(ev); const r = onInput?.(f); upd(r ?? f); };
    mv(e);
    const up = ev => { el.classList.remove('drag'); el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); onCommit?.(frac(ev)); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  });
  if (label) el.addEventListener('pointermove', e => { const ht = el.querySelector('.hover-time'); if (!ht) return; const f = frac(e); ht.textContent = label(f); ht.style.left = (f * 100) + '%'; });
}

/* ============================ UI : toasts, menu, modal, tooltip ============================ */
function toast(msg, ic = 'check', t = null, action = null, ms = null) {
  const el = document.createElement('div'); el.className = 'toast';
  el.innerHTML = `${t ? coverHTML(t) : `<span class="ti">${ic === 'load' ? AURA_LOAD : icon(ic)}</span>`}<span>${esc(tr(msg))}</span>${action ? `<button class="btn" style="height:30px;padding:0 12px;margin-left:6px">${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { action.fn(); kill(); };
  $('#toasts').appendChild(el);
  const kill = () => { el.classList.add('out'); setTimeout(() => el.remove(), 400); };
  if (ms !== 0) setTimeout(kill, ms || (action ? 6000 : 3000));
  while ($('#toasts').children.length > 4) $('#toasts').firstElementChild.remove();
  return kill;
}
function openMenu(e, items) {
  e.preventDefault(); e.stopPropagation();
  const m = $('#ctx-menu');
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : it.title ? `<div class="sub-title">${esc(it.title)}</div>` : `<button data-mi="${i}">${icon(it.ic)}${esc(it.t)}</button>`).join('');
  $$('[data-mi]', m).forEach(b => b.onclick = () => { closeMenu(); items[+b.dataset.mi].fn(); });
  m.classList.remove('show');
  m.classList.toggle('sheet', isMobile());
  if (isMobile()) { m.style.left = m.style.top = ''; requestAnimationFrame(() => m.classList.add('show')); return; }
  m.style.left = '0px'; m.style.top = '0px';
  const r = { width: m.offsetWidth, height: m.offsetHeight };     // vraie taille : le menu fermé est affiché un peu réduit
  m.scrollTop = 0;
  let x = e.clientX, y = e.clientY;
  if (x + r.width > innerWidth - 8) x = innerWidth - r.width - 8;
  if (y + r.height > innerHeight - 8) y = Math.max(8, innerHeight - r.height - 8);
  m.style.left = x + 'px'; m.style.top = y + 'px';
  m.style.setProperty('--ox', (e.clientX - x) + 'px'); m.style.setProperty('--oy', (e.clientY - y) + 'px');
  requestAnimationFrame(() => m.classList.add('show'));
}
function closeMenu() { $('#ctx-menu').classList.remove('show'); }
/** bouton « + » du lecteur : choisir directement la playlist */
function playlistMenu(e, t) {
  openMenu(e, [{ title: 'Ajouter à une playlist' }, { ic: 'plus', t: 'Nouvelle playlist…', fn: () => { closeNP(); newPlaylistModal([t]); } },
    ...S.playlists.map(p => ({ ic: p.tracks.some(x => x.id === t.id) ? 'check' : 'music', t: p.name, fn: () => addToPlaylist(p.id, [t]) }))]);
}
function trackMenu(e, t, { pl, row } = {}) {
  const items = [
    ...(row?.closest('.dated') && addedAt(t) ? [{ title: `Ajouté : ${addedTxt(t).toLowerCase()}` }] : []),
    ...(row?.matches('#view .trow') ? [{ ic: 'check', t: 'Sélectionner', fn: () => pkPick(row.dataset.ctx, +row.dataset.i) }] : []),
    { ic: 'play', t: 'Lire maintenant', fn: () => playNow(t) },
    { ic: 'next', t: 'Lire ensuite', fn: () => addToQueue(t, true) },
    { ic: 'queue', t: 'Ajouter à la file d\'attente', fn: () => addToQueue(t) },
    { ic: 'radio', t: 'Lancer la radio du titre', fn: () => startRadio(t) },
    ...(t.id === P.track?.id && !remoteDev() ? [{ ic: 'clock', t: `Vitesse : ${spTxt(speedOf(t)).toLowerCase()}`, fn: () => setTimeout(() => speedMenu(e), 30) }] : []),
    ...(t.artistId ? [{ ic: 'users', t: 'Voir l\'artiste', fn: () => { closeNP(); go({ v: 'artist', id: t.artistId }); } }] : []),
    ...(t.albumId ? [{ ic: 'disc', t: 'Voir l\'album', fn: () => { closeNP(); go({ v: 'album', id: t.albumId }); } }] : []),
    '-',
    { ic: isLiked(t.id) ? 'heart-f' : 'heart', t: isLiked(t.id) ? 'Retirer des Titres likés' : 'Ajouter aux Titres likés', fn: () => toggleLike(t) },
    { ic: S.downloads[t.id] && !IS_LAN ? 'trash' : 'download', t: S.downloads[t.id] && !IS_LAN ? isOwn(t) ? 'Supprimer ce fichier importé' : 'Retirer le téléchargement' : 'Télécharger en MP3', fn: () => download(t) },
    '-', { title: 'Ajouter à une playlist' },
    { ic: 'plus', t: 'Nouvelle playlist…', fn: () => newPlaylistModal([t]) },
    ...plSorted().slice(0, 8).map(p => ({ ic: 'music', t: p.name, fn: () => addToPlaylist(p.id, [t]) })),
  ];
  if (pl) items.push('-', { ic: 'trash', t: 'Retirer de cette playlist', fn: () => { const p = S.playlists.find(x => x.id === pl); p.tracks = p.tracks.filter(x => x.id !== t.id); save('playlists'); renderSidebar(); rerender(); toast('Retiré de la playlist', 'trash'); } });
  if (!GUEST) items.push({ ic: 'users', t: 'Envoyer à…', fn: () => shareTo('track', slim(t)) });
  items.push(...rxMenu(t));
  if (t.ep) items.unshift({ ic: 'check', t: S.epPos[t.id]?.done ? 'Marquer comme non écouté' : 'Marquer comme écouté', fn: () => { S.epPos[t.id] = S.epPos[t.id]?.done ? null : { t: 0, done: true, at: Date.now() }; if (!S.epPos[t.id]) delete S.epPos[t.id]; save('epPos'); rerender(); } });
  if (t.podcastId) items.unshift({ ic: 'radio', t: 'Voir le podcast', fn: () => { closeNP(); go({ v: 'podcast', id: t.podcastId }); } });
  if (/^[\w-]{11}$/.test(t.id)) items.push({ ic: 'share', t: 'Partager le lien ou le tag', fn: () => shareLink('track', t) });
  openMenu(e, items);
}
/* ---------- liens de partage : un lien qui s'ouvre chez n'importe qui (Spotify, Deezer, Apple Music, YouTube…) ---------- */
function shareLinks(kind, x) {
  if (kind === 'track') return { main: shareUrl(x), other: `https://song.link/y/${x.id}`, tag: tagOf(x.id), yt: `https://music.youtube.com/watch?v=${x.id}`, text: `${x.title} — ${x.artist}` };
  if (kind === 'album') return { main: `https://music.youtube.com/browse/${x.id}`, text: `${x.title} — ${x.artist || ''}`.replace(/ — $/, '') };
  if (kind === 'artist') return { main: `https://music.youtube.com/channel/${x.id}`, text: x.name };
  return null;
}
async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return true; }
  catch { const i = document.createElement('textarea'); i.value = s; document.body.appendChild(i); i.select(); const ok = document.execCommand('copy'); i.remove(); return ok; }
}
function shareLink(kind, x) {
  const l = shareLinks(kind, x); if (!l) return;
  const msg = `🎧 ${l.text}\n${l.main}`;
  const native = window.AuraNative?.shareText ? () => AuraNative.shareText(msg) : navigator.share && isMobile() ? () => navigator.share({ text: msg }).catch(() => { }) : null;
  modal(`<h2>Partager ${kind === 'track' ? 'ce son' : kind === 'album' ? 'cet album' : 'cet artiste'}</h2>
    <div class="shl">${x.thumb ? `<img src="${esc(x.thumb)}" alt="">` : ''}<div><b>${esc(l.text)}</b><small>${kind === 'track' ? 'Le lien s\'ouvre dans Nightloop si ton ami l\'a. Sinon, une page lui propose Spotify, Deezer, YouTube…' : 'Le lien s\'ouvre dans YouTube Music.'}</small></div></div>
    <div class="shl-url"><input readonly value="${esc(l.main)}" aria-label="Lien"><button class="btn" data-cp="main">Copier</button></div>
    ${l.tag ? `<div class="tag-row"><code>${l.tag}</code><button class="btn" data-cp="tag">Copier le tag</button></div><p class="muted">Ce tag est le même pour tout le monde : il suffit de le taper dans la recherche de Nightloop.</p>` : ''}
    ${l.other ? `<button class="btn ghost shl-yt" data-cp="other">${icon('music')}Copier le lien Spotify, Deezer…</button>` : ''}
    ${l.yt ? `<button class="btn ghost shl-yt" data-cp="yt">${icon('music')}Copier le lien YouTube Music</button>` : ''}
    <div class="row">${native ? `<button class="btn solid" id="shl-go">${icon('share')}Envoyer…</button>` : ''}<button class="btn ghost" data-close>Fermer</button></div>`, m => {
    $$('[data-cp]', m).forEach(b => b.onclick = async () => toast(await copyText(l[b.dataset.cp]) ? (b.dataset.cp === 'tag' ? 'Tag copié ✓' : 'Lien copié ✓') : 'Copie impossible', 'check'));
    $('#shl-go', m)?.addEventListener('click', () => { native(); closeModal(); });
    if (kind === 'track') rxFeel?.('share', x);
  });
}
function modal(html, setup) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="backdrop"><div class="modal">${html}</div></div>`;
  const bd = root.firstElementChild;
  bd.addEventListener('pointerdown', e => { if (e.target === bd && !bd.dataset.lock) closeModal(); });
  $$('[data-close]', bd).forEach(b => b.onclick = closeModal);
  setup?.(bd);
}
function closeModal() { const bd = $('#modal-root .backdrop'); if (!bd) return; bd.classList.add('out'); setTimeout(() => bd.remove(), 230); }      // seulement celle-ci : une fenêtre ouverte juste après reste
function shortcutsModal() {
  const k = [['Lecture / pause', 'Espace'], ['Titre suivant / précédent', 'Maj + → / ←'], ['Avancer / reculer 5 s', '→ / ←'], ['Volume', '↑ / ↓'], ['Muet', 'M'], ['J\'aime', 'L'], ['Aléatoire', 'S'], ['Répéter', 'R'], ['Plein écran', 'F'], ['Paroles', 'P'], ['File d\'attente', 'Q'], ['Rechercher', 'Ctrl K  ou  /'], ['Fermer', 'Échap'], ['Tout sélectionner', 'Ctrl A'], ['Sélectionner un titre / une suite', 'Ctrl / Maj + clic'], ['Lire la sélection', 'Entrée'], ['Retirer la sélection', 'Suppr'], ['Copier / couper / coller des titres', 'Ctrl C / X / V'], ['Annuler le retrait', 'Ctrl Z'], ['Chercher dans la page', 'Ctrl F'], ['Nouvelle playlist', 'Ctrl N'], ['Titre suivant / précédent', 'Ctrl → / ←'], ['Volume', 'Ctrl ↑ / ↓'], ['Page précédente / suivante', 'Alt ← / →'], ['Réglages', 'Ctrl P']];
  modal(`<h2>Raccourcis clavier</h2><div class="keys keys-long">${k.map(([a, b]) => `<span>${a}</span><kbd>${b}</kbd>`).join('')}</div><div class="row"><button class="btn solid" data-close>Compris</button></div>`);
}

/* ============================ MODES LECTURE ============================ */
function setShuffleMode(mode) {        // 'off' | 'on' | 'smart'
  const st = S.settings; st.shuffle = mode !== 'off'; st.smart = mode === 'smart'; save('settings');
  const cur = P.order[P.pos];
  if (P.list.length && !(st.shuffle && st.smart)) buildOrder(cur);
  if (st.smart) { P.smartN = 0; P.gaps = []; loadSmart(); } else P.sugg = [];
  syncModeButtons(); refreshRightPanel(); setTimeout(reportState, 50);
}
function toggleShuffle() {
  if (/^Radio ·/.test((remoteDev() && M ? M.ctxName : P.ctxName) || '')) return toast('Une radio est déjà mélangée : pas besoin d’aléatoire', 'radio');
  if (viaRemote('shuffle')) { if (M) { M.shuffle = !M.shuffle; syncModeButtons(); } return toast(`Aléatoire ${M?.shuffle ? 'activé' : 'désactivé'} sur ${remoteName()}`, 'shuffle'); }
  setTimeout(reportState, 50);
  const st = S.settings;
  if (!st.shuffle) { st.shuffle = true; st.smart = false; }
  else if (!st.smart) st.smart = true;
  else { st.shuffle = false; st.smart = false; }
  save('settings');
  const cur = P.order[P.pos];
  if (P.list.length && !(st.shuffle && st.smart)) buildOrder(cur);
  if (st.smart) { P.smartN = 0; P.gaps = []; loadSmart(); } else P.sugg = [];
  syncModeButtons(); refreshRightPanel(); nativeMedia();
  toast(st.smart ? 'Aléatoire intelligent ✨ des suggestions hors de la playlist se glissent entre tes titres' : st.shuffle ? 'Lecture aléatoire activée (appuie encore pour l\'aléatoire intelligent)' : 'Lecture aléatoire désactivée', st.smart ? 'sparkle' : 'shuffle');
}
function cycleRepeat() {
  if (viaRemote('repeat')) { if (M) { M.repeat = M.repeat === 'off' ? 'all' : M.repeat === 'all' ? 'one' : 'off'; syncModeButtons(); } return; }
  setTimeout(reportState, 50);
  const r = S.settings.repeat; S.settings.repeat = r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'; save('settings');
  syncModeButtons(); refreshRightPanel();
  nativeMedia();
  toast({ off: 'Répétition désactivée', all: 'Répéter la file', one: 'Répéter ce titre' }[S.settings.repeat], 'repeat');
}
function syncModeButtons() {
  const rm = remoteDev() && M, sh = rm ? !!M.shuffle : S.settings.shuffle, rp = rm ? (M.repeat || 'off') : S.settings.repeat;
  const radio = /^Radio ·/.test((rm ? M.ctxName : P.ctxName) || '');
  $$('#btn-shuffle, #np-shuffle').forEach(b => { b.classList.toggle('on', sh && !radio); b.classList.toggle('smart', sh && !rm && !radio && !!S.settings.smart); b.classList.toggle('na', radio); b.setAttribute('aria-disabled', radio); b.dataset.tip = radio ? 'Déjà mélangé : c’est une radio' : sh && !rm && S.settings.smart ? 'Aléatoire intelligent' : 'Aléatoire'; });
  $$('#btn-repeat, #np-repeat').forEach(b => { b.classList.toggle('on', rp !== 'off'); b.classList.toggle('one-mode', rp === 'one'); });
}

/* ============================ VISUALISEURS & BOUCLE ============================ */
const vizBar = $('#bar-viz'), vizNP = $('#np-viz'), parts = $('#np-particles');
let bassSm = 0, particles = [];
/* taille des canvas mise en cache (ResizeObserver) : la relire à chaque image forçait le navigateur
   à recalculer toute la mise en page 60 fois par seconde, ce qui faisait ramer les changements de titre */
const CSZ = new WeakMap();
const canvasRO = 'ResizeObserver' in window ? new ResizeObserver(es => es.forEach(e => CSZ.set(e.target, [e.contentRect.width, e.contentRect.height]))) : null;
function fitCanvas(c) {
  let sz = CSZ.get(c);
  if (!sz) { const r = c.getBoundingClientRect(); sz = [r.width, r.height]; CSZ.set(c, sz); canvasRO?.observe(c); }
  const dpr = Math.min(2, devicePixelRatio || 1), w = Math.round(sz[0] * dpr), h = Math.round(sz[1] * dpr);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return [w, h, dpr];
}
function drawBarViz(f) {
  const [w, h] = fitCanvas(vizBar), x = vizBar.getContext('2d');
  x.clearRect(0, 0, w, h);
  if (!f) return;
  const n = 96, bw = w / n, [r, g, b] = palette.rgb, [r2, g2, b2] = palette.rgb2;
  for (let i = 0; i < n; i++) {
    const k = Math.floor(Math.pow(i / n, 1.6) * 380) + 2;
    const v = f[k] / 255, bh = Math.pow(v, 2.2) * h * .9;
    const mix = i / n;
    x.fillStyle = `rgba(${r + (r2 - r) * mix | 0},${g + (g2 - g) * mix | 0},${b + (b2 - b) * mix | 0},${.08 + v * .25})`;
    x.fillRect(i * bw + 1, h - bh, bw - 2, bh);
  }
}
function drawNPViz(f) { drawVizOn(vizNP, f); }
function drawVizOn(cv, f) {
  const [w, h, dpr] = fitCanvas(cv), x = cv.getContext('2d');
  x.clearRect(0, 0, w, h);
  if (!f) return;
  if (cv.dataset.viz !== (S.settings.vizStyle || '')) cv.dataset.viz = S.settings.vizStyle || '';   // le soleil a besoin de plus de hauteur (CSS)
  const alt = VIZ[S.settings.vizStyle]; if (alt) return alt(x, w, h, dpr, f);
  const n = 72, [r, g, b] = palette.rgb, [r2, g2, b2] = palette.rgb2;
  const grad = x.createLinearGradient(0, h, 0, 0);
  grad.addColorStop(0, `rgba(${r},${g},${b},.0)`); grad.addColorStop(.4, `rgba(${r},${g},${b},.35)`); grad.addColorStop(1, `rgba(${r2},${g2},${b2},.8)`);
  x.fillStyle = grad;
  const bw = w / n;
  for (let i = 0; i < n; i++) {
    const half = i < n / 2 ? n / 2 - 1 - i : i - n / 2;
    const k = Math.floor(Math.pow(half / (n / 2), 1.5) * 300) + 2;
    const v = f[k] / 255, bh = Math.pow(v, 2) * h;
    const rr = Math.min(bw * .35, 6 * dpr);
    x.beginPath(); x.roundRect(i * bw + bw * .2, h - bh, bw * .6, bh + rr, rr); x.fill();
  }
}
let sprite = null, spriteCol = '';
function getSprite() {
  const col = palette.rgb.join(',');
  if (sprite && spriteCol === col) return sprite;
  sprite = document.createElement('canvas'); sprite.width = sprite.height = 32; spriteCol = col;
  const g = sprite.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.3, `rgba(${col},.6)`); gr.addColorStop(1, `rgba(${col},0)`);
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  return sprite;
}
function drawParticles(bass) {
  const [w, h, dpr] = fitCanvas(parts), x = parts.getContext('2d');
  const sp = getSprite();
  if (particles.length < 40) particles.push({ x: Math.random() * w, y: h + Math.random() * h * .5, r: (Math.random() * 2 + .6) * dpr, v: Math.random() * .6 + .2, a: Math.random() * .6 + .2, d: Math.random() * Math.PI * 2 });
  x.clearRect(0, 0, w, h);
  x.globalCompositeOperation = 'lighter';
  for (const p of particles) {
    p.y -= (p.v + bass * 4) * dpr; p.d += .01; p.x += Math.sin(p.d) * .4 * dpr;
    if (p.y < -10) { p.y = h + 10; p.x = Math.random() * w; }
    const rad = p.r * (1 + bass * 1.6) * 4;
    x.globalAlpha = p.a; x.drawImage(sp, p.x - rad, p.y - rad, rad * 2, rad * 2);
  }
  x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
}
/* fond flou du plein écran : image réduite à 12 px puis étirée = flou gratuit */
function paintNpBg(src) {
  let c = $('#np-bg-canvas');
  if (!c) { c = document.createElement('canvas'); c.id = 'np-bg-canvas'; c.width = 12; c.height = 12; $('.np-bg').prepend(c); }
  const im = new Image();
  im.onload = () => { const g = c.getContext('2d'); g.clearRect(0, 0, 12, 12); const sw = im.naturalWidth, sh = im.naturalHeight, side = Math.min(sw, sh * .75); g.drawImage(im, (sw - side) / 2, (sh - side) / 2, side, side, 0, 0, 12, 12); c.classList.add('on'); };
  im.src = src;
}
let lastUi = 0, frameN = 0, barCleared = true;
const UI = {};
function uiEls() { if (!UI.np) Object.assign(UI, { np: $('#np'), glow: $('.np-glow'), big: $('#np-cover') }); return UI; }
/* surveillance des FPS -> mode léger automatique */
let fpsN = 0, fpsT0 = 0, slowWin = 0;
function watchFps(ts) {
  if (!document.hasFocus() || S.settings.perf !== 'auto') { fpsT0 = ts; fpsN = 0; return; }
  if (!fpsT0) fpsT0 = ts;
  fpsN++;
  if (ts - fpsT0 > 3000) {
    const fps = fpsN * 1000 / (ts - fpsT0); fpsN = 0; fpsT0 = ts;
    // l'économie d'énergie d'Android plafonne à 30 images/s : ce n'est pas un appareil qui peine
    slowWin = fps < 20 ? Math.max(1, slowWin + 1) : fps > 27 ? Math.min(-1, slowWin - 1) : 0;
    if (slowWin >= 3) document.body.classList.add('lite');
    else if (slowWin <= -5) document.body.classList.remove('lite');
  }
}
const FAKE = new Uint8Array(1024);
function fakeSpectrum(ts) {
  const s = ts / 1000, beat = Math.pow(1 - (s * 1.9 % 1), 2.4);
  for (let i = 0; i < 420; i++) {
    const w = Math.sin(i * .31 + s * 2.7) * .5 + Math.sin(i * .13 - s * 3.9) * .3 + Math.sin(i * .71 + s * 6.1) * .2;
    FAKE[i] = clamp(205 * Math.pow(1 - i / 460, .8) * (.62 + w * .22 + beat * (i < 40 ? .3 : .12)), 0, 255);
  }
  return FAKE;
}
function loop(ts) { requestAnimationFrame(loop); if (document.hidden) return; frame(ts); }
window.auraBgTick = () => { if (document.hidden) frame(performance.now()); };
function frame(ts) {
  watchFps(ts);
  const a = E.a, playing = P.track && !P.paused, lite = document.body.classList.contains('lite');
  const u = uiEls(), npOpen = u.np.classList.contains('open');
  frameN++; dgFrame(ts, npOpen);
  let f = null;
  if (playing && remoteDev()) f = fakeSpectrum(ts);               // le son sort ailleurs : rien à analyser ici, on anime quand même
  else if (E.analyser && playing && E.a.src && !E.a.paused) { E.analyser.getByteFrequencyData(E.freq); f = E.freq; }
  // basses lissées -> pulsation (transform/opacity uniquement = GPU)
  let bass = 0; if (f) { for (let i = 2; i < 12; i++) bass += f[i]; bass = Math.max(0, (bass / 10 / 255 - .45) * 1.8); }
  bassSm += (bass - bassSm) * (bass > bassSm ? .5 : .12);
  if (npOpen && npMode === 'cover') {
    u.glow.style.transform = `scale(${(.9 + bassSm * .2).toFixed(3)})`;
    u.glow.style.opacity = (.55 + bassSm * .45).toFixed(3);
    u.big.style.transform = `scale(${(1 + bassSm * .025).toFixed(4)})`;
  }
  // visualiseurs : 30 images/s suffisent, et rien quand c'est en pause
  if (S.settings.viz && !S.settings.calm && S.settings.perf !== 'lite' && !(frameN % (lite ? 3 : 2))) {
    if (!lite) { if (f) { drawBarViz(f); barCleared = false; } else if (!barCleared) { drawBarViz(null); barCleared = true; } }
    if (npOpen) { drawNPViz(f); if (!lite) drawParticles(bassSm); }
  }
  // progression d'un autre appareil (télécommande)
  if (remoteDev() && M && P.track) {
    const d = duration(), t = Math.min(remoteTime(), d || 1e9);
    if (ts - lastUi > 200) { lastUi = ts; $('#t-cur').textContent = $('#np-cur').textContent = fmt(t); $('#t-dur').textContent = $('#np-dur').textContent = fmt(d); }
    if (d) { setSlider($('#seek'), t / d); setSlider($('#np-seek'), t / d); }
    tickLyrics(t);
  }
  // progression
  else if (P.track && E.a.src && !jamGuest()) {
    const d = duration(), t = a.currentTime;
    if (ts - lastUi > 120) {
      lastUi = ts;
      $('#t-cur').textContent = $('#np-cur').textContent = fmt(t);
      $('#t-dur').textContent = $('#np-dur').textContent = fmt(d);
      if ('mediaSession' in navigator && d && navigator.mediaSession.setPositionState) try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(t, d), playbackRate: 1 }); } catch { }
    }
    if (d) { setSlider($('#seek'), t / d); setSlider($('#np-seek'), t / d); }
    tickLyrics(t);
    xfTick();                                                      // fondu enchaîné automatique (fondu.js)
  }
}

/* ============================ ÉVÉNEMENTS ============================ */
function bind() {
  // navigation
  document.addEventListener('click', e => {
    const nav = e.target.closest('[data-nav]');
    if (nav) { const v = nav.dataset.nav; if (v === 'search') { go({ v: 'search', q: '' }); $('#search-input').focus(); } else go({ v }); return; }
  });
  $('#btn-back').onclick = back; $('#btn-fwd').onclick = forward;
  $('#btn-new-pl').onclick = () => newPlaylistModal();
  $('#btn-shortcuts').onclick = shortcutsModal;

  // recherche
  const si = $('#search-input');
  const doSearch = debounce(q => { if (route.v === 'search') { route = { v: 'search', q }; render(); } else go({ v: 'search', q }); }, 420);
  si.addEventListener('input', () => { if (!findType(si.value)) doSearch(si.value); });
  si.addEventListener('keydown', e => { if (e.key === 'Enter') { if (findType(si.value)) return si.blur(); rememberSearch(si.value); route.v === 'search' ? (route = { v: 'search', q: si.value }, render()) : go({ v: 'search', q: si.value }); } if (e.key === 'Escape') si.blur(); });
  si.addEventListener('focus', () => { if (route.v !== 'search' && !findIn()) go({ v: 'search', q: si.value }); });

  // clics dans la vue / sidebar / panneau
  document.addEventListener('click', e => {
    const lk = e.target.closest('[data-artist], [data-album], [data-ytpl], [data-podcast]');
    if (lk && !e.target.closest('[data-act]')) {
      e.stopPropagation(); e.preventDefault();
      if (lk.dataset.artist) go({ v: 'artist', id: lk.dataset.artist });
      else if (lk.dataset.album) go({ v: 'album', id: lk.dataset.album });
      else if (lk.dataset.podcast) go({ v: 'podcast', id: lk.dataset.podcast });
      else go({ v: 'ytpl', id: lk.dataset.ytpl });
      if ($('#np.open') && !lk.closest('#np .np-stage')) closeNP();
      return;
    }
  }, true);
  document.addEventListener('click', e => {
    const t = e.target;
    const chip = t.closest('.chip[data-q]'); if (chip) { si.value = chip.dataset.q; route = { v: 'search', q: chip.dataset.q }; render(); return; }
    const act = t.closest('[data-act]');
    const row = t.closest('[data-ctx]');
    if (act && row && act.dataset.act !== 'play') {
      const L_ = lists[row.dataset.ctx], tr = L_?.tracks[+row.dataset.i]; if (!tr) return;
      if (act.dataset.act === 'like') toggleLike(tr, act);
      if (act.dataset.act === 'dl') download(tr);
      if (act.dataset.act === 'more') trackMenu(e, tr, { pl: row.dataset.pl, row });
      return;
    }
    if (act?.dataset.act === 'playroute') {
      e.stopPropagation();
      const holder = act.closest('[data-go]'); const r = JSON.parse(holder.dataset.go);
      if (P.ctxRoute && JSON.stringify(P.ctxRoute) === holder.dataset.go) return togglePlay();
      playRoute(r); return;
    }
    if (row) {
      const L_ = lists[row.dataset.ctx]; if (!L_) return;
      const i = +row.dataset.i, tr = L_.tracks[i];
      if (P.track?.id === tr.id && (act || row.classList.contains('card') || row.classList.contains('top-card'))) return togglePlay();
      if (P.track?.id === tr.id && (row.classList.contains('trow') || row.classList.contains('ep-row'))) return togglePlay();
      const isList = row.classList.contains('trow') || row.classList.contains('card') || row.classList.contains('top-card') || row.classList.contains('ep-row');
      if (isList) {
        if (row.dataset.ctx === 'search-top') { const all = lists.search?.tracks || L_.tracks; playList(all, all.findIndex(x => x.id === tr.id), L_.ctx.name); }
        else playList(L_.tracks, i, L_.ctx.name, route.v === 'collection' ? route : null);
      }
      return;
    }
    const goEl = t.closest('[data-go]'); if (goEl) { go(JSON.parse(goEl.dataset.go)); return; }
    const ph = t.closest('.mini-row[data-h]'); if (ph) { const x = lastPlayed().find(x => x.id === ph.dataset.id); backTo(x); return; }
    const q = t.closest('[data-q]'); const qrm = t.closest('[data-qrm]');
    if (qrm) { removeFromQueue(+qrm.dataset.qrm); return; }
    if (q && q.classList.contains('mini-row') && +q.dataset.q >= 0) { playFromQueue(+q.dataset.q); return; }
    const rpa = t.closest('[data-rpact]');
    if (rpa && P.track) { ({ radio: () => startRadio(P.track), dl: () => download(P.track) })[rpa.dataset.rpact](); }
    if (!t.closest('#ctx-menu')) closeMenu();
  });
  document.addEventListener('contextmenu', e => {
    const row = e.target.closest('[data-ctx]');
    if (row) { const tr = lists[row.dataset.ctx]?.tracks[+row.dataset.i]; if (tr) { $$('.trow.sel').forEach(r => r.classList.remove('sel')); row.classList.add('sel'); trackMenu(e, tr, { pl: row.dataset.pl, row }); } return; }
    if (qDrag || e.target.closest('.q-grip')) return e.preventDefault();
    const mini = e.target.closest('.mini-row'); if (mini) { const tr = mini.dataset.h ? lastPlayed().find(x => x.id === mini.dataset.id) : mini.dataset.q >= 0 ? upcoming()[+mini.dataset.q] : P.track; if (tr) trackMenu(e, tr); return; }
    if (e.target.closest('#player .pl-left') && P.track) { trackMenu(e, P.track); return; }
    e.preventDefault();
  });
  document.addEventListener('pointerdown', e => { if (!e.target.closest('#ctx-menu')) { closeMenu(); $$('.trow.sel').forEach(r => r.classList.remove('sel')); } }, true);

  // prépare le flux au survol (démarrage quasi instantané)
  let hoverT;
  document.addEventListener('pointerover', e => {
    const row = e.target.closest('[data-ctx][data-id]');
    clearTimeout(hoverT);
    if (row && !warmed.has(row.dataset.id)) hoverT = setTimeout(() => { warmed.add(row.dataset.id); fetch(`/api/prepare/${row.dataset.id}?light=1`).catch(() => { }); }, 120);
    // couleur propre à chaque carte pour le spotlight
    const card = e.target.closest('.card[data-id], .tile[data-id]');
    if (card && !card.style.getPropertyValue('--c')) { const tr = lists[card.dataset.ctx]?.tracks[+card.dataset.i]; if (tr) getColors(tr).then(c => c && card.style.setProperty('--c', c.accent)); }
  });

  // spotlight + tilt 3D
  document.addEventListener('pointermove', e => {
    const el = e.target.closest('.card, .tile, .trow, .top-card');
    if (el) {
      const r = el.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      el.style.setProperty('--mx', mx + 'px'); el.style.setProperty('--my', my + 'px');
      if (el.classList.contains('card') && !S.settings.calm && e.pointerType === 'mouse') {
        const rx = (my / r.height - .5) * -8, ry = (mx / r.width - .5) * 8;
        el.style.transform = `perspective(700px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-4px)`;
      }
    }
  }, { passive: true });
  document.addEventListener('pointerout', e => { const el = e.target.closest('.card'); if (el && !el.contains(e.relatedTarget)) el.style.transform = ''; });

  // halo curseur
  let cx = 0, cy = 0, gx = 0, gy = 0;
  const glow = $('#cursor-glow');
  window.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse') return; cx = e.clientX; cy = e.clientY; document.body.classList.add('has-pointer'); }, { passive: true });
  document.addEventListener('pointerleave', () => document.body.classList.remove('has-pointer'));
  (function follow() { if (Math.abs(cx - gx) + Math.abs(cy - gy) > .5 && !document.body.classList.contains('lite')) { gx += (cx - gx) * .15; gy += (cy - gy) * .15; glow.style.transform = `translate3d(${gx}px, ${gy}px, 0)`; } requestAnimationFrame(follow); })();

  // tilt de la grande pochette
  $('#np').addEventListener('pointermove', e => {
    if (npMode !== 'cover' || S.settings.calm) return;
    const w = $('#np-cover-wrap'), r = w.getBoundingClientRect();
    const dx = (e.clientX - (r.left + r.width / 2)) / innerWidth, dy = (e.clientY - (r.top + r.height / 2)) / innerHeight;
    w.style.transform = `perspective(1200px) rotateY(${dx * 14}deg) rotateX(${-dy * 14}deg)`;
  });

  // ripple
  // au toucher (mobile) : on lance la résolution dès que le doigt se pose
  document.addEventListener('pointerdown', e => { const row = e.target.closest('[data-ctx][data-id]'); if (row && !warmed.has(row.dataset.id)) { warmed.add(row.dataset.id); fetch(`/api/prepare/${row.dataset.id}?light=1`).catch(() => { }); } }, { capture: true, passive: true });
  document.addEventListener('pointerdown', e => {
    const b = e.target.closest('.btn, .chip, .seg button, .tile'); if (!b) return;
    const r = b.getBoundingClientRect(), s = Math.max(r.width, r.height);
    const rp = document.createElement('span'); rp.className = 'ripple';
    rp.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px`;
    b.appendChild(rp); setTimeout(() => rp.remove(), 650);
  });

  // tooltip
  const tip = $('#tooltip'); let tipT;
  document.addEventListener('pointerover', e => {
    const el = e.target.closest('[data-tip]'); clearTimeout(tipT);
    if (!el || e.pointerType === 'touch') { tip.classList.remove('show'); return; }
    tipT = setTimeout(() => {
      tip.textContent = el.dataset.tip; const r = el.getBoundingClientRect(); const tr = tip.getBoundingClientRect();
      let x = r.left + r.width / 2 - tr.width / 2, y = r.top - tr.height - 10;
      if (y < 6) y = r.bottom + 10; x = clamp(x, 6, innerWidth - tr.width - 6);
      tip.style.left = x + 'px'; tip.style.top = y + 'px'; tip.classList.add('show');
    }, 450);
  });
  document.addEventListener('pointerdown', () => { clearTimeout(tipT); tip.classList.remove('show'); });

  // topbar au scroll
  let vRaf = 0; const vSoon = () => { vRaf ||= requestAnimationFrame(() => { vRaf = 0; vTick(); }); };
  $('#view-wrap').addEventListener('scroll', vSoon, { passive: true }); window.addEventListener('resize', vSoon);
  $('#rp-body').addEventListener('click', e => e.target.closest('#rp-save') ? saveQueue() : e.target.closest('#rp-clear') && clearQueue());
  $('#rp-body').addEventListener('scroll', e => { const b = e.target; if (rpTab === 'queue' && b.scrollTop + b.clientHeight > b.scrollHeight - 600) moreQueue(); }, { passive: true });
  $('#view-wrap').addEventListener('scroll', e => $('#topbar').classList.toggle('scrolled', e.target.scrollTop > 30), { passive: true });

  // lecteur
  $$('#btn-play, #np-play').forEach(b => b.onclick = togglePlay);
  $$('#btn-next, #np-next').forEach(b => b.onclick = () => next());
  $$('#btn-prev, #np-prev').forEach(b => b.onclick = prev);
  $$('#btn-shuffle, #np-shuffle').forEach(b => b.onclick = toggleShuffle);
  $$('#btn-repeat, #np-repeat').forEach(b => b.onclick = cycleRepeat);
  $$('#pl-like, #np-like').forEach(b => b.onclick = () => P.track && toggleLike(P.track, b));
  $$('#pl-add, #np-add').forEach(b => b.onclick = e => P.track && playlistMenu(e, P.track));
  $('#np-share').onclick = () => P.track && (/^[\w-]{11}$/.test(P.track.id) ? shareLink('track', P.track) : toast('Ce son ne peut pas être partagé par lien', 'close'));
  $('#np-q').onclick = () => P.track && qualityInfo();
  $('#np-tag').onclick = () => P.track && npTag(P.track, true);
  $$('#btn-dl, #np-dl').forEach(b => b.onclick = () => P.track && download(P.track));
  $('#btn-mute').onclick = () => { S.settings.muted = !S.settings.muted; save('settings'); applyVolume(); };
  $('#btn-full').onclick = () => openNP('cover');
  $('#pl-cover').onclick = () => openNP('cover');
  $('#btn-lyrics').onclick = () => toggleRP('lyrics');
  $('#btn-sleep')?.addEventListener('click', sleepMenu);
  $('#btn-queue').onclick = () => toggleRP('queue');
  $('#np-close').onclick = closeNP;
  $$('.np-mode-btn').forEach(b => b.onclick = () => setNPMode(b.dataset.mode));
  $$('.rp-tab').forEach(b => b.onclick = () => setRPTab(b.dataset.rp));
  for (const id of ['#seek', '#np-seek']) makeSlider($(id), { onInput: f => f, onCommit: f => seekTo(f), label: f => fmt(f * duration()) });
  makeSlider($('#vol'), { value: S.settings.volume, onInput: f => { setVolume(f); return f; } });
  $('#vol').addEventListener('wheel', e => { e.preventDefault(); setVolume(volNow() - Math.sign(e.deltaY) * .05); });
  // défilement manuel des paroles -> on suspend l'auto-scroll 3 s
  for (const sc of [$('.np-lyrics-pane'), $('#rp-body')]) sc.addEventListener('wheel', () => { sc._userScroll = true; clearTimeout(sc._us); sc._us = setTimeout(() => sc._userScroll = false, 3000); }, { passive: true });
  document.addEventListener('click', e => { const ln = e.target.closest('.ln[data-t]'); if (ln && P.track && !document.body.classList.contains('lyr-pick')) { seekAbs(+ln.dataset.t); if (P.paused) togglePlay(); } });

  // glisser-déposer : titre -> playlist (sidebar) ou réordonner une playlist
  let dragged = null, dragRow = null;
  document.addEventListener('dragstart', e => {
    dragged = dragOf(e); if (!dragged) return;
    const row = e.target.closest('.trow[data-ctx]'); if (row) { dragRow = row; row.classList.add('dragging'); }
    e.dataTransfer.effectAllowed = 'copyMove'; if (row) e.dataTransfer.setData('text/plain', lists[row.dataset.ctx]?.tracks[+row.dataset.i]?.title || '');
  });
  document.addEventListener('dragend', () => { dragRow?.classList.remove('dragging'); $$('.drop-above').forEach(x => x.classList.remove('drop-above')); $$('.side-pl').forEach(x => x.style.background = ''); dragged = dragRow = null; });
  document.addEventListener('dragover', e => {
    const side = dragged && e.target.closest('.side-pl[data-drop]'); const row = e.target.closest('.trow[data-pl]');
    if (side || (row && dragRow?.dataset.pl && row.dataset.pl === dragRow.dataset.pl)) { e.preventDefault(); }
    $$('.side-pl').forEach(x => x.style.background = x === side ? 'color-mix(in srgb, var(--accent) 25%, transparent)' : '');
    $$('.drop-above').forEach(x => x !== row && x.classList.remove('drop-above')); if (row && dragRow?.dataset.pl) row.classList.add('drop-above');
  });
  document.addEventListener('drop', e => {
    e.preventDefault();
    const side = e.target.closest('.side-pl[data-drop]'); const row = e.target.closest('.trow[data-pl]');
    const many = dragRow?.classList.contains('pick') && PK.sel.size > 1;
    if (side && dragged) dropOn(side, dragged);
    else if (row && dragRow?.dataset.pl && row.dataset.pl === dragRow.dataset.pl && lists[row.dataset.ctx]?.ctx.changed) toast('Remets « Ordre de la playlist » pour déplacer les sons', 'music');
    else if (row && dragRow?.dataset.pl && row.dataset.pl === dragRow.dataset.pl) {
      const p = S.playlists.find(x => x.id === row.dataset.pl); if (many) return pkMove(p, +row.dataset.i); const from = +dragRow.dataset.i, to = +row.dataset.i;
      const [m] = p.tracks.splice(from, 1); p.tracks.splice(to > from ? to - 1 : to, 0, m); save('playlists'); rerender();
    }
  });

  // clavier
  document.addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range';
    if ((e.ctrlKey && e.key.toLowerCase() === 'k') || (!typing && e.key === '/')) { e.preventDefault(); si.focus(); si.select(); return; }
    if (e.key === 'Escape') { if ($('#modal-root .backdrop')) closeModal(); else if ($('#ctx-menu.show')) closeMenu(); else if ($('#np.open')) closeNP(); return; }
    if (typing || e.ctrlKey || e.altKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    const map = {
      ' ': togglePlay, arrowright: () => e.shiftKey ? next() : seekAbs(curTime() + 5), arrowleft: () => e.shiftKey ? prev() : seekAbs(curTime() - 5),
      arrowup: () => setVolume(volNow() + .05), arrowdown: () => setVolume(volNow() - .05),
      m: () => $('#btn-mute').click(), l: () => P.track && toggleLike(P.track, $('#np.open') ? $('#np-like') : $('#pl-like')), s: toggleShuffle, r: cycleRepeat,
      f: () => $('#np.open') ? closeNP() : openNP('cover'), p: () => $('#np.open') ? setNPMode('lyrics') : toggleRP('lyrics'), q: () => toggleRP('queue'), '?': shortcutsModal,
    };
    if (map[k]) { e.preventDefault(); map[k](); }
  });

  // touches multimédia / Windows
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', togglePlay); ms.setActionHandler('pause', togglePlay);
    ms.setActionHandler('nexttrack', () => next()); ms.setActionHandler('previoustrack', prev);
    try { ms.setActionHandler('seekto', d => seekAbs(d.seekTime)); } catch { }
    try { ms.setActionHandler('stop', () => !P.paused && togglePlay()); } catch { }
    try { ms.setActionHandler('seekbackward', d => seekAbs(Math.max(0, E.a.currentTime - (d.seekOffset || 10)))); } catch { }
    try { ms.setActionHandler('seekforward', d => seekAbs(E.a.currentTime + (d.seekOffset || 10))); } catch { }
  }
  window.addEventListener('resize', debounce(() => { setRPTab(rpTab); setNPMode(npMode); setMarquee($('#pl-title')); }, 150));
  window.addEventListener('beforeunload', persistSession);
}

/* ============================ SYNCHRO & APPAREILS (façon Spotify Connect) ============================ */
let devices = [], activeId = null, M = null, FORCE_LOCAL = false, evSrc = null, syncOk = false;
const remoteTime = () => !M ? 0 : M.paused ? M.t : M.t + (performance.now() - M.rx) / 1000;
function remoteDev() {
  if (jamGuest()) return JAMS?.state?.track ? { id: JAMS.host, name: JAMS.hostName, state: JAMS.state } : null;
  if (FORCE_LOCAL || !S.settings.linked || !activeId || activeId === DEV.id) return null;
  return devices.find(d => d.id === activeId && d.state?.track) || null;
}
const remoteName = () => remoteDev()?.name || 'l\'autre appareil';
function viaRemote(cmd, data) { if (jamGuest()) return guestAction(cmd, data); const rd = remoteDev(); if (!rd) return false; sendCmd(rd.id, cmd, data); return true; }
function sendCmd(to, cmd, data) {
  return fetch('/api/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to, from: DEV.id, cmd, data }) }).catch(() => toast('Appareil injoignable', 'close'));
}
function setSync(ok) { syncOk = ok; $('.avatar')?.classList.toggle('synced', ok); }
const volNow = () => remoteDev() && M?.volume != null ? M.volume : S.settings.volume;
let volT;
function setVolume(v) {
  v = clamp(v, 0, 1);
  if (remoteDev()) { M.volume = v; setSlider($('#vol'), v); clearTimeout(volT); volT = setTimeout(() => viaRemote('volume', { v }), 120); return; }
  S.settings.volume = v; S.settings.muted = false; applyVolume(); save('settings'); reportState();
}
function playNow(t) {
  if (viaRemote('queue', { track: slim(t), now: true })) return;
  RX.why = 'c'; P.user.unshift(slim(t)); next();
}

/* état de lecture publié aux autres appareils */
let repT;
function reportState() {
  if (JR || remoteDev()) return;
  clearTimeout(repT);
  const forced = FORCE_LOCAL;
  repT = setTimeout(() => {
    if (JR || !forced && remoteDev()) return;      // entre-temps on a appris que c'est un autre appareil qui joue : ne pas lui prendre la main
    const st = P.track ? {
      track: slim(P.track), paused: P.paused, t: E.a.src ? E.a.currentTime : (S._resumeAt || 0), duration: duration(), ctxName: P.ctxName,
      up: upcoming().slice(0, 30).map(slim), shuffle: S.settings.shuffle, repeat: S.settings.repeat, volume: S.settings.volume,
    } : null;
    fetch('/api/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: DEV.id, state: st }) }).catch(() => { });
  }, 150);
}
setInterval(() => { if (P.track && !P.paused && E.a.src && !remoteDev()) reportState(); }, 5000);

async function syncInit() {
  try {
    const before = syBefore(), r = await api('/api/library');
    const lp = store.get('libProfile', null), same = lp === r.profile;
    const has = SYNC_KEYS.some(k => r.data?.[k] != null);
    const localHas = k => Array.isArray(S[k]) ? S[k].length : Object.keys(S[k] || {}).length;
    for (const k of syncKeys()) {
      if (k === 'stats' && r.data?.[k] && (same || lp === 'local' || lp === null)) statMerge(r.data[k]);
      else if (k === 'hist' && r.data?.[k] && (same || lp === 'local' || lp === null)) histTake(r.data[k]);
      else if (r.data?.[k] != null) { S[k] = r.data[k]; store.set(k, S[k]); }
      else if (!same && lp !== null) { S[k] = structuredClone(EMPTY[k]); store.set(k, S[k]); }   // autre profil : on part de zéro
      else if (!has && localHas(k)) pushKey(k);                                                   // 1re synchro : on envoie l'existant
    }
    store.set('libProfile', r.profile);
    setSync(true);
    syFull(before, !STANDALONE || !!r.pc, same || lp === 'local');
  } catch { setSync(false); }
  const pr = store.get('libProfile', null); if (pr && RX.pid === pr) rxSyncSoon(500); else if (pr) rxOpen(pr);
}

/* ============================ PROFILS ============================ */
async function loadMe() {
  ME = await api('/api/me');
  applyProfileUI();
  return ME;
}
function applyProfileUI() {
  const pr = ME?.profile; if (!pr) return;
  USER = pr.name;
  const av = $('.avatar');
  av.textContent = pr.emoji || pr.name[0];
  av.style.background = `linear-gradient(135deg, ${pr.color}, color-mix(in srgb, ${pr.color} 40%, #ec4899))`;
  av.dataset.tip = `${pr.name} · profil`;
  delete av.dataset.nav;
}
const PCOLORS = ['#8b5cf6', '#ec4899', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#ef4444', '#14b8a6', '#a855f7'];
const PEMOJIS = ['🎧', '🦊', '🐼', '🦄', '🐸', '🐯', '👽', '🤖', '🔥', '⚡', '🌙', '👑', '🐺', '🎸', '🍉'];
function whoListens(msg = '') {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.id = 'who';
    document.body.appendChild(el);
    const done = async () => { await loadMe(); el.classList.add('out'); setTimeout(() => el.remove(), 500); resolve(); };
    const list = () => {
      el.innerHTML = `<div class="who-inner"><div class="who-orb"></div><h1>Qui écoute ?</h1>${msg ? `<p class="who-msg">${esc(msg)}</p>` : '<p class="who-msg">Choisis ton profil : ta musique, tes playlists et tes appareils restent à toi.</p>'}
        <div class="who-grid">${ME.profiles.map((x, i) => `<button class="who-p" data-pid="${x.id}" style="--pc:${x.color};--i:${i}"><span class="who-av">${esc(x.emoji)}</span><b>${esc(x.name)}</b><small>${x.hasPin ? '🔒 Code' : x.online ? `${x.online} appareil${x.online > 1 ? 's' : ''} en ligne` : '&nbsp;'}</small></button>`).join('')}
        <button class="who-p add" data-new style="--i:${ME.profiles.length}"><span class="who-av">${icon('plus')}</span><b>Nouveau profil</b><small>&nbsp;</small></button></div></div>`;
      $$('[data-pid]', el).forEach(b => b.onclick = () => join(ME.profiles.find(x => x.id === b.dataset.pid)));
      $('[data-new]', el).onclick = create;
    };
    const join = async (pr, pin) => {
      const r = await fetch(`/api/profiles/${pr.id}/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceName: DEV.name, kind: DEV.kind, pin }) }).then(x => x.json()).catch(() => ({ state: 'err' }));
      if (r.state === 'ok') return done();
      if (pr.hasPin && (r.state === 'badpin' || pin === undefined)) return askPin(pr, r.state === 'badpin' && pin !== undefined);
      if (r.state === 'pending') return waitCode(pr, r);
      toast('Impossible de rejoindre ce profil', 'close');
    };
    const askPin = (pr, wrong) => {
      el.innerHTML = `<div class="who-inner"><span class="who-av big" style="--pc:${pr.color}">${esc(pr.emoji)}</span><h1>${esc(pr.name)}</h1><p class="who-msg">${wrong ? 'Code incorrect, réessaie.' : 'Entre le code à 4 chiffres de ce profil.'}</p>
        <input class="pin-in" id="who-pin" inputmode="numeric" maxlength="4" autocomplete="off"><div class="row"><button class="btn ghost" id="who-back">Retour</button></div></div>`;
      const inp = $('#who-pin', el); inp.focus();
      inp.oninput = () => { inp.value = inp.value.replace(/\D/g, ''); if (inp.value.length === 4) join(pr, inp.value); };
      $('#who-back', el).onclick = list;
    };
    const waitCode = (pr, r) => {
      el.innerHTML = `<div class="who-inner"><span class="who-av big" style="--pc:${pr.color}">${esc(pr.emoji)}</span><h1>Confirme sur un appareil de ${esc(pr.name)}</h1>
        <p class="who-msg">Une demande vient d'apparaître sur ses autres appareils. Vérifie que ce code est le même :</p>
        <div class="jam-code big">${r.code.split('').map(c => `<span>${c}</span>`).join('')}</div><p class="who-msg pulse-txt">En attente de validation…</p><div class="row"><button class="btn ghost" id="who-back">Annuler</button></div></div>`;
      let stop = false; $('#who-back', el).onclick = () => { stop = true; list(); };
      (async function poll() {
        while (!stop) {
          await sleep(1500);
          const st = await api(`/api/profiles/join/${r.id}`).catch(() => ({ state: 'err' }));
          if (st.state === 'ok') return done();
          if (st.state !== 'pending') { stop = true; msg = st.state === 'denied' ? 'Demande refusée.' : 'Demande expirée.'; return list(); }
        }
      })();
    };
    const create = () => {
      let emoji = PEMOJIS[Math.floor(Math.random() * PEMOJIS.length)], color = PCOLORS[ME.profiles.length % PCOLORS.length];
      el.innerHTML = `<div class="who-inner"><span class="who-av big" id="nv-av" style="--pc:${color}">${emoji}</span><h1>Nouveau profil</h1>
        <input type="text" class="who-name" id="nv-name" placeholder="Prénom" maxlength="24">
        <div class="emoji-pick center">${PEMOJIS.map(e => `<button data-e="${e}" class="${e === emoji ? 'on' : ''}">${e}</button>`).join('')}</div>
        <div class="color-pick">${PCOLORS.map(c => `<button data-c="${c}" style="--pc:${c}" class="${c === color ? 'on' : ''}"></button>`).join('')}</div>
        <input class="pin-in small" id="nv-pin" inputmode="numeric" maxlength="4" placeholder="Code (facultatif)">
        <div class="row"><button class="btn ghost" id="who-back">Retour</button><button class="btn solid" id="nv-ok">Créer</button></div></div>`;
      const av = $('#nv-av', el);
      $$('[data-e]', el).forEach(b => b.onclick = () => { emoji = b.dataset.e; av.textContent = emoji; $$('[data-e]', el).forEach(x => x.classList.toggle('on', x === b)); });
      $$('[data-c]', el).forEach(b => b.onclick = () => { color = b.dataset.c; av.style.setProperty('--pc', color); $$('[data-c]', el).forEach(x => x.classList.toggle('on', x === b)); });
      $('#who-back', el).onclick = list;
      $('#nv-name', el).focus();
      $('#nv-ok', el).onclick = async () => {
        const name = $('#nv-name', el).value.trim(); if (!name) return $('#nv-name', el).focus();
        const pin = $('#nv-pin', el).value.replace(/\D/g, '');
        await fetch('/api/profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, emoji, color, pin, deviceName: DEV.name, kind: DEV.kind }) }).catch(() => { });
        done();
      };
    };
    list();
  });
}
async function switchProfile() {
  rxEnd('q');
  await fetch('/api/profiles/leave', { method: 'POST' }).catch(() => { });
  if (E.a.src && !E.a.paused) { E.pause(); setPaused(true, { silent: true }); }
  for (const k of SYNC_KEYS) { S[k] = structuredClone(EMPTY[k]); store.set(k, S[k]); }
  P.track = null; P.list = []; P.user = []; store.set('session', null);
  await loadMe();
  await whoListens();
  await syncInit();
  connectEvents();
  renderSidebar(); go({ v: 'home' }, { replace: true });
  toast(`Bienvenue ${USER} ${ME.profile.emoji}`, 'users');
}
function profileMenu(e) {
  const pr = ME?.profile; if (!pr) return go({ v: 'settings' });
  openMenu(e, [{ title: `${pr.emoji} ${pr.name}` },
    { ic: 'trophy', t: 'Mes succès', fn: () => go({ v: 'awards' }) },
    { ic: 'sparkle', t: 'Mes goûts', fn: () => go({ v: 'taste' }) },
    { ic: 'users', t: 'Changer de profil', fn: switchProfile },
    { ic: 'gear', t: 'Modifier le profil', fn: editProfileModal },
    { ic: 'devices', t: 'Mes appareils', fn: devicesModal },
    '-', { ic: 'gear', t: 'Réglages', fn: () => go({ v: 'settings' }) }]);
}
function editProfileModal() {
  const pr = ME.profile; let emoji = pr.emoji, color = pr.color;
  modal(`<h2>Mon profil</h2><input type="text" id="ep-name" value="${esc(pr.name)}" maxlength="24">
    <div class="emoji-pick">${PEMOJIS.map(e => `<button data-e="${e}" class="${e === emoji ? 'on' : ''}">${e}</button>`).join('')}</div>
    <div class="color-pick left">${PCOLORS.map(c => `<button data-c="${c}" style="--pc:${c}" class="${c === color ? 'on' : ''}"></button>`).join('')}</div>
    <div class="set-row" style="padding:12px 0 0"><div class="lab"><b>Code du profil</b><small>${pr.hasPin ? 'Un code protège ce profil.' : 'Sans code : un appareil de ton profil doit valider chaque nouvel appareil.'}</small></div><input class="pin-in small" id="ep-pin" inputmode="numeric" maxlength="4" placeholder="${pr.hasPin ? '••••' : 'Aucun'}"></div>
    <div class="row"><button class="btn ghost" data-close>Annuler</button><button class="btn solid" id="ep-ok">Enregistrer</button></div>`, m => {
    $$('[data-e]', m).forEach(b => b.onclick = () => { emoji = b.dataset.e; $$('[data-e]', m).forEach(x => x.classList.toggle('on', x === b)); });
    $$('[data-c]', m).forEach(b => b.onclick = () => { color = b.dataset.c; $$('[data-c]', m).forEach(x => x.classList.toggle('on', x === b)); });
    $('#ep-ok', m).onclick = async () => {
      const body = { name: $('#ep-name', m).value.trim(), emoji, color };
      const pin = $('#ep-pin', m).value.replace(/\D/g, ''); if (pin.length === 4) body.pin = pin;
      ME = await (await fetch(`/api/profiles/${pr.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
      applyProfileUI(); closeModal(); rerender(); toast('Profil mis à jour', 'check');
    };
  });
}
function approveModal(title, sub, code, onAnswer) {
  modal(`<h2>${esc(title)}</h2><p style="color:var(--sub);line-height:1.6">${sub}</p><div class="jam-code big" style="justify-content:center;margin:18px 0">${code.split('').map(c => `<span>${c}</span>`).join('')}</div>
    <p style="color:var(--dim);font-size:13px;text-align:center">Autorise seulement si ce code s'affiche aussi sur l'autre appareil.</p>
    <div class="row"><button class="btn ghost" id="ap-no">Refuser</button><button class="btn solid" id="ap-ok">Autoriser</button></div>`, m => {
    $('#ap-no', m).onclick = () => { onAnswer(false); closeModal(); };
    $('#ap-ok', m).onclick = () => { onAnswer(true); closeModal(); };
  });
}
/* ---- envoyer à un autre profil ---- */
function shareTo(kind, item) {
  const others = (ME?.profiles || []).filter(x => x.id !== ME?.profile?.id);
  if (!others.length) return toast('Crée d\'abord un autre profil (Changer de profil → Nouveau profil)', 'users');
  const label = kind === 'podcast' ? `le podcast « ${item.title} »` : kind === 'track' ? `« ${item.title} »` : kind === 'playlist' ? `la playlist « ${item.name} »` : kind === 'album' ? `l'album « ${item.title} »` : item.name;
  modal(`<h2>Envoyer ${esc(label)}</h2><div class="share-list">${others.map(x => `<button class="share-p" data-to="${x.id}" style="--pc:${x.color}"><span class="who-av">${esc(x.emoji)}</span><b>${esc(x.name)}</b>${icon('chev-right')}</button>`).join('')}</div>
    <input type="text" id="sh-note" placeholder="Un petit mot (facultatif)" maxlength="200" style="margin-top:14px"><div class="row"><button class="btn ghost" data-close>Annuler</button></div>`, m => {
    $$('[data-to]', m).forEach(b => b.onclick = async () => {
      const r = await fetch('/api/share', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: b.dataset.to, kind, item, note: $('#sh-note', m).value }) });
      closeModal(); if (r.ok && kind === 'track') rxFeel('share', item);
      toast(r.ok ? `Envoyé à ${others.find(x => x.id === b.dataset.to).name} ✓` : 'Envoi impossible', r.ok ? 'check' : 'close');
    });
  });
}
function inboxOpen(it) {
  const x = it.item || {};
  if (it.kind === 'track') { playNow(x); }
  else if (it.kind === 'playlist') { playList(x.tracks || [], 0, x.name); }
  else if (it.kind === 'album') go({ v: 'album', id: x.id });
  else if (it.kind === 'artist') go({ v: 'artist', id: x.id });
  else if (it.kind === 'podcast') go({ v: 'podcast', id: x.id });
}
function inboxKeep(it) {
  const x = it.item || {};
  if (it.kind === 'track') { if (!isLiked(x.id)) toggleLike(x); }
  else if (it.kind === 'playlist') { const pl = createPlaylist(x.name, x.tracks || []); toast(`Playlist « ${pl.name} » ajoutée`, 'plus'); }
  else if (it.kind === 'album') { if (!isSavedAlbum(x.id)) toggleSaveAlbum(x); }
  else if (it.kind === 'artist') { if (!isFollowed(x.id)) toggleFollow(x); }
  else if (it.kind === 'podcast') { if (!isSubbed(x.id)) toggleSub(x); }
  inboxDrop(it);
}
function inboxDrop(it) { S.inbox = S.inbox.filter(y => y.id !== it.id); save('inbox'); rerender(); updateInboxBadge(); }
function updateInboxBadge() { $$('[data-nav=library]').forEach(n => n.classList.toggle('has-inbox', S.inbox.length > 0)); }
/* le lien avec le PC revient (même Wi-Fi retrouvé, PC rallumé) : on resynchronise tout seul */
let evDown = false, resyncT = null, pcWasOnline = null;
function resyncSoon() {
  clearTimeout(resyncT);
  resyncT = setTimeout(async () => {
    if (STANDALONE) {
      const st = await fetch('/api/native/pc').then(r => r.json()).catch(() => null);
      const on = !!st?.online, was = pcWasOnline; pcWasOnline = on;
      if (!on || was === true) return;                 // toujours hors ligne, ou rien n'a changé
    }
    try { if (!ME?.profile) await loadMe(); } catch { }
    await syncInit();
    renderSidebar(); updateInboxBadge();
    if (['library', 'collection'].includes(route.v) && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) rerender();
  }, 1200);
}
function connectEvents() {
  evSrc?.close();
  const appv = (window.AuraNative && AuraNative.versionCode) ? AuraNative.versionCode() : 0;
  evSrc = new EventSource(`/api/events?device=${encodeURIComponent(DEV.id)}&name=${encodeURIComponent(DEV.name)}&kind=${DEV.kind}${appv ? '&appv=' + appv : ''}`);
  evSrc.onopen = () => { setSync(true); reportState(); if (evDown) { evDown = false; resyncSoon(); } };
  evSrc.onerror = () => { setSync(false); evDown = true; };
  evSrc.onmessage = e => { try { onEvent(JSON.parse(e.data)); } catch (err) { console.error(err); } };
}
function onEvent(m) {
  if (m.type === 'jam-link') return auraJoin(m.url);
  if (m.type === 'song-link') return auraSon(m.id);
  if (JR && !m.away && /^(jam|react|cmd)/.test(m.type)) return;                    // je suis dans la Jam de quelqu'un d'autre
  if (!JAMS && /^(jam-|react)/.test(m.type)) return;                               // Jam d'un autre profil de ce PC
  if (m.type === 'taste') return rxSyncSoon(800);
  if (m.type === 'devices') return onDevices(m);
  if (m.type === 'lib' && m.from !== DEV.id && syncKeys().includes(m.key)) {
    if (m.key === 'stats') return statMerge(m.value);
    syIn(m);
    if (m.key === 'hist') return histTake(m.value);
    S[m.key] = m.value; store.set(m.key, m.value);
    // écoutes, compteurs, positions… changent à chaque titre : on les garde sans redessiner la page
    if (['hist', 'recents', 'plays', 'epPos', 'searches', 'downloads'].includes(m.key)) return;
    if (m.key === 'playlists') syncOffline();
    renderSidebar(); updateInboxBadge();
    if (P.track) renderNowPlaying(false);
    const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
    if (!typing && ['home', 'library', 'collection'].includes(route.v)) rerender();
    $('.avatar')?.classList.remove('pulse'); void $('.avatar')?.offsetWidth; $('.avatar')?.classList.add('pulse');
    return;
  }
  if (m.type === 'revoked' && IS_LAN) return location.reload();
  if (m.type === 'join-request') return approveModal(`${m.name} veut rejoindre ton profil`, `Un ${m.kind === 'phone' ? 'téléphone' : 'appareil'} demande à utiliser ta musique, tes playlists et à piloter ta lecture.`, m.code,
    ok => fetch(`/api/profiles/join/${m.id}/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok }) }));
  if (m.type === 'pair-request') return approveModal(`${m.name} veut se connecter à Nightloop`, 'Un nouvel appareil (appli Nightloop) demande l\'accès à ce PC.', m.code,
    ok => fetch(`/api/pair/answer/${m.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok }) }));
  if (m.type === 'join-done' || m.type === 'pair-done') { if (!$('#ap-ok')) return; return closeModal(); }
  if (m.type === 'unlinked') { toast('Cet appareil a été retiré de ton profil', 'users'); return switchProfile(); }
  if (m.type === 'profile') { if (ME) { ME.profile = m.profile; applyProfileUI(); } return; }
  if (m.type === 'shared') return toast(`${m.emoji || ''} ${m.from} t'a envoyé ${m.kind === 'podcast' ? `le podcast « ${m.item?.title} »` : m.kind === 'track' ? `« ${m.item?.title} »` : m.kind === 'playlist' ? `la playlist « ${m.item?.name} »` : m.kind === 'album' ? `l'album « ${m.item?.title} »` : m.item?.name}`, 'sparkle', m.kind === 'track' ? m.item : null, { label: 'Voir', fn: () => go({ v: 'library' }) });
  if (m.type === 'cmd') return handleCmd(m);
  if (m.type === 'hotkey') return onHotkey(m.k);
  if (m.type === 'jam') return onJam(m.jam);
  if (m.type === 'jam-chat') return onJamChat(m.msg);
  if (m.type === 'react') return floatEmoji(m.emoji, m.by);
  if (m.type === 'jam-recap') return onJamRecap(m.recap);
  if (m.type === 'jam-game') return onJamGame(m);
  if (m.type === 'jam-game-answer') return gameVote(m.gid, m.n, m.i, m);
  if (m.type === 'tv-error') toast(`${m.name} n'a pas pu lire ce son. Vérifie qu'elle est allumée.`, 'close');
  if (m.type === 'jam-event') {
    onJamPlusEvent(m);
    if (m.kind === 'join') toast(`${m.by.emoji} ${m.by.name} a rejoint la Jam`, 'users');
    if (m.kind === 'add' && jamGuest() && m.by.name !== jamProfile().name) toast(`${m.by.name} a ajouté « ${m.track.title} »`, 'users', m.track);
  }
}
function onDevices(m) {
  if (GUEST) return;
  if (JR) { devices = m.devices.filter(d => d.id !== DEV.id); activeId = m.active; return; }
  const wasRemote = !!remoteDev();
  const known = new Set(devices.map(d => d.id));
  devices = m.devices.filter(d => d.id !== DEV.id);
  const before = activeId; activeId = m.active;
  // un nouvel appareil vient de se connecter
  devices.forEach(d => { if (!known.has(d.id) && booted && d.kind !== 'tv') { toast(`${d.name} est connecté`, d.kind === 'phone' ? 'phone' : 'devices'); $('#pair-wait')?.classList.add('ok'); } });
  // un autre appareil a pris la main -> on se tait ici
  if (S.settings.linked && activeId && activeId !== DEV.id && before !== activeId && E.a.src && !E.a.paused) {
    S._resumeAt = E.a.currentTime; E.pause();
    toast(`La lecture continue sur ${devices.find(d => d.id === activeId)?.name || 'un autre appareil'}`, 'devices');
  }
  const rd = remoteDev();
  if (rd) applyRemoteState(rd);
  else if (wasRemote) { S._resumeAt = remoteTime(); M = null; setPaused(true, { silent: true }); syncModeButtons(); refreshRightPanel(); }
  updateRemoteUI();
  if ($('#dev-list')) $('#dev-list').innerHTML = devicesHTML();
}
function applyRemoteState(d) {
  const s = d.state, changed = P.track?.id !== s.track.id;
  P.track = s.track; P.ctxName = s.ctxName || '';
  M = { t: s.t || 0, rx: performance.now(), paused: !!s.paused, dur: s.duration || s.track.duration, up: s.up || [], shuffle: s.shuffle, repeat: s.repeat, volume: s.volume };
  setPaused(M.paused, { silent: true });
  if (M.volume != null) setSlider($('#vol'), M.volume);
  syncModeButtons();
  if (changed) {
    renderNowPlaying(true); loadLyrics(s.track);
    getColors(s.track).then(c => P.track?.id === s.track.id && applyColors(c));
  } else if (rpTab === 'queue') refreshRightPanel();
}
function updateRemoteUI() {
  const rd = remoteDev(), bar = $('#remote-bar');
  document.body.classList.toggle('remote-mode', !!rd);
  if (rd) { bar.querySelector('.rb-lab').textContent = jamGuest() ? 'Jam de ' : 'Lecture sur '; bar.querySelector('b').textContent = rd.name; $('#remote-listen').textContent = jamGuest() ? (jamFollow ? 'Options' : 'Écouter aussi ici') : 'Écouter ici'; }
  const n = devices.length;
  $$('#btn-devices, #np-devices').forEach(b => { b.classList.toggle('on', !!rd); b.classList.toggle('has-dev', n > 0); });
}
async function handleCmd(m) {
  FORCE_LOCAL = true;
  try {
    const d = m.data || {};
    switch (m.cmd) {
      case 'toggle': togglePlay(); break;
      case 'next': next(); break;
      case 'prev': prev(); break;
      case 'seek': seekAbs(d.t); break;
      case 'volume': S.settings.volume = clamp(d.v, 0, 1); S.settings.muted = false; applyVolume(); save('settings'); reportState(); break;
      case 'shuffle': toggleShuffle(); break;
      case 'repeat': cycleRepeat(); break;
      case 'play-list': playList(d.list, d.idx, d.ctxName, d.ctxRoute); break;
      case 'queue':
        if (d.jam) { P.user.push(slim(d.track)); reportState(); refreshRightPanel(); toast(`${m.fromName} a ajouté « ${d.track.title} »`, 'users', d.track); jamSort(); if (!P.track) next(); }
        else d.now ? playNow(d.track) : addToQueue(d.track, d.front);
        break;
      case 'jam-front': jamFront(d.track); break;
      case 'queue-play': playFromQueue(d.i); break;
      case 'queue-remove': removeFromQueue(d.i); break;
      case 'queue-move': moveInQueue(d.from, d.to); break;
      case 'radio': startRadio(d.track); break;
      case 'transfer-to': transferTo(d.to); break;
      case 'play-session': applySession(d); toast(`Lecture reprise depuis ${m.fromName}`, 'devices', d.track); break;
    }
  } finally { FORCE_LOCAL = false; }
}
function snapshot() {
  return { track: P.track, list: P.list.slice(0, 300), order: P.order.slice(0, 300), pos: P.pos, user: P.user, ctxName: P.ctxName, ctxRoute: P.ctxRoute, t: E.a.src ? E.a.currentTime : (S._resumeAt || 0) };
}
function transferTo(id) {
  if (!P.track || remoteDev()) return;
  sendCmd(id, 'play-session', snapshot());
  if (E.a.src && !E.a.paused) { S._resumeAt = E.a.currentTime; E.pause(); }
  setPaused(true, { silent: true });
  toast(`Lecture envoyée sur ${devices.find(d => d.id === id)?.name || 'l\'autre appareil'}`, 'devices');
}
function applySession(s) {
  if (!s?.track) return;
  Object.assign(P, { list: s.list?.length ? s.list : [s.track], order: s.order?.length ? s.order : [0], pos: s.pos || 0, user: s.user || [], ctxName: s.ctxName || '', ctxRoute: s.ctxRoute || null });
  activeId = DEV.id; M = null; updateRemoteUI();
  playTrack(s.track, { startAt: s.t || 0, fade: .6 });
}
function listenHere() {
  E.ensure();
  if (jamGuest()) return jamModal();   // on profite du clic pour débloquer l'audio de cet appareil
  const rd = remoteDev(); if (!rd) return;
  sendCmd(rd.id, 'transfer-to', { to: DEV.id });
  toast(`Transfert depuis ${rd.name}…`, 'devices');
}

/* ---- fenêtre « Appareils » ---- */
function devIcon(kind) { return icon(kind === 'phone' ? 'phone' : kind === 'tv' ? 'tv' : 'laptop'); }
function devicesHTML() {
  const meActive = !remoteDev() && P.track;
  const me = `<div class="dev-row me ${meActive ? 'active' : ''}"><div class="dev-ic">${devIcon(DEV.kind)}</div><div class="dev-txt"><b>${esc(DEV.name)} <small>· cet appareil</small></b>
      <span>${meActive ? (P.paused ? 'En pause' : '<span class="eq" style="display:inline-flex;height:10px;margin-right:6px"><i></i><i></i><i></i><i></i></span>En écoute ici') + ' · ' + esc(P.track.title) : 'Prêt'}</span></div></div>`;
  const others = devices.map(d => {
    const st = d.state, isAct = d.id === activeId;
    return `<div class="dev-row ${isAct ? 'active' : ''}" data-dev="${d.id}"><div class="dev-ic">${devIcon(d.kind)}</div>
      <div class="dev-txt"><b>${esc(d.name)}</b><span>${st?.track ? `${st.paused ? 'En pause' : '▶ En lecture'} · ${esc(st.track.title)}` : d.kind === 'tv' ? 'Télé ou enceinte du réseau' : 'Connecté'}</span></div>
      <div class="dev-acts">
        ${st?.track ? `<button class="icon-btn sm" data-dcmd="prev" data-tip="Précédent">${icon('prev')}</button><button class="icon-btn sm" data-dcmd="toggle" data-tip="${st.paused ? 'Lecture' : 'Pause'}">${icon(st.paused ? 'play' : 'pause')}</button><button class="icon-btn sm" data-dcmd="next" data-tip="Suivant">${icon('next')}</button>` : ''}
        ${st?.track ? `<button class="btn small" data-dpull>Écouter ici</button>` : ''}
        ${P.track && !remoteDev() ? `<button class="btn small" data-dpush>Envoyer ici</button>` : ''}
      </div></div>`;
  }).join('');
  return me + (others || `<div class="dev-empty">Aucun autre appareil connecté.<br>Ouvre Nightloop sur ton téléphone (même Wi-Fi) pour le voir ici.</div>`);
}
function devicesModal() {
  if (!GUEST) fetch('/api/tv/scan', { method: 'POST' }).catch(() => { });   // cherche les télés allumées
  modal(`<h2 style="display:flex;align-items:center;gap:10px">${icon('devices')} Appareils</h2>
    <div id="dev-list" class="dev-list">${devicesHTML()}</div>
    <div class="set-row" style="padding:16px 4px 0"><div class="lab"><b>Contrôle partagé</b><small>Un seul appareil joue ; les boutons des autres le pilotent (pause, suivant…).</small></div><button class="switch ${S.settings.linked ? 'on' : ''}" id="dev-linked"></button></div>
    <div class="row" style="justify-content:space-between">${!IS_LAN && !STANDALONE ? `<button class="btn" id="dev-pair">${icon('phone')}Connecter un téléphone</button>` : isMobile() && deckOk() ? `<button class="btn" id="dev-deck">${icon('phone')}Mode paysage</button>` : '<span></span>'}<button class="btn solid" data-close>Fermer</button></div>`, m => {
    $('#dev-pair', m)?.addEventListener('click', pairModal);
    $('#dev-deck', m)?.addEventListener('click', () => { closeModal(); deckOpen(); });
    $('#dev-linked', m).onclick = e => { S.settings.linked = !S.settings.linked; e.currentTarget.classList.toggle('on'); save('settings'); onDevices({ devices: [...devices], active: activeId }); };
    m.addEventListener('click', e => {
      const row = e.target.closest('[data-dev]'); if (!row) return;
      const id = row.dataset.dev;
      const c = e.target.closest('[data-dcmd]'); if (c) { sendCmd(id, c.dataset.dcmd); return; }
      if (e.target.closest('[data-dpull]')) { E.ensure(); sendCmd(id, 'transfer-to', { to: DEV.id }); closeModal(); }
      if (e.target.closest('[data-dpush]')) { transferTo(id); closeModal(); }
    });
  });
}
async function pairModal() {
  modal(`<h2>Connecter un téléphone</h2><div class="pair-box"><div class="qr sk" id="pair-qr"></div>
    <ol class="pair-steps"><li>Connecte ton téléphone au <b>même Wi-Fi</b> que ce PC.</li><li>Ouvre l'<b>appareil photo</b> et vise ce QR code.</li><li>Touche le lien : Nightloop s'ouvre, déjà synchronisé ✨</li></ol>
    <div class="pair-url" id="pair-url"></div><div class="pair-wait" id="pair-wait"><span class="dot"></span><span class="w">En attente du téléphone…</span><span class="k">Connecté ✓</span></div></div>
    <div class="row"><button class="btn solid" data-close>Fermer</button></div>`);
  try {
    const r = await api('/api/pair');
    $('#pair-qr').classList.remove('sk');
    $('#pair-qr').innerHTML = r.svg || '';
    $('#pair-url').innerHTML = `Ou tape cette adresse dans Chrome :<br><code>${esc(r.url)}</code>`;
  } catch { $('#pair-url').textContent = 'Impossible de générer le QR code.'; }
}

/* ============================ JAM (écouter ensemble) ============================ */
const REACTS = ['🔥', '❤️', '😂', '🙌', '🎉', '💃'];
let jamFollow = store.get('jamFollow', false);
function jamPost(path, body = {}) {
  return fetch(jamUrl(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gid: JID(), ...body }) })
    .then(r => { if (!r.ok) throw r; return r.json(); });
}
function guestAction(cmd, d = {}) {
  if (['play-list', 'queue', 'radio'].includes(cmd)) {
    const t = cmd === 'play-list' ? d.list[Math.max(0, d.idx)] : d.track;
    if (!t) return true;
    jamPost('add', { track: slim(t) }).then(() => toast(`« ${t.title} » ajouté à la Jam`, 'users', t, { label: '💌 Dédicace', fn: () => jamNoteModal(t) }))
      .catch(r => toast(r?.status === 429 ? `Attends qu'un de tes sons passe (${JAMS?.limit} en attente maximum)` : 'Impossible d\'ajouter ce titre', 'close'));
    return true;
  }
  if (['toggle', 'next', 'prev', 'seek'].includes(cmd)) {
    if (!jamCanControl()) { toast('L\'hôte ne t\'a pas donné le contrôle de la lecture', 'close'); return true; }
    jamPost('cmd', { cmd, data: d }).catch(() => toast('Action refusée', 'close'));
    return true;
  }
  toast('Action réservée à l\'hôte de la Jam', 'users');
  return true;
}
let JAM_SVG = null, JCHAT = [], JTRK = new Map();
const jamMe = () => jamGuest() ? JAMS?.guests.find(g => g.id === JID()) || null : null;
const jamCanControl = () => !jamGuest() || !!(jamMe()?.control ?? JAMS?.control);
function onJam(j) {
  if (j?.profile && !jamGuest() && ME?.profile && ME.profile.id !== j.profile) j = null;      // Jam d'un autre profil de ce PC : elle se rejoint, elle ne se pilote pas
  const had = !!JAMS;
  if (j?.svg) JAM_SVG = j.svg;
  if (j?.chat) JCHAT = j.chat;
  if (!j) { JCHAT = []; JAM_SVG = null; }
  JAMS = j;
  if (j?.game !== undefined) { const gm = j.game; delete j.game; if (gm) onJamGame(gm); }
  document.body.classList.toggle('jam-on', !!j);
  const pill = $('#btn-jam');
  pill.querySelector('span').innerHTML = j ? `<i>Jam · </i>${j.guests.length + 1}` : 'Jam';
  pill.classList.toggle('live', !!j);
  if (jamGuest()) {
    if (!j && JR) { if (!had) return; const r = JRECAP; JRECAP = null; jamLeave(true); modal(r ? recapHTML(r) : '<h2>La Jam est terminée 👋</h2><div class="row"><button class="btn solid" data-close>OK</button></div>'); return; }
    if (!j) { if (had) { E.pause(); setPaused(true, { silent: true }); $('#game')?.remove(); modal(JRECAP ? recapHTML(JRECAP) : `<h2>La Jam est terminée 👋</h2><p style="color:var(--sub)">Merci d'avoir mis l'ambiance !</p><div class="row"><a class="btn solid" href="/jam/leave">OK</a></div>`); } jamPlusOn(null); return; }
    const rd = remoteDev();
    if (rd) applyRemoteState(rd); else { M = null; setPaused(true, { silent: true }); }
    updateRemoteUI();
  }
  if ($('#jam-body')) updateJam();
  jamPlusOn(j);
}
async function jamModal() {
    modal(`<div id="jam-body" class="jam-body"></div>`);
  if (JAMS) { try { const r = await jamGet(); if (r) { JAMS = null; onJam(r); } } catch { } }
  renderJamBody();
}
function reactBarHTML() { return `<div class="react-row">${REACTS.map(e => `<button class="react-btn" data-react="${e}">${e}</button>`).join('')}</div>`; }
function jamTrack(t) { if (t?.id) JTRK.set(t.id, t); return t; }
function jamBy(t) { return t.by || JAMS?.tracks?.[t.id]?.by || ''; }
function voteHTML(t) {
  const vs = JAMS?.votes?.[t.id] || {}, vals = Object.values(vs), up = vals.filter(v => v > 0).length, dn = vals.filter(v => v < 0).length, mine = vs[JID()] || 0;
  return `<div class="jvote" data-tid="${esc(t.id)}"><button class="jv up ${mine > 0 ? 'on' : ''}" data-v="1" title="J'aime">👍<span>${up || ''}</span></button><button class="jv dn ${mine < 0 ? 'on' : ''}" data-v="-1" title="Bof">👎<span>${dn || ''}</span></button></div>`;
}
function jamRowHTML(t, cls = '') {
  jamTrack(t); const by = jamBy(t);
  return `<div class="jam-row ${cls}">${coverHTML(t)}<div class="jr-t"><div class="tt">${esc(t.title)}</div><div class="ta">${esc(t.artist || '')}${by ? ` · <span class="jr-by">ajouté par ${esc(by)}</span>` : ''}</div>${jamNoteHTML(t)}</div>${cls !== 'past' && jamCanNote(t) ? `<button class="jnote" data-jnote="${esc(t.id)}" title="Dédicace">💌</button>` : ''}${voteHTML(t)}</div>`;
}
function renderJamBody() {
  const b = $('#jam-body'); if (!b) return;
  const md = b.closest('.modal'), bd = b.closest('.backdrop');
  const closeBtns = () => $$('[data-close]', b).forEach(x => x.onclick = closeModal);
  if (!JAMS) {
    md.classList.remove('jam-wide');
    if (jamGuest()) { b.innerHTML = '<h2>Jam terminée</h2><div class="row"><button class="btn solid" data-close>Fermer</button></div>'; closeBtns(); return; }
    b.innerHTML = `<div class="jam-intro"><div class="jam-orb">${icon('users')}</div><h2>Écoutez et jouez ensemble</h2>
      <p>Chacun ajoute ses sons, vote, discute et joue au blind test. Tes amis rejoignent depuis leur appli Nightloop avec leur compte, ou en scannant le QR code.</p>
      <div class="jn-two"><button class="btn solid big" id="jam-start">${icon('sparkle')}Lancer une Jam</button><button class="btn big" data-jjoin>${icon('users')}Rejoindre une Jam</button></div>
      <label class="jn-priv"><span><b>Jam privée</b><small>Un mot de passe sera demandé pour la rejoindre sur le réseau.</small></span><input type="text" id="jam-pwd" maxlength="30" placeholder="Publique" autocomplete="off"></label></div>
      <div class="row"><button class="btn ghost" data-close>Fermer</button></div>`;
    closeBtns();
    $('#jam-start', b).onclick = async () => {
      const r = await fetch('/api/jam/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: DEV.id, pwd: $('#jam-pwd', b).value, card: myCard() }) }).catch(() => null);
      const j = await r?.json().catch(() => null);
      if (r?.status === 409) return toast(`${j?.name || 'Quelqu\'un'} a déjà une Jam en cours ici : rejoins-la`, 'users');
      if (!r?.ok || !j?.code) return toast(STANDALONE ? 'Pour lancer une Jam, allume Nightloop sur ton PC et relie ce téléphone (Réglages). Tu peux quand même en rejoindre un.' : 'Impossible de lancer la Jam', 'close');
      onJam(j); renderJamBody(); statBump('jamHost'); statSave(); toast('Jam lancée 🎉 Tes amis peuvent la rejoindre !', 'users');
    };
    return;
  }
  if (GUEST && !jamMe()) return renderJoinForm(b);
  if (JR && !jamMe()) { b.innerHTML = '<div class="pair-wait"><span class="dot"></span><span class="w">Connexion à la Jam…</span></div><div class="row"><button class="btn ghost" data-jleave>Quitter</button></div>'; jamPost('join', jamProfile()).then(j => { JAMS = null; onJam(jamClean(j)); }).catch(() => { }); return; }
  if (bd) delete bd.dataset.lock;
  md.classList.add('jam-wide');
  b.innerHTML = `<div class="jam-head"><h2 class="jam-title">${icon('users')} ${jamGuest() ? `Jam de ${esc(JAMS.hostName)}` : 'Ta Jam'} <span class="live-dot">EN DIRECT</span></h2>
      <div class="jam-head-act">${jamGuest() ? `${JR ? `<button class="btn ghost sm" data-go='{"v":"awards"}' data-close>${esc(jamMe().emoji)} ${esc(jamMe().name)}</button>` : `<button class="btn ghost sm" id="jam-rename">${esc(jamMe().emoji)} ${esc(jamMe().name)} · modifier</button>`}${jamLeaveBtn('ghost sm', 'Quitter')}` : `<button class="btn ghost sm" id="jam-tv-btn">📺 Grand écran</button><button class="btn ghost sm" id="jam-stop">${icon('close')}Terminer la Jam</button>`}<button class="icon-btn jam-x" data-close aria-label="Fermer">${icon('close')}</button></div></div>
    <div class="jam-cols">
      <section class="jam-col jam-left">
        ${jamGuest() ? `<div class="set-row jam-follow-row"><div class="lab"><b>Écouter aussi sur ce téléphone</b><small>Le son est synchronisé avec l'hôte.</small></div><button class="switch ${jamFollow ? 'on' : ''}" id="jam-follow"></button></div>
          <p class="jam-hint">🎵 Cherche un son et touche-le : il part directement dans la file de la Jam.</p>`
      : `<div class="jam-invite"><div class="qr" id="jam-qr">${JAM_SVG || ''}</div><div class="jam-code">${esc(JAMS.code).split('').map(c => `<span>${c}</span>`).join('')}</div>
          <p class="jam-hint">Scanne avec l'appareil photo (même Wi-Fi), ou ouvre :<br><code>${esc(JAMS.url)}</code></p>
          <label class="jn-priv"><span><b>${JAMS.lock ? '🔒 Jam privée' : 'Jam publique'}</b><small>Visible dans « Rejoindre une Jam ». Mets un mot de passe pour la rendre privée.</small></span><input type="text" id="jam-pwd" maxlength="30" placeholder="${JAMS.lock ? '••••' : 'Aucun'}" autocomplete="off"></label></div>`}
        <div class="jam-sec-h"><b>Participants</b>${jamGuest() ? '' : `<label class="jam-all"><small>Tous contrôlent</small><button class="switch sm ${JAMS.control ? 'on' : ''}" id="jam-ctl" title="Donner ou retirer le contrôle de la lecture à tout le monde"></button></label>`}</div>
        <div id="jam-people" class="jam-plist"></div>
        ${jamGuest() ? '' : jamOptsHTML()}
      </section>
      <section class="jam-col jam-mid">
        <div id="jam-now"></div>
        <div class="jam-sec-h"><b>À suivre</b><small id="jam-up-n"></small></div>
        <div id="jam-up" class="jam-up"></div>
        <details class="jam-played"><summary>Déjà joués</summary><div id="jam-played"></div></details>
      </section>
      <section class="jam-col jam-right">
        <div class="jam-tabs"><button class="on" data-jtab="chat">Chat</button><button data-jtab="games">Jeux</button><button data-jtab="poll">Votes</button><button data-jtab="board">Top DJ</button></div>
        <div class="jam-pane" id="jam-chat-pane"><div id="jam-chat" class="jam-chat"></div>${reactBarHTML()}
          <form id="jam-chat-f" class="jam-chat-f"><input type="text" id="jam-msg" placeholder="Écris un message…" maxlength="300" autocomplete="off" enterkeyhint="send"><button class="btn solid sm" type="submit">Envoyer</button></form></div>
        <div class="jam-pane" id="jam-board-pane" hidden><div id="jam-board"></div></div>
        <div class="jam-pane" id="jam-games-pane" hidden><div id="jam-games"></div></div>
        <div class="jam-pane" id="jam-poll-pane" hidden>${pollFormHTML()}</div>
      </section>
    </div>`;
  closeBtns();
  $$('[data-jtab]', b).forEach(x => x.onclick = () => {
    $$('[data-jtab]', b).forEach(y => y.classList.toggle('on', y === x));
    for (const k of ['chat', 'board', 'games', 'poll']) $(`#jam-${k}-pane`, b).hidden = x.dataset.jtab !== k;
  });
  $('#jam-chat-f', b).onsubmit = e => {
    e.preventDefault(); const inp = $('#jam-msg', b), text = inp.value.trim(); if (!text) return;
    inp.value = ''; jamPost('chat', { text }).catch(() => { toast('Message non envoyé', 'close'); inp.value = text; });
  };
  if (jamGuest()) {
    $('#jam-follow', b).onclick = e => { E.ensure(); jamFollow = !jamFollow; store.set('jamFollow', jamFollow); e.currentTarget.classList.toggle('on', jamFollow); followTick(); };
    $('#jam-rename', b)?.addEventListener('click', () => renderJoinForm(b, true));
  } else {
    $('#jam-ctl', b).onclick = e => { const on = !JAMS.control; e.currentTarget.classList.toggle('on', on); fetch('/api/jam/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ control: on }) }); };
    $('#jam-pwd', b).onchange = e => { const pwd = e.target.value.trim(); jamSet({ pwd }); JAMS.lock = !!pwd; $('.jn-priv b', b).textContent = pwd ? '🔒 Jam privée' : 'Jam publique'; toast(pwd ? 'Mot de passe activé 🔒' : 'Jam publique : ouverte à tout le réseau', 'users'); };
    $('#jam-stop', b).onclick = () => { fetch('/api/jam/stop', { method: 'POST' }); onJam(null); closeModal(); toast('Jam terminée', 'users'); };
    if (!JAM_SVG) api('/api/jam').then(r => { if (r?.svg) { JAM_SVG = r.svg; const q = $('#jam-qr'); if (q) q.innerHTML = r.svg; } }).catch(() => { });
  }
  bindJamPlus(b);
  updateJam(); renderChat();
}
function updateJam() {
  const b = $('#jam-body'); if (!b) return;
  if (!$('#jam-up', b) || !JAMS || (jamGuest() && !jamMe())) { if (!$('#jam-name', b)) renderJamBody(); return; }
  const st = JAMS.state;
  // participants
  const all = [{ id: JAMS.host, name: JAMS.hostName, emoji: JAMS.hostEmoji || '👑', host: true, card: JAMS.hostCard }, ...JAMS.guests];
  $('#jam-people', b).innerHTML = all.map(g => `<div class="jam-pr" ${g.card ? `data-card="${esc(g.host ? 'host' : g.id)}"` : ''}><span class="jam-av sm ${g.card?.frame ? 'fr-' + esc(g.card.frame) : ''}">${esc(g.emoji)}</span><div class="jp-n"><b>${esc(g.name)}${lvlChip(g.card)}${g.id === JID() && jamGuest() ? ' <em>(toi)</em>' : ''}</b><small>${g.card?.title ? esc(g.card.title) + ' · ' : ''}${g.host ? 'Hôte' : g.control ? 'Peut contrôler la lecture' : 'Ajoute des sons et vote'}</small></div>${!jamGuest() && !g.host ? `<button class="switch sm ${g.control ? 'on' : ''}" data-jctl="${esc(g.id)}" title="Contrôle de la lecture (pause, suivant…)"></button>` : ''}</div>`).join('')
    + (JAMS.guests.length ? '' : `<p class="jam-hint pulse-txt">En attente de tes amis…</p>`);
  const ctl = $('#jam-ctl', b); if (ctl) ctl.classList.toggle('on', !!JAMS.control);
  const q = $('#jam-qr', b); if (q && !q.innerHTML && JAM_SVG) q.innerHTML = JAM_SVG;
  // en cours
  $('#jam-now', b).innerHTML = st?.track ? `<div class="jam-now">${coverHTML(jamTrack(st.track))}<div class="jn-t"><small>${st.paused ? 'En pause' : 'En cours'}${jamBy(st.track) ? ` · ajouté par ${esc(jamBy(st.track))}` : ''}</small><div class="tt">${esc(st.track.title)}</div><div class="ta">${esc(st.track.artist || '')}</div>${jamNoteHTML(st.track)}<div class="jn-act">${voteHTML(st.track)}${skipHTML()}</div></div></div>`
    : `<div class="jam-now empty"><p class="jam-hint">${jamGuest() ? 'L\'hôte n\'a encore rien lancé.' : 'Lance un son pour démarrer la Jam.'}</p></div>`;
  // à suivre
  const up = (st?.up || []).slice(0, 12);
  $('#jam-up-n', b).textContent = st?.up?.length ? `${st.up.length} titre${st.up.length > 1 ? 's' : ''}` : '';
  $('#jam-up', b).innerHTML = up.length ? up.map((t, i) => jamRowHTML(t, i < 3 ? 'soon' : '')).join('') : `<p class="jam-hint">La file est vide : ajoutez des sons !</p>`;
  const played = (JAMS.played || []).filter(t => t.id !== st?.track?.id).reverse();
  $('#jam-played', b).innerHTML = played.length ? played.map(t => jamRowHTML(t, 'past')).join('') : '<p class="jam-hint">Rien pour l\'instant.</p>';
  // classement
  const board = JAMS.board || [];
  const tops = Object.values(JAMS.tracks || {}).map(t => ({ t, s: Object.values(JAMS.votes?.[t.id] || {}).reduce((a, v) => a + v, 0), n: Object.keys(JAMS.votes?.[t.id] || {}).length })).filter(x => x.n).sort((a, c) => c.s - a.s).slice(0, 5);
  $('#jam-board', b).innerHTML = `<div class="jam-sec-h"><b>Meilleurs DJ</b><small>selon vos votes</small></div>`
    + (board.length ? board.map((e, i) => `<div class="jam-br ${i < 3 ? 'podium' : ''}"><span class="rk">${['🥇', '🥈', '🥉'][i] || i + 1}</span><span class="jam-av sm">${esc(e.emoji)}</span><div class="jp-n"><b>${esc(e.name)}</b><small>${e.adds} ajout${e.adds > 1 ? 's' : ''} · 👍 ${e.up} · 👎 ${e.down}</small></div><span class="sc ${e.score < 0 ? 'neg' : ''}">${e.score > 0 ? '+' : ''}${e.score}</span></div>`).join('')
      : '<p class="jam-hint">Votez 👍 ou 👎 sur les sons pour lancer le classement.</p>')
    + (tops.length ? `<div class="jam-sec-h" style="margin-top:16px"><b>Sons préférés</b></div>` + tops.map(x => jamRowHTML(x.t, 'past')).join('') : '');
  updateJamPlus(b);
}
function chatMsgHTML(m) {
  const tm = new Date(m.at * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return `<div class="jm ${m.gid === JID() ? 'me' : ''}"><span class="jam-av xs">${esc(m.emoji)}</span><div class="jm-b"><small>${esc(m.name)}${m.host ? ' · hôte' : ''} · ${tm}</small><p>${esc(m.text)}</p></div></div>`;
}
function renderChat() {
  const c = $('#jam-chat'); if (!c) return;
  c.innerHTML = JCHAT.length ? JCHAT.map(chatMsgHTML).join('') : '<p class="jam-hint jam-chat-empty">Dis bonjour à tout le monde 👋</p>';
  c.scrollTop = c.scrollHeight;
}
function onJamChat(m) {
  JCHAT.push(m); if (JCHAT.length > 150) JCHAT.shift();
  const c = $('#jam-chat');
  updateTV();
  if (c) {
    $('.jam-chat-empty', c)?.remove();
    const near = c.scrollHeight - c.scrollTop - c.clientHeight < 80;
    c.insertAdjacentHTML('beforeend', chatMsgHTML(m));
    if (near || m.gid === JID()) c.scrollTop = c.scrollHeight;
  } else if (m.gid !== JID()) toast(`${m.emoji} ${m.name} : ${m.text.slice(0, 80)}`, 'users', null, { label: 'Répondre', fn: jamModal });
}
document.addEventListener('click', e => {
  const v = e.target.closest('.jvote .jv');
  if (v) {
    const tid = v.closest('.jvote').dataset.tid, t = JTRK.get(tid); if (!t || !JAMS) return;
    const want = +v.dataset.v, mine = JAMS.votes?.[tid]?.[JID()] || 0, nv = mine === want ? 0 : want;
    JAMS.votes = JAMS.votes || {}; const vs = JAMS.votes[tid] = { ...(JAMS.votes[tid] || {}) };
    if (nv) vs[JID()] = nv; else delete vs[JID()];
    updateJam();
    rxFeel((nv || -mine) > 0 ? 'vote' : 'unvote', t);
    jamPost('vote', { track: slim(t), v: nv }).catch(() => toast('Vote non pris en compte', 'close'));
    return;
  }
  const c = e.target.closest('[data-jctl]');
  if (c && JAMS) {
    const g = JAMS.guests.find(x => x.id === c.dataset.jctl); if (!g) return;
    g.control = !g.control; c.classList.toggle('on', g.control);
    fetch('/api/jam/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gid: g.id, control: g.control }) });
    toast(g.control ? `${g.name} peut contrôler la lecture` : `${g.name} ne peut plus contrôler la lecture`, 'users');
  }
});
function renderJoinForm(b, editing = false) {
  b.closest('.modal')?.classList.remove('jam-wide');
  const bd = b.closest('.backdrop'); if (bd && !editing) bd.dataset.lock = '1';   // on ne ferme pas par erreur avant d'avoir mis son nom
  const me = jamMe(), n0 = me?.name || store.get('jamName', ''), em = me?.emoji || store.get('jamEmoji', '🎧');
  const emojis = ['🎧', '🦊', '🐼', '🦄', '🐸', '🐯', '👽', '🤖', '🍉', '⚡', '🔥', '🌈'];
  b.innerHTML = `<h2>${editing ? 'Ton profil dans la Jam' : `Rejoindre la Jam de ${esc(JAMS.hostName)} 🎶`}</h2>
    <p class="jam-hint" style="text-align:left">Ton prénom et ton avatar s'affichent quand tu ajoutes un son, votes ou écris dans le chat.</p>
    <input type="text" id="jam-name" placeholder="Ton prénom" maxlength="24" value="${esc(n0 === 'Un ami' ? '' : n0)}" autocomplete="given-name" autocapitalize="words" enterkeyhint="go">
    <div class="emoji-pick">${emojis.map(e => `<button type="button" class="${e === em ? 'on' : ''}" data-e="${e}">${e}</button>`).join('')}</div>
    <div class="row">${editing ? '<button class="btn ghost" id="jam-cancel">Annuler</button>' : ''}<button class="btn solid" id="jam-go">${editing ? 'Enregistrer' : 'C\'est parti'}</button></div>`;
  let pick = em;
  $$('[data-e]', b).forEach(x => x.onclick = () => { pick = x.dataset.e; $$('[data-e]', b).forEach(y => y.classList.toggle('on', y === x)); });
  const inp = $('#jam-name', b);
  if (!matchMedia('(pointer: coarse)').matches) inp.focus();
  const ok = () => {
    const nm = inp.value.trim();
    if (!nm) { inp.classList.remove('shake'); void inp.offsetWidth; inp.classList.add('shake'); inp.focus(); return toast('Écris ton prénom 🙂', 'users'); }
    E.ensure(); inp.blur();
    store.set('jamName', nm); store.set('jamEmoji', pick); USER = nm;
    if (location.search) history.replaceState(null, '', '/');
    jamPost('join', { name: nm, emoji: pick }).then(j => { JAMS = null; onJam(j); renderJamBody(); if (!editing) toast('Bienvenue dans la Jam 🎉', 'users'); }).catch(() => toast('Impossible de rejoindre la Jam', 'close'));
  };
  $('#jam-go', b).onclick = ok; inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
  if (editing) $('#jam-cancel', b).onclick = () => renderJamBody();
}
function floatEmoji(e, by) {
  const el = document.createElement('div'); el.className = 'float-emoji';
  el.innerHTML = `<span>${esc(e)}</span>${by?.name ? `<small>${esc(by.name)}</small>` : ''}`;
  el.style.left = (8 + Math.random() * 84) + 'vw';
  el.style.setProperty('--sway', (Math.random() * 120 - 60) + 'px');
  el.style.setProperty('--rot', (Math.random() * 50 - 25) + 'deg');
  document.body.appendChild(el); setTimeout(() => el.remove(), 3200);
}
function react(e) { floatEmoji(e, { name: '' }); jamPost('react', { emoji: e }).catch(() => { }); }
function followTick() {
  if (!jamGuest()) return;
  const s = JAMS?.state;
  if (!jamFollow || !s?.track || !M) { if (E.a.src && !E.a.paused) E.pause(); return; }
  const target = remoteTime();
  if (!srcIs(s.track.id)) { E.load(s.track, { startAt: target, fade: .6, autoplay: !M.paused }); return; }
  if (M.paused) { if (!E.a.paused) E.pause(); return; }
  if (E.a.paused) E.play();
  if (Math.abs(E.a.currentTime - target) > 1.2) E.a.currentTime = target;
}
setInterval(followTick, 1000);
function guestJoin() {
  const n = store.get('jamName', ''), em = store.get('jamEmoji', '🎧');
  if (n) USER = n;
  if (n && !new URLSearchParams(location.search).has('jam')) return jamPost('join', { name: n, emoji: em }).then(j => { JAMS = null; onJam(j); }).catch(() => { });
  jamModal();
}
document.addEventListener('click', e => { const r = e.target.closest('[data-react]'); if (r) react(r.dataset.react); });

/* ============================ APPLI ANDROID ============================ */
async function linkPcModal() {
  modal(`<h2>Relier à mon PC</h2><p style="color:var(--sub);line-height:1.6">Le téléphone et le PC doivent être sur le <b>même Wi-Fi</b>, avec Nightloop ouvert sur le PC.</p>
    <div id="pc-found" class="share-list" style="margin-top:14px"><div class="pair-wait"><span class="dot"></span><span class="w">Recherche de ton PC…</span></div></div>
    <div class="set-row" style="padding:14px 0 0"><div class="lab"><small>Pas trouvé ? Entre son adresse (affichée dans la fenêtre noire de Nightloop sur le PC)</small></div><input class="set-input" id="pc-ip" placeholder="192.168.1.x" inputmode="decimal"><button class="btn small" id="pc-ip-go">OK</button></div>
    <div class="row"><button class="btn ghost" data-close>Fermer</button></div>`, async m => {
    const start = async (host, port = '5173') => {
      const box = $('#pc-found', m);
      box.innerHTML = '<div class="pair-wait"><span class="dot"></span><span class="w">Connexion…</span></div>';
      const r = await fetch('/api/native/pc/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host, port, name: DEV.name }) }).then(x => x.json()).catch(() => ({}));
      if (!r.id) { box.innerHTML = '<p style="color:var(--sub)">PC injoignable. Vérifie que Nightloop est ouvert sur le PC et que vous êtes sur le même Wi-Fi.</p>'; return; }
      box.innerHTML = `<p style="color:var(--sub);text-align:center">Sur ton PC, une fenêtre vient de s'ouvrir.<br>Vérifie que le code est le même, puis clique <b>Autoriser</b> :</p><div class="jam-code big" style="justify-content:center;margin:14px 0">${r.code.split('').map(c => `<span>${c}</span>`).join('')}</div><p class="pulse-txt" style="text-align:center;color:var(--dim)">En attente…</p>`;
      for (let i = 0; i < 120; i++) {
        await sleep(1500);
        const st = await api(`/api/native/pc/pair/${r.id}`).catch(() => ({ state: 'err' }));
        if (st.state === 'ok') { closeModal(); return afterPcLinked(); }
        if (st.state === 'denied' || st.state === 'expired') { box.innerHTML = `<p style="color:var(--sub)">${st.state === 'denied' ? 'Refusé sur le PC.' : 'Délai dépassé.'} Réessaie.</p>`; return; }
        if (!document.body.contains(box)) return;
      }
    };
    $('#pc-ip-go', m).onclick = () => { const ip = $('#pc-ip', m).value.trim(); if (ip) start(ip); };
    const found = await api('/api/native/pc/discover').catch(() => []);
    const box = $('#pc-found', m); if (!box) return;
    box.innerHTML = found.length ? found.map(f => `<button class="share-p" data-host="${esc(f.host)}" data-port="${esc(f.port)}"><span class="who-av">${icon('laptop')}</span><b>${esc(f.name || 'PC')}</b><small style="color:var(--dim)">${esc(f.host)}</small>${icon('chev-right')}</button>`).join('')
      : '<p style="color:var(--sub)">Aucun PC trouvé automatiquement.</p>';
    $$('[data-host]', box).forEach(b => b.onclick = () => start(b.dataset.host, b.dataset.port));
  });
}
async function afterPcLinked() {
  toast('Relié à ton PC ✓', 'check');
  await loadMe().catch(() => { });
  if (!ME?.profile || ME.profile.id === 'local') await whoListens('Choisis ton profil sur le PC (ou crée-le).');
  await syncInit();
  connectEvents();
  renderSidebar(); go({ v: 'home' }, { replace: true });
}
function nativeMedia() {
  if (!window.AuraNative?.media) return;
  const t = P.track;
  try {
    AuraNative.media(JSON.stringify(t ? { title: t.title, artist: t.artist, album: t.album || P.ctxName || 'Nightloop', thumb: t.sq ? hiRes(t.thumb, 512) : t.thumb, playing: !P.paused, duration: duration() || t.duration || 0, position: curTime(), remote: remoteDev()?.name || '', rate: remoteDev() ? 1 : speedOf(t), liked: isLiked(t.id), mode: remoteDev() ? '' : playMode(), ep: !!t.ep } : {}));
    nativePlan();
  } catch { }
}
/* Android peut fermer la page (mémoire pleine) alors qu'elle joue la musique : l'appli garde la suite de la file pour continuer sans elle. */
let planSig = '', rescueBusy = false;
function nativePlan() {
  if (!AuraNative.queue || !P.track || rescueBusy) return;
  const one = S.settings.repeat === 'one', all = S.settings.repeat === 'all', left = P.order.slice(P.pos + 1, P.pos + 60).map(i => P.list[i]);
  const up = jamGuest() ? [] : [...P.user, ...left, ...(all ? P.order.slice(0, P.pos + 1).map(i => P.list[i]) : [])].filter(Boolean).slice(0, 60);
  const sig = [P.track.id, P.pos, up.length, up.map(t => t.id).join(), one, all, sleepAt, sleepEndOfTrack, S.settings.speed, S.settings.speedEp].join('|');
  if (sig === planSig) return; planSig = sig;
  const f = t => ({ id: t.id, title: t.title, artist: t.artist, album: t.album || P.ctxName || 'Nightloop', thumb: t.sq ? hiRes(t.thumb, 512) : t.thumb, duration: t.duration || 0, rate: speedOf(t), liked: isLiked(t.id), ep: !!t.ep });
  AuraNative.queue(JSON.stringify({ id: P.track.id, first: f(P.track), items: up.map(f), one, stopAt: sleepAt || 0, end: !!sleepEndOfTrack }));
}
/** Retour de la page : on reprend le son, la position et la file là où le lecteur de secours en est. */
async function rescueBack() {
  if (!window.AuraNative?.rescue) return;
  let r = null; try { r = JSON.parse(AuraNative.rescue() || 'null'); } catch { }
  if (!r) return;
  rescueBusy = true;
  try {
    if (P.track?.id !== r.base) { const i = P.list.findIndex(t => t.id === r.base); if (i >= 0) { P.order = P.list.map((_, k) => k); P.pos = i; } }
    for (let k = 0; k < r.n; k++) { if (P.user.length) { P.user.shift(); P.cur = 'user'; } else { P.cur = 'list'; P.pos = P.pos + 1 < P.order.length ? P.pos + 1 : 0; } }
    const t = P.cur === 'list' && P.list[P.order[P.pos]]?.id === r.track.id ? P.list[P.order[P.pos]] : r.n || P.track?.id !== r.track.id ? slim(r.track) : P.track;
    (r.heard || []).forEach(([id, min]) => { if (id !== r.track.id) { const x = P.list.find(y => y.id === id); if (x) { S.plays[id] = (S.plays[id] || 0) + 1; histAdd(x); S.hist[S.hist.length - 1][1] = min; } } });
    if (r.heard?.length) { save('plays'); save('hist'); }
    P.track = t; S._resumeAt = r.pos; P.paused = true;
    if (r.playing) {
      await playTrack(t, { startAt: r.pos + .4, back: !r.n });
      for (let i = 0; i < 60 && !(E.a.currentTime > 0 && !E.a.paused); i++) await sleep(100);
    } else { renderNowPlaying(true); setPaused(true, { silent: true }); }
  } finally { AuraNative.rescueStop(); rescueBusy = false; planSig = ''; setTimeout(nativeMedia, 300); }
}
setInterval(() => { if (P.track && !P.paused) nativeMedia(); }, 5000);
/* Raccourcis clavier globaux (PC) : le serveur capte Ctrl+Alt+… dans tout Windows et les envoie ici. */
async function discordSync(tell = false) {
  if (IS_LAN || STANDALONE || GUEST) return;
  try {
    const r = await fetch('/api/discord', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: S.settings.discord !== false }) }).then(x => x.json());
    if (tell) toast(S.settings.discord === false ? 'Activité Discord coupée' : r.connected ? 'Activité Discord activée' : 'Activité Discord activée : elle s’affichera dès que Discord sera ouvert sur ce PC', 'check');
  } catch { }
}
async function hotkeysSync(tell = false) {
  if (IS_LAN || STANDALONE || GUEST) return;
  try {
    const r = await fetch('/api/hotkeys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: S.settings.hotkeys !== false }) }).then(x => x.json());
    if (tell && S.settings.hotkeys !== false) toast(r.failed?.length ? `Raccourcis activés, sauf ${r.failed.length} déjà pris par une autre appli` : 'Raccourcis globaux activés', 'check');
  } catch { }
}
function onHotkey(k) {
  if (k === 'toggle') return togglePlay();
  if (k === 'next') return next();
  if (k === 'prev') return prev();
  if (k === 'vol-up' || k === 'vol-down') { const v = clamp(volNow() + (k === 'vol-up' ? .05 : -.05), 0, 1); setVolume(v); return toast(`Volume ${Math.round(v * 100)} %`, 'vol'); }
  if (k === 'like' && P.track) { toggleLike(P.track, $('#np.open') ? $('#np-like') : $('#pl-like')); }
}

window.auraNative = (cmd, arg) => ({ toggle: togglePlay, play: () => P.paused && togglePlay(), pause: () => !P.paused && togglePlay(), next: () => next(), prev: () => prev(), seek: () => seekAbs(+arg), like: () => P.track && toggleLike(P.track), mode: cycleMode })[cmd]?.();
window.auraBack = () => {
  if (document.body.classList.contains('lyr-pick')) { lyricsPick(false); return true; }
  if (document.body.classList.contains('lyr-full')) { lyricsFull(false); return true; }
  if ($('#who')) return true;
  if ($('#modal-root .backdrop')) { closeModal(); return true; }
  if ($('#ctx-menu.show')) { closeMenu(); return true; }
  if (deckBack()) return true;
  if (document.body.classList.contains('rp-open') && isMobile()) { toggleRP(); return true; }
  if ($('#np.open')) { closeNP(); return true; }
  if (hist.length) { back(); return true; }
  return false;
};

/* ============================ MISES À JOUR ============================ */
/* Téléphone : au démarrage, si GitHub ou le PC a une version plus récente de l'appli, on propose de l'installer. */
let updAsked = false;
async function checkNativeUpdate(manual = false) {
  if (!STANDALONE || (updAsked && !manual)) return;
  const u = await api('/api/native/update?' + updQs(manual)).catch(() => null);
  if (!u?.available) { if (manual) updNone(u); return; }
  if (updAsked && !manual) return;
  updAsked = true;
  while (!manual && $('#modal-root .backdrop')) await sleep(1500);      // une fenêtre à la fois
  const src = u.from === 'github' ? 'GitHub' : 'ton PC';
  updModal(u, `Elle se télécharge depuis ${src}, puis Android te demande de confirmer l'installation.`, async () => {
    const r = await fetch('/api/native/update/install', { method: 'POST' }).then(x => x.json()).catch(() => ({ error: 'réseau' }));
    closeModal();
    toast(r.state === 'installing' ? 'Confirme l\'installation dans la fenêtre d\'Android' : `Mise à jour impossible : ${r.error || 'erreur'}`, r.state === 'installing' ? 'download' : 'close');
  });
}
function updNone(u) { toast(!u || u.error ? 'Impossible de vérifier les mises à jour pour le moment' : `Nightloop est à jour (${vName(u.mine)}) ✓`, !u || u.error ? 'close' : 'check'); }
const updQs = (force = false) => (force ? 'force=1&' : '') + (S.settings.beta ? 'beta=1' : '');
function updModal(u, how, run) {
  modal(`<div class="upd"><div class="jam-orb">${icon('download')}</div><h2>${u.pre ? 'Version d’essai disponible' : 'Mise à jour disponible'}</h2>
    <p style="color:var(--sub);line-height:1.6">Nightloop <b>${esc(u.name)}</b> ${u.pre ? 'est en test : elle peut encore avoir des bugs, dis-moi ce qui cloche (Réglages > Signaler un problème)' : 'est sortie'}${u.mine ? ` (tu as la 1.${u.mine})` : ''}.<br>${how} Ta musique et tes playlists sont conservées.</p>
    <div class="row"><button class="btn ghost" data-close>Plus tard</button><button class="btn solid" id="upd-go">${icon('download')}Mettre à jour</button></div></div>`, m => {
    $('#upd-go', m).onclick = () => { const b = $('#upd-go', m); b.disabled = true; b.innerHTML = '<span class="pulse-txt">Téléchargement…</span>'; run(); };
  });
}
/* PC : même chose, depuis GitHub. Nightloop remplace ses fichiers, redémarre, et la page se recharge. */
async function checkPcUpdate(manual = false) {
  if (STANDALONE || GUEST || IS_LAN) return;
  const u = await api('/api/update?' + updQs(manual)).catch(() => null);
  if (!u?.available) { if (manual) updNone(u); return; }
  if (u.dev) { if (manual) toast(`Nightloop ${u.name} est sur GitHub : ce dossier est une copie Git, fais « git pull »`, 'download'); return; }
  while (!manual && $('#modal-root .backdrop')) await sleep(1500);
  if (!manual && store.get('updPc', 0) === u.code) return;   // proposée une seule fois par version
  store.set('updPc', u.code);
  updModal(u, 'Elle se télécharge depuis GitHub, puis Nightloop redémarre tout seul (la musique s\'arrête quelques secondes).', async () => {
    const r = await fetch('/api/update/install?' + updQs(), { method: 'POST' }).then(x => x.json()).catch(() => ({ error: 'réseau' }));
    if (!r.ok) { closeModal(); return toast(`Mise à jour impossible : ${r.error || 'erreur'}`, 'close'); }
    const b = $('#upd-go'); if (b) b.innerHTML = '<span class="pulse-txt">Redémarrage…</span>';
    for (let i = 0; i < 60; i++) {
      await sleep(1500);
      const n = await fetch('/api/update?' + updQs(), { cache: 'no-store' }).then(x => x.json()).catch(() => null);
      if (n?.mine >= r.code && i > 1) return location.reload();
    }
    closeModal(); toast('Nightloop ne répond pas : relance-le depuis le Bureau', 'close');
  });
}
/* PC : si un téléphone de mon profil a une appli plus ancienne, on prévient. */
async function checkPhoneUpdates() {
  if (STANDALONE || GUEST || IS_LAN) return;
  const st = await api('/api/app/status').catch(() => null);
  if (!st?.latest || !st.outdated?.length) return;
  const key = 'updWarned-' + st.latest.code + '-' + st.outdated.map(d => d.id).join(',');
  if (store.get(key, false) || $('#modal-root .backdrop')) return;
  store.set(key, true);
  modal(`<div class="upd"><div class="jam-orb">${icon('phone')}</div><h2>Mise à jour du téléphone</h2>
    <p style="color:var(--sub);line-height:1.6"><b>Démarre l'application sur ton téléphone pour la mettre à jour.</b><br>Nightloop ${esc(st.latest.name)} est prête sur ce PC ; ${st.outdated.map(d => `<b>${esc(d.name || 'ton téléphone')}</b> (1.${d.appv})`).join(', ')} ${st.outdated.length > 1 ? 'ont' : 'a'} encore l'ancienne version. Le téléphone doit être sur le même Wi-Fi.</p>
    <div class="row"><button class="btn solid" data-close>Compris</button></div></div>`);
}

/* ============================ SOUNDCLOUD DANS LA RECHERCHE ============================ */
async function addScRow(v, q, alive) {
  addRareRow(v, q, alive, '', 'sc', 'Aussi sur SoundCloud', 'Sons rares, remixes, artistes indépendants');
  addRareRow(v, q, alive, '&src=ia', 'ia', 'Aussi sur Internet Archive', 'Concerts, netlabels et raretés en écoute libre');
}
async function addRareRow(v, q, alive, param, key, name, sub) {
  const res = await mapi(`/api/sc/search?q=${encodeURIComponent(q)}${param}`).catch(() => []);
  if (!res?.length || !alive()) return;
  for (let i = 0; i < 60 && alive() && !v.querySelector('.view-anim, .empty-state'); i++) await sleep(250);   // attend les résultats YouTube
  if (!alive() || v.querySelector(`#${key}-row`)) return;
  const ctx = { key: 'search-' + key, name: `${name} : « ${q} »` };
  lists['search-' + key] = { tracks: res, ctx };
  const empty = v.querySelector('.empty-state');
  const html = `<section class="section" id="${key}-row"><div class="section-head"><h2>${name}</h2><span class="more" style="cursor:default">${sub}</span></div><div class="tracks">${trackRows(res.slice(0, 8), ctx, { compact: true })}</div></section>`;
  if (empty) empty.outerHTML = html; else v.insertAdjacentHTML('beforeend', html);
  syncPlayingMarks();
}

/* ============================ HISTORIQUE D'ÉCOUTE (pour le récap) ============================ */
// entrée = [id, minute, secondes écoutées, artiste, titre]
let histDirty = false;
/** deux appareils ont chacun leurs écoutes : on garde tout, une seule fois. `mine` = ce que l'autre n'a pas */
function histMerge(a, b) {
  const key = e => e[0] + '|' + e[1], m = new Map(), o = new Map();
  for (const e of b || []) o.set(key(e), Math.max(o.get(key(e)) || 0, +e[2] || 0));
  for (const e of a) { const x = m.get(key(e)); if (x) x[2] = Math.max(x[2], e[2]); else m.set(key(e), e); }
  for (const e of b || []) { const x = m.get(key(e)); if (x) x[2] = Math.max(x[2], +e[2] || 0); else m.set(key(e), [...e]); }
  const l = [...m.values()].sort((x, y) => x[1] - y[1]).slice(-5000);
  return { l, mine: l.filter(e => !((o.get(key(e)) ?? -1) >= e[2])).length };
}
function histTake(v) { const r = histMerge(S.hist || [], v); S.hist = r.l; store.set('hist', S.hist); if (r.mine) histDirty = true; }
/** remet dans l'historique les écoutes que le journal de « Mes goûts » connaît et qu'une ancienne synchro avait écrasées */
function histHeal() {
  const at = new Map(), l = [], m = rxMetas();
  for (const e of S.hist) at.has(e[0]) ? at.get(e[0]).push(e[1]) : at.set(e[0], [e[1]]);
  for (const e of RX.ev.values()) {
    if (e.k !== 'p' || !(e.s >= 30) || /^(rs_|ep_)/.test(e.x)) continue;
    const t = m.get(e.x), min = Math.round(e.t / 60); if (!t?.n || !t.a || (at.get(e.x) || []).some(x => Math.abs(x - min) <= 3)) continue;
    l.push([e.x, min, Math.round(e.s), t.a.slice(0, 60), t.n.slice(0, 80), t.ai || '']); at.set(e.x, [...(at.get(e.x) || []), min]);
  }
  if (!l.length) return 0;
  S.hist = histMerge(S.hist, l).l; store.set('hist', S.hist); histDirty = true; return l.length;
}
function histAdd(t) {
  if (!t?.id) return;
  statBump('plays');
  S.hist.push([t.id, Math.round(Date.now() / 60000), 0, (t.artist || '').slice(0, 60), (t.title || '').slice(0, 80), t.artistId || '']);
  if (S.hist.length > 5000) S.hist = S.hist.slice(-5000);
  histDirty = true;
  const m = store.get('histMeta', {}); m[t.id] = slim(t); const k = Object.keys(m); if (k.length > 2500) k.slice(0, 500).forEach(x => delete m[x]); store.set('histMeta', m);
}
setInterval(() => {
  if (P.paused || !P.track || !S.hist.length) return;
  const e = S.hist.slice(-30).reverse().find(x => x[0] === P.track.id);      // un autre appareil a pu ajouter une écoute après la nôtre
  if (e) { e[2] += 5; histDirty = true; }
}, 5000);
setInterval(() => { if (histDirty && !GUEST) { histDirty = false; save('hist'); } }, 60000);
document.addEventListener('visibilitychange', () => { if (document.hidden && histDirty && !GUEST) { histDirty = false; save('hist'); } });

function libPool() {
  const m = new Map();
  const meta = store.get('histMeta', {});
  for (const t of [...S.liked, ...S.playlists.flatMap(p => p.tracks), ...S.recents, ...Object.values(meta)]) if (t?.id && !t.ep && !m.has(t.id)) m.set(t.id, t);
  return m;
}
const mainArtist = a => (a || '').split(/\s*(?:,|&|\sx\s|\sfeat\.?|\sft\.?|\set\s|\(avec)\s*/i)[0].trim();
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
function recapRange(p) {
  const d = new Date();
  if (p === 'last') { const a = new Date(d.getFullYear(), d.getMonth() - 1, 1), b = new Date(d.getFullYear(), d.getMonth(), 1); return [a, b, MOIS[a.getMonth()]]; }
  if (p === 'year') return [new Date(d.getFullYear(), 0, 1), new Date(d.getFullYear() + 1, 0, 1), 'cette année'];
  return [new Date(d.getFullYear(), d.getMonth(), 1), new Date(d.getFullYear(), d.getMonth() + 1, 1), MOIS[d.getMonth()]];
}
function recapStats(p) {
  const [a, b, label] = recapRange(p), A = a.getTime() / 60000, B = b.getTime() / 60000;
  const es = S.hist.filter(e => e[1] >= A && e[1] < B);
  const pool = libPool(), tracks = new Map(), artists = new Map(), hours = new Array(24).fill(0), days = new Map();
  let secs = 0;
  for (const [id, min, sec, artist, title, aid] of es) {
    const s2 = sec || 0; secs += s2;
    const t = tracks.get(id) || { id, n: 0, s: 0, t: pool.get(id) || { id, title, artist, thumb: /^[\w-]{11}$/.test(id) ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : '' } };
    t.n++; t.s += s2; tracks.set(id, t);
    const an = mainArtist(artist); if (an) { const x = artists.get(an.toLowerCase()) || { name: an, n: 0, s: 0, top: t.t, aid }; x.n++; x.s += s2; if (aid) x.aid = aid; artists.set(an.toLowerCase(), x); }
    const dt = new Date(min * 60000); hours[dt.getHours()] += s2 || 60;
    const dk = dt.toDateString(); days.set(dk, (days.get(dk) || 0) + (s2 || 60));
  }
  const topT = [...tracks.values()].sort((x, y) => y.n - x.n || y.s - x.s).slice(0, 5);
  const topA = [...artists.values()].sort((x, y) => (y.s || y.n * 60) - (x.s || x.n * 60)).slice(0, 5);
  topA.forEach(x => { x.top = [...tracks.values()].filter(t => mainArtist(t.t.artist).toLowerCase() === x.name.toLowerCase()).sort((p1, p2) => p2.n - p1.n)[0]?.t || x.top; });
  const hour = hours.indexOf(Math.max(...hours));
  let streak = 0, best = 0;
  for (let d = new Date(a); d < b && d <= new Date(); d.setDate(d.getDate() + 1)) { if (days.has(d.toDateString())) { streak++; best = Math.max(best, streak); } else streak = 0; }
  const bigDay = [...days.entries()].sort((x, y) => y[1] - x[1])[0];
  return { label, plays: es.length, minutes: Math.round(secs / 60), distinct: tracks.size, nArtists: artists.size, topT, topA, hour, best, bigDay, period: p };
}
function recapBanner() {
  const st = recapStats('month');
  if (st.plays < 5) return '';
  return `<section class="section"><div class="recap-banner" data-go='{"v":"recap","p":"month"}'>
    <div class="rb-covers">${st.topT.slice(0, 3).map(t => `<img src="${esc(t.t.thumb || '')}" alt="" loading="lazy">`).join('')}</div>
    <div class="rb-txt"><small>Ton récap</small><h2>Ton ${st.label} en musique</h2><p>${st.minutes} min · ${st.distinct} titres · ${st.topA[0] ? 'n°1 : ' + esc(st.topA[0].name) : ''}</p></div>
    <span class="rb-go">${icon('chev-right')}</span></div></section>`;
}
function viewRecap(v, alive) {
  const p = route.p || 'month', st = recapStats(p);
  const seg = `<div class="seg recap-seg">${[['month', 'Ce mois-ci'], ['last', 'Mois dernier'], ['year', 'Cette année']].map(([k, l]) => `<button data-recap="${k}" class="${p === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  if (st.plays < 3) {
    v.innerHTML = `<div class="recap view-anim"><h1>Ton récap</h1>${seg}<div class="empty-state"><div class="big-ic">${icon('sparkle')}</div><h3>Pas encore assez d'écoutes</h3><p>Ton récap se remplit au fil de tes écoutes, sur le PC comme sur le téléphone. Reviens dans quelques jours ✨</p></div></div>`;
  } else {
    const a1 = st.topA[0], hr = st.hour;
    const moment = hr < 6 ? 'la nuit 🌙' : hr < 12 ? 'le matin ☀️' : hr < 18 ? 'l\'après-midi 🎧' : 'le soir 🌆';
    v.innerHTML = `<div class="recap view-anim"><h1>Ton récap <em>${esc(st.label)}</em></h1>${seg}
      <div class="recap-cards stagger">
        <div class="rc rc-1" style="--i:0"><small>Tu as écouté</small><div class="big">${st.minutes.toLocaleString('fr-FR')}</div><b>minutes de musique</b><p>${st.plays} écoutes · ${st.distinct} titres différents · ${st.nArtists} artistes</p></div>
        ${a1 ? `<div class="rc rc-2" style="--i:1" data-rc-cover="${esc(a1.top?.thumb || '')}"><small>Ton artiste n°1</small>${a1.top?.thumb ? `<img class="rc-img" src="${esc(a1.top.thumb)}" alt="">` : ''}<div class="big name">${esc(a1.name)}</div><p>${a1.s ? Math.round(a1.s / 60) + ' minutes ensemble' : a1.n + ' écoutes'}</p>${a1.aid ? `<button class="btn" data-go='${esc(JSON.stringify({ v: 'artist', id: a1.aid }))}'>Voir l'artiste</button>` : ''}</div>` : ''}
        <div class="rc rc-3" style="--i:2"><small>Tes titres du moment</small><ol>${st.topT.map(t => `<li>${t.t.thumb ? `<img src="${esc(t.t.thumb)}" alt="">` : ''}<div><b>${esc(t.t.title || '')}</b><span>${esc(t.t.artist || '')} · ${t.n} écoute${t.n > 1 ? 's' : ''}</span></div></li>`).join('')}</ol><button class="btn solid" id="recap-play">${icon('play')}Écouter ton top</button></div>
        <div class="rc rc-4" style="--i:3"><small>Tes artistes</small><ol>${st.topA.map(x => `<li>${x.top?.thumb ? `<img class="round" src="${esc(x.top.thumb)}" alt="">` : ''}<div><b>${esc(x.name)}</b><span>${x.s ? Math.round(x.s / 60) + ' min' : x.n + ' écoutes'}</span></div></li>`).join('')}</ol></div>
        <div class="rc rc-5" style="--i:4"><small>Ton moment</small><div class="big">${hr}h</div><b>Tu écoutes surtout ${moment}</b><p>${st.best > 1 ? `Record : ${st.best} jours d'affilée avec Nightloop.` : ''}${st.bigDay ? `<br>Ta plus grosse journée : ${new Date(st.bigDay[0]).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} (${Math.round(st.bigDay[1] / 60)} min).` : ''}</p></div>
      </div></div>`;
    const tops = st.topT.map(t => t.t).filter(t => t.id);
    $('#recap-play', v).onclick = () => playList(tops, 0, 'Ton top · ' + st.label);
    const sh = document.createElement('button'); sh.className = 'btn solid recap-share'; sh.innerHTML = `${icon('share')}Partager en story`;
    $('.recap-seg', v).after(sh);
    if (p === 'year') { const wb = document.createElement('button'); wb.className = 'btn recap-share'; wb.dataset.wrapped = ''; wb.innerHTML = `${icon('sparkle')}Mon Wrapped`; sh.after(wb); }
    sh.onclick = () => shareStory(recapStory(st), `nightloop-recap-${st.label.replace(/\s+/g, '-')}`, `Mon récap ${st.label} sur Nightloop`);
    if (a1?.top) getColors(a1.top).then(c => { if (c && alive()) v.querySelector('.rc-2')?.style.setProperty('--c', c.accent); });
    if (st.topT[0]) getColors(st.topT[0].t).then(c => { if (c && alive()) v.querySelector('.rc-3')?.style.setProperty('--c', c.accent); });
  }
  $$('[data-recap]', v).forEach(b => b.onclick = () => go({ v: 'recap', p: b.dataset.recap }, { replace: true }));
}

/* ============================ MIX DU JOUR ============================ */
const DAILY_C = ['#8b5cf6', '#ec4899', '#f59e0b', '#10b981'];
function seeded(seed) { let x = seed || 1; return () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; }; }
const today = () => new Date().toLocaleDateString('fr-CA');
function dailyMixes() {
  const day = today(), c = store.get('daily', null);
  if (c?.day === day && c.mixes?.length) return c.mixes;
  const m = rxModel(), at = Math.round(Date.now() / 1000), by = new Map();
  for (const t of libPool().values()) { const k = Reco.main(t.artist); if (!k) continue; if (!by.has(k)) by.set(k, []); by.get(k).push(t); }
  const tops = m.tops(at, 80).map(x => x[0]).filter(k => by.has(k)), sim = (a, b) => { const x = m.vecOf(a), y = m.vecOf(b); let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * y[i]; return s; };
  if (tops.length < 3) return [];
  const rnd = seeded([...day].reduce((a, ch) => a * 31 + ch.charCodeAt(0) | 0, 7)), used = new Set(), leads = [];
  for (const lim of [.45, .7, 2]) for (const k of tops.slice(0, 30)) if (leads.length < 4 && !leads.includes(k) && leads.every(l => sim(l, k) < lim)) leads.push(k);   // 4 ambiances différentes
  leads.forEach(k => used.add(k));
  const mixes = leads.map((lead, i) => {
    const comp = tops.filter(k => !used.has(k)).map(k => [sim(lead, k), k]).filter(x => x[0] > .38).map(x => [x[0] + rnd() * .2, x[1]]).sort((a, b) => b[0] - a[0]).slice(0, 2).map(x => x[1]); comp.forEach(k => used.add(k));
    const arts = [lead, ...comp], seeds = arts.map(k => by.get(k)[Math.floor(rnd() * by.get(k).length)]);
    return { id: 'd' + (i + 1), name: 'Mix du jour ' + (i + 1), artists: arts.map(k => mainArtist(by.get(k)[0].artist)), seeds: seeds.map(slim), c: DAILY_C[i] };
  });
  store.set('daily', { day, mixes });
  return mixes;
}
async function dailyTracks(m) {
  const key = 'dailyT-' + m.id, day = today(), c = store.get(key, null);
  if (c?.day === day && c.tracks?.length) return c.tracks;
  const names = m.artists.map(Reco.main), own = [...libPool().values()].filter(t => names.includes(Reco.main(t.artist)));
  const rad = (await Promise.all(m.seeds.slice(0, 3).map(t => radio(t.id).catch(() => [])))).flat();
  const out = rxRank([...own, ...rad], { n: 50, perArtist: 8, mix: 1 }).map(s => slim(s.t));
  store.set(key, { day, tracks: out });
  return out;
}
function dailyCover(m, cls = '') {
  const th = m.seeds.map(t => t.thumb).filter(Boolean).slice(0, 3);
  return `<div class="cover daily-cover ${cls}" style="--c:${m.c}">${th.map((u, i) => `<img src="${esc(u)}" alt="" loading="lazy" style="--k:${i}">`).join('')}<b>${esc(m.name.replace('Mix du jour ', 'Mix du jour\n'))}</b></div>`;
}

/* ============================ NOUVEAUTÉS DE TES ARTISTES ============================ */
/** Sorties trouvées par le téléphone pendant que l'appli était fermée (notifications déjà envoyées). */
function releaseTakeNative() {
  if (!window.AuraNative?.releaseTake) return;
  let l = []; try { l = JSON.parse(AuraNative.releaseTake()) || []; } catch { }
  if (!l.length) return;
  const seen = new Set(store.get('relSeen', [])); l.forEach(r => seen.add(r.id)); store.set('relSeen', [...seen].slice(-4000));
  const feed = store.get('relFeed', []), have = new Set(feed.map(r => r.id));
  store.set('relFeed', [...l.filter(r => !have.has(r.id)), ...feed].slice(0, 40));
  if (route.v === 'home') rerender();
}
/** PC : notification Windows (si autorisée), sinon une bulle dans Nightloop. */
function releaseNotify(r) {
  const t = `Nouveau ${(r.type || 'son').toLowerCase()} de ${r.artist}`;
  if (window.AuraNative?.notify) return AuraNative.notify(t, r.title);
  if (window.Notification?.permission === 'granted' && S.settings.relNotif !== false) {
    try { const n = new Notification(t, { body: r.title, icon: r.thumb || '/static/icons/icon-192.png', tag: 'rel-' + r.id }); n.onclick = () => { window.focus(); go({ v: 'album', id: r.id }); n.close(); }; return; } catch { }
  }
  toast(`${t} : « ${r.title} »`, 'sparkle', null, { label: 'Écouter', fn: () => go({ v: 'album', id: r.id }) });
}
async function checkReleases(force = false) {
  if (GUEST) return;
  releaseTakeNative();
  const every = new Date().getDay() === 5 ? 3600e3 : 6 * 3600e3;          // le vendredi, jour des sorties : toutes les heures
  if (!force && Date.now() - store.get('relCheck', 0) < every) return;
  store.set('relCheck', Date.now());
  const arts = new Map();
  S.follows.forEach(a => a.id && arts.set(a.id, a.name));
  const cnt = new Map();
  for (const t of libPool().values()) if (t.artistId) { const e = cnt.get(t.artistId) || { n: 0, name: mainArtist(t.artist) }; e.n++; cnt.set(t.artistId, e); }
  [...cnt.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 20).forEach(([id, e]) => arts.set(id, e.name));
  const seen = new Set(store.get('relSeen', [])), first = !seen.size, year = String(new Date().getFullYear());
  const fresh = [];
  for (const [id] of [...arts].slice(0, 32)) {
    const a = await mapi(`/api/music/artist/${id}`).catch(() => null);
    if (a) for (const r of [...(a.singles || []).slice(0, 3), ...(a.albums || []).slice(0, 2)]) {
      if (!r?.id || seen.has(r.id)) continue;
      seen.add(r.id);
      if (r.year === year) fresh.push({ ...r, found: Date.now() });
    }
    await sleep(300);
  }
  store.set('relSeen', [...seen].slice(-4000));
  window.AuraNative?.releaseWatch?.(JSON.stringify({ arts: S.settings.relNotif === false ? [] : [...arts].slice(0, 32).map(([id, name]) => ({ id, name })), seen: [...seen].slice(-1500) }));
  if (!fresh.length) return;
  store.set('relFeed', [...fresh, ...store.get('relFeed', [])].slice(0, 40));
  if (!first) fresh.slice(0, 3).forEach(releaseNotify);
  if (route.v === 'home') rerender();
}

/* ============================ HORS LIGNE AUTOMATIQUE (téléphone) ============================ */
let offBusy = false;
/* tes titres les plus écoutés (écoutes, likés, 60 derniers jours) : gardés sur le téléphone sans rien faire */
function topListened(n) {
  const pool = libPool(), sc = new Map(), add = (id, w) => pool.has(id) && sc.set(id, (sc.get(id) || 0) + w);
  for (const [id, k] of Object.entries(S.plays || {})) add(id, k * 3);
  S.liked.forEach(t => add(t.id, 4));
  const since = Date.now() / 60000 - 60 * 24 * 60;
  for (const e of S.hist) if (e[1] > since) add(e[0], 2);
  return [...sc.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([id]) => pool.get(id));
}
async function syncOffline(force = false) {
  if (!STANDALONE || offBusy || S.settings.offline) return;
  if (S.wifiLater.some(t => S.downloads[t.id])) { S.wifiLater = S.wifiLater.filter(t => !S.downloads[t.id]); save('wifiLater'); }
  const want = [...(S.wifiLater || []), ...S.playlists.filter(p => p.offline).flatMap(p => p.tracks), ...(S.settings.autoTop !== false ? topListened(200) : [])]
    .filter((t, i, a) => t.id && !S.downloads[t.id] && !t.ep && !/^rs_/.test(t.id) && a.findIndex(x => x.id === t.id) === i);
  if (!want.length) return;
  offBusy = true;
  try {
    const net = await api('/api/native/net').catch(() => ({ unmetered: false }));
    if (!net.unmetered) { if (force) toast('Ça se téléchargera dès que tu seras en Wi-Fi', 'download'); return; }
    const st = await api('/api/dlqueue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tracks: want.map(slim) }) });
    if (!dlTimer) dlAuto = true;
    dlWatch(st);
  } catch { } finally { offBusy = false; }
}

/* ============================ ENVOI PAR CÂBLE USB (PC -> téléphone) ============================ */
let usbTimer = null;
async function usbSend(tracks, name) {
  const list = (tracks || []).filter(t => t?.id).map(slim);
  if (!list.length) return toast('Rien à envoyer', 'close');
  const st = await api('/api/usb/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tracks: list }) }).catch(() => null);
  if (!st) return toast('Envoi impossible', 'close');
  if (st.error) return modal(`<div class="upd"><div class="jam-orb">${icon('phone')}</div><h2>Envoi par câble</h2><p style="color:var(--sub);line-height:1.6">${esc(st.error)}</p><div class="row"><button class="btn solid" data-close>Compris</button></div></div>`);
  toast(`« ${name} » : envoi de ${list.length} titres par câble…`, 'phone');
  usbWatch();
}
async function usbWatch() {
  clearTimeout(usbTimer);
  const st = await api('/api/usb/status').catch(() => null);
  if (!st) return;
  if (st.state === 'running') { dlPill({ active: true, pending: st.total - st.done - st.errors, done: st.done, errors: st.errors, total: st.total, device: st.device, skipped: st.skipped }, 'usb'); usbTimer = setTimeout(usbWatch, 1500); return; }
  dlPill(null, 'usb');
  if (st.state === 'done' && st.total && !st.seen) { fetch('/api/usb/seen', { method: 'POST' }).catch(() => { }); toast(`Câble : ${st.done} titres copiés sur ${st.device || 'ton téléphone'} ✓${st.errors ? ` · ${st.errors} échec(s)` : ''}`, 'downloaded'); }
  if (st.state === 'error' && !st.seen) { fetch('/api/usb/seen', { method: 'POST' }).catch(() => { }); toast(`Envoi par câble : ${st.error}`, 'close'); }
}

/* ============================ MOBILE ============================ */
const isMobile = () => matchMedia('(max-width: 768px)').matches;
function bindMobile() {
  // touche le mini-lecteur pour ouvrir le plein écran
  $('.pl-meta').addEventListener('click', () => isMobile() && openNP('cover'));
  // gestes : glisser sur le mini-lecteur / la pochette = suivant / précédent ; vers le bas = fermer
  const pl = $('#player'), plL = $('.pl-left', pl), hint = document.createElement('div');
  hint.id = 'pl-hint'; pl.appendChild(hint);
  const plC = carousel(plL, { html: barGhost, width: () => pl.clientWidth, cls: 'pl-ghost' });
  const plReset = () => { plC.reset(); hint.className = ''; pl.classList.remove('swiping'); };
  const plGo = dir => { hint.className = ''; plC.go(dir, () => swipeGo(dir)).then(() => pl.classList.remove('swiping')); };
  swipe(pl, {
    left: () => isMobile() ? plGo(1) : plReset(), right: () => isMobile() ? plGo(-1) : plReset(), reset: plReset,
    drag: dx => {
      if (!isMobile()) return;
      plC.drag(dx);
      const far = Math.abs(dx) > 110; pl.classList.add('swiping');
      hint.className = (dx < 0 ? 'r' : 'l') + (far ? ' go' : '');
      hint.innerHTML = dx < 0 ? `${far ? 'Lâche : son suivant' : 'Son suivant'}${icon('next')}` : `${icon('prev')}${far ? 'Lâche : son précédent' : 'Son précédent'}`;
      hint.style.opacity = String(Math.min(1, Math.abs(dx) / 80));
    },
  });
  const cw = $('#np-cover-wrap'), cwC = carousel(cw, { html: coverGhost, width: () => innerWidth, cls: 'np-cover-wrap np-ghost', tilt: 6 }), flick = dir => cwC.go(dir, () => swipeGo(dir));
  swipe($('#np .np-stage'), {
    left: () => npMode === 'cover' && flick(1), right: () => npMode === 'cover' && flick(-1), down: () => npMode !== 'lyrics' && closeNP(),
    drag: dx => npMode === 'cover' && cwC.drag(dx), reset: () => cwC.reset(),
  });
  swipe($('#np .np-head'), { down: closeNP });
  // téléphone : la file s'ouvre par-dessus le lecteur plein écran, elle doit donc sortir de #app (qui passe dessous)
  const rp = $('#rightpanel'), home = document.createComment('rp'), mq = matchMedia('(max-width: 768px)'); rp.after(home);
  const place = () => { if (mq.matches) document.body.appendChild(rp); else home.before(rp); };
  place(); mq.addEventListener?.('change', place);
  $('#rp-close').onclick = () => toggleRP();
  $('#np-devices').onclick = devicesModal;
  $('#np-deck').onclick = deckOpen;
  DK_LAND.addEventListener?.('change', deckTick); setInterval(deckTick, 250);
  $('#np-queue').onclick = () => {        // PC : le panneau peut être ouvert mais caché derrière le lecteur en grand ; on le montre au lieu de le fermer
    if (isMobile() || !$('#np.open')) return toggleRP('queue');
    const shown = rpOver && document.body.classList.contains('rp-open') && rpTab === 'queue';
    if (shown) { rpOver = false; return toggleRP(); }
    rpOver = true;
    if (document.body.classList.contains('rp-open')) { setRPTab('queue'); syncRPButtons(); rpHost(); } else toggleRP('queue');
  };
  // débloque l'audio au premier contact
  document.addEventListener('pointerdown', () => { if (E.ctx?.state === 'suspended') E.ctx.resume(); }, { capture: true });
}
/** Son suivant / précédent par un geste, avec « Annuler » pour revenir au son d'avant (au même moment). */
function swipeGo(dir) {
  const go = () => dir > 0 ? next() : prev({ force: true });       // un geste « précédent » change toujours de son, même après 3 s
  if (remoteDev() || jamGuest() || !P.track) return go();
  const was = { t: P.track, at: curTime(), pos: P.pos, user: [...P.user], order: [...P.order], list: P.list, back: [...P.back], sugg: [...(P.sugg || [])], gaps: [...(P.gaps || [])], cur: P.cur };
  go();
  toast(dir > 0 ? 'Son suivant' : 'Son précédent', dir > 0 ? 'next' : 'prev', null, { label: 'Annuler', fn: () => {
    if (P.list !== was.list || P.track?.id === was.t.id && Math.abs(curTime() - was.at) < 2) return;
    Object.assign(P, { pos: was.pos, user: was.user, order: was.order, back: was.back, sugg: was.sugg, gaps: was.gaps, cur: was.cur });
    playTrack(was.t, { startAt: was.at, fade: .3, back: true });
  } }, 4500);
}
function swipe(el, h) {
  let x0, y0, t0, id = null, horiz = false;
  el.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' || e.target.closest('.slider, button, input, a')) return; x0 = e.clientX; y0 = e.clientY; t0 = performance.now(); id = e.pointerId; horiz = false; }, { passive: true });
  el.addEventListener('pointermove', e => {
    if (e.pointerId !== id || !h.drag) return;
    const dx = e.clientX - x0, dy = e.clientY - y0;
    if (!horiz && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3) horiz = true;
    if (horiz) h.drag(dx);
  }, { passive: true });
  el.addEventListener('pointerup', e => {
    if (e.pointerId !== id) return; id = null;
    const dx = e.clientX - x0, dy = e.clientY - y0, fast = performance.now() - t0 < 350;
    // un geste lent compte aussi s'il va assez loin (la pochette suit le doigt)
    if ((Math.abs(dx) > (fast ? 50 : 110)) && Math.abs(dx) > Math.abs(dy) * 1.3) return (dx < 0 ? h.left : h.right)?.();
    h.reset?.();
    if (fast && dy > 90 && dy > Math.abs(dx) * 1.5) h.down?.();
  }, { passive: true });
  el.addEventListener('pointercancel', () => { id = null; h.reset?.(); });
}

/* ============================ DÉMARRAGE ============================ */
let booted = false;
async function boot() {
  setTimeout(() => $('#splash')?.classList.add('gone'), 8000);   // filet de sécurité : jamais d'écran de chargement infini
  E.init();
  bind();
  bindMobile(); plusInit(); selectInit();
  $('#btn-devices').onclick = devicesModal;
  $('#remote-listen').onclick = listenHere;
  $('#btn-jam').onclick = jamModal;
  $('#btn-games').onclick = gamesModal;
  try { const w = await api('/api/whoami'); GUEST = !!w.guest; STANDALONE = !!w.standalone; if (w.jam) onJam(w.jam); } catch { }
  if (GUEST) USER = store.get('jamName', '') || 'toi';
  document.body.classList.toggle('standalone', STANDALONE);
  if (STANDALONE) S.downloads = store.get('phoneDl', {});
  document.body.classList.toggle('guest', GUEST);
  setTimeout(hotkeysSync, 1500); setTimeout(discordSync, 1600);
  if (!GUEST) {
    try { await loadMe(); if (!ME.profile) { $('#splash').classList.add('gone'); await whoListens(); } } catch { }
    await syncInit();
  }
  $('.avatar').onclick = e => GUEST ? null : profileMenu(e);
  updateInboxBadge(); ownInit();
  connectEvents();
  if (GUEST) setTimeout(guestJoin, 900); else { if (JAMS) onJam(JAMS); setTimeout(jamResume, 1500); }
  if (STANDALONE) {
    setTimeout(checkNativeUpdate, 3000); setTimeout(checkNativeUpdate, 20000); setInterval(checkNativeUpdate, 6 * 3600000); mergePhoneDl(); setTimeout(dlWatch, 1500);
    setInterval(mergePhoneDl, 20000);                       // titres arrivés par câble USB
    setTimeout(() => { fetch('/api/native/have').catch(() => { }); syncOffline(); }, 6000);
    setInterval(syncOffline, 10 * 60000);
  }
  else { setTimeout(checkPcUpdate, 8000); setInterval(checkPcUpdate, 6 * 3600000); setTimeout(checkPhoneUpdates, 4000); setInterval(checkPhoneUpdates, 5 * 60000); if (!IS_LAN) setTimeout(usbWatch, 2500); }
  L.trOn = !!S.settings.lyricsTr;
  watchAudioOut();
  if (STANDALONE) { auraAlarmSync(); alarmSchedule(true); setTimeout(pushBrowse, 4000); setInterval(pushBrowse, 5 * 60000); }
  if (window.AuraNative?.takePending) setTimeout(() => { const pj = AuraNative.takePending(); if (/^window\.(auraAlarmGo|auraPlayFrom|auraJoin|auraSon|auraVoice|go) && /.test(pj || '')) new Function(pj)(); }, 1800);   // ouvert par le réveil / Android Auto
  setTimeout(() => checkReleases(), 15000); setInterval(() => checkReleases(), 3600e3);
  if (STANDALONE) document.addEventListener('visibilitychange', () => { if (!document.hidden) releaseTakeNative(); });
  if (new URLSearchParams(location.search).has('paired')) { history.replaceState(null, '', '/'); setTimeout(() => toast('Téléphone connecté à ton PC ✓', 'check'), 1200); }
  applySettings(); if (themeColors()) applyColors(palette); awardsFrame();
  applyVolume();
  syncModeButtons();
  renderSidebar();
  // chaque image de pochette apparaît en fondu une fois chargée
  document.addEventListener('load', e => { if (e.target.tagName === 'IMG' && e.target.parentElement?.classList.contains('cover')) e.target.classList.add('loaded'); }, true);
  document.addEventListener('error', e => { if (e.target.tagName === 'IMG' && e.target.parentElement?.classList.contains('cover')) { const u = e.target.src; if (!u.includes('/api/img')) e.target.src = `/api/img?u=${encodeURIComponent(u)}`; } }, true);
  if (store.get('rpOpen', false) && !isMobile()) document.body.classList.add('rp-open');
  setRPTab(rpTab);
  // une session ou une page sauvegardée abîmée ne doit jamais bloquer le démarrage
  if (!GUEST) try { restoreSession(); } catch (e) { console.warn('session ignorée', e); store.set('session', null); P.track = null; P.list = []; }
  if (STANDALONE) rescueBack().catch(e => console.warn('reprise', e));
  if (P.track) nativeMedia();                                     // Android connaît le son chargé, même avant la première lecture
  let spotOk = false;
  if (!GUEST) try { spotOk = restoreSpot(); } catch (e) { console.warn('page ignorée', e); store.set('spot', null); }
  if (!spotOk || S.settings.start) go(GUEST ? { v: 'home' } : startRoute(), { replace: true });
  setNPMode('cover');
  requestAnimationFrame(loop);
  const hide = () => $('#splash').classList.add('gone');
  (document.fonts?.ready || Promise.resolve()).then(() => setTimeout(hide, 650));
  setTimeout(hide, 2500);
  setTimeout(() => booted = true, 1500);
  setTimeout(() => newsCheck().finally(diagAskOnce), 1800);
}
function playRoute(r) {
  if (r.v === 'artist') return mapi(`/api/music/artist/${r.id}`).then(a => playList(a.top, 0, a.name, r)).catch(() => toast('Artiste indisponible', 'close'));
  if (r.v === 'album') return mapi(`/api/music/album/${r.id}`).then(a => playList(a.tracks, S.settings.shuffle ? -1 : 0, a.title, r)).catch(() => toast('Album indisponible', 'close'));
  if (r.v === 'podcast') return mapi(`/api/music/podcast/${r.id}`).then(a => playList(a.episodes, 0, a.title, r)).catch(() => toast('Podcast indisponible', 'close'));
  if (r.v === 'ytpl') return mapi(`/api/music/playlist/${r.id}`).then(a => playList(a.tracks, S.settings.shuffle ? -1 : 0, a.title, r)).catch(() => toast('Playlist indisponible', 'close'));
  const d = collectionData(r); if (!d) return;
  if (d.mix) { search(d.mix.q, 40).then(ts => playList(ts, S.settings.shuffle ? -1 : 0, d.title, r)); toast(`Lecture du ${d.title}`, 'sparkle'); }
  else if (d.load) { d.load().then(ts => ts.length && playList(ts, 0, d.title, r)); toast(`Lecture de ton ${d.title}`, 'sparkle'); }
  else if (d.tracks.length) playList(d.tracks, S.settings.shuffle ? -1 : 0, d.title, r);
  else toast('Cette playlist est vide', 'music');
}
boot();

/* ============================ STORIES : paroles et récap en image (1080×1920) ============================ */
const SW = 1080, SH = 1920;
const proxImg = u => !u ? '' : /^(data:|\/)/.test(u) ? u : `/api/img?u=${encodeURIComponent(u)}`;
function loadImg(u) {
  return new Promise(res => { if (!u) return res(null); const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = proxImg(u); });
}
function rrect(x, X, Y, w, h, r) { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); }
function drawCoverFit(x, img, X, Y, w, h, sq = true) {      // remplit le cadre (recadrage centré, sans les bandes noires des miniatures 4:3)
  const iw = img.naturalWidth, ih = img.naturalHeight;
  const sh0 = sq ? ih : ih * .75, sy0 = (ih - sh0) / 2;
  const s = Math.max(w / iw, h / sh0), dw = w / s, dh = h / s;
  x.drawImage(img, (iw - dw) / 2, sy0 + (sh0 - dh) / 2, dw, dh, X, Y, w, h);
}
function wrapLines(x, text, maxW) {
  const out = []; let cur = '';
  for (const w of String(text).split(/\s+/)) { const t = cur ? cur + ' ' + w : w; if (x.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t; }
  if (cur) out.push(cur);
  return out;
}
function storyBase(x, img, c) {
  x.fillStyle = c?.deep || '#120a24'; x.fillRect(0, 0, SW, SH);
  if (img) { x.save(); x.filter = 'blur(70px) saturate(1.4)'; drawCoverFit(x, img, -200, -200, SW + 400, SH + 400); x.restore(); }
  const g = x.createLinearGradient(0, 0, 0, SH);
  g.addColorStop(0, 'rgba(0,0,0,.25)'); g.addColorStop(.55, 'rgba(0,0,0,.45)'); g.addColorStop(1, 'rgba(0,0,0,.82)');
  x.fillStyle = g; x.fillRect(0, 0, SW, SH);
  // signature Nightloop
  x.fillStyle = 'rgba(255,255,255,.9)'; x.font = 'italic 64px "Instrument Serif", serif'; x.textBaseline = 'alphabetic';
  x.fillText('Nightloop', 90, 150);
  x.fillStyle = c?.accent || '#8b5cf6'; x.beginPath(); x.arc(90 + x.measureText('Nightloop').width + 18, 128, 9, 0, Math.PI * 2); x.fill();
}
async function lyricsStory(lines, t) {
  await document.fonts.ready.catch(() => { });
  const cv = document.createElement('canvas'); cv.width = SW; cv.height = SH; const x = cv.getContext('2d');
  const img = await loadImg(t.sq ? hiRes(t.thumb, 800) : t.thumb), c = await getColors(t);
  storyBase(x, img, c);
  // les paroles
  let size = 92; x.font = `800 ${size}px "Plus Jakarta Sans", sans-serif`;
  let rows = lines.flatMap(l => wrapLines(x, l, SW - 200));
  while (rows.length * size * 1.18 > 900 && size > 52) { size -= 6; x.font = `800 ${size}px "Plus Jakarta Sans", sans-serif`; rows = lines.flatMap(l => wrapLines(x, l, SW - 200)); }
  const lh = size * 1.18, top = 560 + (900 - rows.length * lh) / 2;
  x.fillStyle = c?.accent || '#a78bfa'; x.font = `italic 260px "Instrument Serif", serif`; x.globalAlpha = .9; x.fillText('“', 70, top + 40); x.globalAlpha = 1;
  x.font = `800 ${size}px "Plus Jakarta Sans", sans-serif`; x.fillStyle = '#fff';
  x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = 30;
  rows.forEach((r, i) => x.fillText(r, 100, top + 120 + i * lh));
  x.shadowBlur = 0;
  // carte du titre en bas
  const cy = SH - 420;
  x.fillStyle = 'rgba(255,255,255,.10)'; rrect(x, 80, cy, SW - 160, 250, 44); x.fill();
  if (img) { x.save(); rrect(x, 115, cy + 35, 180, 180, 26); x.clip(); drawCoverFit(x, img, 115, cy + 35, 180, 180, !!t.sq); x.restore(); }
  x.fillStyle = '#fff'; x.font = '800 50px "Plus Jakarta Sans", sans-serif';
  const tw = SW - 160 - 270; let title = t.title || ''; while (x.measureText(title).width > tw && title.length > 3) title = title.slice(0, -2);
  x.fillText(title === (t.title || '') ? title : title + '…', 330, cy + 118);
  x.fillStyle = 'rgba(255,255,255,.7)'; x.font = '500 40px "Plus Jakarta Sans", sans-serif'; x.fillText(t.artist || '', 330, cy + 175);
  x.fillStyle = 'rgba(255,255,255,.45)'; x.font = '600 30px "Plus Jakarta Sans", sans-serif'; x.fillText('écouté sur Nightloop', 90, SH - 90);
  return cv;
}
async function recapStory(st) {
  await document.fonts.ready.catch(() => { });
  const cv = document.createElement('canvas'); cv.width = SW; cv.height = SH; const x = cv.getContext('2d');
  const a1 = st.topA[0], hero = a1?.top || st.topT[0]?.t;
  const img = await loadImg(hero ? (hero.sq ? hiRes(hero.thumb, 800) : hero.thumb) : ''), c = hero ? await getColors(hero) : null;
  storyBase(x, img, c);
  x.fillStyle = '#fff'; x.font = 'italic 96px "Instrument Serif", serif';
  x.fillText('Mon récap', 90, 330);
  x.fillStyle = c?.accent || '#c4b5fd'; x.fillText(st.label, 90, 430);
  // minutes
  x.fillStyle = '#fff'; x.font = '800 230px "Plus Jakarta Sans", sans-serif';
  x.fillText(st.minutes.toLocaleString('fr-FR'), 80, 690);
  x.fillStyle = 'rgba(255,255,255,.8)'; x.font = '600 46px "Plus Jakarta Sans", sans-serif';
  x.fillText(`minutes de musique · ${st.distinct} titres`, 92, 765);
  // artiste n°1
  let y = 850;
  if (a1) {
    x.fillStyle = 'rgba(255,255,255,.10)'; rrect(x, 80, y, SW - 160, 230, 44); x.fill();
    if (img) { x.save(); x.beginPath(); x.arc(205, y + 115, 85, 0, Math.PI * 2); x.clip(); drawCoverFit(x, img, 120, y + 30, 170, 170, !!hero.sq); x.restore(); }
    x.fillStyle = 'rgba(255,255,255,.65)'; x.font = '600 34px "Plus Jakarta Sans", sans-serif'; x.fillText('Mon artiste n°1', 330, y + 95);
    x.fillStyle = '#fff'; x.font = '800 62px "Plus Jakarta Sans", sans-serif';
    let n = a1.name; while (x.measureText(n).width > SW - 500 && n.length > 3) n = n.slice(0, -2);
    x.fillText(n, 330, y + 170);
    y += 290;
  }
  // top 5 titres
  x.fillStyle = 'rgba(255,255,255,.65)'; x.font = '600 34px "Plus Jakarta Sans", sans-serif'; x.fillText('Mes titres du moment', 92, y + 20);
  y += 60;
  const thumbs = await Promise.all(st.topT.slice(0, 5).map(t => loadImg(t.t.thumb)));
  st.topT.slice(0, 5).forEach((t, i) => {
    const ry = y + i * 112;
    x.fillStyle = c?.accent || '#a78bfa'; x.font = '800 44px "Plus Jakarta Sans", sans-serif'; x.fillText(String(i + 1), 92, ry + 72);
    if (thumbs[i]) { x.save(); rrect(x, 150, ry + 10, 100, 100, 18); x.clip(); drawCoverFit(x, thumbs[i], 150, ry + 10, 100, 100, !!t.t.sq); x.restore(); }
    x.fillStyle = '#fff'; x.font = '700 42px "Plus Jakarta Sans", sans-serif';
    let tt = t.t.title || ''; while (x.measureText(tt).width > SW - 380 && tt.length > 3) tt = tt.slice(0, -2);
    x.fillText(tt, 280, ry + 55);
    x.fillStyle = 'rgba(255,255,255,.6)'; x.font = '500 32px "Plus Jakarta Sans", sans-serif'; x.fillText(t.t.artist || '', 280, ry + 98);
  });
  x.fillStyle = 'rgba(255,255,255,.45)'; x.font = '600 30px "Plus Jakarta Sans", sans-serif'; x.fillText('mon année en son · Nightloop', 90, SH - 90);
  return cv;
}
/* aperçu + partage (téléphone : feuille de partage Android → Instagram, Snapchat, WhatsApp… / PC : copier ou enregistrer) */
async function shareStory(cvP, name, text) {
  modal(`<h2>Ta story</h2><div class="story-prev"><div class="sk-story">${AURA_LOAD}</div></div><div class="row story-actions"><button class="btn solid" id="st-share" disabled>${icon('share')}Partager</button><button class="btn ghost" id="st-save" disabled>${icon('download')}Enregistrer</button>${window.AuraNative ? '' : `<button class="btn ghost" id="st-copy" disabled>${icon('image')}Copier</button>`}</div><p class="story-hint">${window.AuraNative ? 'Choisis Instagram, Snapchat ou WhatsApp puis « Story ».' : 'Copie l\'image puis colle-la dans ton appli, ou enregistre-la.'}</p>`, async bd => {
    let cv;
    try { cv = await cvP; } catch (e) { console.error(e); toast('Impossible de créer l\'image', 'close'); return closeModal(); }
    const url = cv.toDataURL('image/png'), b64 = url.split(',')[1];
    $('.story-prev', bd).innerHTML = `<img src="${url}" alt="">`;
    $$('.story-actions .btn', bd).forEach(b => b.disabled = false);
    const blob = () => new Promise(r => cv.toBlob(r, 'image/png'));
    const download = () => { const a = document.createElement('a'); a.href = url; a.download = name + '.png'; a.click(); toast('Image enregistrée ✓', 'check'); };
    $('#st-share', bd).onclick = async () => {
      if (window.AuraNative?.shareImage) return AuraNative.shareImage(b64, name, text || '');
      const f = new File([await blob()], name + '.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f], text }).catch(() => { });
      download();
    };
    $('#st-save', bd).onclick = () => { if (window.AuraNative?.saveImage) { AuraNative.saveImage(b64, name); toast('Image enregistrée dans ta galerie (Images › Nightloop) ✓', 'check'); } else download(); };
    const cp = $('#st-copy', bd); if (cp) cp.onclick = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await blob() })]); toast('Image copiée ✓ colle-la où tu veux', 'check'); } catch { download(); } };
  });
}
/* choisir des lignes de paroles */
function lyricsPick(on) {
  on = on ?? !document.body.classList.contains('lyr-pick');
  document.body.classList.toggle('lyr-pick', on);
  $$('.ln.picked').forEach(e => e.classList.remove('picked'));
  let bar = $('#pick-bar');
  if (!on) { bar?.remove(); return; }
  if (!$('#np').classList.contains('open')) openNP('lyrics'); else setNPMode('lyrics');
  if (!bar) { bar = document.createElement('div'); bar.id = 'pick-bar'; document.body.appendChild(bar); }
  const upd = () => {
    const n = $$('#np-lyrics .ln.picked').length;
    bar.innerHTML = `<span>${n ? `${n} ligne${n > 1 ? 's' : ''} choisie${n > 1 ? 's' : ''}` : 'Touche jusqu\'à 4 lignes'}</span><button class="btn ghost sm" data-pick-cancel>Annuler</button><button class="btn solid sm" data-pick-go ${n ? '' : 'disabled'}>${icon('image')}Créer l'image</button>`;
    $('[data-pick-cancel]', bar).onclick = () => lyricsPick(false);
    $('[data-pick-go]', bar).onclick = () => {
      const ls = $$('#np-lyrics .ln.picked').map(e => L.lines[+e.dataset.li]?.x).filter(Boolean);
      const t = P.track; lyricsPick(false);
      shareStory(lyricsStory(ls, t), `nightloop-${(t.title || 'paroles').replace(/[^\w-]+/g, '-').slice(0, 30)}`, `${t.title} — ${t.artist}`);
    };
  };
  bar._upd = upd; upd();
  toast('Touche les lignes à mettre dans ta story', 'sparkle');
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-lyr-share]')) { e.stopPropagation(); return lyricsPick(true); }
  if (!document.body.classList.contains('lyr-pick')) return;
  const ln = e.target.closest('#np-lyrics .ln[data-li]'); if (!ln || ln.classList.contains('gap')) return;
  e.stopPropagation(); e.preventDefault();
  if (!ln.classList.contains('picked') && $$('#np-lyrics .ln.picked').length >= 4) return toast('4 lignes maximum', 'close');
  ln.classList.toggle('picked'); $('#pick-bar')?._upd?.();
}, true);

/* ============================ RÉVEIL EN MUSIQUE (téléphone) ============================ */
function alarmNext(a = S.settings.alarm) {
  if (!a?.on || !a.time) return 0;
  const [h, m] = a.time.split(':').map(Number), now = new Date();
  for (let k = 0; k < 8; k++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k, h, m, 0, 0);
    if (d > now && (!a.days?.length || a.days.includes(d.getDay()))) return d.getTime();
  }
  return 0;
}
/** Sons du réveil : 40 au hasard, ceux qui sont téléchargés en priorité (ils partent même sans réseau). */
async function alarmTracks(a) {
  let l = a.pl === 'daily' ? await dailyTracks(dailyMixes()[0]).catch(() => null) : a.pl === 'liked' ? S.liked : S.playlists.find(p => p.id === a.pl)?.tracks;
  l = (l?.length ? l : S.liked.length ? S.liked : S.recents).filter(t => t?.id && !t.ep);
  const mix = [...l].sort(() => Math.random() - .5), dl = t => !!S.downloads?.[t.id];
  return [...mix.filter(dl).slice(0, 20), ...mix.filter(t => !dl(t))].slice(0, 40).map(t => ({ id: t.id, title: t.title, artist: t.artist, thumb: t.thumb, duration: t.duration || 0, dl: dl(t) }));
}
/** Donne le réveil à Android : c'est lui qui sonne, même si Nightloop est fermée. */
async function alarmSchedule(quiet) {
  const a = S.settings.alarm, at = alarmNext();
  if (!window.AuraNative?.alarmPlan) return;
  const put = tracks => AuraNative.alarmPlan(JSON.stringify({ on: a.on, time: a.time, days: a.days, fade: a.fade ?? 60, vol: a.vol ?? 70, snooze: a.snooze ?? 9, vib: a.vib !== false, tracks }));
  put(alarmSchedule.last || []);                       // l'heure tout de suite, les sons juste après
  put(alarmSchedule.last = await alarmTracks(a));
  if (!quiet && at) {
    const mn = Math.max(1, Math.round((at - Date.now()) / 60000)), h = Math.floor(mn / 60);
    toast(`Réveil dans ${h ? h + ' h ' : ''}${mn % 60} min ⏰`, 'alarm');
  }
}
const alarmState = () => { try { return JSON.parse(AuraNative.alarmState()); } catch { return { on: S.settings.alarm.on, notif: true, full: true }; } };
/** Un réveil « une seule fois » qui a sonné se coupe tout seul : l'interface suit. */
window.auraAlarmSync = () => { const a = S.settings.alarm; if (a.on && !a.days.length && !alarmState().on) { a.on = false; save('settings'); if (route.v === 'settings') rerender(); } };
/** « Continuer dans Nightloop » sur l'écran du réveil. */
window.auraAlarmGo = (t, pos) => {
  const rest = (alarmSchedule.last || []).filter(x => x.id !== t.id).sort(() => Math.random() - .5);
  playList([t, ...rest], 0, 'Réveil');
  if (pos > 3) E.a.addEventListener('playing', () => { E.a.currentTime = pos; }, { once: true });
};
function alarmSettingsHTML() {
  const a = S.settings.alarm, pls = [['liked', 'Titres likés'], ['daily', 'Mix du jour 1'], ...S.playlists.map(p => [p.id, p.name])], st = alarmState();
  const seg = (k, cur, o) => `<div class="seg">${o.map(([v, n]) => `<button data-al="${k}" data-v="${v}" class="${cur === v ? 'on' : ''}">${n}</button>`).join('')}</div>`;
  const sel = (k, cur, o) => `<select class="set-input" data-als="${k}">${o.map(([v, n]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
  return `<div class="set-group"><h2>Réveil en musique</h2>
    <div class="set-row"><div class="lab"><b>Réveil</b><small>${a.on ? 'Prochain : ' + new Date(alarmNext()).toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : 'Nightloop te réveille avec ta musique, même fermée et écran verrouillé.'}</small></div><button class="switch ${a.on ? 'on' : ''}" id="al-on"></button></div>
    ${!st.notif ? `<div class="set-row"><div class="lab"><b>Notifications bloquées</b><small>Sans elles, tu n’auras pas les boutons du réveil.</small></div><button class="btn" data-al-allow="">Autoriser</button></div>` : !st.full ? `<div class="set-row"><div class="lab"><b>Affichage sur l’écran verrouillé</b><small>À autoriser pour voir le réveil en grand.</small></div><button class="btn" data-al-allow="1">Autoriser</button></div>` : ''}
    <div class="set-row al-row"><input type="time" class="set-input al-time" id="al-time" value="${a.time}">
      <div class="al-days">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button class="chip ${a.days.includes(d) ? 'on' : ''}" data-al-day="${d}" aria-label="${new Date(2026, 1, 1 + d).toLocaleString('fr-FR', { weekday: 'long' })}">${new Date(2026, 1, 1 + d).toLocaleString('fr-FR', { weekday: 'narrow' })}</button>`).join('')}</div>${a.days.length ? '' : '<small class="al-once">Aucun jour choisi : il sonne une seule fois.</small>'}</div>
    <div class="set-row"><div class="lab"><b>Musique</b><small>Lue en aléatoire, tes sons téléchargés d’abord. Si rien ne se lance, la sonnerie du téléphone prend le relais.</small></div><select class="set-input" id="al-pl">${pls.map(([id, n]) => `<option value="${esc(id)}" ${a.pl === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    <div class="set-row"><div class="lab"><b>Volume du réveil</b><small>À part du volume de la musique, même en mode silencieux.</small></div>${sel('vol', a.vol ?? 70, [30, 50, 70, 85, 100].map(v => [v, v + ' %']))}</div>
    <div class="set-row"><div class="lab"><b>Montée du son</b><small>Temps pour arriver au volume choisi.</small></div>${sel('fade', a.fade ?? 60, [[0, 'Aucune'], [30, '30 s'], [60, '1 min'], [120, '2 min'], [300, '5 min']])}</div>
    <div class="set-row"><div class="lab"><b>Répétition</b><small>Durée du bouton « Encore un peu ».</small></div>${seg('snooze', a.snooze ?? 9, [[5, '5 min'], [9, '9 min'], [15, '15 min']])}</div>
    <div class="set-row"><div class="lab"><b>Vibrer</b><small>En plus de la musique.</small></div><button class="switch ${a.vib !== false ? 'on' : ''}" id="al-vib"></button></div>
    <div class="set-row"><div class="lab"><b>Tester</b><small>Il sonne 10 secondes plus tard : verrouille ton téléphone pour voir.</small></div><button class="btn" id="al-test">${icon('alarm')}Essayer</button></div>
  </div>`;
}
function bindAlarmSettings(v) {
  if (!$('#al-on', v)) return;
  const a = S.settings.alarm, done = (quiet) => { save('settings'); alarmSchedule(quiet); rerender(); };
  $('#al-on', v).onclick = () => { a.on = !a.on; done(!a.on); if (!a.on) toast('Réveil désactivé', 'alarm'); };
  $('#al-time', v).onchange = e => { a.time = e.target.value || a.time; a.on = true; done(); };
  $$('[data-al-day]', v).forEach(b => b.onclick = () => { const d = +b.dataset.alDay; a.days = a.days.includes(d) ? a.days.filter(x => x !== d) : [...a.days, d]; done(!a.on); });
  $('#al-pl', v).onchange = e => { a.pl = e.target.value; done(true); };
  $$('[data-als]', v).forEach(s => s.onchange = () => { a[s.dataset.als] = +s.value; done(true); });
  $$('[data-al]', v).forEach(b => b.onclick = () => { a[b.dataset.al] = +b.dataset.v; done(true); });
  $('#al-vib', v).onclick = () => { a.vib = a.vib === false; done(true); };
  $('[data-al-allow]', v)?.addEventListener('click', e => { AuraNative.alarmAllow(!!e.target.dataset.alAllow); const back = () => { if (document.hidden) return; document.removeEventListener('visibilitychange', back); if (route.v === 'settings') rerender(); }; document.addEventListener('visibilitychange', back); });
  $('#al-test', v).onclick = async () => { await alarmSchedule(true); AuraNative.alarmTest(10); toast('Il sonne dans 10 secondes : tu peux verrouiller ton téléphone', 'alarm'); };
}

/* ============================ ANDROID AUTO / MONTRE : catalogue envoyé à l'appli Android ============================ */
function pushBrowse() {
  if (!window.AuraNative?.browseData) return;
  const cut = ts => (ts || []).filter(t => t?.id && !t.ep).slice(0, 150).map(t => ({ id: t.id, title: t.title, artist: t.artist, thumb: t.sq ? hiRes(t.thumb, 300) : t.thumb }));
  const lists = [
    { id: 'liked', name: 'Titres likés', tracks: cut(S.liked) },
    { id: 'recents', name: 'Écoutés récemment', tracks: cut(S.recents) },
    ...S.playlists.map(p => ({ id: p.id, name: p.name, tracks: cut(p.tracks) })),
  ].filter(l => l.tracks.length);
  try { AuraNative.browseData(JSON.stringify(lists)); } catch { }
}
window.auraPlayFrom = (lid, idx) => {
  const src = lid === 'liked' ? S.liked : lid === 'recents' ? S.recents : S.playlists.find(p => p.id === lid)?.tracks;
  if (src?.length) playList(src, Math.max(0, Math.min(src.length - 1, +idx || 0)), lid === 'liked' ? 'Titres likés' : lid === 'recents' ? 'Écoutés récemment' : S.playlists.find(p => p.id === lid)?.name || '');
};

/* « Ok Google, mets Stromae sur Nightloop », « … mes titres likés sur Nightloop », ou une recherche vocale dans Android Auto. */
window.auraVoice = async q => {
  const n = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  let w = n(q).replace(/ (sur|dans|on) (aura|night ?loop)$/, '');
  for (let i = 0; i < 3; i++) w = w.replace(/^(mets|met|joue|lance|ecoute|play|la|le|les|ma|mon|playlist) /, '');
  if (!w || /^(musique|de la musique|aura|night ?loop|quelque chose)$/.test(w)) {
    if (P.track) return P.paused && togglePlay();
    if (S.liked.length) return playList(S.liked, Math.floor(Math.random() * S.liked.length), 'Titres likés');
  }
  if (/^(mes )?(titres|sons|chansons)? ?(likes|aimes|preferes|favoris)$/.test(w)) return S.liked.length && playList(S.liked, 0, 'Titres likés');
  const pl = S.playlists.find(p => n(p.name) === w) || S.playlists.find(p => w.length > 3 && n(p.name).includes(w));
  if (pl?.tracks?.length) return playList(pl.tracks, 0, pl.name);
  const mine = [...S.liked, ...S.playlists.flatMap(p => p.tracks || [])].find(t => n(`${t.title} ${t.artist}`).includes(w) || n(`${t.title} de ${t.artist}`) === w);
  if (OFFLINE) { if (mine) return startRadio(mine); return toast('Hors ligne : je ne trouve pas ça dans tes sons', 'wifi'); }
  try {
    const r = (await search(q, 8)).filter(t => t?.id && !t.ep);
    if (!r.length) return toast(`Rien trouvé pour « ${q} »`, 'search');
    startRadio(r[0]);
  } catch { if (mine) startRadio(mine); else toast('Recherche impossible pour le moment', 'wifi'); }
};

/* ============================ MODE HORS LIGNE ============================ */
const needsNet = r => ['artist', 'album', 'ytpl', 'podcast', 'podcasts'].includes(r?.v) || (r?.v === 'collection' && ['mix', 'daily'].includes(r.kind));
function offlineToast(what = 'Cette fonction') { toast(`${what} : indisponible hors ligne`, 'download'); }
/** Mode hors ligne choisi dans les Réglages : Nightloop n'utilise plus Internet, même s'il y a du réseau. */
let offBack = false;
async function setManualOffline(on) {
  S.settings.offline = !!on; save('settings');
  if (on) return setOffline(true, { manual: true });
  offBack = true; OFFLINE = true;              // on revérifie le réseau avant de repasser en ligne
  await netCheck();
  if (OFFLINE) toast('Pas de connexion pour l’instant : Nightloop repassera en ligne dès qu’elle revient', 'wifi');
  offBack = false;
}
function setOffline(off, { manual = false } = {}) {
  if (!off && S.settings.offline) off = true;  // hors ligne choisi par l'utilisateur : il le reste
  if (off === OFFLINE) return;
  OFFLINE = off;
  document.body.classList.toggle('offline', off);
  let pill = $('#offline-pill');
  if (!pill) {
    pill = document.createElement('button'); pill.id = 'offline-pill'; pill.innerHTML = `${icon('download')}<span>Hors ligne</span>`;
    pill.onclick = () => S.settings.offline
      ? toast(`Mode hors ligne choisi : tes ${Object.keys(S.downloads || {}).length} sons téléchargés restent disponibles`, 'download', null, { label: 'Repasser en ligne', fn: () => { setManualOffline(false); if (route.v === 'settings') rerender(); } })
      : toast(`Mode hors ligne : tes ${Object.keys(S.downloads || {}).length} sons téléchargés restent disponibles`, 'download');
    $('#topbar')?.appendChild(pill);
  }
  if (off) {
    toast(manual ? 'Mode hors ligne activé : seuls tes sons téléchargés sont lus' : 'Pas de connexion : mode hors ligne activé', 'download');
    if (needsNet(route)) go({ v: 'library' }, { replace: true });
    else if (route.v === 'search' && route.q) render();
  } else {
    toast(offBack ? 'Mode hors ligne désactivé ✓' : 'Connexion retrouvée ✓', 'check');
    memo.clear();
    if (['search', 'home'].includes(route.v)) render();
  }
}
/* Vrai accès à Internet ? On essaie toujours pour de vrai : au passage Wi-Fi -> 4G, navigator.onLine du WebView
   reste « faux » un moment alors que la 4G marche déjà. Plusieurs appels en même temps partagent la même vérification. */
const ping = (u, ms) => { const c = new AbortController(), tm = setTimeout(() => c.abort(), ms); return fetch(u, { mode: 'no-cors', cache: 'no-store', signal: c.signal }).finally(() => clearTimeout(tm)); };
function netCheck() {
  if (S.settings?.offline) return Promise.resolve(setOffline(true, { manual: true }));
  return netCheck.p || (netCheck.p = (async () => {
    let ok = true;
    try { await ping('https://www.gstatic.com/generate_204', 5000); }
    catch { try { await ping('https://1.1.1.1/cdn-cgi/trace', 4000); } catch { ok = false; } }
    netCheck.at = Date.now(); netCheck.p = null;
    netApply(ok);
  })());
}
function netApply(ok) {
  setOffline(!ok);
  if (ok && S.wifiLater.length && Date.now() - (netCheck.wl || 0) > 120000) { netCheck.wl = Date.now(); syncOffline(); }   // retour en Wi-Fi : on récupère les sons filtrés en 4G
}
addEventListener('online', netCheck);
addEventListener('offline', () => { setTimeout(netCheck, 2500); setTimeout(netCheck, 8000); });   // souvent juste un changement de réseau : on vérifie avant de passer hors ligne
let netTick = 0;
setInterval(() => { netTick++; if (OFFLINE && !S.settings?.offline ? netTick % 2 === 0 : netTick % 12 === 0 && document.visibilityState === 'visible') netCheck(); }, 2500);   // hors ligne : on revérifie toutes les 5 s, sinon toutes les 30 s
setTimeout(netCheck, S.settings?.offline ? 0 : 1500);
