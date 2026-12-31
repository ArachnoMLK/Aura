/* =====================================================================
   NIGHTLOOP — transfert de playlists ou de profils entiers : depuis
   Spotify, Deezer, YouTube, Apple Music, un fichier ou une liste, et
   d'un Nightloop à un autre. (Chargé avant app.js.)
   ===================================================================== */
'use strict';
let TR = null;                                                // import en cours : { name, done, total, n, miss, notes, made, stop, end }

/* ---------- code Nightloop : AURA1:<JSON compressé> ---------- */
const trStream = (bytes, s) => new Response(new Blob([bytes]).stream().pipeThrough(s));
async function trEncode(pls) {
  const data = { v: 1, from: USER, pls: pls.map(p => ({ name: p.name, tracks: p.tracks.filter(t => TR_ID.test(t.id)).map(t => { const o = slim(t); for (const k of ['by', 'sugg', 'channel']) delete o[k]; return o; }) })) };
  const b = new Uint8Array(await trStream(new TextEncoder().encode(JSON.stringify(data)), new CompressionStream('deflate-raw')).arrayBuffer());
  let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return 'AURA1:' + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function trDecode(code) {
  const b = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const rd = trStream(b, new DecompressionStream('deflate-raw')).body.getReader(), parts = []; let n = 0;
  for (; ;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > 3e7) throw 'Ce code est trop gros'; parts.push(value); }
  return JSON.parse(await new Blob(parts).text());
}
/* Un code vient de quelqu'un d'autre : on ne garde que ce qu'on connaît. */
const TR_ID = /^([\w-]{11}|sc_\d+|sp_[\w-]+)$/, TR_IMG = /^https:\/\/([\w-]+\.)*(ytimg\.com|ggpht\.com|googleusercontent\.com|sndcdn\.com)\//;
function trClean(t) {
  if (!t || !TR_ID.test(t.id || '')) return null;
  const s = (x, n = 200) => String(x ?? '').slice(0, n), o = { id: t.id, title: s(t.title) || 'Sans titre', artist: s(t.artist), duration: Math.max(0, +t.duration || 0), channel: '' };
  o.thumb = TR_IMG.test(t.thumb || '') ? t.thumb : `https://i.ytimg.com/vi/${t.id}/mqdefault.jpg`;
  for (const k of ['artistId', 'albumId']) if (/^[\w-]{1,80}$/.test(t[k] || '')) o[k] = t[k];
  if (t.album) o.album = s(t.album);
  if (t.sq) o.sq = true;
  if (t.vt === 'OMV') o.vt = 'OMV';
  return o;
}

/* ---------- lire ce que la personne a collé ---------- */
function trCSV(txt) {
  const sep = [',', ';', '\t'].map(c => [txt.split('\n')[0].split(c).length, c]).sort((a, b) => b[0] - a[0])[0][1], rows = [[]]; let f = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === sep) { rows.at(-1).push(f); f = ''; }
    else if (c === '\n') { rows.at(-1).push(f.replace(/\r$/, '')); f = ''; rows.push([]); }
    else f += c;
  }
  rows.at(-1).push(f);
  return rows;
}
/** -> [{ name, tracks }] (sons déjà identifiés) ou [{ name, items }] (à chercher) */
async function trParse(txt, fname = '') {
  txt = txt.replace(/^﻿/, '').trim();
  const name = fname.replace(/\.\w+$/, '') || 'Playlist importée', code = txt.match(/AURA1:([\w\s-]+)/);
  if (code || txt[0] === '{') {
    let d; try { d = code ? await trDecode(code[1].replace(/\s+/g, '')) : JSON.parse(txt); } catch { throw 'Ce code est incomplet. Copie-le en entier.'; }
    const pls = [...(d.pls || d.playlists || [])]; if (!d.pls && d.liked?.length) pls.unshift({ name: 'Titres likés', tracks: d.liked });
    const out = pls.slice(0, 200).map(p => ({ name: String(p?.name || name).slice(0, 80), tracks: (Array.isArray(p?.tracks) ? p.tracks : []).slice(0, 10000).map(trClean).filter(Boolean) })).filter(p => p.tracks.length);
    if (!out.length) throw 'Aucun titre dans ce code';
    return out;
  }
  const url = txt.match(/https?:\/\/\S+/);
  if (url && txt.split('\n').length < 4) {
    const r = await fetch('/api/import?url=' + encodeURIComponent(url[0])), d = await r.json().catch(() => ({}));
    if (!r.ok) throw d.error || (r.status === 404 ? 'Mets Nightloop à jour (ou redémarre-la) pour lire les liens' : 'Playlist illisible. Elle est peut-être privée.');
    if (d.profile) throw 'C’est un profil entier : colle-le dans « Transférer », dans ta bibliothèque';
    return [d.tracks ? { name: d.name, tracks: d.tracks.map(trClean).filter(Boolean), note: d.note } : { name: d.name, items: d.items, note: d.note, all: d.all }];
  }
  if (/^#EXTM3U/i.test(txt) || /#EXTINF/i.test(txt)) {
    const items = [...txt.matchAll(/#EXTINF:(-?\d+)[^,\n]*,(.+)/g)].map(m => trLine(m[2], +m[1]));
    if (items.length) return [{ name, items }];
  }
  const rows = trCSV(txt), head = rows[0].map(fold), col = (...k) => head.findIndex(h => k.includes(h));
  const ti = col('track name', 'title', 'titre', 'track', 'name', 'song', 'nom du titre'), ai = col('artist name s', 'artist name', 'artist', 'artists', 'artiste', 'artistes');
  if (ti >= 0 && ai >= 0) {                                     // export CSV (Exportify, TuneMyMusic, Soundiiz…)
    const ms = col('track duration ms', 'duration ms'), pi = col('playlist name', 'playlist'), di = col('added at', 'date added'), by = new Map();
    for (const r of rows.slice(1)) {
      if (!r[ti]) continue;
      const n = (pi >= 0 && r[pi]) || (head.includes('track uri') ? name.replace(/_/g, ' ').trim() : name); if (!by.has(n)) by.set(n, []);
      by.get(n).push({ title: r[ti], artist: (r[ai] || '').replace(/;/g, ', '), duration: ms >= 0 ? Math.round(r[ms] / 1000) : 0, ad: di >= 0 ? trDate(r[di]) : 0 });
    }
    return [...by].map(([n, items]) => ({ name: n, items }));
  }
  const items = txt.split('\n').map(l => l.trim()).filter(l => l && l[0] !== '#' && l.length < 200).map(l => trLine(l));
  if (!items.length) throw 'Colle un lien, un code Nightloop ou une liste de titres';
  return [{ name, items }];
}
const trDate = x => { const d = Date.parse(x || ''); return d > 0 && d <= Date.now() ? d : 0; };      // date d'ajout donnée par l'autre appli
function trLine(l, duration = 0) {
  l = l.trim().replace(/^\d+[.)]\s+/, '');
  const m = l.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return m ? { artist: m[1], title: m[2], duration, loose: true } : { artist: '', title: l, duration, loose: true };
}

/* ---------- retrouver un titre dans Nightloop ---------- */
const trFold = x => String(x || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();      // comme fold, mais garde l'arabe, le japonais…
const trWords = x => new Set(trFold(x).split(' ').filter(Boolean));
const TR_ALT = /\b(karaoke|instrumental|cover|remix|live|sped up|slowed|nightcore|8d|reprise|acoustic|acoustique)\b/;
function trScore(it, t) {
  const core = x => String(x || '').replace(/\s*[([](feat|ft|avec|with|prod|official|clip|remaster)[^)\]]*[)\]]/gi, '').replace(/\s+(feat|ft)\.? .*$/i, '').replace(/\s+-\s+.*(remaster|version|edit).*$/i, '');
  const sim = (a, b) => { a = trWords(a); b = trWords(b); if (!a.size || !b.size) return 0; let n = 0; a.forEach(w => b.has(w) && n++); return 2 * n / (a.size + b.size); };
  const ta = trFold(t.artist + ' ' + (t.channel || '') + ' ' + t.title), art = it.artist.split(/,|&|;|\bfeat\b|\bx\b/i).map(trFold).filter(Boolean);
  const parts = String(t.title || '').split(/\s+-\s+/), autre = !/[a-z]/i.test(trFold(it.artist)) && /[a-z]/i.test(trFold(t.artist)) && !!it.artist;      // « 米津玄師 » s'appelle ici « Kenshi Yonezu »
  const ti = Math.max(sim(core(it.title), core(t.title)), autre && parts.length > 1 ? Math.max(...parts.map(p => sim(it.title, p))) : 0, it.loose && it.artist ? sim(core(it.artist), core(t.title)) * .95 : 0);   // « Titre - Artiste » marche aussi
  const ar = !art.length || (autre && ti > .95) || art.some(a => ta.includes(a)) || (it.loose && trFold(it.title).split(' ').every(w => ta.includes(w)));
  if (ti < (art.length ? .5 : .85) || !ar && ti < .95) return -1;             // sans artiste, mieux vaut « introuvable » qu'une parodie
  const dd = it.duration && t.duration ? Math.abs(it.duration - t.duration) : 15;
  let s = ti * 2 + (ar ? 1 : 0) + (dd <= 3 ? .6 : dd <= 10 ? .3 : dd > 60 ? -.8 : 0);
  if (TR_ALT.test(trFold(t.title)) && !TR_ALT.test(trFold(it.title))) s -= .9;
  return ar || dd <= 5 ? s : -1;
}
async function trFind(it) {
  const q = `${it.artist.split(/[,;]/)[0]} ${it.title}`.trim();
  const l = await trNet(() => api(`/api/search?q=${encodeURIComponent(q)}&n=10`));
  const best = l.map((t, i) => [trScore(it, t) - i * .02, t]).sort((a, b) => b[0] - a[0])[0];
  return best && best[0] > 0 ? best[1] : null;
}
/** Une coupure de réseau n'est pas un titre introuvable : on réessaie, puis on met en pause (le reste sera repris). */
async function trNet(fn) {
  for (const w of [1500, 5000, 12000, 0]) {
    try { return await fn(); } catch (e) { if (TR?.stop) throw e; if (!w) { TR.stop = 'net'; throw e; } await sleep(w); }
  }
}

/* ---------- profil entier : lien public, ou fichiers donnés par l'autre appli ---------- */
const TR_LIKED = /^(liked songs|liked tracks|titres likes|loved tracks|favou?rite songs|favou?rites?|liked music|your likes|coups de c(oe)? ?ur)$/;
/** Fichiers d'un ZIP -> [{ name, text }] (seulement ceux qu'on sait lire) */
async function trUnzip(file) {
  const b = new Uint8Array(await file.arrayBuffer()), v = new DataView(b.buffer), out = [];
  let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw 'Ce fichier ZIP est abîmé. Télécharge-le de nouveau.';
  for (let p = v.getUint32(e + 16, true), k = v.getUint16(e + 10, true); k-- && p + 46 <= b.length && v.getUint32(p, true) === 0x02014b50;) {
    const how = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), full = v.getUint32(p + 24, true), nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl)); p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (!trUseful(name) || full > 6e7 || at + 30 > b.length) continue;
    const s = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = b.subarray(s, s + size);
    if (how === 0) out.push({ name, text: new TextDecoder().decode(raw) });
    else if (how === 8) out.push({ name, text: await trStream(raw, new DecompressionStream('deflate-raw')).text() });
  }
  return out;
}
const trUseful = n => /\.(json|csv|xml|txt|m3u8?)$/i.test(n) && !/(^|\/)(__MACOSX|\.)|histor|streaming|read.?me|lisez|inference|marquee|payment|userdata|identi|searchquer/i.test(n);
/** Bibliothèque d'Apple Music / iTunes (Fichier > Bibliothèque > Exporter) */
function trApple(text) {
  const x = new DOMParser().parseFromString(text, 'text/xml'), root = x.querySelector('plist > dict'); if (!root) return null;
  const val = n => n.tagName === 'dict' ? dict(n) : n.tagName === 'array' ? [...n.children].map(val) : n.tagName === 'true' ? true : n.tagName === 'false' ? false : n.tagName === 'integer' ? +n.textContent : n.textContent;
  const dict = n => { const o = {}, c = [...n.children]; for (let i = 0; i + 1 < c.length; i += 2) o[c[i].textContent] = val(c[i + 1]); return o; };
  const d = dict(root), it = t => ({ title: t.Name, artist: t.Artist || '', duration: Math.round((t['Total Time'] || 0) / 1000) }), all = Object.values(d.Tracks || {}).filter(t => t.Name && !t.Podcast && !t.Movie);
  const pls = (d.Playlists || []).filter(p => p.Name && !p.Master && !p['Distinguished Kind'] && !p.Folder).map(p => ({ name: p.Name, items: (p['Playlist Items'] || []).map(i => d.Tracks[i['Track ID']]).filter(t => t?.Name).map(it) }));
  const love = all.filter(t => t.Loved || t.Favorited).map(it);
  return { pls: [...(love.length ? [{ name: 'Titres likés', liked: true, items: love }] : []), ...pls, { name: 'Bibliothèque Apple Music', items: all.map(it) }] };
}
/** Fichiers choisis -> profil { app, name, pls, artists, albums, shows } */
async function trFiles(files) {
  const ent = [];
  for (const f of files) {
    const h = new Uint8Array(await f.slice(0, 2).arrayBuffer());
    if (h[0] === 80 && h[1] === 75) ent.push(...await trUnzip(f)); else ent.push({ name: f.name, text: await f.text() });
  }
  const pf = { app: '', name: '', pls: [], artists: [], albums: [], shows: [] }; let err = '';
  for (const { name, text } of ent) {
    const base = name.split('/').pop(), t = text.replace(/^\ufeff/, '').trim(); if (!t) continue;
    try {
      if (t[0] === '{' || t[0] === '[') {
        const d = JSON.parse(t);
        if (Array.isArray(d.playlists) && d.playlists.some(p => Array.isArray(p?.items))) {                       // Spotify : Playlist1.json
          pf.app = 'Spotify';
          for (const p of d.playlists) pf.pls.push({ name: p.name, items: (p.items || []).map(i => ({ k: i.track || i.localTrack, ad: trDate(i.addedDate) })).filter(x => x.k?.trackName).map(({ k, ad }) => ({ title: k.trackName, artist: k.artistName || '', duration: 0, ad })) });
        } else if (Array.isArray(d.tracks) && (d.artists || d.albums)) {                                          // Spotify : YourLibrary.json
          pf.app = 'Spotify';
          pf.pls.unshift({ name: 'Titres likés', liked: true, items: d.tracks.filter(k => k?.track).map(k => ({ title: k.track, artist: k.artist || '', duration: 0 })) });
          pf.artists.push(...(d.artists || []).map(a => ({ name: a.name }))); pf.albums.push(...(d.albums || []).map(a => ({ title: a.album, artist: a.artist || '' }))); pf.shows.push(...(d.shows || []).map(s => ({ name: s.name })));
        } else if (d.pls || d.liked || d.playlists) pf.pls.push(...await trParse(t, base));
        continue;
      }
      if (/<plist/.test(t.slice(0, 600))) { const a = trApple(t); if (a) { pf.app = 'Apple Music'; pf.pls.push(...a.pls); } continue; }
      if (/\.csv$/i.test(base)) {
        const rows = trCSV(t).filter(x => x.length > 1), body = rows.slice(1);
        if (/youtube\.com\/channel\//.test(body[0]?.[1] || '')) { pf.app = 'YouTube'; pf.artists.push(...body.filter(x => x[2]).map(x => ({ name: x[2].replace(/ - Topic$/, '') }))); continue; }
        if (body.length && body.every(x => /^[\w-]{11}$/.test(x[0].trim())) && !/track|titre/i.test(rows[0][0])) {        // Google Takeout : seulement des identifiants
          pf.app = 'YouTube'; const n = base.replace(/\.csv$/i, '').replace(/[- _](videos?|vidéos?)$/i, '');
          pf.pls.push({ name: rows[0].length > 2 ? 'Bibliothèque YouTube Music' : n, ids: body.map(x => x[0].trim()) }); continue;
        }
        if (/^PL[\w-]{10,}$/.test(body[0]?.[0] || '')) continue;                                                   // Takeout : liste des playlists, sans titres
        if (/^(liked_songs|saved_albums)\.csv$/i.test(base) && /track uri/i.test(rows[0]?.join() || '')) {           // Exportify, « Export All » : les likes et les albums gardés
          if (/^l/i.test(base)) { pf.pls.unshift({ ...(await trParse(t, base))[0], name: 'Titres likés', liked: true }); continue; }
          const h = rows[0].map(fold), a = h.indexOf('album name'), b = h.indexOf('artist name s'), vus = new Set(pf.albums.map(x => x.title));
          for (const x of body) if (x[a] && !vus.has(x[a])) { vus.add(x[a]); pf.albums.push({ title: x[a], artist: (x[b] || '').split(/[,;]/)[0] }); }
          continue;
        }
        if (files.length + ent.length > 2 && !/(track|artist|artiste|titre|title)/i.test(rows[0]?.join(' ') || '')) continue;
      }
      pf.pls.push(...await trParse(t, base));
    } catch (e) { err = typeof e === 'string' ? e : 'Fichier illisible. Télécharge-le de nouveau.'; }
  }
  if (!trCount(pf)) throw err || 'Rien à importer dans ce fichier';
  return pf;
}
const trLen = p => (p.items || p.tracks || p.ids)?.length ?? p.n ?? 0;
const trCount = pf => pf.pls.filter(p => p.url || trLen(p)).length + (pf.artists?.length || 0) + (pf.albums?.length || 0) + (pf.shows?.length || 0);
/** Texte collé -> profil si c'est un lien de profil, sinon playlists */
async function trRead(txt) {
  const u = txt.trim().match(/^https?:\/\/\S+$/);
  if (u && /\/(profile|user)\/|link\.deezer|deezer\.page|spotify\.(link|app)|youtube\.com\/(@|channel\/|c\/)/.test(u[0])) {
    const res = await fetch('/api/import?url=' + encodeURIComponent(u[0])), d = await res.json().catch(() => ({}));
    if (!res.ok) throw d.error || 'Profil illisible. Il est peut-être privé.';
    if (d.profile) {
      const pf = { artists: [], albums: [], shows: [], ...d.profile }; if (!trCount(pf)) throw 'Rien de public sur ce profil. Rends-le public, ou importe le fichier de tes données.';
      if (pf.app === 'Spotify') pf.note = `Spotify ne donne que ${pf.pls.length} playlists par lien, et 100 titres par playlist.`;
      else if (pf.all > pf.pls.length) pf.note = `${pf.app} ne montre que ${pf.pls.length} playlists par lien. Pour tout avoir, importe le fichier de tes données.`;
      return pf;
    }
    if (d.tracks || d.items) return { pls: [d.tracks ? { name: d.name, tracks: d.tracks.map(trClean).filter(Boolean), note: d.note } : { name: d.name, items: d.items, note: d.note, all: d.all }] };
  }
  return { pls: await trParse(txt) };
}

/* ---------- import : par paquets, enregistrés au fur et à mesure (on peut arrêter et reprendre) ---------- */
const trKeep = job => { try { if (job?.steps.length) store.set('trjob', job); else localStorage.removeItem('aura.trjob'); } catch { try { localStorage.removeItem('aura.trjob'); } catch { } } };
const trLeft = job => job.steps.reduce((n, s) => n + trLen(s), 0);
const trSame = n => String(n || '').normalize('NFC').replace(/[/\\:*?"<>|]/g, '').replace(/[\s_]+/g, ' ').trim();      // un nom de fichier perd ces signes
/** Une longue liste est enregistrée au fur et à mesure, et complète la playlist du même nom si elle existe. */
const trImport = pls => trRun({ full: pls.some(p => trLen(p) > 100), steps: pls.map(p => ({ k: 'pl', fresh: p.name === 'Playlist importée', ...p })) });
async function trRun(job) {
  if (TR && !TR.end) return toast('Un import est déjà en cours', 'clock');
  const T = TR = { had: 0, done: 0, total: trLeft(job), n: 0, extra: {}, miss: [], notes: job.note ? [job.note] : [], made: [], full: !!job.full };
  TRL = null; if (job.full) trKeep(job);
  trShow(); acTick();
  while (job.steps.length && !T.stop) {
    const s = job.steps[0]; T.name = s.name;
    try {
      if (s.url && !s.items && !s.tracks) {
        const d = await trNet(async () => { const r = await fetch('/api/import?url=' + encodeURIComponent(s.url)); if (r.ok) return r.json(); if (r.status >= 500) await api('/api/search?n=1&q=' + uid()); return { bad: true }; });      // si même la recherche échoue, c'est Internet
        if (d.bad) { T.notes.push(`« ${s.name} » n’a pas pu être lue. Elle est peut-être privée.`); T.total -= s.n || 0; job.steps.shift(); continue; }
        const was = s.n || 0; delete s.n; if (d.tracks) s.tracks = d.tracks.map(trClean).filter(Boolean); else s.items = d.items || [];
        T.total += trLen(s) - was; if (d.note) T.notes.push(`${s.name} : ${d.note}`);
      }
      while (trLen(s) && !T.stop) {
        const kind = s.tracks ? 'tracks' : s.ids ? 'ids' : 'items', part = s[kind].slice(0, s.tracks ? 1e5 : s.ids ? 50 : job.full ? 60 : 1e5), base = T.done;
        const got = await trPart(s, kind, part);
        if (!got) break;
        trPut(job, s, got); T.done = base + part.length; s[kind] = s[kind].slice(part.length);
        if (job.full) trKeep(job); trShow();
      }
    } catch (e) { if (!T.stop) { T.stop = 'bug'; logErr('transfert', e); } }
    if (T.stop) break;
    job.steps.shift(); if (job.full) trKeep(job);
  }
  T.end = true; TRL = T; renderSidebar(); acTick();
  if ($('#tr-prog, #ac-tr')) trShow();
  else toast(T.stop && T.stop !== 'user' ? 'Transfert en pause' : `Import terminé : ${T.n} titre${T.n > 1 ? 's' : ''}`, T.stop ? 'clock' : 'check', null, { label: 'Voir', fn: transferModal });
  if (route.v === 'library') rerender();
}
/** Cherche un paquet. null = arrêté en route (le paquet sera refait à la reprise). */
async function trPart(s, kind, part) {
  if (kind === 'tracks') return part;
  if (kind === 'ids') {
    const l = (await trNet(() => api('/api/import?ids=' + part.join(',')))).map(trClean).filter(Boolean), by = new Map(l.map(t => [t.id, t]));
    part.forEach(i => by.has(i) || TR.miss.push({ artist: '', title: `Vidéo YouTube supprimée ou privée (${i})` }));
    return part.map(i => by.get(i)).filter(Boolean);
  }
  const find = { artists: trArtist, albums: trAlbum, shows: trPod }[s.k] || trFind, res = new Array(part.length), miss = [], base = TR.done; let i = 0, ok = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (i < part.length && !TR.stop) {
      const k = i++; let t; try { t = await find(part[k]); } catch (e) { if (TR.stop) return; }
      if (t) res[k] = part[k].ad ? { ...t, ad: part[k].ad } : t; else miss.push(part[k]);
      TR.done = base + ++ok; trShow();
    }
  }));
  if (TR.stop) { TR.done = base; return null; }
  TR.miss.push(...miss); return res.filter(Boolean);
}
const trBare = x => trFold(String(x || '').replace(/\s*[([].*?[)\]]/g, '')) || trFold(x);
const trArtist = async a => { const r = await trNet(() => mapi(`/api/music/search?q=${encodeURIComponent(a.name)}`)); return (r.artists || []).find(x => trFold(x.name) === trFold(a.name)); };
const trAlbum = async a => { const r = await trNet(() => mapi(`/api/music/search?q=${encodeURIComponent(`${a.artist} ${a.title}`)}`)), l = (r.albums || []).filter(x => trBare(x.title) === trBare(a.title) && (!a.artist || trFold(x.artist).includes(trFold(a.artist)) || trFold(a.artist).includes(trFold(x.artist)))); return l.find(x => trFold(x.title) === trFold(a.title)) || l[0]; };
const trPod = async p => { const r = await trNet(() => mapi(`/api/music/podcasts?q=${encodeURIComponent(p.name)}`)); return (r.podcasts || []).find(x => trFold(x.title) === trFold(p.name)); };
/** Range ce qui a été trouvé, sans doublon et sans rien enlever de ce qui existe déjà. */
function trPut(job, s, got) {
  const key = { liked: 'liked', artists: 'follows', albums: 'albums', shows: 'podcasts' }[s.k] || 'playlists', withDate = t => ({ ...slim(t), ad: t.ad || Date.now() }), add = (l, m) => { const seen = new Set(l.map(x => x.id)), n = got.filter(x => !seen.has(x.id) && seen.add(x.id)).map(m); l.push(...n); return n.length; };
  let n = 0, pl = null, made = false, fix = 0; TR.had += got.length;
  const dates = l => { const by = new Map(l.map(x => [x.id, x])); for (const x of got) { const h = by.get(x.id); if (h && x.ad && (!h.ad || x.ad < h.ad)) { h.ad = x.ad; fix++; } } };      // déjà là : on lui donne sa vraie date
  if (key === 'follows') n = add(S.follows, a => ({ id: a.id, name: a.name, thumb: a.thumb }));
  else if (key === 'albums') n = add(S.albums, a => ({ id: a.id, title: a.title, artist: a.artist, artistId: a.artistId, thumb: a.thumb, year: a.year, type: a.type }));
  else if (key === 'podcasts') n = add(S.podcasts, p => ({ id: p.id, title: p.title, author: p.author, thumb: p.thumb }));
  else if (key === 'liked') { dates(S.liked); n = add(S.liked, withDate); }
  else {
    pl = S.playlists.find(p => s.to ? p.id === s.to : job.full && !s.fresh && trSame(p.name) === trSame(s.name));
    if (!pl) { if (!got.length) return; pl = { id: uid(), name: s.name, tracks: [], created: Date.now() }; S.playlists.unshift(pl); made = true; }
    s.to = pl.id; dates(pl.tracks); n = add(pl.tracks, withDate);
  }
  if (!n && !made) { if (fix) save(key); if (pl && !TR.made.includes(pl)) TR.made.push(pl); return; }
  try { save(key); } catch {                                    // mémoire du navigateur pleine : on retire ce paquet, le reste est intact
    if (pl) { pl.tracks.length -= n; if (made) S.playlists.shift(); } else S[key].length -= n;
    try { save(key); } catch { } TR.stop = 'full'; throw 'full';
  }
  if (pl && !TR.made.includes(pl)) TR.made.push(pl);
  if (key === 'liked' || key === 'playlists') TR.n += n; else TR.extra[key] = (TR.extra[key] || 0) + n;
}
/** Dans la fenêtre de transfert et dans l'onglet « Activité ». */
function trShow() { const T = TR || TRL; if (T) $$('#tr-prog, #ac-tr').forEach(el => (el.id === 'ac-tr' || TR) && trDraw(el, T)); }
function trDraw(el, TR) {
  if (TR.end) { if (el._end === TR) return; el._end = TR; } else el._end = null;
  if (!TR.end) {
    if (!$('.tr-bar', el)) {
      el.innerHTML = `<b></b><div class="tr-bar"><i></i></div><small>${el.id === 'ac-tr' ? 'Garde Nightloop ouverte.' : 'Tu peux fermer cette fenêtre : l’import continue, suis-le dans l’onglet Activité. Garde Nightloop ouverte.'}</small>${TR.full ? '<button class="btn small" id="tr-stop">Mettre en pause</button>' : ''}`;
      $('#tr-stop', el)?.addEventListener('click', e => { TR.stop = 'user'; e.target.disabled = true; });
    }
    $('b', el).textContent = `${TR.name || 'Import'} · ${TR.done} / ${TR.total}`; $('i', el).style.width = Math.min(100, TR.done / Math.max(1, TR.total) * 100) + '%';
    return;
  }
  const x = TR.extra, more = [[x.follows, 'artiste'], [x.albums, 'album'], [x.podcasts, 'podcast']].filter(e => e[0]).map(([n, w]) => `${n} ${w}${n > 1 ? 's' : ''}`), job = TR.stop && store.get('trjob', null);
  const why = { net: 'La connexion a coupé. Ce qui est déjà transféré est gardé.', full: 'Nightloop n’a plus de place pour d’autres titres. Ce qui est déjà transféré est gardé.', bug: 'Le transfert s’est arrêté. Ce qui est déjà transféré est gardé.', user: 'En pause. Ce qui est déjà transféré est gardé.' }[TR.stop];
  el.innerHTML = `<b>${TR.n || more.length ? `✅ ${[TR.n ? `${TR.n} titre${TR.n > 1 ? 's' : ''}` : '', ...more].filter(Boolean).join(', ')} ajouté${TR.n + more.length > 1 ? 's' : ''}` : TR.stop ? 'Transfert en pause' : TR.had ? 'Tout y était déjà' : 'Aucun titre trouvé'}</b>
    ${why ? `<small>${why}</small>` : ''}${job ? `<button class="btn solid small" id="tr-more">Reprendre</button>` : ''}
    ${TR.notes.map(n => `<small>${esc(n)}</small>`).join('')}
    ${TR.made.slice(0, 6).map(p => `<button class="btn small" data-tropen="${p.id}">${icon('play')}${esc(p.name)}</button>`).join('')}
    ${TR.miss.length ? `<details><summary>${TR.miss.length} introuvable${TR.miss.length > 1 ? 's' : ''}</summary><small>${TR.miss.slice(0, 500).map(m => esc(m.name || (m.artist ? `${m.artist} - ${m.title}` : m.title))).join('<br>')}</small></details>` : ''}`;
  $$('[data-tropen]', el).forEach(b => b.onclick = () => { closeModal(); go({ v: 'collection', kind: 'playlist', id: b.dataset.tropen }); });
  $('#tr-more', el)?.addEventListener('click', () => trRun(job));
}

/* ---------- choisir ce qu'on transfère ---------- */
function trChoose(pf) {
  const deja = pf.pls.some(p => p.liked), pls = pf.pls.filter(p => p.url || trLen(p)).map(p => !deja && !p.liked && TR_LIKED.test(fold(p.name)) ? { ...p, liked: true } : p), like = pls.filter(p => p.liked), rest = pls.filter(p => !p.liked);
  const st = [...like.map(p => ({ ...p, k: 'liked', name: 'Titres likés' })), ...[['artists', 'Artistes suivis'], ['albums', 'Albums'], ['shows', 'Podcasts']].filter(([k]) => pf[k]?.length).map(([k, name]) => ({ k, name, items: pf[k] })), ...rest.map(p => ({ ...p, k: 'pl', name: String(p.name || 'Playlist importée').slice(0, 80) }))];
  modal(`<h2>${esc(pf.name ? `Transférer le profil de ${pf.name}` : 'Transférer le profil')}</h2><div class="tr-box"><section>
    <p class="tr-lead">${pf.app ? `Trouvé sur ${esc(pf.app)}. ` : ''}Décoche ce que tu ne veux pas. Rien de ta bibliothèque n’est effacé.</p>
    <div class="tr-list tr-all"><label><input type="checkbox" id="tr-every" checked><span>Tout</span><small></small></label></div>
    <div class="tr-list tr-pick">${st.map((s, i) => `<label><input type="checkbox" value="${i}" checked><span>${esc(s.name)}</span><small>${trLen(s) || ''}</small></label>`).join('')}</div>
    ${pf.note ? `<p class="tr-note">${esc(pf.note)}${pf.app === 'Spotify' ? ` Pour tout avoir : ouvre <a href="https://exportify.net/" target="_blank" rel="noopener">Exportify</a>, clique sur « Export All », puis choisis le fichier ZIP dans Nightloop.` : ''}</p>` : ''}
    <div class="tr-acts"><button class="btn solid" id="tr-ok">Transférer</button></div><div id="tr-prog"></div></section></div>
    <div class="row"><button class="btn ghost" data-close>Fermer</button></div>`, m => {
    const box = $$('.tr-pick input', m), every = $('#tr-every', m), ok = $('#tr-ok', m), sync = () => { const n = box.filter(b => b.checked).length; every.checked = n === box.length; every.indeterminate = n > 0 && n < box.length; ok.disabled = !n; };
    every.onchange = () => { box.forEach(b => b.checked = every.checked); sync(); }; box.forEach(b => b.onchange = sync);
    ok.onclick = () => {
      const l = box.filter(b => b.checked).map(b => st[b.value]), up = l.filter(s => s.k === 'pl').reverse();              // la dernière créée passe en tête : à l'envers, l'ordre d'origine est gardé
      $$('.tr-list, .tr-note, .tr-acts, .tr-lead', m).forEach(e => e.remove());
      trRun({ full: true, app: pf.app || '', steps: [...l.filter(s => s.k !== 'pl'), ...up] });
    };
  });
}
const TR_HELP = `<details class="tr-help"><summary>Transférer tout un profil</summary><ul>
  <li><b>Deezer</b> : colle le lien de ton profil. Il doit être public.</li>
  <li><b>Spotify</b> : ouvre <a href="https://exportify.net/" target="_blank" rel="noopener">Exportify</a>, connecte-toi, clique sur « Export All », puis choisis ici le fichier ZIP. Tu récupères toutes tes playlists et tes titres likés. Le lien du profil ne donne que 10 playlists publiques.</li>
  <li><b>YouTube Music</b> : colle le lien de ta chaîne, ou choisis le ZIP de <b>takeout.google.com</b> (coche seulement YouTube).</li>
  <li><b>Apple Music</b> : sur Mac, Fichier, Bibliothèque, Exporter la bibliothèque, puis choisis ce fichier ici.</li></ul></details>`;

/** Spotify coupe les liens à 100 titres : on le dit avant d'importer, avec le moyen de tout avoir. */
function trCut(p, m) {
  const el = $('#tr-prog', m);
  el.innerHTML = `<b>Spotify ne donne que ${trLen(p)} titres sur ${p.all} par lien</b><small>Pour avoir toute la playlist :</small>
    <ol class="lb-steps"><li><div><b>Télécharge la liste complète</b><small>Sur Exportify (gratuit), connecte-toi à Spotify puis clique sur « Export » à côté de ta playlist.</small></div><a class="btn" href="https://exportify.net/" target="_blank" rel="noopener">Ouvrir</a></li>
    <li><div><b>Choisis le fichier ici</b><small>Si la playlist existe déjà dans Nightloop, elle est complétée, sans doublon.</small></div><button class="btn" id="tr-cut-file">Choisir</button></li></ol>
    <div class="tr-acts"><button class="btn ghost" id="tr-cut-go">Importer seulement ces ${trLen(p)} titres</button></div>`;
  $('#tr-cut-file', el).onclick = () => $('#tr-file', m).click();
  $('#tr-cut-go', el).onclick = () => trImport([p]);
  el.scrollIntoView({ block: 'nearest' });
}

/* ---------- fenêtre ---------- */
function transferModal(only = null) {
  const id = typeof only === 'string' ? only : null;
  const all = [...(S.liked.length ? [{ id: '*', name: 'Titres likés', tracks: S.liked }] : []), ...S.playlists.filter(p => p.tracks.length)];
  const job = !id && (!TR || TR.end) && store.get('trjob', null);
  modal(`<h2>Transférer de la musique</h2><div class="tr-box">
    ${job && !TR ? `<section id="tr-wait"><h3>Transfert en pause</h3><p>Il reste ${trLeft(job)} élément${trLeft(job) > 1 ? 's' : ''}${job.app ? ` de ${esc(job.app)}` : ''}.</p><div class="tr-acts"><button class="btn solid" id="tr-again">Reprendre</button><button class="btn ghost" id="tr-drop">Abandonner</button></div></section>` : ''}
    <section><h3>Recevoir</h3><p>Colle le lien d'un profil ou d'une playlist (Spotify, Deezer, YouTube), le code d'un ami, ou une liste « Artiste - Titre ».</p>
      <textarea id="tr-in" rows="3" spellcheck="false" placeholder="https://open.spotify.com/playlist/…"></textarea>
      <div class="tr-acts"><button class="btn solid" id="tr-go">Importer</button><button class="btn" id="tr-file">${icon('folder')}Choisir un fichier</button></div>
      <p class="tr-exp">Playlist Spotify de plus de 100 titres ? <a class="btn small" href="https://exportify.net/" target="_blank" rel="noopener">${icon('share')}Ouvrir Exportify</a></p>
      ${TR_HELP}
      <div id="tr-prog"></div></section>
    ${all.length ? `<section><h3>Envoyer à un ami</h3><p>Il colle le code dans son Nightloop, au même endroit.</p>
      <div class="tr-list">${all.map(p => `<label><input type="checkbox" value="${esc(p.id)}" ${p.id === id ? 'checked' : ''}><span>${esc(p.name)}</span><small>${p.tracks.length}</small></label>`).join('')}</div>
      <div class="tr-acts"><button class="btn solid" id="tr-copy">Copier le code</button>${STANDALONE ? '' : `<button class="btn" id="tr-save">${icon('download')}Enregistrer un fichier</button>`}</div>
      <h3 class="tr-h2">Vers Spotify, Deezer, Apple Music…</h3><p>Copie la liste ou ${STANDALONE ? 'colle-la' : 'enregistre le fichier'} sur <b>tunemymusic.com</b> (gratuit) : il recrée tes playlists cochées sur l'autre plateforme.</p>
      <div class="tr-acts"><button class="btn" id="tr-list">Copier la liste</button>${STANDALONE ? '' : `<button class="btn" id="tr-csv">${icon('download')}Fichier CSV</button>`}</div></section>` : ''}
    </div><div class="row"><button class="btn ghost" data-close>Fermer</button></div>`, m => {
    const inp = $('#tr-in', m), run = async read => {
      const b = $('#tr-go', m); if (b.disabled) return; if (TR && !TR.end) return toast('Un import est déjà en cours', 'clock');
      b.disabled = true; $('#tr-prog', m).innerHTML = '<small>Lecture en cours…</small>';
      try {
        const pf = await read(); if (!m.isConnected) return;
        inp.value = ''; if (pf.app || trCount(pf) > 1 || pf.pls[0]?.liked) trChoose(pf); else if (pf.pls[0]?.all > trLen(pf.pls[0])) trCut(pf.pls[0], m); else trImport(pf.pls);
      } catch (e) { $('#tr-prog', m).innerHTML = `<b class="tr-err">${esc(typeof e === 'string' ? e : 'Lecture impossible. Vérifie ta connexion.')}</b>`; }
      b.disabled = false;
    };
    $('#tr-go', m).onclick = () => run(() => trRead(inp.value));
    $('#tr-again', m)?.addEventListener('click', () => { $('#tr-wait', m).remove(); trRun(job); });
    $('#tr-drop', m)?.addEventListener('click', () => { trKeep(null); $('#tr-wait', m).remove(); });
    $('#tr-file', m).onclick = () => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; if (!STANDALONE) i.accept = '.zip,.txt,.csv,.json,.xml,.m3u,.m3u8,.aura,.nightloop,audio/*,video/*'; i.onchange = () => { const l = [...i.files]; if (l.some(owIs)) return ownReview(l); if (l.length) run(() => trFiles(l)); }; i.click(); };
    const picked = () => { const ids = $$('.tr-list input:checked', m).map(i => i.value), l = all.filter(p => ids.includes(p.id)); if (!l.length) toast('Coche au moins une playlist', 'close'); return l.map(p => p.id === '*' ? { ...p, name: `Titres likés de ${USER}` } : p); };
    $('#tr-copy', m)?.addEventListener('click', async () => {
      const l = picked(); if (!l.length) return;
      const code = trEncode(l);
      try {                                                     // Safari veut la promesse dans le clic
        if (window.ClipboardItem && navigator.clipboard?.write) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': code.then(c => new Blob([c], { type: 'text/plain' })) })]);
        else await navigator.clipboard.writeText(await code);
        toast('Code copié ✓ Envoie-le à ton ami', 'check');
      } catch {                                                 // copie refusée : on montre le code
        inp.value = await code; inp.focus(); inp.select();
        toast(document.execCommand('copy') ? 'Code copié ✓ Envoie-le à ton ami' : 'Copie le code affiché en haut', 'check');
      }
    });
    const lines = l => l.flatMap(p => p.tracks.map(t => `${t.artist} - ${t.title}`)).join('\n');
    $('#tr-list', m)?.addEventListener('click', async () => { const l = picked(); if (!l.length) return; toast(await copyText(lines(l)) ? 'Liste copiée ✓ Colle-la sur tunemymusic.com' : 'Copie impossible', 'check'); });
    $('#tr-csv', m)?.addEventListener('click', () => {
      const l = picked(); if (!l.length) return;
      const q = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
      const csv = '\ufeffPlaylist,Track Name,Artist Name,Album\n' + l.flatMap(p => p.tracks.map(t => [p.name, t.title, t.artist, t.album || ''].map(q).join(','))).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = `${l.length === 1 ? l[0].name.replace(/[\\/:*?"<>|]+/g, '') : 'Playlists Nightloop'}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
    $('#tr-save', m)?.addEventListener('click', async () => {
      const l = picked(); if (!l.length) return;
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([await trEncode(l)], { type: 'text/plain' }));
      a.download = `${l.length === 1 ? l[0].name.replace(/[\\/:*?"<>|]+/g, '') : 'Playlists Nightloop'}.nightloop.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
    if (TR && !id) { trShow(); if (TR.end) TR = null; }
  });
}
