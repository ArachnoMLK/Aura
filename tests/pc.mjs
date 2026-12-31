// Tests automatiques d'Aura PC (lancés par tests/pc.py, sur une copie neuve d'Aura). Chaque partie a une lettre :
// h succès et récompenses · i activité Discord · j file d'attente vérifiée à l'avance · z sons filtrés par le réseau mobile · u tous les boutons, page par page (PC et format téléphone)
// q qualité · n réseau faible · s swipe · p partage · a aléatoire intelligent · f file d'attente · r radios · l comptes liés et export · e stabilité · y wrapped · b blend · d dj et sorties · c fondu · w nouveautés · k raccourcis · g chromecast · v voix et historique · 0 tes propres fichiers
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const prof = process.argv[2], only = (process.argv[3] || '').replace(/\s/g, ''), CHROME = process.argv[4] || 'C:/Program Files/Google/Chrome/Application/chrome.exe', PORT = process.argv[5] || '5199';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ch = spawn(CHROME, ['--headless=new', '--lang=fr-FR', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=9378', `--user-data-dir=${prof}`, '--no-first-run', 'about:blank']);
let t; for (let i = 0; i < 40 && !t; i++) { await sleep(300); try { t = (await (await fetch('http://127.0.0.1:9378/json')).json()).find(x => x.type === 'page'); } catch { } }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const w = {}, ERR = [];
ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { w[d.id](d); delete w[d.id]; } else if (d.method === 'Runtime.exceptionThrown') ERR.push(d.params.exceptionDetails.exception?.description?.split('\n').slice(0, 2).join(' ')); else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') ERR.push('console: ' + d.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 200)); };
const cmd = (method, params = {}) => new Promise(r => { w[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
const js = async e => { const r = await cmd('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) { const m = r.result.exceptionDetails.exception?.description; console.log('  JS!', m?.split('\n')[0]); return undefined; } return r.result.result?.value; };
const until = async (e, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await js(e)) return true; await sleep(300); } return false; };
const SHOTS = process.env.AURA_SHOTS; const shot = async n => { if (!SHOTS) return; const r = await cmd('Page.captureScreenshot', { format: 'png' }); writeFileSync(SHOTS + '/' + n + '.png', Buffer.from(r.result.data, 'base64')); };
const size = (w, h) => cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 });
let ok = 0, ko = 0; const check = (name, v, extra = '') => { v ? ok++ : ko++; console.log((v ? '  OK  ' : '  ÉCHEC ') + name + (extra ? '  — ' + extra : '')); };
const clean = () => js("[...document.body.children].filter(e => /Confirme sur un appareil/.test(e.textContent) && !e.querySelector('#rp-body')).forEach(e => e.remove()); closeModal?.(); 1");
await cmd('Runtime.enable');
await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(5000);
await js(`if (localStorage.getItem('auraDiagOk') === null) localStorage.setItem('auraDiagOk', '0'); 1`);      // la demande d'accord a sa propre partie (m)
const login = async () => { await js("document.querySelector('[data-new]')?.click(); 1"); await sleep(400); await js("if (document.querySelector('#nv-name')) { document.querySelector('#nv-name').value = 'Essai'; document.querySelector('#nv-ok').click(); } 1"); await until("!!document.querySelector('.section')", 30000); await sleep(2500); await clean(); };
await login();
await js(`(() => {
  window.FAIL = {}; window.LOG = []; window.PLAYSTATE = null;
  const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  Object.defineProperty(HTMLMediaElement.prototype, 'src', { get: d.get, set(v) { const k = String(v).split('/').pop().split('?')[0]; const bad = FAIL[k] > 0; if (bad) FAIL[k]--; LOG.push((bad ? 'ECHEC ' : 'ok ') + k); d.set.call(this, bad ? '/api/stream/__/' + k : v); } });
  const of = fetch; window.fetch = (u, o) => { const pm = String(u).split('/api/playable/')[1]?.split('?')[0]; if (pm && window.PSTATE?.[pm]) return Promise.resolve(new Response(JSON.stringify({ state: PSTATE[pm] }), { headers: { 'Content-Type': 'application/json' } })); if (PLAYSTATE && String(u).includes('/api/playable/')) { LOG.push('playable ' + PLAYSTATE); return Promise.resolve(new Response(JSON.stringify({ state: PLAYSTATE }), { headers: { 'Content-Type': 'application/json' } })); } return of(u, o); };
  const o = toast; toast = (...a) => { LOG.push('toast: ' + a[0]); return o(...a); };
  S.settings.shuffle = false; S.settings.smart = false; S.settings.crossfade = 0; S.settings.autoplay = false; save('settings');
})(); 1`);
console.log('titres', await js(`(async () => { const a = await (await fetch("/api/search?q=stromae")).json(), b = await (await fetch("/api/search?q=angele")).json(); window.TT = [...a, ...b].filter(t => t.id.length === 11 && t.id !== 'EmTOTbD5fFE').slice(0, 12); return TT.length })()`));
const T = i => `TT[${i}].id`;

if (!only || only.includes('q')) {
  console.log('\n— Qualité et vérification « lisible »');
  const r = await js(`fetch('/api/playable/' + ${T(0)}).then(r => r.json())`);
  check('un son normal est lisible', r?.state === 'ok', JSON.stringify(r));
  check('la qualité est connue (codec + débit)', !!(r?.q?.codec && (r.q.kbps || r.q.bytes)), JSON.stringify(r?.q));
  const st = await js(`(async () => { const t0 = Date.now(); const r = await fetch('/api/stream/' + TT[11].id, { headers: { Range: 'bytes=0-99999' } }); const b = await r.arrayBuffer(); return r.status + ' ' + b.byteLength + ' octets en ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s'; })()`);
  check('un son jamais préparé se lit directement (délai imposé par YouTube respecté)', /^20[06] 100000 /.test(st || ''), st);
  const g = await js(`fetch('/api/playable/zzzzzzzzzz1').then(r => r.json())`);
  check('un son inexistant n\'est pas « lisible »', g?.state === 'gone' || g?.state === 'err', JSON.stringify(g));
  await js(`playList(TT.slice(0, 6), 0, 'Essai'); 1`); await until(`!E.a.paused && E.a.currentTime > 0.5`, 20000);
  await js('openNP("cover"); 1'); await until(`!document.querySelector('#np-q').hidden`, 8000);
  check('la qualité s\'affiche sous le titre', await js(`!document.querySelector('#np-q').hidden`), await js(`document.querySelector('#np-q').textContent`));
  await js(`document.querySelector('#np-q').click(); 1`); await sleep(500);
  check('la fenêtre « Qualité du son » s\'ouvre', await js(`/Qualité du son/.test(document.querySelector('.modal')?.textContent || '')`), await js(`document.querySelector('.qi')?.textContent.slice(0, 90)`));
  await js('closeModal(); closeNP(); 1');
}

if (!only || only.includes('n')) {
  console.log('\n— Réseau faible : on attend au lieu de passer');
  await js(`LOG = []; QCHK.clear(); P.errors = 0; P.retry = null; PLAYSTATE = 'net'; FAIL[${T(1)}] = 99; playList(TT.slice(0, 6), 1, 'Essai'); 1`);
  await sleep(9000);
  check('le son n\'a PAS été passé', await js(`P.track.id === ${T(1)}`), await js(`LOG.filter(x => /toast|playable/.test(x)).slice(0, 4).join(' | ')`));
  check('le message « Connexion trop faible » apparaît', await js(`LOG.some(x => /Connexion trop faible/.test(x))`));
  check('il reste affiché (bouton Passer)', await js(`[...document.querySelectorAll('.toast')].some(t => /Connexion trop faible/.test(t.textContent) && !t.classList.contains('out'))`));
  await js(`FAIL[${T(1)}] = 0; PLAYSTATE = 'ok'; 1`);
  const back = await until(`P.track.id === ${T(1)} && !E.a.paused && E.a.currentTime > 0.3`, 25000);
  check('la connexion revient : le même son reprend', back, await js(`LOG.filter(x => /toast/.test(x)).slice(-2).join(' | ')`));
  check('le message d\'attente a disparu', await js(`![...document.querySelectorAll('.toast')].some(t => /Connexion trop faible/.test(t.textContent) && !t.classList.contains('out'))`));
  console.log('  — un son vraiment introuvable, lui, est passé');
  await js(`LOG = []; QCHK.clear(); P.errors = 0; P.retry = null; PLAYSTATE = 'gone'; FAIL[${T(2)}] = 99; playList(TT.slice(0, 6), 2, 'Essai'); 1`);
  const sk = await until(`P.track.id === ${T(3)}`, 15000);
  check('le son introuvable est passé au suivant', sk, await js(`LOG.filter(x => /toast/.test(x)).join(' | ')`));
  console.log('  — en pause pendant l\'attente : on ne relance rien tout seul');
  await js(`LOG = []; QCHK.clear(); P.errors = 0; P.retry = null; PLAYSTATE = 'net'; FAIL[${T(4)}] = 99; playList(TT.slice(0, 6), 4, 'Essai'); 1`);
  await until(`LOG.some(x => /Connexion trop faible/.test(x))`, 12000); await js(`togglePlay(); 1`); await sleep(6000);
  check('en pause, le son reste et la lecture ne repart pas', await js(`P.track.id === ${T(4)} && P.paused && !P.waitNet`));
  await js(`FAIL[${T(4)}] = 0; PLAYSTATE = null; togglePlay(); 1`);
  check('la reprise relance le son', await until(`P.track.id === ${T(4)} && !E.a.paused && E.a.currentTime > 0.3`, 20000), await js(`JSON.stringify({ id: P.track.id === TT[4].id, P: P.paused, ap: E.a.paused, ct: E.a.currentTime, err: E.a.error?.code, src: E.a.src.split('/').slice(-2).join('/'), rs: E.a.readyState, ns: E.a.networkState, wait: !!P.waitNet, retry: P.retry, log: LOG.slice(-6) })`));
  console.log('  — « Passer » pendant l\'attente');
  await js(`LOG = []; QCHK.clear(); P.errors = 0; P.retry = null; PLAYSTATE = 'net'; FAIL[${T(0)}] = 99; playList(TT.slice(0, 6), 0, 'Essai'); 1`);
  await until(`LOG.some(x => /Connexion trop faible/.test(x))`, 12000);
  await js(`[...document.querySelectorAll('.toast')].find(t => /Connexion trop faible/.test(t.textContent))?.querySelector('button')?.click(); 1`);
  check('« Passer » passe au son suivant', await until(`P.track.id === ${T(1)}`, 8000));
  await js(`PLAYSTATE = null; FAIL = {}; 1`);
}

if (!only || only.includes('z')) {
  console.log('\n— Réseau mobile qui filtre des sons (mode restreint YouTube)');
  await js(`closeModal?.(); P.user = []; P.sugg = []; S.settings.shuffle = false; S.settings.smart = false; LOG = []; QCHK.clear(); P.errors = 0; P.retry = null; P._filt = 0; S.wifiLater = []; PLAYSTATE = 'filtered'; [0, 1, 2, 3].forEach(i => FAIL[TT[i].id] = 99); S.settings.autoplay = false; playList(TT.slice(0, 6), 0, 'Essai'); 1`);
  const went = await until(`P.track.id === TT[4].id`, 30000);
  check('4 sons filtrés d’affilée sont passés sans arrêter la lecture', went && await js(`!P.paused`), await js(`P.track.title + ' — ' + LOG.filter(x => /toast/.test(x)).join(' | ')`));
  check('un seul message, qui explique le filtrage et le Wi-Fi', await js(`LOG.filter(x => /filtre certains sons/.test(x)).length === 1 && !LOG.some(x => /pas disponible|lecture arrêtée/.test(x))`));
  check('les sons filtrés sont gardés pour le Wi-Fi', await js(`[0, 1, 2, 3].every(i => S.wifiLater.some(t => t.id === TT[i].id)) && JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /wifiLater/.test(k)) || 'null') || '[]').length >= 4`));
  check('le son suivant (lisible) est bien joué', await until(`P.track.id === TT[4].id && !E.a.paused && E.a.currentTime > 0.3`, 20000));
  await js(`PLAYSTATE = null; [0, 1, 2, 3].forEach(i => FAIL[TT[i].id] = 0); S.wifiLater = []; save('wifiLater'); setPaused(true); E.pause(); 1`);
  const e0 = ERR.length; await js(`playTrack({ id: TT[5].id, title: 'Sans pochette', artist: 'Essai' }); 1`); await sleep(1500);
  check('un son sans pochette s’affiche sans erreur (notification comprise)', ERR.length === e0 && await js(`document.querySelector('#t-title, .pl-title')?.textContent.includes('Sans pochette') ?? true`), ERR.slice(e0).join(' | '));
  await js(`setPaused(true); E.pause(); 1`);
  console.log('  — passage Wi-Fi -> 4G : le téléphone signale « hors ligne » un instant');
  await js(`LOG = []; dispatchEvent(new Event('offline')); 1`); await sleep(5000);
  check('une coupure signalée mais Internet marche : Aura ne passe pas hors ligne', await js(`!OFFLINE && !LOG.some(x => /Pas de connexion/.test(x))`), await js(`LOG.join(' | ')`));
  await js(`LOG = []; setOffline(true); netCheck.at = 0; window.__dl = S.downloads; S.downloads = {}; playList(TT.slice(0, 3), 0, 'Essai'); 1`);
  check('cru hors ligne à tort : le son n’est pas sauté, Aura revérifie et le joue', await until(`P.track.id === TT[0].id && !OFFLINE && !E.a.paused && E.a.currentTime > .3`, 20000), await js(`P.track.title + ' — ' + LOG.join(' | ')`));
  await js(`S.downloads = window.__dl; setPaused(true); E.pause(); 1`);
}
if (!only || only.includes('j')) {
  console.log('\n— File d’attente : les sons à venir sont vérifiés à l’avance');
  await js(`closeNP?.(); P.user = []; P.sugg = []; S.settings.shuffle = false; S.settings.smart = false; QCHK.clear(); window.PSTATE = { [TT[2].id]: 'gone', [TT[4].id]: 'filtered' }; playList(TT.slice(0, 7), 0, 'Essai'); 1`);
  await until(`!E.a.paused && E.a.currentTime > .3`, 20000);
  await js(`document.body.classList.remove('rp-open'); toggleRP('queue'); 1`);
  check('les sons illisibles de la file sont grisés avec une croix', await until(`[TT[2].id, TT[4].id].every(id => document.querySelector('#rp-q .mini-row.bad[data-id="' + id + '"] .q-bad'))`, 30000), await js(`[...document.querySelectorAll('#rp-q .mini-row')].map(r => (r.classList.contains('bad') ? '✗ ' : '') + r.querySelector('.tt').textContent).slice(0, 6).join(' | ')`));
  check('les sons lisibles ne sont pas marqués', await js(`[TT[1].id, TT[3].id].every(id => !document.querySelector('#rp-q .mini-row.bad[data-id="' + id + '"]'))`), await js(`JSON.stringify([...QCHK].map(([k, v]) => k.slice(0, 4) + ':' + v.st)) + ' ' + JSON.stringify(TT.slice(0, 7).map(t => t.id.slice(0, 4)))`));
  check('la croix explique pourquoi (réseau mobile pour un son filtré)', await js(`/réseau mobile/.test(document.querySelector('#rp-q .mini-row[data-id="' + TT[4].id + '"] .q-bad')?.dataset.tip || '')`));
  await js(`window.PSTATE = {}; 1`);
  console.log('  — bouton « File d’attente » dans le lecteur en grand');
  await size(1440, 900); await js(`if (!document.body.classList.contains('rp-open')) toggleRP('queue'); openNP('cover'); 1`); await sleep(900);
  await js(`document.querySelector('#np-queue').click(); 1`); await sleep(700);
  check('la file d’attente s’affiche par-dessus le lecteur en grand', await js(`(() => { const r = document.querySelector('#rightpanel').getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.width > 300 && !!el?.closest('#rightpanel') && !!document.querySelector('#rp-q'); })()`), await js(`(() => { const p = document.querySelector('#rightpanel'), cs = getComputedStyle(p), r = p.getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return JSON.stringify({ open: document.body.classList.contains('rp-open'), np: !!document.querySelector('#np.open'), d: cs.display, pos: cs.position, z: cs.zIndex, op: cs.opacity, w: r.width, h: r.height, x: r.left, el: el && (el.id || el.className), tab: rpTab, q: !!document.querySelector('#rp-q') }); })()`));
  await js(`document.querySelector('#np-queue').click(); 1`); await sleep(500);
  check('un 2e appui la referme', await js(`!document.body.classList.contains('rp-open')`));
  await js(`document.querySelector('#np-queue').click(); 1`); await sleep(400); await js(`closeNP(); 1`); await sleep(400);
  check('en fermant le lecteur en grand, le panneau reprend sa place à droite', await js(`document.querySelector('#rightpanel').parentElement.id === 'app'`));
  await js(`closeNP(); setPaused(true); E.pause(); 1`); await cmd('Emulation.clearDeviceMetricsOverride');
}
if (!only || only.includes('h')) {
  console.log('\n— Succès : récompenses de niveau et cadre Pionnier');
  check('un profil neuf n’est plus Pionnier depuis la 2.0', await js(`!pioneer()`)); await js(`statBump('xpio', 1); 1`);
  await js(`go({ v: 'awards' }); 1`); await sleep(900);
  check('cadre « Pionnier » disponible', await js(`!!document.querySelector('[data-fr="pioneer"]:not([disabled])')`));
  check('titre « Pionnier » disponible', await js(`!!document.querySelector('[data-ti="Pionnier"]')`));
  check('les cadres de haut niveau sont verrouillés avec leur niveau', await js(`['galaxy', 'rainbow', 'holo', 'legend'].every(f => document.querySelector('[data-fr="' + f + '"]')?.disabled) && /Niveau 40/.test(document.querySelector('[data-fr="legend"]').textContent)`));
  check('« Prochaines récompenses » s’affiche', await js(`/Prochaines récompenses/.test(document.querySelector('.aw-next')?.textContent || '') && document.querySelectorAll('.aw-next > div').length >= 1`), await js(`document.querySelector('.aw-next')?.innerText.split(String.fromCharCode(10)).join(' | ')`));
  check('ce que débloque chaque niveau est connu', await js(`JSON.stringify([rewardsAt(12), rewardsAt(20), rewardsAt(40)])`) === JSON.stringify([[{ k: 'Cadre', n: 'Flammes' }, { k: 'Visualiseur plein écran', n: 'Ondes' }], [{ k: 'Cadre', n: 'Galaxie' }, { k: 'Titre', n: 'Virtuose' }], [{ k: 'Cadre', n: 'Légende' }, { k: 'Titre', n: 'Mythe' }]]), await js(`JSON.stringify([rewardsAt(12), rewardsAt(20), rewardsAt(40)])`));
  await js(`document.querySelector('[data-fr="pioneer"]').click(); 1`); await sleep(500);
  check('choisir le cadre Pionnier : il s’affiche sur l’avatar', await js(`S.stats.p.frame === 'pioneer' && !!document.querySelector('.aw-top .fr-pioneer')`));
  for (const [nom, on, off] of [['Windows sans animations', () => cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }), () => cmd('Emulation.setEmulatedMedia', { features: [] })], ['mode performance', () => js(`document.body.classList.add('perf'); 1`), () => js(`document.body.classList.remove('perf'); 1`)], ['mode calme', () => js(`document.body.classList.add('calm'); 1`), () => js(`document.body.classList.remove('calm'); 1`)]]) {
    await on(); await sleep(400); const vus = await js(`[...document.querySelectorAll('.aw-fr [class*="fr-"]')].map(e => [/fr-\\w+/.exec(e.className)[0], getComputedStyle(e).boxShadow.split('rgb').length - 1])`);
    check(`${nom} : tous les cadres ont leur anneau`, vus?.length >= 11 && vus.every(v => v[1] >= 3), JSON.stringify(vus)); await js(`document.querySelector('.aw-fr').scrollIntoView({ block: 'center' }); 1`); await sleep(200); await shot('cadres-' + nom.split(' ')[1]); await off();
  }
  await js(`document.querySelector('[data-ti="Pionnier"]').click(); 1`); await sleep(500);
  check('choisir le titre Pionnier', await js(`S.stats.p.title === 'Pionnier' && /Pionnier · Niveau/.test(document.querySelector('.aw-id p').textContent)`));
  await js(`(() => { const c = S.stats.c[DEV.id]; c.sec = (c.sec || 0) + 6e6; })(); LOG = []; awardsCheck(); 1`); await sleep(1500);
  check('en montant de niveau, le message dit ce qui est débloqué', await js(`LOG.some(x => x.includes(' atteint') && x.includes('Débloqué'))`), await js(`LOG.filter(x => /Niveau/.test(x)).join(' | ')`));
  await js(`go({ v: 'home' }); 1`);
}
if (!only || only.includes('i')) {
  console.log('\n— Réglage « Afficher dans Discord »');
  await js(`go({ v: 'settings' }); 1`); await sleep(900);
  check('l’interrupteur est dans les Réglages (activé par défaut)', await js(`!!document.querySelector('#dc-sw.on')`));
  await js(`document.querySelector('#dc-sw').click(); 1`); await sleep(800);
  check('on peut le couper (retenu, et le PC est prévenu)', await js(`S.settings.discord === false && LOG.some(x => /Discord coupée/.test(x))`), await js(`LOG.slice(-2).join(' | ')`));
  await js(`document.querySelector('#dc-sw').click(); 1`); await sleep(800);
  check('et le rallumer', await js(`S.settings.discord !== false && !!document.querySelector('#dc-sw.on')`));
  await js(`go({ v: 'home' }); 1`);
}
if (only?.includes('s')) {          // geste réservé au téléphone : essayé seulement si on le demande
  console.log('\n— Swipe sur la pochette (téléphone)');
  await size(390, 800); await sleep(800);
  await js(`playList(TT.slice(0, 6), 0, 'Essai'); openNP('cover'); 1`); await until(`!E.a.paused && E.a.currentTime > 0.3`, 20000); await sleep(800);
  const touch = async (pts) => { for (const [type, x, y] of pts) { await cmd('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }); await sleep(30); } };
  const swipeX = (x0, x1, y, steps = 8, slow = 0) => { const p = [['touchStart', x0, y]]; for (let i = 1; i <= steps; i++) p.push(['touchMove', x0 + (x1 - x0) * i / steps, y]); p.push(['touchEnd', x1, y]); return slow ? (async () => { for (const q of p) { await touch([q]); await sleep(slow); } })() : touch(p); };
  await cmd('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await swipeX(300, 80, 330); await sleep(1500);
  check('glisser vers la gauche : son suivant', await js(`P.track.id === ${T(1)}`), await js(`P.track.title`));
  await swipeX(80, 320, 330); await sleep(1500);
  check('glisser vers la droite : son précédent', await js(`P.track.id === ${T(0)}`), await js(`P.track.title`));
  await swipeX(300, 150, 330, 12, 90); await sleep(1500);
  check('geste lent mais long : son suivant', await js(`P.track.id === ${T(1)}`));
  await swipeX(200, 170, 330); await sleep(900);
  check('petit geste : rien ne change, la pochette revient', await js(`P.track.id === ${T(1)} && !document.querySelector('#np-cover-wrap').style.transform`));
  await touch([['touchStart', 200, 300], ['touchMove', 200, 360], ['touchMove', 200, 420], ['touchEnd', 200, 420]]); await sleep(900);
  check('glisser vers le bas ferme le lecteur', await js(`!document.querySelector('#np.open')`));
  await cmd('Emulation.setTouchEmulationEnabled', { enabled: false }); await size(1280, 800); await sleep(600);
}

if (!only || only.includes('p')) {
  console.log('\n— Liens de partage');
  await js(`trackMenu(new MouseEvent('click', { clientX: 300, clientY: 300 }), TT[0]); 1`); await sleep(300);
  check('« Partager le lien » est dans le menu d\'un son', await js(`[...document.querySelectorAll('#ctx-menu button')].some(b => /Partager le lien/.test(b.textContent))`));
  await js(`[...document.querySelectorAll('#ctx-menu button')].find(b => /Partager le lien/.test(b.textContent)).click(); 1`); await sleep(400);
  check('le lien Aura et le lien universel (song.link) sont proposés', await js(`document.querySelector('.shl-url input')?.value === shareUrl(TT[0]) && !!document.querySelector('[data-cp="other"]') && shareLinks('track', TT[0]).other === 'https://song.link/y/' + TT[0].id`), await js(`document.querySelector('.shl-url input')?.value`));
  await shot('t_share');
  const sl = await (await fetch('https://song.link/y/' + await js(T(0)), { redirect: 'follow' }).catch(() => null))?.status;
  check('le lien song.link répond', sl === 200, 'HTTP ' + sl);
  await js(`closeModal(); 1`);
}

if (!only || only.includes('a')) {
  console.log('\n— Aléatoire intelligent');
  await js(`S.liked = []; save('liked'); setShuffleMode('smart'); playList(TT.slice(0, 10), 0, 'Ma playlist'); 1`);
  check('des suggestions arrivent', await until(`P.sugg.length > 0`, 25000), await js(`P.sugg.length + ' suggestions | smartOn ' + smartOn() + ' busy ' + smartBusy + ' list ' + P.list.length + ' sh ' + S.settings.shuffle + S.settings.smart + ' off ' + OFFLINE`));
  check('elles sont glissées dans la file', await js(`upcoming().slice(0, 8).filter(t => t.sugg).length >= 1`), await js(`upcoming().slice(0, 12).map(t => t.sugg ? '✦' : '·').join('')`));
  check('jamais un son déjà dans la liste, ni deux fois le même', await js(`(() => { const l = new Set(P.list.map(t => t.id)), s = P.sugg.map(rxSong); return P.sugg.every(t => !l.has(t.id)) && new Set(s).size === s.length; })()`));
  const gaps = await js(`(() => { const l = e => Array.from({ length: 4000 }, () => Reco.gap(e)), m = x => x.reduce((a, b) => a + b, 0) / x.length; return { m: [2, 3, 5].map(e => m(l(e))), d: new Set(l(3)).size, first: Array.from({ length: 500 }, () => Reco.gap(3, true)).every(x => x >= 1) }; })()`);
  check('moments imprévisibles, mais le bon rythme en moyenne', gaps.d >= 6 && gaps.first && [2, 3, 5].every((e, i) => Math.abs(gaps.m[i] - e) < .5), JSON.stringify(gaps));
  const ordre = []; const prevu = await js(`P.gaps = [1, 0, 2, 1, 3, 2]; upcoming().slice(0, 6).map(t => t.id)`);
  for (let i = 0; i < 6; i++) { await js('next(); 1'); await sleep(500); ordre.push(await js(`P.track.id`)); }
  check('la file affichée est bien celle qui se joue', JSON.stringify(ordre) === JSON.stringify(prevu), ordre.join() + ' / ' + prevu.join());
  const av = await js(`(() => { const n = P.track.id, u = upcoming().slice(0, 4).map(t => t.id); return { n, u }; })()`); await js(`prev({ force: true }); 1`); await sleep(500);
  check('retour en arrière : la suite prévue ne change pas', await js(`JSON.stringify(upcoming().slice(0, 4).map(t => t.id))`) === JSON.stringify([av.n, ...av.u.slice(0, 3)]));
  const pres = {}; for (const n of [0, 60]) { await js(`playList(TT.slice(0, 10), 0, 'Ma playlist'); P.smartN = ${n}; P.sugg = []; P.gaps = []; loadSmart(); 1`); await until(`!smartBusy && P.sugg.length > 0`, 30000); pres[n] = await js(`(async () => { const v = new Set([...libPool().values()].map(rxSong)); for (const l of await Promise.all(P.list.map(t => radio(t.id).catch(() => [])))) l.forEach(t => v.add(rxSong(t))); return { n: P.sugg.length, ok: P.sugg.filter(t => v.has(rxSong(t))).length, l: P.sugg.map(t => t.artist) }; })()`); }
  check('au début ou après 60 sons : chaque suggestion est voisine d’un titre de la liste', [0, 60].every(n => pres[n].n >= 3 && pres[n].ok === pres[n].n), [0, 60].map(n => `${pres[n].ok}/${pres[n].n} ${pres[n].l.join(' | ')}`).join('  → '));
  await js(`P.sugg = []; next(); 1`); check('plus de suggestion : il en recherche', await until(`P.sugg.length > 0`, 25000));
  await js(`P.gaps = [1, 2, 2]; 1`);
  for (let i = 0; i < 4 && !(await js(`P.cur === 'sugg'`)); i++) { await js('next(); 1'); await sleep(900); }
  check('une suggestion se joue, marquée d\'une étoile', await js(`P.cur === 'sugg' && !!document.querySelector('#pl-title .sg-mark')`), await js(`P.track.title`));
  await js(`toggleLike(P.track); 1`);
  check('liker une suggestion ne garde pas la marque dans tes likes', await js(`S.liked[0] && !S.liked[0].sugg`));
  await js(`next(); 1`); await sleep(900);
  check('le son suivant (de la playlist) n\'a pas d\'étoile', await js(`P.cur !== 'sugg' && !document.querySelector('#pl-title .sg-mark')`));
  await js(`go({ v: 'settings' }); 1`); await sleep(800);
  check('Réglages : choix du mode aléatoire', await js(`document.querySelectorAll('[data-shuf]').length === 3 && document.querySelector('[data-shuf="smart"]').classList.contains('on')`));
  await js(`document.querySelector('[data-every="2"]').click(); 1`); await sleep(500);
  check('Réglages : suggestions « Souvent »', await js(`S.settings.smartEvery === 2`));
  await js(`document.querySelector('[data-shuf="off"]').click(); 1`); await sleep(500);
  check('Réglages : désactiver l\'aléatoire', await js(`!S.settings.shuffle && !S.settings.smart && !P.sugg.length && !document.querySelector('#btn-shuffle').classList.contains('on')`));
  await js(`document.querySelector('[data-shuf="on"]').click(); 1`); await sleep(400);
  check('Réglages : aléatoire simple, bouton du lecteur à jour', await js(`S.settings.shuffle && !S.settings.smart && document.querySelector('#btn-shuffle').classList.contains('on')`));
  await js(`setShuffleMode('off'); 1`);
  const vrai = process.env.AURA_LIKES ? readFileSync(process.env.AURA_LIKES, 'utf8') : '';                       // essai à la main avec d'autres likes
  await js(`S.liked = ${vrai || 'TT.slice(0, 12)'}; save('liked'); RX.model = null; rxModel(); 1`); await sleep(2500);
  for (let i = 0; i < (vrai ? 3 : 1); i++) {
    await js(`RX.home = null; go({ v: 'library' }); 1`); await sleep(500); await js(`go({ v: 'home' }); 1`); await until(`RX.home?.l?.length`, 30000); await sleep(500);
    const h = await js(`(() => { const k = rxKnown(), l = RX.home.l, f = l.map(s => !k(s.t)); let m = 0, r = 0; f.forEach((x, i) => { r = i && x === f[i - 1] ? r + 1 : 1; if (!x) m = Math.max(m, r); }); const c = {}; l.forEach(s => c[s.art] = (c[s.art] || 0) + 1); return { n: l.length, f: f.filter(Boolean).length, m, cap: Math.max(...Object.values(c)), dup: new Set(l.map(s => rxSong(s.t))).size === l.length, why: l.every(s => s.why), txt: l.map((s, i) => (f[i] ? '✦ ' : '  ') + s.t.title + ' · ' + s.t.artist + '  [' + s.why + ']').join('\\n     ') }; })()`);
    check('« Pour toi » : au moins la moitié jamais écoutée, expliquée, sans doublon', h.n >= 12 && h.f >= h.n / 2 && h.dup && h.why && h.cap <= 2, `${h.f} sur ${h.n}, connus d’affilée : ${h.m}\n     ${h.txt}`); await shot('pourtoi' + i);
  }
  await js(`S.liked = []; save('liked'); go({ v: 'home' }); 1`); await sleep(800);
}

if (!only || only.includes('S')) {
  console.log('\n— Sélection et raccourcis');
  const M = { ctrl: 2, maj: 8, alt: 1 }, clic = async (i, m = 0, b = 'left') => { const p = await js(`(() => { document.querySelector('#toasts').replaceChildren(); const r = document.querySelector('#col-rows .trow[data-i="${i}"] .tt').getBoundingClientRect(); return [r.x + 8, r.y + 6]; })()`); for (const type of ['mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: b, buttons: 1, clickCount: 1, modifiers: m }); await sleep(120); };
  const touche = async (key, m = 0, code = 0) => { const vk = code || key.toUpperCase().charCodeAt(0); for (const type of ['rawKeyDown', 'keyUp']) await cmd('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode: vk, modifiers: m }); await sleep(250); };
  const sel = () => js(`pkTracks().map(t => +t.id.slice(-3)).join()`), pl = (n = 0) => js(`S.playlists.find(p => p.id === '${n ? 'selB' : 'selA'}').tracks.map(t => +t.id.slice(-3)).join()`);
  await size(1280, 900); await js(`closeModal(); S.liked = []; S.playlists = [{ id: 'selA', name: 'Sel A', created: 1, tracks: Array.from({ length: 200 }, (_, i) => ({ ...slim(TT[0]), id: 'selid000' + String(i).padStart(3, '0'), title: 'Son ' + i })) }, { id: 'selB', name: 'Sel B', created: 2, tracks: [] }]; save('playlists'); window.JOUE = []; window.PT0 = playTrack; playTrack = async t => { JOUE.push(t.id); P.track = t; }; go({ v: 'collection', kind: 'playlist', id: 'selA' }); 1`); await sleep(700);
  await js(`document.querySelector('#col-rows').scrollIntoView(); document.activeElement?.blur(); 1`); await sleep(300);
  await js(`document.querySelector('#view-wrap').scrollBy(0, -170); 1`); await sleep(200);
  await clic(1, M.ctrl); await clic(4, M.maj); check('Ctrl + clic puis Maj + clic : la suite est choisie, rien ne se lance', await sel() === '1,2,3,4' && await js(`!JOUE.length`), await sel()); await shot('sel-barre');
  await clic(2); check('un simple clic enlève un titre', await sel() === '1,3,4', await sel());
  await touche('c', M.ctrl); await touche('Escape', 0, 27); check('Échap annule la sélection', await js(`!PK.sel.size && !document.querySelector('#pk-bar')`));
  await touche('a', M.ctrl); check('Ctrl + A : toute la playlist, même les lignes hors écran', await js(`PK.sel.size === 200 && /200/.test(document.querySelector('#pk-bar b').textContent)`)); await touche('Escape', 0, 27);
  await clic(0, M.ctrl); await clic(3, M.ctrl); await touche('Delete', 0, 46); check('Suppr : retirés de la playlist', (await pl()).startsWith('1,2,4,5') && await js(`S.playlists.find(p => p.id === 'selA').tracks.length === 198`));
  await js(`S.playlists.find(p => p.id === 'selA').tracks.push({ ...slim(TT[0]), id: 'selid000900' }); 1`); await touche('z', M.ctrl); check('Ctrl + Z : remis à leur place, le reste gardé', (await pl()).startsWith('0,1,2,3,4,5') && (await pl()).endsWith('199,900'));
  await clic(5, M.ctrl); await clic(2, M.ctrl); await touche('c', M.ctrl); await js(`go({ v: 'collection', kind: 'playlist', id: 'selB' }); 1`); await sleep(600); check('changer de page efface la sélection', await js(`!PK.sel.size`)); await touche('v', M.ctrl); check('copier, coller dans une autre playlist', await pl(1) === '2,5', await pl(1));
  await js(`go({ v: 'collection', kind: 'playlist', id: 'selA' }); 1`); await sleep(600); await js(`document.querySelector('#col-rows').scrollIntoView(); document.querySelector('#view-wrap').scrollBy(0, -170); 1`); await sleep(300);
  await clic(4, M.ctrl); await clic(5, M.ctrl); await js(`pkMove(S.playlists.find(p => p.id === 'selA'), 1); 1`); check('déplacer plusieurs titres ensemble', (await pl()).startsWith('0,4,5,1,2,3,6')); await js(`pkClear(); 1`);
  await clic(1, M.ctrl); await clic(2, M.ctrl); await clic(2, 0, 'right'); await sleep(300); check('clic droit : menu pour toute la sélection', await js(`/2 titres/.test(document.querySelector('#ctx-menu.show')?.textContent || '')`)); await shot('sel-menu'); await js(`closeMenu(); 1`); await sleep(250);
  await js(`document.querySelector('#pk-bar [data-pk=like]').click(); 1`); await sleep(200); check('likés tous ensemble', await js(`S.liked.length === 2`));
  await clic(1, M.ctrl); await clic(2, M.ctrl); await js(`P.track = TT[1]; P.user = []; document.querySelector('#pk-bar [data-pk=queue]').click(); 1`); await sleep(200); check('ajoutés à la file, dans l’ordre', await js(`P.user.map(t => +t.id.slice(-3)).join()`) === '4,5');
  await clic(3, M.ctrl); await js(`document.activeElement?.blur(); JOUE.length = 0; 1`); await touche('Enter', 0, 13); check('Entrée : lit la sélection', await js(`JOUE.length === 1 && P.list.length === 1`));
  await clic(6); check('sans sélection, un clic lance toujours le son', await js(`JOUE.length === 2 && !PK.sel.size`));
  await touche('f', M.ctrl); check('Ctrl + F : va dans la recherche', await js(`document.activeElement.id === 'search-input'`)); await touche('a', M.ctrl); check('Ctrl + A en écrivant ne touche pas aux titres', await js(`!PK.sel.size`)); await js(`document.activeElement.blur(); 1`);
  const v0 = await js(`volNow()`); await touche('ArrowDown', M.ctrl, 40); check('Ctrl + flèche bas : volume', await js(`volNow()`) < v0);
  await js(`go({ v: 'home' }); 1`); await sleep(500); await touche('ArrowLeft', M.alt, 37); await sleep(400); check('Alt + flèche gauche : page précédente', await js(`route.id === 'selA'`));
  // date d'ajout
  await js(`(() => { const J = 864e5, n = Date.now(), p = S.playlists.find(p => p.id === 'selA'); p.tracks = p.tracks.slice(0, 7).map((t, i) => { const o = { ...t }; delete o.ad; const d = [0, 3, 40, 1, 0, 400][i]; if (i !== 0 && d != null) o.ad = n - d * J; return o; }); save('playlists'); rerender(); })()`); await sleep(400);
  check('colonne « Ajouté le »', await js(`(() => { const l = [...document.querySelectorAll('#col-rows .ad')].map(x => x.textContent); return l[0] === '—' && l[1] === 'Il y a 3 jours' && l[3] === 'Hier' && l[4] === 'Aujourd’hui' && /20\\d\\d/.test(l[5]) && l[6] === '—' && /Ajouté le/i.test(document.querySelector('.tracks-head').textContent); })()`), await js(`[...document.querySelectorAll('#col-rows .ad')].map(x => x.textContent).join(' | ')`));
  await js(`document.querySelector('#col-sort').click(); 1`); await sleep(300); await js(`[...document.querySelectorAll('#ctx-menu button')].find(b => b.textContent === 'Date d’ajout').click(); 1`); await sleep(400); await shot('date-ajout');
  check('tri : le plus récent d’abord, sans date à la fin', await js(`[...document.querySelectorAll('#col-rows .ad')].map(x => x.textContent.slice(0, 6)).slice(0, 3).join()`) === 'Aujour,Hier,Il y a' && await js(`[...document.querySelectorAll('#col-rows .ad')].at(-1).textContent`) === '—');
  await js(`addToPlaylist('selA', [{ ...slim(TT[0]), id: 'selid000777' }]); S.liked = []; toggleLike({ ...slim(TT[0]), id: 'selid000778' }); 1`); check('un ajout note la date (playlist et like)', await js(`Date.now() - S.playlists.find(p => p.id === 'selA').tracks.at(-1).ad < 9000 && Date.now() - S.liked[0].ad < 9000 && Date.now() - JSON.parse(localStorage.getItem('aura.playlists')).find(p => p.id === 'selA').tracks.at(-1).ad < 9000`));
  await js(`window.TF = trFind; trFind = async it => ({ ...slim(TT[0]), id: 'selid000' + it.title }); trFiles([new File(['Track URI,ISRC,Track Name,Album Name,Artist Name(s),Release Date,Duration (ms),Added At\nx,,000,A,B,2020,1000,2021-05-04T10:00:00Z\nx,,555,A,B,2020,1000,2022-01-02T10:00:00Z'.replaceAll('NL', '')], 'Sel_A.csv')]).then(p => { p.pls[0].items[0].title = '000'; trRun({ full: true, steps: [{ k: 'pl', ...p.pls[0] }] }); }); 1`.replaceAll('\n', '\\n')); await until(`!!TR?.end`, 8000);
  check('Exportify : la vraie date de Spotify, même pour un titre déjà là', await js(`(() => { const l = S.playlists.find(p => p.id === 'selA').tracks, y = i => new Date(l.find(t => t.id === i).ad || 0).getFullYear(); return y('selid000000') + ' ' + y('selid000555'); })()`) === '2021 2022'); await js(`trFind = TF; closeModal(); delete plSorts()['col-selA']; rerender(); 1`); await sleep(400);
  for (const w of [1100, 1280, 1500]) { await size(w, 900); await sleep(300); check(`colonnes (${w} px) : rien ne se chevauche`, await js(`(() => { const r = document.querySelector('#col-rows .trow'), c = [...r.children].filter(x => x.offsetWidth).map(x => x.getBoundingClientRect()); return c.every((x, i) => !i || x.left >= c[i - 1].right - 1) && c.at(-1).right <= r.getBoundingClientRect().right && c[1].width > 150; })()`)); } await shot('date-large'); await size(1280, 900);
  await js(`shortcutsModal(); 1`); await sleep(400); await shot('sel-raccourcis'); await js(`closeModal(); 1`); await sleep(300);
  // glisser vers la barre de gauche
  const glisse = (de, vers) => js(`(() => { const d = new DataTransfer(), a = document.querySelector(${JSON.stringify(de)}), b = document.querySelector(${JSON.stringify(vers)}), ev = (el, t) => { const e = new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: d }); el.dispatchEvent(e); return e.defaultPrevented; }; ev(a, 'dragstart'); const ok = ev(b, 'dragover'); ev(b, 'drop'); ev(a, 'dragend'); return ok; })()`);
  await js(`S.liked = []; window.DA0 = downloadAll; window.DD0 = download; window.DL = []; downloadAll = l => DL.push(...l.map(t => t.id)); download = t => DL.push(t.id); renderSidebar(); 1`);
  check('un son glissé sur « Titres likés »', await glisse('#col-rows .trow[data-i="1"] .tt', '[data-drop="*liked"]') && await until(`S.liked.length === 1`, 2000));
  check('un son glissé sur « Téléchargés »', await glisse('#col-rows .trow[data-i="1"] .tt', '[data-drop="*dl"]') && await until(`DL.length === 1`, 2000));
  await js(`document.querySelector('#view-wrap').scrollTop = 1e6; 1`); await sleep(300); for (const i of [1, 2, 3]) await clic(i, M.ctrl); await glisse('#col-rows .trow[data-i="2"] .tt', '[data-drop="selB"]'); check('plusieurs sons glissés ensemble', await until(`S.playlists.find(p => p.id === 'selB').tracks.length === 4 && !PK.sel.size`, 2000), await pl(1));
  await js(`go({ v: 'library' }); 1`); await sleep(500); await js(`DL.length = 0; [...document.querySelectorAll('.card[data-go]')].find(c => c.dataset.go.includes('selB')).id = 'ma-carte'; 1`);
  check('une playlist entière glissée sur « Téléchargés »', await glisse('#ma-carte .cover-box', '[data-drop="*dl"]') && await until(`DL.length === 4`, 2000)); check('une playlist glissée sur elle-même : rien', await glisse('#ma-carte .cover-box', '[data-drop="selB"]') && (await pl(1)).split(',').length === 4);
  await js(`downloadAll = DA0; download = DD0; go({ v: 'collection', kind: 'playlist', id: 'selA' }); 1`); await sleep(500);
  await size(390, 800); await sleep(400); await js(`(() => { const r = document.querySelector('#col-rows .trow'); trackMenu({ preventDefault() { }, stopPropagation() { }, clientX: 9, clientY: 9 }, lists[r.dataset.ctx].tracks[0], { row: r }); [...document.querySelectorAll('#ctx-menu button')].find(b => /Sélectionner/.test(b.textContent)).click(); return 1; })()`); await sleep(400);
  check('téléphone : « Sélectionner », la barre tient dans l’écran', await js(`(() => { const r = document.querySelector('#pk-bar').getBoundingClientRect(); return PK.sel.size === 1 && r.left >= 0 && r.right <= innerWidth; })()`)); await shot('sel-tel'); await size(1280, 800);
  await js(`pkClear(); playTrack = PT0; S.playlists = []; S.liked = []; save('playlists'); save('liked'); P.user = []; go({ v: 'home' }); 1`);
}

if (!only || only.includes('A')) {
  console.log('\n— Onglet Activité');
  await js(`window.API0 = api; window.DLN = 0; window.DLM = 0; window.GO = false; window.TO = []; window.T0 = toast; toast = (...a) => { TO.push(a[0]); return T0(...a); };
    api = async (p, o) => { if (!p.startsWith('/api/download/')) return API0(p, o); if (o?.method === 'POST') { DLN++; DLM = Math.max(DLM, Object.keys(dlActive).length); return {}; } return GO ? /id0000003/.test(p) ? { state: 'error', error: 'x' } : { state: 'done', progress: 100 } : { state: 'downloading', progress: 40 }; };
    window.LL = Array.from({ length: 90 }, (_, i) => ({ ...slim(TT[0]), id: 'ac0id' + String(i).padStart(6, '0'), title: 'Son ' + i })); LL[3].id = 'acid0000003'; S.playlists = []; TR = TRL = null; localStorage.removeItem('aura.trjob'); go({ v: 'activity' }); 1`); await sleep(500);
  check('rien en cours : c’est dit', await js(`!document.querySelector('#ac-none').hidden && document.querySelector('#ac-down').hidden`)); await shot('ac-vide');
  await js(`go({ v: 'home' }); downloadAll(LL); 1`); await sleep(2500);
  check('un lot : six à la fois, un seul message', await js(`DLN === 6 && DLM <= 6 && TO.length === 1`), await js(`DLN + ' ' + TO.join(' | ')`));
  check('avancement visible dans la barre de gauche', await js(`/^\\d+ %$/.test(document.querySelector('#sidebar [data-nav=activity] .ac-n')?.textContent)`));
  await js(`document.querySelector('#sidebar [data-nav=activity]').click(); 1`); await sleep(1200); await shot('ac-telech');
  check('la liste montre ce qui tourne et ce qui attend', await js(`document.querySelectorAll('.ac-it.run').length === 6 && document.querySelectorAll('.ac-it.wait').length === 60 && /Et 24 autres/.test(document.querySelector('.ac-more').textContent)`));
  await js(`document.querySelector('#ac-stop').click(); GO = true; 1`); await until(`!acNow().length`, 8000); await sleep(900);
  check('arrêter ce qui attend, finir le reste, montrer l’échec', await js(`DLN === 6 && document.querySelectorAll('.ac-it.done').length === 5 && document.querySelectorAll('.ac-it.err').length === 1 && document.querySelector('#sidebar .ac-n').textContent === ''`), await js(`document.querySelector('#ac-sum').textContent`));
  await js(`document.querySelector('#ac-retry').click(); 1`); await sleep(1800); check('réessayer les échecs', await js(`DLN === 7 && document.querySelectorAll('.ac-it.err').length === 1`));
  await js(`api = API0; LL.forEach(t => delete S.downloads[t.id]); AC.dl.clear(); go({ v: 'home' }); window.TF = trFind; trFind = async it => { await sleep(120); return { ...TT[0], id: 'tr' + String(it.duration).padStart(9, '0'), title: it.title }; }; transferModal(); trImport([{ name: 'Suivie', items: Array.from({ length: 150 }, (_, i) => ({ title: 'A' + i, artist: 'B', duration: i + 1 })) }]); 1`); await sleep(700);
  await js(`closeModal(); 1`); await sleep(500); await js(`document.querySelector('#sidebar [data-nav=activity]').click(); 1`); await sleep(900); await shot('ac-transfert');
  check('transfert retrouvé après avoir fermé la fenêtre', await js(`/Suivie · \\d+ \\/ 150/.test(document.querySelector('#ac-tr').textContent) && !document.querySelector('#ac-imp').hidden`), await js(`document.querySelector('#ac-tr').textContent`));
  await js(`document.querySelector('#ac-tr #tr-stop').click(); 1`); await until(`!!TR?.end`, 5000); await sleep(300); check('pause depuis l’onglet, puis reprendre', await js(`!!document.querySelector('#ac-tr #tr-more')`));
  await js(`document.querySelector('#ac-tr #tr-more').click(); 1`); await sleep(400); await until(`!!TR?.end`, 20000); await sleep(400);
  check('le résultat reste affiché, playlist complète', await js(`S.playlists[0].tracks.length === 150 && /ajouté/.test(document.querySelector('#ac-tr').textContent)`), await js(`document.querySelector('#ac-tr').textContent`));
  await js(`trRun({ full: true, steps: [{ k: 'pl', name: 'Coupée', items: Array.from({ length: 200 }, (_, i) => ({ title: 'C' + i, artist: 'B', duration: 500 + i })) }] }); 1`); await sleep(3000); await cmd('Page.reload'); await sleep(3000); await until(`!!document.querySelector('.section, .ac-box')`, 30000); await clean(); await js(`go({ v: 'activity' }); 1`); await sleep(700);
  check('appli fermée en plein transfert : proposé à la reprise', await js(`!!document.querySelector('#ac-again') && document.querySelector('#sidebar .ac-n').textContent === '!'`), await js(`document.querySelector('#ac-tr').textContent`)); await shot('ac-reprise');
  await size(390, 800); await sleep(500); await shot('ac-tel'); check('téléphone : rien ne dépasse', await js(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('.ac-box').scrollWidth <= innerWidth`)); await js(`go({ v: 'library' }); 1`); await sleep(400); check('téléphone : bouton Activité dans la bibliothèque', await js(`document.querySelector('.lib-tabs [data-nav=activity]').offsetHeight > 0`)); await size(1280, 800);
  await js(`trKeep(null); S.playlists = []; save('playlists'); 1`);
  // à l'ouverture : ce qui a changé depuis la dernière fois va au journal, sans carte
  await js(`syBases = { liked: {} }; S.liked = [slim({ id: 'x1234567890', title: 'Z', artist: 'Y' })]; syFull({ liked: syDigest('liked', S.liked) }, true, true); 1`); await sleep(2300);
  check('ouverture : dernière synchro au journal, aucun message', await js(`!document.querySelector('.sy-card') && store.get('syncLog', [])[0]?.items[0].k === 'liked'`)); await js(`S.liked = []; save('liked'); 1`);
}

if (!only || only.includes('f')) {
  console.log('\n— File d\'attente');
  await js(`playList(TT.slice(0, 6), 0, 'Essai'); addToQueue(TT[8]); addToQueue(TT[9]); persistSession(); 1`); await sleep(1500);
  await js(`localStorage.setItem('TTsave', JSON.stringify(TT))`); await cmd('Page.reload'); await sleep(5000); await until(`!!document.querySelector('.section')`, 30000); await sleep(2000); await clean(); await js(`window.TT = JSON.parse(localStorage.getItem('TTsave')); 1`);
  await js(`(() => { const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src'); window.LOG = []; window.FAIL = {}; window.PLAYSTATE = null; const o = toast; toast = (...a) => { LOG.push('toast: ' + a[0]); return o(...a); }; })(); 1`);
  check('après redémarrage : le son en cours est là', await js(`P.track?.id === TT[0].id`));
  check('après redémarrage : la file perso est retrouvée', await js(`P.user.map(t => t.id).join() === [TT[8].id, TT[9].id].join()`), await js(`P.user.length + ' en file'`));
  check('après redémarrage : la suite de la playlist aussi', await js(`upcoming().length >= 7`), await js(`upcoming().length + ' à suivre'`));
  await js(`toggleRP('queue'); 1`); await sleep(600);
  check('le bouton « Vider la file d\'attente » est là', await js(`!!document.querySelector('#rp-clear')`));
  await shot('t_queue');
  await js(`document.querySelector('#rp-clear').click(); 1`); await sleep(500);
  check('la file est vidée', await js(`upcoming().length === 0 && P.track?.id === TT[0].id`));
  await js(`[...document.querySelectorAll('.toast')].find(t => /vidée/.test(t.textContent))?.querySelector('button')?.click(); 1`); await sleep(400);
  check('« Annuler » la remet', await js(`upcoming().length >= 7 && P.user.length === 2`));
  await js(`document.querySelector('#rp-clear').click(); 1`); await sleep(400);
  await js(`localStorage.setItem('TTsave', JSON.stringify(TT))`); await cmd('Page.reload'); await sleep(5000); await until(`!!document.querySelector('.section')`, 30000); await sleep(1500); await clean(); await js(`window.TT = JSON.parse(localStorage.getItem('TTsave')); 1`);
  check('vidée puis redémarrage : elle reste vide', await js(`upcoming().length === 0`));
  await js(`toggleRP('queue'); 1`);
}

if (!only || only.includes('r')) {
  console.log('\n— Radios');
  await js(`TT.slice(0, 10).forEach(t => toggleLike(t)); TT.slice(0, 10).forEach(t => { S.recents.unshift(t); S.plays[t.id] = 3; }); save('recents'); save('plays'); RX.model = null; go({ v: 'home' }); 1`); await sleep(2500); await clean();
  const names = await js(`[...document.querySelectorAll('.rd-card .t')].map(x => x.textContent)`);
  check('l\'accueil affiche « Tes radios »', names?.length >= 5, (names || []).join(' / '));
  await js(`document.querySelector('[data-radio]')?.closest('.section').scrollIntoView(); 1`); await sleep(600); await shot('t_radios');
  for (const rid of ['me', 'moment', 't:love', 'confort']) {
    await js(`P.ctxName = ''; rdPlay('${rid}'); 1`);
    const st = await until(`/^Radio ·/.test(P.ctxName) && P.list.length >= 4 && !E.a.paused`, 40000);
    check(`radio « ${rid} » se lance`, st, await js(`P.ctxName + ' — ' + P.list.length + ' sons, ' + P.list.slice(0, 3).map(t => t.artist).join(', ') + (E.a.paused ? ' — EN PAUSE' : '') + ' — ' + (window.LOG || []).filter(x => /toast/.test(x)).slice(-3).join(' | ') + ' — ' + [...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' | ')`));
  }
  const art = await js(`rdList().find(r => r.id.startsWith('a:') && r.id !== 'a:test')?.id`);
  if (art) { await js(`rdPlay(${JSON.stringify(art)}); 1`); check(`radio d'artiste se lance (${art})`, await until(`P.ctxName === 'Radio · ' + rdList().find(r => r.id === ${JSON.stringify(art)}).name.replace(/^Radio /, '') && P.list.length >= 5`, 40000), await js(`P.ctxName`)); }
  await js(`P.pos = P.order.length - 2; next(); 1`); await sleep(500);
  check('une radio ne s\'arrête jamais (la suite se rajoute)', await until(`P.order.length - P.pos > 3`, 30000), await js(`(P.order.length - P.pos) + ' sons devant'`));
  await js(`S.settings.autoplay = false; P.pos = P.order.length - 1; const n0 = P.order.length; next({ auto: true }); window.N0 = n0; 1`);
  check('même sans « Radio automatique », la radio continue en fin de liste', await until(`P.order.length > N0 && !P.paused`, 30000));
  await js(`rdPlay('confort'); playList(TT.slice(0, 2), 1, 'Essai'); 1`); await sleep(4000); check('une radio en préparation ne remplace pas ce que tu viens de lancer', await js(`P.ctxName === 'Essai'`)); await sleep(1500); await js(`next({ auto: true }); 1`); await sleep(1500);
  check('une playlist normale, elle, s\'arrête à la fin (réglage respecté)', await js(`P.paused && !/^Radio/.test(P.ctxName)`));
}

if (!only || only.includes('l')) {
  console.log('\n— Comptes liés et export');
  await js(`go({ v: 'taste' }); 1`); await sleep(1000);
  check('Mes goûts : rubrique « Comptes liés »', await js(`!!document.querySelector('#rx-link')`));
  const sp = await js(`rxLink('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M').then(x => x.src + ' ' + x.arts.length + ' : ' + x.arts.slice(0, 4).join(', ')).catch(e => 'ERREUR ' + e)`);
  check('lier une playlist Spotify apprend des artistes', /^Spotify \d+/.test(sp || '') && !/ 0 :/.test(sp), sp);
  check('ces artistes comptent pour le moteur', await js(`(() => { const m = rxModel(); return RX.ext[0].arts.slice(0, 5).some(a => m.follow.has(Reco.fold(a))); })()`));
  const dz = await js(`rxLink('https://www.deezer.com/fr/profile/100').then(x => x.src + ' ' + x.arts.length).catch(e => 'refus : ' + e)`);
  check('un profil Deezer est lu (ou refusé avec une explication)', /^Deezer \d+|refus : (Ce profil|Profil Deezer)/.test(dz || ''), dz);
  check('lien inconnu : message clair', /Colle un lien/.test(await js(`rxLink('bonjour').catch(e => e)`) || ''));
  await js(`rerender(); 1`); await sleep(800); await shot('t_taste');
  check('le compte lié est listé avec « Retirer »', await js(`!!document.querySelector('[data-rxunlink]')`));
  await js(`document.querySelector('[data-rxunlink]').click(); 1`); await sleep(500);
  check('« Retirer » enlève le compte', await js(`RX.ext.length === ${/^Deezer \d+/.test(dz || '') ? 1 : 0}`));
  await js(`S.playlists = [{ id: 'z', name: 'Test, "export"', tracks: TT.slice(0, 3) }]; save('playlists'); transferModal(); 1`); await sleep(500);
  check('Transférer : boutons d\'export vers Spotify/Deezer', await js(`!!document.querySelector('#tr-list') && !!document.querySelector('#tr-csv')`));
  await js(`window.CSV = null; const o = URL.createObjectURL; URL.createObjectURL = b => { b.text().then(t => CSV = t); return o(b); }; document.querySelector('.tr-list input[value="z"]').checked = true; document.querySelector('#tr-csv').click(); 1`); await sleep(700);
  const csv = await js('CSV');
  check('le fichier CSV est correct', /^\ufeff?Playlist,Track Name,Artist Name,Album\n"Test, ""export""",/.test(csv || '') && csv.split('\n').length === 4, JSON.stringify((csv || '').slice(0, 120)));
  await shot('t_export'); await js(`closeModal(); 1`);
}

if (!only || only.includes('s')) {
  console.log('\n— Transférer un profil entier');
  const b64 = f => readFileSync(process.env.AURA_EXPORTS + '/' + f).toString('base64');
  const file = f => `new File([Uint8Array.from(atob('${b64(f)}'), c => c.charCodeAt(0))], '${f}')`;
  const fini = (ms = 60000) => until(`!!TR?.end`, ms), reset = () => js(`closeModal(); for (const k of ['liked', 'playlists', 'follows', 'albums', 'podcasts']) { S[k] = []; save(k); } TR = null; localStorage.removeItem('aura.trjob'); 1`);
  await reset(); await js(`S.liked = [slim(TT[0])]; S.playlists = [{ id: 'moi', name: 'À moi', tracks: TT.slice(0, 2).map(slim) }]; save('liked'); save('playlists'); 1`);
  const pf = await js(`trFiles([${file('spotify.zip')}]).then(p => { window.PF = p; return { app: p.app, l: p.pls.map(x => x.name + ':' + trLen(x)), a: p.artists.length, al: p.albums.length }; })`);
  check('ZIP Spotify : likés, playlists, artistes, albums lus', pf?.app === 'Spotify' && pf.l.includes('Titres likés:4') && pf.l.includes('Été 2025:2') && pf.a === 2 && pf.al === 1 && pf.l.length === 4, JSON.stringify(pf));
  for (const [w, h, n] of [[390, 800, 'tr-tel'], [1280, 800, 'tr-pc']]) { await size(w, h); await js(`closeModal(); 1`); await sleep(400); await js(`transferModal(); 1`); await sleep(500); await js(`document.querySelector('.tr-help').open = true; 1`); await shot(n + '-aide'); await js(`trChoose(PF); 1`); await sleep(500); await shot(n); check(`choix du profil (${w} px) : rien ne dépasse`, await js(`(() => { const m = document.querySelector('.modal').getBoundingClientRect(); return m.right <= innerWidth && m.bottom <= innerHeight && m.top >= 0 && document.querySelectorAll('.tr-pick input').length === 5; })()`)); }
  await js(`document.querySelector('#tr-ok').click(); 1`); await fini(); await sleep(300); await shot('tr-fin');
  const f1 = await js(`({ l: S.liked.map(t => t.title), p: S.playlists.map(p => p.name + ':' + p.tracks.map(t => t.title).join('/')), a: S.follows.map(a => a.name), al: S.albums.map(a => a.title), miss: TR.miss.map(m => m.title), t: document.querySelector('#tr-prog b').textContent, job: store.get('trjob', null) })`);
  check('titres likés ajoutés après les miens', f1.l.length === 4 && await js(`S.liked[0].id === TT[0].id`), f1.l.join(' | '));
  check('titre japonais retrouvé', f1.l.some(t => /感電|KANDEN/i.test(t)), f1.miss.join(' | '));
  check('playlists créées dans l’ordre, la mienne intacte', f1.p.length === 3 && /^Été 2025:.*\/.+/.test(f1.p[0]) && /^Route:./.test(f1.p[1]) && /^À moi/.test(f1.p[2]), f1.p.join(' | '));
  check('artistes et album ajoutés', f1.a.length === 2 && f1.al.length === 1, f1.a.join(', ') + ' / ' + f1.al.join(', '));
  check('le titre qui n’existe pas est signalé', f1.miss.includes('Qqqwxz Introuvable') && !f1.job, f1.t);
  await js(`closeModal(); trChoose(PF); document.querySelector('#tr-ok').click(); 1`); await fini();
  check('refaire le transfert n’ajoute aucun doublon', await js(`S.liked.length === 4 && S.playlists.length === 3 && S.follows.length === 2 && S.albums.length === 1 && TR.n === 0`), await js(`document.querySelector('#tr-prog b').textContent`));
  check('et il le dit', await js(`document.querySelector('#tr-prog b').textContent`) === 'Tout y était déjà');
  // Google Takeout et Apple Music
  await reset(); const tk = await js(`trFiles([${file('takeout.zip')}]).then(p => { trChoose(p); document.querySelector('#tr-ok').click(); return p.pls.map(x => x.name + ':' + trLen(x)).join() + ' ' + p.artists.length; })`); await fini();
  const f2 = await js(`({ p: S.playlists.map(p => p.name + ':' + p.tracks.map(t => t.artist + ' ' + t.title + ' ' + t.duration).join('/')), a: S.follows.map(a => a.name), m: TR.miss.length })`);
  check('ZIP Google : titres retrouvés par leur identifiant', tk === 'Soirée:3 1' && /Rick Astley.*Daft Punk/.test(f2.p[0]) && f2.m === 1 && f2.a[0] === 'Daft Punk', tk + ' ' + JSON.stringify(f2));
  const ap = await js(`trFiles([${file('apple.xml')}]).then(p => p.app + ' ' + p.pls.map(x => x.name + ':' + x.items.map(i => i.artist + ' - ' + i.title + ' ' + i.duration).join('/')).join(' | '))`);
  check('fichier Apple Music lu', ap === 'Apple Music Titres likés:Stromae - Papaoutai 232 | Sport:Led Zeppelin - Rock & Roll 232 | Bibliothèque Apple Music:Stromae - Papaoutai 232/Led Zeppelin - Rock & Roll 232', ap);
  // arrêt, fermeture de l'appli, reprise (recherche simulée : 150 faux titres)
  await reset(); const faux = `window.trFind = async it => { await sleep(15); window.VU = (window.VU || 0) + 1; return { id: 'x' + it.title.padStart(10, '0'), title: it.title, artist: it.artist, duration: 1, thumb: '' }; }`;
  await js(`${faux}; trRun({ full: true, app: 'Essai', steps: [{ k: 'pl', name: 'Longue', items: Array.from({ length: 150 }, (_, i) => ({ title: String(i), artist: 'A', duration: 1 })) }, { k: 'pl', name: 'Après', items: [{ title: '900', artist: 'A' }] }] }); 1`);
  await until(`S.playlists[0]?.tracks.length >= 60`, 15000); await js(`TR.stop = 'user'; 1`); await fini();
  const n1 = await js(`S.playlists[0].tracks.length + ' ' + trLeft(store.get('trjob', null))`);
  check('pause : ce qui est fait est gardé, le reste est noté', /^(60 91|120 31)$/.test(n1), n1);
  await js(`localStorage.setItem('TTsave', JSON.stringify(TT))`); await sleep(1200); await cmd('Page.reload'); await sleep(3000); await until(`!!document.querySelector('.section')`, 30000); await js(`window.TT = JSON.parse(localStorage.getItem('TTsave')); 1`); await clean();
  await js(`${faux}; transferModal(); 1`); await sleep(500); await shot('tr-reprise'); await js(`document.querySelector('#tr-again').click(); 1`); await fini();
  check('reprise après fermeture : complète, dans l’ordre, sans doublon', await js(`(() => { const p = S.playlists.find(x => x.name === 'Longue'); return S.playlists.length === 2 && p.tracks.length === 150 && p.tracks.every((t, i) => t.title === String(i)) && !store.get('trjob', null); })()`), await js(`S.playlists.map(p => p.name + ':' + p.tracks.length).join()`));
  await reset(); await js(`window.trFind = () => trNet(() => Promise.reject('coupé')); window.SL = sleep; 1`);
  await js(`trRun({ full: true, app: 'Essai', steps: [{ k: 'pl', name: 'Coupée', items: [{ title: 'a', artist: 'b' }] }] }); 1`); await fini(30000);
  check('Internet coupé : mis en pause, pas « introuvable »', await js(`TR.stop === 'net' && !TR.miss.length && trLeft(store.get('trjob', null)) === 1`));
  // vrais profils publics (comptes officiels)
  await reset(); await cmd('Page.reload'); await sleep(3000); await until(`!!document.querySelector('.section')`, 30000); await js(`window.TT = JSON.parse(localStorage.getItem('TTsave')); 1`); await clean();
  const lire = u => js(`trRead('${u}').then(p => ({ app: p.app, name: p.name, n: p.pls.length, l: p.pls.filter(x => x.liked).length, a: p.artists?.length, al: p.albums?.length, note: p.note || '' })).catch(e => ({ e: String(e) }))`);
  const [dz, sp, yt, pr] = await Promise.all(['https://www.deezer.com/fr/profile/1687950', 'https://open.spotify.com/user/spotify', 'https://www.youtube.com/@YouTube', 'https://www.deezer.com/fr/profile/2'].map(lire));
  check('profil Deezer : playlists, coups de cœur, artistes, albums', dz.app === 'Deezer' && dz.n > 20 && dz.l === 1 && dz.a > 5 && dz.al > 5, JSON.stringify(dz));
  check('profil Spotify : 10 playlists et l’explication', sp.app === 'Spotify' && sp.n === 10 && /10 playlists/.test(sp.note), JSON.stringify(sp));
  check('chaîne YouTube : ses playlists', yt.app === 'YouTube' && yt.n > 5, JSON.stringify(yt));
  // playlist publique de plus de 100 titres : l'appli prévient avant d'importer, puis un fichier Exportify complète la playlist existante
  await js(`closeModal(); transferModal(); document.querySelector('#tr-in').value = 'https://open.spotify.com/playlist/${process.env.AURA_LONGUE || '37i9dQZF1DWXRqgorJj26U'}'; document.querySelector('#tr-go').click(); 1`); await until(`!!document.querySelector('#tr-cut-go, #tr-prog .tr-err')`, 40000); await sleep(400); await shot('tr-coupee');
  check('playlist coupée à 100 : prévenu avant, rien d’importé', await js(`!!document.querySelector('#tr-cut-file') && /100 titres sur [1-9]\\d\\d+/.test(document.querySelector('#tr-prog').textContent) && !S.playlists.length`), await js(`document.querySelector('#tr-prog').textContent.slice(0, 90)`));
  await js(`closeModal(); S.playlists = [{ id: 'cut', name: 'Mes: sons été', tracks: TT.slice(0, 2).map(slim) }]; save('playlists'); window.TF = trFind; trFind = async it => TT[+it.duration - 1] || { ...TT[0], id: 'faux' + String(it.duration).padStart(7, '0'), title: it.title }; trFiles([new File(['\ufeffTrack URI,ISRC,Track Name,Album Name,Artist Name(s),Release Date,Duration (ms)\\n' + Array.from({ length: 150 }, (_, i) => 'spotify:track:x,,"Titre ' + (i + 1) + '",A,"B;C",2020,' + (i + 1) * 1000).join('\\n')], 'Mes_sons_été.csv')]).then(p => trImport(p.pls)); 1`); await until(`!!TR`, 5000); await fini();
  check('fichier Exportify : complète la playlist, sans doublon, dans l’ordre', await js(`S.playlists.length === 1 && S.playlists[0].tracks.length === 150 && new Set(S.playlists[0].tracks.map(t => t.id)).size === 150 && S.playlists[0].tracks[149].title === 'Titre 150'`), await js(`S.playlists.map(p => p.name + ':' + p.tracks.length).join()`));
  const ex = await js(`(async () => { const h = 'Track URI,ISRC,Track Name,Album Name,Artist Name(s),Release Date,Duration (ms)\\n', f = (n, r) => new File(['\ufeff' + h + r.map(x => 'spotify:track:x,,' + x + ',2020,1000').join('\\n')], n); const p = await trFiles([f('Liked_Songs.csv', ['T1,A1,B1']), f('Saved_Albums.csv', ['T1,A1,B1', 'T2,A1,B1', 'T3,A2,B2']), f('Titres_likés.csv', ['T1,A1,B1', 'T2,A1,B1'])]); trChoose(p); return { l: p.pls.map(x => x.name + ':' + trLen(x) + (x.liked ? '*' : '')).join(), al: p.albums.length, vu: [...document.querySelectorAll('.tr-pick span')].map(x => x.textContent).join() }; })()`);
  check('« Export All » d’Exportify : likes, albums, et une playlist « Titres likés » à part', ex?.l === 'Titres likés:1*,Titres likés:2' && ex.al === 2 && ex.vu === 'Titres likés,Albums,Titres likés', JSON.stringify(ex));
  await js(`closeModal(); transferModal(); 1`); await sleep(400); await shot('tr-exportify');
  check('lien Exportify visible dans la fenêtre', await js(`(() => { const a = document.querySelector('.tr-exp a'); return !!a && a.href === 'https://exportify.net/' && a.offsetHeight > 0; })()`));
  await js(`trFind = TF; 1`); await reset();
  check('profil introuvable : message clair', /Vérifie que le profil/.test(pr.e || ''), pr.e);
  await js(`trRead('https://open.spotify.com/user/spotify').then(p => trRun({ full: true, app: 'Spotify', steps: p.pls.slice(0, 2).map(x => ({ ...x, k: 'pl', name: x.name })) })); 1`); await until(`TR?.total > 60`, 20000); await until(`S.playlists.length > 0 && S.playlists[0].tracks.length > 20 || TR?.end`, 60000);
  check('playlist d’un profil Spotify transférée pour de vrai', await js(`S.playlists[0]?.tracks.length > 20`), await js(`S.playlists.map(p => p.name + ':' + p.tracks.length).join() + ' ' + TR.miss.length + ' introuvable(s)'`));
  await js(`TR.stop = 'user'; 1`); await fini(); await reset();
}

if (!only || only.includes('w')) {
  console.log('\n— Nouveautés 1.41 et affichage');
  await js(`closeModal?.(); 1`); await sleep(600); await js(`store.set('newsSeen', NEWS[0].v - 1); newsCheck(); 1`); await until(`!!document.querySelector('.nw-sleeve')`, 6000); await sleep(600);
  check('la fenêtre des nouveautés montre la dernière version', await js(`document.querySelector('.nw-sleeve')?.textContent.includes(vName(NEWS[0].v)) && document.querySelectorAll('.nw-it').length >= NEWS[0].items.length`), await js(`document.querySelectorAll('.nw-it').length + ' nouveautés'`));
  await shot('t_news'); await js(`closeModal(); 1`);
  for (const [n, W, H] of [['t_np_tel', 390, 800], ['t_np_pc', 1280, 800]]) { await size(W, H); await js(`playList(TT.slice(0, 4), 0, 'Essai'); openNP('cover'); 1`); await sleep(3500); await clean(); await shot(n); await js('closeNP(); 1'); }
  await size(390, 800); await js(`go({ v: 'home' }); 1`); await sleep(2000); await js(`document.querySelector('[data-radio]')?.closest('.section').scrollIntoView(); 1`); await sleep(500); await shot('t_radios_tel');
  await js(`go({ v: 'settings' }); 1`); await sleep(800); await js(`document.querySelector('#shuf-seg')?.scrollIntoView({ block: 'center' }); 1`); await sleep(300); await shot('t_set_tel');
  await size(1280, 800);
}
if (!only || only.includes('e')) {
  console.log('\n— Stabilité (1.42)');
  await js(`logErr('test', new Error('erreur de test 42')); 1`);
  const rep = await js(`errReport()`);
  check('le rapport contient la version et les erreurs', /Version : \d+\.\d+/.test(rep || '') && (rep || '').includes('erreur de test 42'), (rep || '').split('\n')[1]);
  check('le rapport ne contient pas de jeton', !/token=[^…\s]/i.test(rep || ''));
  await js(`go({ v: 'settings' }); 1`); await sleep(1200);
  check('Réglages : « Signaler un problème », « Versions d’essai » et « Sauvegardes »', await until(`!!document.querySelector('#set-bug') && !!document.querySelector('[data-sw="beta"]') && !!document.querySelector('#set-bk')`, 8000));
  await js(`document.querySelector('#set-bug').click(); 1`); await sleep(800);
  check('la fenêtre du rapport s’ouvre', await js(`!!document.querySelector('.err-rep')?.value.includes('erreur de test 42')`));
  await js(`closeModal(); 1`); await sleep(300);
  const u1 = await js(`api('/api/update?beta=1').then(x => x).catch(e => ({ e: String(e) }))`);
  check('vérification des versions d’essai', u1 && (u1.code > 0 || u1.error), JSON.stringify(u1).slice(0, 120));
  const y = await js(`api('/api/ytdlp')`);
  check('état du lecteur YouTube', !!y?.running, y && `yt-dlp ${y.running}`);
  const b1 = await js(`fetch('/api/backups/now', { method: 'POST' }).then(x => x.json())`);
  const l1 = await js(`api('/api/backups')`);
  check('sauvegarde de la bibliothèque', b1?.ok && l1?.length >= 1, b1?.name);
  await js(`S.liked.unshift({ id: 'zzzzzzzzzz1', title: 'Ajout après sauvegarde', artist: 'Test' }); save('liked'); 1`); await sleep(2500);
  const r1 = await js(`fetch('/api/backups/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: ${JSON.stringify(b1?.name || '')} }) }).then(x => x.json())`);
  const l2 = await js(`api('/api/backups')`);
  check('restauration (l’état actuel est sauvegardé avant)', r1?.ok && r1.files >= 1 && l2?.length > l1?.length, JSON.stringify(r1));
  const bad = await js(`fetch('/api/backups/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '../config.json' }) }).then(x => x.status)`);
  check('un nom de sauvegarde bizarre est refusé', bad === 400);
  await js(`localStorage.removeItem('auraErrLog'); 1`);
}
if (!only || only.includes('y')) {
  console.log('\n— Wrapped');
  await js(`(() => { const y = new Date().getFullYear(), now = Date.now() / 60000, out = [];
    for (let k = 0; k < 160; k++) { const t = TT[k % Math.min(TT.length, 7)], m = Math.round(new Date(y, k % 12, 1 + (k % 27), (k * 5) % 24).getTime() / 60000);
      if (m < now) out.push([t.id, m, 120 + (k % 5) * 30, t.artist, t.title, t.artistId || '']); }
    window.__h = S.hist; S.hist = out.sort((a, b) => a[1] - b[1]); return out.length; })()`);
  const st = await js(`(() => { const s = wrStats(); return { plays: s.plays, minutes: s.minutes, a: s.topA[0]?.name, t: s.topT[0]?.t.title, aura: s.aura.name }; })()`);
  check('les chiffres de l’année sont calculés', st?.plays > 50 && st.minutes > 100 && !!st.a && !!st.t, JSON.stringify(st));
  await js(`openWrapped(); 1`); await sleep(1200);
  check('le Wrapped s’ouvre en plein écran', await js(`!!document.querySelector('#wrapped .wr-slide.on') && document.querySelectorAll('#wrapped .wr-slide').length >= 8`));
  await shot('wr_1');
  await js(`document.querySelector('#wrapped .wr-nav.next').click(); 1`); await sleep(1700); await shot('wr_2');
  check('on passe à l’image suivante', await js(`document.querySelector('#wrapped .wr-slide.on').dataset.i === '1'`));
  check('le compteur de minutes défile', await js(`document.querySelector('#wrapped .wr-slide.on .wr-num').textContent !== '0'`));
  for (let k = 0; k < 3; k++) { await js(`document.querySelector('#wrapped .wr-nav.next').click(); 1`); await sleep(900); }
  await shot('wr_4');
  await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); 1`); await sleep(500);
  check('flèche gauche : image précédente', await js(`document.querySelector('#wrapped .wr-slide.on').dataset.i === '3'`));
  for (let k = 0; k < 12; k++) { await js(`document.querySelector('#wrapped .wr-nav.next').click(); 1`); await sleep(250); }
  await sleep(900); await shot('wr_end');
  check('dernière image : partage et écoute', await js(`!!document.querySelector('#wrapped .wr-slide.on [data-wr-share]')`));
  const cv = await js(`wrStory(wrStats()).then(c => c.width + 'x' + c.height)`);
  check('la story Wrapped se dessine', cv === '1080x1920', cv);
  await js(`document.querySelector('#wrapped .wr-slide.on [data-wr-play]').click(); 1`); await sleep(800);
  check('« Écouter mon top » lance la lecture et ferme', await js(`!document.querySelector('#wrapped') && /^Wrapped/.test(P.ctxName)`));
  await js(`openWrapped(); 1`); await sleep(500); await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`); await sleep(600);
  check('Échap ferme le Wrapped', await js(`!document.querySelector('#wrapped')`));
  await js(`S.hist = window.__h; togglePlay?.(); 1`);
}
if (!only || only.includes('b')) {
  console.log('\n— Blend');
  const other = await js(`(async () => { const H = { 'Content-Type': 'application/json', 'X-Aura-Device': 'ami-test' };
    const f = (u, m, b) => fetch(u, { method: m, headers: H, credentials: 'omit', body: b && JSON.stringify(b) }).then(x => x.json());
    const me = await f('/api/profiles', 'POST', { name: 'Ami', emoji: '🎸', color: '#f97316', deviceName: 'Tel ami', kind: 'phone' });
    const liked = [...TT.slice(2, 9), ...TT.slice(0, 2)].map(slim);
    await f('/api/library/liked', 'PUT', { value: liked, ts: Date.now(), device: 'ami-test' });
    await f('/api/library/plays', 'PUT', { value: Object.fromEntries(liked.map((t, i) => [t.id, 9 - i])), ts: Date.now(), device: 'ami-test' });
    return me.profile.id; })()`);
  check('un 2e profil « Ami » existe', !!other, other);
  await js(`(async () => { ME = await api('/api/me'); for (const t of TT.slice(0, 8)) if (!S.liked.some(x => x.id === t.id)) S.liked.unshift(slim(t)); save('liked'); TT.slice(0, 4).forEach((t, i) => S.plays[t.id] = 6 - i); save('plays'); })()`); await sleep(2500);
  await js(`go({ v: 'library' }); 1`); await sleep(800);
  check('Bibliothèque : bouton « Blend »', await js(`!!document.querySelector('#lib-blend')`));
  await js(`document.querySelector('#lib-blend').click(); 1`); await sleep(700);
  check('la fenêtre Blend liste l’autre profil', await js(`!!document.querySelector('[data-bl="${other}"]')`));
  await shot('bl_1');
  await js(`document.querySelector('[data-bl="${other}"]').click(); 1`); await sleep(1200);
  check('sans accord : message clair', await js(`/Accepter les Blends/.test(document.querySelector('.toast:last-child, #toasts')?.textContent || document.body.textContent)`));
  await js(`document.querySelector('#bl-opt').click(); 1`); await sleep(800);
  await js(`document.querySelector('[data-bl="${other}"]').click(); 1`); await sleep(1200);
  check('l’autre n’a pas accepté : message clair', await js(`/Ami doit accepter/.test(document.body.textContent)`));
  await js(`fetch('/api/blend/optin', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Aura-Device': 'ami-test' }, credentials: 'omit', body: JSON.stringify({ on: true }) }).then(x => x.json())`);
  const dbg = await js(`fetch('/api/blend/${other}').then(x => x.json()).then(j => (j.me ? j.me.tracks.length + '/' + j.them.tracks.length : JSON.stringify(j)))`);
  console.log('   (résumés des goûts : ' + dbg + ')');
  await js(`blendWith(${JSON.stringify(other)}).catch(e => logErr("test", e)); 1`); await sleep(1500);
  const why = await js(`(errList().slice(-1)[0] || {}).m || ""`); if (why) console.log("   erreur : " + why);
  const res = await js(`({ pct: document.querySelector('.bl-pct')?.textContent, n: document.querySelectorAll('.bl-list li').length, both: document.querySelectorAll('.bl-by.both').length })`);
  check('le Blend donne un % et des sons', /\d+ %/.test(res?.pct || '') && res.n >= 3, JSON.stringify(res));
  check('les sons que vous aimez tous les deux passent devant', res?.both >= 1);
  await shot('bl_2');
  await js(`document.querySelector('#bl-save').click(); 1`); await sleep(600);
  check('« Enregistrer » crée la playlist Blend', await js(`S.playlists.some(p => /^Blend · .+ [+] Ami$/.test(p.name) && p.tracks.length >= 3)`), await js(`S.playlists.map(p => p.name + ' : ' + p.tracks.length).join(' | ')`));
  const forb = await js(`fetch('/api/blend/${other}', { credentials: 'omit' }).then(x => x.status)`);
  check('un appareil sans profil ne peut rien lire', forb === 404 || forb === 403, String(forb));
}
if (!only || only.includes('d')) {
  console.log('\n— Ton DJ et sorties');
  await js(`go({ v: 'settings' }); 1`); await sleep(800);
  check('Réglages : « Ton DJ » et « Me prévenir des sorties »', await js(`!!document.querySelector('[data-sw="dj"]') && !!document.querySelector('#rel-notif') && !!document.querySelector('#dj-demo')`));
  await js(`document.querySelector('[data-sw="dj"]').click(); 1`); await sleep(500);
  check('DJ activé : choix de la fréquence', await js(`S.settings.dj === true && !!document.querySelector('[data-djevery="often"]')`));
  const ti = await js(`djTitle('Papaoutai (Clip officiel) [HD] - Remastered 2013')`);
  check('le DJ lit un titre propre', ti === 'Papaoutai', ti);
  const lines = await js(`(() => { DJ.greeted = false; const t = TT[0], a = djLine(t, { first: true }); P.cur = 'sugg'; const b = djLine({ ...t, id: 'zzzzzzzzzz9' }); P.cur = 'list'; S.plays[t.id] = 30; const c = djLine(t); return [a, b, c]; })()`);
  check('phrases : accueil, découverte, classique', /DJ/.test(lines?.[0]) && /(découverte|Nouveau pour toi|Je tente)/.test(lines?.[1]) && /(classiques|par cœur|numéro un|Encore)/.test(lines?.[2]), (lines || []).join(' / '));
  await js(`E.ensure(); playList(TT.slice(0, 3), 0, 'Essai'); 1`);
  await until('!E.a.paused && E.a.currentTime > 0.3', 25000);
  await js(`djSay('Petit test du DJ.'); 1`); await sleep(700);
  const g1 = await js(`E.duck.gain.value`);
  check('la musique baisse quand le DJ parle', g1 < .6, g1?.toFixed(2));
  await js(`setPaused(true); E.pause(); 1`); await sleep(1200);
  const g2 = await js(`E.duck.gain.value`);
  check('pause : le DJ se tait et le volume revient', !await js(`DJ.talking`) && g2 > .9, g2?.toFixed(2));
  await js(`S.settings.dj = false; save('settings'); 1`);
  await js(`releaseNotify({ id: 'MPREbtest', type: 'Single', artist: 'Stromae', title: 'Nouveau test' }); 1`); await sleep(400);
  check('une sortie s’affiche (bulle « Écouter »)', await js(`/Nouveau single de Stromae/.test(document.body.textContent)`));
}
if (!only || only.includes('k')) {
  console.log('\n— Touches média et raccourcis globaux');
  await js(`go({ v: 'settings' }); 1`); await sleep(800);
  check('Réglages : « Raccourcis globaux » (activé par défaut)', await js(`document.querySelector('#hk-sw')?.classList.contains('on')`));
  const hk = await js(`fetch('/api/hotkeys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"on":true}' }).then(r => r.json())`);
  check('le serveur accepte les raccourcis', hk?.ok === true, JSON.stringify(hk));
  await js(`playList(TT.slice(0, 3), 0, 'Essai'); 1`); await until('!E.a.paused && E.a.currentTime > 0.3', 25000);
  await js(`setVolume(.5); onHotkey('vol-up'); 1`); await sleep(300);
  check('Ctrl+Alt+↑ monte le volume', Math.abs(await js(`S.settings.volume`) - .55) < .01, String(await js(`S.settings.volume`)));
  await js(`onHotkey('toggle'); 1`); await sleep(600);
  check('Ctrl+Alt+P met en pause', await js(`P.paused`));
  await js(`onHotkey('toggle'); 1`); await until('!P.paused && !E.a.paused', 8000);
  check('… et relance', await js(`!P.paused`));
  const id0 = await js(`P.track.id`); await js(`onHotkey('next'); 1`); await sleep(1500);
  check('Ctrl+Alt+→ passe au son suivant', await js(`P.track.id`) !== id0);
  await js(`S.liked = S.liked.filter(x => x.id !== P.track.id); onHotkey('like'); 1`); await sleep(300);
  check('Ctrl+Alt+L ajoute aux titres likés', await js(`S.liked.some(x => x.id === P.track.id)`));
  await js(`setPaused(true); E.pause(); 1`);
}
if (!only || only.includes('g')) {
  console.log('\n— Chromecast (faux appareil Cast sur ce PC)');
  if (!process.env.AURA_FAKECAST) check('faux Chromecast prêt (il faut openssl, fourni avec Git)', false);
  else {
    const st = () => js(`fetch('http://127.0.0.1:18010/state').then(r => r.json())`);
    await js(`fetch('/api/tv/scan', { method: 'POST' }); 1`);
    check('le Chromecast apparaît dans « Appareils »', await until(`devices.some(d => d.name === 'Enceinte test')`, 20000));
    const cid = await js(`devices.find(d => d.name === 'Enceinte test')?.id`);
    await js(`S.settings.linked = true; save('settings'); playList(TT.slice(0, 4), 0, 'Essai'); 1`); await until('!E.a.paused && E.a.currentTime > 0.3', 25000);
    await js(`transferTo(${JSON.stringify(cid)}); 1`);
    check('le son lui est envoyé', await until(`fetch('http://127.0.0.1:18010/state').then(r => r.json()).then(s => s.loads.length >= 1 && s.bytes > 20000)`, 60000), JSON.stringify((await st())?.loads));
    check('ici, la lecture s’arrête et pilote le Chromecast', await until(`E.a.paused && remoteDev()?.id === ${JSON.stringify(cid)} && !remoteDev().state.paused`, 20000), await js(`JSON.stringify({ p: P.paused, act: activeId, me: DEV.id, linked: S.settings.linked, devs: devices.map(d => [d.id, d.name, !!d.state?.track, d.state?.paused]) })`));
    await js(`togglePlay(); 1`);
    check('pause depuis Aura', await until(`fetch('http://127.0.0.1:18010/state').then(r => r.json()).then(s => s.player === 'PAUSED')`, 10000));
    await js(`togglePlay(); 1`); await until(`fetch('http://127.0.0.1:18010/state').then(r => r.json()).then(s => s.player === 'PLAYING')`, 10000);
    await js(`setVolume(.3); 1`);
    check('volume depuis Aura', await until(`fetch('http://127.0.0.1:18010/state').then(r => r.json()).then(s => Math.abs(s.volume - .3) < .01)`, 10000));
    await js(`fetch('http://127.0.0.1:18010/finish'); 1`);
    check('son fini : le suivant est envoyé tout seul', await until(`fetch('http://127.0.0.1:18010/state').then(r => r.json()).then(s => s.loads.length >= 2 && s.player === 'PLAYING')`, 60000), JSON.stringify((await st())?.loads?.map(l => l.title)));
    await js(`listenHere(); 1`);
    check('« Écouter ici » : le Chromecast s’arrête et le son revient ici', await until(`!P.paused && !E.a.paused && !remoteDev()`, 30000) && (await st())?.stops >= 1, await js(`JSON.stringify({ p: P.paused, ap: E.a.paused, rd: remoteDev()?.name, act: activeId, me: DEV.id })`) + ' ' + JSON.stringify((await st())?.msgs?.slice(-8)) + ' stops ' + (await st())?.stops);
    await js(`setPaused(true); E.pause(); S.settings.linked = false; save('settings'); 1`);
  }
}
if (!only || only.includes('v')) {
  console.log('\n— Assistant Google (« Ok Google, mets … sur Aura ») et historique des nouveautés');
  await js(`S.playlists.push({ id: 'pl-voix', name: 'Sport du matin', tracks: TT.slice(2, 6), created: Date.now() }); TT.slice(0, 3).forEach(t => isLiked(t.id) || toggleLike(t)); 1`);
  await js(`auraVoice('mets la playlist sport du matin sur Aura'); 1`); await sleep(800);
  check('« mets la playlist Sport du matin »', await js(`P.ctxName === 'Sport du matin'`), await js('P.ctxName'));
  await js(`auraVoice('mes titres likés'); 1`); await sleep(800);
  check('« mes titres likés »', await js(`P.ctxName === 'Titres likés'`), await js('P.ctxName'));
  await js(`auraVoice('Angèle Balance ton quoi'); 1`);
  check('« Angèle Balance ton quoi » : recherche puis radio', await until(`/^Radio ·/.test(P.ctxName) && /ang/i.test(P.track?.artist || '')`, 20000), await js(`P.ctxName + ' — ' + P.track?.title`));
  await js(`setPaused(true); E.pause(); S.playlists = S.playlists.filter(p => p.id !== 'pl-voix'); 1`);
  await js(`newsOpen(NEWS[2].v - 1); 1`); await sleep(500);
  check('3 mises à jour ratées : chacune sous son titre « Version 1.xx »', await js(`document.querySelectorAll('.nw-v').length === 3 && /3 mises à jour/.test(document.querySelector('.nw h2').textContent)`), await js(`[...document.querySelectorAll('.nw-v')].map(x => x.textContent).join(', ')`));
  await js('closeModal(); 1'); await sleep(400);
  await js(`go({ v: 'settings' }); 1`); await sleep(800); await js(`document.querySelector('#set-news').click(); 1`); await sleep(500);
  check('Réglages : historique complet, version par version', await js(`document.querySelectorAll('.nw-v').length === NEWS.length && /Historique/.test(document.querySelector('.nw h2').textContent)`), String(await js(`document.querySelectorAll('.nw-v').length`)));
  await shot('nouveautes_historique');
  await js('closeModal(); 1'); await sleep(400);
}
if (!only || only.includes('x')) {
  console.log('\n— Retours 1.46 : chargements, pochettes, radio, swipe, comptes liés, Wrapped');
  check('les chargements montrent le logo Aura animé', await js(`toast('Essai', 'load'); !!document.querySelector('#toasts .toast:last-child .aura-load')`));
  await js(`playList(TT.slice(0, 3), 0, 'Essai'); 1`); await until('!E.a.paused && E.a.currentTime > 0.3', 25000);
  await until(`!!document.querySelector('#np-cover img')`, 8000);
  await js(`setBigCover({ id: 'pas-encore-la', thumb: '' }); 1`); await sleep(500);
  check('nouvelle pochette pas encore là : logo qui charge, plus l’ancienne', await js(`!!document.querySelector('#np-cover .cv-al') && !document.querySelector('#np-cover img:not(.cover-swap-out)')`), await js(`document.querySelector('#np-cover').innerHTML.slice(0, 160)`));
  await js(`setBigCover(P.track); 1`);
  check('la vraie pochette remplace le logo', await until(`!document.querySelector('#np-cover .cv-al') && !!document.querySelector('#np-cover img:not(.cover-swap-out)')`, 10000));
  await js(`openNP('lyrics'); 1`); await sleep(900); await js(`L.state = 'none'; L.lines = null; L.plain = null; renderLyrics(); 1`); await sleep(500);
  check('pas de paroles : message centré, sans barre de défilement', await js(`(() => { const p = document.querySelector('.np-lyrics-pane'), b = p.getBoundingClientRect(), e = p.querySelector('.empty-state').getBoundingClientRect(); return p.scrollHeight <= p.clientHeight + 1 && Math.abs((b.top + b.height / 2) - (e.top + e.height / 2)) < 4; })()`));
  await js(`closeNP(); 1`); await sleep(500);
  const first = await js('P.track.id');
  await js(`swipeGo(1); 1`);
  check('swipe : un bouton « Annuler » apparaît', await until(`[...document.querySelectorAll('#toasts .toast button')].some(b => b.textContent === 'Annuler')`, 3000));
  await until(`P.track?.id !== ${JSON.stringify(first)}`, 5000); await sleep(1500);
  await js(`[...document.querySelectorAll('#toasts .toast button')].find(b => b.textContent === 'Annuler')?.click(); 1`);
  check('« Annuler » remet le son d’avant', await until(`P.track?.id === ${JSON.stringify(first)}`, 8000), await js('P.track?.title'));
  await js(`P.ctxName = 'Radio · Essai'; syncModeButtons(); window.__sh = !!S.settings.shuffle; toggleShuffle(); 1`);
  check('radio : bouton aléatoire grisé et sans effet', await js(`document.querySelector('#btn-shuffle').classList.contains('na') && !!S.settings.shuffle === window.__sh`));
  await js(`P.ctxName = 'Essai'; syncModeButtons(); setPaused(true); E.pause(); 1`);
  check('hors radio : bouton aléatoire normal', await js(`!document.querySelector('#btn-shuffle').classList.contains('na')`));
  await js(`go({ v: 'taste' }); 1`); await until(`!!document.querySelector('#rx-link')`, 5000);
  await js(`const i = document.querySelector('#rx-link'); i.focus(); i.value = 'https://www.deezer.com/fr/profile/123'; rxRedraw(); 1`); await sleep(600);
  check('« Comptes liés » : le texte tapé reste pendant une synchro', await js(`document.querySelector('#rx-link')?.value === 'https://www.deezer.com/fr/profile/123'`), await js(`document.querySelector('#rx-link')?.value`));
  await js(`document.querySelector('#rx-link').value = ''; document.activeElement.blur(); 1`);
  await js(`go({ v: 'settings' }); 1`); await sleep(800);
  check('Réglages : aperçu en direct des options d’affichage', await js(`!!document.querySelector('.cu-prev')`));
  await js(`(() => { const y = new Date().getFullYear(), now = Date.now() / 60000, out = [];
    for (let k = 0; k < 160; k++) { const t = TT[k % Math.min(TT.length, 7)], m = Math.round(new Date(y, k % 12, 1 + (k % 27), (k * 5) % 24).getTime() / 60000);
      if (m < now) out.push([t.id, m, 120 + (k % 5) * 30, t.artist, t.title, t.artistId || '']); }
    window.__h = S.hist; S.hist = out.sort((a, b) => a[1] - b[1]); document.body.classList.add('calm'); return 1; })()`);
  await js(`openWrapped(); 1`); await sleep(1000);
  let seen = false;
  for (let k = 0; k < 16 && !seen; k++) { seen = await js(`!!document.querySelector('#wrapped .wr-slide.on .wr-list')`); if (!seen) { await js(`document.querySelector('#wrapped .wr-nav.next').click(); 1`); await sleep(700); } }
  await sleep(800); await shot('wr_liste_calme');
  check('Wrapped en mode calme : la liste du top s’affiche', seen && await js(`[...document.querySelectorAll('#wrapped .wr-slide.on .wr-list li')].every(li => +getComputedStyle(li).opacity > .9)`));
  check('Wrapped : la musique de la page est affichée en haut à gauche', await until(`(() => { const m = document.querySelector('#wrapped .wr-music'); return !!m && !m.hidden && !!m.querySelector('b').textContent; })()`, 8000));
  await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`); await sleep(600);
  await js(`S.hist = window.__h; document.body.classList.toggle('calm', !!S.settings.calm); setPaused(true); E.pause(); 1`);
}
if (!only || only.includes('o')) {
  console.log('\n— Mode hors ligne choisi dans les Réglages');
  await js(`go({ v: 'settings' }); 1`); await until(`!!document.querySelector('#off-sw')`, 5000);
  await js(`document.querySelector('#off-sw').click(); 1`); await sleep(400);
  check('le réglage « Mode hors ligne » met Aura hors ligne', await js(`OFFLINE && S.settings.offline && document.body.classList.contains('offline') && !!document.querySelector('#offline-pill')`));
  await js(`netCheck(); 1`); await sleep(1500);
  check('il reste hors ligne même avec du réseau', await js(`OFFLINE`));
  await js(`window.__dl = S.downloads; S.downloads = {}; document.querySelectorAll('#toasts .toast').forEach(t => t.remove()); playList(TT.slice(0, 3), 0, 'Essai'); 1`); await sleep(1500);
  check('un son pas téléchargé n’est pas lu', await js(`E.a.paused && P.paused && [...document.querySelectorAll('#toasts .toast')].some(x => /Hors ligne/.test(x.textContent))`), await js(`E.a.paused + ' ' + P.paused + ' — ' + [...document.querySelectorAll('#toasts .toast')].map(x => x.textContent).join(' | ')`));
  await js(`S.downloads = window.__dl; L.id = null; loadLyrics(TT[1]); 1`); await sleep(300);
  check('pas de recherche de paroles sur Internet', await js(`L.state === 'none'`));
  await js(`document.querySelector('#off-sw').click(); 1`);
  check('le désactiver : Aura revient en ligne', await until(`!OFFLINE && !S.settings.offline && !document.body.classList.contains('offline')`, 10000));
  await js(`setPaused(true); E.pause(); 1`);
}
if (!only || only.includes('c') || only.includes('9')) {
  console.log('\n— Fondu enchaîné (sons fabriqués, sortie du lecteur enregistrée)');
  await js(`(async () => {
    const mk = (id, title, duration, x = {}) => ({ id, title, artist: 'Essai', duration, thumb: '', ...x });
    window.FX = { r1: mk('essaiRyth01', 'Rythme 124', 64), r8: mk('essaiRyth08', 'Rythme 124 bis', 64), r2: mk('essaiRyth02', 'Rythme 126', 62), e3: mk('essaiEtein3', 'Eteint', 60), s4: mk('essaiSilen4', 'Silence', 60), d5: mk('essaiDoux05', 'Doux', 60),
      a6: mk('essaiAlbu06', 'Album 1', 40, { albumId: 'ALB' }), a7: mk('essaiAlbu07', 'Album 2', 40, { albumId: 'ALB' }) };
    E.ensure(); await E.ctx.resume();
    const code = "registerProcessor('enr', class extends AudioWorkletProcessor { constructor() { super(); this.b = []; this.n = 0; } process(i) { const x = i[0]; if (x.length) { this.b.push(x.map(c => c.slice())); if (this.b.length >= 64) { this.port.postMessage({ t: currentTime, b: this.b }); this.b = []; } } return true; } })";
    await E.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    const m = E.ctx.createChannelMerger(7), w = new AudioWorkletNode(E.ctx, 'enr', { channelCount: 7, channelCountMode: 'explicit', channelInterpretation: 'discrete' });
    const mono = (n, k) => { const g = E.ctx.createGain(); g.channelCount = 1; g.channelCountMode = 'explicit'; n.connect(g); g.connect(m, 0, k); };
    E.decks.forEach((d, i) => { mono(d.norm, i); mono(d.gain, 3 + i); }); mono(E.analyser, 6); m.connect(w); w.connect(E.ctx.destination);
    window.REC = null; w.port.onmessage = e => { if (REC) { if (!REC.length) window.REC0 = e.data.t - 63 * 128 / E.ctx.sampleRate; REC.push(...e.data.b); } };
    window.essai = async (a, b, { av = 4, ap = 5, opt = {}, dans = null } = {}) => {
      Object.assign(S.settings, { crossfade: 6, xfStyle: '', autoplay: false, shuffle: false, repeat: 'off', norm: true }, opt); save('settings');
      xfDrop(); playList([a, b], 0, 'Essai ' + uid());
      const t0 = Date.now(); while (!(E.a.currentTime > .3 && isFinite(E.a.duration)) && Date.now() - t0 < 15000) await sleep(50);
      seekAbs(E.a.duration - 28);
      while (!(S.settings.crossfade === 0 || xaGet(a.id) && xaGet(b.id)?.h) && Date.now() - t0 < 25000) await sleep(50);
      while (!E.decks.some(d => d.pre === b.id && d.audio.readyState >= 3) && Date.now() - t0 < 30000) await sleep(50);
      const pl = { ...xfPlan(b) }; seekAbs(Math.min(pl.t0, pl.tin) - av); await sleep(700); window.REC = [];
      const g = []; const iv = setInterval(() => g.push(E.decks.map(d => d.gain.gain.value)), 50);
      if (dans) { while (P.track.id === a.id) await sleep(20); await dans(pl); }
      else { while (P.track.id === a.id && Date.now() - t0 < 60000) await sleep(20); await sleep((Math.max(0, pl.t1 - pl.tin) + ap) * 1000); }
      clearInterval(iv); const R = REC; REC = null; const N = R.length * 128, ch = [...Array(7)].map((_, k) => { const o = new Float32Array(N); R.forEach((q, i) => q[k] && o.set(q[k], i * 128)); return o; });
      const sr = E.ctx.sampleRate, rms = (c, w) => { const n = Math.round(w * sr), o = []; for (let i = 0; i + n <= N; i += n) { let s = 0; for (let j = i; j < i + n; j++) s += c[j] * c[j]; o.push(Math.sqrt(s / n)); } return o; };
      const A = E.decks.findIndex((d, i) => rms(ch[i], 1)[0] > .01 && i !== E.active), B = E.active;
      return { pl, g, sr, N, ch, rms, A, B, jeu: E.decks.map(d => !d.audio.paused) };
    };
    /* attaques de la grosse caisse d'une platine (s) */
    window.coups = (c, sr) => { const k = 1 - Math.exp(-2 * Math.PI * 90 / sr), h = Math.round(sr / 1000), e = []; let l = 0, l2 = 0, s = 0; for (let i = 0; i < c.length; i++) { l += (c[i] - l) * k; l2 += (l - l2) * k; s += l2 * l2; if (i % h === h - 1) { e.push(Math.sqrt(s / h)); s = 0; } }
      const mx = [...e].sort((a, b) => a - b)[Math.floor(e.length * .97)], o = []; let last = -999; for (let i = 8; i < e.length; i++) if (i - last > 220 && e[i] > mx * .5 && e[i - 8] < mx * .5) { o.push(i / 1000); last = i; } return o; };
    return 1; })()`);
  if (process.env.AURA_LAB) { console.log(JSON.stringify(await js(readFileSync(process.env.AURA_LAB, 'utf8')), null, 1)); process.env.AURA_LAB = ''; }      // mesure à la demande (partie 9)
  if (only.includes('c') || !only) {
  for (const [w, h, n] of [[1280, 800, 'fondu-pc'], [390, 800, 'fondu-tel']]) { await size(w, h); await js(`S.settings.crossfade = 6; save('settings'); go({ v: 'home' }); go({ v: 'settings' }); 1`); await sleep(1200); await shot(n); check(`réglage du fondu (${w} px) : rien ne dépasse`, await js(`!!document.querySelector('#xf-seg') && document.querySelector('#xf-seg').getBoundingClientRect().right <= innerWidth && document.querySelector('#xf-demo').getBoundingClientRect().right <= innerWidth`)); }
  await size(1280, 800);
  const go = (a, b, o = '{}', calc = '({})') => js(`(async () => { const x = await essai(FX.${a}, FX.${b}, ${o}); const { pl, g, sr, N, ch, rms, A, B } = x;
    const mix = rms(ch[6], 1).slice(1, -1), med = l => [...l].sort((p, q) => p - q)[l.length >> 1], av = med(mix.slice(0, 3)), ap = med(mix.slice(-3)), lo = Math.min(av, ap), hi = Math.max(av, ap);
    let jump = 0; for (let i = 1; i < g.length; i++) for (let k = 0; k < 3; k++) jump = Math.max(jump, Math.abs(g[i][k] - g[i - 1][k]));
    const pui = g.map(v => Math.sqrt(v.reduce((s, q) => s + q * q, 0)));
    return { k: pl.k, pl, lat: X.lat, creux: 20 * Math.log10(Math.min(...mix) / lo), bosse: 20 * Math.log10(Math.max(...mix) / hi), pmin: Math.min(...pui), pmax: Math.max(...pui), jump, jeu: x.jeu, ...${calc} }; })()`);
  const dB = x => (x > 0 ? '+' : '') + x?.toFixed(1) + ' dB', mesures = [];
  const voir = (n, r) => { mesures.push([n, r]); console.log(`      ${n} : ${r?.k}, creux ${dB(r?.creux)}, bosse ${dB(r?.bosse)}, mélange ${(r?.pl.t1 - r?.pl.tin).toFixed(1)} s`); };

  const r1 = await go('r1', 'r2', '{}', `(() => { const a = coups(ch[A], sr), b = coups(ch[B], sr), t = b[0], l = b.filter(q => q <= a.at(-1) + .1).map(q => a.reduce((m, z) => Math.abs(z - q) < Math.abs(m) ? z - q : m, 9)); return { l, nb: l.length }; })()`);
  voir('124 → 126 BPM', r1);
  const l1 = (r1?.l || []).slice(2).map(Math.abs).sort((a, b) => a - b);
  check('tempos proches : mélange en rythme', r1?.k === 'rythme');
  check('les deux rythmes tombent ensemble', l1.length >= 4 && l1[Math.floor(l1.length * .5)] < .025, `${l1.length} coups, écart ${(l1[l1.length >> 1] * 1000).toFixed(0)} ms, au pire ${(l1.at(-1) * 1000).toFixed(0)} ms`);
  const r1b = await go('r1', 'r8', '{}', `(() => { const a = coups(ch[A], sr), b = coups(ch[B], sr); return { l: b.filter(q => q <= a.at(-1) + .1).map(q => a.reduce((m, z) => Math.abs(z - q) < Math.abs(m) ? z - q : m, 9)) }; })()`), l1b = (r1b?.l || []).map(Math.abs).sort((a, b) => a - b);
  check('même tempo : les rythmes tombent ensemble', r1b?.k === 'rythme' && l1b.length >= 4 && l1b[l1b.length >> 1] < .025, `écart ${(l1b[l1b.length >> 1] * 1000).toFixed(0)} ms`);
  check('pas de creux ni de bosse', r1?.creux > -2.5 && r1?.bosse < 2.5, `${dB(r1?.creux)} / ${dB(r1?.bosse)}`);
  await sleep(6000);
  check('le nouveau son retrouve sa vraie vitesse', await until(`E.a.playbackRate === 1`, 12000));

  const r2 = await go('r2', 's4'); voir('126 → 140 BPM, 2,5 s de silence', r2);
  check('début direct : il entre franchement, son silence retiré', r2?.k === 'direct' && Math.abs(r2.pl.pos - 2.47) < .08, `entre à ${r2?.pl.pos.toFixed(2)} s`);
  check('pas de trou', r2?.creux > -4.5 && r2?.bosse < 3, `${dB(r2?.creux)} / ${dB(r2?.bosse)}`);

  const r3 = await go('e3', 'd5'); voir('fin qui s’éteint → début doux', r3);
  check('fin naturelle : reconnue, pas baissée deux fois', r3?.k === 'naturel' && r3.pl.tin < 60 - 4);

  const r4 = await go('s4', 'r1', `{ opt: { xfStyle: 'simple' } }`); voir('style simple', r4);
  check('style simple : volume constant pendant tout le croisement', r4?.k === 'simple' && r4.pmin > .97 && r4.pmax < 1.06, `${r4?.pmin.toFixed(2)} à ${r4?.pmax.toFixed(2)}`);
  check('pas d’à-coup', r4?.jump < .15, `plus grand saut ${r4?.jump.toFixed(2)}`);

  const r5 = await go('a6', 'a7', '{ ap: 2 }', `(() => { const f = rms(ch[6], .005).slice(60, -10), m = [...f].sort((a, b) => a - b)[f.length >> 1]; return { trou: f.filter(v => v < m * .5).length * 5, pire: Math.min(...f) / m }; })()`);
  check('album : joué à la suite, sans fondu', r5?.k === 'suite');
  check('album : presque aucune coupure entre deux pistes', r5?.trou <= 60, `${r5?.trou} ms`);
  const r6 = await go('a6', 'r2', `{ ap: 2, opt: { crossfade: 0 } }`, `(() => { const f = rms(ch[3 + A], .005), z = f.findLastIndex(v => v > .02), q = rms(ch[3 + B], .005).findIndex(v => v > .02); return { blanc: (q - z) * 5 }; })()`);
  check('fondu coupé : le suivant part tout de suite', r6?.k === 'suite' && r6.blanc < 900, `${r6?.blanc} ms, dont 800 de silence au début du son`);

  const r7 = await go('r1', 'r2', `{ dans: async () => { await sleep(1500); togglePlay(); await sleep(700); } }`);
  check('pause en plein fondu : tout s’arrête', r7?.jeu.every(x => !x), JSON.stringify(r7?.jeu));
  await js(`togglePlay(); 1`); await sleep(900);
  check('reprise : un seul son, à plein volume', await js(`E.decks.filter(d => !d.audio.paused).length === 1 && E.decks[E.active].gain.gain.value > .95 && P.track.id === 'essaiRyth02'`));
  const r8 = await go('r1', 'r2', `{ dans: async () => { await sleep(1500); playTrack(FX.s4, { fade: 1 }); await sleep(2500); } }`);
  check('autre titre en plein fondu : il prend la suite sans coupure', await js(`P.track.id === 'essaiSilen4' && E.decks.filter(d => !d.audio.paused).length === 1`) && r8?.creux > -9, dB(r8?.creux));
  await js(`(async () => { playList([FX.r1, FX.r2], 0, 'Retour'); await sleep(1500); seekAbs(E.a.duration - 20); await sleep(2500); const pl = xfPlan(FX.r2); seekAbs(pl.t0 - 1); await sleep(800); seekAbs(5); await sleep(600); })()`);
  check('retour en arrière juste avant le fondu : rien ne change', await js(`P.track.id === 'essaiRyth01' && E.decks[E.active].gain.gain.value > .98 && E.decks.filter(d => !d.audio.paused).length === 1`));
  }
  await js(`setPaused(true); E.pause(); S.settings.crossfade = 0; S.settings.xfStyle = ''; save('settings'); 1`);
}
if (!only || only.includes('t')) {
  console.log('\n— Source du son : jamais changée en cours de lecture');
  await js(`closeModal?.(); closeNP?.(); playList(TT.slice(0, 3), 0, 'Essai'); 1`); await until(`!E.a.paused && E.a.currentTime > .5`, 25000);
  check('son pas téléchargé : lu par Internet jusqu’au bout (net=1)', await js(`E.a.src.endsWith('?net=1') && srcIs(TT[0].id) && !srcIs(TT[1].id)`));
  await js(`window.__n = 0; const __l = E.load; E.load = function (...a) { __n++; return __l.apply(this, a); }; togglePlay(); 1`); await sleep(1000);
  check('pause : le son s’arrête', await js(`P.paused && E.a.paused`));
  const at = await js(`E.a.currentTime`); await js(`togglePlay(); 1`); await sleep(1500);
  check('reprise : au même endroit, sans recharger le son', await js(`!P.paused && !E.a.paused && __n === 0`) && await js(`E.a.currentTime`) >= at, await js(`'rechargements : ' + __n`));
  await js(`E.load = __l; setPaused(true); E.pause(); 1`);
}
if (!only || only.includes('1')) {
  console.log('\n— ListenBrainz (faux service : rien ne sort du PC)');
  await js(`(() => { if (window.LBF) return; const o = fetch; window.LBF = { log: [], on: [], del: [], mode: 'ok', recs: 204 }; window.LBT = [...TT.slice(0, 3), ...['Angèle', 'Ninho', 'Orelsan'].map((a, i) => ({ ...TT[3], id: 'lbessai000' + i, title: 'Essai ' + a, artist: a }))];
    const J = (x, st = 200) => new Response(x == null ? null : JSON.stringify(x), { status: st, headers: { 'Content-Type': 'application/json' } });
    window.fetch = async (u, p = {}) => { u = String(u?.url || u); if (LBF.recs === 200 && u.includes('/api/search?q=')) return J(window.LBT);      // recherche simulée : le test ne dépend pas de YouTube
      if (!u.startsWith('https://api.listenbrainz.org')) return o(u, p);
      const tok = (p.headers?.Authorization || '').slice(6), b = p.body ? JSON.parse(p.body) : null; LBF.log.push({ u, tok, b });
      if (LBF.mode === 'panne') throw new TypeError('Failed to fetch');
      if (u.includes('validate-token')) return J(tok === GOOD ? { code: 200, valid: true, user_name: 'essai_lb' } : { code: 200, valid: false });
      if (u.includes('submit-listens')) { if (tok !== GOOD || LBF.mode === '401') return J({ code: 401 }, 401); if (LBF.mode === 'mail') return J({ code: 401, error: 'The listens were rejected because your MetaBrainz account does not have a verified email address.' }, 401); if (b.payload.some(x => x.track_metadata.track_name === 'CASSE')) return J({ code: 400 }, 400); if (b.listen_type !== 'playing_now') for (const x of b.payload) LBF.on.push({ ...x, recording_msid: x.track_metadata.track_name + '/' + (x.track_metadata.additional_info.duration_ms || '') }); return J({ status: 'ok' }); }
      if (u.includes('/listens?')) { const mx = +(/max_ts=(\\d+)/.exec(u)?.[1] || 1e12), l = LBF.on.filter(x => x.listened_at < mx).sort((a, b) => b.listened_at - a.listened_at).slice(0, 1000); return J({ payload: { count: l.length, listens: l } }); }
      if (u.includes('listen-count')) return J({ payload: { count: 1234 } });
      if (u.includes('delete-listen')) { if (tok !== GOOD) return J({ code: 401 }, 401); LBF.del.push(b); return J({ status: 'ok' }); }
      if (u.includes('/stats/')) return J({ payload: { artists: [{ artist_name: 'Stromae', listen_count: 40 }, { artist_name: 'Angèle', listen_count: 12 }, { artist_name: 'Rare', listen_count: 1 }] } });
      if (u.includes('/cf/')) return LBF.recs === 204 ? J(null, 204) : J({ payload: { mbids: window.LBT.map((t, i) => ({ recording_mbid: '00000000-0000-4000-8000-00000000000' + i, score: 1 })) } });
      if (u.includes('/metadata/')) return J(Object.fromEntries(window.LBT.map((t, i) => ['00000000-0000-4000-8000-00000000000' + i, { recording: { name: t.title }, artist: { name: t.artist } }])));
      return J({}, 404); };
    window.GOOD = '11111111-2222-4333-8444-555555555555'; window.sent = k => LBF.log.filter(x => x.u.includes('submit') && x.b.listen_type !== 'playing_now').flatMap(x => x.b.payload); return 1; })()`);
  await js(`closeModal?.(); closeNP?.(); lbForget(); S.settings.crossfade = 0; go({ v: 'settings' }); 1`); await sleep(1200);
  const lien = async tok => { await js(`document.querySelector('#lb-link').click(); 1`); await sleep(400); await js(`document.querySelector('#lb-tok').value = ${JSON.stringify(tok)}; document.querySelector('#lb-ok').click(); 1`); await sleep(900); };
  for (const [w, h] of [[390, 700], [1280, 800]]) {
    await size(w, h); await sleep(500); await js(`document.querySelector('#lb-link').click(); 1`); await sleep(700); await shot('lb-tuto-' + w);
    const g = await js(`(() => { const m = document.querySelector('.modal'), r = m.getBoundingClientRect(); const a = [...m.querySelectorAll('.lb-steps a')].map(x => x.href); document.querySelector('#lb-how').click();
      return { n: m.querySelectorAll('.lb-steps li').length, a, dedans: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight + 1, large: m.scrollWidth <= m.clientWidth + 1, plus: !m.querySelector('.dg-more').hidden }; })()`); await sleep(500);
    check(`tuto en 3 étapes, entier à l’écran (${w} px)`, g?.n === 3 && g.a.join() === 'https://listenbrainz.org/login/,https://listenbrainz.org/settings/' && g.dedans && g.large && g.plus, JSON.stringify(g));
    check(`tuto déplié : le bouton Connecter reste atteignable (${w} px)`, await js(`(() => { const b = document.querySelector('#lb-ok'); b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1; })()`)); await js(`closeModal(); 1`); await sleep(400);
  }
  await cmd('Emulation.clearDeviceMetricsOverride'); await sleep(400);
  await lien('pas un code'); await shot('lb-code');
  check('code mal copié : expliqué, rien n’est envoyé', await js(`/User Token/.test(document.querySelector('.lb-err').textContent) && !LBF.log.length`));
  await js(`closeModal(); 1`); await sleep(400); await lien('99999999-2222-4333-8444-555555555555');
  check('code refusé par le service : dit clairement', await js(`/refusé/.test(document.querySelector('.lb-err').textContent) && !lbOn()`));
  await js(`closeModal(); 1`); await sleep(400); await lien('11111111-2222-4333-8444-555555555555'); await sleep(800); await shot('lb-connecte');
  check('bon code : connecté, pseudo affiché', await js(`lbOn() && /essai_lb/.test(document.querySelector('#lb-set').textContent)`));
  check('le code n’est ni dans les réglages, ni dans l’adresse, ni dans les rapports', await js(`(async () => !JSON.stringify(S).includes(GOOD) && !LBF.log.some(x => x.u.includes(GOOD)) && !JSON.stringify(await dgReport()).includes(GOOD) && !String(typeof errReport === 'function' ? await errReport() : '').includes(GOOD))()`));
  await js(`LBF.log.length = 0; playList(TT.slice(0, 2), 0, 'Essai'); 1`); await until(`!E.a.paused && E.a.currentTime > .5 && RX.cur?.x === TT[0].id`, 25000); await sleep(12000);
  check('« en cours d’écoute » est signalé', await js(`LBF.log.some(x => x.b?.listen_type === 'playing_now' && x.b.payload[0].track_metadata.track_name === TT[0].title && !('listened_at' in x.b.payload[0]))`));
  check('quelques secondes : ça ne compte pas comme une écoute', await js(`sent().length === 0`));
  await js(`RX.cur.s = 239; 1`); await sleep(9000);
  const e1 = await js(`({ n: sent().length, l: sent()[0], t: RX.cur.t })`);
  check('assez entendu : envoyé une fois, avec titre, artiste et heure de début', e1?.n === 1 && e1.l.listened_at === e1.t && !!e1.l.track_metadata.artist_name && e1.l.track_metadata.additional_info.submission_client === 'Nightloop', JSON.stringify(e1?.l));
  await js(`next(); 1`); await sleep(6000); check('passer au suivant ne le renvoie pas', await js(`sent().length === 1`));
  const faux = (n, t = 'Son') => `({ x: 'abcdefghij${n}', t: ${1790000000 + n}, s: 200, dur: 220, tr: { id: 'abcdefghij${n}', title: '${t} ${n}'.replace('CASSE ${n}', 'CASSE'), artist: 'Artiste' } })`;
  await js(`setPaused(true); E.pause(); LBF.mode = 'panne'; LBF.log.length = 0; lbListen(${faux(1)}); 1`); await sleep(700); await js(`lbListen(${faux(2)}); 1`); await sleep(500);
  check('sans réseau : les écoutes attendent sur l’appareil', await js(`lbState().q.length === 2 && store.get('lb.' + RX.pid, {}).q.length === 2`));
  await js(`LBF.mode = 'ok'; LBF.log.length = 0; LB.wait = LB.fail = 0; lbFlush(); 1`); await sleep(1500);
  check('réseau revenu : tout part d’un coup, rien en double', await js(`lbState().q.length === 0 && LBF.log.length === 1 && LBF.log[0].b.listen_type === 'import' && sent().length === 2`));
  await js(`LBF.log.length = 0; LB.wait = Date.now() + 60000; lbListen(${faux(3)}); lbListen(${faux(4, 'CASSE')}); lbListen(${faux(5)}); LB.wait = 0; lbFlush(); 1`);
  check('une écoute refusée ne bloque pas les autres', await until(`!LB.busy && lbState().q.length === 0`, 15000) && await js(`LBF.log.filter(x => x.b.listen_type === 'single' && /Son/.test(x.b.payload[0].track_metadata.track_name)).length === 2`));
  check('les artistes préférés nourrissent « Mes goûts » (pas ceux écoutés une fois)', await until(`(RX.ext || []).some(x => x.src === 'ListenBrainz' && x.arts.includes('Stromae') && !x.arts.includes('Rare'))`, 10000));
  await js(`go({ v: 'home' }); 1`); await sleep(900); check('pas encore de conseils : pas de rangée vide', await js(`document.querySelector('#lb-home').hidden`));
  await until(`!LB.filling`, 10000); await js(`LBF.recs = 200; lbRefresh(true); 1`); await until(`!LB.filling && lbState().recs?.length`, 60000); await js(`LBF.recs = 204; go({ v: 'library' }); 1`); await sleep(700); await js(`go({ v: 'home' }); 1`); await sleep(1200);
  check('les sons conseillés ont leur rangée à l’accueil', await js(`!document.querySelector('#lb-home').hidden && document.querySelectorAll('#lb-home .card').length >= 4`), await js(`(lbState().recs || []).map(t => t.title).join(' | ')`)); await js(`document.querySelector('#lb-home').scrollIntoView({ block: 'center' }); 1`); await sleep(600); await shot('lb-accueil');
  await js(`S.hist.unshift(['vieuxson001', Math.round((lbState().at - 90000) / 60), 210, 'Vieil artiste', 'Vieux son', ''], ['vieuxson002', Math.round((lbState().at - 80000) / 60), 12, 'Vieil artiste', 'Passé vite', '']); go({ v: 'settings' }); 1`); await sleep(1200);
  check('même total affiché partout', await js(`/1234 écoutes sur ton profil/.test(document.querySelector('#lb-n').textContent)`));
  await js(`(() => { const t = lbState().at, w = (id, n, at, d) => LBF.on.push({ listened_at: at, recording_msid: n + '/' + (d || ''), track_metadata: { artist_name: 'Vieil artiste', track_name: n, additional_info: { submission_client: 'Nightloop', origin_url: 'https://music.youtube.com/watch?v=' + id, ...(d ? { duration_ms: d } : {}) } } });
    w('doublon0001', 'En double', t - 70000); w('doublon0001', 'En double', t - 70000, 200000); w('dejalaaaa01', 'Déjà là', t - 60000, 200000);
    for (let i = 0; i < 1500; i++) w('masse' + String(i).padStart(6, '0'), 'Masse ' + i, t - 50000 + i * 20, 200000);
    const ev = (id, n, at, dv) => { rxTake({ i: 'm.' + id, k: 'm', t: at, x: id, n, a: 'Vieil artiste', d: 200 }); rxTake({ i: 'essai.' + id, k: 'p', t: at, x: id, s: 180, d: 200, dv }); };
    ev('dejalaaaa01', 'Déjà là', t - 59950, 'tel'); ev('journalpc01', 'Écouté sur le PC', t - 65000, 'pc'); ev('journaltel1', 'Écouté après', t + 900000, 'tel'); })(); LBF.log.length = 0; document.querySelector('#lb-past').click(); 1`);
  await until(`!document.querySelector('#lb-go').hidden`, 15000); await shot('lb-verif');
  check('vérifier : 2 manquantes et 1 doublon trouvés sur plus de 1000 écoutes, rien envoyé avant accord', await js(`/Manquantes : 2/.test(document.querySelector('#lb-res').textContent) && /En double : 1/.test(document.querySelector('#lb-res').textContent) && sent().length === 0 && !LBF.del.length`), await js(`document.querySelector('#lb-res').textContent`));
  await js(`LBF.mode = 'mail'; document.querySelector('#lb-go').click(); 1`); await sleep(900); await shot('lb-email');
  check('e-mail pas confirmé : la vraie raison est dite, rien n’est marqué envoyé', await js(`/e-mail/.test(document.querySelector('.modal .lb-err')?.textContent) && !lbState().past && !lbState().bad && !document.querySelector('#lb-go').disabled`));
  await js(`lbListen(${faux(8)}); 1`); await sleep(900);
  check('e-mail pas confirmé : le code reste bon et l’écoute attend, expliqué dans les Réglages', await js(`lbOn() && lbState().mail === 1 && lbState().q.length === 1 && /Confirme ton adresse/.test(lbSettingsHTML())`));
  await js(`LBF.mode = 'ok'; LB.wait = LB.fail = 0; lbFlush(); 1`); await sleep(900);
  check('e-mail confirmé : l’écoute en attente part, l’avertissement disparaît', await js(`lbState().q.length === 0 && !lbState().mail && sent().some(x => x.track_metadata.track_name === 'Son 8')`));
  await js(`document.querySelector('#lb-go').click(); 1`); await until(`document.querySelector('#lb-go')?.textContent === 'Corriger' && !document.querySelector('#lb-go').disabled`, 15000); await js(`LBF.log.length = 0; document.querySelector('#lb-go').click(); 1`); await until(`lbState().past === 1`, 15000); await sleep(800);
  check('corriger : les manquantes partent avec leur date, sans les sons passés vite ni ceux d’après la connexion', await js(`sent().map(x => x.track_metadata.track_name).sort().join() === 'Vieux son,Écouté sur le PC' && sent().every(x => x.listened_at < lbState().at && !('id' in x))`), await js(`sent().map(x => x.track_metadata.track_name).join(' | ')`));
  check('corriger : le doublon sans durée est retiré, l’autre gardé', await js(`LBF.del.length === 1 && LBF.del[0].recording_msid === 'En double/'`), await js(`JSON.stringify(LBF.del)`));
  await js(`document.querySelector('#lb-past').click(); 1`); await until(`/Tout y est/.test(document.querySelector('#lb-res')?.textContent)`, 15000); check('deuxième vérification : rien à refaire', await js(`/Tout y est/.test(document.querySelector('#lb-res').textContent) && document.querySelector('#lb-go').hidden`)); await js(`closeModal(); 1`); await sleep(400);
  const hm = await js(`(() => { const old = S.hist, E = (i, m, s) => ['histo' + i, m, s, 'A', 'T' + i, '']; histDirty = false; S.hist = [E(1, 100, 40), E(2, 110, 60), E(2, 110, 90)]; const cur = S.hist[1];
    histTake([E(1, 100, 200), E(3, 105, 50)]); const a = S.hist.map(x => x[0] + x[2]).join(), same = S.hist.includes(cur), d1 = histDirty; histDirty = false; histTake(structuredClone(S.hist)); const d2 = histDirty, n = S.hist.length; S.hist = old; store.set('hist', old); histDirty = false; return { a, same, d1, d2, n }; })()`);
  check('historiques de deux appareils : réunis, sans doublon, puis calme', hm?.a === 'histo1200,histo350,histo290' && hm.same && hm.d1 && !hm.d2 && hm.n === 3, JSON.stringify(hm));
  check('écoutes écrasées : remises depuis le journal, une seule fois', await js(`(() => { const n = histHeal(), ok = S.hist.some(h => h[0] === 'journalpc01' && h[2] === 180); return n >= 1 && ok && histHeal() === 0; })()`));
  await js(`document.querySelector('#lb-sw').click(); LBF.log.length = 0; lbListen(${faux(6)}); 1`); await sleep(900);
  check('interrupteur coupé : plus rien ne part', await js(`!LBF.log.length && !lbState().q.length`));
  await js(`document.querySelector('#lb-sw').click(); LBF.mode = '401'; lbListen(${faux(7)}); 1`); await sleep(900);
  check('code devenu invalide : signalé, l’écoute est gardée', await js(`lbState().bad === 1 && lbState().q.length === 1 && !lbOn()`));
  await js(`LBF.mode = 'ok'; lbForget(); 1`); await sleep(300);
  check('déconnecter efface le code et les artistes appris', await js(`localStorage.getItem('aura.lb.' + RX.pid) === null && !(RX.ext || []).some(x => x.src === 'ListenBrainz')`));
  await js(`S.hist = S.hist.filter(h => !/^(vieuxson|journal|dejalaaaa)/.test(h[0])); for (const i of ['dejalaaaa01', 'journalpc01', 'journaltel1']) { RX.ev.delete('m.' + i); RX.ev.delete('essai.' + i); RX.known.delete('m.' + i); } RX.dirty = true; go({ v: 'home' }); 1`);
}
if (!only || only.includes('2')) {
  console.log('\n— 1.51 : retour en arrière, gestes, tags, liens, égaliseur par appareil');
  const play = async i => { await js(`S.recents = []; P.back = []; P.user = []; S.settings.repeat = 'off'; playList(TT.slice(0, 6), ${i}, 'Essai'); 1`); await sleep(700); };
  const ids = () => js(`({ cur: TT.findIndex(t => t.id === P.track.id), hist: lastPlayed().map(x => TT.findIndex(t => t.id === x.id)).join(), up: upcoming().slice(0, 4).map(x => TT.findIndex(t => t.id === x.id)).join(), back: P.back.length })`);
  await js(`closeModal?.(); closeNP?.(); 1`); await play(0);
  for (let i = 0; i < 3; i++) { await js(`next(); 1`); await sleep(500); }
  let r = await ids(); check('après 3 « suivant » : historique dans l’ordre', r.cur === 3 && r.hist === '2,1,0', JSON.stringify(r));
  await js(`prev({ force: true }); 1`); await sleep(600); r = await ids();
  check('précédent : le son quitté ne monte pas en haut de l’historique, il redevient le suivant', r.cur === 2 && r.hist === '1,0' && r.up.startsWith('3,4'), JSON.stringify(r));
  await js(`backTo(TT[0]); 1`); await sleep(600); r = await ids();
  check('toucher un son de l’historique : on y revient, la suite se rejoue dans l’ordre', r.cur === 0 && r.hist === '' && r.up.startsWith('1,2,3'), JSON.stringify(r));
  await js(`next(); 1`); await sleep(500); await js(`addToQueue(TT[5]); next(); 1`); await sleep(600); r = await ids(); const a1 = r.cur;
  await js(`prev({ force: true }); 1`); await sleep(600); r = await ids();
  check('précédent depuis un son de la file : il y retourne, rien n’est perdu', a1 === 5 && r.cur === 1 && r.up.startsWith('5,2,3'), JSON.stringify(r));
  await js(`playList(TT.slice(3, 6), 0, 'Autre'); 1`); await sleep(600); await js(`prev({ force: true }); 1`); await sleep(600); r = await ids();
  check('précédent après un changement de liste : l’ancien son revient, le nouveau attend', r.cur === 1 && r.up.startsWith('3,'), JSON.stringify(r));
  // format téléphone, avec un vrai doigt
  await size(390, 800); await cmd('Emulation.setTouchEmulationEnabled', { enabled: true }); await sleep(500);
  const glisse = async (x0, y0, x1, y1, mid) => {
    await cmd('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
    for (let i = 1; i <= 12; i++) { await cmd('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * i / 12, y: y0 + (y1 - y0) * i / 12 }] }); await sleep(18); }
    if (mid) await mid(); await cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await play(1); await js(`document.body.classList.remove('rp-open'); openNP('cover'); 1`); await sleep(900);
  await js(`document.querySelector('#np-queue').click(); 1`); await sleep(900); await shot('p51-file');
  check('téléphone : le bouton file d’attente l’affiche par-dessus le lecteur', await js(`(() => { const e = document.elementFromPoint(195, 400); return !!e?.closest('#rightpanel'); })()`));
  await js(`toggleRP(); 1`); await sleep(700);
  let ghost; await glisse(300, 330, 90, 335, async () => { await shot('p51-carrousel'); ghost = await js(`(() => { const g = document.querySelector('.np-ghost'); if (!g) return null; const r = g.getBoundingClientRect(); return { x: Math.round(r.left), src: !!g.querySelector('img'), bon: g.querySelector('img')?.src.includes(new URL(TT[2].thumb).pathname.slice(0, 20)) }; })()`); });
  await sleep(1900); r = await ids();
  check('glisser la pochette : la suivante est visible sous le doigt, puis prend sa place', ghost?.src && ghost.x < 390 && r.cur === 2 && await js(`!document.querySelector('.np-ghost') && document.querySelector('#np-cover-wrap').style.opacity === ''`), JSON.stringify({ ghost, cur: r.cur }));
  await glisse(90, 330, 320, 335); await sleep(1900); r = await ids(); check('glisser dans l’autre sens : son précédent', r.cur === 1, JSON.stringify(r));
  await js(`closeNP(); lists.t51 = null; document.querySelector('#view').innerHTML = '<div style="height:90px"></div>' + trackRows(TT.slice(0, 6), { key: 't51', name: 'Essai' }); 1`); await sleep(500);
  const row = await js(`(() => { const b = document.querySelectorAll('#view .trow')[4].getBoundingClientRect(); return { x: b.left + 60, y: b.top + 30 }; })()`), avant = await js(`P.track.id`);
  await glisse(row.x, row.y, row.x + 60, row.y + 2); await sleep(500); check('petit glissement : rien n’est ajouté', await js(`P.user.length === 0`));
  await glisse(row.x, row.y, row.x + 190, row.y + 4, () => shot('p51-glisser')); await sleep(600);
  check('glisser une ligne à droite : ajoutée à la file, le son en cours ne change pas', await js(`P.user.length === 1 && P.user[0].id === TT[4].id && P.track.id === ${JSON.stringify(avant)} && !document.querySelector('.sw-box')`));
  await glisse(row.x, row.y, row.x + 4, row.y - 160); await sleep(400); check('glisser vers le haut : la page défile, rien n’est ajouté', await js(`P.user.length === 1`));
  await cmd('Emulation.setTouchEmulationEnabled', { enabled: false }); await cmd('Emulation.clearDeviceMetricsOverride'); await sleep(400);
  // tags et liens
  const tg = await js(`({ t: tagOf(TT[0].id), ok: tagId(tagOf(TT[0].id)) === TT[0].id, swap: tagId('#' + tagOf(TT[0].id).slice(2, 3) + tagOf(TT[0].id).slice(1, 2) + tagOf(TT[0].id).slice(3)) })`);
  check('tag : aller-retour exact, lettres inversées refusées', tg.ok && !tg.swap, JSON.stringify(tg));
  await js(`S.liked = S.liked.filter(x => x.id !== 'dQw4w9WgXcQ'); go({ v: 'search', q: tagOf('dQw4w9WgXcQ') }); 1`);
  check('un tag tapé dans la recherche trouve le son, même jamais vu ici', await until(`[...document.querySelectorAll('#view [data-id]')].some(x => x.dataset.id === 'dQw4w9WgXcQ')`, 15000)); await shot('p51-tag');
  await js(`setPaused(true); E.pause(); fetch('/api/song/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'dQw4w9WgXcQ' }) }); 1`);
  check('lien partagé (aura://s/…) : le son s’ouvre dans Aura', await until(`P.track?.id === 'dQw4w9WgXcQ'`, 20000));
  check('lien trafiqué refusé', await js(`fetch('/api/song/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: '<script>aaa' }) }).then(r => r.status === 403)`));
  await js(`shareLink('track', TT[0]); 1`); await sleep(500); await shot('p51-partage'); check('partager : lien Aura et tag', await js(`/arachnomlk.github.io/.test(document.querySelector('.shl-url input').value) && document.querySelector('.tag-row code').textContent === tagOf(TT[0].id)`)); await js(`closeModal(); 1`);
  // égaliseur par appareil
  const g = await js(`[['bt:1','OpenRun by Shokz'],['bt:2','JBL Boombox 3'],['bt:3','Galaxy Buds2 Pro'],['bt:4','JBL Flip 6'],['bt:5','Truc inconnu'],['phone:speaker','Haut-parleur du téléphone'],['pc:x','Haut-parleurs (Realtek)'],['bt:6','Peugeot']].map(x => eqGuess(...x)).join()`);
  check('appareils reconnus à leur nom', g === 'bone,boom,buds,speaker,,,,car', g);
  const e = await js(`(() => { const o = OUT.key, n = OUT.name, st = S.settings; st.eqByOut = true; st.eq = [0,0,0]; st.eqPreset = 'flat'; applyEq(); onAudioOut('bt:test', 'OpenRun by Shokz'); const a = [...st.eq]; st.eq = [1, 1, 1]; st.eqPreset = 'custom'; applyEq(); onAudioOut(o, n); const b = [...st.eq]; onAudioOut('bt:test', 'OpenRun by Shokz'); const c = [...st.eq]; onAudioOut(o, n); delete st.eqOut['bt:test']; return { a, b, c }; })()`);
  check('conduction osseuse : basses réduites ; ton réglage à toi est respecté ensuite', e.a[0] < 0 && e.b.join() === '0,0,0' && e.c.join() === '1,1,1', JSON.stringify(e));
  const md = await js(`(() => { S.settings.shuffle = false; S.settings.repeat = 'off'; const l = []; for (let i = 0; i < 4; i++) { cycleMode(); l.push(playMode()); } return l.join(); })()`);
  check('bouton mode de la notification : aléatoire, répéter, répéter un, normal', md === 'shuffle,all,one,off', md);
  await js(`localStorage.setItem('auraDiagOk', '1'); dgLog('essai', { code: 4 }); auraTrim(15); 1`);
  const jr = await js(`dgReport().then(r => ({ j: r.journal.length, t: dgText(r), u: dgUrl('x', r).length, fuite: TT.some(t => JSON.stringify(r).includes(t.title)) }))`);
  check('diagnostic : journal technique présent, aucun titre dedans, lien GitHub assez court', jr.j >= 2 && /Journal technique/.test(jr.t) && jr.u <= 7000 && !jr.fuite, jr.j + ' lignes, ' + jr.u);
  await js(`localStorage.setItem('auraDiagOk', '0'); S.settings.glass = 'full'; applyCustom(); openMenu({ preventDefault() {}, stopPropagation() {}, clientX: 500, clientY: 200 }, [{ ic: 'play', t: 'Lire', fn() {} }, { ic: 'queue', t: 'File', fn() {} }]); 1`); await sleep(600); await shot('p51-verre');
  await js(`closeMenu(); S.settings.glass = ''; applyCustom(); go({ v: 'home' }); 1`);
}
if (!only || only.includes('8')) {
  console.log('\n— Déplacer un son dans la file');
  await size(1280, 950); await js(`closeModal?.(); closeNP?.(); S.settings.repeat = 'off'; S.settings.shuffle = false; S.settings.smart = false; P.user = []; playList(TT.slice(0, 8), 0, 'Essai'); addToQueue(TT[8]); addToQueue(TT[9]); if (!document.body.classList.contains('rp-open')) toggleRP('queue'); setRPTab('queue'); 1`); await sleep(1200);
  const file = () => js(`upcoming().map(t => TT.findIndex(x => x.id === t.id)).join()`), vue = () => js(`[...document.querySelectorAll('#rp-q .mini-row')].map(t => TT.findIndex(x => x.id === t.dataset.id)).join()`);
  const pos = (q, sel = '.tt') => js(`(() => { const e = document.querySelector('#rp-q .mini-row[data-q="${q}"] ${sel}'); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const tire = async (a, b, { haut, sel, mid } = {}) => { await pos(a, sel); await pos(b, sel); const p = await pos(a, sel), q = await pos(b, sel), y = q[1] + (haut ? -12 : 12);
    await cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: p[0], y: p[1], button: 'left', clickCount: 1 });
    for (let i = 1; i <= 10; i++) { await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p[0], y: p[1] + (y - p[1]) * i / 10, button: 'left', buttons: 1 }); await sleep(20); }
    if (mid) await mid(); await cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p[0], y, button: 'left', clickCount: 1 }); await sleep(450); };
  const cur = await js(`P.track.id`); let f = await file(); check('départ', f === '8,9,1,2,3,4,5,6,7', f);
  await tire(5, 3, { haut: true, mid: () => shot('p63-file') }); f = await file(); check('souris : un son de la liste monte', f === '8,9,1,4,2,3,5,6,7' && f === await vue(), f);
  check('le geste ne lance pas le son', await js(`P.track.id === '${cur}'`));
  await tire(3, 5); f = await file(); check('souris : il redescend', f === '8,9,1,2,3,4,5,6,7' && f === await vue(), f);
  await tire(4, 0, { haut: true }); f = await file(); check('un son de la liste passe en tête de file', f === '3,8,9,1,2,4,5,6,7' && f === await vue(), f);
  await tire(0, 4); f = await file(); check('un son ajouté descend dans la liste', f === '8,9,1,2,3,4,5,6,7' && f === await vue(), f);
  await js(`document.querySelector('#rp-q .mini-row[data-q="1"] .q-grip').focus(); 1`); await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 }); await sleep(300); f = await file(); check('clavier : flèche haut sur la poignée', f.startsWith('9,8,1'), f);
  await tire(0, 2, { mid: () => js(`next(); 1`).then(() => sleep(400)) }); f = await file(); check('le son déplacé démarre pendant le geste : rien de perdu ni cassé', f === '8,1,2,3,4,5,6,7' && f === await vue(), f);
  await js(`next(); next(); 1`); await sleep(700); f = await file(); check('la suite se joue dans l’ordre affiché', f === '2,3,4,5,6,7', f);
  const sim = await js(`(() => { const was = { ...P, user: [...P.user] }, st = { ...S.settings }, bad = []; let nb = 0;
    const T = n => ({ id: 'deplace' + String(n).padStart(4, '0'), title: 'T' + n, artist: 'A' + n, duration: 100 }), real = [next, 0];
    for (let z = 0; z < 600; z++) { Object.assign(S.settings, { repeat: z % 3 ? 'off' : 'all', shuffle: !!(z % 2), smart: !!(z % 2) });
      P.list = Array.from({ length: 10 }, (_, i) => T(i)); P.order = P.list.map((_, i) => i).sort(() => Math.random() - .5); P.pos = z % 5; P.user = Array.from({ length: z % 4 }, (_, i) => T(100 + i)); P.gaps = []; P.sugg = z % 2 ? Array.from({ length: 5 }, (_, i) => ({ ...T(200 + i), sugg: true })) : [];
      for (let m = 0; m < 3; m++) { const a = upcoming().map(t => t.id), i = Math.floor(Math.random() * a.length), j = Math.floor(Math.random() * a.length); a.splice(j, 0, ...a.splice(i, 1)); moveInQueue(i, j); const b = upcoming().map(t => t.id); nb++; if (a.join() !== b.slice(0, a.length).join()) bad.push([z, i, j, a.join().replaceAll('deplace', ''), b.join().replaceAll('deplace', '')]); } }
    Object.assign(P, was); Object.assign(S.settings, st); persistSession(); refreshRightPanel(); reportState(); return { nb, n: bad.length, ex: bad[0] }; })()`);
  check('1800 déplacements au hasard (répéter, aléatoire, suggestions) : la file est exactement celle voulue', sim?.nb === 1800 && sim.n === 0, JSON.stringify(sim));
  await size(390, 800); await cmd('Emulation.setTouchEmulationEnabled', { enabled: true }); await js(`if (!document.body.classList.contains('rp-open')) toggleRP('queue'); setRPTab('queue'); 1`); await sleep(900);
  const doigt = async (p, y) => { await cmd('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p[0], y: p[1] }] }); for (let i = 1; i <= 12; i++) { await cmd('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p[0], y: p[1] + (y - p[1]) * i / 12 }] }); await sleep(20); } await shot('p63-file-tel'); await cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(500); };
  const a0 = await file(), c1 = await js(`P.track.id`); let g2 = await pos(2, '.q-grip'), g0 = await pos(0, '.q-grip'); g2 = await pos(2, '.q-grip'); await doigt(g2, g0[1] - 14); f = await file();
  check('doigt : la poignée déplace le son', f === '4,2,3,5,6,7' && a0 === '2,3,4,5,6,7', `${a0} → ${f}`);
  const p3 = await pos(2); await doigt(p3, p3[1] - 120); check('doigt ailleurs sur la ligne : la file ne bouge pas, rien ne se lance', await file() === f && await js(`P.track.id === '${c1}'`), await file());
  // glisser vers la gauche : retirer de la file (et seulement là)
  const gauche = async (q, dx, mid) => { const p = await pos(q); await cmd('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p[0], y: p[1] }] }); for (let i = 1; i <= 12; i++) { await cmd('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p[0] + dx * i / 12, y: p[1] + 2 }] }); await sleep(18); } if (mid) await mid(); await cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(600); };
  const annule = async () => { await js(`[...document.querySelectorAll('#toasts .toast:not(.out) button')].pop().click(); 1`); await sleep(500); };
  const neuf = o => js(`Object.assign(S.settings, { repeat: 'off', shuffle: false, smart: false }, ${o || '{}'}); document.querySelector('#toasts').innerHTML = ''; P.user = []; playList(TT.slice(0, 8), 0, 'Essai'); addToQueue(TT[8]); addToQueue(TT[9]); 1`).then(async () => { await sleep(700); if (process.env.VOIR) { const p = await pos(3); console.log('sous le doigt :', await js(`document.elementFromPoint(${p[0]}, ${p[1]})?.closest('.toast, .mini-row')?.className`)); } await js(`document.querySelector('#toasts').innerHTML = ''; 1`); });      // les messages « Ajouté à la file » couvrent des lignes
  await neuf(); const c2 = await js(`P.track.id`); check('doigt : pas de croix cachée qui retire par erreur', await js(`getComputedStyle(document.querySelector('#rp-q .x')).display === 'none'`));
  await gauche(3, -50); f = await file(); check('petit glissement à gauche : rien n’est retiré', f === '8,9,1,2,3,4,5,6,7' && await js(`!document.querySelector('.sw-box')`), f);
  await gauche(3, 160); f = await file(); check('vers la droite dans la file : rien ne se passe', f === '8,9,1,2,3,4,5,6,7', f);
  await gauche(3, -170, () => shot('p68-retirer')); f = await file(); check('glisser à gauche : le son est retiré', f === '8,9,1,3,4,5,6,7' && f === await vue(), f);
  check('le geste ne lance rien, et le retrait est enregistré', await js(`P.track.id === '${c2}' && !store.get('session').order.map(i => store.get('session').list[i].id).includes(TT[2].id)`)); await shot('p68-retire');
  await annule(); f = await file(); check('« Annuler » le remet à sa place', f === '8,9,1,2,3,4,5,6,7' && f === await vue(), f);
  await neuf(); { const p = await pos(3); await cmd('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p[0], y: p[1] }] }); await js(`refreshRightPanel(); 1`); for (let i = 1; i <= 12; i++) { await cmd('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p[0] - 14 * i, y: p[1] }] }); await sleep(18); } await cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(600); }
  f = await file(); check('la file se redessine quand le doigt se pose : le geste marche quand même', f === '8,9,1,3,4,5,6,7' && f === await vue(), f); await neuf();
  await gauche(0, -170); f = await file(); check('un son ajouté à la main se retire aussi', f === '9,1,2,3,4,5,6,7', f); await js(`next(); 1`); await sleep(600); await annule(); f = await file(); check('annuler après être passé au son suivant : rien de cassé', f === '8,1,2,3,4,5,6,7' && f === await vue(), f);
  await neuf(); await gauche(0, -170); await gauche(0, -170); await gauche(0, -170); f = await file(); check('trois retraits de suite : un seul message affiché', f === '2,3,4,5,6,7' && await js(`document.querySelectorAll('#toasts .toast:not(.out)').length === 1`), f);
  await neuf(); await gauche(4, -170, () => js(`next(); 1`).then(() => sleep(300))); f = await file(); check('la file avance pendant le geste : le bon son est retiré', f === '9,1,2,4,5,6,7' && f === await vue(), f);
  await js(`lists.t68 = null; if (document.body.classList.contains('rp-open')) toggleRP(); document.querySelector('#view').innerHTML = '<div style="height:90px"></div>' + trackRows(TT.slice(0, 6), { key: 't68', name: 'Essai' }); 1`); await sleep(700); const f0 = await file();
  const lg = await js(`(() => { const b = document.querySelectorAll('#view .trow')[2].getBoundingClientRect(); return [b.left + 240, b.top + 30]; })()`); await cmd('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: lg[0], y: lg[1] }] }); for (let i = 1; i <= 12; i++) { await cmd('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: lg[0] - 15 * i, y: lg[1] }] }); await sleep(18); } await cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(500);
  check('hors de la file, glisser à gauche ne fait rien', await file() === f0 && await js(`document.querySelectorAll('#view .trow').length === 6 && !document.querySelector('.sw-box')`));
  const sr = await js(`(() => { const was = { ...P, user: [...P.user] }, st = { ...S.settings }, bad = [], tb = toast; let nb = 0, fn = null; toast = (...a) => { fn = a[3]?.fn; };
    const T = n => ({ id: 'retire' + String(n).padStart(5, '0'), title: 'T' + n, artist: 'A' + n, duration: 100 }), ids = () => upcoming().map(t => t.id).join();
    for (let z = 0; z < 600; z++) { Object.assign(S.settings, { repeat: z % 3 ? 'off' : 'all', shuffle: !!(z % 2), smart: !!(z % 2) });
      P.list = Array.from({ length: 10 }, (_, i) => T(i)); P.order = P.list.map((_, i) => i).sort(() => Math.random() - .5); P.pos = z % 5; P.user = Array.from({ length: z % 4 }, (_, i) => T(100 + i)); P.gaps = []; P.sugg = z % 2 ? Array.from({ length: 5 }, (_, i) => ({ ...T(200 + i), sugg: true })) : []; const cur = P.list[P.order[P.pos]];
      for (let m = 0; m < 2; m++) { const l = upcoming(), i = Math.floor(Math.random() * l.length), x = l[i].id, a = ids(); removeFromQueue(i); const b = ids(); nb++; if (b.includes(x) || P.list[P.order[P.pos]] !== cur) bad.push(['retire', z, i, a, b]); fn(); const c = ids(); if (c !== a || P.list[P.order[P.pos]] !== cur) bad.push(['annule', z, i, a, c]); removeFromQueue(i); } }
    toast = tb; Object.assign(P, was); Object.assign(S.settings, st); persistSession(); refreshRightPanel(); reportState(); return { nb, n: bad.length, ex: bad[0] }; })()`);
  check('1200 retraits au hasard puis « Annuler » (répéter, aléatoire, suggestions) : file exacte', sr?.nb === 1200 && sr.n === 0, JSON.stringify(sr).slice(0, 700));
  await cmd('Emulation.setTouchEmulationEnabled', { enabled: false }); await cmd('Emulation.clearDeviceMetricsOverride'); await js(`P.user = []; 1`); await sleep(400);
}
if (!only || only.includes('7')) {
  console.log('\n— Chercher un réglage');
  await js(`closeModal?.(); closeNP?.(); go({ v: 'home' }); 1`); await sleep(500); await js(`go({ v: 'settings' }); 1`); await sleep(1500);
  const vus = () => js(`[...document.querySelectorAll('.settings .set-row')].filter(x => x.offsetParent).map(x => x.querySelector('.lab b')?.textContent || '?')`), tous = (await vus()).length;
  const tape = async (id, t) => { await js(`(() => { const s = document.querySelector('${id}'); s.focus(); s.value = ${JSON.stringify(t)}; s.dispatchEvent(new Event('input')); })(); 1`); await sleep(500); };
  for (const p of ['home', 'library', 'settings']) {                     // vrai clic de souris puis vraies touches, en arrivant de plusieurs pages
    await js(`document.activeElement?.blur?.(); go({ v: '${p}' }); 1`); await sleep(500); await js(`go({ v: 'settings' }); 1`); await sleep(900);
    const c = await js(`(() => { const r = document.querySelector('#search-input').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x: c[0], y: c[1], button: 'left', clickCount: 1 });
    await sleep(700); const r1 = await js(`route.v + ' ' + document.activeElement?.id`); await cmd('Input.insertText', { text: 'listenbrainz' }); await sleep(600);
    const r2 = await js(`route.v`), n2 = (await vus()).length; check(`vrai clic dans la barre (venant de ${p}) : on reste dans les Réglages`, r1 === 'settings search-input' && r2 === 'settings' && n2 > 0 && n2 < 5, `${r1} / ${r2} / ${n2}`);
    await tape('#search-input', '');
  }
  let l = null; for (const [t, n] of [['langue', 'Langue'], ['MONO', 'Son mono'], ['egaliseur', 'Préréglage'], ['discord', 'Afficher dans Discord'], ['lecture aleatoire', 'Lecture aléatoire'], ['listenbrainz', 'Garder un journal de tes écoutes']]) { await tape('#search-input', t); l = await vus(); check(`« ${t} » depuis la barre du haut`, l.includes(n) && l.length < tous / 2 && await js(`route.v === 'settings'`), l.join(' | ')); }
  await tape('#search-input', 'basses'); check('« basses » montre aussi les curseurs', await js(`!!document.querySelector('.eq-box').offsetParent`)); await shot('p62-reglages');
  await tape('#set-q', 'mono'); await js(`document.querySelector('[data-sw="mono"]').click(); rerender(); 1`); await sleep(900); l = await vus(); check('régler pendant la recherche : le filtre reste', l.length < 4 && await js(`S.settings.mono === true`), l.join(' | ')); await js(`document.querySelector('[data-sw="mono"]').click(); 1`);
  await tape('#set-q', 'zzzz'); check('rien trouvé : message et recherche partout', await js(`!document.querySelector('#set-none').hidden && !!document.querySelector('#set-none .col-all').offsetParent`) && !(await vus()).length);
  await tape('#set-q', ''); check('champ vidé : tous les réglages reviennent', (await vus()).length === tous, `${(await vus()).length} / ${tous}`);
  await size(390, 800); await sleep(500); check('format téléphone : rien ne dépasse', await js(`document.querySelector('.settings').scrollWidth <= innerWidth + 1`)); await shot('p62-reglages-tel'); await cmd('Emulation.clearDeviceMetricsOverride');
  await js(`document.activeElement?.blur?.(); go({ v: 'home' }); 1`); await sleep(500);
}
if (!only || only.includes('4')) {
  console.log('\n— 1.52 : trier, filtrer, épingler, garder la file, vitesse, mono, thèmes');
  await js(`closeModal?.(); closeNP?.(); S.playlists = [{ id: 'triA', name: 'Tri A', created: 1, tracks: [['Zoo','Ninho',200],['Été','Angèle',100],['abc','Jul',300],['Banane','Angèle',250],['Moi 10','Gims',150],['Moi 2','Gims',160]].map(([title, artist, duration], i) => ({ ...slim(TT[0]), id: 'tri0000000' + i, title, artist, duration })) }, { id: 'triB', name: 'Tri B', created: 1, tracks: [] }]; S.plays.tri00000002 = 9; go({ v: 'collection', kind: 'playlist', id: 'triA' }); 1`); await sleep(900);
  const ordre = () => js(`[...document.querySelectorAll('#col-rows .trow')].map(r => r.dataset.id.slice(-1)).join('')`);
  const trier = async n => { await js(`document.querySelector('#col-sort').click(); 1`); await sleep(350); await js(`[...document.querySelectorAll('#ctx-menu button')].find(b => b.textContent.trim() === ${JSON.stringify(n)}).click(); 1`); await sleep(350); };
  check('ordre d’origine', await ordre() === '012345', await ordre());
  await trier('Titre'); check('tri par titre (accents et nombres compris)', await ordre() === '231540' || await ordre() === '231' + '540', await ordre());
  await trier('Artiste'); check('tri par artiste, puis par titre', await ordre() === '315420', await ordre());
  await trier('Durée'); check('tri par durée', await ordre() === '145032', await ordre());
  await trier('Les plus écoutés'); check('tri par écoutes', (await ordre())[0] === '2', await ordre());
  check('la playlist elle-même ne change pas', await js(`S.playlists[0].tracks.map(t => t.id.slice(-1)).join('') === '012345'`));
  await trier('Durée'); await js(`document.querySelector('#hero-play').click(); 1`); await sleep(500);
  check('lecture : l’ordre affiché est celui joué', await js(`S.settings.shuffle || P.list.map(t => t.id.slice(-1)).join('') === '145032'`)); await js(`setPaused(true); E.pause(); 1`);
  await js(`(() => { const q = document.querySelector('#col-q'); q.value = 'angele ete'; q.dispatchEvent(new Event('input')); })(); 1`); await sleep(400); check('filtre sans accents', await ordre() === '1', await ordre());
  await js(`(() => { const q = document.querySelector('#col-q'); q.value = 'zzz'; q.dispatchEvent(new Event('input')); })(); 1`); await sleep(400); check('filtre sans résultat : message', await js(`/Aucun son/.test(document.querySelector('#col-rows').textContent)`)); await shot('p52-tri');
  const haut = async t => { await js(`(() => { const s = document.querySelector('#search-input'); s.focus(); s.value = ${JSON.stringify(t)}; s.dispatchEvent(new Event('input')); })(); 1`); await sleep(700); };
  await js(`(() => { const q = document.querySelector('#col-q'); q.value = ''; q.oninput(); })(); 1`); await sleep(300); await haut('angele ete');
  check('barre du haut : cherche dans la playlist, sans la quitter', await ordre() === '1' && await js(`route.v === 'collection' && /^Chercher dans/.test(document.querySelector('#search-input').placeholder) && document.querySelector('#col-q').value === 'angele ete'`), await ordre()); await shot('p62-haut');
  await js(`rerender(); 1`); await sleep(500); check('la page se redessine : le filtre reste', await ordre() === '1' && await js(`document.querySelector('#search-input').value === 'angele ete'`));
  await js(`document.querySelector('.col-all').click(); 1`); await sleep(900); check('« Chercher partout » : recherche générale avec le même texte', await js(`route.v === 'search' && route.q === 'angele ete' && document.querySelector('#search-input').value === 'angele ete' && /^Que veux/.test(document.querySelector('#search-input').placeholder)`));
  await js(`document.querySelector('#search-input').blur(); back(); 1`); await sleep(700); check('retour : playlist entière, barre vidée', (await ordre()).length === 6 && await js(`document.querySelector('#search-input').value === ''`), await ordre());
  await haut('zzz'); await js(`document.querySelector('#search-input').blur(); go({ v: 'home' }); 1`); await sleep(700); check('en quittant la playlist, son filtre ne reste pas dans la barre', await js(`document.querySelector('#search-input').value === '' && /^Que veux/.test(document.querySelector('#search-input').placeholder)`));
  await js(`document.querySelector('#search-input').focus(); 1`); await sleep(500); check('ailleurs, la barre cherche partout comme avant', await js(`route.v === 'search'`)); await js(`document.querySelector('#search-input').blur(); go({ v: 'collection', kind: 'playlist', id: 'triA' }); 1`); await sleep(700);
  check('le tri est retenu', await ordre() === '145032', await ordre()); await trier('Ordre de la playlist');
  await js(`S.playlists.push({ id: 'triC', name: 'Grande', created: 1, tracks: Array.from({ length: 900 }, (_, i) => ({ ...slim(TT[0]), id: 'gr' + String(i).padStart(9, '0'), title: 'T ' + i, duration: 900 - i })) }); go({ v: 'collection', kind: 'playlist', id: 'triC' }); 1`); await sleep(700); await trier('Durée');
  check('grande playlist triée : découpée et dans le bon ordre', await js(`(() => { const r = document.querySelectorAll('#col-rows .trow'); return r.length < 120 && r[0].dataset.id.endsWith('899'); })()`));
  await js(`togglePin(S.playlists.find(p => p.id === 'triB')); go({ v: 'library' }); 1`); await sleep(600);
  check('épinglée : en premier dans la bibliothèque et à gauche', await js(`plSorted()[0].id === 'triB' && document.querySelectorAll('#view .card')[3].textContent.includes('Tri B') && document.querySelectorAll('.side-pl')[2].textContent.includes('Tri B')`)); await shot('p52-biblio');
  await js(`S.follows = [{ id: 'UCx', name: 'Artiste Test', thumb: '' }]; rerender(); document.querySelector('[data-lk="ar"]').click(); 1`); await sleep(500); check('filtre « Artistes »', await js(`document.querySelectorAll('#view .card').length === 1 && !document.querySelector('[data-lk="po"]')`)); await js(`document.querySelector('[data-lk=""]').click(); 1`);
  await js(`P.user = []; playList(TT.slice(0, 4), 0, 'Essai'); if (!document.body.classList.contains('rp-open')) toggleRP('queue'); setRPTab('queue'); 1`); await until(`!E.a.paused && E.a.currentTime > .3`, 25000); await js(`document.querySelector('#rp-save').click(); 1`); await sleep(400);
  await js(`document.querySelector('#pl-name').value = 'Ma file'; document.querySelector('#pl-ok').click(); 1`); await sleep(500); check('la file devient une playlist', await js(`(() => { const p = S.playlists.find(p => p.name === 'Ma file'); return p?.tracks.length === 4 && p.tracks[0].id === TT[0].id; })()`), await js(`(S.playlists.find(p => p.name === 'Ma file')?.tracks || []).map(t => t.title).join(' | ') + ' / file ' + P.user.length + ' liste ' + P.list.length`));
  await js(`setSpeed('speed', 1.5); 1`); const c0 = await js(`E.a.currentTime`), w0 = Date.now(); await sleep(4000); const r0 = (await js(`E.a.currentTime`) - c0) / ((Date.now() - w0) / 1000);
  check('vitesse ×1,5 : le son avance 1,5 fois plus vite', Math.abs(r0 - 1.5) < .12, r0.toFixed(2)); await js(`next(); 1`); await sleep(2500); check('le son suivant garde la vitesse', await js(`E.a.playbackRate === 1.5 && speedOf({ ep: 1 }) === 1`));
  await js(`setSpeed('speed', 1); 1`); check('retour à la vitesse normale', await js(`E.decks.every(d => d.audio.playbackRate === 1)`));
  check('son mono', await js(`(() => { S.settings.mono = true; applyMono(); const a = E.eq[0].channelCount === 1 && E.eq[0].channelCountMode === 'explicit'; S.settings.mono = false; applyMono(); return a && E.eq[0].channelCountMode === 'max'; })()`));
  await js(`go({ v: 'settings' }); 1`); await sleep(700); await js(`document.querySelector('[data-theme="Vinyle"]').click(); 1`); await sleep(500); check('thème tout fait appliqué', await js(`document.body.dataset.font === 'serif' && document.body.dataset.coverShape === 'vinyl' && document.querySelector('[data-theme="Vinyle"]').classList.contains('on')`)); await js(`document.querySelector('[data-theme="Vinyle"]').scrollIntoView({ block: 'center' }); 1`); await sleep(400); await shot('p52-reglages');
  await js(`document.querySelector('[data-theme="Origine"]').click(); 1`); check('retour au thème d’origine', await js(`themeOn('Origine')`));
  check('page d’ouverture au choix', await js(`(() => { S.settings.start = 'liked'; const a = startRoute().kind === 'liked'; S.settings.start = ''; return a && startRoute().v === 'home'; })()`));
  await js(`S.settings.swipe = 'like'; window.SW0 = isLiked(TT[2].id); swipeAct()[2](TT[2]); window.SW = isLiked(TT[2].id) !== SW0; toggleLike(TT[2]); S.settings.swipe = ''; setPaused(true); E.pause(); go({ v: 'home' }); 1`); check('geste au choix', await js(`window.SW && swipeAct()[0] === 'File d’attente'`));
}
if (!only || only.includes('5')) {
  console.log('\n— 1.52 : synchronisation visible, réglages sans débordement');
  await js(`closeModal?.(); S.settings.syncCard = true; store.set('syncLog', []); window.DV = devices; devices = [{ id: 'tel', name: 'Mon Samsung', kind: 'phone' }]; S.liked = TT.slice(0, 1).map(slim); S.playlists = [{ id: 'syA', name: 'Route', tracks: [slim(TT[0])] }]; syBases = null; store.set('syncBase', {}); ['liked', 'playlists', 'albums'].forEach(k => syKeep(k, S[k])); 1`);
  await js(`onEvent({ type: 'lib', key: 'liked', from: 'tel', fromName: 'Mon Samsung', value: TT.slice(0, 3).map(slim) }); onEvent({ type: 'lib', key: 'playlists', from: 'tel', fromName: 'Mon Samsung', value: [{ id: 'syA', name: 'Route', tracks: TT.slice(0, 3).map(slim) }, { id: 'syB', name: 'Neuve', tracks: [] }] }); 1`);
  check('reçu : une seule carte, avec le bon résumé', await until(`document.querySelectorAll('.sy-card').length === 1 && /Reçu de Mon Samsung/.test(document.querySelector('.sy-card').textContent) && /2 titres likés/.test(document.querySelector('.sy-card').textContent) && /« Route » : 2 sons en plus/.test(document.querySelector('.sy-card').textContent)`, 6000), await js(`document.querySelector('.sy-card')?.innerText`)); await shot('p52-sync');
  await js(`toggleLike(TT[3]); 1`); await sleep(3500); check('envoyé : noté dans le journal, sans carte de plus', await js(`store.get('syncLog', [])[0]?.dir === 'out' && store.get('syncLog', [])[0].items[0].n === 1 && !/Envoyé/.test(document.querySelector('.sy-card')?.textContent || '')`));
  await js(`document.querySelector('.sy-card')?.remove(); syLogOpen(); 1`); await sleep(500); check('journal lisible', await js(`document.querySelectorAll('.sy-row').length === 2`)); await shot('p52-journal'); await js(`closeModal(); 1`);
  await js(`onEvent({ type: 'lib', key: 'hist', from: 'tel', fromName: 'Mon Samsung', value: [...S.hist, ['x', Math.round(Date.now() / 60000) + 1, 9, 'a', 'b']] }); 1`); await sleep(2600); check('écoutes reçues : journal seulement, aucune carte', await js(`!document.querySelector('.sy-card') && store.get('syncLog', [])[0].items[0].k === 'hist'`));
  await js(`S.settings.syncCard = false; syNote('in', 'x', [{ k: 'liked', n: 1, what: 'add', names: ['y'] }]); 1`); await sleep(2300); check('carte coupée dans les réglages', await js(`!document.querySelector('.sy-card')`)); await js(`S.settings.syncCard = true; devices = DV; 1`);
  for (const [w, h] of [[1280, 800], [1000, 700], [390, 800]]) { await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 }); await js(`document.body.classList.toggle('rp-open', ${w > 1100}); S.settings.eqByOut = true; go({ v: 'settings' }); 1`); await sleep(900);
    const debord = await js(`[...document.querySelectorAll('#view .set-row')].filter(r => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('.seg, .switch, .btn, .lab')].some(x => { const c = x.getBoundingClientRect(); return c.right > b.right + 1 || (x.matches('.lab') && c.width < 120); }); }).map(r => r.querySelector('b')?.textContent)`);
    check(`barre du haut en ${w} px : profil entier`, await js(`(() => { const a = document.querySelector('.avatar').getBoundingClientRect(), m = document.querySelector('#main').getBoundingClientRect(); return a.right <= m.right - 4 || getComputedStyle(document.querySelector('.avatar')).display === 'none'; })()`));
    check(`réglages en ${w} px : rien ne dépasse`, !debord?.length, (debord || []).join(', ')); await js(`document.querySelector('#eq-dev')?.scrollIntoView({ block: 'center' }); 1`); await sleep(300); await shot('p52-eq-' + w); }
  await cmd('Emulation.clearDeviceMetricsOverride'); await js(`document.body.classList.remove('rp-open'); go({ v: 'home' }); 1`);
}
if (only.includes('3')) {                                    // mesures (à la demande seulement) : mémoire, blocages, fluidité
  console.log('\n— Mémoire et fluidité');
  await cmd('Performance.enable'); await cmd('HeapProfiler.enable'); await size(1440, 900);
  await js(`window.LT = []; new PerformanceObserver(l => l.getEntries().forEach(e => LT.push(Math.round(e.duration)))).observe({ type: 'longtask' }); 1`);
  const mes = async (nom, gc = false) => {
    if (gc) { await cmd('HeapProfiler.collectGarbage'); await sleep(500); }
    const m = Object.fromEntries((await cmd('Performance.getMetrics')).result.metrics.map(x => [x.name, x.value]));
    const f = await js(`new Promise(r => { let n = 0, t0 = performance.now(), last = t0, pire = 0; const k = t => { n++; pire = Math.max(pire, t - last); last = t; t - t0 < 2000 ? requestAnimationFrame(k) : r({ fps: Math.round(n * 1000 / (t - t0)), pire: Math.round(pire) }); }; requestAnimationFrame(k); })`);
    const lt = await js(`LT.splice(0)`);
    console.log(`MESURE ${Date.now()} ${nom} | js ${Math.round(m.JSHeapUsedSize / 1048576)} Mo, éléments ${m.Nodes}, écouteurs ${m.JSEventListeners} | ${f.fps} img/s, pire image ${f.pire} ms | blocages ${lt.length}, max ${Math.max(0, ...lt)} ms`);
    return m.JSHeapUsedSize / 1048576;
  };
  await js(`go({ v: 'home' }); 1`); await sleep(4000); const h0 = await mes('accueil au repos', true);
  await js(`playList(TT, 0, 'Essai'); 1`); await until(`!E.a.paused && E.a.currentTime > 1`, 30000); await mes('lecture');
  await js(`openNP('cover'); 1`); await sleep(2500); await mes('lecteur plein écran');
  await js(`S.settings.glass = 'full'; applyCustom(); 1`); await sleep(800); await mes('plein écran + verre liquide'); await js(`S.settings.glass = ''; applyCustom(); closeNP(); 1`);
  await js(`S.playlists.unshift({ id: 'gros', name: 'Grosse', created: 1, tracks: Array.from({ length: 5000 }, (_, i) => ({ ...slim(TT[i % TT.length]), id: 'z' + String(i).padStart(10, '0'), title: 'Son ' + i })) }); go({ v: 'collection', kind: 'playlist', id: 'gros' }); 1`); await sleep(1500); await mes('playlist de 5000 sons ouverte');
  await js(`(async () => { const v = document.querySelector('#view-wrap'); for (let i = 0; i < 120; i++) { v.scrollTop += 2400; await new Promise(requestAnimationFrame); } return 1; })()`); await mes('après défilement rapide');
  await js(`(async () => { for (const q of ['ninho','angele','daft punk','jul','adele','gims','pnl','dua lipa','sdm','aya']) { go({ v: 'search', q }); await new Promise(r => setTimeout(r, 2500)); } return 1; })()`); await mes('après 10 recherches');
  await js(`(async () => { for (let i = 0; i < 60; i++) { go({ v: ['home', 'library', 'settings', 'podcasts', 'awards'][i % 5] }); await new Promise(r => setTimeout(r, 250)); } return 1; })()`); await mes('après 60 changements de page');
  await js(`S.playlists = S.playlists.filter(p => p.id !== 'gros'); setPaused(true); E.pause(); go({ v: 'home' }); 1`); await sleep(6000); const h1 = await mes('retour à l’accueil, après nettoyage', true);
  check('la mémoire redescend après usage (moins de 40 Mo gardés)', h1 - h0 < 40, `${Math.round(h0)} → ${Math.round(h1)} Mo`);
}
if (!only || only.includes('m')) {
  console.log('\n— Aider Aura : accord, mesures, diagnostic, suggestions');
  await js(`closeModal?.(); closeNP?.(); 1`); await sleep(500);
  await js(`window.__u = []; localStorage.removeItem('auraDiagOk'); localStorage.removeItem('auraDiag'); DG = null; 1`);
  await js(`dgTime('essai', 10); dgCount('btn', 'essai'); dgSave(); 1`);
  check('sans réponse, rien n’est mesuré', await js(`!diagOn() && localStorage.getItem('auraDiag') === null`));
  await js(`go({ v: 'home' }); diagAskOnce(); 1`);
  check('la demande s’affiche toute seule', await until(`!!document.querySelector('#dg-yes') && !!document.querySelector('#dg-no')`, 15000));
  await sleep(500); await shot('accord');
  check('« Qu’est-ce que je partage ? » est replié puis montre le détail', await js(`(() => { const x = document.querySelector('.dg-more'), a = x.hidden; document.querySelector('#dg-what').click(); return a && !x.hidden && /Jamais/.test(x.textContent); })()`));
  await sleep(300); await shot('accord-detail');
  await js(`document.querySelector('#dg-no').click(); 1`); await sleep(500);
  await js(`dgTime('essai', 10); dgSave(); 1`);
  check('« Refuser » : rien n’est mesuré', await js(`!diagOn() && localStorage.getItem('auraDiag') === null && !document.querySelector('#dg-yes')`));
  await js(`diagAskOnce(); 1`); await sleep(8000);
  check('la question n’est jamais reposée', await js(`!document.querySelector('#dg-yes')`));
  await js(`diagAsk(); 1`); await sleep(400); await js(`document.querySelector('#dg-yes').click(); 1`); await sleep(500);
  check('« Accepter » active les mesures', await js(`diagOn()`));
  const secret = await js(`TT[0].title`);
  await js(`playList(TT.slice(0, 3), 0, 'Essai'); 1`); await until(`!E.a.paused && E.a.currentTime > .5`, 25000);
  await js(`go({ v: 'library' }); 1`); await sleep(900); await js(`go({ v: 'search', q: 'stromae' }); 1`); await sleep(2500);
  const b = await js(`(() => { const r = [...document.querySelectorAll('#btn-play, #btn-next, #tabbar button, button[id]')].find(x => x.getBoundingClientRect().width > 10 && x.offsetParent).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, ...b, button: 'left', clickCount: 1 });
  await sleep(1200);
  const r = await js(`dgReport()`), raw = JSON.stringify(r);
  check('lancement du son, pages et moteur chronométrés', !!(r?.mesures['son en ligne'] && r.mesures['page library'] && r.mesures['page search'] && r.mesures['moteur search']), JSON.stringify(r?.mesures));
  check('un vrai appui est compté par bouton', Object.keys(r?.boutons || {}).length > 0, JSON.stringify(r?.boutons));
  check('matériel du PC lu', !!(r?.appareil.puce && r.appareil.os && r.appareil.ram_go && r.appareil.gpu && r.appareil.sorties), JSON.stringify(r?.appareil));
  check('ni titre, ni recherche, ni profil dans le rapport', !!secret && !raw.includes(secret) && !/stromae|angele|Essai/i.test(raw));
  await js(`diagModal(); 1`); await until(`!!document.querySelector('#dg-send')`, 5000); await sleep(400); await shot('diagnostic');
  const u = await js(`document.querySelector('#dg-send').href`);
  check('l’envoi ouvre un ticket GitHub déjà rempli, pas trop long', /^https:\/\/github\.com\/ArachnoMLK\/Aura\/issues\/new\?title=%5BDiagnostic%5D/.test(u || '') && u.length <= 7000, u?.length + ' caractères');
  const body = new URL(u).searchParams.get('body');
  let back = null; try { back = JSON.parse(body.match(/```json\n([\s\S]*?)\n```/)[1]); } catch { }
  check('le ticket se relit (même appareil, mêmes mesures)', back?.id === r.id && !!back.mesures['son en ligne']);
  await js(`closeModal(); 1`); await sleep(400); await js(`suggestModal(); 1`); await sleep(400);
  check('suggestion vide : pas d’envoi', await js(`!document.querySelector('#sg-send').href`));
  await js(`(() => { const t = document.querySelector('#sg-t'); t.value = 'Un thème clair & doux #1'; t.oninput(); document.querySelector('[data-kind="1"]').click(); })(); 1`); await shot('suggestion');
  const su = new URL(await js(`document.querySelector('#sg-send').href`) || 'http://x/');
  check('la suggestion part avec le tag de l’appareil, son titre et son type', su.searchParams.get('title') === `[Suggestion] #${r.id} · Un thème clair & doux #1` && /Amélioration/.test(su.searchParams.get('body')), su.search.slice(0, 80));
  await js(`closeModal(); go({ v: 'settings' }); 1`); await sleep(1200);
  await js(`document.querySelector('#dg-sw').click(); 1`); await sleep(300);
  check('couper dans les Réglages efface les mesures', await js(`!diagOn() && localStorage.getItem('auraDiag') === null && !document.querySelector('#dg-sw').classList.contains('on')`));
  await js(`setPaused(true); E.pause(); 1`);
}
if (!only || only.includes('u')) {
  console.log('\n— Tous les boutons, page par page');
  // rien ne doit sortir de la copie de test : liens externes, partage, presse-papiers et confirmations sont neutralisés
  await js(`(() => { window.open = () => null; window.confirm = () => false; window.alert = () => { }; window.prompt = () => null;
    try { navigator.share = undefined; navigator.clipboard.writeText = async () => { }; } catch { }
    window.__set = JSON.stringify(S.settings); document.addEventListener('click', e => { const a = e.target.closest('a[href]'); if (a && !a.getAttribute('href').startsWith('#')) e.preventDefault(); }, true); return 1; })()`);
  const NO = /supprim|effac|quitter|déconnect|réinitial|restaur|retirer|vider|oublier|désinstall|mettre à jour|installer|redémarr|signaler|envoyer|délier|bloquer|changer de profil|nouveau profil|exporter|importer|transférer|code|pin|mot de passe|plein écran|logout|delete/i;
  const scan = scope => js(`(() => { const NO = ${NO}; const root = document.querySelector(${JSON.stringify(scope)}); if (!root) return [];
    const seen = new Set(), out = [];
    for (const el of root.querySelectorAll('button, [data-act], [data-go], [data-nav], .tile, .card, .sw, [role=button], .chip, summary, .trow')) {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height || el.disabled || el.closest('[hidden], .toast, #modal-root')) continue;
      const txt = (el.dataset.tip || el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
      if (NO.test(txt) || el.matches('[data-unlink], [data-del], [data-rm], #bk-rest, #bk-now, [id^=upd], .x, input[type=file]')) continue;
      const sig = el.tagName + '|' + el.className + '|' + (el.dataset.act || '') + '|' + (el.dataset.nav || '') + '|' + txt;
      if (seen.has(sig)) continue; seen.add(sig); out.push(sig);
    } return out.slice(0, 45); })()`);
  const tap = (scope, sig) => js(`(() => { const root = document.querySelector(${JSON.stringify(scope)}); if (!root) return 0;
    for (const el of root.querySelectorAll('button, [data-act], [data-go], [data-nav], .tile, .card, .sw, [role=button], .chip, summary, .trow')) {
      const txt = (el.dataset.tip || el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
      if (el.tagName + '|' + el.className + '|' + (el.dataset.act || '') + '|' + (el.dataset.nav || '') + '|' + txt === ${JSON.stringify(sig)}) { el.click(); return 1; } } return 0; })()`);
  const reset = async r => { await js(`document.querySelectorAll('#modal-root .backdrop').forEach(b => b.remove()); document.querySelectorAll('.ctx, .menu, .popover').forEach(m => m.remove()); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`);
    if (r) await js(`if (JSON.stringify(route) !== ${JSON.stringify(JSON.stringify(r))}) go(${JSON.stringify(r)}); 1`); };
  const crawl = async (label, r, scope = '#view', pre = '') => {
    await reset(null); if (r) { await js(`go(${JSON.stringify(r)}); 1`); await sleep(2200); if (r.v === 'search') await until(`!!document.querySelector('#view .trow, #view .card')`, 15000); } if (pre) { await js(pre + '; 1'); await sleep(900); }
    const list = await scan(scope); const e0 = ERR.length, bad = []; let n = 0;
    for (const sig of list) {
      const e = ERR.length; if (await tap(scope, sig)) n++; await sleep(450);
      if (ERR.length > e) bad.push(sig.split('|').pop() + ' → ' + ERR[ERR.length - 1].slice(0, 110));
      await reset(r); if (pre) { await js(`if (!document.querySelector(${JSON.stringify(scope)})?.offsetParent) { ${pre} } 1`); }
      await sleep(150);
    }
    check(`${label} : ${n} boutons essayés, aucune erreur`, n > 0 && !bad.length, bad.slice(0, 3).join(' ; ') || (n ? '' : 'aucun bouton trouvé'));
  };
  const tr = await js(`({ ar: TT.find(t => t.artistId)?.artistId, al: TT.find(t => t.albumId)?.albumId })`);
  await js(`if (!S.liked.length) { S.liked = TT.slice(0, 5).map(slim); save('liked'); } if (!S.playlists.length) { S.playlists = [{ id: 'pl_test', name: 'Test boutons', tracks: TT.slice(0, 4).map(slim) }]; save('playlists'); } renderSidebar?.(); 1`);
  const pages = [['Accueil', { v: 'home' }], ['Recherche', { v: 'search', q: 'stromae' }], ['Bibliothèque', { v: 'library' }], ['Titres likés', { v: 'collection', kind: 'liked' }],
    ['Playlist', { v: 'collection', kind: 'playlist', id: await js(`S.playlists[0].id`) }], ['Podcasts', { v: 'podcasts' }], ['Mes goûts', { v: 'taste' }], ['Récap', { v: 'recap' }], ['Réglages', { v: 'settings' }]];
  if (tr?.ar) pages.push(['Artiste', { v: 'artist', id: tr.ar }]);
  if (tr?.al) pages.push(['Album', { v: 'album', id: tr.al }]);
  await size(1440, 900); await sleep(800);
  for (const [l, r] of pages) await crawl(l, r);
  await js(`playList(TT.slice(0, 5), 0, 'Essai'); 1`); await until(`!E.a.paused && E.a.currentTime > .3`, 20000);
  await crawl('Barre de lecture', { v: 'home' }, '#player');
  await crawl('Lecteur en grand', null, '#np', `openNP('cover')`);
  await crawl('Menu latéral et barre du haut', { v: 'home' }, '#sidebar');
  console.log('  — format téléphone');
  await size(390, 844); await sleep(800);
  for (const [l, r] of pages.filter(p => ['Accueil', 'Bibliothèque', 'Réglages', 'Recherche'].includes(p[0]))) await crawl('Téléphone · ' + l, r);
  await crawl('Téléphone · barre d’onglets', { v: 'home' }, '#tabbar');
  await crawl('Téléphone · lecteur en grand', null, '#np', `openNP('cover')`);
  await cmd('Emulation.clearDeviceMetricsOverride'); await sleep(500);
  await js(`closeNP?.(); setPaused(true); E.pause(); Object.assign(S.settings, JSON.parse(window.__set)); save('settings'); applySettings?.(); if (OFFLINE) setManualOffline?.(false); 1`);
}
if (!only || only.includes('6')) {
  console.log('\n— En anglais : toutes les pages, aucun texte français, aucune erreur');
  const fr = Object.entries(JSON.parse(readFileSync(new URL('../outils/lang/en.json', import.meta.url), 'utf8'))).filter(([k, v]) => k !== v && !/\{\d/.test(k) && /[a-zà-ÿ]{3}/i.test(k)).map(([k]) => k), e0 = ERR.length;
  const reste = async nom => {       // textes affichés qui sont encore ceux du dictionnaire français, ou qui ont l'air français (hors titres de sons)
    const l = await js(`(() => { const FR = new Set(${JSON.stringify(fr)}), bad = new Set(); const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
      while (n = w.nextNode()) { const t = n.nodeValue.replace(/\\s+/g, ' ').trim(), p = n.parentElement; if (!t || !p || /SCRIPT|STYLE/.test(p.tagName) || p.closest('.trow, .card, .tile, .mini-row, .top-card, .lyr, #np-title, #np-artist, #pb-title, #pb-artist, .toast, [data-lang], .set-row:has([data-lang])')) continue;
        if (FR.has(t.replace(/^[\\s·•—–…:(]+|[\\s·•—–:()]+$/g, '')) || /\\b(ton|tes|une|les|des|sont|pour|avec|dans|cet|cette|vous|aucun|aucune)\\b/i.test(t)) bad.add(t.slice(0, 90)); }
      for (const e of document.querySelectorAll('[title],[placeholder],[aria-label],[data-tip]')) for (const a of ['title', 'placeholder', 'aria-label', 'data-tip']) { const t = e.getAttribute(a); if (t && FR.has(t)) bad.add(a + '=' + t); }
      return [...bad]; })()`);
    check(`${nom} : tout est en anglais`, !l?.length, (l || []).slice(0, 12).join(' | ')); await shot('en-' + nom);
  };
  await js(`document.cookie = 'aura_lang=en; path=/'; 1`); await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(5000);
  check('la page anglaise est servie', await js(`document.documentElement.lang === 'en' && LANG === 'en' && typeof go === 'function'`));
  await js(`window.TT = null; fetch('/api/search?q=daft+punk').then(r => r.json()).then(a => TT = a); 1`); await until(`TT?.length > 5`, 20000);
  for (const [nom, r] of Object.entries({ accueil: { v: 'home' }, bibliotheque: { v: 'library' }, likes: { v: 'collection', kind: 'liked' }, historique: { v: 'collection', kind: 'recents' }, recherche: { v: 'search' }, resultats: { v: 'search', q: 'daft punk' }, podcasts: { v: 'podcasts' }, reglages: { v: 'settings' }, succes: { v: 'awards' }, gouts: { v: 'taste' }, jam: { v: 'jam' } })) { await js(`go(${JSON.stringify(r)}); 1`); await sleep(nom === 'accueil' || nom === 'resultats' ? 5000 : 1800); await reste(nom); }
  await js(`playList(TT, 0, 'Test'); 1`); await until(`!E.a.paused && E.a.currentTime > 0.5`, 25000);
  for (const [nom, c] of Object.entries({ lecteur: `openNP('cover')`, paroles: `setNPMode('lyrics')`, file: `closeNP(); document.body.classList.add('rp-open'); setRPTab('queue')`, nouveautes: `newsOpen(0, { all: true })`, synchronisations: `closeModal(); syLogOpen()`, jeux: `closeModal(); gamesModal()`, listenbrainz: `closeModal(); lbModal()` })) { await js(`${c}; 1`); await sleep(1500); await reste(nom); }
  await js(`closeModal?.(); closeNP?.(); toast('mise à jour déjà en cours'); 1`); await sleep(200);
  check('un message du serveur est traduit', await js(`/update already in progress/.test(document.querySelector('#toasts').textContent)`));
  check('les titres de récompense restent gardés en français', await js(`S.stats.u = { time: 3 }; myTitles().includes('Mélomane') && tr('Mélomane') === 'Music lover'`));
  check('aucune erreur en anglais', ERR.length === e0, ERR.slice(e0).join(' | ').slice(0, 300));
  await js(`document.cookie = 'aura_lang=fr; path=/'; 1`); await cmd('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(4000);
  check('retour au français', await js(`LANG === 'fr' && /Accueil/.test(document.body.textContent)`));
}
if (!only || only.includes('0')) {
  console.log('\n— Tes propres fichiers : sons et vidéos');
  await js(`window.owF = async n => new File([await (await fetch('/static/essai/' + encodeURIComponent(n))).blob()], n);
    window.owDo = async (l, pl) => { ownReview(await Promise.all(l.map(owF))); for (let i = 0; i < 200 && document.querySelector('#own-go')?.disabled !== false; i++) await new Promise(r => setTimeout(r, 100)); if (pl) document.querySelector('#own-pl').value = pl; window.owSeen = [...document.querySelectorAll('.own-it')].map(d => [...d.querySelectorAll('input')].map(i => i.value).concat(!!d.querySelector('img'))); };
    window.owGo = async () => { document.querySelector('#own-go').click(); await new Promise(r => setTimeout(r, 100)); for (let i = 0; i < 400 && OW; i++) await new Promise(r => setTimeout(r, 100)); };
    window.owAll = () => Object.values(S.downloads).filter(isOwn);
    S.playlists.push({ id: 'pown', name: 'Perso', tracks: [], created: Date.now() }); save('playlists'); 1`);
  const e0 = ERR.length;
  await js(`owDo(['tags3.mp3', 'tags4.mp3', 'tags.flac', 'tags.m4a', 'tags.ogg', 'tags.opus', '03 - Nina X - Sans infos (Official Video).wav', 'long.wav'], 'pown')`); await shot('own-fenetre');
  const s = await js('owSeen');
  check('titre et artiste lus dans MP3 (2 versions), FLAC, M4A, OGG et Opus', s?.slice(0, 6).every(x => x[0] === 'Été à Dakar' && x[1] === 'Zoé Ñ'), JSON.stringify(s));
  check('la pochette du fichier est reprise', s?.[0][2] && s[2][2] && s[3][2]);
  check('sans infos : le nom du fichier sert de titre', s?.[6]?.[0] === 'Sans infos' && s[6][1] === 'Nina X', JSON.stringify(s?.[6]));
  await js(`(() => { const i = document.querySelectorAll('.own-it')[7].querySelectorAll('input'); i[0].value = 'Long <b>son</b>'; i[0].oninput(); return owGo(); })()`);
  const l = await js(`owAll().map(t => ({ id: t.id, t: t.title, a: t.artist, d: t.duration, al: t.album }))`);
  check('les 8 sons sont importés, dans la playlist choisie', l?.length === 8 && await js(`S.playlists.find(p => p.id === 'pown').tracks.length`) === 8, JSON.stringify(l?.map(x => x.d)));
  check('durées et album justes', l?.filter(x => x.t === 'Été à Dakar').every(x => Math.abs(x.d - 12) <= 1 && x.al === 'Mes démos') && l.some(x => x.d === 90));
  check('le gros fichier est arrivé entier', await js(`(async () => { const t = owAll().find(t => /^Long/.test(t.title)), a = await (await fetch('/api/stream/' + t.id)).arrayBuffer(), b = await (await owF('long.wav')).arrayBuffer(); return a.byteLength === b.byteLength && a.byteLength > 5e6 && new Uint8Array(a).every((x, i) => x === new Uint8Array(b, i, 1)[0] || i % 997); })()`));
  await js(`owDo(['tags3.mp3']).then(owGo)`);
  check('le même fichier n’est pas importé deux fois', await js('owAll().length') === 8);
  await js(`owDo(['Lou - Clip.mp4', 'film.mkv', 'web.webm', 'vieux.avi', 'vieux.wma', 'studio.aiff', 'muet.mp4', 'casse.mp3'])`);
  const v = await js('owSeen'); check('une image de la vidéo sert de pochette', v?.[0]?.[2] && v[2][2] && v[0][0] === 'Clip' && v[0][1] === 'Lou', JSON.stringify(v));
  await js('owGo()'); await sleep(400); await shot('own-refus');
  const bad = await js(`[...document.querySelectorAll('.own-bad li')].map(x => x.textContent)`);
  check('vidéo muette et fichier abîmé refusés, avec la raison', bad?.length === 2 && bad.some(x => /muet.mp4 : pas de son/.test(x)) && bad.some(x => /casse.mp3 : format non pris/.test(x)), JSON.stringify(bad));
  await js('closeModal(); 1');
  const kinds = await js(`Promise.all(owAll().map(async t => { const r = await fetch('/api/stream/' + t.id, { headers: { Range: 'bytes=0-99' } }); return t.title + '=' + r.status + ' ' + r.headers.get('content-type'); }))`);
  check('des vidéos, il ne reste que le son', await js('owAll().length') === 14 && !kinds.some(k => /video|octet/.test(k)) && kinds.every(k => /=206/.test(k)), kinds?.join(' · '));
  const lus = await js(`(async () => { const bad = []; for (const t of owAll()) { const a = new Audio('/api/stream/' + t.id); a.muted = true; const ok = await owWait(a, 'loadedmetadata', 6000) && a.duration > 11 && (await a.play().then(() => true, () => false)); a.currentTime = 6; if (!ok || !await owWait(a, 'seeked', 5000) || Math.abs(t.duration - a.duration) > 1.5) bad.push(t.title + ' ' + a.duration + '/' + t.duration); a.pause(); a.src = ''; } return bad; })()`);
  check('tous se lisent, avec avance rapide', lus?.length === 0, JSON.stringify(lus));
  await js(`go({ v: 'collection', kind: 'own' }); 1`); await sleep(900); await shot('own-page');
  check('la page « Mes fichiers » les montre', await js(`document.querySelectorAll('#col-rows .trow').length`) === 14 && await js(`[...document.querySelectorAll('#col-rows img')].every(i => i.naturalWidth > 0 || i.loading === 'lazy')`) && await js(`!document.querySelector('#col-rows b')?.closest('.trow')?.innerHTML.includes('<b>son</b>')`));
  await js(`document.querySelector('#hero-play').click(); 1`);
  check('la lecture démarre dans le vrai lecteur', await until(`!E.a.paused && E.a.currentTime > .5 && isOwn(P.track)`, 12000));
  check('les couleurs viennent de la pochette', !!(await js(`getColors(owAll().find(t => t.title === 'Clip')).then(c => c?.accent)`)));
  await js(`P.sugg = []; next(); 1`); check('le suivant aussi', await until(`!E.a.paused && E.a.currentTime > .3 && isOwn(P.track)`, 12000));
  check('la recherche les trouve', await js(`librarySearch('dakar').length`) >= 6);
  const g = await js(`(async () => { const r = [await fetch('/api/own/part?t=../../x&at=0', { method: 'POST', body: 'x' }), await fetch('/api/own/part?t=0123456789abcdef&at=5', { method: 'POST', body: 'x' }), await fetch('/api/cover/..%2f..%2fdata'), await fetch('/api/stream/up_00000000000000001')]; return r.map(x => x.status).join(); })()`);
  check('adresses piégées refusées', /^(400|404),409,(400|404),404$/.test(g || ''), g);
  check('un autre site ne peut rien déposer', await (async () => { const r = await fetch(`http://127.0.0.1:${PORT}/api/own/part?t=0123456789abcdef&at=0`, { method: 'POST', headers: { Origin: 'https://site-piege.com' }, body: 'x' }); return r.status; })() === 403);
  await js(`window.owT = owAll().find(t => t.title === 'Clip'); toggleLike(owT); addToPlaylist('pown', [owT]); download(owT); 1`); await sleep(400);
  check('supprimer demande confirmation', await js(`!!document.querySelector('#own-rm')`)); await js(`document.querySelector('#own-rm').click(); 1`); await sleep(900);
  check('supprimé partout : fichier, likés, playlist', await js(`!S.downloads[owT.id] && !isLiked(owT.id) && !S.playlists.find(p => p.id === 'pown').tracks.some(x => x.id === owT.id)`) && await js(`fetch('/api/stream/' + owT.id).then(r => r.status)`) === 404);
  await js(`delete S.downloads[owAll()[0].id]; ownMerge()`); check('un son arrivé du téléphone apparaît sur le PC', await js('owAll().length') === 13);
  await size(390, 844); await js(`go({ v: 'library' }); 1`); await sleep(700); await shot('own-tel');
  check('sur téléphone, le bouton tient dans l’écran', await js(`(() => { const r = document.querySelector('#lib-own')?.getBoundingClientRect(); return r && r.left >= 0 && r.right <= innerWidth; })()`));
  await cmd('Emulation.clearDeviceMetricsOverride');
  check('aucune erreur JavaScript', !ERR.slice(e0).filter(x => !/400|404|409|422/.test(x)).length, ERR.slice(e0).join(' | ').slice(0, 300));
}
console.log(`\n${ok} réussis, ${ko} échoués`);
console.log('Erreurs JavaScript pendant les tests :', ERR.length ? '\n  ' + [...new Set(ERR)].slice(0, 15).join('\n  ') : 'aucune');
await Promise.race([cmd('Browser.close'), sleep(2000)]); ch.kill(); process.exit(ko ? 1 : 0);
