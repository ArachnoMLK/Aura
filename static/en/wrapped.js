/* =====================================================================
   AURA — Wrapped : ton année en musique, en plein écran, façon stories.
   Ouvert depuis l'accueil (décembre et janvier) ou le récap « Cette année ».
   Tout est calculé sur l'appareil à partir de l'historique d'écoute (S.hist).
   (Chargé avant app.js : n'utilise ses fonctions qu'à l'ouverture.)
   ===================================================================== */
'use strict';
const WR_AURAS = {
  night: { name: "Night owl", emo: '🌙', c: '#6366f1', txt: "Your music lives at night: a good part of your listening happens after 10 pm." },
  loyal: { name: "Loyal", emo: '💜', c: '#d946ef', txt: a => `When you love, you mean it: ${a} never left you.` },
  explore: { name: "Explorer", emo: '🧭', c: '#14b8a6', txt: n => `Always after the next song: ${n} different artists this year.` },
  streak: { name: "Inseparable", emo: '🔁', c: '#f59e0b', txt: n => `${n} days in a row with Nightloop. Music is an everyday thing.` },
  loop: { name: "On repeat", emo: '🔂', c: '#ef4444', txt: t => `One song is enough when it's the right one: "${t}" played again and again.` },
  eclectic: { name: "Eclectic", emo: '✨', c: '#8b5cf6', txt: "A bit of everything, many moods: your year fits no box." },
};

/** Année à montrer : celle en cours, sauf en janvier (on revoit l'année qui vient de finir). */
const wrYear = () => { const d = new Date(); return d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear(); };
/** Le Wrapped est mis en avant sur l'accueil du 1er décembre au 31 janvier. */
const wrSeason = () => { const m = new Date().getMonth(); return m === 11 || m === 0; };

function wrStats(year = wrYear()) {
  const A = new Date(year, 0, 1).getTime() / 60000, B = new Date(year + 1, 0, 1).getTime() / 60000;
  const es = S.hist.filter(e => e[1] >= A && e[1] < B);
  const before = new Set(S.hist.filter(e => e[1] < A).map(e => mainArtist(e[3]).toLowerCase()));
  const pool = libPool(), tracks = new Map(), artists = new Map(), hours = new Array(24).fill(0), months = new Array(12).fill(0), days = new Map();
  let secs = 0;
  for (const [id, min, sec, artist, title, aid] of es) {
    const s2 = sec || 0, w = s2 || 60; secs += s2;
    const t = tracks.get(id) || { id, n: 0, s: 0, t: pool.get(id) || { id, title, artist, thumb: /^[\w-]{11}$/.test(id) ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : '' } };
    t.n++; t.s += s2; tracks.set(id, t);
    const an = mainArtist(artist);
    if (an) { const k = an.toLowerCase(), x = artists.get(k) || { name: an, n: 0, s: 0, aid: '', first: min }; x.n++; x.s += s2; if (aid) x.aid = aid; artists.set(k, x); }
    const dt = new Date(min * 60000);
    hours[dt.getHours()] += w; months[dt.getMonth()] += w;
    const dk = dt.toDateString(); days.set(dk, (days.get(dk) || 0) + w);
  }
  const topT = [...tracks.values()].sort((x, y) => y.n - x.n || y.s - x.s).slice(0, 5);
  const allA = [...artists.values()].sort((x, y) => (y.s || y.n * 60) - (x.s || x.n * 60));
  const topA = allA.slice(0, 5);
  topA.forEach(x => { x.top = [...tracks.values()].filter(t => mainArtist(t.t.artist).toLowerCase() === x.name.toLowerCase()).sort((p, q) => q.n - p.n)[0]?.t; });
  let streak = 0, best = 0;
  for (let d = new Date(year, 0, 1); d.getFullYear() === year && d <= new Date(); d.setDate(d.getDate() + 1)) { if (days.has(d.toDateString())) { streak++; best = Math.max(best, streak); } else streak = 0; }
  const total = hours.reduce((a, b) => a + b, 0) || 1;
  const night = (hours.slice(22).reduce((a, b) => a + b, 0) + hours.slice(0, 5).reduce((a, b) => a + b, 0)) / total;
  const hour = hours.indexOf(Math.max(...hours)), month = months.indexOf(Math.max(...months));
  const minutes = Math.round(secs / 60) || es.length * 3;                // ancien historique sans durée : ~3 min par écoute
  const discovered = allA.filter(a => !before.has(a.name.toLowerCase())).length;
  const st = { year, plays: es.length, minutes, distinct: tracks.size, nArtists: artists.size, topT, topA, hour, month, best, night, discovered, days: days.size };
  st.aura = wrAura(st);
  return st;
}

function wrAura(st) {
  const a1 = st.topA[0], t1 = st.topT[0], share = a => (a.s || a.n * 60) / Math.max(1, st.minutes * 60);
  const cand = [
    [st.night > .35 ? st.night * 2 : 0, 'night', null],
    [a1 && share(a1) > .25 ? share(a1) * 2.2 : 0, 'loyal', a1?.name],
    [st.nArtists >= 30 && st.nArtists / Math.max(1, st.plays) > .3 ? .6 + st.nArtists / Math.max(1, st.plays) : 0, 'explore', st.nArtists],
    [st.best >= 14 ? .5 + st.best / 60 : 0, 'streak', st.best],
    [t1 && t1.n / Math.max(1, st.plays) > .07 ? t1.n / st.plays * 6 : 0, 'loop', t1?.t.title],
  ].sort((x, y) => y[0] - x[0]);
  const [score, k, arg] = cand[0], a = WR_AURAS[score > 0 ? k : 'eclectic'];
  return { key: score > 0 ? k : 'eclectic', name: a.name, emo: a.emo, c: a.c, txt: typeof a.txt === 'function' ? a.txt(arg) : a.txt };
}

function wrBanner() {
  if (!wrSeason() || GUEST) return '';
  const y = wrYear(), n = S.hist.filter(e => new Date(e[1] * 60000).getFullYear() === y).length;
  if (n < 20) return '';
  return `<section class="section"><button class="wr-banner" data-wrapped>
    <span class="wr-b-year">${y}</span><span class="wr-b-txt"><b>Your ${y} Wrapped is ready</b><small>Your year in music, in a few pictures.</small></span>${icon('chev-right')}</button></section>`;
}

/* ---------- les images ---------- */
function wrSlides(st) {
  const fr = n => n.toLocaleString("en-GB"), a1 = st.topA[0], t1 = st.topT[0];
  const hr = st.hour, moment = hr < 6 ? "at night" : hr < 12 ? "in the morning" : hr < 18 ? "in the afternoon" : "in the evening";
  const days = Math.round(st.minutes / 1440 * 10) / 10;
  const s = [];
  s.push({ k: 'intro', c: '#8b5cf6', html: `<small class="wr-kick">Nightloop Wrapped</small><h1 class="wr-mega">${st.year}</h1><p class="wr-lead">Your year in music.<br>Ready?</p>` });
  s.push({ k: 'min', c: '#ec4899', html: `<small class="wr-kick">This year, you listened to</small><div class="wr-num" data-count="${st.minutes}">0</div><b class="wr-unit">minutes of music</b>
    <p class="wr-lead">${days >= 1 ? `That's ${String(days).replace('.', ',')} full day${days >= 2 ? 's' : ''} without a break.` : `${fr(st.plays)} plays, ${fr(st.distinct)} different songs.`}</p>` });
  if (t1) s.push({ k: 'song', c: '#f59e0b', img: t1.t.thumb, t: t1.t, html: `<small class="wr-kick">Your song of the year</small>
    <div class="wr-cover">${t1.t.thumb ? `<img src="${esc(t1.t.thumb)}" alt="">` : ''}</div><h2 class="wr-title">${esc(t1.t.title || '')}</h2><p class="wr-sub">${esc(t1.t.artist || '')}</p>
    <p class="wr-lead">Played <b>${t1.n} times</b>.</p>` });
  if (st.topT.length > 1) s.push({ k: 'songs', c: '#10b981', html: `<small class="wr-kick">Your most played songs</small><ol class="wr-list">${st.topT.map((t, i) => `<li style="--i:${i}"><span class="wr-rk">${i + 1}</span>${t.t.thumb ? `<img src="${esc(t.t.thumb)}" alt="">` : '<i></i>'}<div><b>${esc(t.t.title || '')}</b><small>${esc(t.t.artist || '')} · ${t.n} plays</small></div></li>`).join('')}</ol>` });
  if (a1) s.push({ k: 'artist', c: '#3b82f6', img: a1.top?.thumb, aid: a1.aid, html: `<small class="wr-kick">Your artist of the year</small>
    <div class="wr-cover round" data-art>${a1.top?.thumb ? `<img src="${esc(a1.top.thumb)}" alt="">` : ''}</div><h2 class="wr-title">${esc(a1.name)}</h2>
    <p class="wr-lead">${a1.s ? `${fr(Math.round(a1.s / 60))} minutes together` : `${a1.n} plays`}${a1.top ? `, especially "${esc(a1.top.title || '')}"` : ''}.</p>` });
  if (st.topA.length > 1) s.push({ k: 'artists', c: '#6366f1', html: `<small class="wr-kick">Your top artists</small><ol class="wr-list">${st.topA.map((a, i) => `<li style="--i:${i}"><span class="wr-rk">${i + 1}</span>${a.top?.thumb ? `<img class="round" src="${esc(a.top.thumb)}" alt="">` : '<i></i>'}<div><b>${esc(a.name)}</b><small>${a.s ? fr(Math.round(a.s / 60)) + ' min' : a.n + " plays"}</small></div></li>`).join('')}</ol>` });
  s.push({ k: 'when', c: '#0ea5e9', html: `<small class="wr-kick">Your moment</small><div class="wr-num">${hr}h</div><b class="wr-unit">You mostly listen ${moment}</b>
    <p class="wr-lead">Your big month : <b>${MOIS[st.month]}</b>.${st.best > 1 ? `<br>Record : <b>${st.best} days in a row</b> with Nightloop.` : ''}</p>` });
  if (st.discovered > 0) s.push({ k: 'disc', c: '#14b8a6', html: `<small class="wr-kick">Your discoveries</small><div class="wr-num" data-count="${st.discovered}">0</div><b class="wr-unit">artist${st.discovered > 1 ? 's' : ''} discovered this year</b>
    <p class="wr-lead">Out of ${fr(st.nArtists)} artists played in total.</p>` });
  s.push({ k: 'aura', c: st.aura.c, html: `<small class="wr-kick">Your musical vibe</small><div class="wr-emo">${st.aura.emo}</div><h2 class="wr-title big">${esc(st.aura.name)}</h2><p class="wr-lead">${esc(st.aura.txt)}</p>` });
  s.push({ k: 'end', c: '#8b5cf6', img: (a1?.top || t1?.t)?.thumb, html: `<small class="wr-kick">Your ${st.year} in short</small>
    <div class="wr-sum"><div><small>Minutes</small><b>${fr(st.minutes)}</b></div><div><small>Nightloop</small><b>${st.aura.emo} ${esc(st.aura.name)}</b></div>
    <div><small>#1 artist</small><b>${esc(a1?.name || '—')}</b></div><div><small>#1 song</small><b>${esc(t1?.t.title || '—')}</b></div></div>
    <div class="wr-actions"><button class="btn solid" data-wr-share>${icon('share')}Share as a story</button><button class="btn" data-wr-play>${icon('play')}Play my top</button><button class="btn ghost" data-wr-again>Watch again</button></div>` });
  // le son de chaque page (comme la musique d'une story) : on évite de rejouer le même d'une page à l'autre
  const ok = x => x?.id && !x.ep, pick = (...c) => c.find(ok) || (ok(t1?.t) ? t1.t : null);
  const M = { intro: [t1?.t], min: [st.topT[1]?.t], song: [t1?.t], songs: [st.topT[2]?.t, st.topT[1]?.t], artist: [a1?.top], artists: [st.topA[1]?.top, st.topT[3]?.t],
    when: [st.topT[3]?.t, st.topT[1]?.t], disc: [st.topT[4]?.t, st.topA[2]?.top], aura: [st.topA[2]?.top, st.topT[2]?.t], end: [t1?.t] };
  s.forEach(x => { x.m = pick(...(M[x.k] || [])); });
  return s;
}

function openWrapped(year = wrYear()) {
  const st = wrStats(year);
  if (st.plays < 5) return toast("Not enough listening this year for your Wrapped yet", 'sparkle');
  const slides = wrSlides(st), calm = document.body.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById('wrapped')?.remove();
  const root = document.createElement('div');
  root.id = 'wrapped'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', `Nightloop Wrapped ${year}`);
  root.innerHTML = `<div class="wr-bg"></div><div class="wr-orbs" aria-hidden="true"><i></i><i></i><i></i></div><div class="wr-flash" aria-hidden="true"></div><div class="wr-bars">${slides.map(() => '<i><b></b></i>').join('')}</div>
    <div class="wr-music" hidden><img alt=""><span class="wr-mt"><b></b><small></small></span><span class="wr-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span></div>
    <button class="wr-mute" aria-label="Mute">${icon('vol')}</button>
    <button class="wr-x" aria-label="Close">${icon('close')}</button>
    <div class="wr-stage">${slides.map((x, i) => `<section class="wr-slide wr-${x.k}" data-i="${i}" style="--c:${x.c}">${x.html}</section>`).join('')}</div>
    <button class="wr-nav prev" aria-label="Previous"></button><button class="wr-nav next" aria-label="Next"></button>`;
  document.body.appendChild(root);
  const DUR = 6500, bars = [...root.querySelectorAll('.wr-bars b')], secs = [...root.querySelectorAll('.wr-slide')];
  let i = -1, t0 = 0, held = false, heldAt = 0, raf = 0, closed = false;
  // ---- la musique des pages : la lecture en cours se met en pause et reprend à la fermeture
  const au = new Audio(), was = !!P.track && !P.paused && !remoteDev();
  au.preload = 'auto';
  let mid = null, fadeT = 0, muted = !!store.get('wrMute', false);
  if (was) togglePlay();
  djStop?.();
  const vol = () => muted ? 0 : Math.max(.2, Math.min(1, S.settings.volume ?? .8));
  const ramp = (to, ms, done) => { clearInterval(fadeT); const from = au.volume, s0 = performance.now(); fadeT = setInterval(() => { const k = Math.min(1, (performance.now() - s0) / ms); au.volume = from + (to - from) * k; if (k >= 1) { clearInterval(fadeT); done?.(); } }, 30); };
  const mute = () => { root.classList.toggle('muted', muted); root.querySelector('.wr-mute').innerHTML = icon(muted ? 'mute' : 'vol'); root.querySelector('.wr-mute').setAttribute('aria-label', muted ? "Unmute" : "Mute"); };
  const music = t => {
    const box = root.querySelector('.wr-music');
    if (!t) { box.hidden = true; mid = null; return ramp(0, 300, () => au.pause()); }
    box.hidden = false; box.querySelector('img').src = t.thumb || ''; box.querySelector('b').textContent = t.title || ''; box.querySelector('small').textContent = mainArtist(t.artist || '') || t.artist || '';
    box.classList.remove('in'); void box.offsetWidth; box.classList.add('in');
    if (t.id === mid) return;
    mid = t.id;
    ramp(0, 250, () => {
      if (mid !== t.id || closed) return;
      au.src = `/api/stream/${t.id}`; au.volume = 0;
      au.onloadedmetadata = () => { const d = au.duration; if (isFinite(d) && d > 45 && au.currentTime < 1) au.currentTime = Math.min(60, d * .3); };   // vers le refrain
      au.play().then(() => mid === t.id && !closed && ramp(vol(), 800)).catch(() => { });
    });
  };
  mute();
  root.querySelector('.wr-mute').onclick = () => { muted = !muted; store.set('wrMute', muted); mute(); ramp(vol(), 250); };
  const show = n => {
    if (n < 0) n = 0;
    if (n >= slides.length) return;                     // la dernière reste affichée
    i = n; t0 = performance.now();
    secs.forEach((s, k) => { s.classList.toggle('on', k === i); s.classList.toggle('past', k < i); });
    root.style.setProperty('--c', slides[i].c);
    const fl = root.querySelector('.wr-flash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
    music(slides[i].m);
    bars.forEach((b, k) => b.style.transform = `scaleX(${k < i || (k === i && i === slides.length - 1) ? 1 : 0})`);
    const x = slides[i];
    root.querySelector('.wr-bg').style.setProperty('--c', x.c);
    root.querySelector('.wr-bg').style.backgroundImage = x.img ? `url("${x.img}")` : '';
    secs[i].querySelectorAll('[data-count]').forEach(el => countUp(el, +el.dataset.count, calm ? 0 : 1400));
  };
  const tick = now => {
    if (closed) return;
    if (!held && i < slides.length - 1) {
      const f = Math.min(1, (now - t0) / DUR);
      bars[i].style.transform = `scaleX(${f})`;
      if (f >= 1) show(i + 1);
    }
    raf = requestAnimationFrame(tick);
  };
  const close = () => {
    closed = true; cancelAnimationFrame(raf); document.removeEventListener('keydown', key, true); root.classList.add('out'); setTimeout(() => root.remove(), calm ? 0 : 320);
    ramp(0, 300, () => { au.pause(); au.removeAttribute('src'); au.load(); });
    if (was && P.paused) setTimeout(togglePlay, 250);
  };
  const key = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); show(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); show(i - 1); }
  };
  document.addEventListener('keydown', key, true);
  root.querySelector('.wr-x').onclick = close;
  root.querySelector('.wr-nav.prev').onclick = () => show(i - 1);
  root.querySelector('.wr-nav.next').onclick = () => show(i + 1);
  // appui long : pause (comme les stories)
  root.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; held = true; heldAt = performance.now(); });
  root.addEventListener('pointerup', () => { if (held) { t0 += performance.now() - heldAt; held = false; } });
  root.addEventListener('pointercancel', () => { if (held) { t0 += performance.now() - heldAt; held = false; } });
  root.addEventListener('pointercancel', () => { held = false; });
  // photo de l'artiste n°1 (meilleure que la pochette d'un de ses sons)
  const art = slides.find(x => x.k === 'artist');
  if (art?.aid) mapi(`/api/music/artist/${art.aid}`).then(a => { const u = a?.thumb || a?.thumbnails?.slice(-1)[0]?.url; if (u) { const im = root.querySelector('[data-art] img'); if (im) im.src = u; else root.querySelector('[data-art]').innerHTML = `<img src="${esc(u)}" alt="">`; art.img = u; } }).catch(() => { });
  root.querySelector('[data-wr-share]').onclick = () => shareStory(wrStory(st), `nightloop-wrapped-${st.year}`, `My ${st.year} Wrapped on Nightloop`);
  root.querySelector('[data-wr-play]').onclick = () => { const l = st.topT.map(t => t.t).filter(t => t.id); if (l.length) { playList(l, 0, `Wrapped ${st.year}`); close(); } };
  root.querySelector('[data-wr-again]').onclick = () => show(0);
  show(0);
  raf = requestAnimationFrame(tick);
  root.querySelector('.wr-nav.next').focus({ preventScroll: true });
  store.set('wrSeen', st.year);
  return root;
}
function countUp(el, to, ms) {
  if (!ms) { el.textContent = to.toLocaleString("en-GB"); return; }
  const t0 = performance.now(), ease = x => 1 - Math.pow(1 - x, 3);
  const step = now => { const f = Math.min(1, (now - t0) / ms); el.textContent = Math.round(to * ease(f)).toLocaleString("en-GB"); if (f < 1 && el.isConnected) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

/* ---------- la story à partager (1080×1920) ---------- */
async function wrStory(st) {
  await document.fonts.ready.catch(() => { });
  const cv = document.createElement('canvas'); cv.width = SW; cv.height = SH; const x = cv.getContext('2d');
  const a1 = st.topA[0], hero = a1?.top || st.topT[0]?.t;
  const img = await loadImg(hero ? (hero.sq ? hiRes(hero.thumb, 800) : hero.thumb) : ''), c = hero ? await getColors(hero) : null;
  storyBase(x, img, c);
  x.fillStyle = '#fff'; x.font = 'italic 104px "Instrument Serif", serif'; x.fillText("My Wrapped", 90, 330);
  x.fillStyle = c?.accent || '#c4b5fd'; x.font = '800 150px "Plus Jakarta Sans", sans-serif'; x.fillText(String(st.year), 84, 480);
  x.fillStyle = '#fff'; x.font = '800 170px "Plus Jakarta Sans", sans-serif'; x.fillText(st.minutes.toLocaleString("en-GB"), 80, 700);
  x.fillStyle = 'rgba(255,255,255,.8)'; x.font = '600 44px "Plus Jakarta Sans", sans-serif'; x.fillText("minutes of music", 92, 770);
  const col = (lab, items, X, Y) => {
    x.fillStyle = 'rgba(255,255,255,.6)'; x.font = '600 34px "Plus Jakarta Sans", sans-serif'; x.fillText(lab, X, Y);
    items.slice(0, 5).forEach((s, k) => {
      x.fillStyle = c?.accent || '#a78bfa'; x.font = '800 40px "Plus Jakarta Sans", sans-serif'; x.fillText(String(k + 1), X, Y + 76 + k * 72);
      x.fillStyle = '#fff'; x.font = '700 38px "Plus Jakarta Sans", sans-serif';
      let n = s || ''; const full = n; while (x.measureText(n + (n !== full ? '…' : '')).width > 380 && n.length > 3) n = n.slice(0, -1).trimEnd();
      if (n !== full) n += '…';
      x.fillText(n, X + 46, Y + 76 + k * 72);
    });
  };
  col("My artists", st.topA.map(a => a.name), 90, 880);
  col("My songs", st.topT.map(t => t.t.title || ''), 560, 880);
  x.fillStyle = 'rgba(255,255,255,.10)'; rrect(x, 80, 1340, SW - 160, 300, 44); x.fill();
  x.fillStyle = 'rgba(255,255,255,.65)'; x.font = '600 34px "Plus Jakarta Sans", sans-serif'; x.fillText("My musical vibe", 130, 1410);
  x.fillStyle = '#fff'; x.font = '800 84px "Plus Jakarta Sans", sans-serif'; x.fillText(`${st.aura.emo} ${st.aura.name}`, 126, 1510);
  x.fillStyle = 'rgba(255,255,255,.75)'; x.font = '500 32px "Plus Jakarta Sans", sans-serif';
  let line = '', ly = 1575;
  for (const w of st.aura.txt.split(' ')) { if (x.measureText(line + w).width > SW - 280) { x.fillText(line.trim(), 130, ly); line = ''; ly += 42; if (ly > 1620) break; } line += w + ' '; }
  if (ly <= 1620) x.fillText(line.trim(), 130, ly);
  x.fillStyle = 'rgba(255,255,255,.45)'; x.font = '600 30px "Plus Jakarta Sans", sans-serif'; x.fillText("my year in sound · Nightloop", 90, SH - 90);
  return cv;
}

document.addEventListener('click', e => { if (e.target.closest('[data-wrapped]')) { e.preventDefault(); openWrapped(); } });
