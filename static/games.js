/* =====================================================================
   AURA — jeux musicaux, seul ou en Jam. (Chargé avant app.js.)
   L'appareil qui lance le jeu fabrique les questions, joue les extraits et
   compte les points ; les invités ne reçoivent jamais la bonne réponse à l'avance.
   ===================================================================== */
'use strict';
const GAMES = [
  { id: 'blind', e: '🎧', name: 'Blind test', d: 'Un extrait, quatre titres : sois le plus rapide.', secs: 15, audio: true },
  { id: 'speed', e: '🐿️', name: 'Voix d\'écureuil', d: 'Le son passe trop vite ou trop lentement. Tu le reconnais ?', secs: 15, audio: true },
  { id: 'cover', e: '🖼️', name: 'Pochette floue', d: 'La pochette devient nette petit à petit.', secs: 14, net: true },
  { id: 'lyrics', e: '🎤', name: 'Paroles à trou', d: 'Retrouve le mot qui manque.', secs: 16, net: true },
  { id: 'more', e: '📈', name: 'Le plus écouté', d: 'Lequel de ces sons tourne le plus en boucle ?', secs: 12 },
  { id: 'who', e: '🕵️', name: 'Qui l\'a ajouté ?', d: 'Devine qui a mis ce son dans la Jam.', secs: 12, jam: true },
  { id: 'duel', e: '🥊', name: 'Tournoi de sons', d: '8 sons s\'affrontent, vous votez, le champion passe ensuite.', secs: 18, audio: true, vote: true },
];
const THEMES = { lib: 'Ma musique', jam: 'Sons de la Jam', hits: 'Tubes', rap: 'Rap FR', y2k: 'Années 2000', intl: 'International' };
const THEME_Q = { hits: ['tubes français 2025', 'hits france'], rap: ['rap français hits', 'rap fr classique'], y2k: ['hits années 2000', 'tubes 2000s'], intl: ['global top hits', 'pop hits 2020s'] };
const GX = { run: null, state: null, guestN: -1, pick: null, hidden: false, gotAt: 0 };   // run = partie menée ici ; state = ce qui est affiché
const gameBusy = () => !!GX.run?.audio;
const pickN = (a, n) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); };

/* ---------- choix du jeu ---------- */
function gameCards() {
  return GAMES.filter(g => !g.jam || JAMS).map(g => {
    const best = store.get('gameBest', {})[g.id];
    return `<button class="gcard" data-game="${g.id}" ${OFFLINE && g.net ? 'disabled' : ''}><span class="ge">${g.e}</span><span class="gt"><b>${g.name}</b><small>${OFFLINE && g.net ? 'Indisponible hors ligne' : g.d}</small></span>${best && !JAMS ? `<em>${best}</em>` : ''}</button>`;
  }).join('');
}
function themeHTML() {
  const cur = store.get('gameTheme', 'lib');
  return `<div class="gthemes">${Object.entries(THEMES).filter(([k]) => k !== 'jam' || JAMS).map(([k, l]) => `<button class="chip ${k === cur ? 'on' : ''}" data-gtheme="${k}">${l}</button>`).join('')}</div>`;
}
function gamesModal() {
  if (jamGuest()) return jamModal();
  modal(`<h2>🎮 Jeux</h2><p class="jam-hint" style="text-align:left">${JAMS?.guests.length ? `${JAMS.guests.length + 1} joueurs : tes amis répondent sur leur téléphone.` : 'Joue seul, ou avec tes amis dans une Jam.'}</p>${JAMS ? '' : `<button class="btn jam-wide-btn" data-jjoin>${icon('users')}Rejoindre une Jam</button>`}${themeHTML()}<div class="gcards">${gameCards()}</div><div class="row"><button class="btn ghost" data-close>Fermer</button></div>`);
}
function jamGamesHTML() {
  if (jamGuest()) return GX.state && GX.state.phase !== 'end' ? '<button class="btn solid jam-wide-btn" data-gresume>🎮 Rejoindre la partie en cours</button>' : '<p class="jam-hint">L\'hôte lance les jeux. Ils s\'ouvriront tout seuls sur ton écran.</p>';
  return themeHTML() + `<div class="gcards">${gameCards()}</div>`;
}
document.addEventListener('click', e => {
  const th = e.target.closest('[data-gtheme]');
  if (th) { store.set('gameTheme', th.dataset.gtheme); $$('[data-gtheme]').forEach(x => x.classList.toggle('on', x === th || x.dataset.gtheme === th.dataset.gtheme)); return; }
  const g = e.target.closest('[data-game]');
  if (g && !g.disabled) { closeModal(); startGame(g.dataset.game); return; }
  if (e.target.closest('[data-gresume]')) { GX.hidden = false; closeModal(); renderGame(); return; }
  const o = e.target.closest('#game [data-opt]');
  if (o) return gameAnswer(+o.dataset.opt);
  if (e.target.closest('#game .gcb')) { S.settings.cb = !S.settings.cb; save('settings'); applySettings(); recolor(); return; }
  if (e.target.closest('#game .gx')) return gameQuit();
  if (e.target.closest('#game [data-again]')) { const k = GX.state.kind; gameClose(); startGame(k); return; }
  if (e.target.closest('#game [data-done]')) { gameClose(); return; }
  if (e.target.closest('#game [data-playwin]')) { const t = GX.run?.champion; gameClose(); if (t) playNow(t); }
});
document.addEventListener('keydown', e => {              // 1-4 pour répondre ; le clavier ne pilote plus la musique pendant une partie
  if (!$('#game') || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  if (e.key >= '1' && e.key <= '4') gameAnswer(+e.key - 1);
  else if (e.key === 'Escape') gameQuit();
  else if (e.key !== ' ' && !e.key.startsWith('Arrow')) return;
  e.preventDefault(); e.stopImmediatePropagation();
}, true);

/* ---------- fabrication des questions ---------- */
async function gamePool(kind) {
  const ok = t => t?.id && t.title && t.artist && !t.ep && !/^rs_/.test(t.id) && (!t.duration || (t.duration > 60 && t.duration < 600));
  const m = new Map(), add = l => { for (const t of l || []) if (ok(t) && !m.has(t.id)) m.set(t.id, t); };
  let th = kind.id === 'more' ? 'lib' : store.get('gameTheme', 'lib');
  if (th === 'jam' && !JAMS) th = 'lib';
  const online = q => Promise.all(q.map(x => search(x, 40).catch(() => []))).then(r => r.forEach(add));
  if (th === 'jam') { add(Object.values(JAMS.tracks || {})); add(JAMS.state?.up); add(JAMS.played); }
  else if (THEME_Q[th] && !OFFLINE) await online(THEME_Q[th]);
  else { add([...libPool().values()]); add(Object.values(S.downloads || {})); }
  if (m.size < 16 && !OFFLINE) await online(THEME_Q.hits);
  let l = [...m.values()];
  if (OFFLINE && kind.audio) l = l.filter(t => S.downloads?.[t.id]);
  // un seul son par titre, et les sons que tu connais bien sortent un peu plus souvent
  const seen = new Set(); l = l.filter(t => { const k = fold(cleanForLyrics(t).title); if (!k || seen.has(k)) return false; seen.add(k); return true; });
  const liked = new Set(S.liked.map(t => t.id)), w = t => 1 + Math.min(6, S.plays?.[t.id] || 0) + (liked.has(t.id) ? 2 : 0);
  return l.map(t => ({ t, k: Math.pow(Math.random(), 1 / w(t)) })).sort((a, b) => b.k - a.k).map(x => x.t);
}
const gOpt = t => ({ t: cleanForLyrics(t).title || t.title, s: mainArtist(t.artist) });
function gQuiz(t, pool, extra) {                          // un bon titre + trois pièges
  const opts = pickN([t, ...pickN(pool.filter(x => x.id !== t.id), 3)], 4);
  return { opts: opts.map(gOpt), answer: opts.indexOf(t), track: t, ...extra };
}
async function gameRounds(g) {
  const N = 8;
  if (g.id === 'who') {
    const hostN = JAMS.hostName, by = x => x.by || hostN, all = Object.values(JAMS.tracks || {}).filter(x => x.added);
    // les sons que l'hôte a lancés lui-même comptent aussi (autant que ceux des invités)
    const mine = new Map([...(JAMS.played || []), ...(JAMS.state?.up || [])].filter(x => x?.id && x.title && !JAMS.tracks?.[x.id]?.added).map(x => [x.id, { ...x, by: null }]));
    all.push(...pickN([...mine.values()], Math.min(4, all.length)));
    const names = [...new Set(all.map(by))];
    if (names.length < 2 || all.length < 3) throw 'Il faut au moins 3 sons ajoutés par 2 personnes différentes';
    return pickN(all, N).map(x => { const o = pickN([by(x), ...pickN(names.filter(n => n !== by(x)), 3)], 4); return { text: 'Qui a ajouté ce son ?', img: x.thumb, line: `${x.title} · ${x.artist}`, opts: o.map(n => ({ t: n })), answer: o.indexOf(by(x)), track: x }; });
  }
  const pool = await gamePool(g);
  if (pool.length < 8) throw OFFLINE ? 'Télécharge au moins 8 sons pour jouer hors ligne' : 'Pas assez de sons pour jouer avec ce thème';
  if (g.id === 'blind') return pool.slice(0, N + 3).map(t => gQuiz(t, pool, { text: 'Quel est ce son ?', audio: [t] }));
  if (g.id === 'speed') return pool.slice(0, N + 3).map(t => gQuiz(t, pool, { text: 'Quel est ce son ?', audio: [t], rate: pickN([.62, .7, 1.45, 1.65], 1)[0] }));
  if (g.id === 'cover') {
    const sq = pool.filter(t => t.sq && t.thumb), src = sq.length >= N ? sq : pool.filter(t => t.thumb);
    return src.slice(0, N).map(t => gQuiz(t, pool, { text: 'Quelle est cette pochette ?', img: t.sq ? hiRes(t.thumb, 600) : t.thumb, blur: true }));
  }
  if (g.id === 'more') {
    const plays = pool.filter(t => S.plays?.[t.id] > 0); if (plays.length < 12) throw 'Écoute encore quelques sons pour débloquer ce jeu';
    const out = [];
    for (let i = 0; i < 60 && out.length < N; i++) {
      const o = pickN(plays, 3), n = o.map(t => S.plays[t.id]), mx = Math.max(...n); if (n.filter(x => x === mx).length > 1) continue;
      out.push({ text: JAMS?.guests.length ? `Lequel ${USER} a le plus écouté ?` : 'Lequel as-tu le plus écouté ?', opts: o.map(gOpt), answer: n.indexOf(mx), track: o[n.indexOf(mx)], detail: n.map(x => `${x} écoute${x > 1 ? 's' : ''}`) });
    }
    if (out.length < 4) throw 'Écoute encore quelques sons pour débloquer ce jeu';
    return out;
  }
  if (g.id === 'lyrics') {
    const word = /[\p{L}]{4,}/gu, out = [];
    for (let i = 0; i < Math.min(pool.length, 32) && out.length < N; i += 8) {
      const got = await Promise.all(pool.slice(i, i + 8).map(async t => {
        try {
          const q = cleanForLyrics(t), d = await api(`/api/lyrics?artist=${encodeURIComponent(q.artist)}&title=${encodeURIComponent(q.title)}&duration=${t.duration || ''}`);
          const ls = (d.synced || d.plain || '').split('\n').map(l => l.replace(/^\[[\d:.]+\]/, '').trim()).filter(l => { const n = l.split(/\s+/).length; return n >= 5 && n <= 13; });
          for (const l of pickN(ls, 6)) {
            const ws = (l.match(word) || []).filter(w => fold(l).split(' ').filter(x => x === fold(w)).length === 1); if (!ws.length) continue;
            const w = pickN(ws, 1)[0], used = new Set(fold(l).split(' ')), others = new Map();
            for (const x of ls.join(' ').match(word) || []) if (!used.has(fold(x)) && !others.has(fold(x))) others.set(fold(x), x.toLowerCase());
            if (others.size < 3) continue;
            const o = pickN([w.toLowerCase(), ...pickN([...others.values()], 3)], 4);
            return { text: `${q.title} · ${q.artist}`, line: l.replace(w, '_____'), opts: o.map(x => ({ t: x })), answer: o.indexOf(w.toLowerCase()), track: t };
          }
        } catch { } return null;
      }));
      out.push(...got.filter(Boolean));
    }
    if (out.length < 4) throw 'Pas assez de paroles trouvées, change de thème';
    return out.slice(0, N);
  }
  return [];
}

/* ---------- déroulement d'une partie ---------- */
async function startGame(id) {
  const g = GAMES.find(x => x.id === id); if (!g || GX.run) return;
  const G = GX.run = { g, audio: !!g.audio, jam: !!JAMS && !jamGuest(), players: {}, ans: {}, i: -1, dead: false, el: new Audio(), wasPlaying: !P.paused && !!P.track, uid: uid() + uid() };
  E.ensure();
  G.players[DEV.id] = { name: USER, emoji: G.jam ? JAMS.hostEmoji || '👑' : '🎧', score: 0, streak: 0 };
  if (G.jam) JAMS.guests.forEach(x => G.players[x.id] = { name: x.name, emoji: x.emoji, score: 0, streak: 0 });
  if (G.audio && G.wasPlaying) { G.audio = false; togglePlay(); G.audio = true; }      // la musique s'arrête pendant les extraits
  GX.hidden = false;
  show({ phase: 'load' });
  try {
    if (g.id === 'duel') await playDuel(G);
    else {
      const rounds = await gameRounds(g), total = Math.min(8, rounds.length);
      rounds.slice(0, 3).forEach(r => r.audio?.forEach(t => fetch(`/api/prepare/${t.id}`).catch(() => { })));
      let n = 0;
      for (let k = 0; k < rounds.length && n < total && !G.dead; k++) {
        const r = rounds[k];
        rounds[k + 2]?.audio?.forEach(t => fetch(`/api/prepare/${t.id}`).catch(() => { }));
        if (r.audio && !await gAudio(G, r.audio[0], r.rate)) continue;                  // extrait illisible : question suivante
        if (G.dead) break;
        await playRound(G, r, ++n, total);
      }
      if (!n && !G.dead) throw 'Impossible de lire les extraits pour le moment';
    }
    if (!G.dead) finishGame(G);
  } catch (err) {
    if (G.dead) return;
    if (typeof err !== 'string') console.error(err);
    toast(typeof err === 'string' ? err : 'Le jeu n\'a pas pu démarrer', 'close');
    gameClose();
  }
}
/** Lance un extrait et attend que le son sorte vraiment. */
function gAudio(G, t, rate = 1, at = .25 + Math.random() * .3) {
  return new Promise(res => {
    const a = G.el; let done = false; const end = ok => { if (done) return; done = true; clearTimeout(tm); a.onplaying = a.onerror = a.onloadedmetadata = null; res(ok); };
    const tm = setTimeout(() => end(false), 14000);
    a.onerror = () => end(false); a.onplaying = () => end(true);
    a.onloadedmetadata = () => { const d = isFinite(a.duration) && a.duration > 40 ? a.duration : t.duration || 0; if (d > 40) a.currentTime = d * at; };
    a.src = `/api/stream/${t.id}`;
    a.defaultPlaybackRate = a.playbackRate = rate; a.preservesPitch = rate === 1;
    a.volume = clamp(S.settings.muted ? 0 : Math.max(.25, S.settings.volume), 0, 1);
    a.play().catch(() => end(false));
  });
}
async function playRound(G, r, n, total) {
  const secs = G.g.secs;
  G.ans = {}; G.r = r; G.i = n; G.t0 = performance.now(); G.open = true; GX.pick = null;
  show({ phase: 'q', n, total, secs, text: r.text, line: r.line, img: r.img, blur: r.blur, opts: r.opts });
  await new Promise(res => { G.next = res; G.tm = setTimeout(res, secs * 1000 + 350); });
  clearTimeout(G.tm); G.open = false;
  if (G.dead) return;
  const counts = r.opts.map((_, i) => Object.values(G.ans).filter(a => a.i === i).length);
  let win = r.answer;
  if (G.g.vote) { const mx = Math.max(...counts); win = pickN(counts.map((c, i) => c === mx ? i : -1).filter(i => i >= 0), 1)[0]; }
  else for (const [id, p] of Object.entries(G.players)) {
    const a = G.ans[id], ok = a?.i === win;
    p.streak = ok ? p.streak + 1 : 0;
    p.gain = ok ? Math.round(500 + 500 * Math.max(0, 1 - a.ms / (secs * 1000))) + Math.min(3, p.streak - 1) * 50 : 0;
    p.score += p.gain;
  }
  show({ phase: 'r', n, total, text: r.text, line: r.line, img: r.img || r.track?.thumb, opts: r.opts, reveal: win, counts, detail: r.detail, track: r.track && !G.g.vote ? `${r.track.title} · ${r.track.artist}` : '' });
  await gWait(G, G.g.vote ? 2600 : 4200);
  return win;
}
const gWait = (G, ms) => new Promise(res => { G.next = res; G.tm = setTimeout(res, ms); });
async function playDuel(G) {
  const pool = await gamePool(G.g);
  if (pool.length < 4) throw 'Pas assez de sons pour un tournoi';
  let l = pool.slice(0, pool.length >= 8 ? 8 : 4), n = 0; const total = l.length - 1;
  l.forEach((t, i) => setTimeout(() => fetch(`/api/prepare/${t.id}`).catch(() => { }), i * 400));
  while (l.length > 1 && !G.dead) {
    const nx = [], name = { 8: 'Quart de finale', 4: 'Demi-finale', 2: 'Finale' }[l.length];
    for (let i = 0; i < l.length && !G.dead; i += 2) {
      const a = l[i], b = l[i + 1];
      const first = await gAudio(G, a, 1, .35); if (G.dead) return;
      const sw = setTimeout(() => { if (!G.dead && G.open) gAudio(G, b, 1, .35); }, first ? 8000 : 0);
      const w = await playRound(G, { text: name, line: 'Lequel doit gagner ?', opts: [a, b].map(t => ({ ...gOpt(t), img: t.thumb })), }, ++n, total);
      clearTimeout(sw); if (G.dead) return;
      nx.push(w === 1 ? b : a);
    }
    l = nx;
  }
  G.champion = l[0];
}
function finishGame(G) {
  G.el.pause(); G.el.removeAttribute('src'); G.audio = false;
  const me = G.players[DEV.id];
  let rec = false;
  if (!G.g.vote && Object.keys(G.players).length === 1) { const b = store.get('gameBest', {}); if (me.score > (b[G.g.id] || 0)) { rec = !!b[G.g.id]; b[G.g.id] = me.score; store.set('gameBest', b); } }
  const c = G.champion;
  if (c && G.jam) jamFront(c);
  show({ phase: 'end', record: rec, champion: c ? { title: c.title, artist: c.artist, thumb: c.thumb, sq: c.sq, next: G.jam } : null });
}
/** Affiche l'état ici et l'envoie aux invités de la Jam. */
function show(st) {
  const G = GX.run; if (!G) return;
  const scores = G.g.vote ? [] : Object.entries(G.players).map(([id, p]) => ({ id, name: p.name, emoji: p.emoji, score: p.score, gain: p.gain || 0 })).sort((a, b) => b.score - a.score);
  GX.state = { uid: G.uid, kind: G.g.id, title: G.g.name, e: G.g.e, vote: !!G.g.vote, solo: !G.jam || !JAMS?.guests.length, answered: Object.keys(G.ans), scores, ...st };
  GX.gotAt = performance.now();
  gSend(GX.state);
  awardsGame(GX.state);
  renderGame();
}
function gSend(game) { if (GX.run?.jam && JAMS) fetch('/api/jam/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: DEV.id, game }) }).catch(() => { }); }
function gameAnswer(i) {
  const st = GX.state; if (!st || st.phase !== 'q' || GX.pick != null || !st.opts[i]) return;
  GX.pick = i; navigator.vibrate?.(15);
  if (GX.run) gameVote(DEV.id, st.n, i);
  else jamPost('game/answer', { n: st.n, i }).catch(() => { GX.pick = null; toast('Réponse non envoyée', 'close'); renderGame(); });
  markPick();
}
function gameVote(id, n, i, who) {
  const G = GX.run; if (!G?.open || n !== G.i || G.ans[id] || !G.r.opts[i]) return;
  if (!G.players[id]) G.players[id] = { name: who.name, emoji: who.emoji, score: 0, streak: 0 };      // arrivé en cours de partie
  G.ans[id] = { i, ms: performance.now() - G.t0 };
  GX.state.answered = Object.keys(G.ans);
  const c = $('#game .gwait'); if (c) c.textContent = gWaitText();
  const here = [DEV.id, ...(G.jam ? JAMS?.guests.map(g => g.id) || [] : [])];
  if (here.every(x => G.ans[x])) setTimeout(() => { if (G.open && G.i === n) G.next(); }, G.g.vote ? 300 : 500);
}
/* ---------- côté invités ---------- */
function onJamGame(m) {
  if (GX.run || !jamGuest()) return;
  GX.state = m.game;
  if (!m.game) { $('#game')?.remove(); GX.hidden = false; GX.pick = null; return; }
  if (m.game.phase === 'load') GX.hidden = false;                                      // nouvelle partie : elle s'ouvre chez tout le monde
  if (m.game.phase === 'q' && m.game.n !== GX.guestN) { GX.guestN = m.game.n; GX.pick = null; }
  if (m.game.phase === 'load' || m.game.phase === 'end') GX.guestN = -1;
  GX.gotAt = performance.now();
  awardsGame(m.game);
  renderGame();
}
function gameQuit() {
  if (!GX.run) { if (GX.state?.phase === 'end') GX.state = null; else { GX.hidden = true; toast('Tu peux revenir : Jam → Jeux', 'users'); } $('#game')?.remove(); return; }
  if (GX.run.jam && JAMS?.guests.length && GX.state?.phase !== 'end' && !GX.quitAsk) { GX.quitAsk = true; setTimeout(() => GX.quitAsk = false, 3000); return toast('Appuie encore pour arrêter la partie pour tout le monde', 'close'); }
  gameClose();
}
function gameClose() {
  const G = GX.run; if (!G) { $('#game')?.remove(); GX.state = null; return; }
  G.dead = true; G.open = false; clearTimeout(G.tm); G.next?.();
  G.el.pause(); G.el.removeAttribute('src'); G.audio = false;
  gSend(null);
  GX.run = null; GX.state = null; GX.pick = null; GX.quitAsk = false;
  $('#game')?.remove();
  if (G.wasPlaying && P.paused && G.g.audio) togglePlay();                             // on reprend la musique
}

/* ---------- affichage ---------- */
const gWaitText = () => { const s = GX.state; return s.solo || !GX.run ? '' : `${s.answered.length} réponse${s.answered.length > 1 ? 's' : ''}`; };
function markPick() { $$('#game [data-opt]').forEach((b, i) => { b.classList.toggle('on', i === GX.pick); b.classList.toggle('off', GX.pick != null && i !== GX.pick); }); }
function scoreHTML(s, big) {
  return s.scores.slice(0, big ? 10 : 6).map((p, i) => `<div class="gs ${p.id === JID() ? 'me' : ''}"><span class="rk">${big ? ['🥇', '🥈', '🥉'][i] || i + 1 : i + 1}</span><span>${esc(p.emoji)}</span><b>${esc(p.name)}</b>${p.gain && !big ? `<em>+${p.gain}</em>` : ''}<strong>${p.score}</strong></div>`).join('');
}
function renderGame() {
  const s = GX.state; if (!s || GX.hidden) return;
  let el = $('#game');
  if (!el) { el = document.createElement('div'); el.id = 'game'; document.body.appendChild(el); }
  const left = s.phase === 'q' ? Math.max(0, s.secs - (performance.now() - GX.gotAt) / 1000) : 0;
  const head = `<div class="gh"><span class="gname">${s.e} ${esc(s.title)}</span>${s.n ? `<span class="gn">${s.n} / ${s.total}</span>` : ''}<button class="gcb" title="Mode daltonien" aria-label="Mode daltonien">▲ ● ■</button><button class="icon-btn gx" aria-label="Fermer">${icon('close')}</button></div>`;
  let h = '';
  if (s.phase === 'load') h = `<div class="gmid"><div class="gload">${s.e}</div><p>Préparation de la partie…</p></div>`;
  else if (s.phase === 'end') {
    const me = s.scores.find(p => p.id === JID()), w = s.scores[0];
    h = `<div class="gmid gend">${s.champion ? `<div class="gimg">${coverHTML(s.champion)}</div><h1>🏆 ${esc(s.champion.title)}</h1><p>${esc(s.champion.artist)}${s.champion.next ? ' · passe juste après !' : ''}</p>`
      : s.solo ? `<div class="gload">${me?.score >= 5000 ? '🤩' : me?.score >= 2500 ? '😎' : '🙂'}</div><h1>${me?.score || 0} points</h1><p>${s.record ? 'Nouveau record ! 🎉' : `Record : ${store.get('gameBest', {})[s.kind] || 0}`}</p>`
        : `<h1>${w?.score ? `${esc(w.emoji)} ${esc(w.name)} gagne !` : 'Partie terminée'}</h1><div class="gscores">${scoreHTML(s, true)}</div>`}
      ${GX.award || ''}<div class="row">${GX.run ? `${s.champion && !s.champion.next ? `<button class="btn" data-playwin>${icon('play')}Écouter</button>` : ''}<button class="btn" data-again>Rejouer</button><button class="btn solid" data-done>Terminer</button>` : '<button class="btn solid gx">Fermer</button>'}</div></div>`;
  } else {
    const r = s.phase === 'r', ok = r && !s.vote && GX.pick === s.reveal;
    h = `${s.phase === 'q' ? `<div class="gtime"><i style="animation-duration:${s.secs}s;animation-delay:-${(s.secs - left).toFixed(2)}s"></i></div>` : ''}
      <div class="gmid"><h1 class="${s.line && !s.vote ? 'sm' : ''}">${r && !s.vote ? (GX.pick == null ? 'Temps écoulé !' : ok ? 'Bonne réponse ! 🎉' : 'Raté…') : esc(s.text)}</h1>
      ${s.img ? `<div class="gimg ${s.blur && !r ? 'blur' : ''}" style="--d:${s.secs}s"><img src="${esc(s.img)}" alt=""></div>` : s.opts.some(o => o.img) ? '' : s.phase === 'q' && !s.line ? '<div class="gwave"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>' : ''}
      ${s.line ? `<p class="gline">${esc(r && s.kind === 'lyrics' ? s.line.replace('_____', s.opts[s.reveal].t) : s.line)}</p>` : ''}${r && s.track ? `<p class="gtrack">${esc(s.track)}</p>` : ''}</div>
      <div class="gopts ${s.vote ? 'two' : ''}">${s.opts.map((o, i) => `<button data-opt="${i}" class="o${i} ${r ? (i === s.reveal ? 'good' : GX.pick === i && !s.vote ? 'bad' : 'off') : ''}" ${r ? 'disabled' : ''}>${o.img ? `<img src="${esc(o.img)}" alt="">` : ''}<span><b>${esc(o.t)}</b>${o.s ? `<small>${esc(o.s)}</small>` : ''}${r && s.detail ? `<small>${esc(s.detail[i])}</small>` : ''}</span>${r && !s.solo ? `<em>${s.counts[i] || ''}</em>` : ''}</button>`).join('')}</div>
      ${r ? (s.scores.length ? `<div class="gscores">${scoreHTML(s)}</div>` : '') : `<p class="gwait">${gWaitText()}</p>`}`;
  }
  el.innerHTML = `<div class="gbox ${s.phase}">${head}${h}</div>`;
  if (s.phase === 'q') markPick();
}
