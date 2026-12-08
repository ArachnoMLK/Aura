/* =====================================================================
   AURA — Blend : une playlist qui mélange tes goûts et ceux d'un autre profil (frère, coloc…).
   Les deux profils doivent l'accepter (Réglages > Profil, ou la fenêtre du Blend).
   Le PC calcule le résumé des goûts de chacun ; le mélange se fait ici.
   (Chargé avant app.js : n'utilise ses fonctions qu'à l'ouverture.)
   ===================================================================== */
'use strict';
const blendKey = a => (a || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

/** Mélange deux résumés de goûts : % en commun, artistes partagés, et 50 sons. */
function blendMix(me, them, n = 50) {
  const norm = l => { const tot = l.reduce((s, x) => s + x[1], 0) || 1, m = new Map(); l.forEach(([a, w]) => m.set(blendKey(a), { name: a, w: w / tot })); return m; };
  const A = norm(me.artists), B = norm(them.artists);
  let overlap = 0; const shared = [];
  for (const [k, x] of A) if (B.has(k)) { const m = Math.min(x.w, B.get(k).w); overlap += m; shared.push([x.name, m]); }
  shared.sort((a, b) => b[1] - a[1]);
  const pct = Math.max(8, Math.min(99, Math.round(100 * Math.sqrt(overlap) * 1.15)));
  const ids = new Set(them.tracks.map(t => t.id)), both = me.tracks.filter(t => ids.has(t.id));
  const out = [], seen = new Set(), perArt = new Map(), main = t => blendKey(mainArtist(t.artist));
  const add = (t, by) => {
    if (!t?.id || seen.has(t.id)) return false;
    const a = main(t), k = perArt.get(a) || 0; if (k >= 3) return false;
    seen.add(t.id); perArt.set(a, k + 1); out.push({ ...slim(t), blendBy: by }); return true;
  };
  both.slice(0, 10).forEach(t => add(t, 'both'));
  // puis chacun son tour, en privilégiant les sons des artistes que vous aimez tous les deux
  const sharedK = new Set(shared.map(s => blendKey(s[0])));
  const rank = l => [...l].sort((x, y) => (sharedK.has(main(y)) ? 1 : 0) - (sharedK.has(main(x)) ? 1 : 0) || y.w - x.w);
  const qa = rank(me.tracks), qb = rank(them.tracks);
  let ia = 0, ib = 0, turn = 0;
  while (out.length < n && (ia < qa.length || ib < qb.length)) {
    if (turn % 2 === 0) { while (ia < qa.length && !add(qa[ia++], 'me')); }
    else { while (ib < qb.length && !add(qb[ib++], 'them')); }
    turn++;
  }
  // un peu de hasard, mais pas trop : les sons communs restent devant
  const head = out.filter(t => t.blendBy === 'both'), rest = out.filter(t => t.blendBy !== 'both');
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.max(0, i - 4 + Math.floor(Math.random() * 5)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  return { pct, shared: shared.slice(0, 8).map(s => s[0]), tracks: [...head, ...rest] };
}

async function blendOptin(on) {
  const r = await fetch('/api/blend/optin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) }).then(x => x.json()).catch(() => null);
  if (r?.ok && ME?.profile) { ME.profile.blend = r.blend; const p = ME.profiles?.find(x => x.id === ME.profile.id); if (p) p.blend = r.blend; }
  return r?.ok;
}

function openBlend() {
  if (!ME?.profile) return toast('Le Blend se fait entre les profils de ton PC : relie d’abord cet appareil à ton PC', 'users');
  const others = (ME.profiles || []).filter(p => p.id !== ME.profile.id);
  const av = (p, cls = 'mid') => `<span class="who-av ${cls}" style="--pc:${esc(p.color || '#8b5cf6')}">${esc(p.emoji || '🎧')}</span>`;
  modal(`<div class="bl"><h2>Blend</h2>
    <p class="muted">Une playlist qui mélange tes goûts et ceux d’une autre personne, avec le % de goûts que vous avez en commun. Elle change selon ce que vous écoutez.</p>
    <div class="set-row bl-opt"><div class="lab"><b>Accepter les Blends</b><small>Les autres profils de ce PC peuvent mélanger leurs goûts avec les tiens. Ils ne voient que tes sons et artistes les plus écoutés, rien d’autre.</small></div><button class="switch ${ME.profile.blend ? 'on' : ''}" id="bl-opt"></button></div>
    ${others.length ? `<div class="bl-who">${others.map(p => `<button class="bl-p" data-bl="${esc(p.id)}">${av(p)}<b>${esc(p.name)}</b><small>${p.blend ? 'Prêt pour un Blend' : 'N’a pas encore accepté'}</small></button>`).join('')}</div>`
      : `<p class="bl-none">Tu es le seul profil sur ce PC. Crée un profil pour ton frère ou un ami (menu de ton profil, en haut), et faites votre Blend.</p>`}
    <div class="row"><button class="btn ghost" data-close>Fermer</button></div></div>`, m => {
    $('#bl-opt', m).onclick = async e => { const b = e.currentTarget, on = !b.classList.contains('on'); if (await blendOptin(on)) b.classList.toggle('on', on); else toast('Réglage impossible pour l’instant', 'close'); };
    $$('[data-bl]', m).forEach(b => b.onclick = () => blendWith(b.dataset.bl));
  });
}

async function blendWith(pid) {
  const r = await fetch(`/api/blend/${encodeURIComponent(pid)}`).then(async x => ({ st: x.status, j: await x.json().catch(() => ({})) })).catch(() => null);
  if (!r) return toast('PC injoignable : le Blend a besoin de ton PC allumé', 'close');
  if (r.st === 403 && r.j.error === 'moi') return toast('Active d’abord « Accepter les Blends » juste au-dessus', 'users');
  if (r.st === 403) return toast(`${r.j.name || 'Cette personne'} doit accepter les Blends sur son profil (Bibliothèque > Blend)`, 'users');
  if (r.st !== 200) return toast('Blend impossible pour l’instant', 'close');
  const { me, them } = r.j;
  if (me.tracks.length < 5 || them.tracks.length < 5) return toast('Pas encore assez d’écoutes d’un côté pour faire un Blend', 'sparkle');
  const b = blendMix(me, them), name = `Blend · ${me.profile.name} + ${them.profile.name}`;
  const av = p => `<span class="who-av mid" style="--pc:${esc(p.color)}">${esc(p.emoji)}</span>`;
  const word = b.pct >= 75 ? 'Âmes sœurs musicales' : b.pct >= 50 ? 'Sur la même longueur d’onde' : b.pct >= 25 ? 'Des goûts qui se croisent' : 'Deux mondes à découvrir';
  modal(`<div class="bl bl-res" style="--a:${esc(me.profile.color)};--b:${esc(them.profile.color)}"><div class="bl-pair">${av(me.profile)}${av(them.profile)}</div>
    <div class="bl-pct">${b.pct} %</div><h2>${word}</h2>
    <p class="muted">${b.shared.length ? `Vous aimez tous les deux ${b.shared.slice(0, 4).map(esc).join(', ')}${b.shared.length > 4 ? '…' : '.'}` : 'Pas encore d’artiste en commun : parfait pour découvrir.'}</p>
    <ol class="bl-list">${b.tracks.slice(0, 5).map(t => `<li>${t.thumb ? `<img src="${esc(t.thumb)}" alt="">` : '<i></i>'}<div><b>${esc(t.title || '')}</b><small>${esc(t.artist || '')}</small></div><span class="bl-by ${t.blendBy}">${t.blendBy === 'both' ? 'vous deux' : t.blendBy === 'me' ? esc(me.profile.name) : esc(them.profile.name)}</span></li>`).join('')}</ol>
    <div class="row"><button class="btn ghost" data-close>Fermer</button><button class="btn" id="bl-save">${icon('plus')}Enregistrer</button><button class="btn solid" id="bl-play">${icon('play')}Écouter</button></div></div>`, m => {
    $('#bl-play', m).onclick = () => { playList(b.tracks, 0, name); closeModal(); };
    $('#bl-save', m).onclick = () => {
      const old = S.playlists.find(p => p.name === name);
      if (old) { old.tracks = b.tracks.map(slim); save('playlists'); renderSidebar(); } else createPlaylist(name, b.tracks);
      toast(old ? 'Blend mis à jour ✓' : 'Blend enregistré dans ta bibliothèque ✓', 'check'); closeModal();
    };
  });
}
