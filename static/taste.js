/* =====================================================================
   AURA — goûts : récolte les écoutes, les partage entre les appareils du
   profil et fait le lien entre le moteur (reco.js) et l'appli.
   Le journal est gardé sur l'appareil (IndexedDB) et marche hors ligne.
   (Chargé avant app.js.)
   ===================================================================== */
'use strict';
const RX = { pid: null, db: null, ev: new Map(), model: null, dirty: true, known: new Set(), cur: null, why: null, skips: 0, last: Date.now(), graph: {}, wx: null, off: {}, city: null, busy: false, home: null, seen: {} };
const rxNowS = () => Math.round(Date.now() / 1000);
const rxOn = () => !GUEST && !!RX.pid;
let rxSeq = 0;
const rxId = () => DEV.id.slice(0, 10) + '.' + (rxSeq = Math.max(rxSeq + 1, Date.now())).toString(36) + Math.floor(Math.random() * 1296).toString(36);

/* ---------- journal sur l'appareil ---------- */
const rxReq = r => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
function rxDB(pid) {
  const r = indexedDB.open('aura-taste-' + pid, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('ev', { keyPath: 'i' }); r.result.createObjectStore('out', { keyPath: 'i' }); r.result.createObjectStore('kv'); };
  return rxReq(r);
}
const rxStore = (s, m = 'readwrite') => RX.db.transaction(s, m).objectStore(s);
function rxWrite(l, out) {
  if (!RX.db || !l.length) return Promise.resolve();
  const tx = RX.db.transaction(out ? ['ev', 'out'] : ['ev'], 'readwrite');
  for (const e of l) { tx.objectStore('ev').put(e); if (out) tx.objectStore('out').put(e); }
  return new Promise((ok, ko) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => ko(tx.error); });
}
/** ouvre le journal du profil (au démarrage et quand on change de profil) */
async function rxOpen(pid) {
  if (GUEST || !pid || RX.pid === pid || RX.opening === pid) return;
  RX.opening = pid;
  const from = RX.pid || store.get('rxPid', null);
  try {
    const db = await rxDB(pid);
    const all = await rxReq(db.transaction('ev').objectStore('ev').getAll()), g = await rxReq(db.transaction('kv').objectStore('kv').get('graph'));
    if (RX.opening !== pid) return db.close();                       // encore un changement de profil entre-temps
    RX.db?.close(); Object.assign(RX, { db, pid, ev: new Map(), known: new Set(), model: null, dirty: true, graph: g || {}, home: null, off: {}, city: null, setT: 0, cut: 0, synced: false, opening: null });
    for (const e of all.filter(x => x.k === 'x')) rxTake(e);
    RX.wipe = false; for (const e of all) rxTake(e);
    store.set('rxPid', pid);
    if (from === 'local' && pid !== 'local') {                       // 1er lien avec un PC : les écoutes d'avant rejoignent le profil
      const o = await rxDB('local'), l = await rxReq(o.transaction('ev').objectStore('ev').getAll());
      for (const e of l) rxTake(e);
      await rxWrite(l, true); const tx = o.transaction('ev', 'readwrite'); tx.objectStore('ev').clear(); tx.oncomplete = () => o.close();
    }
    rxRecover();
    await rxSync(); if (pid === 'local') rxImport();
    rxTrim();
  } catch (e) { console.warn('goûts', e); RX.opening = null; RX.pid = RX.pid || pid; }
}
/** au-delà de 40 000 écoutes, l'appareil ne garde que les plus récentes (le PC garde tout) */
function rxTrim() {
  const l = [...RX.ev.values()].filter(e => e.k === 'p' || e.k === 'f'); if (l.length < 40000) return;
  const s = rxStore('ev'); l.sort((a, b) => a.t - b.t).slice(0, l.length - 30000).forEach(e => { RX.ev.delete(e.i); s.delete(e.i); }); RX.dirty = true;
}
function rxTake(e) {
  if (RX.ev.has(e.i) || RX.cut && e.k !== 'x' && e.t <= RX.cut) return false;
  RX.ev.set(e.i, e);
  if (e.k === 'm') RX.known.add(e.i);
  if (e.k === 's' && e.t >= (RX.setT || 0)) { RX.setT = e.t; RX.off = e.off || {}; RX.city = e.city || null; RX.ext = Array.isArray(e.ext) ? e.ext : []; }
  if (e.k === 'x' && e.t > (RX.cut || 0)) { RX.cut = e.t; RX.wipe = true; }
  return true;
}
/** « tout effacer » : oublie ce qui date d'avant, garde les fiches des titres écoutés depuis */
function rxWipe() {
  if (!RX.wipe) return; RX.wipe = false;
  const keep = new Set([...RX.ev.values()].filter(e => e.k === 'p' && e.t > RX.cut).map(e => e.x)), s = RX.db && rxStore('ev'), o = RX.db && rxStore('out'), re = [];
  for (const e of [...RX.ev.values()]) if (e.k !== 'x' && e.t <= RX.cut) { RX.ev.delete(e.i); s?.delete(e.i); o?.delete(e.i); if (e.k === 'm') { RX.known.delete(e.i); if (keep.has(e.x)) re.push({ ...e, t: RX.cut + 1 }); } }
  if (![...RX.ev.values()].some(e => e.k === 's')) { RX.off = {}; RX.city = null; RX.ext = []; RX.setT = 0; }
  RX.graph = {}; RX.home = null; RX.model = null; RX.tk = RX.late = null; RX.dirty = true; if (RX.db) rxStore('kv').put({}, 'graph');
  if (re.length) rxLog(re);
}
/** fiches des titres du journal : identifiant → { n titre, a artiste, al album, d durée } */
const rxMetas = () => new Map([...RX.ev.values()].filter(e => e.k === 'm').map(e => [e.x, e]));
function rxLog(l) {
  l = (Array.isArray(l) ? l : [l]).filter(e => rxTake(e)); if (!l.length) return;
  rxFeed(l);
  rxWrite(l, true).then(() => rxSyncSoon()).catch(e => console.warn('goûts', e));
}
function rxFeed(l) { for (const e of l) { RX.model?.add(e); RX.late?.push(e); } }
/* ---------- synchro avec le PC (donc avec les autres appareils) ---------- */
let rxT = null;
function rxSyncSoon(ms = 4000) { clearTimeout(rxT); rxT = setTimeout(rxSync, ms); }
async function rxSync() {
  if (!rxOn() || !RX.db || RX.pid === 'local') return;
  if (RX.busy) { RX.again = true; return; }
  RX.busy = true; const pid = RX.pid, db = RX.db; let got = 0;
  try {
    let st = await rxReq(db.transaction('kv').objectStore('kv').get('cur')) || {};
    for (let n = 0; n < 400; n++) {
      const out = await rxReq(db.transaction('out').objectStore('out').getAll(null, 500));
      const r = await fetch('/api/taste', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profile: pid, cur: st.cur || 0, epoch: st.epoch, ev: out }) });
      if (!r.ok) break;                                             // PC éteint ou pas encore à jour : on garde tout pour plus tard
      const j = await r.json(); if (RX.pid !== pid) break;
      const fresh = j.ev.filter(e => rxTake(e)); got += fresh.filter(e => e.k !== 'm' || !RX.model).length;
      await rxWrite(fresh, false);
      const tx = db.transaction(['out', 'kv'], 'readwrite'); out.forEach(e => tx.objectStore('out').delete(e.i));
      st = { cur: j.cur, epoch: j.epoch }; tx.objectStore('kv').put(st, 'cur');
      await new Promise((ok, ko) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => ko(tx.error); });
      const t0 = RX.model?.lastT || 0;                                   // récent : on complète le modèle ; ancien (appareil resté hors ligne) : on relit tout dans l'ordre
      if (fresh.length) { if (fresh.length < 200 && fresh.every(e => e.k === 'm' || e.t > t0 - 900) && !fresh.some(e => e.k === 's')) rxFeed(fresh); else RX.dirty = true; }
      rxWipe();
      if (!j.more && out.length < 500) { if (!RX.synced) { RX.synced = true; rxImport(); histHeal(); } break; }
    }
  } catch { } finally { RX.busy = false; if (RX.again) { RX.again = false; rxSyncSoon(1500); } }
  if (got) rxRedraw();
}
/** Redessine « Mes goûts », mais jamais pendant qu'on écrit dans un de ses champs (le texte serait perdu) : on attend qu'on en sorte. */
function rxRedraw() {
  if (route.v !== 'taste') return;
  const a = document.activeElement;
  if (/INPUT|TEXTAREA/.test(a?.tagName) && a.closest('#view, .view, main')) { if (!a._rxWait) { a._rxWait = true; a.addEventListener('blur', () => setTimeout(() => route.v === 'taste' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName) && rerender(), 200), { once: true }); } return; }
  rerender();
}
setInterval(() => { if (!document.hidden || !P.paused) rxSync(); }, 5 * 60000);

/* ---------- l'historique d'avant (une seule fois, même identifiant sur tous les appareils) ---------- */
function rxImport() {
  const first = Math.min(Infinity, ...[...RX.ev.values()].filter(e => e.k === 'p' && e.i[0] !== '~').map(e => e.t));
  const pool = libPool(), l = [];
  for (const h of S.hist) {
    const t = h[1] * 60, i = `~${h[1]}.${h[0]}`.slice(0, 78); if (t >= first || RX.ev.has(i) || RX.cut >= t || !h[4] || /^(rs_|ep_)/.test(h[0])) continue;
    const tr = pool.get(h[0]) || { id: h[0], title: h[4], artist: h[3], artistId: h[5] }; if (tr.ep) continue;
    const d = tr.duration || 200; l.push(...rxMeta(tr), { i, k: 'p', k2: 'h', t, x: h[0], s: h[2], d, e: h[2] >= d * .85 ? 'e' : 'n' });
  }
  if (l.length) { rxLog(l); RX.dirty = true; }
}
/** fiche d'un titre : écrite une seule fois */
function rxMeta(t) {
  const i = ('m.' + t.id).slice(0, 78); if (RX.known.has(i) || !t.title) return []; RX.known.add(i);
  const m = { i, k: 'm', t: Math.max(rxNowS(), (RX.cut || 0) + 1), x: t.id, n: t.title, a: t.artist, d: t.duration || 0 };
  for (const [a, b] of [['ai', 'artistId'], ['al', 'album'], ['ad', 'albumId'], ['th', 'thumb'], ['sq', 'sq'], ['vt', 'vt']]) if (t[b]) m[a] = t[b];
  return [m];
}

/* ---------- le modèle ---------- */
/* ---------- comptes liés : Nightloop apprend tes artistes depuis Deezer, Spotify ou YouTube, sans rien importer ---------- */
const rxFollows = () => [...S.follows.map(a => a.name), ...(RX.ext || []).flatMap(x => x.arts || [])];
function rxJsonp(url) {
  return new Promise((ok, ko) => {
    const cb = 'rxj' + Math.random().toString(36).slice(2), s = document.createElement('script');
    const done = () => { clearTimeout(tm); delete window[cb]; s.remove(); }, tm = setTimeout(() => { done(); ko('délai'); }, 15000);
    window[cb] = d => { done(); ok(d); }; s.onerror = () => { done(); ko('réseau'); };
    s.src = url + (url.includes('?') ? '&' : '?') + 'output=jsonp&callback=' + cb; document.head.appendChild(s);
  });
}
const rxTopArts = names => { const c = new Map(); for (const n of names) { const a = mainArtist(n); if (a) c.set(a, (c.get(a) || 0) + 1); } return [...c].sort((a, b) => b[1] - a[1]).slice(0, 80).map(x => x[0]); };
async function rxLink(txt) {
  txt = txt.trim(); if (!txt) return;
  const dz = txt.match(/deezer\.com\/(?:\w{2}\/)?profile\/(\d+)/) || txt.match(/^(\d{4,})$/);
  let item;
  if (dz) {
    const id = dz[1], api = p => rxJsonp(`https://api.deezer.com/user/${id}${p}`);
    const [u, ar, tr] = await Promise.all([api(''), api('/artists?limit=100').catch(() => ({})), api('/tracks?limit=300').catch(() => ({}))]);
    if (u?.error) throw 'Profil Deezer introuvable. Vérifie le lien.';
    const names = [...(ar.data || []).flatMap(a => [a.name, a.name]), ...(tr.data || []).map(t => t.artist?.name)].filter(Boolean);
    if (!names.length) throw 'Ce profil Deezer est privé ou vide. Rends tes favoris publics dans Deezer, puis réessaie.';
    item = { src: 'Deezer', label: u.name || 'Profil Deezer', arts: rxTopArts(names), n: names.length };
  } else if (/https?:\/\/\S*(spotify|deezer|youtube|youtu\.be)/.test(txt)) {
    const pls = await trParse(txt), tracks = pls.flatMap(p => p.tracks || p.items || []).filter(t => t?.artist);
    if (!tracks.length) throw 'Playlist vide ou privée.';
    item = { src: /spotify/.test(txt) ? 'Spotify' : /deezer/.test(txt) ? 'Deezer' : 'YouTube', label: pls[0]?.name || 'Playlist', arts: rxTopArts(tracks.map(t => t.artist)), n: tracks.length };
  } else throw 'Colle un lien de profil Deezer, ou un lien de playlist Spotify, Deezer ou YouTube.';
  item.at = Date.now(); item.arts = item.arts.slice(0, 80);
  rxSet({ ext: [item, ...(RX.ext || []).filter(x => x.label !== item.label || x.src !== item.src)].slice(0, 8) });
  RX.model = null; return item;
}
function rxLib() { return { liked: S.liked, playlists: S.playlists.map(p => p.tracks || []), follows: rxFollows(), plays: RX.cut ? {} : S.plays, graph: RX.graph, off: RX.off }; }
/** le modèle est relu par petits morceaux, sans bloquer l'appli ; en attendant, on se sert de l'ancien */
let rxSig = '';
function rxModel() {
  const k = S.liked.length + '|' + (S.liked[0]?.id || '') + '|' + S.follows.length + '|' + S.playlists.length + '|' + (RX.ext || []).map(x => x.at).join();
  if (!RX.model) { RX.model = new Reco.Model(rxLib()); rxNames(RX.model); rxSig = k; RX.dirty = true; }
  else if (rxSig !== k) { rxSig = k; const m = RX.model; m.liked = new Set(S.liked.map(t => t.id)); m.follow = new Set(rxFollows().map(Reco.fold)); S.liked.slice(0, 50).forEach(t => m.learnMeta(t)); }
  if (RX.dirty) { RX.dirty = false; rxBuild(); }
  return RX.model;
}
function rxNames(m) { let n = null, at = 0; m.names = a => { if (!n || m.meta.size !== at) { at = m.meta.size; n = new Map(); for (const x of m.meta.values()) if (x.artist && !n.has(x.art)) n.set(x.art, mainArtist(x.artist)); } return n.get(a) || ''; }; }
async function rxBuild() {
  const tk = RX.tk = {}, pid = RX.pid; RX.late = [];
  const l = Reco.order([...RX.ev.values()], 8000), m = new Reco.Model(rxLib()); rxNames(m);
  for (let i = 0; i < l.length;) { const t0 = performance.now(); while (i < l.length && performance.now() - t0 < 8) m.add(l[i++]); await sleep(0); if (RX.tk !== tk || RX.pid !== pid) return; }
  for (const e of RX.late) m.add(e);
  RX.late = null; RX.tk = null; RX.model = m; RX.home = null;
  rxRedraw();
}
const rxOut = () => { const n = ((OUT.key || '') + ' ' + (OUT.name || '')).toLowerCase(); return /casque|couteur|head|ear|buds|airpod|bluetooth|\bbt\b/.test(n) ? 'c' : /hdmi|\btv\b|télé/.test(n) ? 't' : 'h'; };
function rxCtx() { const o = { t: rxNowS(), dv: DEV.kind === 'phone' ? 'tel' : 'pc', ou: rxOut() }; if (OFFLINE) o.of = 1; if (RX.wx && !RX.off.meteo && Date.now() - RX.wx.at < 3 * H * 1000) { o.wx = RX.wx.c; o.tp = RX.wx.t; } return o; }
/** classe des titres : le point d'entrée utilisé partout dans l'appli */
function rxRank(tracks, o = {}) {
  try { const m = rxModel(), now = rxCtx(), l = m.rank(tracks, now, o); if (o.why) { const u = {}; l.forEach(s => s.why = m.why(s, now, u)); } return l; }
  catch (e) { console.error('goûts', e); return tracks.filter(t => t?.id).slice(0, o.n || 1e9).map(t => ({ t, why: '' })); }
}
/** goût pour un artiste, à l'ancienne échelle (recherche) */
function rxTaste(artist) {
  try { const m = rxModel(), t = rxNowS(); let b = 0; for (const a of String(artist || '').split(/\s*(?:,|&|\sx\s|\sfeat\.?|\sft\.?|\set\s)\s*/i)) { const k = Reco.fold(a); if (k) b = Math.max(b, m.artAff(k, t) * 1.3 + (m.follow.has(k) ? .5 : 0) + m.near(k, m.vecOf(k), t) * .3); } return Math.pow(2, 6 * Math.min(1, b)) - 1; } catch { return 0; }
}
/** les titres similaires apprennent au moteur quels artistes vont ensemble */
let rxGT = null;
function rxSee(id, list) {
  const t = P.track?.id === id ? P.track : RX.model?.meta.get(id) || S.liked.find(x => x.id === id); if (!t?.artist || !list?.length || GUEST) return;
  const a = Reco.main(t.artist), g = RX.graph[a] = RX.graph[a] || {};
  for (const x of list) { const b = Reco.main(x.artist); if (b && b !== a) g[b] = (g[b] || 0) + 1; }
  const es = Object.entries(g); if (es.length > 40) RX.graph[a] = Object.fromEntries(es.sort((x, y) => y[1] - x[1]).slice(0, 40));
  const ks = Object.keys(RX.graph); if (ks.length > 900) delete RX.graph[ks[0]];
  if (RX.model) { RX.model.vec.delete(a); RX.model.knn = null; }
  clearTimeout(rxGT); rxGT = setTimeout(() => { if (RX.db) rxStore('kv').put(RX.graph, 'graph'); }, 5000);
}
/** profil récent : découvre petit à petit les artistes proches des tiens (40 au début, puis 12 par jour, jamais en données mobiles) */
setInterval(async () => {
  if (!rxOn() || OFFLINE || document.hidden || !RX.db) return;
  const d = store.get('rxWarm', {}), day = today(); const max = Object.keys(RX.graph).length < 40 ? 40 : 12; if (d.day === day && d.n >= max) return;
  if (STANDALONE && !(await api('/api/native/net').catch(() => null))?.unmetered) return;
  const m = rxModel(), a = m.tops(rxNowS(), 50).map(x => x[0]).find(k => !RX.graph[k]); if (!a) return;
  const t = [...S.liked, ...S.recents].find(x => Reco.main(x.artist) === a && /^[\w-]{11}$/.test(x.id)); if (!t) { RX.graph[a] = {}; return; }
  store.set('rxWarm', { day, n: (d.day === day ? d.n : 0) + 1 }); radio(t.id).catch(() => { });
}, 40000);

/* ---------- récolte : une fiche par titre écouté ---------- */
for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(e, () => { RX.last = Date.now(); }, { passive: true, capture: true });
function rxOrigin() {
  const n = P.ctxName || '', r = P.ctxRoute;
  if (P.cur === 'sugg') return 'sg'; if (P.cur === 'user') return JAMS ? 'jam' : 'file';
  if (P.radioFrom > 0 && P.order[P.pos] >= P.radioFrom || /^Radio/.test(n)) return 'ra';
  if (/^Recherche|^Téléchargés ·/.test(n)) return 'se'; if (/^Pour toi/.test(n)) return 'rc'; if (/^Mix/.test(n) || r?.kind === 'daily') return 'mix';
  return r?.kind === 'liked' ? 'lk' : r?.kind === 'playlist' ? 'pl' : r?.v === 'album' ? 'al' : 'li';
}
/** début d'un titre ; why : a = enchaîné tout seul, n = suivant, b = précédent, r = en boucle, c = choisi */
function rxStart(t, at = 0) {
  const why = RX.why || 'c'; RX.why = null;
  if (RX.cur?.x === t.id && at > 0) { RX.cur.a = RX.cur.pos = null; return; }                      // même titre relancé là où il en était (coupure)
  rxEnd(why); if (GUEST || t.ep || /^rs_/.test(t.id)) return;
  if (why !== 'a' && why !== 'r') RX.last = Date.now();
  if (why === 'c') RX.skips = 0;                                     // tu choisis toi-même : nouveau départ
  const same = RX.prevX === t.id; RX.prevX = t.id;
  RX.cur = { x: t.id, tr: t, at0: Date.now(), t: rxNowS(), s: 0, pos: null, tick: Date.now(), o: rxOrigin(), m: why === 'c' ? 1 : 0, c: rxCtx(), ps: 0, bk: 0, fw: 0, r: why === 'r' || same && why === 'b' ? 1 : 0, j: JAMS ? 1 : 0, au: [0, 0, 0, 0], an: 0 };
}
function rxEnd(why) {
  const c = RX.cur; if (!c) return; RX.cur = null; store.set('rxCur', null);
  rxTick(c, true); lbListen(c);
  const d = Math.round(c.dur || c.tr.duration || 0), e = why === 'a' || why === 'r' || c.s >= d * .9 && d ? 'e' : why;
  if (c.s < 1 && e !== 'n') return;
  const st = S.settings, ev = { i: rxId(), k: 'p', t: c.t, x: c.x, s: Math.round(c.s), d, e, o: c.o, dv: c.c.dv, ou: c.c.ou };
  const add = { m: c.m, of: c.c.of, wx: c.c.wx, tp: c.c.tp, ps: c.ps, bk: c.bk, fw: c.fw, r: c.r, j: c.j, ly: c.ly, id: c.idle > 10 ? Math.round(c.idle) : 0 };
  for (const k in add) if (add[k] || (k === 'wx' || k === 'tp') && add[k] === 0) ev[k] = add[k];
  ev.v = st.muted ? 0 : Math.round(st.volume * 10); if (c.s) ev.at = Math.round(c.pos || 0);
  RX.skips = e === 'n' && c.s < 1 ? RX.skips : e === 'n' && c.s < Math.max(35, d * .3) ? RX.skips + 1 : e === 'e' ? 0 : RX.skips;
  rxLog([...rxMeta(c.tr), ...rxSound(c), ev]);
}
/** temps vraiment écouté, calculé sur la position : juste même quand le téléphone ralentit l'appli en veille */
function rxTick(c = RX.cur, end) {
  if (!c) return; const a = c.a || (c.a = E.a), now = Date.now(), p = a.currentTime || 0, w = (now - c.tick) / 1000; c.tick = now;
  if (isFinite(a.duration) && a.duration > 0 && (!end || c.dur == null)) c.dur = a.duration;
  if (c.pos != null && p !== c.pos) { const d = p - c.pos; if (d > 0 && d <= w * 1.3 + 1.5) c.s += d; else if (d < -3) c.bk++; else if (d > 0) { c.fw++; } }
  else if (c.pos != null && !c.still && P.paused) c.ps++;
  c.still = c.pos != null && p === c.pos; c.pos = p;
  c.idle = Math.max(c.idle || 0, (now - RX.last) / 60000);
  if (!c.ly && npMode === 'lyrics' && $('#np.open')) c.ly = 1;
}
/* son du titre : énergie, aigus, basses (mesurés en jouant, sans rien télécharger) + tempo, une seule fois par titre */
const rxF = new Uint8Array(1024), rxW = new Float32Array(1024);
setInterval(() => {
  const c = RX.cur; if (!c || P.paused || remoteDev()) return; rxTick(c);
  if (c.tick - (c.sv || 0) > 10000) { c.sv = c.tick; store.set('rxCur', { x: c.x, t: c.t, s: Math.round(c.s), d: Math.round(c.dur || c.tr.duration || 0), o: c.o, tr: slim(c.tr), pid: RX.pid, dv: c.c.dv, ou: c.c.ou }); }
  const an = E.decks[E.active]?.an; if (!an || !E.ctx || document.hidden || c.s < 15 || c.an >= 60 || RX.off.son || RX.known.has('a.' + c.x)) return;
  an.getByteFrequencyData(rxF); let s = 0, m = 0, b = 0; for (let i = 1; i < 700; i++) { const v = rxF[i]; s += v; m += v * i; if (i < 8) b += v; }
  if (s < 2000) return; c.au[0] += s / 700 / 255; c.au[1] += m / s / 300; c.au[2] += b / 7 / 255; c.an++;
  if (c.an === 8 && !c.beat) rxBeat(c, an);
}, 1000);
function rxBeat(c, an) {
  c.beat = 1; const env = [], t0 = performance.now();
  const h = setInterval(() => {
    const t = (performance.now() - t0) / 1000; if (t > 11 || RX.cur !== c || P.paused) { clearInterval(h); if (t > 8) { const o = []; let k = 0; for (let x = 0; x < t - .1; x += .02) { while (k < env.length - 1 && env[k + 1][0] <= x) k++; o.push(env[k][1]); } c.au[3] = Reco.tempo(o, 50); } return; }
    an.getFloatTimeDomainData(rxW); let s = 0, l = 0; for (let i = 0; i < 1024; i++) { l += (rxW[i] - l) * .06; s += l * l; } env.push([t, Math.sqrt(s / 1024)]);
  }, 20);
}
function rxSound(c) {
  const i = ('a.' + c.x).slice(0, 78), o = []; if (c.an < 20 || RX.ev.has(i)) return o; RX.known.add(i);
  o.push({ i, k: 'm', t: rxNowS(), x: c.x, au: [...c.au.slice(0, 3).map(v => Math.round(v / c.an * 1000) / 1000), c.au[3] ? Math.round((c.au[3] - 115) / 4) / 10 || .01 : 0] }); return o;
}
/** appli fermée en pleine écoute : on récupère le morceau commencé au démarrage suivant */
function rxRecover() {
  const c = store.get('rxCur', null); if (!c || RX.cur || c.pid !== RX.pid) return; store.set('rxCur', null);
  if (c.s > 5) rxLog([...rxMeta(c.tr), { i: (DEV.id.slice(0, 10) + '.q' + c.t), k: 'p', t: c.t, x: c.x, s: c.s, d: c.d, e: c.s > c.d * .9 && c.d ? 'e' : 'q', o: c.o, dv: c.dv, ou: c.ou }]);
}
/** avis : j'aime, ajout à une playlist, partage… */
function rxFeel(f, t, x = {}) { if (GUEST || !t?.id || t.ep) return; rxLog([...rxMeta(t), { i: rxId(), k: 'f', f, t: rxNowS(), x: t.id, ...x }]); }
/** langue (d'après les paroles) et année (d'après l'album) : une seule fois par titre */
const rxLangs = { fr: /\b(je|tu|les|des|dans|pas|est|mais|pour|c'est|j'ai|moi|toi)\b/gi, en: /\b(the|you|and|i'm|my|me|it|that|don't|like|with|your)\b/gi, es: /\b(que|el|los|una|por|con|mi|yo|pero|más|como|quiero)\b/gi, pt: /\b(não|você|uma|meu|minha|eu|pra|com|mais|ela)\b/gi };
function rxLyrics(t, txt) {
  const i = ('l.' + t.id).slice(0, 78); if (GUEST || t.ep || RX.ev.has(i) || !txt || txt.length < 200) return;
  const s = txt.slice(0, 3000), l = Object.entries(rxLangs).map(([k, r]) => [(s.match(r) || []).length, k]).sort((a, b) => b[0] - a[0]); if (l[0][0] < 8 || l[0][0] < l[1][0] * 1.3) return;
  rxLog([...rxMeta(t), { i, k: 'm', t: rxNowS(), x: t.id, lg: l[0][1] }]);
}
async function rxYear(t) {
  const i = ('y.' + t.id).slice(0, 78); if (!t.albumId || GUEST || OFFLINE || RX.ev.has(i) || RX.off.musique) return;
  const a = await mapi(`/api/music/album/${t.albumId}`).catch(() => null), y = +a?.year; if (y > 1900) rxLog([...rxMeta(t), { i, k: 'm', t: rxNowS(), x: t.id, y }]);
}
setInterval(() => { const c = RX.cur; if (c && c.s > 60 && !c.yr) { c.yr = 1; rxYear(c.tr); } }, 20000);

/* ---------- météo (seulement si une ville est choisie ; position arrondie à ~10 km, service gratuit sans clé) ---------- */
async function rxWeather() {
  if (!rxOn() || !RX.city || RX.off.meteo || OFFLINE || RX.wx && Date.now() - RX.wx.at < 40 * 60000) return;
  try { const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${RX.city.la}&longitude=${RX.city.lo}&current=temperature_2m,weather_code`).then(x => x.json()); RX.wx = { at: Date.now(), c: r.current.weather_code, t: Math.round(r.current.temperature_2m) }; } catch { }
}
setInterval(() => { if (!P.paused || !document.hidden) rxWeather(); }, 5 * 60000); setTimeout(rxWeather, 12000);
async function rxCity(name) {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=fr&name=${encodeURIComponent(name)}`).then(x => x.json()).catch(() => null), c = r?.results?.[0];
  if (!c) return toast('Ville introuvable', 'close');
  rxSet({ city: { n: c.name, la: Math.round(c.latitude * 10) / 10, lo: Math.round(c.longitude * 10) / 10 } }); RX.wx = null; await rxWeather(); toast(`Météo de ${c.name} activée`, 'check'); rerender();
}
function rxSet(o) { rxLog({ i: rxId(), k: 's', t: Math.max(rxNowS(), (RX.setT || 0) + 1), off: RX.off, city: RX.city, ext: RX.ext || [], ...o }); RX.dirty = true; RX.home = null; }

/* ---------- la suite de la file s'adapte à ce que tu gardes et à ce que tu passes ---------- */
function rxArrange() {
  if (P.hand || GUEST || JAMS || JR || S.settings.repeat === 'one' || P.list[0]?.ep) return;
  const a = P.pos + 1, rest = P.order.slice(a), sk = RX.skips > 0, smart = smartOn() && S.settings.shuffle;
  if (smart && (sk || (P.arr = (P.arr || 0) + 1) % 10 === 1)) {          // aléatoire intelligent : l'ordre reste varié, mais colle au moment
    const k = Math.min(40, rest.length), w = rest.slice(0, k), by = new Map(w.map(i => [P.list[i].id, i]));
    const r = rxRank(w.map(i => P.list[i]), { explore: .5, perArtist: 99 }).map(s => by.get(s.t.id)).filter(i => i != null), miss = w.filter(i => !r.includes(i));
    P.order.splice(a, k, ...r, ...miss);
    if (sk && P.sugg?.length > 1) P.sugg = rxRank(P.sugg, { fresh: .5, perArtist: 2 }).map(s => s.t);
  } else if (!smart && sk && P.radioFrom != null) {                         // radio : on retrie ce qu'elle avait prévu
    const i0 = rest.findIndex(i => i >= P.radioFrom); if (i0 < 0) return;
    const w = rest.slice(i0), by = new Map(w.map(i => [P.list[i].id, i])), r = rxRank(w.map(i => P.list[i]), { fresh: .5 }).map(s => by.get(s.t.id)), miss = w.filter(i => !r.includes(i));
    P.order.splice(a + i0, w.length, ...r, ...miss);
    if (RX.skips >= 3 && !P.radioLoading) { RX.skips = 1; rxMood(a + i0); }
  }
}
/** 3 titres passés d'affilée : on change d'ambiance, à partir de ce que tu aimes à ce moment-là */
async function rxMood(at) {
  const list = P.list, seeds = rxRank([...libPool().values()].filter(t => /^[\w-]{11}$/.test(t.id)), { n: 3, perArtist: 1 }).map(s => s.t);
  const c = OFFLINE ? Object.values(S.downloads || {}) : [...seeds, ...(await Promise.all(seeds.map(t => radio(t.id).catch(() => [])))).flat()];
  if (P.list !== list) return; const have = new Set([...list.map(t => t.id), ...P.back.slice(-30).map(b => b.t.id)]);
  const more = rxRank(c.filter(t => t?.id && !have.has(t.id)), { n: 20, fresh: .4 }).map(s => slim(s.t)); if (!more.length) return;
  const b = P.list.length; P.list.push(...more); P.order.splice(Math.max(at, P.pos + 1), 0, ...more.map((_, i) => b + i)); refreshRightPanel(); toast('On change d\'ambiance', 'sparkle');
}
/** titres pour prolonger la file */
async function rxNext(t, n = 25) {
  const known = new Set([...P.list.map(x => x.id), ...P.back.slice(-40).map(b => b.t.id)]), ok = [...P.back].reverse().map(b => b.t).find(x => x.id !== t.id && RX.model?.sess.some(s => s.x === x.id && s.y > .5));
  if (OFFLINE) { const d = Object.values(S.downloads || {}).filter(x => x?.id && !x.ep), f = d.filter(x => !known.has(x.id)), last = P.back.slice(-10).map(b => b.t.id); return rxRank(f.length ? f : d.filter(x => x.id !== t.id && !last.includes(x.id)), { n, perArtist: 4 }).map(s => s.t); }
  const l = await radio(t.id), l2 = ok && RX.skips && !/^Radio ·/.test(P.ctxName) ? await radio(ok.id).catch(() => []) : [], rel = {};
  l.forEach((x, i) => { rel[x.id] = .7 - i / 45; });
  return rxRank([...l, ...l2].filter(x => !known.has(x.id)), { n, fresh: .7, rel }).map(s => s.t);
}

/* ---------- découvertes : jamais écoutées, mais avec une bonne raison de plaire ---------- */
const RX_VAR = /\b(remix|live|sped ?up|slowed|nightcore|karaok\w*|instrumental|cover|8d|reverb|acoustic|acoustique|acapella)\b/i;
/** même son sous un autre identifiant (single, album, réédition) */
const rxSong = t => Reco.main(t.artist) + '|' + (Reco.fold(String(t.title || '').replace(/\s*[([].*$/, '')) || Reco.fold(t.title));
/** → fonction : ce titre est-il déjà connu (liké, en playlist ou déjà lancé) ? */
function rxKnown() {
  const ids = new Set(Object.keys(S.plays || {})), so = new Set();
  for (const t of libPool().values()) { ids.add(t.id); so.add(rxSong(t)); }
  for (const h of S.hist || []) { ids.add(h[0]); if (h[4]) so.add(rxSong({ artist: h[3], title: h[4] })); }
  return t => ids.has(t.id) || so.has(rxSong(t));
}
const rxWait = (p, ms = 6000) => Promise.race([Promise.resolve(p).catch(() => null), sleep(ms).then(() => null)]);
/** n éléments au hasard ; w = poids (plus il est grand, plus on a de chances) */
const rxDraw = (l, n, w = () => 1) => l.map(x => [-Math.log(Math.random() + 1e-9) / Math.max(1e-6, w(x)), x]).sort((a, b) => a[0] - b[0]).slice(0, n).map(x => x[1]);
/** À partir de titres aimés : la suite d'un album aimé, un artiste croisé en feat, d'autres sons d'un artiste aimé.
    Rend { l: titres, why: { id: raison }, src: { id: 'al' | 'ft' | 'ar' } }. */
async function rxFinds(from, { albums = 3, feats = 3, deep = 2 } = {}) {
  const out = { l: [], why: {}, src: {} }; if (OFFLINE || GUEST) return out;
  const m = rxModel(), known = rxKnown(), al = new Map(), ft = new Map(), ar = new Map();
  for (const t of from) {
    if (!t?.artist || t.ep) continue;
    const x = m.tr.get(t.id), w = (m.liked.has(t.id) ? 1 : 0) + Math.min(3, x ? x.g - x.b : 0); if (w <= 0) continue;
    const a = Reco.main(t.artist), name = mainArtist(t.artist);
    if (t.albumId) { const o = al.get(t.albumId) || { id: t.albumId, w: 0, n: 0 }; o.w += w; o.n++; al.set(t.albumId, o); }
    if (t.artistId && a) { const o = ar.get(a) || { id: t.artistId, name, w: 0 }; o.w += w; ar.set(a, o); }
    const inTitle = (String(t.title).match(/[([](?:feat|ft|avec)\.?\s+([^)\]]+)/i) || [])[1] || '';
    for (const n of [...t.artist.split(/\s*(?:,|&|\sfeat\.?|\sft\.?)\s*/i).slice(1), ...inTitle.split(/\s*(?:,|&)\s*/)]) {
      const k = Reco.fold(n), y = m.ar.get(k); if (!k || k === a || y && (y.n >= 6 || y.lk >= 3)) continue;        // déjà un de tes artistes
      const o = ft.get(k) || { k, name: n.trim(), by: name, w: 0 }; o.w += w; ft.set(k, o);
    }
  }
  const add = (l, n, src, why) => { for (const t of rxDraw((l || []).filter(t => t?.id && !t.ep && !known(t) && !RX_VAR.test(t.title)), n)) if (!out.src[t.id]) { out.l.push(t); out.src[t.id] = src; out.why[t.id] = why; } };
  await Promise.all([
    ...rxDraw([...al.values()].filter(a => a.w >= 2), albums, a => Math.min(8, a.w)).map(async a => { const d = await rxWait(mapi(`/api/music/album/${a.id}`)); if (d?.tracks) add(d.tracks, 4, 'al', `Sur « ${d.title} », que tu as aimé`); }),
    ...rxDraw([...ft.values()], feats, a => Math.min(4, a.w)).map(async a => { const l = await rxWait(search(a.name, 12)); add((l || []).filter(t => Reco.main(t.artist) === a.k), 3, 'ft', `Déjà entendu avec ${a.by}`); }),
    ...rxDraw([...ar.values()], deep, a => Math.min(8, a.w)).map(async a => {
      const d = await rxWait(mapi(`/api/music/artist/${a.id}`), 4000), alb = d && rxDraw(d.albums || [], 1)[0], dd = alb && await rxWait(mapi(`/api/music/album/${alb.id}`), 4000);
      add([...(d?.top || []), ...(dd?.tracks || [])], 4, 'ar', `${a.name}, un son nouveau pour toi`);
    }),
  ]);
  return out;
}

/* ---------- accueil : « Pour toi » ---------- */
const rxTitle = () => 'Pour toi ' + ['cette nuit', 'ce matin', 'ce midi', 'cet après-midi', 'ce soir', 'ce soir'][Reco.slot(new Date().getHours())];
function rxHomeHTML() { return GUEST ? '' : `<section class="section" id="rx-home"><div class="section-head"><h2>${rxTitle()}</h2><span class="more" data-go='{"v":"taste"}'>Mes goûts</span></div><div class="row-scroll stagger">${skCards(6)}</div></section>`; }
async function rxHomeFill(v, alive) {
  const sl = Reco.slot(new Date().getHours()), key = sl + (OFFLINE ? 'o' : ''), c = RX.home, draw = l => {
    const el = $('#rx-home', v); if (!el || !alive()) return; if (!l.length) { el.remove(); return; }
    const tr = l.map(s => s.t), ctx = { key: 'rx-home', name: rxTitle() }; lists['rx-home'] = { tracks: tr, ctx };
    $('.row-scroll', el).innerHTML = l.map((s, i) => trackCard(s.t, { key: 'rx-home', tracks: tr }, i).replace(/<div class="s">/, `<button class="icon-btn rx-more" data-act="more" aria-label="Plus">${icon('more')}</button><div class="s rx-why">${esc(s.why)}</div><div class="s">`)).join('');
    syncPlayingMarks();
  };
  if (c && c.key === key && Date.now() - c.at < 40 * 60000) return draw(c.l);
  await sleep(30);                                                          // la page s'affiche d'abord
  const pool = OFFLINE ? Object.values(S.downloads || {}).filter(t => t?.id) : [...libPool().values()];
  let l;
  if (OFFLINE) l = rxRank(pool, { n: 20, perArtist: 2, mix: 1, why: 1 });
  else {
    const seeds = rxRank(pool.filter(t => /^[\w-]{11}$/.test(t.id)), { n: 5, perArtist: 1 }).map(s => s.t); if (!seeds.length) { const el = $('#rx-home', v); el?.remove(); return; }
    const [near, f] = await Promise.all([Promise.all(seeds.map(t => rxWait(radio(t.id)))), rxWait(rxFinds(pool), 9000)]);
    l = rxForYou(pool, near.flatMap(x => x || []), f || { l: [], why: {}, src: {} });
  }
  RX.home = { key, at: Date.now(), l }; draw(l);
  const day = today(), sh = store.get('rxShown', {}); if (sh.day !== day && l.length) {                     // proposés hier et jamais lancés : léger malus
    for (const t of sh.l || []) if (!(S.hist || []).slice(-400).some(h => h[0] === t.id)) rxFeel('ign', t);
    store.set('rxShown', { day, l: l.slice(0, 5).map(s => slim(s.t)) });
  }
}
/** un peu plus de la moitié de découvertes, de sources variées, mêlées à des titres que tu aimes */
function rxForYou(pool, near, f, n = 20) {
  const known = rxKnown(), seen = new Set(), cnt = {}, fresh = [], quota = { al: 3, ft: 3, ar: 2, ra: 4 };
  const one = t => { const k = rxSong(t); if (seen.has(k)) return false; seen.add(k); return true; };
  const cand = [...f.l, ...near.filter(t => t?.id && !t.ep && !known(t) && !RX_VAR.test(t.title))].filter(one);
  const want = Math.round(n * rxModel().share().new), r = rxRank(cand, { explore: .6, perArtist: 4, why: 1 });
  const take = s => { if (fresh.length >= want || fresh.includes(s) || (cnt[s.art] || 0) >= 2) return; cnt[s.art] = (cnt[s.art] || 0) + 1; fresh.push(s); };
  for (const s of r) { const k = f.src[s.t.id] || 'ra'; if (quota[k] > 0) { const b = fresh.length; take(s); if (fresh.length > b) quota[k]--; } }
  for (const s of r) take(s);
  for (const s of fresh) s.why = f.why[s.t.id] || s.why;
  const old = rxRank(pool, { n: 60, perArtist: 2, why: 1 }).filter(s => (cnt[s.art] || 0) < 2 && (cnt[s.art] = (cnt[s.art] || 0) + 1)).slice(0, n - fresh.length);
  return Reco.weave(fresh, old);
}
const rxMenu = t => GUEST || t.ep ? [] : ['-', { ic: 'sparkle', t: 'Plus comme ça', fn: () => { rxFeel('more', t); RX.home = null; toast('Nightloop t\'en proposera plus', 'sparkle', t); } },
  { ic: 'close', t: 'Moins comme ça', fn: () => rxLess(t, 'less') }, { ic: 'close', t: `Moins de ${mainArtist(t.artist) || 'cet artiste'}`, fn: () => rxLess(t, 'lessA') }];
function rxLess(t, f) {
  rxFeel(f, t, f === 'lessA' ? { art: Reco.main(t.artist) } : {}); if (RX.home) { const a = Reco.main(t.artist); RX.home.l = RX.home.l.filter(s => f === 'less' ? s.t.id !== t.id : Reco.main(s.t.artist) !== a); }
  toast(f === 'less' ? 'Compris, moins comme ça' : `Compris, moins de ${mainArtist(t.artist)}`, 'check', t, { label: 'Annuler', fn: () => { rxFeel('more', t); RX.home = null; } }); if (route.v === 'home') rerender();
}

/* ---------- page « Mes goûts » ---------- */
const RX_FAM = [['ecoute', 'Ce que tu écoutes et ce que tu passes', 'Titres finis, passés, réécoutés'], ['avis', 'Tes likes et abonnements', 'J\'aime, artistes suivis'], ['proches', 'Artistes qui se ressemblent', 'Pour les découvertes'], ['session', 'L\'ambiance du moment', 'Les derniers titres gardés ou passés'],
  ['moment', 'L\'heure, le jour et la saison', 'Matin, soir, week-end, vacances'], ['appareil', 'L\'appareil et le casque', 'PC, téléphone, enceinte'], ['son', 'Le son des titres', 'Énergie, basses, tempo'], ['musique', 'Langue, année, durée et popularité', ''], ['meteo', 'La météo', 'Seulement si tu choisis une ville']];
function viewTaste(v) {
  const m = rxModel(), t = rxNowS(), ev = [...RX.ev.values()], pl = ev.filter(e => e.k === 'p'), W = m.weights(), mx = Math.max(.01, ...Object.values(W)), nm = k => esc(m.names(k) || k), tops = m.tops(t, 12);
  const mo = Reco.SLOTS.map((s, i) => [s, m.typical('time', i, t)]).filter(x => x[1].length), less = [...m.less.keys()], sh = Math.round(m.share().new * 100);
  v.innerHTML = `<div class="settings view-anim"><h1>Mes goûts</h1><p class="rx-p">${pl.length ? `Nightloop a appris de ${pl.length.toLocaleString('fr-FR')} écoute${pl.length > 1 ? 's' : ''} et ${S.liked.length.toLocaleString('fr-FR')} titres likés. Tout reste sur tes appareils.` : 'Écoute quelques titres : Nightloop apprend tout seul. Tout reste sur tes appareils.'}</p>
    ${tops.length ? `<div class="set-group"><h2>Tes artistes du moment</h2><div class="rx-chips">${tops.map(([k]) => `<span class="chip">${nm(k)}</span>`).join('')}</div></div>` : ''}
    ${mo.length ? `<div class="set-group"><h2>Selon l'heure</h2>${mo.map(([s, l]) => `<div class="set-row"><div class="lab"><b>${s[0].toUpperCase() + s.slice(1)}</b><small>${l.map(nm).join(', ')}</small></div></div>`).join('')}</div>` : ''}
    <div class="set-group"><h2>Découvertes</h2><div class="set-row"><div class="lab"><b>${sh} % de nouveautés</b><small>Monte quand tu écoutes les découvertes, baisse quand tu les passes.</small></div></div></div>
    <div class="set-group"><h2>Ce que Nightloop utilise</h2>${RX_FAM.map(([k, n, d]) => `<div class="set-row"><div class="lab"><b>${n}</b><small>${d}</small><i class="rx-bar"><i style="width:${RX.off[k] ? 0 : Math.round((W[k] || 0) / mx * 100)}%"></i></i></div><button class="switch ${RX.off[k] ? '' : 'on'}" data-rxoff="${k}" aria-label="${n}"></button></div>`).join('')}
      <div class="set-row"><div class="lab"><b>Ville pour la météo</b><small>${RX.city ? `${esc(RX.city.n)}. Position approximative, envoyée à open-meteo.com (gratuit).` : 'Facultatif. Nightloop enverra une position approximative à open-meteo.com.'}</small></div><input class="set-input" id="rx-city" placeholder="Ta ville" maxlength="50" value="${esc(RX.city?.n || '')}"></div></div>
    <div class="set-group"><h2>Comptes liés</h2>
      <div class="set-row"><div class="lab"><b>Apprendre de tes autres applis</b><small>Colle le lien de ton profil Deezer, ou d'une playlist Spotify, Deezer ou YouTube que tu écoutes beaucoup (par exemple « On Repeat » ou tes titres de l'année). Nightloop y apprend tes artistes, sans rien importer.</small></div></div>
      <div class="set-row rx-link"><input class="set-input" id="rx-link" placeholder="https://www.deezer.com/fr/profile/… ou un lien de playlist" spellcheck="false"><button class="btn solid" id="rx-link-go">Lier</button></div>
      ${(RX.ext || []).map((x, i) => `<div class="set-row"><div class="lab"><b>${esc(x.src)} · ${esc(x.label)}</b><small>${x.arts.length} artistes appris, dont ${esc(x.arts.slice(0, 4).join(', '))}</small></div><button class="btn" data-rxunlink="${i}">Retirer</button></div>`).join('')}</div>
    ${less.length ? `<div class="set-group"><h2>Moins comme ça</h2>${less.slice(-30).map(k => { const a = k[0] === 'a', id = k.slice(2), x = m.meta.get(id); return `<div class="set-row"><div class="lab"><b>${a ? nm(id) : esc(x?.title || 'Titre')}</b><small>${a ? 'Artiste' : esc(x?.artist || '')}</small></div><button class="btn" data-rxback="${esc(k)}">Annuler</button></div>`; }).join('')}</div>` : ''}
    <div class="set-group"><h2>Effacer</h2><div class="set-row"><div class="lab"><b>Tout oublier</b><small>Nightloop repart de zéro sur tous tes appareils. Tes likes et playlists restent.</small></div><button class="btn" id="rx-wipe">Tout effacer</button></div></div></div>`;
  $$('[data-rxoff]', v).forEach(b => b.onclick = () => { const o = { ...RX.off }; if (o[b.dataset.rxoff]) delete o[b.dataset.rxoff]; else o[b.dataset.rxoff] = 1; rxSet({ off: o }); rerender(); });
  $$('[data-rxback]', v).forEach(b => b.onclick = () => { const k = b.dataset.rxback; if (k[0] === 't') rxFeel('more', { ...m.meta.get(k.slice(2)), id: k.slice(2) }); else { const x = [...m.meta.values()].find(y => y.art === k.slice(2) && y.id); if (x) rxFeel('more', x); } RX.dirty = true; RX.home = null; rerender(); });
  $('#rx-city', v).onchange = e => { const n = e.target.value.trim(); if (n) rxCity(n); else { rxSet({ city: null }); RX.wx = null; toast('Météo désactivée', 'check'); rerender(); } };
  const lk = async () => { const i = $('#rx-link', v), b = $('#rx-link-go', v); if (b.disabled || !i.value.trim()) return; b.disabled = true; b.textContent = 'Lecture…';
    try { const x = await rxLink(i.value); toast(`${x.arts.length} artistes appris depuis ${x.src} ✓`, 'sparkle'); rerender(); }
    catch (e) { toast(typeof e === 'string' ? e : 'Lien illisible. Vérifie ta connexion.', 'close'); b.disabled = false; b.textContent = 'Lier'; } };
  $('#rx-link-go', v).onclick = lk; $('#rx-link', v).onkeydown = e => e.key === 'Enter' && lk();
  $$('[data-rxunlink]', v).forEach(b => b.onclick = () => { const l = [...(RX.ext || [])]; l.splice(+b.dataset.rxunlink, 1); rxSet({ ext: l }); RX.model = null; toast('Compte retiré', 'check'); rerender(); });
  $('#rx-wipe', v).onclick = () => modal(`<h2>Tout effacer ?</h2><p style="color:var(--sub)">Nightloop oublie tout ce qu'elle a appris de tes écoutes, sur tous tes appareils. C'est définitif.</p><div class="row"><button class="btn ghost" data-close>Annuler</button><button class="btn solid" id="rx-ok">Tout effacer</button></div>`, d => { $('#rx-ok', d).onclick = () => { RX.cur = null; store.set('rxCur', null); rxLog({ i: rxId(), k: 'x', t: rxNowS() }); rxWipe(); closeModal(); rerender(); toast('Nightloop repart de zéro', 'check'); }; });
}
