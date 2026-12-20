/* Journal d'erreurs : chargé en premier, il garde les 60 dernières erreurs de l'interface (sur l'appareil seulement).
   Réglages > Mises à jour > « Signaler un problème » en fait un rapport à copier ou envoyer. */
const ERRLOG_KEY = 'auraErrLog';
function errList() { try { return JSON.parse(localStorage.getItem(ERRLOG_KEY)) || []; } catch { return []; } }
function logErr(where, e) {
  try {
    const m = String(e && (e.message || e.reason?.message) || e || 'erreur inconnue').slice(0, 300);
    const s = String(e && (e.stack || e.reason?.stack) || '').split('\n').slice(0, 6).join('\n').replace(/https?:\/\/[^/\s]+/g, '').slice(0, 600);
    const l = errList(), last = l[l.length - 1];
    if (last && last.m === m && last.w === where) { last.n = (last.n || 1) + 1; last.t = Date.now(); }
    else l.push({ t: Date.now(), w: where, m, s });
    localStorage.setItem(ERRLOG_KEY, JSON.stringify(l.slice(-60)));
  } catch { }
}
window.addEventListener('error', e => { if (e.message) logErr('js', e.error || { message: `${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})` }); });
window.addEventListener('unhandledrejection', e => logErr('promesse', e.reason || 'rejet sans raison'));

async function errReport() {
  const pad = n => String(n).padStart(2, '0'), d = t => { const x = new Date(t); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())} ${pad(x.getHours())}:${pad(x.getMinutes())}:${pad(x.getSeconds())}`; };
  const native = window.AuraNative;
  let srv = null; try { srv = await (await fetch('/api/errlog', { cache: 'no-store' })).json(); } catch { }
  const v = native?.versionCode ? native.versionCode() : srv?.v;
  const st = (typeof S !== 'undefined' && S.settings) || {};
  const lines = [
    `Rapport Nightloop — ${d(Date.now())}`,
    `Version : ${v ? vName(+v) : 'inconnue'} · ${native ? 'Android (appli)' : typeof IS_LAN !== 'undefined' && IS_LAN ? 'navigateur relié au PC' : 'PC'}`,
    `Appareil : ${navigator.userAgent}`,
    `Écran : ${screen.width}×${screen.height} · réseau : ${navigator.onLine ? 'en ligne' : 'hors ligne'}${navigator.connection?.effectiveType ? ' (' + navigator.connection.effectiveType + ')' : ''}`,
    `Réglages : fondu ${st.crossfade ?? '?'} s, aléatoire ${st.shuffle ? (st.smart ? 'intelligent' : 'oui') : 'non'}, radio auto ${st.autoplay ? 'oui' : 'non'}, rendu ${st.perf || 'auto'}`,
    '', '— Erreurs de l\'interface —'];
  const l = errList();
  if (!l.length) lines.push('aucune');
  for (const e of l.slice(-30)) lines.push(`[${d(e.t)}] ${e.w} : ${e.m}${e.n > 1 ? ` (×${e.n})` : ''}${e.s ? '\n   ' + e.s.replace(/\n/g, '\n   ') : ''}`);
  const jr = typeof diagOn === 'function' && diagOn() ? dgLoad().j || [] : []; if (jr.length) lines.push('', '— Journal technique —', ...jr.slice(-40).map(dgLine));
  try { const f = JSON.parse(native?.deviceInfo?.() || '{}').fermetures; if (f?.length) lines.push('', '— Dernières fermetures (vues par Android) —', ...f); } catch { }
  const crash = native?.crashLog ? native.crashLog() : '';
  if (crash) lines.push('', '— Plantages de l\'appli Android —', crash);
  if (srv?.log) lines.push('', '— Journal du serveur PC (fin) —', srv.log);
  return lines.join('\n');
}
async function openErrReport() {
  const txt = await errReport(), n = errList().length;
  const native = window.AuraNative?.shareText ? () => AuraNative.shareText(txt) : navigator.share && /Android|iPhone|iPad/.test(navigator.userAgent) ? () => navigator.share({ text: txt }).catch(() => { }) : null;
  modal(`<h2>Signaler un problème</h2>
    <p class="muted">${n ? `${n} erreur${n > 1 ? 's' : ''} notée${n > 1 ? 's' : ''} sur cet appareil.` : 'Aucune erreur notée sur cet appareil.'} Copie ce rapport et envoie-le avec une phrase sur ce qui s'est passé. Il ne contient ni ta bibliothèque ni tes identifiants.</p>
    <textarea class="err-rep" readonly aria-label="Rapport">${esc(txt)}</textarea>
    <div class="row">${native ? `<button class="btn solid" id="er-send">${icon('share')}Envoyer…</button>` : ''}<button class="btn ${native ? '' : 'solid'}" id="er-copy">Copier</button><button class="btn ghost" id="er-clear">Vider le journal</button><button class="btn ghost" data-close>Fermer</button></div>`, m => {
    $('#er-copy', m).onclick = async () => toast(await copyText(txt) ? 'Rapport copié ✓' : 'Copie impossible', 'check');
    $('#er-send', m)?.addEventListener('click', () => { native(); closeModal(); });
    $('#er-clear', m).onclick = () => { localStorage.removeItem(ERRLOG_KEY); window.AuraNative?.crashClear?.(); closeModal(); toast('Journal vidé', 'check'); };
  });
}
