/* =====================================================================
   AURA — ListenBrainz : journal d'écoutes en ligne, gratuit (MetaBrainz). (Chargé après taste.js.)
   - Le code personnel (User Token) reste sur cet appareil, rangé par profil : jamais dans les réglages synchronisés,
     la sauvegarde, le diagnostic ou le rapport d'erreurs. L'appli parle directement à api.listenbrainz.org.
   - Une écoute part quand la moitié du son (ou 4 minutes) a vraiment été entendue, comme le demande leur documentation.
     Sans réseau, elle attend sur l'appareil.
   - En retour : les artistes préférés nourrissent « Mes goûts », et les sons conseillés ont leur rangée à l'accueil.
   ===================================================================== */
'use strict';
const LB_API = 'https://api.listenbrainz.org', LB_DAY = 864e5;
const LB = { pid: null, s: null, busy: false, wait: 0, filling: false };
/** état du profil en cours : { token, user, on, at, q:[écoutes en attente], sent, bad, artsAt, recs:[titres], recsAt } */
function lbState() {
  if (LB.pid !== RX.pid || !LB.s) { LB.pid = RX.pid; LB.s = RX.pid && !GUEST ? store.get('lb.' + RX.pid, {}) : {}; LB.wait = 0; }
  return LB.s;
}
function lbSave() { if (LB.pid && LB.pid === RX.pid) try { store.set('lb.' + LB.pid, LB.s); } catch { } }
const lbOn = () => { const s = lbState(); return !GUEST && !!s.token && s.on !== false && !s.bad; };
async function lbApi(path, { token, body } = {}) {
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 20000), h = {};
  if (token) h.Authorization = 'Token ' + token; if (body) h['Content-Type'] = 'application/json';
  try {
    const r = await fetch(LB_API + path, { method: body ? 'POST' : 'GET', headers: h, body: body ? JSON.stringify(body) : undefined, signal: ac.signal, cache: 'no-store' });
    const j = r.status === 204 ? null : await r.json().catch(() => null);
    return { st: r.status, j, retry: +r.headers.get('X-RateLimit-Reset-In') || 0 };
  } finally { clearTimeout(tm); }
}

/* ---------- envoi ---------- */
/** ListenBrainz accepte le code d'un compte dont l'adresse e-mail n'est pas confirmée, mais refuse ses écoutes (401 aussi) */
const lbMail = r => r?.st === 401 && /e-?mail/i.test(r.j?.error || ''), lbPaused = r => r?.st === 401 && /paused/i.test(r.j?.error || '');
/** raison d'un refus, en clair */
function lbWhy(r) {
  if (lbMail(r)) return 'ListenBrainz attend que tu confirmes ton adresse e-mail. Ouvre le message reçu à l’inscription, puis réessaie.';
  if (lbPaused(r)) return 'ListenBrainz a mis ton compte en pause : contacte-les depuis leur site.';
  if (r?.st === 401) return 'ListenBrainz refuse ton code. Déconnecte-toi, puis remets-le.';
  if (r?.st === 429) return 'ListenBrainz demande d’attendre un peu. Réessaie dans une minute.';
  if (r?.st) return `ListenBrainz a refusé l’envoi (erreur ${r.st}). Réessaie plus tard.`;
  return 'ListenBrainz ne répond pas. Vérifie ta connexion, puis réessaie.';
}
function lbTrack(t, d, s) {
  const info = { media_player: 'Nightloop', submission_client: 'Nightloop', submission_client_version: vName(NEWS[0].v) };
  if (d > 0) info.duration_ms = Math.round(d * 1000);
  if (s > 0) info.duration_played = Math.round(s);
  if (/^[\w-]{11}$/.test(t.id)) { info.music_service = 'music.youtube.com'; info.origin_url = 'https://music.youtube.com/watch?v=' + t.id; }
  const m = { artist_name: String(t.artist || '').slice(0, 300), track_name: String(t.title || '').slice(0, 300), additional_info: info };
  if (t.album) m.release_name = String(t.album).slice(0, 300);
  return m;
}
/** assez entendu pour compter : la moitié du son ou 4 minutes ; jamais moins de 30 s (extraits, sons très courts) */
const lbEnough = (s, d) => s >= 30 && s >= (d > 0 ? Math.min(d / 2, 240) : 240);
function lbListen(c) {
  if (!c || c.lb || !lbOn() || !c.tr?.title || !c.tr.artist || owNobody(c.tr) || c.tr.ep) return;
  const d = c.dur || c.tr.duration || 0; if (!lbEnough(c.s, d)) return;
  c.lb = 1;
  const s = lbState(); s.q = [...(s.q || []), { listened_at: c.t, track_metadata: lbTrack(c.tr, d) }].slice(-1000); lbSave();
  lbFlush();
}
async function lbFlush() {
  if (LB.busy || !lbOn() || OFFLINE || Date.now() < LB.wait) return;
  const s = lbState(), pid = LB.pid, l = (s.q || []).slice(0, 100); if (!l.length) return;
  LB.busy = true;
  const here = () => LB.pid === pid && RX.pid === pid && LB.s === s;                   // profil changé ou compte retiré pendant l'envoi
  const drop = n => { s.q = s.q.slice(n); };
  try {
    const r = await lbApi('/1/submit-listens', { token: s.token, body: { listen_type: l.length > 1 ? 'import' : 'single', payload: l } });
    if (!here()) return;
    if (r.st === 200) { drop(l.length); s.sent = (s.sent || 0) + l.length; LB.fail = 0; LB.one = false; delete s.mail; }
    else if (lbMail(r) || lbPaused(r)) { if (!s.mail) toast(lbWhy(r), 'close'); s.mail = lbMail(r) ? 1 : 2; lbSave(); throw r; }   // le code est bon : les écoutes attendent ici
    else if (r.st === 401) { s.bad = 1; toast('ListenBrainz refuse ton code : remets-le dans les Réglages', 'close'); }
    else if (r.st === 400) {                                                          // une écoute mal formée ne doit pas bloquer les autres : on les envoie une par une
      if (l.length === 1) drop(1);
      else for (let i = 0; i < l.length && here(); i++) {
        const x = await lbApi('/1/submit-listens', { token: s.token, body: { listen_type: 'single', payload: [l[i]] } }); if (!here()) return;
        if (x.st === 200) s.sent = (s.sent || 0) + 1; else if (x.st !== 400) break;
        drop(1); await sleep(1100);
      }
    } else throw r;
    lbSave();
  } catch (e) { LB.fail = Math.min(6, (LB.fail || 0) + 1); LB.wait = Date.now() + Math.max((e?.retry || 0) * 1000, 30000 * 2 ** (LB.fail - 1)); }
  finally { LB.busy = false; }
  if (here() && s.q?.length && !LB.fail) setTimeout(lbFlush, 1500);                    // au plus une demande par seconde
}
setInterval(() => {
  if (!lbOn()) return;
  const c = RX.cur;
  if (c && !P.paused && !remoteDev()) {
    lbListen(c);
    if (!c.lbNow && c.s >= 5 && c.tr?.title && c.tr.artist && !c.tr.ep && !OFFLINE) { c.lbNow = 1; lbApi('/1/submit-listens', { token: LB.s.token, body: { listen_type: 'playing_now', payload: [{ track_metadata: lbTrack(c.tr, c.dur || c.tr.duration || 0) }] } }).catch(() => { }); }
  }
  lbFlush();
}, 5000);

addEventListener('online', () => { LB.wait = LB.fail = 0; setTimeout(lbFlush, 3000); });

/* ---------- compte ---------- */
async function lbConnect(token) {
  token = String(token || '').trim();
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)) throw 'Ce n’est pas un User Token. Copie le code complet depuis listenbrainz.org/settings.';
  let r; try { r = await lbApi('/1/validate-token', { token }); } catch { throw 'ListenBrainz ne répond pas. Vérifie ta connexion, puis réessaie.'; }
  if (r.st !== 200) throw 'ListenBrainz ne répond pas correctement. Réessaie plus tard.';
  if (!r.j?.valid || !r.j.user_name) throw 'Code refusé par ListenBrainz. Vérifie qu’il est complet et à jour.';
  const old = lbState(), same = old.user === r.j.user_name;
  LB.s = { ...(same ? old : {}), token, user: r.j.user_name, on: true, mail: 0, at: same && old.at || rxNowS(), q: same ? old.q || [] : [] }; delete LB.s.bad; LB.wait = LB.fail = 0;
  lbSave(); lbFlush(); lbRefresh(true);
  return LB.s.user;
}
function lbForget() {
  const u = lbState().user; LB.s = {}; try { localStorage.removeItem('aura.lb.' + LB.pid); } catch { }
  if ((RX.ext || []).some(x => x.src === 'ListenBrainz' && x.label === u)) { rxSet({ ext: RX.ext.filter(x => !(x.src === 'ListenBrainz' && x.label === u)) }); RX.model = null; }
}
/** écoutes d'avant la connexion, sur tous tes appareils : journal de « Mes goûts », plus l'historique */
function lbPast() {
  const s = lbState(), l = [], at = new Map(), m = rxMetas(), h = store.get('histMeta', {}); if (!s.at) return l;
  const add = (id, t, sec, d, tr) => {
    if (!(t < s.at) || t < 1033430400 || !tr.title || !tr.artist || tr.ep || /^(rs_|ep_)/.test(id) || !lbEnough(sec, d) || (at.get(id) || []).some(x => Math.abs(x - t) < 200)) return;
    at.set(id, [...(at.get(id) || []), t]); l.push({ id, listened_at: t, track_metadata: lbTrack({ id, ...tr }, d) });
  };
  for (const e of RX.ev.values()) if (e.k === 'p') { const x = m.get(e.x) || {}; add(e.x, e.t, +e.s || 0, e.d || x.d || 0, { title: x.n, artist: x.a, album: x.al }); }
  for (const [id, min, sec, artist, title] of S.hist || []) { const x = h[id] || {}; add(id, min * 60, sec, x.duration || m.get(id)?.d || 400, { title, artist, album: x.album, ep: x.ep }); }
  return l.sort((x, y) => x.listened_at - y.listened_at);
}
const lbVid = w => /[?&]v=([\w-]{11})/.exec(w.track_metadata?.additional_info?.origin_url || '')?.[1] || '', lbKey = w => w.listened_at + '|' + w.recording_msid;
/** ce que ListenBrainz a déjà, page par page, en remontant jusqu'à `from` */
async function lbOnline(s, from) {
  const all = new Map(); let max = 0;
  for (let i = 0; i < 60; i++) {
    const r = await lbApi(`/1/user/${encodeURIComponent(s.user)}/listens?count=1000${max ? '&max_ts=' + max : ''}`, { token: s.token });
    if (LB.s !== s) throw 0; if (r.st !== 200) throw r;
    const l = r.j?.payload?.listens || [], n = all.size; for (const w of l) all.set(lbKey(w), w);
    if (l.length < 1000 || all.size === n) break;
    const old = Math.min(...l.map(w => w.listened_at)); if (old < from) break;
    max = old + 1; await sleep(1100);
  }
  return [...all.values()];
}
/** compare : { miss : écoutes absentes en ligne, dup : copies en trop d'une même écoute envoyée par deux appareils } */
async function lbCheck() {
  const s = lbState(), want = lbPast(), on = await lbOnline(s, (want[0]?.listened_at || 0) - 300), ids = new Map(), names = new Map(), gone = new Set(s.gone || []), g = new Map(), dup = [];
  const put = (m, k, v) => m.has(k) ? m.get(k).push(v) : m.set(k, [v]), nm = x => Reco.main(x.artist_name) + '|' + Reco.fold(x.track_name);
  for (const w of on) {
    const v = lbVid(w); if (v) put(ids, v, w.listened_at); put(names, nm(w.track_metadata), w.listened_at);
    if (v && w.recording_msid && w.track_metadata.additional_info.submission_client === 'Nightloop' && !gone.has(lbKey(w))) put(g, v + '|' + w.listened_at, w);
  }
  for (const l of g.values()) if (l.length > 1) dup.push(...l.sort((a, b) => !!b.track_metadata.additional_info.duration_ms - !!a.track_metadata.additional_info.duration_ms).slice(1));
  const has = x => [...(ids.get(x.id) || []), ...(names.get(nm(x.track_metadata)) || [])].some(t => Math.abs(t - x.listened_at) < 200);
  return { miss: want.filter(x => !has(x)), dup };
}
async function lbFix({ miss, dup }, tell) {
  const s = lbState(), all = miss.length + dup.length; let n = 0;
  const post = async (path, body) => {
    for (let k = 0; ; k++) {
      const r = await lbApi(path, { token: s.token, body }); if (LB.s !== s) throw 0;
      if (r.st === 200) return; if (r.st !== 429 || k > 4) throw r;
      await sleep(Math.max(r.retry, 5) * 1000);
    }
  };
  for (let i = 0; i < miss.length; i += 200) {
    const l = miss.slice(i, i + 200); await post('/1/submit-listens', { listen_type: 'import', payload: l.map(({ id, ...x }) => x) });
    s.sent = (s.sent || 0) + l.length; lbSave(); tell?.(n += l.length, all); await sleep(1200);
  }
  for (const w of dup) {
    await post('/1/delete-listen', { listened_at: w.listened_at, recording_msid: w.recording_msid });
    s.gone = [...(s.gone || []), lbKey(w)].slice(-2000); lbSave(); tell?.(++n, all); await sleep(450);      // effacées par ListenBrainz un peu plus tard : on ne les redemande pas
  }
  delete s.mail; s.past = 1; lbSave();
}

/* ---------- retour : tes artistes et des sons conseillés ---------- */
const lbRecs = () => lbOn() ? lbState().recs || [] : [];
async function lbRefresh(force) {
  if (!lbOn() || OFFLINE || LB.filling) return;
  const s = lbState(), now = Date.now(), here = () => LB.s === s && RX.pid === LB.pid, u = encodeURIComponent(s.user);
  LB.filling = true;
  try {
    if (force || now - (s.artsAt || 0) > LB_DAY) {
      const r = await lbApi(`/1/stats/user/${u}/artists?count=80&range=all_time`, { token: s.token }); if (!here()) return;
      if (r.st === 200 || r.st === 204) {
        s.artsAt = now; lbSave();
        const arts = (r.j?.payload?.artists || []).filter(a => a.listen_count >= 3).map(a => mainArtist(a.artist_name)).filter(Boolean).slice(0, 80), old = (RX.ext || []).find(x => x.src === 'ListenBrainz' && x.label === s.user);
        if (arts.length && old?.arts?.join() !== arts.join()) { rxSet({ ext: [{ src: 'ListenBrainz', label: s.user, arts, n: arts.length, at: now }, ...(RX.ext || []).filter(x => x !== old)].slice(0, 8) }); RX.model = null; }
      }
      await sleep(1100);
    }
    if (force || now - (s.recsAt || 0) > 3 * LB_DAY) {
      const r = await lbApi(`/1/cf/recommendation/user/${u}/recording?count=60`, { token: s.token }); if (!here()) return;
      if (r.st === 204 || r.st === 200 && !r.j?.payload?.mbids?.length) { s.recsAt = now - 2 * LB_DAY; lbSave(); return; }      // pas encore calculés : on redemande demain
      if (r.st !== 200) return;
      const ids = r.j.payload.mbids.map(x => x.recording_mbid).filter(x => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 40);
      await sleep(1100);
      const md = await lbApi(`/1/metadata/recording/?recording_mbids=${ids.join(',')}&inc=artist`, { token: s.token }); if (!here() || md.st !== 200) return;
      const out = [];
      for (const id of ids) {
        const title = md.j?.[id]?.recording?.name, artist = md.j?.[id]?.artist?.name; if (!title || !artist) continue;
        const hit = (await api('/api/search?q=' + encodeURIComponent(`${artist} ${title}`)).catch(() => [])).slice(0, 5).find(t => lbSame(t, title, artist)); if (!here()) return;
        if (hit && !out.some(t => t.id === hit.id)) out.push(slim(hit));
        if (out.length >= 24) break;
        await sleep(400);
      }
      if (out.length) { s.recs = out; s.recsAt = now; lbSave(); RX.home = null; if (route.v === 'home') lbHomeFill(); }
    }
  } catch { } finally { LB.filling = false; }
}
/** même son ? L'artiste doit correspondre, et le titre (sans ce qui est entre parenthèses) aussi. */
function lbSame(t, title, artist) {
  const c = x => Reco.fold(String(x || '').replace(/\s*[([].*$/, '')) || Reco.fold(x), a = c(t.title), b = c(title);
  return !!t.id && Reco.main(t.artist) === Reco.main(artist) && !!a && (a === b || a.startsWith(b + ' ') || b.startsWith(a + ' '));
}
setTimeout(() => lbRefresh(), 45000); setInterval(() => { if (!document.hidden) lbRefresh(); }, 36e5);
const lbHomeHTML = () => GUEST ? '' : '<section class="section" id="lb-home" hidden><div class="section-head"><h2>Conseillés par ListenBrainz</h2></div><div class="row-scroll stagger"></div></section>';
function lbHomeFill() {
  const el = $('#lb-home'), l = lbRecs(); if (!el || OFFLINE || l.length < 4) return;
  const tr = rxRank(l, { n: 20, perArtist: 3 }).map(x => x.t); if (tr.length < 4) return;
  lists.lb = { tracks: tr, ctx: { key: 'lb', name: 'Conseillés par ListenBrainz' } };
  el.querySelector('.row-scroll').innerHTML = tr.map((t, i) => trackCard(t, { key: 'lb', tracks: tr }, i)).join(''); el.hidden = false; syncPlayingMarks();
}

/* ---------- réglages ---------- */
const lbCount = s => s.count ? `${s.count} écoutes sur ton profil, tous appareils confondus. ` : '';
function lbSettingsHTML() {
  if (GUEST) return '';
  const s = lbState(), n = s.q?.length || 0;
  const row = (t, d, b) => `<div class="set-row"><div class="lab"><b>${t}</b><small>${d}</small></div>${b}</div>`;
  return `<div class="set-group" id="lb-set"><h2>ListenBrainz</h2>${!s.token || s.bad
    ? row(s.bad ? 'Code refusé' : 'Garder un journal de tes écoutes', `${s.bad ? 'Ton code n’est plus valable : mets-en un nouveau.' : 'Statistiques et sons conseillés, avec un compte ListenBrainz. Tes écoutes seront visibles publiquement sous ton pseudo ListenBrainz.'}`, '<button class="btn" id="lb-link">Connecter</button>')
    : (s.mail ? row('Écoutes en attente', s.mail === 1 ? 'Confirme ton adresse e-mail : ListenBrainz t’a envoyé un message à l’inscription. Tes écoutes partiront ensuite toutes seules.' : 'ListenBrainz a mis ton compte en pause : contacte-les depuis leur site.', '<a class="btn" href="https://listenbrainz.org/settings/" target="_blank" rel="noopener">Ouvrir</a>') : '')
      + row(`Connecté : ${esc(s.user)}`, `<span id="lb-n">${lbCount(s)}</span>${n ? `${n} en attente sur cet appareil. ` : ''}Un son compte à partir de la moitié, ou de 4 minutes.`, '<button class="btn" id="lb-out">Déconnecter</button>')
      + row('Envoyer mes écoutes', 'Coupe pour écouter sans que ça apparaisse sur ton profil.', `<button class="switch ${s.on !== false ? 'on' : ''}" id="lb-sw"></button>`)
      + (s.on !== false ? row('Vérifier mes écoutes', 'Compare tous tes appareils avec ListenBrainz : ajoute les écoutes d’avant qui manquent, retire celles en double.', '<button class="btn" id="lb-past">Vérifier</button>') : '')}</div>`;
}
function lbSettingsBind(v) {
  const again = () => { if (route.v === 'settings') rerender(); };
  $('#lb-link', v)?.addEventListener('click', () => lbModal(again));
  $('#lb-out', v)?.addEventListener('click', () => { lbForget(); toast('ListenBrainz déconnecté, code effacé', 'check'); again(); });
  $('#lb-sw', v)?.addEventListener('click', () => { const s = lbState(); s.on = s.on === false; if (!s.on) s.q = []; lbSave(); toast(s.on ? 'Écoutes envoyées à ListenBrainz' : 'Écoutes plus envoyées', 'check'); again(); });
  $('#lb-past', v)?.addEventListener('click', () => lbFixModal(again));
  const s = lbState(), el = $('#lb-n', v);
  if (el && s.user && !OFFLINE) lbApi(`/1/user/${encodeURIComponent(s.user)}/listen-count`).then(r => { const n = r.j?.payload?.count; if (r.st !== 200 || !(n >= 0) || LB.s !== s) return; s.count = n; lbSave(); el.textContent = lbCount(s); }).catch(() => { });
}
function lbFixModal(done) {
  modal(`<h2>Vérifier tes écoutes</h2><p class="muted" id="lb-res" role="status">Comparaison avec ListenBrainz…</p>
    <div class="row"><button class="btn solid" id="lb-go" hidden>Corriger</button><button class="btn ghost" data-close>Fermer</button></div>`, m => {
    const b = $('#lb-go', m), p = $('#lb-res', m); let todo = null;
    const err = x => { let w = $('.lb-err', m); if (!w) { w = document.createElement('p'); w.className = 'lb-err'; w.setAttribute('role', 'alert'); b.parentElement.before(w); } w.textContent = x ? lbWhy(x) : ''; w.hidden = !x; };
    const look = async () => {
      todo = null; b.disabled = true; err();
      try {
        todo = await lbCheck(); const a = todo.miss.length, d = todo.dup.length;
        p.innerHTML = a || d ? `${a ? `<b>Manquantes : ${a}</b><br>Elles seront publiées sur ton profil, avec leur date.<br>` : ''}${d ? `<b>En double : ${d}</b><br>Une seule sera gardée. ListenBrainz efface les autres dans l’heure.` : ''}` : 'Tout y est : rien ne manque, rien n’est en double.';
        b.hidden = !(a || d); b.textContent = 'Corriger';
      } catch (x) { err(x || {}); b.hidden = false; b.textContent = 'Réessayer'; }
      b.disabled = false;
    };
    b.onclick = async () => {
      if (!todo) return look();
      b.disabled = true; err();
      try { await lbFix(todo, (x, z) => { b.textContent = `${x} / ${z}`; }); closeModal(); toast('Tes écoutes sont à jour sur ListenBrainz', 'check'); done?.(); }
      catch (x) { todo = null; err(x || {}); b.disabled = false; b.textContent = 'Réessayer'; }
    };
    look();
  });
}
function lbModal(done) {
  modal(`<h2>Connecter ListenBrainz</h2><p class="muted">ListenBrainz garde le journal de ce que tu écoutes et te conseille des sons. Trois étapes :</p>
    <ol class="lb-steps">
      <li><div><b>Crée un compte</b><small>Choisis un pseudo sans ton vrai nom : ta page y est publique. Déjà inscrit ? Passe à l’étape 2.</small></div><a class="btn" href="https://listenbrainz.org/login/" target="_blank" rel="noopener">Ouvrir</a></li>
      <li><div><b>Copie ton code</b><small>Sur cette page, trouve « User Token » et copie le long code à côté.</small></div><a class="btn" href="https://listenbrainz.org/settings/" target="_blank" rel="noopener">Ouvrir</a></li>
      <li><div><b>Reviens ici et colle-le</b><small>${window.AuraNative ? 'Garde le doigt appuyé sur la case, puis touche « Coller ».' : 'Clique dans la case, puis Ctrl + V.'} Ne donne ce code à personne.</small></div></li>
    </ol>
    <input class="dg-in" id="lb-tok" type="password" autocomplete="off" spellcheck="false" maxlength="60" placeholder="User Token" aria-label="User Token">
    <p class="lb-err" role="alert" hidden></p>
    <button class="dg-what" id="lb-how" aria-expanded="false">Et après, comment ça marche ?</button>
    <div class="dg-more" hidden><b>Tes écoutes</b><p>Un son est ajouté à ton journal quand tu en as entendu la moitié, ou 4 minutes. Sans réseau, il part plus tard.</p>
      <b>Les conseils</b><p>Ils arrivent à l’accueil quand ListenBrainz te connaît assez. Ça peut prendre du temps.</p>
      <b>Tes autres appareils</b><p>Le code reste sur cet appareil. Refais l’étape 3 sur chaque téléphone ou PC où tu écoutes.</p>
      <b>Arrêter</b><p>Coupe l’envoi ou déconnecte-toi dans Réglages > ListenBrainz.</p></div>
    <div class="row"><button class="btn solid" id="lb-ok">Connecter</button><button class="btn ghost" data-close>Annuler</button></div>`, m => {
    const i = $('#lb-tok', m), b = $('#lb-ok', m), er = $('.lb-err', m);
    b.onclick = async () => {
      b.disabled = true; er.hidden = true;
      try { const u = await lbConnect(i.value); i.value = ''; closeModal(); toast(`Connecté à ListenBrainz : ${u}`, 'check'); done?.(); }
      catch (e) { b.disabled = false; er.textContent = typeof e === 'string' ? e : 'Connexion impossible. Réessaie.'; er.hidden = false; }
    };
    $('#lb-how', m).onclick = e => { const x = $('.dg-more', m); x.hidden = !x.hidden; e.currentTarget.setAttribute('aria-expanded', !x.hidden); if (!x.hidden) x.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
    i.onkeydown = e => { if (e.key === 'Enter') b.click(); };
    if (!window.AuraNative) i.focus();
  });
}
