// Tests d'Aura sur le vrai téléphone (branché en USB), sur la copie d'essai « Aura Essai » (paquet com.aura.essai) :
// jamais sur l'appli et le profil du propriétaire. Lancé par tests/phone.py, qui installe la copie et règle adb.
// Parties : l lecture · m commandes (casque, écran verrouillé) · b bibliothèque · p paroles, clip, radio, pages · o téléchargement et hors ligne
//           g 4G (Wi-Fi coupé) · e écran éteint · t minuterie et DJ · v « Ok Google » · r redémarrage · u tous les boutons · f fluidité
import { execFileSync } from 'node:child_process';
const [ADB, PKG, only = ''] = [process.argv[2], process.argv[3] || 'com.aura.essai', (process.argv[4] || '').replace(/\s/g, '')];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const adb = (...a) => { try { return execFileSync(ADB, a, { encoding: 'utf8', timeout: 60000 }); } catch (e) { return String(e.stdout || '') + String(e.stderr || ''); } };
const sh = c => adb('shell', c);
let ws, id = 0, w = {}; const ERR = [];
async function connect() {
  for (let k = 0; k < 30; k++) {
    const pid = sh(`pidof ${PKG}`).trim();
    if (pid) {
      adb('forward', '--remove-all'); adb('forward', 'tcp:9334', `localabstract:webview_devtools_remote_${pid}`); adb('forward', 'tcp:17533', 'tcp:17533');
      try { const t = (await (await fetch('http://127.0.0.1:9334/json')).json()).find(x => x.type === 'page' && /17533/.test(x.url)); if (t) {
        ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
        ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { w[d.id]?.(d); delete w[d.id]; } else if (d.method === 'Runtime.exceptionThrown') ERR.push(d.params.exceptionDetails.exception?.description?.split('\n').slice(0, 2).join(' ')); };
        await cmd('Runtime.enable'); return true; } } catch { }
    }
    await sleep(1000);
  }
  return false;
}
const cmd = (method, params = {}) => new Promise(r => { const k = ++id; w[k] = r; ws.send(JSON.stringify({ id: k, method, params })); setTimeout(() => { if (w[k]) { delete w[k]; r({ result: { exceptionDetails: { exception: { description: 'délai dépassé' } } } }); } }, 120000); });
const js = async e => { const r = await cmd('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) { console.log('  JS!', r.result.exceptionDetails.exception?.description?.split('\n')[0]); return undefined; } return r.result?.result?.value; };
/** l'appli a été fermée (Android, quelqu'un, plantage) : inutile de continuer, tout échouerait */
const alive = () => { if (sh(`pidof ${PKG}`).trim()) return; console.log('\nAura Essai n’est plus ouverte : tests arrêtés. Raison donnée par Android :\n' + sh(`dumpsys activity exit-info ${PKG}`).split('\n').filter(l => /reason=|description=/.test(l)).slice(0, 2).join('\n')); process.exit(3); };
const until = async (e, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await js(e)) return true; await sleep(400); } return false; };
let ok = 0, ko = 0; const check = (name, v, extra = '') => { v ? ok++ : ko++; console.log((v ? '  OK  ' : '  ÉCHEC ') + name + (extra ? '  — ' + extra : '')); if (!v) alive(); };
const media = () => { const d = sh('dumpsys media_session'); const i = d.indexOf(`package=${PKG}`); const b = i < 0 ? '' : d.slice(i, i + 1500); return { state: (b.match(/state=(\w+)\(/) || [])[1] || 'aucune', active: /active=true/.test(b) }; };
const memo = quand => console.log(`  (mémoire ${quand} : ${Math.round(+(sh(`dumpsys meminfo ${PKG}`).match(/TOTAL PSS:\s+(\d+)/) || [])[1] / 1024)} Mo)`);
const wifi = on => { sh(`svc wifi ${on ? 'enable' : 'disable'}`); };
const net = () => (sh('dumpsys connectivity').match(/Active default network: (\d+)/) || [])[1];

const launch = async () => { sh(`am start -n ${PKG}/com.aura.app.MainActivity`); await sleep(5000); if (!await connect()) { console.log('Impossible de joindre l’appli sur le téléphone'); process.exit(2); } await sleep(2500); };
adb('logcat', '-b', 'crash', '-c');
await launch();
const setup = () => js(`(() => { if (localStorage.getItem('auraDiagOk') === null) localStorage.setItem('auraDiagOk', '0'); document.querySelectorAll('#modal-root .backdrop').forEach(b => b.remove());
  window.LOG = []; const o = toast; toast = (...a) => { LOG.push('toast: ' + a[0]); return o(...a); };
  const oe = onEnded; onEnded = () => { LOG.push('fin de ' + P.track?.title); return oe(); };
  window.open = () => null; window.confirm = () => false; window.alert = () => { };
  S.settings.crossfade = 0; S.settings.smart = false; S.settings.shuffle = false; S.settings.autoplay = true; S.settings.dj = false; save('settings'); return 1; })()`);
await setup();
console.log('Appli :', await js(`(window.AuraNative?.versionCode?.() || '?') + ' · ' + (STANDALONE ? 'autonome' : 'liée') + ' · profil ' + (ME?.profile?.name || USER)`));
const TT = await js(`(async () => { const q = ['stromae papaoutai', 'angele balance ton quoi', 'daft punk around the world', 'aya nakamura djadja', 'orelsan basique'];
  const all = []; for (const x of q) { const r = await api('/api/search?q=' + encodeURIComponent(x)).catch(() => []); if (r[0]) all.push(slim(r[0])); }
  window.TT = all; return all.map(t => t.title); })()`);
const TTF = await js('TT');
check('recherche en ligne (5 recherches)', TT?.length === 5, (TT || []).join(' | '));
/** état complet de la lecture, affiché quand une fin de son se passe mal */
const etat = () => js(`JSON.stringify({ son: P.track?.title, t: E.a.currentTime, d: E.a.duration, fini: E.a.ended, pause: [P.paused, E.a.paused], pret: E.a.readyState, reseau: E.a.networkState, err: E.a.error?.message, deck: E.active, autre: [E.decks[1 - E.active].audio.currentTime, E.decks[1 - E.active].audio.paused], xf: P.xfading, rep: S.settings.repeat, dodo: sleepEndOfTrack, suite: peekNext()?.title, appareil: typeof remoteDev === 'function' && !!remoteDev(), cache: document.hidden, ctx: E.ctx.state, log: LOG.slice(-12) })`);
const playing = (ms = 25000) => until(`!P.paused && !E.a.paused && E.a.currentTime > 1`, ms);

memo('au départ');
if (!only || only.includes('l')) {
  console.log('\n— Lecture');
  const t0 = Date.now();
  await js(`playList(TT, 0, 'Essai téléphone'); 1`);
  const p = await playing();
  check('un son pas téléchargé se lance', p, `${((Date.now() - t0) / 1000).toFixed(1)} s · ${await js('P.track.title')}`);
  const a = await js('E.a.currentTime'); await sleep(3000); const b = await js('E.a.currentTime');
  check('il avance normalement', b - a > 2.4, `${(b - a).toFixed(1)} s en 3 s`);
  const m = media();
  check('la notification / l’écran verrouillé montrent la lecture', m.state === 'PLAYING', m.state);
  await js(`seekAbs(60); 1`); await sleep(1500);
  check('avancer dans le son (seek)', await js(`E.a.currentTime > 59 && E.a.currentTime < 65 && !E.a.paused`), await js('E.a.currentTime.toFixed(1)'));
  await js(`next(); 1`); check('son suivant', await until(`P.track.id === TT[1].id && !E.a.paused && E.a.currentTime > .5`, 25000), await js('P.track.title'));
  await js(`prev(); 1`); check('son précédent', await until(`P.track.id === TT[0].id && !E.a.paused && E.a.currentTime > .5`, 25000), await js('P.track.title'));
  await js(`togglePlay(); 1`); await sleep(1200);
  check('pause', await js(`P.paused && E.a.paused`)); check('notification en pause', media().state === 'PAUSED', media().state);
  await js(`togglePlay(); 1`); check('reprise', await playing(10000));
  const q = await js(`(async () => { const r = await (await fetch('/api/playable/' + P.track.id)).json(); return r.q ? r.q.codec + ' ' + (qKbps(r.q, P.track) || '') + ' kbps (' + r.q.src + ')' : JSON.stringify(r); })()`);
  check('qualité du son connue (format et débit)', /(aac|opus|mp3) \d+ kbps/.test(q || ''), q);
}
if (!only || only.includes('m')) {
  console.log('\n— Commandes du casque et de l’écran verrouillé');
  if (await js('P.paused')) { await js('togglePlay(); 1'); await playing(); }
  sh('input keyevent KEYCODE_MEDIA_PAUSE'); check('touche pause du casque', await until(`P.paused && E.a.paused`, 5000));
  sh('input keyevent KEYCODE_MEDIA_PLAY'); check('touche lecture du casque', await until(`!P.paused && !E.a.paused`, 8000));
  const before = await js('P.track.id');
  sh('input keyevent KEYCODE_MEDIA_NEXT'); check('touche suivant du casque', await until(`P.track.id !== ${JSON.stringify(before)} && !E.a.paused && E.a.currentTime > .3`, 25000), await js('P.track.title'));
  sh('input keyevent KEYCODE_MEDIA_PLAY_PAUSE'); check('touche lecture/pause du casque', await until(`P.paused`, 5000));
  sh('input keyevent KEYCODE_MEDIA_PLAY_PAUSE'); await until(`!P.paused`, 5000);
  sh('cmd media_session dispatch pause'); check('pause depuis l’écran verrouillé (session média)', await until(`P.paused`, 5000));
  sh('cmd media_session dispatch play'); check('lecture depuis l’écran verrouillé', await until(`!P.paused && !E.a.paused`, 8000));
}
if (!only || only.includes('b')) {
  console.log('\n— Bibliothèque');
  await js(`toggleLike(TT[2]); 1`); check('aimer un son', await js(`isLiked(TT[2].id) && S.liked[0].id === TT[2].id`));
  await js(`toggleLike(TT[2]); 1`); check('ne plus l’aimer', await js(`!isLiked(TT[2].id)`));
  await js(`window.__pl = createPlaylist('Essai téléphone'); addToPlaylist(__pl.id, TT.slice(0, 3)); 1`);
  check('créer une playlist et y ajouter 3 sons', await js(`S.playlists.find(p => p.id === __pl.id)?.tracks.length === 3`));
  await js(`go({ v: 'collection', kind: 'playlist', id: __pl.id }); 1`); check('la page de la playlist s’ouvre', await until(`document.querySelectorAll('#view .trow').length === 3`, 8000));
  await js(`addToQueue(TT[4], true); 1`); await js(`next(); 1`);
  check('« lire ensuite » joue le son choisi', await until(`P.track.id === TT[4].id && !E.a.paused && E.a.currentTime > .3`, 25000), await js('P.track.title'));
  await js(`go({ v: 'search', q: 'jul' }); 1`); check('page de recherche', await until(`document.querySelectorAll('#view .trow, #view .card').length > 3`, 15000));
  await js(`go({ v: 'library' }); 1`); check('page Bibliothèque', await until(`!!document.querySelector('#view .lib-item, #view .tile, #view .row, #view .card')`, 8000));
}
if (!only || only.includes('p')) {
  console.log('\n— Paroles, clip, radio, pages');
  await js(`playList(TT, 0, 'Essai téléphone'); 1`); await playing();
  await js(`openNP('lyrics'); 1`);
  check('les paroles se chargent', await until(`['ok', 'synced', 'plain'].includes(L.state) || document.querySelectorAll('.lyrics .ly-line, .lyrics p').length > 5`, 20000), await js('L.state'));
  await js(`openNP('cover'); closeNP(); 1`);
  await js(`startRadio(TT[3]); 1`);
  check('radio : une file de sons se remplit', await until(`P.list.length >= 8 && !E.a.paused`, 40000), await js(`P.list.length + ' sons'`));
  const ar = await js(`TT.find(t => t.artistId)?.artistId`), al = await js(`TT.find(t => t.albumId)?.albumId`);
  if (ar) { await js(`go({ v: 'artist', id: ${JSON.stringify(ar)} }); 1`); check('page artiste', await until(`document.querySelectorAll('#view .trow').length >= 3`, 20000)); }
  if (al) { await js(`go({ v: 'album', id: ${JSON.stringify(al)} }); 1`); check('page album', await until(`document.querySelectorAll('#view .trow').length >= 1`, 20000)); }
  await js(`go({ v: 'podcasts' }); 1`); check('page Podcasts', await until(`document.querySelectorAll('#view .card, #view .tile, #view .pod').length > 2`, 20000));
  const ep = await js(`(async () => { const r = await api('/api/music/search_podcasts?q=' + encodeURIComponent('france inter')).catch(() => null) || await api('/api/podcasts/search?q=france%20inter').catch(() => null); return JSON.stringify(r)?.slice(0, 120); })()`);
  console.log('  (podcast)', ep);
  await js(`go({ v: 'home' }); 1`); check('page d’accueil', await until(`document.querySelectorAll('#view .tile').length >= 4`, 10000));
  await js(`go({ v: 'settings' }); 1`); check('page Réglages', await until(`!!document.querySelector('#off-sw')`, 8000));
}
if (!only || only.includes('o')) {
  console.log('\n— Téléchargement et hors ligne');
  const dl = await js(`(async () => { const t = TT[1]; if (!S.downloads[t.id]) download(t); for (let i = 0; i < 90 && !S.downloads[t.id]; i++) await sleep(1000); return !!S.downloads[t.id]; })()`);
  check('télécharger un son', dl); await sleep(3500);      // l'index des téléchargements est relu toutes les 3 s
  const fsz = await js(`(async () => (await (await fetch('/api/playable/' + TT[1].id)).json()).q)()`);
  check('il est lu depuis le téléphone', fsz?.src === 'download', JSON.stringify(fsz));
  // téléchargé pendant qu'il joue : il doit aller au bout et passer au suivant (avant la 1.49, la fin se bloquait)
  await js(`window.__D = []; (async () => { for (const x of ['vianney pas la', 'indila tourner dans le vide']) __D.push(slim((await api('/api/search?q=' + encodeURIComponent(x)))[0])); })()`);
  await js(`LOG.length = 0; playList([__D[0], __D[1]], 0, 'Essai'); 1`); await playing(); await until(`isFinite(E.a.duration)`, 10000);
  const dd = await js(`(async () => { await download(P.track); await sleep(3500); seekAbs(E.a.duration - 8); return !!S.downloads[__D[0].id]; })()`);
  check('téléchargé pendant la lecture : il va au bout, puis le suivant', dd && await until(`P.track.id === __D[1].id && E.a.currentTime > .5 && !E.a.paused`, 25000), await js(`LOG.filter(x => /faible|disponible|fin de/.test(x)).join(' | ')`));
  await js(`setManualOffline(true); 1`); await sleep(800);
  check('mode hors ligne choisi', await js(`OFFLINE && S.settings.offline`));
  await js(`playList([TT[0], TT[1]], 0, 'Essai'); 1`);
  check('hors ligne : le son non téléchargé est passé, le téléchargé est lu', await until(`P.track.id === TT[1].id && !E.a.paused && E.a.currentTime > .5`, 15000), await js('P.track.title'));
  await js(`setManualOffline(false); 1`); check('retour en ligne', await until(`!OFFLINE`, 15000));
}
if (!only || only.includes('g')) {
  console.log('\n— 4G (Wi-Fi coupé)');
  wifi(false); await sleep(12000);
  check('le téléphone est passé en 4G', /CELLULAR|MOBILE/.test(sh('dumpsys connectivity | grep -A1 "Active default"') + sh(`dumpsys connectivity | grep "NetworkAgentInfo.*network{${net()}}"`)), 'réseau ' + net());
  const jul = await js(`(async () => { const r = await api('/api/search?q=' + encodeURIComponent('jul tchikita')); return r.filter(t => !S.downloads[t.id]).slice(0, 2).map(slim); })()`);
  await js(`LOG = []; P._filt = 0; S.wifiLater = []; window.__J = ${JSON.stringify(jul)}; playList([...__J, TT[0], TT[1]], 0, 'Essai 4G'); 1`);
  check('4G : les sons filtrés sont passés et un son lisible joue', await until(`[TT[0].id, TT[1].id].includes(P.track.id) && !E.a.paused && E.a.currentTime > 1`, 40000), await js(`P.track.title + ' — ' + LOG.filter(x => /toast/.test(x)).join(' | ')`));
  if (![TT[0].id, TT[1].id].includes(await js('P.track.id'))) console.log('  état :', await etat());
  check('4G : ils attendent le Wi-Fi', await js(`__J.every(t => S.wifiLater.some(x => x.id === t.id) || S.downloads[t.id])`), await js(`S.wifiLater.map(t => t.title).join(', ')`));
  await js(`playList([TT[3]], 0, 'Essai 4G'); 1`); check('4G : un son non filtré se lance', await playing(30000), await js('P.track.title'));
  wifi(true); await sleep(15000);
  await js(`netCheck.wl = 0; netCheck(); 1`);
  check('retour en Wi-Fi : les sons filtrés se téléchargent', await until(`__J.every(t => S.downloads[t.id])`, 90000), await js(`__J.map(t => t.title + (S.downloads[t.id] ? ' ✓' : ' …')).join(', ')`));
}
if (!only || only.includes('d')) {
  console.log('\n— Aider Aura : diagnostic du téléphone');
  await js(`document.querySelectorAll('#modal-root .backdrop').forEach(b => b.remove()); diagAsk(); 1`); await sleep(700);
  check('la demande tient dans l’écran', await js(`(() => { const m = document.querySelector('.modal').getBoundingClientRect(), a = document.querySelector('#dg-what').getBoundingClientRect(); return !!document.querySelector('#dg-no') && m.left >= 0 && m.right <= innerWidth && a.bottom <= innerHeight; })()`));
  await js(`document.querySelector('#dg-yes').click(); go({ v: 'library' }); 1`); await sleep(1500);
  const r = await js('dgReport()'), a = r?.appareil || {};
  check('modèle, système, processeur, carte graphique, mémoire et sorties lus', !!(a.modele && /Android/.test(a.os) && a.puce && a.gpu && a.ram_go && a.hz && a.sorties?.includes('haut-parleur')), JSON.stringify(a));
  check('les mesures tournent', !!r?.mesures['page library'], JSON.stringify(r?.mesures));
  await js(`diagSet(false); go({ v: 'home' }); 1`); await sleep(800);
}
if (!only || only.includes('1')) {
  console.log('\n— ListenBrainz (sans compte : on vérifie seulement que le téléphone joint le service)');
  await js(`document.querySelectorAll('#modal-root .backdrop').forEach(b => b.remove()); lbModal(); 1`); await sleep(700);
  await js(`document.querySelector('#lb-tok').value = '00000000-0000-4000-8000-000000000000'; document.querySelector('#lb-ok').click(); 1`);
  check('le service répond et refuse un faux code', await until(`/refusé/.test(document.querySelector('.lb-err')?.textContent || '')`, 25000), await js(`document.querySelector('.lb-err')?.textContent`));
  await js(`document.querySelectorAll('#modal-root .backdrop').forEach(b => b.remove()); 1`);
}
if (!only || only.includes('t')) {
  console.log('\n— Minuterie et DJ');
  await js(`playList(TT, 0, 'Essai'); 1`); await playing(); await until(`isFinite(E.a.duration)`, 10000);
  await js(`setSleep('end'); seekAbs(E.a.duration - 5); 1`);
  { const v = await until(`P.paused`, 20000); check('minuterie « fin du titre » : la lecture s’arrête', v, v ? '' : await etat()); }
  await js(`setSleep('off'); S.settings.dj = true; save('settings'); playList(TT, 2, 'Essai'); 1`); await playing();
  await js(`DJ.n = 0; djOnTrack(P.track, { first: true }); 1`); await sleep(9000);
  check('DJ : la voix ne met pas la musique en pause', await js(`!P.paused && !E.a.paused`), await js(`'pause=' + P.paused + ' audio=' + !E.a.paused`));
  await js(`S.settings.dj = false; save('settings'); djStop(); 1`);
}
if (!only || only.includes('v')) {
  console.log('\n— « Ok Google, mets … sur Aura »');
  sh(`am start -a android.media.action.MEDIA_PLAY_FROM_SEARCH --es query "orelsan basique" -n ${PKG}/com.aura.app.MainActivity`);
  check('une recherche vocale lance le son', await until(`/basique/i.test(P.track?.title || '') && !E.a.paused`, 30000), await js(`P.track?.title`));
}
if (!only || only.includes('c')) {
  console.log('\n— Appareils (Chromecast)');
  const d = await js(`(async () => { const r = await fetch('/api/tv/scan').then(r => r.status).catch(e => String(e)); await sleep(4000); return r; })()`);
  check('la recherche d’appareils répond', d === 200 || d === 204, String(d));
}
if (!only || only.includes('r')) {
  console.log('\n— Redémarrage de l’appli');
  await js(`playList(TT, 3, 'Essai'); 1`); await playing(); await js(`seekAbs(40); togglePlay(); persistSession?.(); 1`); await sleep(1500);
  const keep = await js(`({ t: P.track.id, n: S.playlists.length })`);
  sh(`am force-stop ${PKG}`); await sleep(1500); await launch(); await setup(); await js(`window.TT = ${JSON.stringify(TTF)}; 1`);
  check('après redémarrage : le son en cours est retrouvé', await until(`P.track?.id === ${JSON.stringify(keep?.t)}`, 10000), await js('P.track?.title'));
  check('après redémarrage : les playlists sont gardées', await js(`S.playlists.length === ${keep?.n}`));
  await js(`togglePlay(); 1`); check('après redémarrage : la lecture reprend', await playing());
}
if (!only || only.includes('u')) {
  console.log('\n— Tous les boutons, sur le téléphone');
  await js(`window.TT = window.TT || []; 1`);
  memo('avant le robot');
  const NO = /supprim|effac|quitter|déconnect|réinitial|restaur|retirer|vider|oublier|désinstall|mettre à jour|installer|redémarr|signaler|envoyer|délier|bloquer|changer de profil|nouveau profil|exporter|importer|transférer|code|pin|mot de passe|relier|lier|logout|delete/i;
  const SEL = 'button, [data-act], [data-go], [data-nav], .tile, .card, .sw, [role=button], .chip, summary, .trow';
  const scan = scope => js(`(() => { const NO = ${NO}; const root = document.querySelector(${JSON.stringify(scope)}); if (!root) return [];
    const seen = new Set(), out = [];
    for (const el of root.querySelectorAll(${JSON.stringify(SEL)})) {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height || el.disabled || el.closest('[hidden], .toast, #modal-root')) continue;
      const txt = (el.dataset.tip || el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
      if (NO.test(txt) || el.matches('[data-unlink], [data-del], [data-rm], #bk-rest, #bk-now, [id^=upd], .x, input[type=file]')) continue;
      const sig = el.tagName + '|' + el.className + '|' + (el.dataset.act || '') + '|' + (el.dataset.nav || '') + '|' + txt;
      if (seen.has(sig)) continue; seen.add(sig); out.push(sig);
    } return out.slice(0, 40); })()`);
  const tap = (scope, sig) => js(`(() => { const root = document.querySelector(${JSON.stringify(scope)}); if (!root) return 0;
    for (const el of root.querySelectorAll(${JSON.stringify(SEL)})) { const txt = (el.dataset.tip || el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
      if (el.tagName + '|' + el.className + '|' + (el.dataset.act || '') + '|' + (el.dataset.nav || '') + '|' + txt === ${JSON.stringify(sig)}) { el.click(); return 1; } } return 0; })()`);
  const reset = async r => { await js(`document.querySelectorAll('#modal-root .backdrop').forEach(b => b.remove()); document.querySelectorAll('.ctx, .menu, .popover').forEach(m => m.remove()); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`);
    if (r) await js(`if (JSON.stringify(route) !== ${JSON.stringify(JSON.stringify(r))}) go(${JSON.stringify(r)}); 1`); };
  const crawl = async (label, r, scope = '#view', pre = '') => {
    await reset(null); if (r) { await js(`go(${JSON.stringify(r)}); 1`); await sleep(2500); if (r.v === 'search') await until(`!!document.querySelector('#view .trow')`, 15000); } if (pre) { await js(pre + '; 1'); await sleep(1000); }
    const list = await scan(scope) || []; const bad = []; let n = 0;
    for (const sig of list) {
      const e = ERR.length; if (await tap(scope, sig)) n++; await sleep(500);
      if (ERR.length > e) bad.push(sig.split('|').pop() + ' → ' + ERR[ERR.length - 1].slice(0, 110));
      await reset(r); if (pre) await js(`if (!document.querySelector(${JSON.stringify(scope)})?.offsetParent) { ${pre} } 1`);
      await sleep(150);
    }
    check(`${label} : ${n} boutons essayés, aucune erreur`, n > 0 && !bad.length, bad.slice(0, 3).join(' ; ') || (n ? '' : 'aucun bouton trouvé'));
  };
  await js(`window.__set = JSON.stringify(S.settings); document.addEventListener('click', e => { const a = e.target.closest('a[href]'); if (a && !a.getAttribute('href').startsWith('#')) e.preventDefault(); }, true); 1`);
  const pl = await js(`S.playlists[0]?.id`);
  for (const [l, r] of [['Accueil', { v: 'home' }], ['Recherche', { v: 'search', q: 'angele' }], ['Bibliothèque', { v: 'library' }], ['Titres likés', { v: 'collection', kind: 'liked' }],
    ...(pl ? [['Playlist', { v: 'collection', kind: 'playlist', id: pl }]] : []), ['Podcasts', { v: 'podcasts' }], ['Mes goûts', { v: 'taste' }], ['Réglages', { v: 'settings' }]]) await crawl(l, r);
  await js(`if (P.paused) togglePlay(); 1`); await sleep(2000);
  await crawl('Barre d’onglets', { v: 'home' }, '#tabbar');
  await crawl('Mini-lecteur', { v: 'home' }, '#player');
  await crawl('Lecteur en grand', null, '#np', `openNP('cover')`);
  await js(`closeNP?.(); Object.assign(S.settings, JSON.parse(window.__set)); save('settings'); applySettings?.(); if (OFFLINE) setManualOffline?.(false); 1`);
}
if (!only || only.includes('f')) {
  console.log('\n— Fluidité et mémoire');
  await js(`go({ v: 'home' }); 1`); await sleep(2000);
  sh(`dumpsys gfxinfo ${PKG} reset`);
  for (let i = 0; i < 6; i++) { sh('input swipe 540 1700 540 600 250'); await sleep(500); sh('input swipe 540 600 540 1700 250'); await sleep(500); }
  const g = sh(`dumpsys gfxinfo ${PKG}`);
  const tot = +(g.match(/Total frames rendered: (\d+)/) || [])[1], jank = (g.match(/Janky frames: \d+ \(([\d.]+)%\)/) || [])[1], p90 = (g.match(/90th percentile: (\d+)ms/) || [])[1];
  check('défilement de l’accueil fluide', tot > 30 && +jank < 30, `${tot} images, ${jank} % saccadées, 90 % en moins de ${p90} ms`);
  const mem = (sh(`dumpsys meminfo ${PKG}`).match(/TOTAL PSS:\s+(\d+)/) || sh(`dumpsys meminfo ${PKG}`).match(/TOTAL\s+(\d+)/) || [])[1];
  check('mémoire raisonnable (< 600 Mo)', mem && +mem < 600 * 1024, `${Math.round(mem / 1024)} Mo`);
}
if (!only || only.includes('k')) {
  console.log('\n— Aura derrière d’autres applis (mémoire pleine)');
  const pid0 = sh(`pidof ${PKG}`).trim(), all = sh('pm list packages');
  const lu = () => { const d = sh('dumpsys media_session'), i = d.indexOf(`package=${PKG}`), b = i < 0 ? '' : d.slice(i, i + 2500); const m = b.match(/state=(\w+)\(\d\), position=(\d+)/) || []; return { etat: m[1] || 'aucun', pos: +(m[2] || 0) / 1000, titre: (b.match(/description=([^\n]*)/) || [])[1] || '' }; };
  const page = () => +sh(`logcat -d -s Aura:I | grep -c "secours : page"`).trim();
  const retour = async () => { sh(`am start -n ${PKG}/com.aura.app.MainActivity`); await sleep(5000); const c = await connect(); await sleep(2500); await setup(); await js(`window.TT = ${JSON.stringify(TTF)}; 1`); return c; };
  adb('logcat', '-c');
  await js(`S.settings.repeat = 'off'; save('settings'); playList(TT, 0, 'Essai'); 1`); await playing(); await js(`seekAbs(60); 1`); await sleep(2500);
  sh('input keyevent KEYCODE_HOME'); await sleep(1500);
  cmd('Page.enable'); cmd('Page.crash'); await sleep(7000);
  const a1 = lu(); check('page fermée : la musique continue au même endroit', page() >= 1 && a1.etat === 'PLAYING' && a1.pos > 58 && a1.pos < 90, JSON.stringify(a1));
  sh('input keyevent KEYCODE_MEDIA_PAUSE'); await sleep(1500); const a2 = lu(); sh('input keyevent KEYCODE_MEDIA_PLAY'); await sleep(2000); const a3 = lu();
  check('page fermée : pause et lecture au casque', a2.etat === 'PAUSED' && a3.etat === 'PLAYING', a2.etat + ' puis ' + a3.etat);
  sh('input keyevent KEYCODE_MEDIA_NEXT'); await sleep(6000); const a4 = lu();
  check('page fermée : son suivant', a4.etat === 'PLAYING' && a4.titre.includes(TTF[1].title) && a4.pos < 15, JSON.stringify(a4));
  check('la page revient', await retour());
  check('au retour : bon son, bon moment, sans coupure', await until(`P.track?.id === TT[1].id && !E.a.paused && E.a.currentTime > 5`, 12000), await js(`P.track?.title + ' à ' + E.a.currentTime.toFixed(0) + ' s, rang ' + P.pos`));
  check('au retour : la file est au bon rang', await js(`P.pos === 1 && P.list.length === 5`)); await sleep(1500); const a5 = lu(); check('la notification suit de nouveau la page', a5.etat === 'PLAYING' && Math.abs(a5.pos - await js('E.a.currentTime')) < 8, JSON.stringify(a5));
  // et pour de vrai : des applis lourdes, musique en cours
  const apps = ['com.android.chrome', 'com.google.android.youtube', 'com.sec.android.gallery3d', 'com.google.android.apps.maps', 'com.sec.android.app.camera', 'com.android.vending', 'com.google.android.gm', 'com.samsung.android.calendar'].filter(a => all.includes('package:' + a));
  let mort = '', muet = []; adb('logcat', '-c'); sh('input keyevent KEYCODE_HOME');
  for (const a of apps) { sh(`am start -n $(cmd package resolve-activity --brief -c android.intent.category.LAUNCHER ${a} | tail -1)`); await sleep(7000); if (sh(`pidof ${PKG}`).trim() !== pid0) { mort = a; break; } if (lu().etat !== 'PLAYING') muet.push(a.split('.').pop()); }
  sh('input keyevent KEYCODE_HOME'); for (const a of apps) sh(`am kill ${a}`);
  console.log(`  (page fermée par Android pendant ce test : ${page()} fois)`);
  check(`${apps.length} applis lourdes ouvertes : Aura reste en vie`, !mort, mort && 'fermée après ' + mort); check('… et la musique ne s’arrête pas', !muet.length, muet.join(', '));
  if (!mort) { const b = lu(); await retour(); check('au retour : la musique joue toujours', await until(`!E.a.paused && E.a.currentTime > 1`, 12000), b.titre + ' → ' + await js('P.track?.title')); }
}
// en dernier : l'écran éteint peut verrouiller le téléphone, et Android bride alors l'appli
if (!only || only.includes('e')) {
  console.log('\n— Écran éteint (lecture en arrière-plan)');
  await js(`setSleep('off'); Object.assign(S.settings, { crossfade: 0, smart: false, shuffle: false, repeat: 'off', dj: false }); save('settings'); playList(TT, 0, 'Essai'); 1`); await playing();      // le robot des boutons a pu tout changer
  await until(`isFinite(E.a.duration)`, 10000);
  await js(`seekAbs(E.a.duration - 8); 1`); await sleep(500);
  sh('input keyevent KEYCODE_SLEEP'); await sleep(30000);
  check('écran éteint : le son suivant s’enchaîne tout seul', await js(`P.track.id === TT[1].id && !E.a.paused && E.a.currentTime > 3`), await js(`P.track.title + ' à ' + E.a.currentTime.toFixed(0) + ' s'`));
  if (!await js(`P.track.id === TT[1].id`)) console.log('  état :', await etat());
  sh('input keyevent KEYCODE_MEDIA_NEXT'); await sleep(6000);
  check('écran éteint : touche suivant du casque', await js(`P.track.id === TT[2].id && !E.a.paused`), await js('P.track.title'));
  sh('input keyevent KEYCODE_WAKEUP'); await sleep(1500);
}
await js(`setPaused(true); E.pause(); 1`);
const crash = adb('logcat', '-d', '-b', 'crash');
check('aucun plantage Android pendant les tests', !crash.includes(PKG), crash.includes(PKG) ? crash.split('\n').filter(l => /FATAL|Exception/.test(l)).slice(0, 3).join(' | ') : '');
console.log(`\n${ok} réussis, ${ko} échoués`);
console.log('Erreurs JavaScript pendant les tests :', ERR.length ? '\n  ' + [...new Set(ERR)].slice(0, 15).join('\n  ') : 'aucune');
ws.close(); process.exit(ko ? 1 : 0);
