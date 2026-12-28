/* =====================================================================
   AURA — gestes (carrousel de pochettes, glisser vers la file), animations des boutons, tags des sons, liens qui s'ouvrent
   dans l'appli, profils d'égaliseur par type d'appareil. (Chargé avant app.js ; plusInit() est appelé au démarrage.)
   ===================================================================== */
'use strict';

/* ---------- tags : un numéro par son, le même pour tout le monde ----------
   Un tag n'est PAS une empreinte du titre : une empreinte ne peut pas être remontée sans base de données. C'est l'identifiant
   du son (64 bits, déjà unique au monde) réécrit en 13 signes faciles à lire, plus 1 signe de contrôle contre les fautes de
   frappe. Le calcul marche dans les deux sens, sur n'importe quel appareil, sans rien stocker. */
const TAG_ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function tagOf(id) {
  if (!/^[\w-]{10}[AEIMQUYcgkosw048]$/.test(id || '')) return '';                 // 11 signes de 6 bits = 66 bits, les 2 derniers sont toujours à zéro
  let n = 0n; for (const c of id) n = n * 64n + BigInt(B64U.indexOf(c)); n >>= 2n;
  let s = ''; const chk = Number(n % 29n); for (let i = 0; i < 13; i++) { s = TAG_ABC[Number(n % 32n)] + s; n /= 32n; }
  return `#${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s[12]}${TAG_ABC[chk]}`;
}
/** tag écrit à la main → identifiant, ou '' si ce n'est pas un tag (minuscules, O/0 et I/L/1 confondus acceptés) */
function tagId(txt) {
  txt = String(txt || '').trim(); if (!/^#|^\w{4}[- ]\w{4}[- ]\w{4}[- ]\w{2}$/.test(txt)) return '';
  const s = txt.toUpperCase().replace(/[#\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1'); if (s.length !== 14 || [...s].some(c => !TAG_ABC.includes(c))) return '';
  let n = 0n; for (const c of s.slice(0, 13)) n = n * 32n + BigInt(TAG_ABC.indexOf(c));
  if (n >> 64n || TAG_ABC[Number(n % 29n)] !== s[13]) return '';
  n <<= 2n; let id = ''; for (let i = 0; i < 11; i++) { id = B64U[Number(n % 64n)] + id; n /= 64n; } return id;
}
/** lecteur en grand : un petit « # » à côté de la qualité ; un clic montre le tag du son et le copie */
function npTag(t, open) {
  const b = $('#np-tag'), tag = /^[\w-]{11}$/.test(t?.id || '') ? tagOf(t.id) : ''; if (!b) return;
  b.hidden = !tag; b.classList.toggle('on', !!open); b.textContent = open ? tag : '#'; b.setAttribute('aria-label', open ? tag : 'Tag du son');
  if (open && tag) copyText(tag).then(() => toast('Tag copié : colle-le dans la recherche pour retrouver ce son', 'check'));
}
/** ce qu'on peut coller dans la recherche pour tomber pile sur un son : un tag, ou un lien YouTube / Nightloop */
const exactId = q => tagId(q) || (/^https?:\/\//.test(q || '') ? (q.match(/(?:[?&][vs]=|youtu\.be\/|song\.link\/y\/)([\w-]{11})(?![\w-])/) || [])[1] || '' : '');
/** fiche complète d'un son à partir de son identifiant */
async function findTrack(id) {
  const known = libPool().get(id) || S.downloads?.[id]; if (known?.title) return known;
  const r = await api('/api/music/search?q=' + encodeURIComponent(id)).catch(() => null);
  const pools = r ? Object.values(r).flatMap(x => Array.isArray(x) ? x : x ? [x] : []) : [];
  return pools.find(t => t?.id === id && t.title) || (await api('/api/search?src=yt&q=' + encodeURIComponent(id)).catch(() => [])).find(t => t?.id === id) || null;
}
/** lien partagé ouvert dans l'appli */
window.auraSon = async id => {
  if (!/^[\w-]{11}$/.test(id || '')) return;
  if (OFFLINE && !S.downloads?.[id]) return offlineToast();
  toast('J’ouvre le son partagé…', 'music');
  const t = await findTrack(id); if (!t) return toast('Son introuvable : il n’existe peut-être plus', 'close');
  playNow(t);
};
const SHARE_PAGE = 'https://arachnomlk.github.io/Aura/';
const shareUrl = t => `${SHARE_PAGE}?s=${t.id}&t=${encodeURIComponent(String(t.title || '').slice(0, 80))}&a=${encodeURIComponent(String(t.artist || '').slice(0, 60))}`;

/* ---------- égaliseur : réglage de départ selon l'appareil ---------- */
const EQ_DEVICES = {                                     // clé : [nom, [basses, médiums, aigus], mots reconnus dans le nom de l'appareil]
  bone: ['Conduction osseuse', [-5, 2, 3], /shokz|aftershokz|open ?run|open ?move|open ?comm|open ?swim|aeropex|trekz|bone|osseu/i],
  boom: ['Enceinte à caisson', [5, 0, 1], /boombox|party ?box|partybox|xtreme|subwoofer|caisson|sound ?bar|barre de son|soundcore (?:boom|motion)|\bsrs-x/i],
  speaker: ['Petite enceinte', [3, 1, 1], /\bflip ?\d|\bclip ?\d|\bgo ?\d|charge ?\d|enceinte|speaker|soundlink|wonderboom|megaboom|\bboom ?\d|sonos|\becho\b|\bnest\b|homepod/i],
  buds: ['Écouteurs', [2, 0, 1], /buds|airpods|\bear|écouteur|\bwf-/i],
  head: ['Casque', [1, 0, 1], /casque|head|\bwh-|quietcomfort|studio ?\d|momentum|\btune ?\d/i],
  car: ['Voiture', [4, -1, 2], /\bcar\b|voiture|\bandroid auto\b|peugeot|renault|citro|toyota|volkswagen|\bvw\b|\bbmw\b|audi\b|ford\b|\buconnect|my ?link/i],
  tv: ['Télé', [1, 3, 1], /\btv\b|télé|hdmi|bravia|chromecast/i],
  phone: ['Haut-parleur', [-2, 2, 1], /(?!)/],
};
const eqGuess = (key, name) => /^phone:/.test(key) || /^pc:/.test(key) && /speaker|haut-parleur|^sortie du pc/i.test(name) ? '' : Object.keys(EQ_DEVICES).find(k => EQ_DEVICES[k][2].test(name) ) || '';
/** première fois qu'on voit cet appareil : on lui donne un réglage adapté, sauf si son égaliseur a déjà été touché */
function eqAuto(key, name) {
  const st = S.settings; if (!st.eqByOut || st.eqGuess === false) return false;
  const sv = st.eqOut?.[key]; if (sv && (sv.auto || sv.eqPreset !== 'flat')) return false;
  const k = eqGuess(key, name); if (!k) return false;
  const was = { eq: [...(sv?.eq || [0, 0, 0])], eqPreset: 'flat' };
  st.eq = [...EQ_DEVICES[k][1]]; st.eqPreset = 'dev-' + k; applyEq(); st.eqOut[key].auto = 1; save('settings');
  toast(`Son réglé pour « ${name} » : ${EQ_DEVICES[k][0].toLowerCase()}`, 'vol', null, { label: 'Annuler', fn: () => { st.eq = was.eq; st.eqPreset = 'flat'; applyEq(); st.eqOut[key].auto = 1; save('settings'); if (route.v === 'settings') rerender(); } });
  return true;
}
const eqDevHTML = () => `<div class="set-row"><div class="lab"><b>Type d’appareil</b><small>Nightloop le devine au nom de l’appareil. Corrige-le ici s’il se trompe.</small></div><div class="seg" id="eq-dev">${Object.entries(EQ_DEVICES).map(([k, [n]]) => `<button data-eqd="${k}" class="${S.settings.eqPreset === 'dev-' + k ? 'on' : ''}">${n}</button>`).join('')}</div></div>`;
function eqDevBind(v) {
  $$('[data-eqd]', v).forEach(b => b.onclick = () => { const st = S.settings, k = b.dataset.eqd; st.eq = [...EQ_DEVICES[k][1]]; st.eqPreset = 'dev-' + k; applyEq(); if (st.eqOut?.[OUT.key]) st.eqOut[OUT.key].auto = 1; save('settings'); rerender(); });
}

/* ---------- carrousel : le son voisin suit le doigt, puis prend la place ---------- */
const calmUI = () => !!S.settings.calm;      // le réglage « calme » de Nightloop décide : beaucoup de téléphones et de PC coupent les animations du système pour aller plus vite
const peekPrev = () => remoteDev() ? null : P.back.length ? P.back[P.back.length - 1].t : P.pos > 0 ? P.list[P.order[P.pos - 1]] : null;
const peekSide = dir => dir > 0 ? (remoteDev() ? M?.up?.[0] : peekNext()) || null : peekPrev();
/** el : ce qui glisse ; html(t) : contenu du voisin ; width() : distance entre les deux ; tilt : légère rotation */
function carousel(el, { html, width, cls, tilt = 0 }) {
  let g = null, gd = 0, busy = false;
  const put = (dx, anim) => {
    const w = width(), tr = anim ? `transform ${anim}ms cubic-bezier(.22,.8,.3,1), opacity ${anim}ms` : 'none', k = Math.min(1, Math.abs(dx) / w);
    el.style.transition = tr; el.style.transform = `translateX(${dx}px) scale(${1 - k * .1}) rotate(${dx / w * tilt}deg)`; el.style.opacity = String(1 - k * .5);
    if (g) { const x = dx + gd * w; g.style.transition = tr; g.style.transform = `translateX(${x}px) scale(${.9 + k * .1}) rotate(${x / w * tilt}deg)`; g.style.opacity = String(.5 + k * .5); }
  };
  const drop = () => { g?.remove(); g = null; gd = 0; }, free = () => { el.style.transition = el.style.transform = el.style.opacity = ''; };
  const ghost = dir => {
    if (g && gd === dir) return; drop();
    g = document.createElement('div'); g.className = cls; g.setAttribute('aria-hidden', 'true'); g.innerHTML = html(peekSide(dir)); gd = dir;
    el.parentElement.appendChild(g);
    g.style.left = el.offsetLeft + 'px'; g.style.top = el.offsetTop + 'px'; g.style.width = el.offsetWidth + 'px'; g.style.height = el.offsetHeight + 'px';
  };
  return {
    drag(dx) { if (busy || calmUI()) return; ghost(dx < 0 ? 1 : -1); put(dx, 0); },
    reset() { if (busy) return; if (!g) return free(); put(0, 260); setTimeout(() => { if (!busy) { drop(); free(); } }, 270); },
    async go(dir, act) {
      if (busy) return; if (calmUI()) { drop(); free(); return act(); }
      busy = true;
      try {
        ghost(dir); if (!el.style.transform) { put(0, 0); void el.offsetWidth; }
        put(-dir * width(), 240); await sleep(245);
        act(); free(); el.style.transition = 'none'; el.style.opacity = '0';           // le voisin reste affiché le temps que la vraie pochette soit prête
        const im = () => el.querySelector('img:not(.cover-swap-out)'), t0 = performance.now();
        while (performance.now() - t0 < 1200 && !(im()?.complete && im().naturalWidth)) await sleep(40);
      } finally { free(); const old = g; g = null; gd = 0; if (old) { old.style.transition = 'opacity .18s'; old.style.opacity = '0'; setTimeout(() => old.remove(), 190); } busy = false; }
    },
  };
}
const coverGhost = t => `<div class="cover big">${t?.thumb ? `<img class="wide loaded" src="${esc(t.sq ? hiRes(t.thumb) : t.thumb)}" alt="">` : icon('music')}</div>`;
const barGhost = t => t ? `${coverHTML(t)}<div class="pl-meta"><div class="pl-title">${esc(t.title)}</div><div class="pl-artist">${esc(t.artist)}</div></div>` : `<div class="pl-meta"><div class="pl-title">…</div></div>`;

/* ---------- glisser une ligne vers la droite : ajouter à la file d'attente ; dans la file, vers la gauche : l'en retirer ---------- */
let qSwipe = null;
function rowSwipe() {
  let r = null;
  const track = el => el.closest('#rp-q') ? lists.rpq?.tracks[+el.dataset.q] : el.dataset.h ? lastPlayed().find(x => x.id === el.dataset.id) : lists[el.dataset.ctx]?.tracks[+el.dataset.i];
  const end = ok => {
    if (!r) return; const d = r, { el, box, tag, on, t } = r; r = null;
    if (!on) return;
    swipeEat = performance.now() + 400;
    if (d.q) {                                                                          // file d'attente : la ligne sort par la gauche, puis les autres remontent
      el.style.transition = 'transform .2s ease-out'; el.style.transform = ok ? 'translateX(-105%)' : ''; tag.style.transition = 'width .2s ease-out'; tag.style.width = ok ? '100%' : '0px';
      return void setTimeout(() => {
        box.remove(); el.classList.remove('swq'); el.style.transition = ''; qSwipe = null;
        const up = remoteDev() ? M?.up || [] : upcoming(), k = up.indexOf(t), i = k >= 0 ? k : up.findIndex(x => x.id === t.id);      // la file a pu avancer pendant le geste
        if (ok && i >= 0) removeFromQueue(i); else if (ok || d.late) refreshRightPanel();
      }, 210);
    }
    el.style.transition = 'transform .3s cubic-bezier(.3,1.4,.5,1)'; el.style.transform = ''; tag.style.transition = 'width .25s'; tag.style.width = ok ? '100%' : '0px'; box.classList.add('out');
    setTimeout(() => { box.remove(); el.style.transition = ''; el.classList.remove('swq'); }, 300);
    if (ok) swipeAct()[2]?.(t);
  };
  document.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || r || qSwipe || e.target.closest('button, input, .slider')) return;
    const q = e.target.closest('#rp-q .mini-row'), el = q || swipeAct()[2] && e.target.closest('.trow[data-ctx], .ep-row[data-ctx], .mini-row[data-h]'); if (!el || el.closest('#ctx-menu')) return;
    r = { el, q: !!q, t: q && track(q), id: e.pointerId, x: e.clientX, y: e.clientY, on: false };
  }, { passive: true });
  document.addEventListener('pointermove', e => {
    if (!r || e.pointerId !== r.id) return; const dx = (e.clientX - r.x) * (r.q ? -1 : 1), dy = e.clientY - r.y;
    if (!r.on) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) || dx < -12) { r = null; return; }
      if (dx < 14 || dx < Math.abs(dy) * 1.5) return;
      if (r.q && !r.el.isConnected) { const l = lists.rpq?.tracks || [], k = l.indexOf(r.t), n = k >= 0 ? k : l.findIndex(x => x.id === r.t?.id); r.el = $(`#rp-q .mini-row[data-q="${n}"]`); if (!r.el) { r = null; return; } }      // la file s'est redessinée sous le doigt
      r.t = r.q ? r.t : track(r.el); if (!r.t?.id) { r = null; return; }
      const b = r.el.getBoundingClientRect(); r.on = true; r.w = b.width; r.el.classList.add('swq'); if (r.q) qSwipe = r;
      r.tag = document.createElement('div'); r.tag.className = r.q ? 'sw-tag rm' : 'sw-tag'; r.tag.innerHTML = r.q ? `<span>Retirer</span>${icon('trash')}` : `${icon(swipeAct()[1])}<span>${swipeAct()[0]}</span>`;
      const box = document.createElement('div'); box.className = 'sw-box'; box.style.cssText = `left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px`; box.appendChild(r.tag); document.body.appendChild(box); r.box = box;
    }
    const x = Math.max(0, dx > 110 ? 110 + (dx - 110) * .35 : dx), far = dx > 90;
    if (far !== !!r.far) { r.far = far; r.tag.classList.toggle('go', far); if (far) navigator.vibrate?.(12); }
    r.el.style.transition = 'none'; r.el.style.transform = `translateX(${r.q ? -x : x}px)`; r.tag.style.width = x + 'px';
  }, { passive: true });
  document.addEventListener('pointerup', e => { if (r && e.pointerId === r.id) end(!!r.far); }, { passive: true });
  document.addEventListener('pointercancel', e => { if (r && e.pointerId === r.id) end(false); }, { passive: true });
  document.addEventListener('click', e => { if (performance.now() < swipeEat) { e.stopPropagation(); e.preventDefault(); } }, true);     // le geste ne doit pas lancer le son
}
let swipeEat = 0;

/* ---------- animation au toucher : chaque icône a son mouvement ---------- */
const TAP_FX = { shuffle: 'wig', repeat: 'turn', next: 'right', prev: 'left', queue: 'bounce', download: 'down', share: 'up', 'pl-add': 'pop', plus: 'pop', radio: 'wig', devices: 'bounce', mic: 'pop', moon: 'wig', gear: 'turn', trash: 'wig', more: 'bounce', close: 'turn', home: 'bounce', search: 'wig', podcast: 'pop', library: 'wig' };
function tapFx(b) {
  const s = b.querySelector('svg:not([hidden])'), k = s?.querySelector('use')?.getAttribute('href')?.replace('#i-', ''); if (!s || !TAP_FX[k]) return;
  s.style.animation = 'none'; void s.getBoundingClientRect(); s.style.animation = `fx-${TAP_FX[k]} .42s cubic-bezier(.3,1.5,.5,1)`;
  s.addEventListener('animationend', () => { s.style.animation = ''; }, { once: true });
}
/* ---------- déplacer un son dans la file d'attente ----------
   Souris : on attrape la ligne. Doigt : la poignée à droite (le reste de la ligne fait défiler). Clavier : flèches sur la poignée. */
let qDrag = null;
function queueDrag() {
  const box = () => $('#rp-body');
  const start = e => {
    const d = qDrag, q = $('#rp-q'); d.on = true; d.rows = $$('.mini-row', q).map(el => ({ el, y: el.offsetTop, h: el.offsetHeight }));
    d.k = d.rows.findIndex(x => x.el === d.el); d.to = d.k; d.s0 = box().scrollTop; d.t = lists.rpq.tracks[+d.el.dataset.q];
    d.el.classList.add('q-drag'); q.classList.add('q-live'); document.body.classList.add('q-moving'); if (e.pointerType !== 'mouse') navigator.vibrate?.(10);
    d.raf = requestAnimationFrame(tick);
  };
  const place = () => {
    const d = qDrag, me = d.rows[d.k], dy = d.cy - d.y + box().scrollTop - d.s0, lo = d.rows[0].y - me.y - 8, last = d.rows[d.rows.length - 1], hi = last.y + last.h - me.y - me.h + 8, m = Math.max(lo, Math.min(hi, dy));
    d.el.style.transform = `translateY(${m}px)`;
    const top = me.y + m, bot = top + me.h; let to = d.k;
    while (to > 0 && top < d.rows[to - 1].y + d.rows[to - 1].h / 2) to--;
    while (to < d.rows.length - 1 && bot > d.rows[to + 1].y + d.rows[to + 1].h / 2) to++;
    if (to === d.to) return; d.to = to;
    d.rows.forEach((x, i) => { if (i !== d.k) x.el.style.transform = i > d.k && i <= to ? `translateY(${-me.h}px)` : i < d.k && i >= to ? `translateY(${me.h}px)` : ''; });
  };
  const tick = () => {                                           // près d'un bord, la file défile toute seule
    if (!qDrag?.on) return; const b = box(), r = b.getBoundingClientRect(), a = qDrag.cy - r.top, z = r.bottom - qDrag.cy, v = a < 60 ? -(60 - a) / 5 : z < 60 ? (60 - z) / 5 : 0;
    if (v) { const s = b.scrollTop; b.scrollTop = s + Math.max(-14, Math.min(14, v)); if (b.scrollTop !== s) place(); }
    qDrag.raf = requestAnimationFrame(tick);
  };
  const stop = ok => {
    const d = qDrag; if (!d) return; qDrag = null; if (!d.on) return;
    cancelAnimationFrame(d.raf); swipeEat = performance.now() + 300; document.body.classList.remove('q-moving');
    const l = lists.rpq.tracks, at = i => l[+d.rows[i]?.el.dataset.q], nx = at(d.to > d.k ? d.to + 1 : d.to), pv = at(d.to > d.k ? d.to : d.to - 1), s = box().scrollTop;
    const up = remoteDev() ? M?.up || [] : upcoming(), find = t => { const i = up.indexOf(t); return i >= 0 || !t ? i : up.findIndex(x => x.id === t.id); }, from = find(d.t);      // la file a pu avancer pendant le geste
    let to = -1;
    if (ok && d.to !== d.k && from >= 0) { const b = find(pv), n = find(nx); to = b >= 0 ? b + (b < from ? 1 : 0) : n >= 0 ? n - (n > from ? 1 : 0) : -1; }
    if (to >= 0 && to !== from) moveInQueue(from, to); else refreshRightPanel();
    box().scrollTop = s;
  };
  document.addEventListener('pointerdown', e => {
    const el = e.target.closest?.('#rp-q .mini-row'); if (!el || qDrag || e.button || jamGuest()) return;
    const grip = e.target.closest('.q-grip'); if (!grip && (e.pointerType !== 'mouse' || e.target.closest('button'))) return;
    qDrag = { el, id: e.pointerId, x: e.clientX, y: e.clientY, cy: e.clientY, on: false };
  });
  document.addEventListener('pointermove', e => {
    const d = qDrag; if (!d || e.pointerId !== d.id) return; d.cy = e.clientY;
    if (!d.on) { if (Math.abs(e.clientY - d.y) < 6) return; if (!d.el.isConnected) { qDrag = null; return; } start(e); }
    place();
  });
  document.addEventListener('pointerup', e => { if (qDrag?.id === e.pointerId) { const late = qDrag.late && !qDrag.on; stop(true); if (late) refreshRightPanel(); } });
  document.addEventListener('pointercancel', e => { if (qDrag?.id === e.pointerId) stop(false); });
  document.addEventListener('dragstart', e => { if (e.target.closest?.('#rp-q')) e.preventDefault(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && qDrag?.on) { e.stopPropagation(); return stop(false); }
    const g = e.target.closest?.('.q-grip'), v = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!g || !v) return;
    e.preventDefault(); e.stopPropagation(); const i = +g.closest('.mini-row').dataset.q, n = i + v, s = box().scrollTop; if (n < 0 || n >= lists.rpq.tracks.length) return;
    moveInQueue(i, n); box().scrollTop = s; $(`#rp-q .mini-row[data-q="${n}"] .q-grip`)?.focus();
  }, true);
}
function plusInit() {
  rowSwipe(); queueDrag();
  document.addEventListener('click', e => { const b = e.target.closest?.('button'); if (b && !calmUI()) tapFx(b); }, true);
}

/* ---------- mode de lecture en un seul bouton (notification Android) ---------- */
const playMode = () => S.settings.repeat === 'one' ? 'one' : S.settings.repeat === 'all' ? 'all' : S.settings.shuffle ? 'shuffle' : 'off';
/** normal → aléatoire → répéter la file → répéter ce son → normal */
function cycleMode() {
  if (remoteDev() || jamGuest()) return cycleRepeat();
  const st = S.settings, radio = isRadioCtx(), m = { off: radio ? 'all' : 'shuffle', shuffle: 'all', all: 'one', one: 'off' }[playMode()], sh = m === 'shuffle';
  if (st.shuffle !== sh) { st.shuffle = sh; st.smart = false; P.sugg = []; if (P.list.length) buildOrder(P.order[P.pos]); }
  st.repeat = m === 'all' || m === 'one' ? m : 'off'; save('settings');
  syncModeButtons(); refreshRightPanel(); reportState(); nativeMedia();
}
