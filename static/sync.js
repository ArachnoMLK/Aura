/* =====================================================================
   AURA — synchronisation visible : petite carte animée quand tes appareils s'échangent quelque chose,
   et journal de ce qui a été partagé. (Chargé avant app.js.) Rien ne sort de tes appareils.
   Le résumé compare les identifiants avant / après : « base » = dernier état connu de tous les appareils.
   ===================================================================== */
const syNoun = {       // [un, plusieurs] ; calme = changements de fond (écoutes, positions) : journal seulement
  liked: ['titre liké', 'titres likés', 'heart-f'], playlists: ['playlist', 'playlists', 'music'], albums: ['album', 'albums', 'disc'], follows: ['artiste suivi', 'artistes suivis', 'users'],
  podcasts: ['podcast', 'podcasts', 'podcast'], inbox: ['partage reçu', 'partages reçus', 'share'], hist: ['écoute', 'écoutes', 'clock'],
};
const syQuiet = k => k === 'hist';
let syBases = null, syT = null, syBuf = [], syAlone = 0;
const syBase = () => syBases ||= store.get('syncBase', null) || {};      // lu au premier usage : « store » n'existe pas encore au chargement

const syPeers = () => (typeof devices === 'undefined' || GUEST || JR) ? [] : devices.filter(d => d.kind === 'pc' || d.kind === 'phone');
/** résumé d'une liste : identifiant -> empreinte courte (pour les playlists : nom + nombre de sons) */
function syDigest(k, v) {
  if (k === 'hist') return { n: v?.length ? v[v.length - 1][1] : 0 };       // minute de la dernière écoute
  const o = {}; for (const x of v || []) if (x?.id) o[x.id] = k === 'playlists' ? [x.name, (x.tracks || []).length] : 1;
  return o;
}
const sySame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** ce qui a changé entre deux états : [{ k, n, names, what }] */
function syDiff(k, from, v) {
  if (!syNoun[k] || !from) return [];
  if (k === 'hist') { const n = (v || []).filter(h => h[1] > from.n).length; return n ? [{ k, n, what: 'add', names: [] }] : []; }
  const now = syDigest(k, v), label = x => x.title || x.name || '', out = [], add = (v || []).filter(x => x?.id && !from[x.id]), gone = Object.keys(from).filter(i => !now[i]);
  if (add.length) out.push({ k, n: add.length, what: 'add', names: add.slice(0, 3).map(label) });
  if (gone.length) out.push({ k, n: gone.length, what: 'del', names: k === 'playlists' ? gone.slice(0, 3).map(i => from[i][0]) : [] });
  if (k === 'playlists') for (const p of v || []) { const b = from[p.id]; if (!b || sySame(b, now[p.id])) continue; const d = (p.tracks || []).length - b[1]; out.push({ k, n: 1, what: 'mod', names: [p.name], d, ren: b[0] !== p.name }); }
  return out;
}
/** phrase lisible d'un changement */
function syText(c) {
  const [one, many] = syNoun[c.k], noms = c.names?.filter(Boolean).map(n => `« ${n} »`).join(', '), plus = c.names?.length && c.n > c.names.length ? ` et ${c.n - c.names.length} de plus` : '';
  if (c.what === 'mod') return `Playlist ${noms} : ${c.d > 0 ? `${c.d} son${c.d > 1 ? 's' : ''} en plus` : c.d < 0 ? `${-c.d} son${c.d < -1 ? 's' : ''} en moins` : c.ren ? 'renommée' : 'modifiée'}`;
  if (c.what === 'del') return `${c.n} ${c.n > 1 ? many : one} en moins${noms ? ` : ${noms}${plus}` : ''}`;
  return `${c.n} ${c.n > 1 ? many : one}${noms ? ` : ${noms}${plus}` : ''}`;
}
function syKeep(k, v) { syBase()[k] = syDigest(k, v); clearTimeout(syKeep.t); syKeep.t = setTimeout(() => store.set('syncBase', syBase()), 1500); }

/** un changement est passé : dir 'in' (reçu) ou 'out' (envoyé) */
function syNote(dir, who, list) {
  if (!list.length) return;
  syBuf.push(...list.map(c => ({ ...c, dir, who })));
  clearTimeout(syT); syT = setTimeout(syFlush, 1800);          // plusieurs listes arrivent d'affilée : une seule carte
}
function syFlush() {
  const buf = syBuf; syBuf = []; if (!buf.length) return;
  for (const dir of ['in', 'out']) for (const who of new Set(buf.filter(c => c.dir === dir).map(c => c.who))) {
    const by = {}; buf.filter(c => c.dir === dir && c.who === who).forEach(c => { by[c.k + c.what + (c.what === 'mod' ? c.names[0] : '')] = c; });      // une même liste envoyée deux fois : la dernière compte
    const log = store.get('syncLog', []), items = Object.values(by), last = log[0], now = Date.now();
    if (last && last.dir === dir && last.who === who && now - last.at < 60000 && items.every(c => syQuiet(c.k)) && last.items.every(c => syQuiet(c.k))) { last.items = items.map(c => ({ ...c, n: c.n + (last.items[0]?.n || 0) })); last.at = now; }
    else log.unshift({ at: now, dir, who, items: items.map(({ k, n, what, names, d, ren }) => ({ k, n, what, names, d, ren })) });
    store.set('syncLog', log.slice(0, 60));
    syAvatar(dir);
    const loud = items.filter(c => !syQuiet(c.k));
    if (loud.length && (dir === 'in' || syAlone)) syCard(dir, who, loud);
  }
  syAlone = 0;
  if ($('#sy-log')) syLogFill();
}
/** anneau qui tourne autour du profil : vers l'intérieur = reçu, vers l'extérieur = envoyé */
function syAvatar(dir) { const a = $('.avatar'); if (!a) return; a.classList.remove('sy-in', 'sy-out'); void a.offsetWidth; a.classList.add('sy-' + dir); setTimeout(() => a.classList.remove('sy-' + dir), 1500); }
function syCard(dir, who, items) {
  if (S.settings.syncCard === false || document.hidden) return;
  $('.sy-card')?.remove();
  const el = document.createElement('div'); el.className = 'toast sy-card'; el.setAttribute('role', 'status');
  const other = syPeers().find(d => d.name === who), oic = other ? devIcon(other.kind) : icon(DEV.kind === 'phone' ? 'laptop' : 'phone'), me = devIcon(DEV.kind);
  el.innerHTML = `<button class="sy-go" aria-label="Voir le détail de la synchronisation"><span class="sy-anim">${dir === 'in' ? oic : me}<i><b></b><b></b><b></b></i>${dir === 'in' ? me : oic}</span>
    <span class="sy-txt"><strong>${dir === 'in' ? `Reçu de ${esc(who)}` : `Envoyé à ${esc(who)}`}</strong><small>${items.slice(0, 3).map(c => esc(syText(c))).join('<br>')}${items.length > 3 ? `<br>et ${items.length - 3} autre${items.length > 4 ? 's' : ''}` : ''}</small></span></button>`;
  const kill = () => { el.classList.add('out'); setTimeout(() => el.remove(), 400); };
  el.firstElementChild.onclick = () => { kill(); syLogOpen(); };
  $('#toasts').appendChild(el); setTimeout(kill, 5500);
}

/* ---------- points d'entrée (app.js) ---------- */
/** une liste arrive d'un autre appareil (avant de la ranger) */
function syIn(m) { if (syNoun[m.key]) { syNote('in', m.fromName || 'un autre appareil', syDiff(m.key, syDigest(m.key, S[m.key]), m.value)); syKeep(m.key, m.value); } }
/** une liste d'ici vient d'être acceptée : partagée si un autre appareil est là, sinon comptée au prochain contact */
function syOut(k) {
  if (!syNoun[k]) return; const p = syPeers(); if (!p.length) return;
  syNote('out', p.map(d => d.name).slice(0, 2).join(' et '), syDiff(k, syBase()[k], S[k])); syKeep(k, S[k]);
}
/** synchro complète : « avant » = résumés d'ici avant de recevoir. Dit ce qui est venu et ce qui est parti. */
function syFull(before, linked, same) {
  if (!same) { syBases = {}; for (const k in syNoun) syKeep(k, S[k]); return; }      // autre profil : rien à comparer
  if (!linked) return;
  const who = syPeers()[0]?.name || (STANDALONE ? 'ton PC' : 'tes autres appareils'); let some = false;
  for (const k in syNoun) {
    const now = syDigest(k, S[k]), inn = before[k] && !sySame(before[k], now);
    const l = inn ? syDiff(k, before[k], S[k]) : syBase()[k] ? syDiff(k, syBase()[k], S[k]) : [];
    if (l.length) { some = true; syNote(inn ? 'in' : 'out', who, l); }
    syKeep(k, S[k]);
  }
  if (some) syAlone = 1;                  // retrouvailles : on montre aussi ce qui est parti
}
const syBefore = () => Object.fromEntries(Object.keys(syNoun).map(k => [k, syDigest(k, S[k])]));

/* ---------- journal ---------- */
function syWhen(at) { const m = Math.round((Date.now() - at) / 60000); return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
function syLogFill() {
  const log = store.get('syncLog', []), el = $('#sy-log'); if (!el) return;
  el.innerHTML = log.length ? log.map(e => `<div class="sy-row"><span class="sy-dir ${e.dir}">${icon(e.dir === 'in' ? 'download' : 'share')}</span><div><b>${e.dir === 'in' ? 'Reçu de' : 'Envoyé à'} ${esc(e.who)}</b><small>${syWhen(e.at)}</small>${e.items.map(c => `<p>${icon(syNoun[c.k]?.[2] || 'music')}<span>${esc(syText(c))}</span></p>`).join('')}</div></div>`).join('')
    : '<p class="muted">Rien pour l’instant. Dès que deux appareils du même profil s’échangent quelque chose, c’est noté ici.</p>';
}
function syLogOpen() {
  const p = syPeers();
  modal(`<h2>Synchronisation</h2><div class="sy-now"><span class="sy-anim ${p.length ? '' : 'off'}">${devIcon(DEV.kind)}<i><b></b><b></b><b></b></i>${p.length ? devIcon(p[0].kind) : icon(DEV.kind === 'phone' ? 'laptop' : 'phone')}</span><span>${p.length ? `Relié à <b>${p.map(d => esc(d.name)).join(', ')}</b>` : 'Aucun autre appareil en ce moment'}</span></div><div id="sy-log"></div><div class="row"><button class="btn ghost" id="sy-clear">Vider</button><button class="btn solid" data-close>Fermer</button></div>`, m => {
    syLogFill(); $('#sy-clear', m).onclick = () => { store.set('syncLog', []); syLogFill(); };
  });
}
