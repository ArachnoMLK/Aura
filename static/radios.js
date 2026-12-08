/* =====================================================================
   AURA — radios : une radio à toi (tes sons + des découvertes), celles
   de tes artistes, celle du moment, des radios à thème et celle de ta
   ville. Elles ne s'arrêtent jamais : la suite est choisie en direct.
   (Chargé avant app.js.)
   ===================================================================== */
'use strict';
const RD_THEMES = [
  { id: 'love', name: 'Radio love', q: ['son love rnb français', 'chanson d\'amour rap français'], c: '#e11d48', ic: 'heart' },
  { id: 'chill', name: 'Radio chill', q: ['son chill posé rap français', 'chill rnb vibes'], c: '#6366f1', ic: 'moon' },
  { id: 'nrj', name: 'Radio énergie', q: ['son motivation sport rap', 'rap énergie banger'], c: '#f97316', ic: 'sparkle' },
];
const RD_MOMENT = ['Radio de la nuit', 'Radio du matin', 'Radio du midi', 'Radio de l\'après-midi', 'Radio du soir', 'Radio de fin de soirée'];
const rdYt = t => t?.id && /^[\w-]{11}$/.test(t.id) && !t.ep;

/** les radios proposées maintenant (sans réseau : juste les titres et les graines) */
function rdList() {
  if (GUEST) return [];
  const pool = [...libPool().values()].filter(rdYt), out = [];
  if (pool.length < 3) return [];
  let m = null, now = null; try { m = rxModel(); now = rxNowS(); } catch { }
  const byArt = new Map(); for (const t of pool) { const k = Reco.main(t.artist); if (k && !byArt.has(k)) byArt.set(k, []); if (k) byArt.get(k).push(t); }
  out.push({ id: 'me', name: 'Ta radio', sub: 'Tes sons préférés et des découvertes', c: 'var(--accent)', ic: 'radio' });
  const arts = (m ? m.tops(now, 8).map(x => x[0]) : [...byArt.keys()]).filter(k => byArt.get(k)?.length).slice(0, 4);
  for (const k of arts) { const t = byArt.get(k)[0]; out.push({ id: 'a:' + k, name: 'Radio ' + mainArtist(t.artist), sub: 'Et les artistes qui lui ressemblent', thumb: t.thumb, c: '#8b5cf6' }); }
  const sl = Reco.slot(new Date().getHours());
  out.push({ id: 'moment', name: RD_MOMENT[sl], sub: 'Ce que tu écoutes à cette heure-ci', c: ['#312e81', '#f59e0b', '#eab308', '#0ea5e9', '#7c3aed', '#1e1b4b'][sl], ic: sl === 1 || sl === 2 ? 'sparkle' : 'moon' });
  if ((S.plays && Object.keys(S.plays).length > 10) || S.liked.length > 10) out.push({ id: 'confort', name: 'Radio confort', sub: 'Tes sons doudous, ceux que tu remets toujours', c: '#14b8a6', ic: 'heart-f' });
  for (const th of RD_THEMES) out.push({ id: 't:' + th.id, name: th.name, sub: 'Choisie selon tes goûts', c: th.c, ic: th.ic });
  if (RX.city?.n) out.push({ id: 'city', name: 'Radio ' + RX.city.n.split(',')[0], sub: 'Les artistes de ta ville', c: '#22c55e', ic: 'globe' });
  return out;
}
const rdCover = r => r.thumb
  ? `<div class="cover rd-cover rd-art" style="--rc:${r.c}"><img src="${esc(r.thumb)}" alt="" loading="lazy"><i>${icon('radio')}</i></div>`
  : `<div class="cover rd-cover" style="--rc:${r.c}">${icon(r.ic || 'radio')}<b>${esc(r.name.replace(/^Radio (de la |du |de l'|de )?/i, ''))}</b></div>`;
function rdHomeHTML() {
  const l = rdList(); if (!l.length) return '';
  return `<section class="section"><div class="section-head"><h2>Tes radios</h2><span class="more" style="cursor:default">Elles ne s'arrêtent jamais</span></div>
    <div class="row-scroll stagger">${l.map((r, i) => `<div class="card rd-card" data-radio="${esc(r.id)}" style="--i:${i}" tabindex="0" role="button" aria-label="Lancer ${esc(r.name)}">
      <div class="cover-box">${rdCover(r)}<span class="play-btn accent">${icon('play', 'ic-play')}${icon('pause', 'ic-pause')}</span></div>
      <div class="t">${esc(r.name)}</div><div class="s">${esc(r.sub)}</div></div>`).join('')}</div></section>`;
}

/** les premiers sons d'une radio */
async function rdBuild(id) {
  const pool = [...libPool().values()].filter(rdYt), rel = {}, cand = new Map(), add = (l, w) => (l || []).forEach((t, i) => { if (!rdYt(t)) return; cand.set(t.id, cand.get(t.id) || t); rel[t.id] = (rel[t.id] || 0) + w * Math.max(.3, 1 - i / 40); });
  const radios = seeds => Promise.all(seeds.slice(0, 5).map(t => Promise.race([radio(t.id).catch(() => []), sleep(7000).then(() => [])])));
  const fresh = id === 'confort' ? .05 : id === 'me' ? .5 : .7;
  if (id === 'me') {
    const seeds = rxRank(pool, { n: 5, perArtist: 1, explore: .6 }).map(s => s.t);
    add(rxRank(pool, { n: 30, perArtist: 2 }).map(s => s.t), .5);
    (await radios(seeds)).forEach(l => add(l, .4));
  } else if (id.startsWith('a:')) {
    const k = id.slice(2), mine = pool.filter(t => Reco.main(t.artist) === k);
    add(mine, .6); (await radios(rxRank(mine, { n: 3 }).map(s => s.t))).forEach(l => add(l, .5));
  } else if (id === 'moment') {
    const m = rxModel(), now = rxNowS(), arts = new Set(m.typical('time', Reco.slot(new Date().getHours()), now, 5));
    const mine = pool.filter(t => arts.has(Reco.main(t.artist))), base = mine.length >= 3 ? mine : rxRank(pool, { n: 12 }).map(s => s.t);
    add(base, .5); (await radios(rxRank(base, { n: 4, perArtist: 1 }).map(s => s.t))).forEach(l => add(l, .35));
  } else if (id === 'confort') {
    const top = Object.entries(S.plays || {}).sort((a, b) => b[1] - a[1]).slice(0, 120).map(([x]) => pool.find(t => t.id === x)).filter(Boolean);
    add([...top, ...S.liked.filter(rdYt)], .7);
  } else if (id.startsWith('t:')) {
    const th = RD_THEMES.find(x => x.id === id.slice(2)); if (!th) return [];
    const found = (await Promise.all(th.q.map(q => search(q, 20).catch(() => [])))).flat().filter(rdYt);
    add(found, .5); (await radios(rxRank(found, { n: 3, perArtist: 1 }).map(s => s.t))).forEach(l => add(l, .3));
  } else if (id === 'city') {
    const c = RX.city?.n?.split(',')[0]; if (!c) return [];
    const found = (await Promise.all([`rappeur de ${c}`, `artiste de ${c} musique`].map(q => search(q, 20).catch(() => [])))).flat().filter(rdYt);
    add(found, .6); (await radios(rxRank(found, { n: 3, perArtist: 1 }).map(s => s.t))).forEach(l => add(l, .3));
  }
  return rxRank([...cand.values()], { n: 30, perArtist: 2, fresh, rel }).map(s => s.t);
}
let rdBusy = null;
async function rdPlay(id) {
  if (OFFLINE) return offlineToast('Les radios');
  const r = rdList().find(x => x.id === id); if (!r || rdBusy === id) return;
  rdBusy = id; const card = $(`[data-radio="${CSS.escape(id)}"]`); card?.classList.add('rd-load');
  card?.querySelector('.cover-box')?.insertAdjacentHTML('beforeend', AURA_LOAD.replace('aura-load"', 'aura-load rd-al"'));
  const stop = toast(`${r.name} se prépare…`, 'load', null, null, 0);
  const was = P.list;                                             // si tu lances autre chose pendant la préparation, la radio s'efface
  try {
    const l = await rdBuild(id);
    if (P.list !== was) return;
    if (!l.length) return toast('Cette radio n\'a rien trouvé pour l\'instant', 'close');
    playList(l, 0, 'Radio · ' + r.name.replace(/^Radio /, ''));
    P.radioFrom = 0;                                              // le moteur retrie la suite selon ce que tu gardes ou passes
  } catch { toast('Radio indisponible, vérifie ta connexion', 'close'); }
  finally { stop(); rdBusy = null; card?.classList.remove('rd-load'); card?.querySelector('.rd-al')?.remove(); }
}
document.addEventListener('click', e => { const c = e.target.closest('[data-radio]'); if (!c) return; e.preventDefault(); e.stopPropagation(); rdPlay(c.dataset.radio); }, true);
document.addEventListener('keydown', e => { const c = e.target.closest?.('[data-radio]'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); rdPlay(c.dataset.radio); } });
