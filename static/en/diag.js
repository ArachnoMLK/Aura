/* =====================================================================
   AURA — aider Nightloop : mesures de l'appli, diagnostic de l'appareil, suggestions. (Chargé après errlog.js.)
   - Rien n'est mesuré sans accord. La question est posée UNE seule fois par appareil (Accepter / Refuser).
   - Les mesures restent sur l'appareil (localStorage). L'envoi ouvre une page GitHub déjà remplie, que la
     personne valide elle-même : l'appli ne contient aucun jeton (le dépôt est public).
   - Jamais de titre, d'artiste, de recherche, de nom d'appareil choisi par la personne, ni d'adresse.
   Relecture et comparaison : python outils/diagnostics.py
   ===================================================================== */
'use strict';
const DIAG_REPO = 'https://github.com/ArachnoMLK/Aura/issues/new', DIAG_KEY = 'auraDiag', DIAG_OK = 'auraDiagOk';
const diagOn = () => { try { return localStorage.getItem(DIAG_OK) === '1'; } catch { return false; } };
const diagAsked = () => { try { return localStorage.getItem(DIAG_OK) !== null; } catch { return true; } };
let DG = null, dgDirty = false;
/** Tag anonyme de cet appareil (« K7QX2M »), tiré au hasard à la première remontée : il sépare les utilisateurs et relie leurs
    diagnostics à leurs suggestions. Rien à voir avec le matériel, le profil ou le compte. */
function dgTag() {
  let t = ''; try { t = localStorage.getItem('auraTag') || ''; } catch { }
  if (!/^[A-Z2-9]{6}$/.test(t)) { t = [...crypto.getRandomValues(new Uint8Array(6))].map(n => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n % 32]).join(''); try { localStorage.setItem('auraTag', t); } catch { } }
  return t;
}
function dgLoad() {
  if (DG) return DG;
  try { DG = JSON.parse(localStorage.getItem(DIAG_KEY)); } catch { }
  if (!DG || typeof DG !== 'object' || !DG.m) DG = { at: Date.now(), m: {}, btn: {}, slow: {}, err: {} };
  return DG;
}
function dgSave() { if (dgDirty && DG && diagOn()) { dgDirty = false; try { localStorage.setItem(DIAG_KEY, JSON.stringify(DG)); } catch { } } }
/** Une mesure : on garde le nombre total et les 80 dernières valeurs (médiane et 95e centile). */
function dgTime(name, ms) {
  if (!diagOn() || !(ms >= 0) || ms > 120000) return;
  const d = dgLoad(), m = d.m[name] = d.m[name] || { n: 0, l: [] };
  m.n++; m.l.push(Math.round(ms)); if (m.l.length > 80) m.l.shift(); dgDirty = true;
}
function dgCount(group, k, n = 1) { if (!diagOn()) return; const d = dgLoad(); d[group][k] = (d[group][k] || 0) + n; dgDirty = true; }
/** Journal : les 60 derniers évènements techniques, avec l'heure et la situation (jamais de titre ni de recherche). */
let dgTrims = 0;
function dgLog(k, x = {}) {
  if (!diagOn()) return; const d = dgLoad(), l = d.j = d.j || [], last = l[l.length - 1], c = navigator.connection;
  const e = { t: Math.round(Date.now() / 1000), k, ...x, r: OFFLINE ? "offline" : c?.type || c?.effectiveType || '', ...(document.hidden ? { fond: 1 } : {}) };
  if (performance.memory) e.mo = Math.round(performance.memory.usedJSHeapSize / 1048576);
  if (last && last.k === k && e.t - last.t < 5) { last.n = (last.n || 1) + 1; last.t = e.t; } else l.push(e);
  if (l.length > 60) l.splice(0, l.length - 60); dgDirty = true;
}
const dgLine = e => { const p = n => String(n).padStart(2, '0'), x = new Date(e.t * 1000), { t, k, n, ...o } = e; return `${p(x.getDate())}/${p(x.getMonth() + 1)} ${p(x.getHours())}:${p(x.getMinutes())}:${p(x.getSeconds())} ${k}${n > 1 ? ' ×' + n : ''} (${Object.entries(o).filter(([, v]) => v !== '').map(([a, b]) => a + ' ' + b).join(', ')})`; };
addEventListener('online', () => dgLog("network back")); addEventListener('offline', () => dgLog("network lost"));
/** Android manque de mémoire : on libère ce qui peut l'être sans couper la musique */
window.auraTrim = lvl => {
  dgTrims++; dgLog("memory requested by Android", { niveau: lvl });
  if (document.hidden) { memo.clear(); for (const k in lists) if (!['rpq', 'home'].includes(k) && !document.querySelector(`[data-ctx="${CSS.escape(k)}"], [data-vk="${CSS.escape(k)}"]`)) delete lists[k]; }
};
/** Nightloop s'est-elle fermée pendant qu'un son jouait ? (marque posée pendant la lecture, retirée à la pause) */
function dgAlive() { try { if (P.track && !P.paused) localStorage.setItem('auraAlive', Date.now()); else localStorage.removeItem('auraAlive'); } catch { } }
setInterval(dgAlive, 5000); addEventListener('pagehide', () => { try { localStorage.removeItem('auraAlive'); } catch { } });
addEventListener('load', () => setTimeout(() => { let a = 0; try { a = +localStorage.getItem('auraAlive'); localStorage.removeItem('auraAlive'); } catch { } if (a) dgLog("closed while playing", { il_y_a_min: Math.round((Date.now() - a) / 60000) }); }, 1500));
const dgPct = (l, p) => { const s = [...l].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };

/* ---------- boutons : un nom technique fixe (id, action), jamais le texte affiché ---------- */
const DG_NAME = /^[a-z]+(?:[-_][a-z]+){0,3}$/i;
function dgBtn(el) {
  const b = el?.closest?.('button, [data-act], [data-nav], .card, .tile, .trow, .mini-row, .switch, summary'); if (!b) return '';
  const ok = s => s && s.length <= 28 && DG_NAME.test(s) ? s : '';
  for (const k of ['act', 'nav', 'sw', 'rp']) if (ok(b.dataset[k])) return k + ':' + b.dataset[k];
  if (ok(b.id)) return b.id;
  const ds = Object.keys(b.dataset).find(k => !['id', 'tip', 'i'].includes(k) && ok(k));       // data-fr="neon" -> « data-fr », sans la valeur
  return ds ? 'data-' + ds : ok(b.classList[0]) ? '.' + b.classList[0] : '';
}
document.addEventListener('click', e => { if (e.isTrusted && diagOn()) { const n = dgBtn(e.target); if (n) dgCount('btn', n); } }, true);

/* ---------- latences ---------- */
try {                                                                // délai entre un appui et l'image suivante (API « Event Timing »)
  const seen = new Set();
  new PerformanceObserver(l => {
    if (!diagOn()) return;
    for (const e of l.getEntries()) {
      if (!e.interactionId || seen.has(e.interactionId)) continue;
      seen.add(e.interactionId); if (seen.size > 200) seen.clear();
      dgTime('appui', e.duration);
      if (e.duration >= 200) { const n = dgBtn(e.target); if (n) { const d = dgLoad(); d.slow[n] = Math.max(d.slow[n] || 0, Math.round(e.duration)); dgDirty = true; } }
    }
  }).observe({ type: 'event', durationThreshold: 16, buffered: false });
} catch { }
try { new PerformanceObserver(l => { for (const e of l.getEntries()) dgTime('blocage', e.duration); }).observe({ type: 'longtask' }); } catch { }
/** temps de réponse du moteur de Nightloop, par famille d'adresse (sans identifiant ni recherche) */
const dgFetch = window.fetch.bind(window);
window.fetch = (u, o) => {
  const m = diagOn() && /^\/api\/(search|playable|prepare|lyrics|radio|music|colors|library)(?=[/?]|$)/.exec(String(u?.url || u));
  if (!m) return dgFetch(u, o);
  const t0 = performance.now();
  return dgFetch(u, o).then(r => { if (r.ok) dgTime('moteur ' + m[1], performance.now() - t0); else dgCount('err', 'moteur ' + m[1] + ' ' + r.status); return r; });
};
/** lancement d'un son : de la demande jusqu'au premier son entendu */
let dgPlay = null;
function dgPlayStart(t) { dgPlay = { t0: performance.now(), k: S.downloads?.[t.id] ? "downloaded song" : "online song" }; }
function dgPlayed() { if (dgPlay) { dgTime(dgPlay.k, performance.now() - dgPlay.t0); dgPlay = null; } }
function dgPlayFail() {
  const a = E.a; dgLog("playback failed", { code: a?.error?.code || 0, etat: a?.readyState, reseau_audio: a?.networkState, a_s: Math.round(a?.currentTime || 0), source: S.downloads?.[P.track?.id] ? "downloaded" : "online", essai: (P.retry?.n || 0) + 1 });
  if (dgPlay) { dgCount('err', dgPlay.k); dgPlay = null; } }
/** changement de page : de la demande à l'affichage */
function dgPage(v) { if (!diagOn()) return; const t0 = performance.now(), k = 'page ' + (DG_NAME.test(v || '') ? v : 'autre'); requestAnimationFrame(() => setTimeout(() => dgTime(k, performance.now() - t0), 0)); }
/** fluidité : images par seconde (fenêtre visible), séparées entre pages et lecteur en grand */
let dgF = { n: 0, t0: 0, w: '' };
function dgFrame(ts, np) {
  const w = np ? "player fps" : "page fps";
  if (!diagOn() || !document.hasFocus() || w !== dgF.w || ts - dgF.last > 1000) { dgF = { n: 0, t0: ts, last: ts, w }; return; }
  dgF.n++; dgF.last = ts;
  if (ts - dgF.t0 > 10000) { dgTime(w, dgF.n * 1000 / (ts - dgF.t0)); dgF = { n: 0, t0: ts, last: ts, w }; }
}
setInterval(dgSave, 15000);
document.addEventListener('visibilitychange', () => { if (document.hidden) dgSave(); });
window.addEventListener('load', () => setTimeout(() => { const n = performance.getEntriesByType('navigation')[0]; if (n) dgTime("startup", n.loadEventEnd); }, 0));

/* ---------- appareil ---------- */
function dgGpu() {
  try {
    const g = document.createElement('canvas').getContext('webgl'); if (!g) return 'aucun';
    const x = g.getExtension('WEBGL_debug_renderer_info'), r = String(g.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : g.RENDERER) || '');
    g.getExtension('WEBGL_lose_context')?.loseContext();
    return r.slice(0, 90);
  } catch { return '?'; }
}
async function dgDevice() {
  const d = { app: window.AuraNative ? 'Android' : STANDALONE || !IS_LAN ? 'PC' : 'navigateur', cpu_coeurs: navigator.hardwareConcurrency || 0, ram_go: navigator.deviceMemory || 0, gpu: dgGpu(),
    ecran: `${screen.width}x${screen.height}@${Math.round(devicePixelRatio * 100) / 100}`, reseau: navigator.connection?.type || navigator.connection?.effectiveType || '' };
  const b = navigator.userAgentData?.brands?.find(x => /Chrom|Edge|WebView/.test(x.brand)); if (b) d.moteur = `${b.brand} ${b.version}`;
  try { if (window.AuraNative?.deviceInfo) Object.assign(d, JSON.parse(AuraNative.deviceInfo())); else if (!IS_LAN) Object.assign(d, await (await dgFetch('/api/device', { cache: 'no-store' })).json()); } catch { }
  if (E.ctx) { d.audio_hz = E.ctx.sampleRate; d.audio_latence_ms = Math.round(((E.ctx.baseLatency || 0) + (E.ctx.outputLatency || 0)) * 1000); }
  return d;
}

/* ---------- rapport ---------- */
async function dgReport() {
  const d = dgLoad(), st = S.settings, m = {};
  for (const k in d.m) m[k] = [d.m[k].n, dgPct(d.m[k].l, .5), dgPct(d.m[k].l, /^fps/.test(k) ? .05 : .95)];        // fps : le « pire » est le plus bas
  const top = (o, n) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));
  return { s: 1, id: dgTag(), v: NEWS[0].v, jours: Math.max(1, Math.round((Date.now() - d.at) / 864e5)), appareil: await dgDevice(),
    reglages: { rendu: st.perf || 'auto', effets: !!st.effects, calme: !!st.calm, visu: st.viz ? st.vizStyle || 'barres' : 'non', fond: st.bg || 'lumieres', fondu: st.crossfade, leger: document.body.classList.contains('lite') },
    mesures: m, boutons: top(d.btn, 25), lents: top(d.slow, 10), erreurs: top(d.err, 10), js: errList().slice(-5).map(e => `${e.w} : ${e.m}`.slice(0, 120)), journal: (d.j || []).slice(-20).map(dgLine) };
}
const DG_LAB = { app: "App", modele: "Model", os: "System", puce: "Processor", cpu_coeurs: "Cores", ram_go: "Memory (GB)", ram_libre_go: "Free memory (GB)", gpu: "Graphics card", ecran: "Screen", hz: "Screen (Hz)", sorties: "Audio outputs", ram_juste: "Memory almost full", appli_mo: "Memory used by Nightloop (MB)", fermetures: "Last shutdowns", reseau: "Network", moteur: "Web engine", economie: "Power saving", chauffe: "Heat", audio_hz: 'Audio (Hz)', audio_latence_ms: "Audio latency (ms)" };
function dgText(r) {
  const val = x => Array.isArray(x) ? x.join(', ') : x === true ? 'oui' : x === false ? 'non' : String(x), u = k => /^fps/.test(k) ? 'images/s' : 'ms';
  return [`Device #${r.id} · Nightloop ${vName(r.v)} · ${r.jours} day${r.jours > 1 ? 's' : ''} of measurements`, '', "### Device", ...Object.entries(r.appareil).filter(([, x]) => x !== '' && x !== 0).map(([k, x]) => `- ${DG_LAB[k] || k} : ${val(x)}`),
    '', "### Settings", Object.entries(r.reglages).map(([k, x]) => `${k} : ${val(x)}`).join(', '),
    '', "### Speed (normal / worst case)", ...(Object.keys(r.mesures).length ? Object.entries(r.mesures).map(([k, [n, a, b]]) => `- ${k}: ${a} / ${b} ${u(k)} (${n} times)`) : ["- no measurements yet"]),
    '', "### Most used buttons", Object.entries(r.boutons).map(([k, n]) => `${k} ×${n}`).join(', ') || 'aucun',
    ...(Object.keys(r.lents).length ? ['', "### Slow buttons", Object.entries(r.lents).map(([k, n]) => `${k} ${n} ms`).join(', ')] : []),
    ...(Object.keys(r.erreurs).length ? ['', "### Failures", Object.entries(r.erreurs).map(([k, n]) => `${k} ×${n}`).join(', ')] : []),
    ...(r.js?.length ? ['', "### Interface errors", ...r.js.map(x => '- ' + x)] : []),
    ...(r.journal?.length ? ['', "### Technical log", ...r.journal.map(x => '- ' + x)] : [])].join('\n');
}
/** Adresse GitHub déjà remplie ; trop longue, GitHub la refuse : on enlève alors les boutons les moins utilisés. */
function dgUrl(title, r) {
  const make = full => `${DIAG_REPO}?title=${encodeURIComponent(title)}&body=${encodeURIComponent((full ? dgText(r) + '\n\n' : '') + '```json\n' + JSON.stringify(r) + '\n```')}`;
  let u = make(true); if (u.length > 7000) u = make(false);
  while (u.length > 7000 && r.journal?.length) { r.journal.shift(); u = make(false); }
  while (u.length > 7000 && Object.keys(r.boutons).length) { const k = Object.keys(r.boutons); delete r.boutons[k[k.length - 1]]; u = make(false); }
  return u;
}
async function diagModal() {
  const r = await dgReport(), txt = dgText(r), on = diagOn(), url = dgUrl(`[Diagnostic] #${r.id} · ${r.appareil.modele || r.appareil.app} · Nightloop ${vName(r.v)}`, JSON.parse(JSON.stringify(r)));
  modal(`<h2>Send a diagnostic</h2>
    <p class="muted">This is exactly what will be sent. GitHub opens with the text already filled in: just tap "Create" (you need a GitHub account). The page is public and shows your GitHub username.${on ? '' : " Measurements are off: only the device info is here."}</p>
    <textarea class="err-rep" readonly aria-label="Diagnostic">${esc(txt)}</textarea>
    <div class="row"><a class="btn solid" id="dg-send" target="_blank" rel="noopener" href="${esc(url)}">${icon('share')}Send on GitHub</a><button class="btn" id="dg-copy">Copy</button><button class="btn ghost" data-close>Close</button></div>`, m => {
    $('#dg-copy', m).onclick = async () => toast(await copyText(txt + '\n\n' + JSON.stringify(r)) ? "Diagnostic copied ✓" : "Couldn't copy", 'check');
    $('#dg-send', m).addEventListener('click', () => setTimeout(closeModal, 300));
  });
}

/* ---------- suggestions ---------- */
const DG_KINDS = ["Idea", "Improvement", "Something's broken"];
function suggestModal() {
  let kind = DG_KINDS[0];
  modal(`<h2>Any suggestion?</h2><p class="muted">Tell us what you'd like in Nightloop. GitHub opens with your text: just tap "Create" (you need a GitHub account, and the page is public).</p>
    <div class="seg dg-kind">${DG_KINDS.map((k, i) => `<button data-kind="${i}" class="${i ? '' : 'on'}">${k}</button>`).join('')}</div>
    <input class="dg-in" id="sg-t" maxlength="80" placeholder="In one sentence" aria-label="Title">
    <textarea class="dg-in" id="sg-b" maxlength="1500" rows="5" placeholder="Details (optional)" aria-label="Details"></textarea>
    <div class="row"><a class="btn solid off" id="sg-send" target="_blank" rel="noopener">${icon('share')}Send on GitHub</a><button class="btn" id="sg-copy">Copy</button><button class="btn ghost" data-close>Close</button></div>`, m => {
    const t = $('#sg-t', m), b = $('#sg-b', m), a = $('#sg-send', m);
    const body = () => `${b.value.trim() || t.value.trim()}\n\n_#${dgTag()} · ${kind} · Nightloop ${vName(NEWS[0].v)} · ${window.AuraNative ? 'Android' : 'PC'}_`;
    const sync = () => { const ok = t.value.trim().length >= 3; a.classList.toggle('off', !ok); if (ok) a.href = `${DIAG_REPO}?title=${encodeURIComponent(`[Suggestion] #${dgTag()} · ${t.value.trim()}`)}&body=${encodeURIComponent(body())}`; else a.removeAttribute('href'); };
    t.oninput = b.oninput = sync;
    $$('[data-kind]', m).forEach(x => x.onclick = () => { kind = DG_KINDS[+x.dataset.kind]; $$('[data-kind]', m).forEach(y => y.classList.toggle('on', y === x)); sync(); });
    a.addEventListener('click', e => { if (!a.href) { e.preventDefault(); t.focus(); return toast("Write your suggestion first", 'close'); } setTimeout(closeModal, 300); });
    $('#sg-copy', m).onclick = async () => toast(await copyText(`${t.value}\n${body()}`) ? "Suggestion copied ✓" : "Couldn't copy", 'check');
    if (!window.AuraNative) t.focus();
  });
}

/* ---------- accord : demandé une seule fois par appareil ---------- */
function diagSet(on) {
  try { localStorage.setItem(DIAG_OK, on ? '1' : '0'); if (!on) localStorage.removeItem(DIAG_KEY); } catch { }
  if (!on) { DG = null; dgDirty = false; }
}
function diagAsk() {
  diagSet(false);                                                    // fenêtre fermée sans répondre = refus, et on ne redemande pas
  modal(`<div class="dg-ask"><div class="dg-orb" aria-hidden="true"></div><h2>Help us improve Nightloop</h2>
    <p>Let Nightloop measure how well it runs on this device. It helps find what slows the app down and make it better.</p>
    <button class="btn solid" id="dg-yes">Accept</button><button class="btn" id="dg-no">Decline</button>
    <button class="dg-what" id="dg-what" aria-expanded="false">What am I sharing?</button>
    <div class="dg-more" hidden><b>Measured</b><p>Your device (model, system, processor, graphics card, memory, screen, type of audio output), how fast and smooth Nightloop is, failures, a technical log (time, network type, memory, reason for a shutdown), the most used buttons and your display settings.</p>
      <b>Never</b><p>Your music, your searches, your playlists, your name or your location.</p>
      <b>Where it goes</b><p>Everything stays on your device. Nothing leaves unless you send a diagnostic yourself from Settings: it is then published on Nightloop's public GitHub page. A random code, like #K7QX2M, tells devices apart without saying who you are; only your GitHub username is visible. You can change your mind in the same place.</p></div></div>`, m => {
    $('#dg-what', m).onclick = e => { const x = $('.dg-more', m); x.hidden = !x.hidden; e.currentTarget.setAttribute('aria-expanded', !x.hidden); };
    m.dataset.lock = '1';
    $('#dg-yes', m).onclick = () => { diagSet(true); closeModal(); toast("Thanks! 💜 You can send it from Settings > Help Nightloop", 'check'); if (route?.v === 'settings') rerender(); };
    $('#dg-no', m).onclick = () => { diagSet(false); closeModal(); toast("Got it, nothing is measured", 'check'); };
  });
}
async function diagAskOnce() {
  if (GUEST || diagAsked()) return;
  await sleep(6000);
  while (document.hidden || $('#modal-root .backdrop') || document.body.classList.contains('deck') || $('#game') || $('#wrapped') || $('#np.open')) await sleep(2000);
  if (!GUEST && !diagAsked()) diagAsk();
}
