/* =====================================================================
   AURA — personnalisation : couleurs, fond, formes, visualiseur, accueil.
   Réglages propres à cet appareil (S.settings). (Chargé avant app.js.)
   ===================================================================== */
'use strict';
const CU_COLORS = [['#8b5cf6', "Purple"], ['#ec4899', "Pink"], ['#ef4444', "Red"], ['#f97316', 'Orange'], ['#eab308', "Yellow"], ['#22c55e', "Green"], ['#14b8a6', 'Turquoise'], ['#3b82f6', "Blue"], ['#e4e4e7', "Silver"]];
const CU = {                                               // clé : [titre, aide, [valeur, nom, niveau requis]…]
  bg: ["Background", "The mood behind the whole app.", [['', "Lights"], ['soft', "Gradient"], ['stars', "Stars"], ['black', "Pure black"]]],
  vizStyle: ["Full-screen visualizer", "The animation that follows the music.", [['', "Bars"], ['wave', "Wave"], ['dots', "Dots"], ['mirror', "Mirror", 3], ['sun', "Sun", 6], ['rings', "Rings", 12]]],
  coverShape: ["Full-screen cover", "The vinyl spins while playing.", [['', "Rounded"], ['square', "Square"], ['vinyl', "Vinyl"]]],
  corners: ["Corners", "Shape of covers and cards.", [['', "Soft"], ['sharp', "Sharp"], ['round', "Very round"]]],
  font: ["Font", "Lettering for the whole app.", [['', 'Nightloop'], ['system', "System"], ['serif', "Elegant"], ['mono', "Typewriter"]]],
  glass: ["Glass effect", "Liquid blurs what's behind it: prettier, but heavier for the device.", [['', "Light"], ['full', "Liquid"], ['off', "None"]]],
  size: ["Content size", "Makes pages bigger or smaller.", [['s', "Small"], ['', "Normal"], ['l', "Large"], ['xl', "Very large"]]],
  lyr: ["Lyrics size", "In full screen.", [['s', "Small"], ['', "Normal"], ['l', "Large"]]],
  lyralign: ["Lyrics alignment", "Left, or in the middle of the screen.", [['', "Left"], ['center', "Centred"]]],
  tabtxt: ["Bottom bar", "On phones: icons with or without their names.", [['', "With names"], ['off', "Icons only"]]],
};
const HOME_SECS = /*fr*/['Pour toi', 'Tes radios', 'Tes mix du jour', 'Nouveautés de tes artistes', 'Écoutés récemment', 'Inspiré de', 'Reprendre l\'écoute', 'Tes podcasts', 'Tes artistes', 'Tes mixes', 'Tendances du moment', 'Ton top', 'Nouveautés rap FR'];
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

/** Mode daltonien : bleu et orange, que tous les types de daltonisme distinguent. */
const CB_COLORS = { accent: '#6cb8ff', accent2: '#ffb020', deep: '#0d1c30', rgb: [108, 184, 255], rgb2: [255, 176, 32] };
/** Couleur choisie par l'utilisateur à la place de celle de la pochette. */
function themeColors() {
  const t = S.settings.theme; if (!/^#[0-9a-f]{6}$/i.test(t || '')) return S.settings.cb ? CB_COLORS : null;
  const [h, s0, l0] = rgb2hsl(...hexRgb(t)), s = s0 < .12 ? s0 : clamp(s0, .5, .95), l = clamp(l0, .55, .86), h2 = (h + .11) % 1;
  return { accent: hsl(h, s, l), accent2: hsl(h2, s, clamp(l - .04, .5, .8)), deep: hsl(h, s * .55, .13), rgb: hsl2rgb(h, s, l), rgb2: hsl2rgb(h2, s, clamp(l - .04, .5, .8)) };
}
function applyCustom() {
  for (const k in CU) document.body.dataset[k] = S.settings[k] || '';
}
function customHTML() {
  const st = S.settings, lv = GUEST ? 1 : myLvl(), hid = st.homeHide || [], th = /^#/.test(st.theme || '') ? st.theme : '';
  return `<div class="set-group"><h2>Customization</h2>
    ${themesHTML()}${habitsHTML()}
    <div class="set-row"><div class="lab"><b>Colour</b><small>Auto: it follows the cover of the current song.</small></div><div class="color-pick cu-col"><button data-th="" class="cu-auto ${th ? '' : 'on'}" aria-label="Automatic"></button>${CU_COLORS.map(([c, n]) => `<button data-th="${c}" style="--pc:${c}" class="${th === c ? 'on' : ''}" aria-label="${n}"></button>`).join('')}<label class="cu-own ${th && !CU_COLORS.some(c => c[0] === th) ? 'on' : ''}" style="--pc:${th || '#fff'}">+<input type="color" value="${th || '#8b5cf6'}" aria-label="My colour"></label></div></div>
    ${Object.entries(CU).map(([k, [t, d, o]]) => `<div class="set-row"><div class="lab"><b>${t}</b><small>${d}</small></div><div class="seg">${o.map(([v, n, need]) => `<button data-cu="${k}" data-v="${v}" class="${(st[k] || '') === v ? 'on' : ''}" ${need > lv ? `data-need="${need}"` : ''}>${need > lv ? '🔒 ' : ''}${n}</button>`).join('')}</div></div>`).join('')}
    <div class="set-row cu-prev" aria-label="Preview"><div class="lab"><b>Preview</b><small>What your choices look like, live.</small></div>
      <div class="cu-pv"><div><div class="card cu-card"><div class="cover">${P.track ? `<img src="${esc(P.track.thumb)}" alt="">` : ''}</div></div><b>Corners</b></div>
      <div class="cu-np-box"><div class="np-cover-wrap cu-np"><div class="cover big">${P.track ? `<img src="${esc(P.track.thumb)}" alt="">` : ''}</div></div><b>Cover</b></div>
      <div class="cu-viz-box"><canvas id="cu-viz"></canvas><b>Visualizer</b></div></div></div>
    <div class="set-row cu-home"><div class="lab"><b>Home sections</b><small>Tap a section to hide it or bring it back.</small></div><div class="aw-ti">${HOME_SECS.map((n, i) => `<button class="chip ${hid.includes(n) ? '' : 'on'}" data-hs="${i}">${n === /*fr*/'Inspiré de' ? "Inspired by your last song" : tr(n)}</button>`).join('')}</div></div>
  </div>`;
}
function recolor() {
  const t = themeColors();
  if (t) applyColors(t); else if (P.track) getColors(P.track).then(applyColors); else applyColors({ accent: '#8b5cf6', accent2: '#ec4899', deep: '#1e1236', rgb: [139, 92, 246], rgb2: [236, 72, 153] });
}
function bindCustom(v) {
  const st = S.settings;
  const theme = c => { st.theme = c; save('settings'); recolor(); };
  $$('[data-th]', v).forEach(b => b.onclick = () => { theme(b.dataset.th); rerender(); });
  const own = $('.cu-own input', v); if (own) { own.oninput = () => theme(own.value); own.onchange = () => rerender(); }
  $$('[data-cu]', v).forEach(b => b.onclick = () => {
    if (b.dataset.need) return toast(`Unlocks at level ${b.dataset.need} (Awards page)`, 'trophy');
    st[b.dataset.cu] = b.dataset.v; save('settings'); applyCustom();
    $$(`[data-cu="${b.dataset.cu}"]`, v).forEach(x => x.classList.toggle('on', x === b));
    const pv = $('.cu-prev', v); if (pv && ['corners', 'coverShape', 'vizStyle'].includes(b.dataset.cu)) { pv.classList.remove('flash'); void pv.offsetWidth; pv.classList.add('flash'); pv.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  });
  const pvRow = $('.cu-prev', v), crRow = $('[data-cu="corners"]', v)?.closest('.set-row'); if (pvRow && crRow) crRow.after(pvRow);   // l'aperçu juste sous les réglages qu'il montre
  const cv = $('#cu-viz', v);
  if (cv) {                                                   // visualiseur : la vraie musique si elle joue, sinon une musique imaginaire
    const fake = new Uint8Array(1024), loop = now => {
      if (!cv.isConnected) return;
      let f = null;
      if (E.analyser && E.a?.src && !E.a.paused) { E.analyser.getByteFrequencyData(E.freq); f = E.freq; }
      else { const b = .55 + .45 * Math.abs(Math.sin(now / 260)); for (let i = 0; i < fake.length; i++) fake[i] = 255 * Math.max(0, Math.min(1, (b * (1 - i / 420) + .18 * Math.sin(now / 170 + i / 9)) * (i < 420 ? 1 : 0))); f = fake; }
      try { drawVizOn(cv, f); } catch { }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  $$('[data-hs]', v).forEach(b => b.onclick = () => {
    const n = HOME_SECS[b.dataset.hs], h = st.homeHide || [];
    st.homeHide = h.includes(n) ? h.filter(x => x !== n) : [...h, n]; save('settings'); b.classList.toggle('on', !st.homeHide.includes(n));
  });
}
function homeFilter(v) {
  const h = S.settings.homeHide; if (!h?.length) return;
  $$('.section', v).forEach(s => { const t = $('h2', s)?.textContent.trim() || ''; if (h.some(n => t.startsWith(tr(n)))) s.hidden = true; });
}

/* ---------- visualiseurs plein écran ---------- */
const vizVal = (f, i, n) => f[Math.floor(Math.pow(i / n, 1.5) * 300) + 2] / 255;
const vizCol = (i, a) => `rgba(${palette[i].join(',')},${a})`;
const VIZ = {
  wave(x, w, h, d, f) {
    for (const [c, k, a] of [['rgb2', .75, .28], ['rgb', 1, .45]]) {
      x.beginPath(); x.moveTo(0, h);
      const n = 28; let py = h, px = 0;
      for (let i = 0; i <= n; i++) {
        const m = Math.abs(i - n / 2) / (n / 2), X = i / n * w, Y = h - Math.pow(vizVal(f, m * n * .8, n), 1.8) * h * k;
        if (i) x.quadraticCurveTo(px, py, (px + X) / 2, (py + Y) / 2); else x.lineTo(X, Y);
        px = X; py = Y;
      }
      x.lineTo(w, py); x.lineTo(w, h); x.fillStyle = vizCol(c, a); x.fill();
    }
  },
  dots(x, w, h, d, f) {
    const n = Math.round(w / (14 * d)), s = w / n, r = s * .24;
    for (let i = 0; i < n; i++) {
      const m = Math.abs(i - n / 2) / (n / 2), k = Math.round(Math.pow(vizVal(f, m * n * .9, n), 2) * h / s);
      for (let j = 0; j < k; j++) { x.fillStyle = vizCol(j > k * .6 ? 'rgb2' : 'rgb', .75 - j / k * .4); x.beginPath(); x.arc((i + .5) * s, h - (j + .5) * s, r, 0, 7); x.fill(); }
    }
  },
  mirror(x, w, h, d, f) {
    const n = 64, b = w / n;
    for (let i = 0; i < n; i++) {
      const m = Math.abs(i - n / 2) / (n / 2), v = Math.pow(vizVal(f, m * n * .9, n), 2) * h * .48;
      x.fillStyle = vizCol('rgb', .6); x.fillRect(i * b + b * .25, h / 2 - v, b * .5, v);
      x.fillStyle = vizCol('rgb2', .35); x.fillRect(i * b + b * .25, h / 2, b * .5, v);
    }
  },
  /* ondes (niveau 12) : des cercles qui partent du centre au rythme des basses, chacun teinté par sa bande de fréquences */
  rings(x, w, h, d, f) {
    const t = performance.now() / 1000, cx = w / 2, cy = h;
    let bass = 0; for (let k = 2; k < 12; k++) bass += f[k]; bass /= 10 * 255;
    VIZ.rings.b = (VIZ.rings.b || 0) * .8 + bass * .2;
    x.save(); x.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 9; k++) {
      const ph = (t * .18 + k / 9) % 1, v = vizVal(f, ph * 60, 72), r = ph * h * .95 + VIZ.rings.b * 20 * d;
      x.lineWidth = (1 + v * 7) * d; x.strokeStyle = vizCol(k % 2 ? 'rgb' : 'rgb2', (1 - ph) * (.15 + v * .6));
      x.beginPath(); x.arc(cx, cy, r, Math.PI, 0); x.stroke();
    }
    x.restore();
  },
  /* soleil : un cœur lumineux qui respire avec les basses, sans bord net, d'où partent des rayons
     en dégradé (transparents près du cœur, vifs au bout) ; la couronne tourne doucement */
  sun(x, w, h, d, f) {
    const t = performance.now() / 1000, cx = w / 2, cy = h;
    let bass = 0; for (let k = 2; k < 12; k++) bass += f[k]; bass /= 10 * 255;
    VIZ.sun.b = (VIZ.sun.b || 0) * .8 + bass * .2;                     // basses lissées : le cœur respire sans trembler
    const b = VIZ.sun.b, r0 = Math.min(h * .3, w * .16) * (1 + b * .22), maxR = h * .97;   // rien ne dépasse du haut : sinon les rayons sont coupés net
    const reach = Math.max(0, (maxR - r0 * 1.25) / 1.08);
    x.save(); x.globalCompositeOperation = 'lighter';
    let g = x.createRadialGradient(cx, cy, 0, cx, cy, r0 * 2.6);       // halo large et diffus
    g.addColorStop(0, vizCol('rgb', .30 + b * .25)); g.addColorStop(.45, vizCol('rgb2', .10 + b * .1)); g.addColorStop(1, vizCol('rgb2', 0));
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r0 * 2.6, Math.PI, 0); x.fill();
    const n = 96, rot = t * .12;                                         // rayons : invisibles près du cœur, vifs au bout
    g = x.createRadialGradient(cx, cy, r0 * .55, cx, cy, maxR);
    g.addColorStop(0, vizCol('rgb', 0)); g.addColorStop(.18, vizCol('rgb', .35)); g.addColorStop(.55, vizCol('rgb2', .75)); g.addColorStop(.85, vizCol('rgb2', .9)); g.addColorStop(1, vizCol('rgb2', .15));
    x.strokeStyle = g; x.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const p = (i / n + rot / (Math.PI * 2)) % 1, a = Math.PI * (1 + p);   // la couronne tourne, les fréquences restent symétriques
      const m = Math.abs(p - .5) * 2, v = Math.pow(vizVal(f, m * n * .8, n), 1.7);
      const len = Math.min(maxR - r0, r0 * .25 + v * reach * (1 + .08 * Math.sin(t * 2.2 + i * .7))), c = Math.cos(a), s = Math.sin(a);
      x.lineWidth = (1.6 + v * 3.2) * d;
      x.beginPath(); x.moveTo(cx + c * r0 * .6, cy + s * r0 * .6); x.lineTo(cx + c * (r0 + len), cy + s * (r0 + len)); x.stroke();
    }
    g = x.createRadialGradient(cx, cy, 0, cx, cy, r0 * 1.15);            // cœur : dégradé vers l'intérieur, sans contour
    g.addColorStop(0, `rgba(255,255,255,${.55 + b * .35})`); g.addColorStop(.35, vizCol('rgb2', .55)); g.addColorStop(.75, vizCol('rgb', .25)); g.addColorStop(1, vizCol('rgb', 0));
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r0 * 1.15, Math.PI, 0); x.fill();
    x.lineWidth = 1.5 * d;                                               // anneaux qui partent du cœur et s'éteignent
    for (let k = 0; k < 3; k++) {
      const ph = (t * .35 + k / 3) % 1;
      x.strokeStyle = vizCol('rgb2', (1 - ph) * (.22 + b * .3)); x.beginPath(); x.arc(cx, cy, r0 * (1 + ph * 1.6), Math.PI, 0); x.stroke();
    }
    x.restore();
  },
};
