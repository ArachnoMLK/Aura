/* =====================================================================
   AURA — Jam, suite : vote pour passer, file triée, limite, dédicaces,
   sondages, grand écran et récap de fin. (Chargé avant app.js.)
   ===================================================================== */
'use strict';
let JRECAP = null, jpLastTrack = null, jpPollAt = 0, jpRejoin = 0, jpPin = null;   // jpPin : gagnant d'un vote, il reste premier
const jpKey = () => GUEST ? DEV.id : 'host';          // mon identifiant dans les votes « passer » et les sondages
const jamScore = id => Object.values(JAMS?.votes?.[id] || {}).reduce((a, v) => a + v, 0);
const jamSet = body => fetch('/api/jam/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => toast('Réglage non enregistré', 'close'));

/* ---------- appelé à chaque mise à jour de la Jam ---------- */
function jamPlusOn(j) {
  if (!j) { jamTV(false); jpLastTrack = null; return; }
  if (j.poll) jpPollAt = performance.now() + (j.poll.left || 0) * 1000;
  // un invité dont le téléphone s'est mis en veille revient tout seul dans la Jam
  const n = store.get('jamName', '');
  if (GUEST && !jamMe() && n && !$('#jam-name') && !new URLSearchParams(location.search).has('jam') && Date.now() - jpRejoin > 8000) { jpRejoin = Date.now(); jamPost('join', { name: n, emoji: store.get('jamEmoji', '🎧') }).catch(() => { }); }
  const t = j.state?.track;
  if (t && t.id !== jpLastTrack) {
    const m = j.tracks?.[t.id];
    if (jpLastTrack !== null && m?.note && !$('#jam-tv')) toast(`💌 ${m.noteBy || m.by} : ${m.note}`, 'heart', t);
    jpLastTrack = t.id; if (jpPin === t.id) jpPin = null;
  }
  jamSort();
  updateTV();
}

/* ---------- file triée par les votes (fait par l'appareil qui joue) ---------- */
function jamSort() {
  if (!JAMS?.sort || GUEST || JAMS.host !== DEV.id || remoteDev() || !P.track) return;
  // les sons aimés de la liste en cours passent aussi devant
  const promoted = upcoming().slice(P.user.length).filter(t => jamScore(t.id) > 0 && (t.sugg ? P.sugg.includes(t) : P.order.indexOf(P.list.indexOf(t)) > P.pos));
  const sorted = [...P.user, ...promoted].map((t, i) => ({ t, i, s: t.id === jpPin ? 1e9 : jamScore(t.id) })).sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.t);
  if (!promoted.length && sorted.every((t, i) => t === P.user[i])) return;
  for (const t of promoted) { if (t.sugg) P.sugg = P.sugg.filter(x => x !== t); else P.order.splice(P.order.indexOf(P.list.indexOf(t)), 1); }
  P.user = sorted;
  reportState(); refreshRightPanel();
}
/** Le gagnant d'un sondage (ou d'un tournoi) passe juste après le titre en cours. */
function jamFront(t) {
  jpPin = t.id;
  P.user = [slim(t), ...P.user.filter(x => x.id !== t.id)];
  const op = P.order.findIndex((i, k) => k > P.pos && P.list[i]?.id === t.id); if (op > 0) P.order.splice(op, 1);
  reportState(); refreshRightPanel();
  if (!P.track) next();
}

/* ---------- vote pour passer ---------- */
function skipHTML() {
  if (!JAMS?.state?.track || !JAMS.guests.length) return '';
  const s = JAMS.skip || { by: [], need: 2 }, on = s.by.includes(jpKey());
  return `<button class="jam-skip ${on ? 'on' : ''}" data-jskip title="Le son passe quand ${s.need} personnes le demandent">⏭ Passer <b>${s.by.length}/${s.need}</b></button>`;
}

/* ---------- dédicaces ---------- */
const jamNoteOf = t => JAMS?.tracks?.[t.id]?.note;
function jamCanNote(t) { const m = JAMS?.tracks?.[t.id]; return GUEST ? m?.gid === DEV.id : !m?.gid; }
function jamNoteHTML(t) {
  const n = jamNoteOf(t);
  return (n ? `<div class="jam-note">💌 ${esc(n)}</div>` : '');
}
function jamNoteModal(t) {
  const reopen = !!$('#jam-body');
  modal(`<h2>💌 Dédicace</h2><p class="jam-hint" style="text-align:left">Ton message s'affiche pour tout le monde quand « ${esc(t.title)} » passe.</p>
    <input type="text" id="jn-t" maxlength="140" placeholder="Pour Sarah, joyeux anniversaire !" value="${esc(jamNoteOf(t) || '')}" autocomplete="off" enterkeyhint="done">
    <div class="row"><button class="btn ghost" id="jn-no">Annuler</button><button class="btn solid" id="jn-ok">Enregistrer</button></div>`, m => {
    const inp = $('#jn-t', m), end = () => reopen ? jamModal() : closeModal();
    const ok = () => jamPost('note', { track: slim(t), text: inp.value }).then(() => { toast('Dédicace enregistrée 💌', 'check'); end(); }).catch(() => toast('Dédicace refusée', 'close'));
    $('#jn-ok', m).onclick = ok; $('#jn-no', m).onclick = end;
    inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
    inp.focus();
  });
}

/* ---------- réglages de l'hôte ---------- */
function jamOptsHTML() {
  return `<div class="jam-opts"><label class="jam-opt"><span><b>File triée par les votes</b><small>Les sons les plus aimés passent en premier</small></span><button class="switch sm ${JAMS.sort ? 'on' : ''}" id="jam-sort"></button></label>
    <div class="jam-opt"><span><b>Limite par personne</b><small>Sons en attente en même temps</small></span><select id="jam-limit">${[[0, 'Aucune'], [1, '1 son'], [2, '2 sons'], [3, '3 sons'], [5, '5 sons']].map(([v, l]) => `<option value="${v}" ${JAMS.limit === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>`;
}

/* ---------- sondages ---------- */
function pollFormHTML() {
  return `<div id="jam-poll-live"></div>
    <div id="jam-poll-new"><div class="jam-sec-h"><b>Nouveau sondage</b></div>
      <button class="btn solid sm jam-wide-btn" id="jp-next">🎵 Voter pour le prochain son</button>
      <form id="jp-f" class="jam-poll-f"><input type="text" id="jp-q" maxlength="120" placeholder="Ta question…" autocomplete="off">
        ${[1, 2, 3, 4].map(i => `<input type="text" class="jp-o" maxlength="80" placeholder="Réponse ${i}${i > 2 ? ' (facultatif)' : ''}" autocomplete="off">`).join('')}
        <button class="btn sm" type="submit">Lancer (30 s)</button></form></div>`;
}
function pollHTML(p, big = false) {
  const n = p.options.map((_, i) => Object.values(p.votes).filter(v => v === i).length), tot = Math.max(1, n.reduce((a, b) => a + b, 0)), mine = p.votes[jpKey()];
  return `<div class="jam-poll ${p.done ? 'done' : ''} ${big ? 'big' : ''}"><div class="jam-sec-h"><b>${esc(p.q)}</b><small>${p.done ? 'Terminé' : `<span data-pollt></span>`}</small></div>
    ${p.options.map((o, i) => `<button class="jpo ${mine === i ? 'on' : ''} ${p.winner === i ? 'win' : ''}" data-jpv="${i}" ${p.done ? 'disabled' : ''} style="--w:${Math.round(n[i] / tot * 100)}%"><span>${p.winner === i ? '🏆 ' : ''}${esc(o.t)}${o.s ? ` <small>${esc(o.s)}</small>` : ''}</span><b>${n[i]}</b></button>`).join('')}
    ${p.done && p.winner == null ? '<p class="jam-hint">Personne n\'a voté.</p>' : ''}</div>`;
}
function bindJamPlus(b) {
  $('#jam-sort', b)?.addEventListener('click', e => { e.preventDefault(); const on = !JAMS.sort; e.currentTarget.classList.toggle('on', on); jamSet({ sort: on }); });
  $('#jam-limit', b)?.addEventListener('change', e => jamSet({ limit: +e.target.value }));
  $('#jam-tv-btn', b)?.addEventListener('click', () => { closeModal(); jamTV(true); });
  const send = body => jamPost('poll', body).then(() => { $$('#jp-f input', b).forEach(i => i.value = ''); }).catch(r => toast(r?.status === 409 ? 'Un sondage est déjà en cours' : 'Il faut une question et au moins 2 réponses', 'close'));
  $('#jp-f', b).onsubmit = e => { e.preventDefault(); send({ q: $('#jp-q', b).value, options: $$('.jp-o', b).map(i => i.value.trim()).filter(Boolean) }); };
  $('#jp-next', b).onclick = () => {
    const up = (JAMS.state?.up || []).filter((t, i, a) => a.findIndex(x => x.id === t.id) === i);
    if (up.length < 2) return toast('Il faut au moins 2 sons dans la file', 'queue');
    send({ q: 'Quel son juste après ?', options: up.slice(0, 4).map(t => ({ track: slim(t) })) });
  };
}
function updateJamPlus(b) {
  const l = $('#jam-poll-live', b); if (!l) return;
  const p = JAMS.poll;
  l.innerHTML = p ? pollHTML(p) : '<p class="jam-hint">Pose une question à tout le monde, ou laisse les invités choisir le prochain son.</p>';
  $('#jam-poll-new', b).hidden = !!p && !p.done;
  const so = $('#jam-sort', b); if (so) so.classList.toggle('on', !!JAMS.sort);
  const gl = $('#jam-games', b); if (gl) gl.innerHTML = jamGamesHTML();
}
setInterval(() => { const s = Math.max(0, Math.ceil((jpPollAt - performance.now()) / 1000)); document.querySelectorAll('[data-pollt]').forEach(e => e.textContent = s + ' s'); }, 400);

document.addEventListener('click', e => {
  if (e.target.closest('[data-jskip]')) return void jamPost('skip').catch(() => toast('Vote non pris en compte', 'close'));
  const v = e.target.closest('[data-jpv]');
  if (v) return void jamPost('poll/vote', { i: +v.dataset.jpv }).catch(() => toast('Le sondage est terminé', 'close'));
  const n = e.target.closest('[data-jnote]');
  if (n) { const t = JTRK.get(n.dataset.jnote); if (t) jamNoteModal(t); }
});
function onJamPlusEvent(m) {
  if (m.kind === 'skip') toast('⏭ La Jam a voté : son suivant', 'next');
  if (m.kind === 'poll') toast(`🏆 ${m.q} → ${m.text}`, 'check');
  if (m.kind === 'poll-new' && !$('#jam-body') && !$('#jam-tv')) toast(`📊 ${m.by.name} : ${m.q}`, 'users', null, { label: 'Voter', fn: () => jamModal().then(() => $('[data-jtab=poll]')?.click()) });
}

/* ---------- grand écran (télé) ---------- */
function jamTV(on) {
  const old = $('#jam-tv');
  if (!on) { if (old) { old.remove(); if (document.fullscreenElement) document.exitFullscreen().catch(() => { }); } return; }
  if (old || !JAMS) return;
  const el = document.createElement('div'); el.id = 'jam-tv';
  el.innerHTML = `<div class="tv-bg"></div><button class="icon-btn tv-x" aria-label="Fermer">${icon('close')}</button>
    <div class="tv-main"><div class="tv-cover"></div><div class="tv-note"></div><h1 class="tv-t"></h1><p class="tv-a"></p><div class="tv-bar"><i></i></div></div>
    <aside class="tv-side"><div class="tv-join"><div class="qr">${JAM_SVG || ''}</div><div><b>Rejoins la Jam</b><p>Scanne, ajoute tes sons, vote et joue</p><div class="tv-people"></div></div></div>
      <div class="tv-poll"></div><div class="jam-sec-h"><b>À suivre</b></div><div class="tv-up"></div><div class="tv-board"></div><div class="tv-chat"></div></aside>`;
  document.body.appendChild(el);
  $('.tv-x', el).onclick = () => jamTV(false);
  document.documentElement.requestFullscreen?.().catch(() => { });
  if (!JAM_SVG) api('/api/jam').then(r => { if (r?.svg) { JAM_SVG = r.svg; const q = $('#jam-tv .qr'); if (q) q.innerHTML = r.svg; } }).catch(() => { });
  updateTV(true);
}
function updateTV(first = false) {
  const el = $('#jam-tv'); if (!el || !JAMS) return;
  const st = JAMS.state, t = st?.track, m = t && JAMS.tracks?.[t.id];
  if (first || el.dataset.t !== (t?.id || '')) {
    el.dataset.t = t?.id || '';
    $('.tv-cover', el).innerHTML = t ? coverHTML({ ...t, thumb: t.sq ? hiRes(t.thumb, 800) : t.thumb }) : `<div class="cover empty">${icon('music')}</div>`;
    $('.tv-bg', el).style.backgroundImage = t ? `url("${String(t.thumb || '').replace(/["\\\n]/g, '')}")` : '';
  }
  $('.tv-t', el).textContent = t?.title || 'La Jam attend son premier son';
  $('.tv-a', el).textContent = t ? (t.artist || '') + (jamBy(t) ? ` · ajouté par ${jamBy(t)}` : '') : '';
  $('.tv-note', el).textContent = m?.note ? `💌 ${m.note}${m.noteBy ? ' — ' + m.noteBy : ''}` : '';
  $('.tv-people', el).textContent = [JAMS.hostEmoji || '👑', ...JAMS.guests.map(g => g.emoji)].join(' ');
  $('.tv-up', el).innerHTML = (st?.up || []).slice(0, 5).map(x => `<div class="tv-row">${coverHTML(x)}<div><b>${esc(x.title)}</b><small>${esc(x.artist || '')}${jamBy(x) ? ` · ${esc(jamBy(x))}` : ''}</small></div><span>${jamScore(x.id) ? (jamScore(x.id) > 0 ? '👍 ' : '👎 ') + Math.abs(jamScore(x.id)) : ''}</span></div>`).join('') || '<p class="jam-hint">Ajoutez des sons !</p>';
  $('.tv-poll', el).innerHTML = JAMS.poll && !JAMS.poll.done ? pollHTML(JAMS.poll, true) : '';
  $('.tv-board', el).innerHTML = JAMS.board?.length ? '<div class="jam-sec-h"><b>Meilleurs DJ</b></div>' + JAMS.board.slice(0, 3).map((e, i) => `<div class="tv-dj">${['🥇', '🥈', '🥉'][i]} ${esc(e.emoji)} <b>${esc(e.name)}</b> <span>${e.score > 0 ? '+' : ''}${e.score}</span></div>`).join('') : '';
  $('.tv-chat', el).innerHTML = JCHAT.slice(-3).map(c => `<div class="tv-msg"><b>${esc(c.emoji)} ${esc(c.name)}</b> ${esc(c.text)}</div>`).join('');
}
setInterval(() => { const i = document.querySelector('#jam-tv .tv-bar i'); if (i) i.style.width = clamp(curTime() / (duration() || 1) * 100, 0, 100) + '%'; }, 500);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && $('#jam-tv')) jamTV(false); });

/* ---------- récap de fin ---------- */
function recapHTML(r) {
  const line = (e, t, v) => `<div class="jr-line"><span>${e}</span><div><small>${t}</small><b>${v}</b></div></div>`, pts = (x, s) => `${esc(x[0])} <em>${x[1]} ${s}${x[1] > 1 ? 's' : ''}</em>`;
  const dj = r.board.find(b => b.score > 0);
  return `<div class="jam-recap"><h2>La Jam est terminée 🎉</h2>
    <div class="jr-nums"><div><b>${r.minutes}</b><small>minute${r.minutes > 1 ? 's' : ''}</small></div><div><b>${r.played}</b><small>son${r.played > 1 ? 's' : ''}</small></div><div><b>${r.people}</b><small>personne${r.people > 1 ? 's' : ''}</small></div></div>
    ${dj ? line('🏆', 'Meilleur DJ', `${esc(dj.emoji)} ${esc(dj.name)} <em>+${dj.score}</em>`) : ''}
    ${r.gamer ? line('🎮', 'Roi des jeux', pts(r.gamer, 'victoire')) : ''}
    ${r.react ? line('🔥', 'L\'ambianceur', pts(r.react, 'réaction')) : ''}
    ${r.talk ? line('💬', 'Le plus bavard', pts(r.talk, 'message')) : ''}
    ${r.tops.length ? `<div class="jam-sec-h"><b>Sons préférés</b></div>${r.tops.map((t, i) => `<div class="jr-top"><span>${i + 1}</span><div><b>${esc(t.title)}</b><small>${esc(t.artist)}${t.by ? ` · ajouté par ${esc(t.by)}` : ''}</small></div><em>👍 ${t.score}</em></div>`).join('')}` : ''}
    <div class="row">${GUEST ? '<a class="btn solid" href="/jam/leave">OK</a>' : '<button class="btn solid" data-close>Fermer</button>'}</div></div>`;
}
function onJamRecap(r) {
  JRECAP = r;
  if (!GUEST && (r.people > 1 || r.played)) setTimeout(() => { modal(recapHTML(r)); JRECAP = null; }, 450);      // la fenêtre de la Jam se ferme d'abord
}
