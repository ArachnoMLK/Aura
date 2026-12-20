/* =====================================================================================================
   NIGHTLOOP — fondu enchaîné intelligent.
   1. Analyse (une fois par son, sur ~30 s du début et ~40 s de la fin) : silences, fin qui s'éteint ou fin nette,
      début direct ou progressif, tempo et place des temps, niveau sonore.
   2. Plan : la transition qui va à CES deux sons (en rythme, entrée directe, fin naturelle, album sans coupure…).
   3. Exécution : le son suivant est chargé à l'avance sur une autre platine, les volumes suivent l'horloge audio.
   La partie XF est faite de calculs purs (testée à part) ; le reste parle au lecteur (E, P).
   ===================================================================================================== */
const XF = (() => {
  const RATE = 16000, HOP = 80, DT = HOP / RATE;                  // une mesure toutes les 5 ms
  const db = x => 20 * Math.log10(Math.max(x, 1e-6));
  const pct = (l, p) => { const s = Float32Array.from(l).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : -120; };

  /** courbes d'énergie : tout le son, et les basses seules */
  function envelope(pcm) {
    const n = Math.floor(pcm.length / HOP), all = new Float32Array(n), low = new Float32Array(n), k = 1 - Math.exp(-2 * Math.PI * 160 / RATE);
    let l1 = 0, l2 = 0;
    for (let i = 0, p = 0; i < n; i++) {
      let s = 0, b = 0;
      for (let j = 0; j < HOP; j++, p++) { const v = pcm[p]; l1 += (v - l1) * k; l2 += (l1 - l2) * k; s += v * v; b += l2 * l2; }
      all[i] = s / HOP; low[i] = b / HOP;
    }
    return { all, low, n };
  }
  /** niveau en dB, lissé sur w secondes (fenêtre centrée) */
  function level(e, w) {
    const n = e.length, h = Math.max(1, Math.round(w / DT / 2)), o = new Float32Array(n), c = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) c[i + 1] = c[i] + e[i];
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - h), b = Math.min(n, i + h + 1); o[i] = db(Math.sqrt((c[b] - c[a]) / (b - a))); }
    return o;
  }
  /** tempo et place des temps : { p: durée d'un temps, t: un temps (s depuis le début de l'extrait), c: netteté } ou null */
  function beats(env, from = 0, to = env.n) {
    const n = to - from; if (n < 8 / DT) return null;
    const on = new Float32Array(n), f = e => { const s = new Float32Array(n); for (let i = 0; i < n; i++) { let v = 0, m = 0; for (let j = Math.max(0, i - 2); j <= i; j++) { v += e[from + j]; m++; } s[i] = Math.sqrt(v / m); } return s; };
    for (const [e, w] of [[f(env.low), 1], [f(env.all), .6]]) {
      let m = 0; for (const v of e) m += v; m = m / n || 1;
      for (let i = 3; i < n; i++) on[i] += w * Math.max(0, e[i] - e[i - 3]) / m;
    }
    let mean = 0; for (const v of on) mean += v; mean /= n; if (!mean) return null;
    const cap = mean * 12; mean = 0; for (let i = 0; i < n; i++) { on[i] = Math.min(cap, on[i]); mean += on[i]; } mean /= n;
    const z = on.map(v => v - mean); let z0 = 0; for (const v of z) z0 += v * v; if (!z0) return null;
    const ac = L => { let s = 0; for (let i = L; i < n; i++) s += z[i] * z[i - L]; return s / z0; };
    const sm = L => (ac(L - 2) + ac(L - 1) * 2 + ac(L) * 3 + ac(L + 1) * 2 + ac(L + 2)) / 9;
    let best = 0, bl = 0;
    for (let bpm = 68; bpm <= 178; bpm += .75) {
      const L = Math.round(60 / bpm / DT), s = (sm(L) + .6 * sm(2 * L) + .4 * sm(4 * L)) * Math.exp(-.5 * Math.pow(Math.log2(bpm / 112) / .8, 2));
      if (s > best) { best = s; bl = 60 / bpm; }
    }
    if (!bl) return null;
    // réglage fin : la grille qui tombe le mieux sur les attaques
    let r = { s: 0 };
    const score = (p, ph) => { let s = 0, k = 0; for (let x = ph; x < n - 1; x += p) { const i = x | 0, a = x - i; s += on[i] * (1 - a) + on[i + 1] * a; k++; } return s / k; };
    const sw = (p0, w, st, ps) => { for (let q = -w; q <= w; q += st) { const p = p0 * (1 + q); for (let ph = 0; ph < p; ph += ps) { const s = score(p, ph); if (s > r.s) r = { s, p, ph }; } } };
    sw(bl / DT, .016, .001, 2); sw(r.p, .001, .00025, 1);
    // premier temps de la mesure : celui des 4 qui frappe le plus fort, si c'est net
    const f4 = [0, 0, 0, 0], k4 = [0, 0, 0, 0]; let q = 0;
    for (let x = r.ph; x < n - 4; x += r.p, q++) { const i = x | 0; let m = 0; for (let j = Math.max(0, i - 4); j <= i + 4; j++) m = Math.max(m, on[j]); f4[q % 4] += m; k4[q % 4]++; }
    for (let i = 0; i < 4; i++) f4[i] /= k4[i] || 1;
    const u = f4.indexOf(Math.max(...f4)), o2 = [...f4].sort((a, b) => b - a);
    return { p: r.p * DT, t: (r.ph + u * r.p) * DT, c: r.s / mean, m: o2[0] > o2[1] * 1.18 ? 1 : 0 };
  }
  /** début d'un son : s = premier instant audible, at = temps mis à atteindre son vrai niveau */
  function head(pcm) {
    const env = envelope(pcm), l = level(env.all, .04), m = level(env.all, .2), body = pct(m, .85), floor = Math.max(-56, body - 38);
    let s = 0; while (s < env.n && l[s] < floor) s++;
    if (s >= env.n) return { s: 0, at: 9 };
    let a = s; while (a < env.n && m[a] < body - 8) a++;
    const b = beats(env, s);
    return { s: Math.max(0, s * DT - .015), at: (a - s) * DT, p: b?.p || 0, t: b ? s * DT + b.t : 0, c: b?.c || 0, m: b?.m || 0 };
  }
  /** fin d'un son (temps comptés depuis la fin) : e = silence final, q = durée pendant laquelle il s'éteint tout seul, f = durée où il est déjà très faible */
  function tail(pcm) {
    const env = envelope(pcm), l = level(env.all, .08), m = level(env.all, .5), body = pct(m, .85), floor = Math.max(-56, body - 38);
    let e = env.n - 1; while (e > 0 && l[e] < floor) e--;
    if (e <= 0) return { e: 0, q: 0 };
    let q = e; while (q > 0 && m[q] < body - 9) q--;
    let f = e; while (f > q && m[f] < body - 16) f--;
    const b = beats(env, 0, Math.max(q, Math.min(e, Math.round(12 / DT)))), T = pcm.length / RATE;
    return { e: Math.max(0, T - (e + 1) * DT - .02), q: (e - q) * DT, f: (e - f) * DT, p: b?.p || 0, t: b ? T - b.t : 0, c: b?.c || 0, m: b?.m || 0 };
  }
  /** niveau moyen (même mesure que le volume égalisé) */
  function loud(...parts) {
    let s = 0, n = 0;
    for (const pcm of parts) for (let i = 0; i + 640 <= pcm.length; i += 1600) { let x = 0; for (let j = i; j < i + 640; j++) x += pcm[j] * pcm[j]; const r = Math.sqrt(x / 640); if (r > .004) { s += 20 * Math.log10(r); n++; } }
    return n > 20 ? Math.round(s / n * 10) / 10 : null;
  }

  /** le début et la fin d'un son donnent-ils le même tempo ? sinon la mesure n'est pas fiable */
  const accord = (h, z) => !h?.p || !z?.p ? 1 : [1, .5, 2].some(f => Math.abs(h.p * f / z.p - 1) < .012) ? 1 : 0;
  const NET = 2.1;                                                  // netteté minimale du rythme pour caler les temps
  const MAXR = .04;                                                 // au plus 4 % de vitesse changée pendant le mélange
  /** a, b : analyses ; d : durée de a ; max : longueur voulue. Tous les temps sont ceux du son qui part.
   *  t0→t1 : il baisse · tin : l'autre entre, à sa position pos, en inL secondes · r : vitesse du nouveau pendant le mélange */
  function plan(a, b, { d, db: d2 = 0, max = 6, suite = false, simple = false, voix = 0, rythme = true }) {
    a = a || {}; b = b || {};
    const E = d - (a.e || 0), s = b.s || 0;
    if (suite && max && a.e > .25) return { k: 'album', t0: E, t1: Math.min(d, E + .3), tin: Math.min(d, E + .35), pos: Math.max(0, s - .03), inL: .03, r: 1, po: 1, pi: 1 };      // pistes séparées par un blanc : juste une respiration
    if (suite || !max) return { k: 'suite', t0: d, t1: d, tin: d, pos: 0, inL: 0, r: 1 };
    let L = Math.min(max, d / 4, d2 ? d2 / 4 : 99);
    const base = { k: 'simple', t0: E - L, t1: E, tin: E - L, pos: s, inL: L, r: 1, po: 1, pi: 1 };
    if (simple || L < 1) return base;
    const direct = b.at != null && b.at < .45, doux = b.at > 2.5;
    // le son s'éteint déjà tout seul : on ne le baisse pas deux fois, l'autre arrive quand il a faibli
    if (a.q > 1.2) {
      const t0 = E - (a.q <= L ? a.q : Math.max(L, a.f || 0)), l = Math.min(E - t0, L);      // longue fin calme : on la laisse jouer tant qu'elle s'entend
      const tin = direct ? t0 + l * .45 : doux ? t0 - Math.min(b.at * .7, L * .75) : t0;
      return { ...base, k: 'naturel', t0, t1: Math.min(E, t0 + l * 1.25), tin, inL: direct ? .04 : Math.min(l, doux ? 1.2 : l * .7), po: 2.2, pi: 1 };
    }
    // les dernières paroles ne sont pas recouvertes plus que nécessaire
    if (voix && voix > E - L) L = Math.max(L * .55, Math.min(L, E - voix));
    const o = { ...base, t0: E - L, tin: E - L, inL: L, basses: L >= 2.5 };
    // rythme : mêmes temps (ou le double / la moitié), assez nets des deux côtés
    let r = 1, ok = false;
    if (rythme && a.c >= NET && b.c >= NET && a.sur !== 0 && b.sur !== 0 && L >= 2.5) {
      for (const f of [1, .5, 2]) { const q = b.p * f / a.p; if (Math.abs(q - 1) <= MAXR) { r = q; ok = true; } }
      if (ok && Math.abs(r - 1) < .0015) r = 1;
    }
    if (ok) {
      const n = Math.max(4, Math.floor(L / a.p / 4 + .15) * 4), want = E - Math.min(n * a.p, L * 1.15), bt = d - a.t;       // un nombre entier de mesures
      const mes = a.m && b.m && Math.abs(r * a.p / b.p - 1) < .001 ? 4 : 1, at = (x, k = mes) => bt + Math.round((x - bt) / a.p / k) * a.p * k;      // mesures entières si les premiers temps sont nets
      o.k = 'rythme'; o.r = r; o.tin = at(want); if (o.tin > E - 1.5) o.tin -= a.p * 4;
      o.pos = b.t + Math.round((s - b.t) / b.p / mes) * b.p * mes; while (o.pos < 0) o.pos += b.p * mes;
      o.t0 = o.tin; o.t1 = E; o.inL = E - o.tin;
      if (direct) { o.t0 = o.tin; o.tin = at(o.t0 + (E - o.t0) * .5); if (o.tin > E - 1) o.tin -= a.p * mes; o.inL = .03; o.po = 1.25; }
      return o;
    }
    if (direct) return { ...o, k: 'direct', t1: E - L * .1, tin: E - L * .5, inL: .03, po: 1.25 };
    if (doux) return { ...o, k: 'doux', inL: Math.min(L, 1.5), po: 1.5 };
    return { ...o, k: 'croise' };
  }
  /** Gain à l'instant x (0 → 1), en cosinus / sinus : cos² + sin² = 1, donc deux musiques différentes gardent ensemble le volume
   *  d'une seule. w adapte la courbe à la durée : court, le croisement est régulier ; long, il se resserre au milieu (départ et
   *  arrivée plus doux, deux sons à plein volume moins longtemps), toujours à puissance constante. */
  const pas = (x, p, w) => { x = Math.min(1, Math.max(0, x)); x += w * (x * x * (3 - 2 * x) - x); return Math.pow(x, p) * Math.PI / 2; };
  const down = (x, p = 1, w = 0) => Math.cos(pas(x, p, w)), up = (x, p = 1, w = 0) => Math.sin(pas(x, p, w));
  const serre = len => Math.min(.9, Math.max(0, (len - 2) / 8));
  const curve = (f, len, p, k = 1, w = serre(len)) => { const n = Math.max(16, Math.min(1024, Math.round(len * 120))), c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = k * f(i / (n - 1), p, w); return c; };

  /* ---------- morceaux de fichier : on ne lit que le début et la fin ---------- */
  const be = (u, i) => ((u[i] << 24) | (u[i + 1] << 16) | (u[i + 2] << 8) | u[i + 3]) >>> 0;
  const find = (u, pat, i = 0) => { const n = u.length - pat.length; for (; i <= n; i++) { let j = 0; while (j < pat.length && u[i + j] === pat[j]) j++; if (j === pat.length) return i; } return -1; };
  const CLUS = [0x1F, 0x43, 0xB6, 0x75], MOOF = [0x6D, 0x6F, 0x6F, 0x66];
  const kind = u => be(u, 0) === 0x1A45DFA3 ? 'webm' : be(u, 4) === 0x66747970 ? 'mp4' : (u[0] === 0x49 && u[1] === 0x44 && u[2] === 0x33) || (u[0] === 0xFF && (u[1] & 0xE0) === 0xE0) ? 'mp3' : '';
  /** où commence le son dans le fichier ; -1 s'il ne peut pas être découpé */
  function lead(u) {
    const k = kind(u);
    if (k === 'webm') return find(u, CLUS);
    if (k === 'mp4') return find(u, MOOF) - 4;
    if (k === 'mp3') return u[0] === 0x49 ? 10 + ((u[6] & 127) << 21 | (u[7] & 127) << 14 | (u[8] & 127) << 7 | u[9] & 127) : 0;
    return -1;
  }
  /** extrait pris au milieu ou à la fin : recalé sur un bloc entier, avec l'en-tête du fichier devant */
  function piece(hdr, u, k) {
    let i = -1;
    if (k === 'webm') i = find(u, CLUS);
    else if (k === 'mp4') { for (let j = 0; (j = find(u, MOOF, j)) >= 0; j++) { const z = j >= 4 ? be(u, j - 4) : 0; if (z > 16 && z < 1e6) { i = j - 4; break; } } }
    else { const len = p => { const br = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0][u[p + 2] >> 4], sr = [44100, 48000, 32000, 0][u[p + 2] >> 2 & 3]; return u[p] === 0xFF && (u[p + 1] & 0xFE) === 0xFA && br && sr ? Math.floor(144000 * br / sr) + (u[p + 2] >> 1 & 1) : 0; };
      for (let j = 0; j < u.length - 6000 && i < 0; j++) { const z = len(j); if (z && len(j + z) && len(j + z + len(j + z))) i = j; } if (i >= 0) return u.slice(i); }
    if (i < 0) return null;
    const o = new Uint8Array(hdr.length + u.length - i); o.set(hdr); o.set(u.subarray(i), hdr.length); return o;
  }
  return { RATE, DT, envelope, level, beats, head, tail, loud, plan, accord, down, up, curve, kind, lead, piece, NET };
})();
if (typeof module !== 'undefined') module.exports = XF;

/* ============================ ANALYSE D'UN SON ============================ */
const XA = { m: null, wait: new Map(), q: Promise.resolve() };
const xaKey = id => (S.downloads?.[id] ? 'd.' : '') + id;
function xaGet(id) { if (!XA.m) XA.m = new Map(Object.entries(store.get('xfa', {}))); return id ? XA.m.get(xaKey(id)) || null : null; }
function xaSave() { const l = [...XA.m].filter(([, v]) => !v.bad).slice(-900); store.set('xfa', Object.fromEntries(l)); }
async function xaDecode(u) {
  const c = new OfflineAudioContext(1, 1, XF.RATE), b = await c.decodeAudioData(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength));
  const a = b.getChannelData(0); if (b.numberOfChannels < 2) return a;
  const r = b.getChannelData(1), o = new Float32Array(a.length); for (let i = 0; i < o.length; i++) o[i] = (a[i] + r[i]) / 2; return o;
}
/** lit et mesure un son. fin = true : seulement sa fin (son déjà en cours, lu par Internet : ~0,7 Mo) */
async function xaRun(t, fin) {
  const url = `/api/stream/${t.id}${S.downloads?.[t.id] ? '' : '?net=1'}`;
  const get = async (a, b) => { const r = await fetch(url, { headers: { Range: `bytes=${a}-${b}` } }); if (!r.ok) throw new Error('flux ' + r.status); return { u: new Uint8Array(await r.arrayBuffer()), size: +(r.headers.get('content-range') || '').split('/')[1] || 0, all: r.status === 200 }; };
  const h0 = await get(0, 262143), size = h0.size || h0.u.length, D = t.duration || 0;
  if (!size || !(D > 20)) throw new Error('taille inconnue');
  let u = h0.u, k = XF.kind(u), at = XF.lead(u);
  if (k === 'mp3' && at > u.length - 5000) { u = new Uint8Array(0); }      // grosse pochette devant le son
  const bps = (size - Math.max(0, at)) / D, full = h0.all || at < 0;
  let hd, md, tl;
  if (full) {                                                             // fichier d'un seul bloc : il faut le lire en entier
    if (size > (STANDALONE ? 7e6 : 2.4e7)) throw new Error('trop gros');
    const pcm = await xaDecode(h0.all ? h0.u : (await get(0, size - 1)).u), n = pcm.length, R = XF.RATE;
    hd = pcm.slice(0, 30 * R); md = pcm.slice(Math.max(0, (n >> 1) - 8 * R), (n >> 1) + 8 * R); tl = pcm.slice(Math.max(0, n - 40 * R));
  } else {
    const hdr = k === 'mp3' ? new Uint8Array(0) : u.slice(0, at);
    const cut = async (from, sec) => { const a = Math.max(at, Math.floor(from)), x = XF.piece(hdr, (await get(a, Math.min(size, Math.floor(a + sec * bps)) - 1)).u, k); if (!x) throw new Error('découpe'); return xaDecode(x); };
    tl = await cut(size - 46 * bps, 60);
    if (!fin) { const e = Math.min(size, Math.floor(at + 32 * bps)); hd = await xaDecode(k === 'mp3' ? (await get(at, e)).u : (await get(0, e)).u); md = await cut(at + (size - at) * .45, 24); }
  }
  const T = XF.tail(tl), r = n => Math.round(n * 1e4) / 1e4;
  const o = { z: { e: r(T.e), q: r(T.q), f: r(T.f || 0), p: r(T.p || 0), t: r(T.t || 0), c: r(T.c || 0), m: T.m || 0 } }; if (T.p) o.z.p = Math.round(T.p * 1e6) / 1e6;
  if (hd) {
    const H = XF.head(hd); o.h = { s: r(H.s), at: r(H.at), p: Math.round((H.p || 0) * 1e6) / 1e6, t: r(H.t || 0), c: r(H.c || 0), m: H.m || 0 };
    if (LOUD[t.id] == null) { const l = XF.loud(hd, md, tl); if (l != null) { LOUD[t.id] = l; store.set('loud', LOUD); } }
  }
  return o;
}
/** analyse demandée une seule fois, une à la fois */
function xaNeed(t, fin = false) {
  const k = xaKey(t.id), old = xaGet(t.id); if (t.ep || old && (old.bad || fin || old.h)) return Promise.resolve(old);
  if (XA.wait.has(k)) return XA.wait.get(k);
  const p = XA.q = XA.q.catch(() => { }).then(() => xaRun(t, fin)).then(o => { XA.m.delete(k); XA.m.set(k, o); xaSave(); return o; }, e => { const o = { bad: 1, why: String(e?.message || e) }; XA.m.set(k, o); setTimeout(() => XA.m.delete(k), 120000); return o; }).finally(() => XA.wait.delete(k));
  XA.wait.set(k, p); return p;
}

/* ============================ PLANIFICATION ET EXÉCUTION ============================ */
const X = { key: '', pl: null, pre: false, go: null, lat: .015, tm: 0, until: 0, quiet: 0, last: null };
const xfBuf = new Float32Array(2048);
const xfBusy = () => !!E.ctx && E.ctx.currentTime < X.until;
/** deux titres qui se suivent dans leur album : l'album est joué comme il a été enregistré */
function xfAlbum(a, b) {
  if (!a?.albumId || a.albumId !== b?.albumId || S.settings.shuffle || P.user.length || P.cur !== 'list' || P.hand) return false;
  const i = P.order[P.pos], j = P.order[P.pos + 1]; return j === i + 1 && P.list[j]?.id === b.id;
}
function xfPlan(n) {
  const st = S.settings, A = P.track, a = xaGet(A.id), b = xaGet(n.id), d = duration(), simple = st.xfStyle === 'simple';
  const key = [A.id, n.id, st.crossfade, st.xfStyle, d.toFixed(2), !!a?.z, !!b?.h, L.id === A.id && L.lines?.length].join('|');
  if (key === X.key) return X.pl;
  const ep = A.ep || n.ep, ln = L.id === A.id && L.lines?.length ? L.lines.filter(x => x.x).at(-1) : null;
  X.key = key;
  return X.pl = { ...XF.plan(a?.z && { ...a.z, sur: XF.accord(a.h, a.z) }, b?.h && { ...b.h, sur: XF.accord(b.h, b.z) }, { d, db: n.duration, max: ep ? 0 : st.crossfade, simple, suite: !simple && xfAlbum(A, n), voix: ln ? ln.t + 2.5 : 0, rythme: !JAMS }), id: n.id, from: A.id, sur: !!a?.z };
}
/** le son suivant est chargé à l'avance sur une platine libre */
function xfPreload(n) {
  let k = E.decks.find(x => x.pre === n.id && x.i !== E.active);
  if (k && !k.audio.error) return k;
  k = k || E.spare(); if (!k || !k.audio.paused) return null;
  k.pre = n.id; k.token = uid(); k.startAt = 0; k.audio.preservesPitch = true;
  k.audio.src = E.url(n.id); k.audio.defaultPlaybackRate = k.audio.playbackRate = speedOf(n);
  return k;
}
const xfReady = k => k && !k.audio.error && k.audio.readyState >= 3;
/** annule une transition prévue (recherche dans le son, autre titre, pause…) et rend au son en cours son volume */
function xfDrop(keep) {
  clearTimeout(X.tm); X.tm = 0;
  if (X.go && X.go !== keep) { const k = X.go.deck; X.go = null; if (k.i !== E.active) { E.fade(k, 0, 0); k.audio.pause(); } }
  if (X.pre && E.ctx) { const d = E.decks[E.active]; X.pre = false; E.flat(d); if (!P.paused) E.fade(d, 1, .15); }
  X.key = ''; X.pl = null; X.quiet = 0;
}
/** le lecteur demande ce titre : la transition préparée est-elle pour lui ? */
function xfTake(id) { const g = X.go; if (!g || g.id !== id) { xfDrop(); return null; } X.go = null; X.pre = false; X.key = ''; X.pl = null; clearTimeout(X.tm); X.tm = 0; return g; }

/** appelé plusieurs fois par seconde (et toutes les secondes écran éteint) */
function xfTick() {
  const st = S.settings, a = E.a, d = duration(), t = a?.currentTime || 0;
  if (!E.ctx || !P.track || P.paused || !a.src || a.paused || a.seeking || !(d > 0) || remoteDev() || jamGuest() || P.xfading || gameBusy()) return;
  if (st.repeat === 'one' || sleepEndOfTrack) { if (X.pre || X.pl) xfDrop(); return; }
  const sp = a.playbackRate || 1, near = (d - t) / sp, n = peekNext(), xf = P.track.ep ? 0 : st.crossfade;
  if (!n) {                                                         // rien derrière : la radio automatique prend la suite
    if (xf > 0 && d > xf * 3 && near <= xf && near > .3 && (st.autoplay || isRadioCtx())) { P.xfading = true; P.xfLen = xf; next({ auto: true }); }
    return;
  }
  if (near > 50) { if (X.pre) xfDrop(); return; }
  if (OFFLINE && !S.downloads?.[n.id]) return;
  // préparation : on mesure les deux sons, puis on charge le suivant
  if (xf > 0) { xaNeed(P.track, true); xaNeed(n); }
  const bh = xaGet(n.id), known = !xf || P.track.ep || n.ep || (xaGet(P.track.id) && (bh?.h || bh?.bad)), k = known && near < 30 || near < 14 ? xfPreload(n) : null;
  const pl = xfPlan(n);
  if (!pl.sur && xf > 0 && pl.k !== 'suite' && near <= 20 && t > d * .6 && near > xf) {      // fin pas mesurée : on écoute si le son s'éteint
    E.decks[E.active].an?.getFloatTimeDomainData(xfBuf); let s = 0; for (let i = 0; i < xfBuf.length; i += 4) s += xfBuf[i] * xfBuf[i];
    const now = performance.now(); X.quiet = Math.sqrt(s / (xfBuf.length / 4)) < .006 ? (X.quiet || now) : 0;
    if (X.quiet && now - X.quiet > 900) { X.quiet = 0; P.xfading = true; P.xfLen = Math.min(xf, 1.5); return next({ auto: true }); }
  }
  const lead = document.hidden ? 1.25 : .3, wait = x => (x - t) / sp;      // secondes réelles avant l'instant x
  if (X.pre && wait(pl.t0) > lead + .6) return xfDrop();          // retour en arrière : le son reprend son volume
  // le son qui part commence à baisser avant l'arrivée de l'autre
  if (!X.pre && pl.k !== 'suite' && pl.t0 < pl.tin - .02 && wait(pl.t0) <= lead && xfReady(k)) { X.pre = true; xfOut(E.decks[E.active], pl, t, sp); }
  const lat = X.lat + (pl.k === 'suite' ? .015 : 0), roll = Math.min(lead, pl.pos / sp), w = wait(pl.tin) - roll - lat;
  if (w <= .012) {
    if (xfReady(k)) return xfGo(k, pl, n);
    if (pl.k !== 'suite' && near > .3) { P.xfading = true; P.xfLen = Math.max(.3, Math.min(pl.k === 'direct' ? 1 : pl.inL || 1, near)); next({ auto: true }); }     // pas encore prêt : fondu simple
    return;
  }
  const first = Math.min(w, !X.pre && pl.t0 < pl.tin ? Math.max(.02, wait(pl.t0) - .1) : 9);
  if (first < 1.2) { clearTimeout(X.tm); X.tm = setTimeout(xfTick, Math.max(4, first * 1000 - 4)); }
}
if (typeof window !== 'undefined') setInterval(() => {
  if (E.ctx) for (const k of E.decks) if (k.stopAt && k.i !== E.active && E.ctx.currentTime > k.stopAt) { k.stopAt = 0; k.audio.pause(); E.flat(k); }      // platine qui a fini son fondu
  if (P.track && !P.paused) xfTick();
}, 250);

/** courbe de sortie, posée sur l'horloge audio (exacte même si l'écran est éteint) */
function xfOut(dk, pl, t, sp) {
  const c = E.ctx.currentTime, s = c + Math.max(0, (pl.t0 - t) / sp), len = Math.max(.05, (pl.t1 - Math.max(pl.t0, t)) / sp), g = dk.gain.gain, v = g.value || 1;
  g.cancelScheduledValues(c); g.setValueAtTime(v, c); g.setValueCurveAtTime(XF.curve(XF.down, len, pl.po, v), s + .003, len);
  dk.stopAt = s + len + .05; X.until = Math.max(X.until, dk.stopAt);
  if (pl.basses) {                                                   // une seule ligne de basse à la fois
    const net = pl.inL < .1, w = net ? .3 : Math.min(1.2, len * .3), m = c + Math.max(.02, (net ? pl.tin - t : (pl.t0 + pl.t1) / 2 - t) / sp) + (net ? w / 2 : 0), b = dk.lo.gain;
    b.cancelScheduledValues(c); b.setValueAtTime(0, c); b.setValueAtTime(0, Math.max(c, m - w / 2)); b.linearRampToValueAtTime(-16, Math.max(c + .02, m + w / 2));
  }
}
/** lance le son suivant : d'abord le son, l'écran ensuite (l'affichage ne peut pas retarder la musique) */
function xfGo(k, pl, n) {
  const A = E.decks[E.active], sp = A.audio.playbackRate || 1, t = A.audio.currentTime, c = E.ctx.currentTime, au = k.audio, live = speedOf(n);
  const ahead = (pl.tin - t) / sp - X.lat;                            // secondes avant l'entrée (négatif : en retard)
  const from = pl.k === 'suite' ? 0 : Math.max(0, pl.pos - ahead * live * (pl.k === 'rythme' ? pl.r : 1) * (ahead > 0 || pl.k === 'rythme' ? 1 : 0));
  E.ensure(); E.flat(k); applyNorm(k, n.id, true); k.pauseTok = null; k.pre = null; k.startAt = 0; k.token = uid();
  if (Math.abs(au.currentTime - from) > .004) au.currentTime = from;
  au.preservesPitch = true; au.defaultPlaybackRate = live; au.playbackRate = live * pl.r;
  const t0 = performance.now(), go = X.go = { deck: k, old: A, id: n.id, pl, live, ok: au.play(), tok: k.token };
  go.ok.then(() => {
    const dt = (performance.now() - t0) / 1000, done = (au.currentTime - from) / au.playbackRate; if (dt < .5 && k.token === go.tok) X.lat = X.lat * .7 + .3 * Math.min(.2, Math.max(0, dt - done));
    if (pl.k === 'rythme') xfAlign(go);
  }, () => { });
  const s = c + Math.max(.005, (pl.tin - t) / sp), g = k.gain.gain, len = Math.max(pl.k === 'suite' ? .008 : .03, pl.inL / sp);
  g.cancelScheduledValues(c); g.setValueAtTime(0, c);
  if (pl.k === 'suite') g.setValueAtTime(1, c + .004); else g.setValueCurveAtTime(XF.curve(XF.up, len, pl.pi), s, len);
  X.until = Math.max(X.until, s + len);
  if (pl.basses && pl.inL > .1) { const b = k.lo.gain, m = s + len / 2, w = Math.min(1.2, len * .3); b.cancelScheduledValues(c); b.setValueAtTime(-16, c); b.setValueAtTime(-16, m - w / 2); b.linearRampToValueAtTime(0, m + w / 2); }
  if (pl.k === 'suite') { A.stopAt = c + Math.max(0, (pl.tin - t) / sp) + .3; } else if (!X.pre) xfOut(A, pl, t, sp);
  if (pl.r !== 1) xfBack(go, Math.max(0, (pl.t1 - t) / sp));
  X.last = { ...pl, at: Date.now(), tard: Math.round(-ahead * 1000) };
  P.xfading = true; P.xfLen = pl.inL; next({ auto: true });
  if (X.go === go) xfDrop();                                          // un autre titre a été lancé à la place
}
/** Cale les temps des deux sons, une seule fois et avant que le nouveau s'entende. Mesuré : le démarrage tombe déjà à ±13 ms ;
 *  corriger pendant l'écoute (par la vitesse) s'entend et décale davantage. */
async function xfAlign(g) {
  const { deck: k, old: A, pl } = g, gap = () => pl.pos + (A.audio.currentTime - pl.tin) * pl.r - k.audio.currentTime, l = [];
  await sleep(40); for (let j = 0; j < 5; j++) { l.push(gap()); await sleep(8); }
  const e = g.ecart = l.sort((x, y) => x - y)[2];
  if (k.token !== g.tok || P.paused || A.audio.paused || k.gain.gain.value > .02 || Math.abs(e) < .03 || Math.abs(e) > 2) return;
  k.audio.currentTime = Math.max(0, k.audio.currentTime + gap() + .015);
}
/** après le mélange, le son retrouve peu à peu sa vraie vitesse */
async function xfBack(g, s) {
  const { deck: k, live, pl } = g; await sleep(s * 1000 + 300);
  for (let i = 1; i <= 20; i++) { if (k.token !== g.tok || speedOf(P.track) !== live) return; k.audio.playbackRate = i === 20 ? live : live * (pl.r + (1 - pl.r) * i / 20); await sleep(400); }
}
/** Réglages : saute juste avant la prochaine transition, pour l'entendre */
async function xfDemo(btn) {
  const n = peekNext(); if (!P.track || !n || remoteDev() || jamGuest()) return toast('Lance d’abord une liste de sons', 'music');
  btn.disabled = true;
  try {
    if (S.settings.crossfade) await Promise.race([Promise.all([xaNeed(P.track, true), xaNeed(n)]), sleep(15000)]);
    const pl = xfPlan(n), d = duration(); if (!(d > 25)) return;
    if (P.paused) togglePlay(); seekAbs(Math.max(0, Math.min(pl.t0, pl.tin, d) - 7));
  } finally { btn.disabled = false; }
}
