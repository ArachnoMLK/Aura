/* =====================================================================
   AURA — succès, niveau et statistiques de joueur. (Chargé avant app.js.)
   Tout est rangé dans S.stats, lié au profil et partagé entre ses appareils.
   Chaque appareil ne fait monter que ses propres compteurs : deux appareils
   utilisés en même temps ne peuvent donc jamais effacer les points de l'autre.
     S.stats = { c: { appareil: { compteur: n } }, d: { jour: 1 }, u: { succès: palier }, n: { joueur: {n, e} }, p: { title, frame, at } }
   ===================================================================== */
'use strict';
const H = 3600, TIERS = ['Bronze', 'Argent', 'Or', 'Platine', 'Diamant'], TXP = [50, 100, 200, 400, 800];
const AWARDS = [
  { id: 'time', e: '⏱️', n: 'Temps d\'écoute', d: v => `${v} h de musique`, s: [1, 10, 50, 200, 500], v: () => stat('sec') / H, t: /*fr*/'Mélomane' },
  { id: 'plays', e: '🎵', n: 'Titres écoutés', d: v => `${v} titres lancés`, s: [50, 500, 2000, 5000, 15000], v: () => stat('plays'), t: /*fr*/'Juke-box' },
  { id: 'days', e: '📅', n: 'Fidélité', d: v => `${v} jours avec Nightloop`, s: [3, 15, 60, 180, 365], v: () => Object.keys(S.stats.d || {}).length, t: /*fr*/'Pilier' },
  { id: 'streak', e: '🔥', n: 'Série', d: v => `${v} jours d'affilée`, s: [3, 7, 21, 60, 150], v: () => streaks().best, t: /*fr*/'Inarrêtable' },
  { id: 'artists', e: '🧭', n: 'Curiosité', d: v => `${v} artistes différents`, s: [20, 80, 250, 600, 1500], v: () => Math.max(stat('xart'), new Set(S.hist.map(x => x[3])).size), t: /*fr*/'Explorateur' },
  { id: 'night', e: '🌙', n: 'Oiseau de nuit', d: v => `${v} h d'écoute entre minuit et 5 h`, s: [1, 5, 20, 60, 150], v: () => stat('night') / H, t: /*fr*/'Noctambule' },
  { id: 'likes', e: '❤️', n: 'Coups de cœur', d: v => `${v} titres likés`, s: [25, 100, 400, 1000, 2500], v: () => S.liked.length, t: /*fr*/'Grand cœur' },
  { id: 'lists', e: '📚', n: 'Collectionneur', d: v => `${v} playlists`, s: [1, 5, 12, 25, 50], v: () => S.playlists.length, t: /*fr*/'Archiviste' },
  { id: 'host', e: '🎪', n: 'Maître de soirée', d: v => `${v} Jams lancées`, s: [1, 5, 15, 40, 100], v: () => stat('jamHost'), t: /*fr*/'Maître de soirée' },
  { id: 'join', e: '🎟️', n: 'Toujours partant', d: v => `${v} Jams rejointes`, s: [1, 5, 15, 40, 100], v: () => stat('jamJoin'), t: /*fr*/'Invité VIP' },
  { id: 'solo', e: '🎯', n: 'Entraînement', d: v => `${v} parties en solo`, s: [1, 10, 40, 120, 400], v: () => stat('gSolo'), t: /*fr*/'Perfectionniste' },
  { id: 'gp', on: 1, e: '🎮', n: 'Compétiteur', d: v => `${v} parties jouées contre d'autres`, s: [1, 10, 40, 120, 400], v: () => stat('gp'), t: /*fr*/'Compétiteur' },
  { id: 'gw', on: 1, e: '🏆', n: 'Vainqueur', d: v => `${v} victoires`, s: [1, 5, 20, 60, 200], v: () => stat('gw'), t: /*fr*/'Champion' },
  { id: 'gl', on: 1, e: '🤝', n: 'Beau joueur', d: v => `${v} défaites, et toujours là`, s: [1, 5, 20, 60, 200], v: () => stat('gl'), t: /*fr*/'Beau joueur' },
  { id: 'ws', on: 1, e: '⚡', n: 'Sans pitié', d: v => `${v} victoires de suite`, s: [2, 3, 5, 8, 12], v: () => stat('xws'), t: /*fr*/'Sans pitié' },
  { id: 'ok', on: 1, e: '🧠', n: 'Oreille absolue', d: v => `${v} bonnes réponses en ligne`, s: [10, 60, 250, 800, 2500], v: () => stat('ok'), t: /*fr*/'Oreille absolue' },
  { id: 'big', on: 1, e: '👥', n: 'Grosse tablée', d: v => `Partie à ${v} joueurs`, s: [2, 3, 5, 8, 12], v: () => stat('xbig'), t: /*fr*/'Rassembleur' },
  { id: 'riv', on: 1, e: '🥊', n: 'Rivaux', d: v => `Battre ${v} joueur${v > 1 ? 's' : ''} différent${v > 1 ? 's' : ''}`, s: [1, 3, 6, 12, 25], v: () => rivals().filter(r => r.w).length, t: /*fr*/'Terreur du salon' },
];
const FRAMES = [['', 'Aucun', 0], ['neon', 'Néon', 2], ['gold', 'Or', 5], ['aurora', 'Aurore', 8], ['fire', 'Flammes', 12], ['diamond', 'Diamant', 16],
  ['galaxy', 'Galaxie', 20], ['rainbow', 'Arc-en-ciel', 25], ['holo', 'Hologramme', 30], ['legend', 'Légende', 40],
  ['crown', 'Roi des jeux', 0, () => stat('gw') >= 20, '20 victoires en ligne'], ['pioneer', 'Pionnier', 0, () => pioneer(), 'Là avant la 1.60']];
/* titres gagnés en montant de niveau (en plus de ceux des succès) */
const LVL_TITLES = /*fr*/[[5, 'Habitué'], [10, 'Passionné'], [15, 'Vétéran'], [20, 'Virtuose'], [30, 'Légende vivante'], [40, 'Mythe']];
/* ---------- Pionnier : les profils qui utilisaient Nightloop avant la 1.60 ----------
   Marqué tant que l'appli est en 1.59 ou moins (compteur « x » : gardé au maximum et partagé entre les appareils
   du profil). Après la 1.60, un profil qui a des écoutes d'avant son premier lancement en 1.60+ le reçoit aussi. */
const PIONEER_V = 60;
const pioneer = () => stat('xpio') >= 1;
function pioneerCheck() {
  if (GUEST || pioneer()) return;
  if (NEWS[0].v < PIONEER_V) { statBump('xpio', 1); return; }
  const since = store.get('v60at', 0) || (store.set('v60at', Date.now()), Date.now());
  const old = Math.min(...Object.keys(S.stats.d || {}).map(d => Date.parse(d)).filter(Boolean), ...S.hist.map(x => x[1] * 60000).filter(Boolean));
  if (old < since - 864e5) statBump('xpio', 1);
}
/** Ce qui se débloque à un niveau donné (cadres, titres, options de personnalisation). */
function rewardsAt(lv) {
  const out = FRAMES.filter(f => !f[3] && f[2] === lv).map(f => ({ k: 'Cadre', n: f[1] }));
  for (const [l, t] of LVL_TITLES) if (l === lv) out.push({ k: 'Titre', n: tr(t) });
  for (const k in CU) for (const [, n, need] of CU[k][2]) if (need === lv) out.push({ k: CU[k][0], n });
  return out;
}
let statDirty = false;

/* ---------- compteurs ---------- */
function statBump(k, n = 1) {
  if (GUEST) return;
  const c = S.stats.c = S.stats.c || {}, m = c[DEV.id] = c[DEV.id] || {};
  m[k] = k[0] === 'x' ? Math.max(m[k] || 0, n) : (m[k] || 0) + n;                  // x… : on garde le meilleur
  statDirty = true;
}
function stat(k) { const v = Object.values(S.stats.c || {}).map(m => +m[k] || 0); return k[0] === 'x' ? Math.max(0, ...v) : v.reduce((a, b) => a + b, 0); }
function statSave() { if (GUEST) return; statDirty = false; save('stats'); }
function statMerge(b) {
  const a = S.stats || {}, o = { c: {}, d: { ...a.d, ...b.d }, u: { ...a.u }, n: { ...a.n, ...b.n }, p: (b.p?.at || 0) > (a.p?.at || 0) ? b.p : a.p };
  for (const s of [a.c || {}, b.c || {}]) for (const dev in s) { const m = o.c[dev] = o.c[dev] || {}; for (const k in s[dev]) m[k] = Math.max(m[k] || 0, +s[dev][k] || 0); }
  for (const k in b.u || {}) o.u[k] = Math.max(o.u[k] || 0, b.u[k]);
  const more = JSON.stringify(statSort(o)) !== JSON.stringify(statSort(b));
  S.stats = o; store.set('stats', o);
  if (more) statDirty = true;                                                       // l'autre appareil n'avait pas tout : on lui renverra
}
const statSort = x => x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map(k => [k, statSort(x[k])])) : x;
const dayOf = (t = Date.now()) => new Date(t).toLocaleDateString('sv');
function streaks() {
  const l = Object.keys(S.stats.d || {}).sort(); let best = 0, run = 0, prev = 0;
  for (const d of l) { const t = Math.round(Date.parse(d) / 864e5); run = t === prev + 1 ? run + 1 : 1; prev = t; best = Math.max(best, run); }
  return { best, now: prev >= Math.round(Date.parse(dayOf()) / 864e5) - 1 ? run : 0 };
}
/** 1re fois : l'historique déjà enregistré compte aussi. */
function statSeed() {
  if (S.stats.c?.h0 || !S.hist.length) return;
  const h = { sec: 0, night: 0, plays: 0 }, d = S.stats.d = S.stats.d || {}, mine = Object.values(S.stats.c || {}).reduce((a, m) => a + (m.plays || 0), 0);
  for (const x of S.hist.slice(0, Math.max(0, S.hist.length - mine))) { const t = x[1] * 60000; h.plays++; h.sec += +x[2] || 0; if (new Date(t).getHours() < 5) h.night += +x[2] || 0; if (t) d[dayOf(t)] = 1; }
  (S.stats.c = S.stats.c || {}).h0 = h; statDirty = true;
}
setInterval(() => {                                                                 // seul l'appareil d'où sort le son compte
  if (GUEST || P.paused && !JR || !E.a?.src || E.a.paused) return;
  statBump('sec', 5);
  if (new Date().getHours() < 5) statBump('night', 5);
  (S.stats.d = S.stats.d || {})[dayOf()] = 1;
}, 5000);
setInterval(() => { awardsCheck(); if (statDirty) statSave(); }, 60000);
document.addEventListener('visibilitychange', () => { if (document.hidden && statDirty) statSave(); });
setTimeout(() => {
  if (GUEST) return;
  const was = pioneer(); statSeed(); pioneerCheck(); awardsCheck(); if (statDirty) statSave();
  if (!was && pioneer() && !store.get('pioSeen', false)) {                          // une seule fois : on prévient
    store.set('pioSeen', true);
    toast('Merci d’être là depuis le début 💜 Cadre et titre « Pionnier » débloqués', 'trophy', null, { label: 'Voir', fn: () => { closeModal(); closeNP(); go({ v: 'awards' }); } });
  }
}, 9000);

/* ---------- niveau, paliers ---------- */
const tierOf = a => { const v = a.v(); return a.s.filter(x => v >= x).length; };
function myXP() {
  const u = S.stats.u || {}; let xp = 0;
  for (const a of AWARDS) for (let i = 0; i < (u[a.id] || 0); i++) xp += TXP[i];
  return Math.floor(xp + stat('gw') * 30 + stat('gp') * 10 + stat('gSolo') * 5 + stat('ok') + stat('sec') / 600);
}
const lvlOf = xp => Math.floor(Math.sqrt(xp / 50)) + 1;
const myLvl = () => lvlOf(myXP());
const frameOk = f => f[3] ? f[3]() : myLvl() >= f[2];
const myTitles = () => [...(pioneer() ? /*fr*/['Pionnier'] : []), ...LVL_TITLES.filter(([l]) => myLvl() >= l).map(([, t]) => t), ...AWARDS.filter(a => (S.stats.u?.[a.id] || 0) >= 2).map(a => a.t)];
const myPid = () => ME?.profile?.id && ME.profile.id !== 'local' ? ME.profile.id : DEV.id;
function myCard() {
  if (GUEST) return null;
  const xp = myXP(), p = S.stats.p || {};
  return { xp, lvl: lvlOf(xp), wins: stat('gw'), games: stat('gp'), ach: Object.values(S.stats.u || {}).reduce((a, b) => a + b, 0), sec: Math.round(stat('sec')), title: p.title || '', frame: p.frame || '', pid: myPid() };
}
const lvlChip = c => c?.lvl ? ` <span class="lvl">Niv. ${+c.lvl || 1}</span>` : '';
function awardsCheck() {
  if (GUEST) return;
  const u = S.stats.u = S.stats.u || {}, lv = lvlOf(myXP()), got = [];
  statBump('xart', new Set(S.hist.map(x => x[3])).size);
  for (const a of AWARDS) { const t = tierOf(a); if (t > (u[a.id] || 0)) { u[a.id] = t; got.push([a, t]); statDirty = true; } }
  if (!got.length) return;
  const see = { label: 'Voir', fn: () => { closeModal(); closeNP(); go({ v: 'awards' }); } }, nl = lvlOf(myXP());
  toast(got.length > 2 ? `${got.length} succès débloqués 🏆` : got.map(([a, t]) => `${a.e} ${a.n} : ${TIERS[t - 1]}`).join(' · '), 'trophy', null, see);
  if (nl > lv) {                                                                  // niveau gagné : on dit ce qu'il débloque
    const rw = []; for (let l = lv + 1; l <= nl; l++) rw.push(...rewardsAt(l));
    setTimeout(() => toast(`Niveau ${nl} atteint ⭐${rw.length ? ' · Débloqué : ' + rw.map(r => `${r.k.toLowerCase()} « ${r.n} »`).join(', ') : ''}`, 'sparkle', null, see), 900);
  }
  if (JR) jamPost('join', jamProfile()).catch(() => { }); else if (JAMS && !GUEST) jamSet({ card: myCard() });
  if (route.v === 'awards') rerender();
}

/* ---------- résultat d'une partie ---------- */
const gSeen = new Set(store0('gSeen'));
function store0(k) { try { return JSON.parse(localStorage.getItem('aura:' + k) || '[]'); } catch { return []; } }
function awardsGame(s) {
  if (!s || GUEST || !s.uid) return;
  if (s.phase === 'load') { GX.award = ''; return; }
  if (s.phase !== 'r' && s.phase !== 'end') return;
  const key = s.uid + ':' + (s.phase === 'r' ? s.n : 'end');
  if (gSeen.has(key)) return;
  gSeen.add(key); localStorage.setItem('aura:gSeen', JSON.stringify([...gSeen].slice(-80)));
  if (s.phase === 'r') {
    if (GX.pick != null) GX.in = s.uid;
    if (!s.vote && GX.pick != null && GX.pick === s.reveal && s.scores.length > 1) statBump('ok');
    return;
  }
  const me = s.scores.find(p => p.id === JID()); if (s.vote || !me || GX.in !== s.uid) return;      // il faut avoir joué
  const x0 = myXP(), others = s.scores.filter(p => p !== me);
  let txt = '';
  if (!others.length) statBump('gSolo');
  else {
    const top = Math.max(...others.map(p => p.score)), win = me.score > top, lose = me.score < top;
    statBump('gp'); if (win) statBump('gw'); if (lose) statBump('gl');
    const ws = win ? store.get('winRun', 0) + 1 : lose ? 0 : store.get('winRun', 0); store.set('winRun', ws);
    statBump('xws', ws); statBump('xbig', s.scores.length);
    for (const p of others) {                                                       // face à face, avec les joueurs connectés à leur compte
      const c = JAMS?.guests.find(g => g.id === p.id)?.card || (JAMS?.guests.some(g => g.id === p.id) ? null : JR ? JAMS?.hostCard : null);
      if (!c?.pid || c.pid === myPid() || p.score === me.score) continue;
      statBump((me.score > p.score ? 'w:' : 'l:') + c.pid);
      (S.stats.n = S.stats.n || {})[c.pid] = { n: p.name, e: p.emoji };
    }
    txt = win ? `Victoire ${stat('gw')}${ws > 1 ? ` · ${ws} de suite 🔥` : ''}` : lose ? `${stat('gw')} victoire${stat('gw') > 1 ? 's' : ''} · ${stat('gl')} défaite${stat('gl') > 1 ? 's' : ''}` : 'Égalité';
  }
  awardsCheck(); statSave();
  const x1 = myXP();
  GX.award = `<p class="gaward"><b>+${x1 - x0} XP</b> Niveau ${lvlOf(x1)}${txt ? ' · ' + txt : ''}</p>`;
}
function rivals() {
  const r = {};
  for (const m of Object.values(S.stats.c || {})) for (const k in m) if (k[1] === ':') { const id = k.slice(2), o = r[id] = r[id] || { id, w: 0, l: 0, ...(S.stats.n?.[id] || { n: 'Joueur', e: '🎧' }) }; o[k[0]] += m[k]; }
  return Object.values(r).sort((a, b) => b.w + b.l - a.w - a.l);
}

/* ---------- fiche d'un participant de la Jam ---------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-card]'); if (!el || !JAMS || e.target.closest('.switch')) return;
  const host = el.dataset.card === 'host', g = host ? { name: JAMS.hostName, emoji: JAMS.hostEmoji || '👑', card: JAMS.hostCard } : JAMS.guests.find(x => x.id === el.dataset.card);
  const c = g?.card; if (!c) return;
  const r = rivals().find(x => x.id === c.pid);
  modal(`<div class="aw-card"><span class="aw-av ${c.frame ? 'fr-' + esc(c.frame) : ''}">${esc(g.emoji)}</span><h2>${esc(g.name)}</h2><p>${c.title ? esc(tr(c.title)) + ' · ' : ''}Niveau ${+c.lvl || 1}</p></div>
    <div class="aw-nums">${[[+c.wins || 0, 'victoires'], [+c.games || 0, 'parties'], [+c.ach || 0, 'paliers'], [Math.round((+c.sec || 0) / H) + ' h', 'd\'écoute']].map(([a, b]) => `<div><b>${a}</b><small>${b}</small></div>`).join('')}</div>
    ${r ? `<p class="jam-hint">Entre vous : <b>${r.w}</b> victoire${r.w > 1 ? 's' : ''} pour toi, <b>${r.l}</b> pour ${esc(g.name)}.</p>` : ''}
    <div class="row"><button class="btn ghost" data-close>Fermer</button><button class="btn solid" id="aw-back">Retour à la Jam</button></div>`, m => { $('#aw-back', m).onclick = jamModal; });
});

/* ---------- page « Succès » ---------- */
let awTab = 0;
function viewAwards(v) {
  if (GUEST) return viewHome(v, () => true);
  const xp = myXP(), lv = lvlOf(xp), a0 = 50 * (lv - 1) ** 2, a1 = 50 * lv ** 2, p = S.stats.p || {}, st = streaks(), gp = stat('gp'), gw = stat('gw'), rv = rivals(), pr = ME?.profile;
  const num = n => n >= 100 ? Math.round(n).toLocaleString('fr') : Math.floor(n * 10) / 10 + '';
  const nums = awTab ? [[gp, 'parties'], [gw, 'victoires'], [stat('gl'), 'défaites'], [gp ? Math.round(gw / gp * 100) + ' %' : '—', 'de réussite'], [stat('xws'), 'meilleure série']]
    : [[num(stat('sec') / H) + ' h', 'd\'écoute'], [stat('plays').toLocaleString('fr'), 'titres'], [st.now, st.now > 1 ? 'jours d\'affilée' : 'jour d\'affilée'], [stat('jamHost') + stat('jamJoin'), 'Jams'], [stat('gSolo'), 'parties solo']];
  const titles = myTitles();
  v.innerHTML = `<div class="awards view-anim"><div class="aw-top"><span class="aw-av ${p.frame ? 'fr-' + esc(p.frame) : ''}">${esc(pr?.emoji || '🎧')}</span>
      <div class="aw-id"><h1>${esc(USER || 'Moi')}</h1><p>${p.title ? esc(tr(p.title)) + ' · ' : ''}Niveau ${lv}</p><div class="aw-bar"><i style="width:${Math.min(100, (xp - a0) / (a1 - a0) * 100)}%"></i></div><small>${xp.toLocaleString('fr')} / ${a1.toLocaleString('fr')} XP</small></div></div>
    <div class="seg aw-seg"><button data-aw="0" class="${awTab ? '' : 'on'}">Personnels</button><button data-aw="1" class="${awTab ? 'on' : ''}">En ligne</button></div>
    <div class="aw-nums">${nums.map(([a, b]) => `<div><b>${a}</b><small>${b}</small></div>`).join('')}</div>
    <div class="aw-grid">${AWARDS.filter(a => !!a.on === !!awTab).map(a => {
      const t = Math.max(tierOf(a), S.stats.u?.[a.id] || 0), val = a.v(), nx = a.s[t], pv = t ? a.s[t - 1] : 0;
      return `<div class="aw t${t}"><span class="aw-e">${a.e}</span><div><b>${a.n}</b><small>${esc(a.d(nx || a.s[4]))}</small><div class="aw-bar"><i style="width:${nx ? clamp(val / nx * 100, 0, 100) : 100}%"></i></div><small class="aw-p">${t ? TIERS[t - 1] : 'À débloquer'}${nx ? ` · ${num(Math.min(val, nx))} / ${nx.toLocaleString('fr')}` : ' · terminé'}</small></div></div>`;
    }).join('')}</div>
    ${awTab ? `<h2>Face à face</h2>${rv.length ? `<div class="aw-riv">${rv.slice(0, 12).map(r => `<div><span class="jam-av sm">${esc(r.e)}</span><b>${esc(r.n)}</b><em>${r.w} victoire${r.w > 1 ? 's' : ''} · ${r.l} défaite${r.l > 1 ? 's' : ''}</em></div>`).join('')}</div>` : `<p class="jam-hint">Joue dans une Jam avec quelqu'un connecté à son compte : vos résultats s'afficheront ici.</p><button class="btn" data-jjoin>${icon('users')}Rejoindre une Jam</button>`}`
      : `<h2>Récompenses</h2><p class="jam-hint">Visibles par les autres dans les Jams et les jeux.</p>
        ${(() => { const nx = []; for (let l = lv + 1; l <= lv + 40 && nx.length < 4; l++) for (const r of rewardsAt(l)) if (nx.length < 4) nx.push({ ...r, l }); return nx.length ? `<div class="aw-next"><b>Prochaines récompenses</b>${nx.map(r => `<div><span class="lvl">Niv. ${r.l}</span>${esc(r.k)} « ${esc(r.n)} »</div>`).join('')}</div>` : ''; })()}
        <div class="aw-fr">${FRAMES.map(f => { const ok = frameOk(f); return `<button data-fr="${f[0]}" class="${(p.frame || '') === f[0] ? 'on' : ''}" ${ok ? '' : 'disabled'}><span class="aw-av sm ${f[0] ? 'fr-' + f[0] : ''}">${esc(pr?.emoji || '🎧')}</span><b>${f[1]}</b><small>${ok ? '' : '🔒 ' + (f[4] || 'Niveau ' + f[2])}</small></button>`; }).join('')}</div>
        <div class="aw-ti"><button class="chip ${p.title ? '' : 'on'}" data-ti="">Sans titre</button>${titles.map(t => `<button class="chip ${p.title === t ? 'on' : ''}" data-ti="${esc(t)}">${esc(tr(t))}</button>`).join('')}</div>${titles.length ? '' : '<p class="jam-hint">Atteins le palier Argent d\'un succès pour débloquer son titre.</p>'}`}</div>`;
  const set = o => { S.stats.p = { ...p, ...o, at: Date.now() }; statSave(); awardsFrame(); if (JR) jamPost('join', jamProfile()).catch(() => { }); else if (JAMS) jamSet({ card: myCard() }); rerender(); };
  $$('[data-aw]', v).forEach(b => b.onclick = () => { awTab = +b.dataset.aw; rerender(); });
  $$('[data-fr]', v).forEach(b => b.onclick = () => set({ frame: b.dataset.fr }));
  $$('[data-ti]', v).forEach(b => b.onclick = () => set({ title: b.dataset.ti }));
  awardsFrame();
}
function awardsFrame() { const a = $('.avatar'), f = S.stats.p?.frame; if (a) { a.className = a.className.replace(/\s*fr-\w+/g, ''); if (f && /^\w+$/.test(f)) a.classList.add('fr-' + f); } }
