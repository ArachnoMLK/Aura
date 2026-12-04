/* Compare l'ancien Aura et le nouveau moteur sur des auditeurs simulés, aux goûts connus.
   node tests/simulation.js [graines]            (aucune donnée personnelle) */
const Reco = require('../static/reco.js');
const SEEDS = +process.argv[2] || 6, OFF = (process.env.OFF || '').split(',').filter(Boolean), DAYS = +process.env.DAYS || 30;
const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const FRESH = +(process.env.FRESH ?? .7);
const gauss = r => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(6.283 * r());
const G = 8, pick = (l, r) => l[Math.floor(r() * l.length)], sig = x => 1 / (1 + Math.exp(-x));
// 0 rap  1 pop  2 rock  3 électro  4 calme  5 r&b  6 afro  7 classique
const EN = [.75, .6, .85, .9, .2, .45, .7, .15];

function world(r) {
  const arts = Array.from({ length: 260 }, (_, i) => { const g = i % G, v = Array.from({ length: G }, () => .12 * r()); v[g] = 1; if (r() < .35) v[Math.floor(r() * G)] += .5; return { i, name: 'Artiste ' + i, g, v, pop: Math.pow(r(), 2) }; });
  const tracks = []; for (const a of arts) for (let k = 0; k < 12; k++) tracks.push({ id: `t${a.i}_${k}`, title: `T${k}`, artist: a.name, A: a, q: gauss(r) * .5, duration: 150 + Math.floor(r() * 100), au: [EN[a.g] + gauss(r) * .12, EN[a.g] * .5 + gauss(r) * .1, .3 + gauss(r) * .1, 0] });
  const sim = (a, b) => { let s = 0, x = 0, y = 0; for (let i = 0; i < G; i++) { s += a.v[i] * b.v[i]; x += a.v[i] ** 2; y += b.v[i] ** 2; } return s / Math.sqrt(x * y); };
  const nb = arts.map(a => arts.filter(b => b !== a).map(b => [b, sim(a, b) + b.pop * .25 + gauss(r) * .12]).sort((x, y) => y[1] - x[1]).slice(0, 26).map(x => x[0]));
  const by = arts.map(a => tracks.filter(t => t.A === a));
  const memo = new Map(), radio = t => { let l = memo.get(t.id); if (!l) { const q = rng(t.A.i * 100 + +t.id.split('_')[1]); l = []; const s = new Set([t.id]); while (l.length < 38) { const a = q() < .12 ? t.A : nb[t.A.i][Math.floor(Math.pow(q(), 1.4) * 26)], x = pick(by[a.i], q); if (!s.has(x.id)) { s.add(x.id); l.push(x); } } memo.set(t.id, l); } return l; };
  return { arts, tracks, by, radio };
}
const P = (o, d = -1.1) => Array.from({ length: G }, (_, i) => o[i] ?? d);
const RAIN = d => (Math.imul(d + 3, 2654435761) >>> 0) % 10 < 4;
const USERS = {
  'Rap le soir, calme le matin': { pref: (d, h) => h < 12 ? P({ 4: 1.5, 7: .9, 5: .3 }) : P({ 0: 1.6, 6: .6, 5: .2 }) },
  'Goûts stables': { pref: () => P({ 1: 1.3, 5: 1, 6: .4 }) },
  'Goûts qui changent': { pref: d => d < DAYS / 2 ? P({ 2: 1.5, 3: .4 }) : P({ 3: 1.5, 6: .9, 2: -.4 }) },
  'Fête le week-end': { pref: (d, h) => (d % 7 === 5 || d % 7 === 6) ? P({ 3: 1.5, 6: 1 }) : P({ 5: 1.2, 1: .7, 4: .3 }) },
  'Calme quand il pleut': { wx: 1, pref: (d, h) => RAIN(d) ? P({ 4: 1.4, 7: .9 }) : P({ 1: 1.2, 3: 1 }) },
  'Profil vide': { empty: 1, pref: (d, h) => P({ 0: 1.2, 1: .9 }) },
};
function person(u, w, r) {
  const quirk = w.arts.map(() => gauss(r) * .8), last = new Map(); let mood = Array(G).fill(0);
  return {
    newSession() { mood = Array.from({ length: G }, () => gauss(r) * .45); },
    enjoy(t, day, h, now) {                                              // probabilité réelle d'aimer ce titre maintenant
      const p = u.pref(day, h); let s = 0, n = 0; for (let i = 0; i < G; i++) { s += t.A.v[i] * (p[i] + mood[i]); n += t.A.v[i]; }
      const l = last.get(t.id); let f = 0; if (l) f = l.n * .35 * Math.exp(-(now - l.t) / 86400 / 3) + 1.6 * Math.exp(-(now - l.t) / 3600 / 8);
      return sig(1.25 * s / n + quirk[t.A.i] + t.q - f + .25);
    },
    heard(t, now) { const l = last.get(t.id); last.set(t.id, { n: (l ? l.n * Math.exp(-(now - l.t) / 86400 / 5) : 0) + 1, t: now }); },
    quirk,
  };
}
/* ---- anciennes règles d'Aura 1.34, recopiées ---- */
function oldTaste(S, a) { let w = 0; for (const t of S.liked) if (t.artist === a) w += 3; for (const id in S.plays) if (S.by[id].artist === a) w += S.plays[id]; return w; }
function oldSmart(S, list, cur, back, w, r) {
  const inList = new Set(list.map(t => t.id)), weight = t => (S.plays[t.id] || 0) * 2 + 3 + r() * 2;
  const favs = [...list].map(t => [weight(t), t]).sort((x, y) => y[0] - x[0]).slice(0, 12).map(x => x[1]).sort(() => r() - .5), seeds = [];
  for (const t of [cur, ...back.slice(-4).reverse(), ...favs]) if (t && !seeds.includes(t) && seeds.length < 5) seeds.push(t);
  const la = new Map(); list.forEach(t => la.set(t.artist, (la.get(t.artist) || 0) + 1));
  const rec = new Set(S.recents.slice(0, 40).map(t => t.id)), cand = new Map();
  seeds.forEach((s, si) => w.radio(s).forEach((t, pos) => { if (inList.has(t.id)) return; const c = cand.get(t.id) || { t, best: 99, s: new Set() }; c.best = Math.min(c.best, pos); c.s.add(si); cand.set(t.id, c); }));
  const l = [...cand.values()].map(c => [c.s.size * 4 + Math.max(0, 3 - c.best / 8) + Math.min(8, Math.log2(1 + oldTaste(S, c.t.artist)) * 2) + Math.min(5, (la.get(c.t.artist) || 0) * 1.2) - (rec.has(c.t.id) ? 4 : 0) + r() * 1.5, c.t]).sort((a, b) => b[0] - a[0]);
  const n = new Map(), out = []; for (const [, t] of l) { const k = n.get(t.artist) || 0; if (k < 2) { n.set(t.artist, k + 1); out.push(t); } } return out.slice(0, 24);
}
/* ---- une vie d'auditeur : 2 sessions par jour. mode = radio automatique, aléatoire intelligent ou accueil ---- */
function live(name, u, engine, surface, seed) {
  const r = rng(seed * 7919 + 13), w = world(rng(seed)), me = person(u, w, rng(seed + 500)), S = { liked: [], plays: {}, recents: [], by: {} };
  w.tracks.forEach(t => S.by[t.id] = t);
  if (!u.empty) { const l = w.tracks.map(t => [Math.max(me.enjoy(t, 0, 9, 0), me.enjoy(t, 0, 20, 0), me.enjoy(t, 5, 20, 0)) + r() * .35, t]).sort((a, b) => b[0] - a[0]).slice(0, 700).map(x => x[1]); const keep = new Set(); while (keep.size < 250) keep.add(pick(l, r)); S.liked = [...keep]; }
  const graph = {}, see = (t, l) => { const a = Reco.main(t.artist), g = graph[a] = graph[a] || {}; l.forEach(x => { const b = Reco.main(x.artist); if (b !== a) g[b] = (g[b] || 0) + 1; }); };
  for (const t of S.liked.slice(0, 60)) see(t, w.radio(t));
  const strip = t => ({ id: t.id, title: t.title, artist: t.artist, duration: t.duration });
  const M = engine === 'new' ? new Reco.Model({ liked: S.liked.map(strip), graph, off: Object.fromEntries(OFF.map(k => [k, 1])) }) : null;
  const T0 = new Date(2026, 8, 7).getTime() / 1000; let good = 0, n = 0, enj = 0, disc = 0, uniq = new Set(), late = 0, ln = 0;
  for (let d = 0; d < DAYS; d++) for (const h of [8, 20]) {
    me.newSession(); let now = T0 + d * 86400 + h * 3600, queue = [], back = [], cur = null, why = 'c';
    const c0 = u.empty && !S.liked.length ? w.tracks : S.liked, choice = Array.from({ length: 25 }, () => pick(c0, r)).map(t => [me.enjoy(t, d, h, now), t]).sort((a, b) => b[0] - a[0])[0][1];
    let next = choice; const order = [...S.liked].sort(() => r() - .5);
    for (let k = 0; k < 16; k++) {
      const t = next; if (!t) break;
      const p = me.enjoy(t, d, h, now), ok = r() < p, known = !!S.plays[t.id] || S.liked.includes(t);
      const sec = ok ? t.duration : 8 + r() * 25;
      if (k) { n++; enj += p; good += ok; if (!known && ok) disc++; uniq.add(t.id); if (d >= DAYS * .6) { late += p; ln++; } }
      S.plays[t.id] = (S.plays[t.id] || 0) + 1; S.recents = [t, ...S.recents.filter(x => x !== t)].slice(0, 60); back.push(t);
      if (M) { M.learnMeta({ ...strip(t), au: t.au }); M.add({ k: 'p', i: d + '_' + k, x: t.id, t: now, s: sec, d: t.duration, e: ok ? 'e' : 'n', m: k ? 0 : 1, wx: RAIN(d) ? 61 : 0, tp: 15, dv: d % 3 ? 'pc' : 'phone' }); }
      if (ok && p > .8 && r() < .12 && !S.liked.includes(t)) { S.liked.push(t); if (M) { M.liked.add(t.id); M.add({ k: 'f', f: 'like', x: t.id, t: now }); } }
      me.heard(t, now); now += sec; cur = t;
      const C = { t: now, wx: RAIN(d) ? 61 : 0, tp: 15, dv: pick(['pc', 'phone'], r) };
      if (surface === 'radio') {
        if (!M) { if (!queue.length) queue = w.radio(cur).filter(x => !back.includes(x)).slice(0, 25); next = queue.shift(); }
        else {
          if (k % 8 === 0) { const l = w.radio(ok || !back.lastOk ? cur : back.lastOk); see(cur, l); queue.push(...l); }
          if (ok) back.lastOk = cur;
          queue = queue.filter((x, i) => !back.includes(x) && queue.indexOf(x) === i); next = M.rank(queue.map(strip), C, { n: 1, rnd: r, fresh: FRESH })[0]?.t; next = next && S.by[next.id];
        }
      } else if (surface === 'smart') {                                  // 3 titres likés, puis 1 suggestion
        if (S.liked.length < 4) { next = M ? S.by[M.rank(w.radio(cur).map(strip), C, { n: 1, rnd: r })[0].t.id] : w.radio(cur).find(x => !back.includes(x)); continue; }
        const sg = k % 4 === 3; if (order.filter(x => !back.includes(x)).length < 2) order.push(...S.liked.filter(x => !back.includes(x) && !order.includes(x))); if (!order.length) { next = w.radio(cur).find(x => !back.includes(x)); continue; }
        if (!M) next = sg ? (queue.length ? queue : queue = oldSmart(S, S.liked, cur, back, w, r)).shift() : order.pop();
        else if (sg) { const c = [...new Set([cur, ...back.slice(-4), ...M.rank(S.liked.map(strip), C, { n: 4, rnd: r }).map(x => S.by[x.t.id])].slice(0, 6).flatMap(x => w.radio(x)))].filter(x => !S.liked.includes(x) && !back.includes(x)); next = S.by[M.rank(c.map(strip), C, { n: 1, rnd: r })[0].t.id]; }
        else { const win = order.filter(x => !back.includes(x)).slice(-40); if (!win.length) { next = w.radio(cur).find(x => !back.includes(x)); continue; } next = S.by[M.rank(win.map(strip), C, { n: 1, rnd: r, explore: .5 })[0].t.id]; order.splice(order.indexOf(next), 1); }
      } else {                                                            // accueil : une rangée proposée d'un coup
        if (!queue.length) {
          const pool = [...new Set([...S.liked, ...S.recents])];
          if (!M) { const top = Object.entries(S.plays).sort((a, b) => b[1] - a[1]).slice(0, 12).map(x => S.by[x[0]]); queue = [...S.recents.slice(0, 5), ...w.radio(S.recents[0]).slice(0, 6), ...top.slice(0, 5)].sort(() => r() - .5); }
          else { const fresh = M.rank(pool.map(strip), C, { n: 6, rnd: r }).flatMap(x => w.radio(S.by[x.t.id])); queue = M.rank([...pool, ...fresh].map(strip), C, { n: 16, mix: 1, rnd: r }).map(x => S.by[x.t.id]); }
        }
        next = queue.shift();
      }
    }
  }
  return { ok: good / n, enj: enj / n, late: late / ln, disc: disc / n, uniq: uniq.size / n, M };
}
module.exports = { live, USERS, world, rng };
if (require.main === module && process.env.ABL) {                        // ce que chaque famille d'indices apporte
  const run = off => { OFF.length = 0; OFF.push(...off); let g = 0, n = 0; for (const u of Object.values(USERS)) for (const sf of ['radio', 'smart', 'home']) for (let s = 1; s <= SEEDS; s++) { g += live('', u, 'new', sf, s).enj; n++; } return g / n * 100; };
  const all = run([]); console.log('Tout'.padEnd(12), all.toFixed(2), '%');
  for (const k of [...new Set(Reco.FEATS.map(f => f[2]).filter(Boolean))]) console.log(('sans ' + k).padEnd(16), (run([k]) - all).toFixed(2));
} else if (require.main === module) {
  const pc = x => (x * 100).toFixed(1).padStart(5) + ' %';
  console.log('Titres écoutés en entier (hors premier titre, choisi par la personne)\n');
  console.log('Profil'.padEnd(30), 'Endroit'.padEnd(8), 'Ancien ', 'Nouveau', ' Écart', '  | découvertes réussies', '| titres différents');
  let tot = [0, 0, 0];
  for (const [name, u] of Object.entries(USERS)) for (const sf of ['radio', 'smart', 'home']) {
    const a = { ok: 0, disc: 0, uniq: 0 }, b = { ok: 0, disc: 0, uniq: 0 };
    for (let s = 1; s <= SEEDS; s++) { const x = live(name, u, 'old', sf, s), y = live(name, u, 'new', sf, s); for (const k in a) { a[k] += x[k] / SEEDS; b[k] += y[k] / SEEDS; } }
    tot[0] += a.ok; tot[1] += b.ok; tot[2]++;
    console.log(name.padEnd(30), sf.padEnd(8), pc(a.ok), pc(b.ok), ((b.ok - a.ok) * 100).toFixed(1).padStart(6), '  |', pc(a.disc), '→', pc(b.disc), '  |', pc(a.uniq), '→', pc(b.uniq));
  }
  console.log('\nMoyenne'.padEnd(40), pc(tot[0] / tot[2]), pc(tot[1] / tot[2]));
}
