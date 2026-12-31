/* =====================================================================
   NIGHTLOOP — tes propres fichiers : MP3, FLAC, M4A… et les vidéos, dont
   on ne garde que le son. La page lit les infos (titre, artiste, album,
   pochette) et envoie le fichier par morceaux ; le PC ou le téléphone le
   range avec les sons téléchargés. (Chargé avant app.js.)
   ===================================================================== */
'use strict';
const OW_AUDIO = ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav'], OW_OTHER = ['wma', 'aif', 'aiff', 'ape', 'wv', 'ac3', 'mka', 'amr', 'm4b', 'caf'];
const OW_VIDEO = ['mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', '3gp', 'ogv'];
const owExt = f => (/\.([^.]+)$/.exec(f.name || '')?.[1] || '').toLowerCase();
const owIs = f => OW_AUDIO.includes(owExt(f)) || OW_OTHER.includes(owExt(f)) || OW_VIDEO.includes(owExt(f)) || /^(audio|video)\//.test(f.type || '');
const isOwn = t => /^up_/.test(t?.id || ''), owNobody = t => /^(Artiste inconnu|Unknown artist)$/.test(t.artist);
let OW = null;                                                // import en cours : { done, total }

/* ---------- infos rangées dans le fichier ---------- */
const owRead = async (f, a, n) => new Uint8Array(await f.slice(a, a + n).arrayBuffer());
const owDec = (b, enc) => new TextDecoder(enc).decode(b).replace(/^\ufeff/, '').replace(/\0+$/, '').trim();
const ow4 = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]), owN = (b, i, n = 4) => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + b[i + k]; return v; };
const owLE = (b, i) => b[i] + b[i + 1] * 256 + b[i + 2] * 65536 + b[i + 3] * 16777216;
function owId3(b) {                                           // MP3 (ID3v2.2, 2.3, 2.4)
  const out = {}, v = b[3], sync = i => (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3];
  let i = 10; const end = Math.min(b.length, 10 + sync(6));
  if (b[5] & 0x40) i += v === 4 ? sync(10) : owN(b, 10) + 4;
  const text = d => { const e = d[0], x = d.subarray(1); return e === 1 ? owDec(x, x[0] === 0xfe ? 'utf-16be' : 'utf-16le') : e === 2 ? owDec(x, 'utf-16be') : owDec(x, e === 3 ? 'utf-8' : 'windows-1252'); };
  const h = v === 2 ? 6 : 10;
  while (i + h < end && b[i]) {
    const id = v === 2 ? String.fromCharCode(b[i], b[i + 1], b[i + 2]) : ow4(b, i), n = v === 2 ? owN(b, i + 3, 3) : v === 4 ? sync(i + 4) : owN(b, i + 4);
    if (n <= 0 || i + h + n > b.length) break;
    const d = b.subarray(i + h, i + h + n), k = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album' }[id];
    if (k) out[k] = text(d).split('\0')[0];
    else if ((id === 'APIC' || id === 'PIC') && !out.pic) {
      let p = 1; if (id === 'PIC') p = 4; else { while (d[p]) p++; p++; }
      p++; const wide = d[0] === 1 || d[0] === 2;
      if (wide) { while (p + 1 < d.length && (d[p] || d[p + 1])) p += 2; p += 2; } else { while (d[p] && p < d.length) p++; p++; }
      if (d.length - p > 100) out.pic = new Blob([d.subarray(p)]);
    }
    i += h + n;
  }
  return out;
}
function owVorbis(b, i, out) {                                // FLAC, OGG, Opus
  i += 4 + owLE(b, i); const n = Math.min(owLE(b, i), 200); i += 4;
  for (let k = 0; k < n && i + 4 < b.length; k++) {
    const l = owLE(b, i); i += 4; if (i + l > b.length) break;
    const s = l < 5000 ? owDec(b.subarray(i, i + l), 'utf-8') : '', e = s.indexOf('='), key = s.slice(0, e).toLowerCase();
    if (['title', 'artist', 'album'].includes(key) && !out[key]) out[key] = s.slice(e + 1); i += l;
  }
  return out;
}
async function owFlac(f) {
  const out = {}; let at = 4;
  for (let k = 0; k < 40; k++) {
    const h = await owRead(f, at, 4); if (h.length < 4) break;
    const kind = h[0] & 127, n = owN(h, 1, 3);
    if (kind === 4) owVorbis(await owRead(f, at + 4, n), 0, out);
    if (kind === 6 && !out.pic) { const b = await owRead(f, at + 4, n); let i = 4; i += 4 + owN(b, i); i += 4 + owN(b, i); i += 16; const l = owN(b, i); out.pic = new Blob([b.subarray(i + 4, i + 4 + l)]); }
    at += 4 + n; if (h[0] & 128) break;
  }
  return out;
}
async function owMp4(f) {                                     // M4A, MP4, MOV : moov > udta > meta > ilst
  const out = {}; let at = 0, moov = null;
  for (let k = 0; k < 60 && at < f.size; k++) {
    const h = await owRead(f, at, 16); if (h.length < 8) break;
    let n = owN(h, 0); if (n === 1) n = owN(h, 8, 8); if (n < 8) break;
    if (ow4(h, 4) === 'moov') { if (n < 8e7) moov = await owRead(f, at + 8, n - 8); break; }
    at += n;
  }
  const find = (b, name) => { for (let i = 0; i + 8 <= b.length;) { const n = owN(b, i); if (n < 8) break; if (ow4(b, i + 4) === name) return b.subarray(i + 8, i + n); i += n; } return null; };
  const udta = moov && find(moov, 'udta'), meta = udta && find(udta, 'meta'), ilst = meta && find(meta.subarray(4), 'ilst'); if (!ilst) return out;
  for (const [k, name] of [['title', '\xa9nam'], ['artist', '\xa9ART'], ['album', '\xa9alb'], ['pic', 'covr']]) { const a = find(ilst, name), d = a && find(a, 'data'); if (d) out[k] = k === 'pic' ? new Blob([d.subarray(8)]) : owDec(d.subarray(8), 'utf-8'); }
  return out;
}
async function owTags(f) {
  try {
    const h = await owRead(f, 0, 10);
    if (h[0] === 73 && h[1] === 68 && h[2] === 51) return owId3(await owRead(f, 0, Math.min(2e7, 10 + ((h[6] << 21) | (h[7] << 14) | (h[8] << 7) | h[9]))));
    if (ow4(h, 0) === 'fLaC') return await owFlac(f);
    if (ow4(h, 4) === 'ftyp') return await owMp4(f);
    if (ow4(h, 0) === 'OggS') { const b = await owRead(f, 0, 65536), s = new TextDecoder('latin1').decode(b), i = s.indexOf('OpusTags'), j = s.indexOf(String.fromCharCode(3) + 'vorbis'); if (i >= 0 || j >= 0) return owVorbis(b, i >= 0 ? i + 8 : j + 7, {}); }
  } catch (e) { console.warn('infos du fichier', e); }
  return {};
}
/** « 03 - Artiste - Titre (Clip officiel) [abc].mp4 » -> { artist, title } */
function owName(name) {
  const s = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s*\[[\w-]{11}\]\s*$/, '').replace(/\s*[([][^)\]]*\b(official|officiel|clip|video|vidéo|audio|lyrics?|paroles|visualizer|hd|hq|4k|\d+ ?kbps)\b[^)\]]*[)\]]/gi, '').replace(/^\d{1,3}\s*[.)-]\s*(?=\S)/, '').replace(/\s+/g, ' ').trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(s); return m ? { artist: m[1], title: m[2] } : { title: s || 'Sans titre' };
}

/* ---------- durée, pochette ---------- */
const owWait = (el, ev, ms) => new Promise(r => { const t = setTimeout(() => r(false), ms); el.addEventListener(ev, () => { clearTimeout(t); r(true); }, { once: true }); el.addEventListener('error', () => { clearTimeout(t); r(false); }, { once: true }); });
function owSquare(src, w, h) {
  const n = Math.min(640, Math.max(160, Math.min(w, h))), c = document.createElement('canvas'), s = Math.min(w, h); c.width = c.height = n;
  c.getContext('2d').drawImage(src, (w - s) / 2, (h - s) / 2, s, s, 0, 0, n, n); return c.toDataURL('image/jpeg', .86);
}
function owPlain(title) {                                     // aucune image : la première lettre, sur une couleur tirée du titre
  let h = 0; for (const c of title) h = (h * 31 + c.charCodeAt(0)) % 360;
  const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = c.height = 400;
  const g = x.createLinearGradient(0, 0, 400, 400); g.addColorStop(0, `hsl(${h} 55% 48%)`); g.addColorStop(1, `hsl(${(h + 50) % 360} 60% 22%)`); x.fillStyle = g; x.fillRect(0, 0, 400, 400);
  x.fillStyle = 'rgba(255,255,255,.92)'; x.font = '800 190px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText((/[\p{L}\p{N}]/u.exec(title)?.[0] || '♪').toUpperCase(), 200, 212);
  return c.toDataURL('image/jpeg', .86);
}
async function owLook(f) {
  const x = { f, ...owName(f.name) }, ext = owExt(f), tags = await owTags(f), video = OW_VIDEO.includes(ext) || (/^video\//.test(f.type) && !OW_AUDIO.includes(ext));
  for (const k of ['title', 'artist', 'album']) if (tags[k]?.trim()) x[k] = tags[k].trim().slice(0, 200);
  const url = URL.createObjectURL(f), m = document.createElement(video ? 'video' : 'audio'); m.preload = 'metadata'; m.muted = true; m.src = url;
  try {
    if (await owWait(m, 'loadedmetadata', 8000)) { if (isFinite(m.duration)) x.duration = Math.round(m.duration); } else x.conv = true;
    if (tags.pic) try { const b = await createImageBitmap(tags.pic); x.cover = owSquare(b, b.width, b.height); } catch { }
    if (!x.cover && video && m.videoWidth) { m.currentTime = Math.min(m.duration * .2 || 0, 40); if (await owWait(m, 'seeked', 5000)) x.cover = owSquare(m, m.videoWidth, m.videoHeight); }
  } finally { m.removeAttribute('src'); m.load(); URL.revokeObjectURL(url); }
  x.video = video; return x;
}

/* ---------- envoi ---------- */
const OW_WHY = { muet: 'pas de son dans ce fichier', illisible: 'format non pris en charge', ffmpeg: 'il manque ffmpeg sur ce PC : relance « Installer Nightloop »', plein: 'plus assez de place', vide: 'fichier vide' };
async function owSend(x) {
  const t = [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join(''), step = 4 << 20;
  for (let at = 0; at < x.f.size; at += step) {
    const r = await fetch(`/api/own/part?t=${t}&at=${at}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: x.f.slice(at, at + step) });
    if (!r.ok) throw r.status === 507 ? 'plein' : 'envoi';
  }
  if (!x.f.size) throw 'vide';
  const title = x.title || 'Sans titre';
  const r = await fetch(`/api/own/done?t=${t}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: x.f.name, title, artist: x.artist || 'Artiste inconnu', album: x.album || '', duration: x.duration || 0, conv: !!(x.conv || x.video), cover: (x.cover || owPlain(title)).split(',')[1] }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw j.error || 'envoi';
  return j;
}
const owKeep = () => STANDALONE ? store.set('phoneDl', S.downloads) : save('downloads');
async function owRun(items, plId) {
  if (OW) return toast('Un import est déjà en cours', 'clock');
  OW = { done: 0, total: items.length }; acTick(); const got = [], bad = []; let dup = 0;
  const kill = toast(`Import de tes fichiers : 0 sur ${items.length}`, 'load', null, null, 0), line = $('#toasts').lastElementChild?.querySelector('span:last-of-type');
  for (const x of items) {
    try { const t = await owSend(x); if (t.dup) dup++; delete t.dup; got.push(t); S.downloads[t.id] = { ...slim(t), at: Date.now() }; owKeep(); }
    catch (e) { bad.push(`${x.f.name} : ${OW_WHY[e] ? tr(OW_WHY[e]) : tr('envoi interrompu')}`); }
    OW.done++; if (line) line.textContent = tr(`Import de tes fichiers : ${OW.done} sur ${OW.total}`);
  }
  OW = null; kill(); renderSidebar();
  if (got.length && plId) addToPlaylist(plId, got.map(slim));
  if (got.length) toast(got.length === 1 ? dup ? `« ${got[0].title} » était déjà importé` : `« ${got[0].title} » est importé ✓` : `${got.length} sons importés ✓`, 'check', got[0], { label: 'Voir', fn: () => { closeNP(); go({ v: 'collection', kind: 'own' }); } });
  if (bad.length) modal(`<h2>Certains fichiers n’ont pas pu être importés</h2><ul class="own-bad">${bad.map(b => `<li>${esc(b)}</li>`).join('')}</ul><div class="row"><button class="btn solid" data-close>Compris</button></div>`);
  if (['library', 'collection'].includes(route?.v)) rerender();
}

/* ---------- fenêtre ---------- */
function ownPick() { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; if (!STANDALONE) i.accept = 'audio/*,video/*,' + [...OW_AUDIO, ...OW_OTHER, ...OW_VIDEO].map(e => '.' + e).join(','); i.onchange = () => i.files.length && ownReview([...i.files]); i.click(); }
async function ownReview(files) {
  if (GUEST) return; if (OW) return toast('Un import est déjà en cours', 'clock');
  const l = files.filter(owIs); if (!l.length) return toast('Choisis des fichiers audio ou vidéo', 'close');
  const here = route?.v === 'collection' && route.kind === 'playlist' ? route.id : '';
  modal(`<h2>Importer mes fichiers</h2><p class="own-p" id="own-n">Lecture des fichiers…</p><div class="own-list"></div>
    ${S.playlists.length ? `<label class="own-pl"><span>Ajouter aussi à</span><select class="set-input" id="own-pl"><option value="">Aucune playlist</option>${plSorted().map(p => `<option value="${esc(p.id)}" ${p.id === here ? 'selected' : ''} data-lang>${esc(p.name)}</option>`).join('')}</select></label>` : ''}
    <div class="row"><button class="btn ghost" data-close>Annuler</button><button class="btn solid" id="own-go" disabled>Importer</button></div>`, async m => {
    const box = $('.own-list', m), items = [];
    for (const f of l) {
      const x = await owLook(f); if (!m.isConnected) return;
      items.push(x); const d = document.createElement('div'); d.className = 'own-it';
      d.innerHTML = `${x.cover ? `<img src="${x.cover}" alt="">` : `<div class="cover empty">${icon('music')}</div>`}<div><input type="text" maxlength="200" aria-label="Titre" placeholder="Titre" value="${esc(x.title)}"><input type="text" maxlength="200" aria-label="Artiste" placeholder="Artiste" value="${esc(x.artist || '')}"></div><button class="icon-btn sm" aria-label="Retirer">${icon('close')}</button>`;
      const [a, b] = $$('input', d); a.oninput = () => x.title = a.value.trim(); b.oninput = () => x.artist = b.value.trim();
      $('button', d).onclick = () => { items.splice(items.indexOf(x), 1); d.remove(); if (!items.length) closeModal(); };
      box.appendChild(d);
    }
    $('#own-n', m).textContent = tr(items.some(x => x.video) ? 'Vérifie les titres. Des vidéos, Nightloop ne garde que le son.' : 'Vérifie les titres avant d’importer.');
    const go1 = $('#own-go', m); go1.disabled = false; go1.onclick = () => { const pl = $('#own-pl', m)?.value; closeModal(); if (items.length) owRun(items, pl); };
  });
}
function removeOwn(t) {
  modal(`<h2>Supprimer ce son ?</h2><p class="own-p">Nightloop efface sa copie de « ${esc(t.title)} » sur ${STANDALONE ? 'ton téléphone' : 'ce PC'}. Ton fichier d’origine n’est pas touché.</p>
    <div class="row"><button class="btn ghost" data-close>Annuler</button><button class="btn solid" id="own-rm">Supprimer</button></div>`, m => {
    $('#own-rm', m).onclick = async () => {
      closeModal(); let r; try { r = await api(`/api/download/${t.id}`, { method: 'DELETE' }); } catch { return toast('Suppression impossible', 'close', t); }
      delete S.downloads[t.id]; owKeep();
      if (!r.kept) {                                           // plus de copie nulle part : il quitte aussi les playlists
        if (isLiked(t.id)) { S.liked = S.liked.filter(x => x.id !== t.id); save('liked'); }
        if (S.playlists.some(p => p.tracks.some(x => x.id === t.id))) { S.playlists.forEach(p => p.tracks = p.tracks.filter(x => x.id !== t.id)); save('playlists'); }
      }
      updateDlButtons(t.id); renderSidebar(); rerender(); toast(r.kept ? 'Supprimé du téléphone. Il reste sur ton PC.' : 'Son supprimé', 'trash', t);
    };
  });
}
/** PC : sons importés depuis le téléphone, arrivés sans passer par cette page. */
async function ownMerge() {
  if (STANDALONE || GUEST) return;
  const l = await api('/api/own/list').catch(() => []), add = l.filter(t => !S.downloads[t.id]); if (!add.length) return;
  add.forEach(t => S.downloads[t.id] = { ...slim(t), at: t.at || Date.now() }); save('downloads'); renderSidebar(); if (route?.kind === 'own') rerender();
}
/** Radio à partir d'un fichier perso : on part du même son, trouvé en ligne. */
async function ownRadio(id) {
  const t = P.track?.id === id ? P.track : S.downloads[id] || libPool().get(id); if (!t || owNobody(t)) return [];
  const x = (await search(`${t.artist} ${t.title}`, 5)).find(x => /^[\w-]{11}$/.test(x.id)); return x ? radio(x.id) : [];
}
function ownInit() {
  if (GUEST) return;
  setTimeout(ownMerge, 3000); setInterval(ownMerge, 60000);
  const has = e => [...(e.dataTransfer?.types || [])].includes('Files'); let out = 0;
  addEventListener('dragover', e => { if (!has(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; document.body.classList.add('own-drop'); clearTimeout(out); out = setTimeout(() => document.body.classList.remove('own-drop'), 250); });
  addEventListener('drop', e => { if (!has(e)) return; e.preventDefault(); document.body.classList.remove('own-drop'); ownReview([...e.dataTransfer.files]); });
}
