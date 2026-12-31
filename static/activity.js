/* =====================================================================
   AURA — onglet « Activité » : ce qui est en train d'arriver (transferts
   de playlists, téléchargements, fichiers importés), même quand la
   fenêtre de départ est fermée.
   (Chargé avant app.js.)
   ===================================================================== */
'use strict';
const AC = { dl: new Map(), phone: null, usb: null, timer: 0, html: {} };        // dl : id -> { t, st: 'wait' | 'run' | 'done' | 'err', at }
let TRL = null;                                                // dernier transfert, gardé pour l'onglet une fois fini

function acSet(t, st) { AC.dl.delete(t.id); AC.dl.set(t.id, { t, st }); acTick(); }
function acCount() {
  const d = { wait: [], run: [], err: [], done: [] }; for (const x of AC.dl.values()) d[x.st].push(x);
  return d;
}
/** Ce qui est en cours : [fait, total]. */
function acNow() {
  const d = acCount(), l = [];
  if (TR && !TR.end) l.push([TR.done, TR.total]);
  if (OW) l.push([OW.done, OW.total]);
  if (d.wait.length || d.run.length) l.push([d.done.length + d.err.length, AC.dl.size]);
  for (const q of [AC.phone, AC.usb]) if (q && (q.active || q.pending)) l.push([q.done + q.errors, q.total]);
  return l;
}
/** Tourne seulement pendant qu'il se passe quelque chose. */
function acTick() { if (!AC.timer) AC.timer = setTimeout(acStep, 60); }
function acStep() {
  const now = acNow(), n = now.reduce((a, x) => a + x[0], 0), all = now.reduce((a, x) => a + x[1], 0), wait = !now.length && !!store.get('trjob', null);
  $$('[data-nav=activity]').forEach(b => {
    b.classList.toggle('ac-on', !!now.length || wait); let s = $('.ac-n', b);
    if (!s) { s = document.createElement('small'); s.className = 'ac-n'; b.appendChild(s); }
    const x = now.length ? `${Math.floor(n / Math.max(1, all) * 100)} %` : wait ? '!' : ''; if (s.textContent !== x) s.textContent = x;
  });
  acDraw();
  AC.timer = now.length ? setTimeout(acStep, 700) : 0;
}
const acBar = (n, all) => `<div class="tr-bar"><i style="width:${Math.min(100, n / Math.max(1, all) * 100)}%"></i></div>`;
function acPut(id, html) { const el = $('#' + id); if (!el || el._h === html) return false; el._h = html; el.innerHTML = html; return true; }
function acDraw() {
  if (route?.v !== 'activity' || !$('#ac-dl')) return;
  const T = TR || TRL, job = (!T || T.end) && store.get('trjob', null);
  $('#ac-imp').hidden = !T && !job;
  if (T) trShow();
  else if (job) {
    if (acPut('ac-tr', `<b>Transfert en pause</b><small>Il reste ${trLeft(job)} élément${trLeft(job) > 1 ? 's' : ''}. Ce qui est déjà transféré est gardé.</small><div class="tr-acts"><button class="btn solid small" id="ac-again">Reprendre</button><button class="btn ghost small" id="ac-drop">Abandonner</button></div>`)) {
      $('#ac-again').onclick = () => { $('#ac-tr')._h = ''; $('#ac-tr').innerHTML = ''; trRun(job); };
      $('#ac-drop').onclick = () => { trKeep(null); $('#ac-tr')._h = ''; $('#ac-tr').innerHTML = ''; acTick(); };
    }
  }
  $('#ac-own').hidden = !OW; if (OW) acPut('ac-own-b', `<b>${OW.done} sur ${OW.total}</b>${acBar(OW.done, OW.total)}`);
  const d = acCount(), left = d.wait.length + d.run.length, q = AC.phone, u = AC.usb;
  $('#ac-down').hidden = !AC.dl.size && !q?.total;
  acPut('ac-sum', `${AC.dl.size ? `<b>${d.done.length} sur ${AC.dl.size} téléchargé${d.done.length > 1 ? 's' : ''}</b>${acBar(d.done.length + d.err.length, AC.dl.size)}` : ''}${q?.total ? `<b>${q.done} sur ${q.total} sur ton téléphone</b>${acBar(q.done + q.errors, q.total)}<small>Ça continue même écran éteint.</small>` : ''}`);
  if (acPut('ac-acts', `${d.wait.length ? `<button class="btn small" id="ac-stop">Arrêter ce qui attend</button>` : ''}${d.err.length ? `<button class="btn small" id="ac-retry">Réessayer les échecs (${d.err.length})</button>` : ''}${q && (q.active || q.pending) ? `<button class="btn small" id="ac-pstop">Tout arrêter</button>` : ''}${!left && d.done.length ? `<button class="btn ghost small" id="ac-clear">Effacer la liste</button>` : ''}`)) {
    $('#ac-stop')?.addEventListener('click', () => { for (const [k, x] of AC.dl) if (x.st === 'wait') AC.dl.delete(k); acTick(); });
    $('#ac-retry')?.addEventListener('click', () => { const l = acCount().err.map(x => x.t); l.forEach(t => AC.dl.delete(t.id)); dlBatch(l); });
    $('#ac-pstop')?.addEventListener('click', async () => { dlPill(await api('/api/dlqueue', { method: 'DELETE' }).catch(() => null)); });
    $('#ac-clear')?.addEventListener('click', () => { for (const [k, x] of AC.dl) if (x.st === 'done') AC.dl.delete(k); acTick(); acDraw(); });
  }
  const row = x => { const p = Math.round(dlActive[x.t.id] || 0), s = { wait: 'En attente', run: p ? `${p} %` : 'Préparation…', err: 'Échec', done: 'Téléchargé' }[x.st]; return `<div class="ac-it ${x.st}">${sqCover(x.t.thumb)}<div><b>${esc(x.t.title)}</b><small>${esc(x.t.artist || '')}</small>${x.st === 'run' ? acBar(p, 100) : ''}</div><span>${s}</span></div>`; };
  const more = d.wait.length > 60 ? `<small class="ac-more">Et ${d.wait.length - 60} autres en attente</small>` : '';
  acPut('ac-dl', [...d.run, ...d.err, ...d.wait.slice(0, 60)].map(row).join('') + more + d.done.slice(-40).reverse().map(row).join(''));
  $('#ac-usb').hidden = !(u && (u.active || u.pending)); if (u) acPut('ac-usb-b', `<b>${u.done + u.errors} sur ${u.total}</b>${acBar(u.done + u.errors, u.total)}<small>Laisse le câble branché.</small>`);
  $('#ac-none').hidden = ['ac-imp', 'ac-own', 'ac-down', 'ac-usb'].some(i => !$('#' + i).hidden);
}
function viewActivity(v) {
  v.innerHTML = `<div class="lib-tabs view-anim"><h1>Activité</h1></div><div class="ac-box">
    <section id="ac-imp" hidden><h2>Transfert de playlists</h2><div id="ac-tr" class="ac-prog"></div></section>
    <section id="ac-own" hidden><h2>Import de tes fichiers</h2><div id="ac-own-b" class="ac-prog"></div></section>
    <section id="ac-down" hidden><h2>Téléchargements</h2><div id="ac-sum" class="ac-prog"></div><div id="ac-acts" class="tr-acts"></div><div id="ac-dl"></div></section>
    <section id="ac-usb" hidden><h2>Envoi par câble</h2><div id="ac-usb-b" class="ac-prog"></div></section>
    <div id="ac-none" class="empty-state" hidden><div class="big-ic">${icon('activity')}</div><h3>Rien en ce moment</h3><p>Tes transferts et tes téléchargements s'affichent ici pendant qu'ils tournent.</p></div></div>`;
  acDraw(); acTick();
  if (STANDALONE && !dlTimer) { dlAuto = true; dlWatch(); }      // file du téléphone commencée avant l'ouverture
}
