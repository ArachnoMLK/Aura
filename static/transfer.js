/* =====================================================================
   AURA — transfert de playlists : depuis Spotify, Deezer, YouTube, un
   fichier ou une liste, et d'un Nightloop à un autre. (Chargé avant app.js.)
   ===================================================================== */
'use strict';
let TR = null;                                                // import en cours : { name, done, total, found, miss }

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
    return [d.tracks ? { name: d.name, tracks: d.tracks.map(trClean).filter(Boolean), note: d.note } : { name: d.name, items: d.items, note: d.note }];
  }
  if (/^#EXTM3U/i.test(txt) || /#EXTINF/i.test(txt)) {
    const items = [...txt.matchAll(/#EXTINF:(-?\d+)[^,\n]*,(.+)/g)].map(m => trLine(m[2], +m[1]));
    if (items.length) return [{ name, items }];
  }
  const rows = trCSV(txt), head = rows[0].map(fold), col = (...k) => head.findIndex(h => k.includes(h));
  const ti = col('track name', 'title', 'titre', 'track', 'name', 'song', 'nom du titre'), ai = col('artist name s', 'artist name', 'artist', 'artists', 'artiste', 'artistes');
  if (ti >= 0 && ai >= 0) {                                     // export CSV (Exportify, TuneMyMusic, Soundiiz…)
    const ms = col('track duration ms', 'duration ms'), pi = col('playlist name', 'playlist'), by = new Map();
    for (const r of rows.slice(1)) {
      if (!r[ti]) continue;
      const n = (pi >= 0 && r[pi]) || name; if (!by.has(n)) by.set(n, []);
      by.get(n).push({ title: r[ti], artist: (r[ai] || '').replace(/;/g, ', '), duration: ms >= 0 ? Math.round(r[ms] / 1000) : 0 });
    }
    return [...by].map(([n, items]) => ({ name: n, items }));
  }
  const items = txt.split('\n').map(l => l.trim()).filter(l => l && l[0] !== '#' && l.length < 200).map(l => trLine(l));
  if (!items.length) throw 'Colle un lien, un code Nightloop ou une liste de titres';
  return [{ name, items }];
}
function trLine(l, duration = 0) {
  l = l.trim().replace(/^\d+[.)]\s+/, '');
  const m = l.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return m ? { artist: m[1], title: m[2], duration, loose: true } : { artist: '', title: l, duration, loose: true };
}

/* ---------- retrouver un titre dans Nightloop ---------- */
const trWords = x => new Set(fold(x).split(' ').filter(Boolean));
const TR_ALT = /\b(karaoke|instrumental|cover|remix|live|sped up|slowed|nightcore|8d|reprise|acoustic|acoustique)\b/;
function trScore(it, t) {
  const core = x => String(x || '').replace(/\s*[([](feat|ft|avec|with|prod|official|clip|remaster)[^)\]]*[)\]]/gi, '').replace(/\s+(feat|ft)\.? .*$/i, '').replace(/\s+-\s+.*(remaster|version|edit).*$/i, '');
  const sim = (a, b) => { a = trWords(a); b = trWords(b); if (!a.size || !b.size) return 0; let n = 0; a.forEach(w => b.has(w) && n++); return 2 * n / (a.size + b.size); };
  const ta = fold(t.artist + ' ' + (t.channel || '') + ' ' + t.title), art = it.artist.split(/,|&|;|\bfeat\b|\bx\b/i).map(fold).filter(Boolean);
  const ti = Math.max(sim(core(it.title), core(t.title)), it.loose && it.artist ? sim(core(it.artist), core(t.title)) * .95 : 0);   // « Titre - Artiste » marche aussi
  const ar = !art.length || art.some(a => ta.includes(a)) || (it.loose && fold(it.title).split(' ').every(w => ta.includes(w)));
  if (ti < (art.length ? .5 : .85) || !ar && ti < .95) return -1;             // sans artiste, mieux vaut « introuvable » qu'une parodie
  const dd = it.duration && t.duration ? Math.abs(it.duration - t.duration) : 15;
  let s = ti * 2 + (ar ? 1 : 0) + (dd <= 3 ? .6 : dd <= 10 ? .3 : dd > 60 ? -.8 : 0);
  if (TR_ALT.test(fold(t.title)) && !TR_ALT.test(fold(it.title))) s -= .9;
  return ar || dd <= 5 ? s : -1;
}
async function trFind(it) {
  const q = `${it.artist.split(/[,;]/)[0]} ${it.title}`.trim();
  for (let k = 0; k < 2; k++) {
    try {
      const l = await api(`/api/search?q=${encodeURIComponent(q)}&n=10`);
      const best = l.map((t, i) => [trScore(it, t) - i * .02, t]).sort((a, b) => b[0] - a[0])[0];
      return best && best[0] > 0 ? best[1] : null;
    } catch { await sleep(1500); }
  }
  return null;
}

/* ---------- import ---------- */
async function trImport(pls) {
  if (TR && !TR.end) return toast('Un import est déjà en cours', 'clock');
  TR = { done: 0, total: pls.reduce((n, p) => n + (p.items || p.tracks).length, 0), miss: [], notes: pls.map(p => p.note).filter(Boolean), made: [] };
  trShow();
  for (const p of pls) {
    TR.name = p.name;
    let tracks = p.tracks;
    if (!tracks) {
      const res = new Array(p.items.length); let i = 0;
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (i < p.items.length) { const k = i++, t = await trFind(p.items[k]); if (t) res[k] = t; else TR.miss.push(p.items[k]); TR.done++; trShow(); }
      }));
      tracks = res.filter(Boolean);
    } else TR.done += tracks.length;
    const seen = new Set(); tracks = tracks.filter(t => !seen.has(t.id) && seen.add(t.id));
    if (tracks.length) { TR.made.push(createPlaylist(p.name, tracks)); TR.n = (TR.n || 0) + tracks.length; }
  }
  TR.end = true;
  if ($('#tr-prog')) trShow(); else toast(`Import terminé : ${TR.n || 0} titre${TR.n > 1 ? 's' : ''}`, 'check', null, { label: 'Voir', fn: transferModal });
  if (route.v === 'library') rerender();
}
function trShow() {
  const el = $('#tr-prog'); if (!el || !TR) return;
  if (!TR.end) {
    if (!$('.tr-bar', el)) el.innerHTML = '<b></b><div class="tr-bar"><i></i></div><small>Tu peux fermer cette fenêtre, l\'import continue. Garde Nightloop ouverte.</small>';
    $('b', el).textContent = `${TR.name || 'Import'} · ${TR.done} / ${TR.total}`; $('i', el).style.width = TR.done / Math.max(1, TR.total) * 100 + '%';
    return;
  }
  el.innerHTML = `<b>${TR.n ? `✅ ${TR.n} titre${TR.n > 1 ? 's' : ''} ajouté${TR.n > 1 ? 's' : ''}` : 'Aucun titre trouvé'}</b>
    ${TR.notes.map(n => `<small>${esc(n)}</small>`).join('')}
    ${TR.made.slice(0, 6).map(p => `<button class="btn small" data-tropen="${p.id}">${icon('play')}${esc(p.name)}</button>`).join('')}
    ${TR.miss.length ? `<details><summary>${TR.miss.length} introuvable${TR.miss.length > 1 ? 's' : ''}</summary><small>${TR.miss.map(m => esc(m.artist ? `${m.artist} - ${m.title}` : m.title)).join('<br>')}</small></details>` : ''}`;
  $$('[data-tropen]', el).forEach(b => b.onclick = () => { closeModal(); go({ v: 'collection', kind: 'playlist', id: b.dataset.tropen }); });
}

/* ---------- fenêtre ---------- */
function transferModal(only = null) {
  const id = typeof only === 'string' ? only : null;
  const all = [...(S.liked.length ? [{ id: '*', name: 'Titres likés', tracks: S.liked }] : []), ...S.playlists.filter(p => p.tracks.length)];
  modal(`<h2>Transférer des playlists</h2><div class="tr-box">
    <section><h3>Recevoir</h3><p>Colle un lien Spotify, Deezer ou YouTube, le code d'un ami, ou une liste « Artiste - Titre ».</p>
      <textarea id="tr-in" rows="3" spellcheck="false" placeholder="https://open.spotify.com/playlist/…"></textarea>
      <div class="tr-acts"><button class="btn solid" id="tr-go">Importer</button>${STANDALONE ? '' : `<button class="btn" id="tr-file">${icon('folder')}Choisir un fichier</button>`}</div>
      <div id="tr-prog"></div></section>
    ${all.length ? `<section><h3>Envoyer à un ami</h3><p>Il colle le code dans son Nightloop, au même endroit.</p>
      <div class="tr-list">${all.map(p => `<label><input type="checkbox" value="${esc(p.id)}" ${p.id === id ? 'checked' : ''}><span>${esc(p.name)}</span><small>${p.tracks.length}</small></label>`).join('')}</div>
      <div class="tr-acts"><button class="btn solid" id="tr-copy">Copier le code</button>${STANDALONE ? '' : `<button class="btn" id="tr-save">${icon('download')}Enregistrer un fichier</button>`}</div>
      <h3 class="tr-h2">Vers Spotify, Deezer, Apple Music…</h3><p>Copie la liste ou ${STANDALONE ? 'colle-la' : 'enregistre le fichier'} sur <b>tunemymusic.com</b> (gratuit) : il recrée tes playlists cochées sur l'autre plateforme.</p>
      <div class="tr-acts"><button class="btn" id="tr-list">Copier la liste</button>${STANDALONE ? '' : `<button class="btn" id="tr-csv">${icon('download')}Fichier CSV</button>`}</div></section>` : ''}
    </div><div class="row"><button class="btn ghost" data-close>Fermer</button></div>`, m => {
    const inp = $('#tr-in', m), run = async (txt, f) => {
      const b = $('#tr-go', m); if (b.disabled) return; b.disabled = true; $('#tr-prog', m).innerHTML = '<small>Lecture de la playlist…</small>';
      try { const pls = await trParse(txt, f); inp.value = ''; trImport(pls); } catch (e) { $('#tr-prog', m).innerHTML = `<b class="tr-err">${esc(typeof e === 'string' ? e : 'Lecture impossible. Vérifie ta connexion.')}</b>`; }
      b.disabled = false;
    };
    $('#tr-go', m).onclick = () => run(inp.value);
    $('#tr-file', m)?.addEventListener('click', () => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.txt,.csv,.json,.m3u,.m3u8,.aura,.nightloop'; i.onchange = async () => run(await i.files[0].text(), i.files[0].name); i.click(); });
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
