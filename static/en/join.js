/* =====================================================================
   AURA — rejoindre la Jam de quelqu'un d'autre depuis l'appli, en gardant
   son compte (niveau, succès, statistiques). (Chargé avant app.js.)
   L'interface reste celle de cet appareil : seules les données de la Jam
   viennent de l'autre Nightloop, et elles sont nettoyées avant d'être affichées.
   ===================================================================== */
'use strict';
let JR = null;                                             // Jam rejointe : { base, key, name }
let jrEv = null, jrLost = 0;
const jamGuest = () => GUEST || !!JR;                      // invité : dans le navigateur, ou dans l'appli avec son compte
const JID = () => JR ? 'j' + DEV.id : DEV.id;              // identifiant dans la Jam
const jamUrl = (p = '') => (JR ? JR.base : '') + '/api/jam' + (p && '/' + p) + (JR ? `?jk=${JR.key}` : '');
const jamProfile = () => JR ? { name: USER || "A friend", emoji: ME?.profile?.emoji || '🎧', card: myCard() } : { name: store.get('jamName', ''), emoji: store.get('jamEmoji', '🎧') };
const jamGet = () => fetch(jamUrl()).then(r => { if (!r.ok) throw r; return r.json(); }).then(j => JR ? jamClean(j) : j);
const jamLeaveBtn = (cls, txt) => GUEST ? `<a class="btn ${cls}" href="/jam/leave">${txt}</a>` : `<button class="btn ${cls}" data-jleave>${txt}</button>`;
const JAM_LINK = /(?:^|\/\/|\s)((?:10|127|192\.168|172\.(?:1[6-9]|2\d|3[01])|100)(?:\.\d{1,3}){2,3}:\d{2,5})\/(?:jam\/)?([A-Z0-9]{6})\b/i;

/** Les textes viennent d'un autre appareil : aucun ne doit pouvoir devenir du HTML ici. */
function jamClean(x, d = 0) {
  if (typeof x === 'string') return x.replace(/</g, '‹').replace(/>/g, '›').replace(/"/g, '”').slice(0, 4000);
  if (!x || typeof x !== 'object') return x;
  if (d > 12) return null;
  if (Array.isArray(x)) return x.slice(0, 600).map(v => jamClean(v, d + 1));
  const o = {};
  for (const k of Object.keys(x).slice(0, 900)) if (k !== '__proto__') o[jamClean(k, d)] = jamClean(x[k], d + 1);
  return o;
}

async function jamEnter(base, body = {}) {
  const r = await fetch(`${base}/api/jam/enter`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(7000) }).catch(() => null);
  if (!r) throw "Can't reach it: check that you're on the same Wi-Fi";
  const j = await r.json().catch(() => ({}));
  if (r.ok && /^[A-Z0-9]{6}$/.test(j.key)) return jamGo({ base, key: j.key, name: jamClean(String(j.name || '')) });
  if (r.status === 429) throw "Too many tries: wait a minute";
  if (j.error === 'pwd') throw { pwd: true, again: !!body.pwd };
  throw r.status === 404 || j.error === 'code' ? "This Jam is over" : "This version of Nightloop is too old: update the PC that hosts the Jam";
}
async function jamGo(jr, quiet = false) {
  if (JR) jamLeave(true);
  if (P.track && !remoteDev()) { persistSession(); if (!P.paused) { E.pause(); setPaused(true); } }
  if (!remoteDev()) clearTimeout(repT), fetch('/api/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: DEV.id, state: null }) }).catch(() => { });
  JR = jr; jrLost = 0; JAMS = null; JAM_SVG = null; JCHAT = [];
  store.set('jamAway', { ...jr, at: Date.now() });
  document.body.classList.add('jam-away');
  jamListen();
  try {
    const j = await jamPost('join', jamProfile());
    onJam(jamClean(j));
    const full = await jamGet().catch(() => null); if (full && JR) { JAMS = null; onJam(full); }
  } catch { jamLeave(true); throw "Couldn't join this Jam"; }
  if (quiet) return;
  statBump('jamJoin'); statSave();
  E.ensure();
  toast(`Welcome to ${JR.name}'s Jam 🎉`, 'users');
  jamModal();
}
function jamListen() {
  jrEv?.close();
  const ev = jrEv = new EventSource(`${JR.base}/api/events?jk=${JR.key}&device=${encodeURIComponent(JID())}&name=${encodeURIComponent(DEV.name)}&kind=guest`);
  ev.onopen = () => { jrLost = 0; if (JAMS && !jamMe()) jamPost('join', jamProfile()).then(j => onJam(jamClean(j))).catch(() => { }); };
  ev.onmessage = e => {
    if (ev !== jrEv) return;
    try { const m = JSON.parse(e.data); if (/^(jam|react)/.test(m.type) && m.type !== 'jam-link') onEvent({ ...jamClean(m), away: true }); } catch (err) { console.error(err); }
  };
  ev.onerror = () => { jrLost = jrLost || Date.now(); };
}
setInterval(() => {                                        // l'hôte a éteint son PC ou changé de réseau
  if (!JR || !jrLost) return;
  if (Date.now() - jrLost > 45000) { const n = JR.name; jamLeave(true); closeModal(); return toast(`Lost the connection with ${n}'s Jam`, 'close'); }
  if (jrEv?.readyState === 2) fetch(jamUrl()).then(r => { if (!JR) return; if (r.status === 401 || r.status === 404) { jamLeave(true); toast("The Jam is over", 'users'); } else jamListen(); }).catch(() => { });
}, 4000);

/** On quitte la Jam et on retrouve sa propre lecture, là où elle en était. */
function jamLeave(quiet = false) {
  if (!JR) return;
  jrEv?.close(); jrEv = null; jrLost = 0;
  JR = null; JAMS = null; M = null;
  store.set('jamAway', null);
  document.body.classList.remove('jam-away');
  $('#game')?.remove(); GX.state = null; GX.pick = null; GX.hidden = false;
  E.pause(); setPaused(true, { silent: true });
  P.track = null;
  onJam(null);
  try { restoreSession(); } catch { }
  if (!P.track) { $('#pl-title').textContent = "Nothing playing"; $('#pl-artist').textContent = "Play a song to get started ✨"; $('#pl-cover').innerHTML = coverHTML(null); document.title = 'Nightloop'; closeNP(); }
  updateRemoteUI(); syncModeButtons(); refreshRightPanel();
  api('/api/jam').then(j => { if (!JR && j) onJam(j); }).catch(() => { });
  connectEvents();
  if (!quiet) { closeModal(); toast("You left the Jam 👋", 'users'); }
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-jleave]')) return jamLeave();
  if (e.target.closest('[data-jjoin]')) return joinModal();
});

/* ---------- fenêtre « Rejoindre une Jam » ---------- */
async function joinModal(link) {
  if (GUEST) return;
  modal(`<h2>Join a Jam</h2><p class="jam-hint" style="text-align:left">You stay signed in to your account: your wins and awards are kept.</p>
    <div class="jam-sec-h"><b>On this network</b><button class="btn ghost sm" id="jn-re">Refresh</button></div><div id="jn-list" class="share-list"></div>
    <div class="jam-sec-h"><b>With a link or a code</b></div>
    <form class="jn-f" id="jn-f"><input type="text" id="jn-in" placeholder="Link, or 6-character code" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go"><button class="btn solid" type="submit">Join</button></form>
    ${IS_PHONE ? `<button class="btn jam-wide-btn" id="jn-qr">${icon('phone')}Scan the QR code</button>` : ''}
    <div class="row"><button class="btn ghost" data-close>Close</button></div>`, m => {
    let near = [];
    const list = $('#jn-list', m), inp = $('#jn-in', m);
    const go = (base, body, from) => jamEnter(base, body).catch(err => {
      if (err?.pwd) return joinPwd(base, from, err.again);
      toast(typeof err === 'string' ? err : "Couldn't join this Jam", 'close');
    });
    const scan = async () => {
      list.innerHTML = "<div class=\"pair-wait\"><span class=\"dot\"></span><span class=\"w\">Looking for open Jams…</span></div>";
      near = (await api('/api/jam/near').catch(() => [])) || [];
      near = jamClean(near).filter(x => x.jam && /^[\d.]+$/.test(x.host) && /^\d+$/.test(x.port));
      if (!document.body.contains(list)) return;
      list.innerHTML = near.length ? near.map((x, i) => `<button class="jn-it" data-n="${i}"><span class="jam-av sm">🎶</span><span><b>${esc(x.jam.name)}'s Jam</b><small>${+x.jam.n || 1} participant${x.jam.n > 1 ? 's' : ''}</small></span><em>${x.jam.lock ? "🔒 Private" : "Public"}</em></button>`).join('')
        : "<p class=\"jam-hint\">No open Jam on this Wi-Fi right now.</p>";
    };
    list.onclick = e => {
      const b = e.target.closest('[data-n]'); if (!b) return;
      const x = near[b.dataset.n], base = `http://${x.host}:${x.port}`;
      if (x.jam.lock) joinPwd(base, x.jam.name); else go(base, {}, x.jam.name);
    };
    $('#jn-re', m).onclick = scan;
    $('#jn-f', m).onsubmit = async e => {
      e.preventDefault(); inp.blur();
      const v = inp.value.trim(), l = v.match(JAM_LINK);
      if (l) return go(`http://${l[1]}`, { code: l[2].toUpperCase() });
      if (!/^[A-Z0-9]{6}$/i.test(v)) return toast("Paste the full link, or the 6-character code", 'close');
      if (!near.length) near = jamClean(await api('/api/jam/near').catch(() => [])) || [];
      for (const x of near) { try { return await jamEnter(`http://${x.host}:${x.port}`, { code: v.toUpperCase() }); } catch { } }
      toast("No Jam with this code on your network", 'close');
    };
    $('#jn-qr', m)?.addEventListener('click', scanQR);
    if (link) inp.value = link;
    scan();
  });
}
function joinPwd(base, name, again) {
  modal(`<h2>Jam ${name ? 'de ' + esc(name) : "private"} 🔒</h2><p class="jam-hint" style="text-align:left">${again ? "Wrong password, try again." : "Ask the person who started the Jam for the password."}</p>
    <form class="jn-f" id="jn-p"><input type="text" id="jn-pw" maxlength="30" placeholder="Password" autocomplete="off" enterkeyhint="go"><button class="btn solid" type="submit">Enter</button></form>
    <div class="row"><button class="btn ghost" data-jjoin>Back</button></div>`, m => {
    $('#jn-pw', m).focus();
    $('#jn-p', m).onsubmit = e => {
      e.preventDefault(); const pwd = $('#jn-pw', m).value.trim(); if (!pwd) return;
      jamEnter(base, { pwd }).catch(err => err?.pwd ? joinPwd(base, name, true) : toast(typeof err === 'string' ? err : "Couldn't join", 'close'));
    };
  });
}
/** Lien ouvert dans le navigateur ou QR code scanné : on demande avant de rejoindre. */
window.auraJoin = url => {
  const l = String(url).match(JAM_LINK); if (!l || GUEST) return;
  modal(`<div class="jam-intro"><div class="jam-orb">${icon('users')}</div><h2>Join this Jam?</h2><p>You'll play with your account${USER ? `, <b>${esc(USER)}</b>` : ''}. Your current music will pause.</p></div>
    <div class="row"><button class="btn ghost" data-close>No</button><button class="btn solid" id="jn-ok">Join</button></div>`, m => {
    $('#jn-ok', m).onclick = e => { e.currentTarget.disabled = true; jamEnter(`http://${l[1]}`, { code: l[2].toUpperCase() }).catch(err => { closeModal(); toast(typeof err === 'string' ? err : "Couldn't join this Jam", 'close'); }); };
  });
};

/* ---------- QR code ---------- */
async function scanQR() {
  let det = null;
  try { if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('qr_code')) det = new BarcodeDetector({ formats: ['qr_code'] }); } catch { }
  const outside = () => { if (!window.AuraNative?.camera?.()) toast("Open the camera and aim at the QR code: Nightloop will open", 'phone'); };
  if (!det || !navigator.mediaDevices?.getUserMedia) return outside();        // l'appareil photo du téléphone sait aussi les lire
  let st; try { st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch { return outside(); }
  modal("<h2>Aim at the QR code</h2><div class=\"jn-cam\"><video playsinline muted autoplay></video><i></i></div><div class=\"row\"><button class=\"btn ghost\" data-jjoin>Back</button></div>", async m => {
    const v = $('video', m); v.srcObject = st; v.play().catch(() => { });
    while (document.body.contains(v)) {
      let t = ''; try { t = (await det.detect(v))[0]?.rawValue || ''; } catch { }
      if (JAM_LINK.test(t)) { navigator.vibrate?.(40); st.getTracks().forEach(x => x.stop()); return auraJoin(t); }
      await sleep(220);
    }
    st.getTracks().forEach(x => x.stop());
  });
}

/* ---------- au démarrage : on retrouve la Jam qu'on n'avait pas quittée ---------- */
function jamResume() {
  const a = store.get('jamAway', null);
  if (!a || GUEST || Date.now() - a.at > 6 * 3600e3) return store.set('jamAway', null);
  fetch(`${a.base}/api/jam?jk=${a.key}`, { signal: AbortSignal.timeout(4000) }).then(r => { if (r.ok) return jamGo({ base: a.base, key: a.key, name: a.name }, true); store.set('jamAway', null); }).catch(() => { });
}
