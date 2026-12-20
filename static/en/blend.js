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
  if (!ME?.profile) return toast("A Blend is made between the profiles of your PC: link this device to your PC first", 'users');
  const others = (ME.profiles || []).filter(p => p.id !== ME.profile.id);
  const av = (p, cls = 'mid') => `<span class="who-av ${cls}" style="--pc:${esc(p.color || '#8b5cf6')}">${esc(p.emoji || '🎧')}</span>`;
  modal(`<div class="bl"><h2>Blend</h2>
    <p class="muted">A playlist that blends your taste with someone else's, with the % of taste you share. It changes with what you both listen to.</p>
    <div class="set-row bl-opt"><div class="lab"><b>Accept Blends</b><small>The other profiles on this PC can blend their taste with yours. They only see your most played songs and artists, nothing else.</small></div><button class="switch ${ME.profile.blend ? 'on' : ''}" id="bl-opt"></button></div>
    ${others.length ? `<div class="bl-who">${others.map(p => `<button class="bl-p" data-bl="${esc(p.id)}">${av(p)}<b>${esc(p.name)}</b><small>${p.blend ? "Ready for a Blend" : "Hasn't accepted yet"}</small></button>`).join('')}</div>`
      : `<p class="bl-none">You're the only profile on this PC. Create a profile for a sibling or a friend (your profile menu, at the top), and make your Blend.</p>`}
    <div class="row"><button class="btn ghost" data-close>Close</button></div></div>`, m => {
    $('#bl-opt', m).onclick = async e => { const b = e.currentTarget, on = !b.classList.contains('on'); if (await blendOptin(on)) b.classList.toggle('on', on); else toast("Can't change this setting right now", 'close'); };
    $$('[data-bl]', m).forEach(b => b.onclick = () => blendWith(b.dataset.bl));
  });
}

async function blendWith(pid) {
  const r = await fetch(`/api/blend/${encodeURIComponent(pid)}`).then(async x => ({ st: x.status, j: await x.json().catch(() => ({})) })).catch(() => null);
  if (!r) return toast("Can't reach the PC: Blend needs your PC switched on", 'close');
  if (r.st === 403 && r.j.error === 'moi') return toast("First turn on \"Accept Blends\" just above", 'users');
  if (r.st === 403) return toast(`${r.j.name || "This person"} must accept Blends on their profile (Library > Blend)`, 'users');
  if (r.st !== 200) return toast("Blend not possible right now", 'close');
  const { me, them } = r.j;
  if (me.tracks.length < 5 || them.tracks.length < 5) return toast("Not enough plays on one side to make a Blend yet", 'sparkle');
  const b = blendMix(me, them), name = `Blend · ${me.profile.name} + ${them.profile.name}`;
  const av = p => `<span class="who-av mid" style="--pc:${esc(p.color)}">${esc(p.emoji)}</span>`;
  const word = b.pct >= 75 ? "Musical soulmates" : b.pct >= 50 ? "On the same wavelength" : b.pct >= 25 ? "Tastes that cross" : "Two worlds to discover";
  modal(`<div class="bl bl-res" style="--a:${esc(me.profile.color)};--b:${esc(them.profile.color)}"><div class="bl-pair">${av(me.profile)}${av(them.profile)}</div>
    <div class="bl-pct">${b.pct} %</div><h2>${word}</h2>
    <p class="muted">${b.shared.length ? `You both love ${b.shared.slice(0, 4).map(esc).join(', ')}${b.shared.length > 4 ? '…' : '.'}` : "No artists in common yet: perfect for discovering."}</p>
    <ol class="bl-list">${b.tracks.slice(0, 5).map(t => `<li>${t.thumb ? `<img src="${esc(t.thumb)}" alt="">` : '<i></i>'}<div><b>${esc(t.title || '')}</b><small>${esc(t.artist || '')}</small></div><span class="bl-by ${t.blendBy}">${t.blendBy === 'both' ? "you two" : t.blendBy === 'me' ? esc(me.profile.name) : esc(them.profile.name)}</span></li>`).join('')}</ol>
    <div class="row"><button class="btn ghost" data-close>Close</button><button class="btn" id="bl-save">${icon('plus')}Save</button><button class="btn solid" id="bl-play">${icon('play')}Listen</button></div></div>`, m => {
    $('#bl-play', m).onclick = () => { playList(b.tracks, 0, name); closeModal(); };
    $('#bl-save', m).onclick = () => {
      const old = S.playlists.find(p => p.name === name);
      if (old) { old.tracks = b.tracks.map(slim); save('playlists'); renderSidebar(); } else createPlaylist(name, b.tracks);
      toast(old ? "Blend updated ✓" : "Blend saved to your library ✓", 'check'); closeModal();
    };
  });
}
