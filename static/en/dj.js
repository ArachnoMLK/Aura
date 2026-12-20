/* =====================================================================
   AURA — Ton DJ : de temps en temps, une voix présente le son qui commence, comme à la radio
   (découverte, classique, retour d'un vieux son, ton artiste du mois…). La musique baisse pendant qu'elle parle.
   PC : voix du navigateur (Edge a de belles voix françaises). Téléphone : synthèse vocale d'Android.
   Réglages > Lecture > « Ton DJ ». (Chargé avant app.js : n'utilise ses fonctions qu'à l'usage.)
   ===================================================================== */
'use strict';
const DJ = { n: 0, talking: false, timer: null, voice: null, tok: 0, greeted: false };
const DJ_EVERY = { often: 2, some: 4, rare: 8 };

const djPick = l => l[Math.floor(Math.random() * l.length)];
/** Titre lisible à voix haute : sans « (feat. …) », « [Clip officiel] », « - Remastered »… */
function djTitle(s) {
  return String(s || '').replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+[-–—|]\s+.*$/, '').replace(/\s{2,}/g, ' ').trim() || String(s || '');
}
const djArtist = a => mainArtist(a || '') || "an artist";

/** Ce que le DJ dit pour ce son (ou null s'il se tait cette fois). */
function djLine(t, { first = false } = {}) {
  const ti = djTitle(t.title), ar = djArtist(t.artist), name = (ME?.profile?.name && ME.profile.name !== /*fr*/'Moi') ? ME.profile.name : '';
  const n = (S.plays?.[t.id] || 1) - 1;                                   // écoutes avant celle-ci
  const nowM = Date.now() / 60000, prevs = S.hist.filter(e => e[0] === t.id && nowM - e[1] > 5);
  const lastM = prevs.length ? prevs[prevs.length - 1][1] : 0;
  const liked = S.liked.some(x => x.id === t.id);
  const h = new Date().getHours(), hello = h >= 5 && h < 18 ? "Hi" : "Good evening";
  let top = null; try { const st = recapStats('month'); if (st.plays >= 15) top = st.topA[0]?.name; } catch { }
  if (first && !DJ.greeted) {
    DJ.greeted = true;
    return djPick([`${hello}${name ? ' ' + name : ''}! This is your Nightloop DJ. We start with ${ti}, by ${ar}.`,
      `${hello}${name ? ' ' + name : ''}, your DJ here. To kick things off: ${ar}, with ${ti}.`]);
  }
  if (P.cur === 'sugg' || (n === 0 && !liked)) return djPick([`A discovery for you: ${ti}, by ${ar}. Tell me if you like it.`,
    `New for you: ${ar}, with ${ti}.`, `Let me try something: ${ti}, by ${ar}.`]);
  if (lastM && nowM - lastM > 30 * 1440) return djPick([`It's been a while: ${ti}, by ${ar}.`, `Back in time with ${ar}: ${ti}. Remember?`]);
  if (top && mainArtist(t.artist).toLowerCase() === top.toLowerCase()) return djPick([`${ar}, your number one artist this month, with ${ti}.`, `${ar} again, of course. Here's ${ti}.`]);
  if (n >= 15) return djPick([`One of your classics: ${ti}. You've played it ${n} times.`, `${ti}, by ${ar}. You know this one by heart.`]);
  if (/^Radio ·/.test(P.ctxName || '')) return djPick([`Still with ${P.ctxName.replace(/^Radio · /, "your radio ")}: ${ti}, by ${ar}.`, `On your radio, we carry on with ${ar}.`]);
  return djPick([`You're listening to ${ti}, by ${ar}.`, `We carry on with ${ti}, by ${ar}.`, `Next: ${ar}, with ${ti}.`, `Here's ${ti}, by ${ar}.`]);
}

/** Appelé quand un son commence. */
function djOnTrack(t, { first = false } = {}) {
  if (!S.settings.dj || GUEST || !t || t.ep || remoteDev()) return;
  DJ.n++;
  const every = DJ_EVERY[S.settings.djEvery] || 4;
  const talk = (first && !DJ.greeted) || DJ.n % every === 0 || (P.cur === 'sugg' && DJ.n % 2 === 0);
  if (!talk) return;
  clearTimeout(DJ.timer);
  const id = t.id;
  DJ.timer = setTimeout(() => { if (P.track?.id === id && !P.paused) djSay(djLine(t, { first })); }, 1400);   // laisse passer l'intro
}

function djDuck(on) {
  if (!E.duck || !E.ctx) return;
  E.duck.gain.cancelScheduledValues(E.ctx.currentTime);
  E.duck.gain.setTargetAtTime(on ? .28 : 1, E.ctx.currentTime, on ? .12 : .35);
}
function djVoice() {
  if (DJ.voice) return DJ.voice;
  const vs = (window.speechSynthesis?.getVoices() || []).filter(v => v.lang.slice(0, 2).toLowerCase() === LANG);
  const score = v => (/natural|neural/i.test(v.name) ? 4 : 0) + (/online/i.test(v.name) ? 2 : 0) + (/fr-FR|en-GB|en-US/i.test(v.lang) ? 1 : 0) + (/google/i.test(v.name) ? 1 : 0);
  return DJ.voice = vs.sort((a, b) => score(b) - score(a))[0] || null;
}
window.speechSynthesis?.addEventListener?.('voiceschanged', () => { DJ.voice = null; });

function djSay(text) {
  if (!text || DJ.talking) return;
  DJ.talking = true; djDuck(true);
  const tok = ++DJ.tok, done = () => { if (DJ.tok !== tok || !DJ.talking) return; DJ.talking = false; djDuck(false); };
  if (window.AuraNative?.speak) {                                         // téléphone : synthèse vocale d'Android
    window.djDone = done;
    try { AuraNative.speak(text); } catch { done(); }
    setTimeout(done, 15000);                                              // garde-fou
    return;
  }
  if (!window.speechSynthesis) return done();
  const u = new SpeechSynthesisUtterance(text);
  const v = djVoice(); if (v) u.voice = v;
  u.lang = v?.lang || "en-GB"; u.rate = 1.04; u.pitch = 1; u.volume = Math.min(1, .55 + (S.settings.volume || .8) * .45);
  u.onend = done; u.onerror = done;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
  setTimeout(done, 15000);
}
/** Pause, son passé… : le DJ se tait tout de suite. */
function djStop() {
  clearTimeout(DJ.timer);
  if (!DJ.talking) return;
  try { window.AuraNative?.stopSpeak?.(); window.speechSynthesis?.cancel(); } catch { }
  DJ.talking = false; djDuck(false);
}
/** Bouton « Écouter un exemple » des réglages. */
function djDemo() {
  const t = P.track || S.liked[0] || S.recents[0];
  djSay(t ? `Hi, I'm your Nightloop DJ. I'll introduce your songs now and then, like ${djTitle(t.title)}, by ${djArtist(t.artist)}.` : "Hi, I'm your Nightloop DJ. I'll introduce your songs now and then.");
}
