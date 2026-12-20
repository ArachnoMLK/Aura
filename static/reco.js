/* =====================================================================
   AURA — moteur de recommandation (calcul pur : ni page, ni réseau).
   Le journal d'écoutes est relu dans l'ordre. À chaque titre, le moteur
   devine d'abord si tu vas l'écouter en entier, puis regarde ce qui s'est
   vraiment passé et corrige l'importance de chaque indice. Un indice qui
   n'aide pas garde donc un poids proche de zéro.
     écoute    { i, k:'p', t, x:titre, s:secondes, d:durée, e:fin, o:origine, m:choisi, dv, ou, of, wx, tp, id, j, v, r }
     fiche     { i, k:'m', t, x, n:titre, a:artiste, ai, al, ad, d, th, sq, vt, y, lg, au:[énergie, aigus, basses, tempo] }
     avis      { i, k:'f', t, x, f:'like|unlike|pl|dl|share|lyr|vote|less|lessA|more|ign' }
     réglages  { i, k:'s', t, off:{…}, city:{…} }        effacement { i, k:'x', t }
   ===================================================================== */
'use strict';
const Reco = (() => {
  const DIM = 64, DAY = 86400;
  const fold = x => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const main = a => fold(String(a || '').split(/\s*(?:,|&|\sx\s|\sfeat\.?|\sft\.?|\set\s|\(avec)\s*/i)[0]);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const sig = x => 1 / (1 + Math.exp(-x));

  /* ---------- moments ---------- */
  const SLOTS = ['la nuit', 'le matin', 'le midi', 'l\'après-midi', 'le soir', 'tard le soir'];
  const slot = h => h < 5 ? 0 : h < 11 ? 1 : h < 14 ? 2 : h < 18 ? 3 : h < 22 ? 4 : 5;
  function easter(y) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114; return new Date(y, Math.floor(n / 31) - 1, n % 31 + 1); }
  /** jours fériés, été, Toussaint et fêtes de fin d'année (l'hiver et le printemps changent selon la zone) */
  function holiday(d) {
    const m = d.getMonth() + 1, j = d.getDate();
    if (m === 7 || m === 8 || m === 12 && j >= 20 || m === 1 && j <= 3 || m === 10 && j >= 18 || m === 11 && j <= 2) return 1;
    if (['5-1', '5-8', '11-1', '11-11'].includes(m + '-' + j)) return 1;
    const k = Math.round((new Date(d.getFullYear(), d.getMonth(), j) - easter(d.getFullYear())) / 864e5);
    return [1, 39, 50].includes(k) ? 1 : 0;
  }
  const weather = (code, temp) => code == null ? null : code >= 71 && code <= 77 || code === 85 || code === 86 ? 'neige' : code >= 51 ? 'pluie' : temp >= 25 ? 'chaud' : temp <= 6 ? 'froid' : code >= 2 ? 'gris' : 'soleil';
  /** situation → une case par famille d'indices (null = inconnu) */
  function ctxOf(e) {
    const d = new Date(e.t * 1000), w = d.getDay();
    return { time: slot(d.getHours()), day: holiday(d) ? 'v' : w === 0 || w === 6 ? 'w' : 's', dev: (e.dv || '') + (e.ou || '') || null, wx: weather(e.wx, e.tp), sea: Math.floor(((d.getMonth() + 1) % 12) / 3) };
  }
  const DIMS = ['time', 'day', 'dev', 'wx', 'sea'];

  /* ---------- indices ---------- */
  //              nom      poids de départ    famille (pour les réglages et les tests)
  const FEATS = [
    ['bias', .1, ''], ['like', .7, 'avis'], ['track', 1.1, 'ecoute'], ['artist', 1.9, 'ecoute'], ['near', 1.1, 'proches'],
    ['fam', .15, 'ecoute'], ['tired', -1.1, 'ecoute'], ['week', -.35, 'ecoute'],
    ['time', 1.4, 'moment'], ['day', .8, 'moment'], ['dev', .4, 'appareil'], ['wx', .6, 'meteo'], ['sea', .2, 'moment'],
    ['sess', 1.5, 'session'], ['skip', -1.2, 'session'], ['mood', .6, 'son'], ['moodT', .3, 'son'], ['next', .35, 'session'],
    ['follow', .4, 'avis'], ['lang', .25, 'musique'], ['year', .15, 'musique'], ['len', .1, 'musique'], ['pop', 0, 'musique'],
  ];
  const NF = FEATS.length, IX = Object.fromEntries(FEATS.map((f, i) => [f[0], i]));

  /* ---------- empreinte d'artiste : deux artistes qu'on retrouve aux mêmes endroits se ressemblent ---------- */
  const sigs = new Map();
  function signature(name) {
    let v = sigs.get(name); if (v) return v;
    let h = 2166136261; for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
    v = new Float32Array(DIM);
    for (let i = 0; i < DIM; i++) { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; v[i] = (h & 1 ? 1 : -1) / Math.sqrt(DIM); }
    sigs.set(name, v); return v;
  }
  const dot = (a, b) => { let s = 0; for (let i = 0; i < DIM; i++) s += a[i] * b[i]; return s; };

  class Model {
    /** lib : { liked:[titres], playlists:[[titres]], follows:[noms], graph:{artiste:{voisin:poids}}, plays:{id:n}, off:{famille:1} } */
    constructor(lib = {}) {
      this.off = lib.off || {}; this.meta = new Map(); this.tr = new Map(); this.ar = new Map();
      this.w = new Float64Array(NF); this.g2 = new Float64Array(NF).fill(1); this.prior = new Float64Array(NF);
      FEATS.forEach((f, i) => { this.prior[i] = this.w[i] = f[1]; });
      this.n = 0; this.loss = 0; this.lossBase = 0; this.sum = 0; this.base = .62;
      this.prof = {}; for (const d of DIMS) this.prof[d] = new Map();
      this.all = { v: new Float32Array(DIM), n: 0 };
      this.sess = []; this.lastT = 0; this.prev = null; this.trans = new Map();
      this.lang = new Map(); this.yr = { m: 0, v: 400, n: 0 }; this.ln = { m: 200, n: 0 };
      this.au = { m: [0, 0, 0, 0], v: [1, 1, 1, 1], n: 0 }; this.auT = SLOTS.map(() => ({ m: [0, 0, 0, 0], n: 0 }));
      this.less = new Map(); this.disc = { g: 3, b: 2 };
      this.graph = lib.graph || {}; this.vec = new Map(); this.knn = null;
      this.liked = new Set(); this.follow = new Set((lib.follows || []).map(fold));
      this.co = new Map();
      for (const t of lib.liked || []) { this.liked.add(t.id); this.learnMeta(t); const a = this.A(main(t.artist)); a.lk++; }
      for (const p of lib.playlists || []) {
        const as = [...new Set(p.map(t => main(t.artist)))].slice(0, 80); for (const t of p) { this.learnMeta(t); this.A(main(t.artist)).lk += .6; }
        if (as.length <= 40) for (const a of as) for (const b of as) if (a !== b) this.link(a, b, 1 / Math.sqrt(as.length));
      }
      this.old = lib.plays || {};
    }
    learnMeta(t) {
      if (!t?.id) return; const o = this.meta.get(t.id) || {};
      this.meta.set(t.id, { ...o, ...t, art: main(t.artist || o.artist) });
    }
    link(a, b, w) { if (!a || !b || a === b) return; let m = this.co.get(a); if (!m) this.co.set(a, m = new Map()); m.set(b, (m.get(b) || 0) + w); }
    T(id) { let x = this.tr.get(id); if (!x) this.tr.set(id, x = { g: 0, b: 0, n: 0, at: 0, last: 0, wk: 0, wkAt: 0, sk: 0 }); return x; }
    A(k) { let x = this.ar.get(k); if (!x) this.ar.set(k, x = { g: 0, b: 0, n: 0, at: 0, last: 0, lk: 0 }); return x; }
    /** vieillissement : un goût d'il y a 4 mois compte deux fois moins */
    age(x, t, half) { if (x.at && t > x.at) { const f = Math.pow(.5, (t - x.at) / DAY / half); x.g *= f; x.b *= f; } x.at = Math.max(x.at, t); }
    vecOf(art) {
      let v = this.vec.get(art); if (v) return v;
      v = new Float32Array(DIM); const add = (n, w) => { const s = signature(n); for (let i = 0; i < DIM; i++) v[i] += s[i] * w; };
      add(art, 1.1);
      const nb = this.graph[art], co = this.co.get(art);
      const put = (es, k) => { let tot = 0; for (const [, w] of es) tot += w * w; tot = Math.sqrt(tot) || 1; for (const [n, w] of es) add(n, k * w / tot); };
      if (nb) put(Object.entries(nb), 2.2);
      if (co) put([...co].sort((a, b) => b[1] - a[1]).slice(0, 40), 1.1);
      const n = Math.sqrt(dot(v, v)) || 1; for (let i = 0; i < DIM; i++) v[i] /= n;
      this.vec.set(art, v); return v;
    }
    artAff(art, t) {                                   // −1 … 1, prudent tant qu'il y a peu d'écoutes
      const a = this.ar.get(art); if (!a) return 0;
      const f = a.at && t > a.at ? Math.pow(.5, (t - a.at) / DAY / 120) : 1, lk = Math.min(6, a.lk) * .6;
      const g = a.g * f + lk, b = a.b * f; return ((g + this.base * 2) / (g + b + 2) - this.base) * 2 * Math.min(1, .45 + (g + b) / 10);
    }
    /** −1 … 1 : artiste rare ou qu'on retrouve partout dans les titres similaires */
    popOf(art) {
      if (!this.pop || this.n - this.pop.n > 200) {
        const c = new Map(); for (const a in this.graph) for (const b in this.graph[a]) c.set(b, (c.get(b) || 0) + 1);
        const l = [...c.values()].sort((x, y) => x - y); this.pop = { n: this.n, c, seeds: Object.keys(this.graph).length, top: Math.log1p(l[Math.floor(l.length * .97)] || 1) };
      }
      return this.pop.seeds < 15 ? 0 : clamp(Math.log1p(this.pop.c.get(art) || 0) / this.pop.top * 2 - 1, -1, 1);
    }
    neighbours(t) {
      if (this.knn && this.n - this.knn.n < 25) return this.knn.l;
      const l = []; for (const [k, a] of this.ar) { const w = this.artAff(k, t), m = a.g + a.b + a.lk; if (Math.abs(w) > .05 && m > .8) l.push([k, w * Math.min(1, m / 4), m]); }
      l.sort((x, y) => Math.abs(y[1]) * Math.log(2 + y[2]) - Math.abs(x[1]) * Math.log(2 + x[2]));
      this.knn = { n: this.n, l: l.slice(0, 90).map(([k, w]) => [k, w, this.vecOf(k)]) }; return this.knn.l;
    }
    near(art, v, t) {                                  // goût pour les artistes qui ressemblent à celui-ci
      let s = 0, n = .9; for (const [k, w, u] of this.neighbours(t)) { if (k === art) continue; const c = dot(v, u); if (c > .36) { const q = (c - .36) * 1.5; s += q * w; n += q; } }
      return s / n * 1.6;
    }
    auFit(au, ref) { if (!au || !ref || ref.n < 3 || this.au.n < 8) return 0; let d = 0; for (let i = 0; i < 4; i++) { const s = Math.sqrt(this.au.v[i]) || 1, z = i === 3 && !au[3] ? 0 : (au[i] - ref.m[i]) / s; d += Math.min(4, z * z); } return clamp(1 - d / 5, -1, 1); }
    /** tous les indices pour ce titre, dans cette situation */
    feats(id, m, c, t, sess = this.sess) {
      const f = new Float64Array(NF), art = m.art, v = this.vecOf(art), x = this.tr.get(id);
      f[0] = 1; f[1] = this.liked.has(id) ? 1 : 0;
      if (x) {
        const a = x.at && t > x.at ? Math.pow(.5, (t - x.at) / DAY / 90) : 1, g = x.g * a, b = x.b * a;
        f[IX.track] = ((g + this.base * 2) / (g + b + 2) - this.base) * 2;
        f[IX.fam] = Math.min(1.5, Math.log1p(x.n) / 2);
        if (x.last) { const h = (t - x.last) / 3600; f[IX.tired] = Math.exp(-h / 10); f[IX.week] = Math.min(1.5, x.wk * Math.pow(.5, (t - x.wkAt) / DAY / 4) / 5); }
      } else if (this.old[id]) f[IX.fam] = Math.min(1.5, Math.log1p(this.old[id]) / 2);
      f[IX.artist] = this.artAff(art, t); f[IX.near] = this.near(art, v, t);
      f[IX.follow] = this.follow.has(art) ? 1 : 0;
      if (this.all.n > 6) {
        const base = dot(v, this.all.v) / this.all.n;
        for (const d of DIMS) { const p = c[d] == null ? null : this.prof[d].get(c[d]); if (p && p.n > .5) f[IX[d]] = clamp((dot(v, p.v) / p.n - base) * 4, -1.5, 1.5) * p.n / (p.n + 10); }
      }
      let gp = 0, gn = 0, sp = 0, sn = 0, k = 1;       // ambiance de la session : ce que tu gardes, ce que tu passes
      for (let i = sess.length - 1; i >= 0 && k > .15; i--, k *= .78) { const s = sess[i], q = Math.max(0, dot(v, s.v)) + (s.art === art ? .15 : 0); if (s.y > .5) { gp += k * q; gn += k; } else { sp += k * q; sn += k; } }
      const all = gn + sn || 1; f[IX.sess] = gn ? (gp / gn - .35) * gn / (all + .6) : 0; f[IX.skip] = sn ? Math.max(0, sp / sn - .2) * sn / (all + .4) * 1.5 : 0;
      if (m.au) {
        const ok = sess.filter(s => s.au && s.y > .5).slice(-4), ko = sess.filter(s => s.au && s.y <= .5).slice(-3), mean = l => ({ n: 3, m: [0, 1, 2, 3].map(i => l.reduce((a, s) => a + s.au[i], 0) / l.length) });
        f[IX.mood] = (ok.length ? this.auFit(m.au, mean(ok)) : 0) - (ko.length > 1 ? this.auFit(m.au, mean(ko)) : 0);
        f[IX.moodT] = this.auFit(m.au, this.auT[c.time]);
      }
      if (this.prev) { const q = this.trans.get(this.prev + '|' + art); if (q) f[IX.next] = q / (Math.abs(q) + 1.5); }
      if (m.lg) { const l = this.lang.get(m.lg); if (l) f[IX.lang] = ((l[0] + 3) / (l[0] + l[1] + 5) - this.base) * 2; }
      if (m.y && this.yr.n > 8) f[IX.year] = clamp(1 - Math.abs(m.y - this.yr.m) / (Math.sqrt(this.yr.v) + 3), -1, 1);
      if (m.duration && this.ln.n > 15) f[IX.len] = clamp(1 - Math.abs(m.duration - this.ln.m) / 90, -1, 1);
      f[IX.pop] = this.popOf(art);
      for (let i = 1; i < NF; i++) if (this.off[FEATS[i][2]]) f[i] = 0;
      return f;
    }
    z(f) { let s = 0; for (let i = 0; i < NF; i++) s += this.w[i] * f[i]; return s; }
    /** écoute → [plaisir 0…1, confiance 0…1]. Passer un titre aimé = « pas maintenant », pas « je n'aime pas ». */
    static outcome(e) {
      const d = e.d || 200, r = clamp(e.s / d, 0, 1.3); let y, w;
      if (e.e === 'e' && r > .35 || r >= .85) { y = 1; w = 1; }
      else if (e.e === 'e') { y = .4; w = .3; }                                         // avancé jusqu'à la fin
      else if (e.e === 'q') { y = r > .4 ? .8 : .55; w = .25; }                        // appli fermée, arrêt : ne veut rien dire
      else if (e.s < 35 || r < .2) { y = 0; w = e.e === 'c' ? .7 : 1; }
      else if (r < .5) { y = .25; w = .7; } else { y = .75; w = .7; }
      if (e.r) { y = Math.min(1, y + .1 * e.r); w *= 1.15; }
      if (e.k2 === 'h') w *= .75;                                                       // ancien historique, moins précis
      if (e.j) w *= .5;                                                                 // Jam : tu n'es pas seul à choisir
      if (e.id > 30) w *= y > .5 ? Math.max(.1, 1 - (e.id - 30) / 90) : 1;              // ça tourne sans toi
      if (e.v === 0) w *= .3;
      return [y, w];
    }
    add(e) {
      if (e.k === 'm') return this.learnMeta({ id: e.x, ...(e.n ? { title: e.n, artist: e.a, artistId: e.ai, album: e.al, albumId: e.ad, duration: e.d, thumb: e.th, sq: e.sq, vt: e.vt } : {}), ...(e.y ? { y: e.y } : {}), ...(e.lg ? { lg: e.lg } : {}), ...(e.au ? { au: e.au } : {}) });
      if (e.k === 'f') return this.feedback(e);
      if (e.k !== 'p' || e.e === 'n' && e.s < 1 && e.k2 !== 'h') return;          // passé avant d'avoir joué (ou saut dû à une panne) : ce n'est pas un avis
      const m = this.meta.get(e.x); if (!m) return;
      const t = e.t, c = ctxOf(e), [y, w] = Model.outcome(e);
      if (t - this.lastT > 2700) { this.sess = []; this.prev = null; }
      // 1) deviner, 2) comparer, 3) corriger les poids
      const f = this.feats(e.x, m, c, t), p = sig(this.z(f)), err = (y - p) * w;
      this.last = { p, y, w };
      if (this.n > 12) { this.loss -= w * (y * Math.log(p + 1e-6) + (1 - y) * Math.log(1 - p + 1e-6)); this.lossBase -= w * (y * Math.log(this.base + 1e-6) + (1 - y) * Math.log(1 - this.base + 1e-6)); this.sum += w; }
      for (let i = 0; i < NF; i++) {
        if (!f[i]) continue;
        const g = err * f[i] - .004 * (this.w[i] - this.prior[i]); this.g2[i] += g * g; this.w[i] += .12 * g / Math.sqrt(this.g2[i]);
      }
      this.learn(e, m, c, t, y, w); this.n++;
    }
    learn(e, m, c, t, y, w) {
      const x = this.T(e.x), a = this.A(m.art), v = this.vecOf(m.art), fan = this.liked.has(e.x) || x.g > 2.5;
      this.age(x, t, 90); this.age(a, t, 120);
      const neg = (1 - y) * w * (fan ? .35 : 1);
      x.g += y * w; x.b += neg; x.n++; x.wk = x.wk * Math.pow(.5, (t - (x.wkAt || t)) / DAY / 4) + 1; x.wkAt = t; x.last = Math.max(x.last, t); if (y < .3) x.sk = t;
      a.g += y * w; a.b += neg * .7; a.n++; a.last = t;
      this.base += .01 * w * (y - this.base);
      const s = (y - .35) * w, put = (p) => { const k = .997; p.n *= k; for (let i = 0; i < DIM; i++) p.v[i] = p.v[i] * k + (s > 0 ? v[i] * s : 0); if (s > 0) p.n += s; };
      put(this.all);
      for (const d of DIMS) if (c[d] != null) { let p = this.prof[d].get(c[d]); if (!p) this.prof[d].set(c[d], p = { v: new Float32Array(DIM), n: 0 }); put(p); }
      if (this.prev && this.prev !== m.art) { const k = this.prev + '|' + m.art; this.trans.set(k, (this.trans.get(k) || 0) + (y - .5) * w); if (y > .6) { this.link(this.prev, m.art, .4); this.link(m.art, this.prev, .4); } }
      if (y > .5) this.prev = m.art;
      this.sess.push({ v, y, art: m.art, au: m.au, x: e.x }); if (this.sess.length > 12) this.sess.shift();
      if (m.lg) { const l = this.lang.get(m.lg) || [0, 0]; l[y > .5 ? 0 : 1] += w; this.lang.set(m.lg, l); }
      if (y > .5) {
        if (m.y) { const q = this.yr; q.n++; const d = m.y - q.m, k = Math.max(.02, 1 / q.n); q.m += d * k; q.v += (d * d - q.v) * k; }
        if (m.duration) { const q = this.ln; q.n++; q.m += (m.duration - q.m) * Math.max(.02, 1 / q.n); }
        if (m.au) { for (const q of [this.au, this.auT[c.time]]) { q.n++; const k = Math.max(.03, 1 / q.n); for (let i = 0; i < 4; i++) { const d = m.au[i] - q.m[i]; q.m[i] += d * k; if (q.v) q.v[i] += (d * d - q.v[i]) * k; } } }
      }
      if (x.n === 1 && !this.liked.has(e.x) && !e.m) { this.disc.g = this.disc.g * .98 + y * w; this.disc.b = this.disc.b * .98 + (1 - y) * w; }
      this.lastT = t + (e.s || 0);
    }
    feedback(e) {
      const m = this.meta.get(e.x), art = m?.art || e.art, t = e.t;
      if (e.f === 'lessA') { if (art) this.less.set('a:' + art, t); return; }
      if (!e.x) return;
      if (e.f === 'less') { this.less.set('t:' + e.x, t); if (art) { const a = this.A(art); this.age(a, t, 120); a.b += 1.2; } return; }
      if (e.f === 'more') { this.less.delete('t:' + e.x); if (art) this.less.delete('a:' + art); }
      const k = { like: 2, unlike: -2, pl: 1.6, dl: 1, share: 1.6, lyr: .4, vote: 1, unvote: -.8, more: 2, ign: -.12 }[e.f]; if (!k) return;
      const x = this.T(e.x); this.age(x, t, 90); if (k > 0) x.g += k; else x.b -= k;
      if (art) { const a = this.A(art); this.age(a, t, 120); if (k > 0) a.g += k * .6; else a.b -= k * .4; }
    }
    /** « moins comme ça » : s'estompe en 2 mois pour un artiste, reste presque entier pour un titre */
    malus(id, art, t) { const a = this.less.get('t:' + id), b = this.less.get('a:' + art); return (a ? 5 * Math.pow(.5, (t - a) / DAY / 365) : 0) + (b ? 4 * Math.pow(.5, (t - b) / DAY / 60) : 0); }
    score(tr, now) {
      const m = this.meta.get(tr.id)?.art ? this.meta.get(tr.id) : { ...tr, art: main(tr.artist) }, f = this.feats(tr.id, m, now.c || (now.c = ctxOf(now)), now.t);
      return { t: tr, art: m.art, f, z: this.z(f) - this.malus(tr.id, m.art, now.t) };
    }
    kind(id, t) { const x = this.tr.get(id), n = (x?.n || 0) + (this.old[id] || 0), lk = this.liked.has(id); return !lk && n === 0 ? 'new' : (lk || x && x.g > 1.2 || n > 3) && x?.last && t - x.last > 21 * DAY ? 'lost' : 'known'; }
    /** classe des titres pour maintenant (le hasard sert surtout aux découvertes). o : { n, explore, perArtist, mix, rnd, rel:{id:bonus} } */
    rank(list, now, o = {}) {
      const rnd = o.rnd || Math.random, seen = new Set(), l = [];
      for (const t of list) { if (!t?.id || seen.has(t.id) || t.ep) continue; seen.add(t.id); const s = this.score(t, now); s.k = this.kind(t.id, now.t); s.z += (o.rel?.[t.id] || 0) + (s.k === 'new' ? o.fresh || 0 : 0) + (o.explore ?? .35) * (s.k === 'new' ? .8 : .4) * (-Math.log(-Math.log(rnd() * .9998 + .0001)) - .577); l.push(s); }
      l.sort((a, b) => b.z - a.z);
      const n = o.n || l.length, out = [], cnt = new Map(), cap = o.perArtist || 3, pool = l.slice(0, Math.max(60, n * 4)), vs = [];
      const q = o.mix ? this.share() : null, got = { new: 0, lost: 0, known: 0 };
      while (out.length < n && pool.length) {                // variété : on évite deux titres trop proches à la suite
        let bi = -1, bz = -1e9;
        for (let i = 0; i < pool.length; i++) {
          const s = pool[i], c = cnt.get(s.art) || 0; if (c >= cap) continue;
          let d = c * .35; const v = this.vecOf(s.art); for (let k = Math.max(0, vs.length - 3); k < vs.length; k++) d += Math.max(0, dot(v, vs[k]) - .6) * .5;
          if (out.length && out[out.length - 1].art === s.art) d += .8;
          if (q) d += clamp((got[s.k] / (out.length + 1) - q[s.k]) * 3, -.9, 1.5);
          if (s.z - d > bz) { bz = s.z - d; bi = i; }
        }
        if (bi < 0) break;
        const s = pool.splice(bi, 1)[0]; out.push(s); got[s.k]++; cnt.set(s.art, (cnt.get(s.art) || 0) + 1); vs.push(this.vecOf(s.art));
      }
      return out;
    }
    /** part de découvertes : monte si tu les écoutes, baisse si tu les passes */
    share() { const d = .5 + .2 * clamp((this.disc.g / (this.disc.g + this.disc.b) - .2) / .5, 0, 1); return { new: d, lost: .12, known: .88 - d }; }
    /** used : raisons déjà affichées dans la même rangée, pour ne pas répéter la même dix fois */
    why(s, now, used = {}) {
      const g = k => this.w[IX[k]] * s.f[IX[k]], c = now.c || ctxOf(now), o = [], n = this.ar.get(s.art)?.n || 0;
      const A = (s.t.artist || '').split(/\s*[,&]\s*/)[0];
      if (s.k === 'lost') o.push([.75, "Tu l'aimais, pas écouté depuis un moment"]);
      o.push([g('time') * 1.6, `Dans l'esprit de ce que tu écoutes ${SLOTS[c.time]}`], [g('day') * 1.4, c.day === 's' ? 'Tu écoutes ça en semaine' : c.day === 'v' ? 'Tu écoutes ça en vacances' : 'Tu écoutes ça le week-end'],
        [g('wx') * 1.4, { pluie: 'Va bien avec la pluie', neige: 'Va bien avec la neige', soleil: 'Va bien avec le soleil', chaud: 'Pour les journées chaudes', froid: 'Pour les journées froides', gris: 'Va bien avec un ciel gris' }[c.wx] || ''],
        [g('sess') * 1.1, 'Dans l\'ambiance du moment'], [g('artist') * .9, n >= 5 ? `Tu écoutes souvent ${A}` : `Tu aimes ${A}`, 'a'], [g('follow'), `Tu suis ${A}`]);
      if (s.k === 'new') { let b = null, bc = .2; const v = this.vecOf(s.art); for (const [k, w, u] of this.neighbours(now.t)) if (w > .1 && k !== s.art && (this.graph[k]?.[s.art] || this.graph[s.art]?.[k] || this.co.get(k)?.get(s.art) > .3)) { const q = dot(v, u) * (1 + w * .3); if (q > bc) { bc = q; b = k; } } const n = b && this.names?.(b); if (n) o.push([.5 + g('near') * .6, `Proche de ${n}`, 'n']); }
      for (const y of o) y[0] -= (used[y[2] || y[1]] || 0) * .3;
      o.sort((a, b) => b[0] - a[0]); const r = o.find(y => y[0] > .12 && y[1]); if (r) used[r[2] || r[1]] = (used[r[2] || r[1]] || 0) + 1;
      return r ? r[1] : s.k === 'new' ? 'À découvrir' : this.liked.has(s.t.id) ? 'Dans tes titres likés' : 'Déjà écouté';
    }
    /** importance apprise de chaque famille d'indices (pour les réglages) */
    weights() { const o = {}; FEATS.forEach(([n, , g], i) => { if (g) o[g] = (o[g] || 0) + Math.abs(this.w[i]); }); return o; }
    tops(t, n = 12) { return [...this.ar].map(([k, a]) => [k, this.artAff(k, t) * Math.log(2 + a.g + a.lk), a.n]).filter(x => x[1] > .1).sort((a, b) => b[1] - a[1]).slice(0, n); }
    /** artistes typiques d'une case (ex. le soir) */
    typical(dim, key, t, n = 3) { const p = this.prof[dim].get(key); if (!p || p.n < 4 || this.all.n < 10) return []; return this.tops(t, 80).map(([k, w]) => { const v = this.vecOf(k); return [k, (dot(v, p.v) / p.n - dot(v, this.all.v) / this.all.n) * 3 + w * .15]; }).sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]); }
  }

  /** mêle découvertes et titres connus sans rythme régulier : jamais plus de 2 connus ni 3 découvertes d'affilée (s'il en reste), ni deux fois le même artiste à la suite */
  function weave(fresh, known, rnd = Math.random) {
    const a = [...fresh], b = [...known], out = []; let run = 0, was = null;
    while (a.length || b.length) {
      let f = rnd() < a.length / (a.length + b.length);
      if (f === was && run >= (f ? 3 : 2)) f = !f;
      if (!(f ? a : b).length) f = !f;
      const l = f ? a : b, last = out[out.length - 1]?.art; let i = l.findIndex(s => s.art !== last); if (i < 0) i = 0;
      out.push(l.splice(i, 1)[0]); run = f === was ? run + 1 : 1; was = f;
    }
    return out;
  }
  /** nombre de titres de la liste avant la prochaine suggestion : au hasard, « every » en moyenne (parfois deux suggestions de suite) */
  const gap = (every, first, rnd = Math.random) => !first && rnd() < .1 ? 0 : 1 + Math.floor(rnd() * (every * 2 - 1 + .999));
  /** relit tout le journal dans l'ordre */
  function build(events, lib) { const m = new Model(lib); for (const e of order(events)) m.add(e); return m; }
  /** les fiches d'abord, puis les évènements du plus ancien au plus récent (n derniers au plus) */
  function order(events, n = 1e9) {
    const cut = events.reduce((m, e) => e.k === 'x' ? Math.max(m, e.t) : m, 0), l = events.filter(e => e.t > cut);
    return [...l.filter(e => e.k === 'm'), ...l.filter(e => e.k === 'p' || e.k === 'f').sort((a, b) => a.t - b.t || (a.i < b.i ? -1 : 1)).slice(-n)];
  }
  /** tempo à partir d'une courbe d'énergie (n points par seconde) ; 0 si ce n'est pas net */
  function tempo(env, rate) {
    const n = env.length; if (n < rate * 6) return 0;
    const on = new Float64Array(n); for (let i = 1; i < n; i++) on[i] = Math.max(0, env[i] - env[i - 1]);
    const mean = on.reduce((a, b) => a + b, 0) / n; for (let i = 0; i < n; i++) on[i] -= mean;
    let z = 0; for (let i = 0; i < n; i++) z += on[i] * on[i]; if (!z) return 0;
    let best = 0, bl = 0; const ac = L => { let s = 0; for (let i = L; i < n; i++) s += on[i] * on[i - L]; return s / z; };
    for (let bpm = 70; bpm <= 180; bpm++) { const L = Math.round(rate * 60 / bpm), s = (Math.max(ac(L - 1), ac(L), ac(L + 1)) + .5 * ac(Math.round(rate * 120 / bpm))) * Math.exp(-.5 * Math.pow(Math.log2(bpm / 115) / .9, 2)); if (s > best) { best = s; bl = bpm; } }
    return best > .18 ? bl : 0;
  }
  return { Model, build, weave, gap, order, ctxOf, weather, tempo, main, fold, slot, SLOTS, FEATS, DIMS };
})();
if (typeof module !== 'undefined') module.exports = Reco;
