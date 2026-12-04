/* =====================================================================
   AURA — nouveautés montrées à l'ouverture après une mise à jour.
   Une entrée par version, la plus récente en premier (android/build.py
   refuse de créer une version sans son entrée).
     items : [icône, titre, explication]      fix : petites corrections
   (Chargé avant app.js.)
   ===================================================================== */
'use strict';
const NEWS = [
  { v: 40, items: [['sparkle', 'Les nouveautés à l\'ouverture', 'Après chaque mise à jour, Aura te montre ce qui change. Tu peux les revoir dans les Réglages.']] },
  { v: 39, items: [['radio', 'De meilleures découvertes', 'Aura ose plus de sons nouveaux, choisis d\'après tes goûts.']] },
  { v: 38, items: [['pl-add', 'Ajouter à une playlist en deux clics', 'Utilise le bouton à côté du cœur, dans le lecteur.'], ['trash', 'Retirer un téléchargement', 'Touche à nouveau le bouton de téléchargement du son.']] },
  { v: 37, items: [['queue', 'Tes 20 derniers sons', 'Ils sont en haut de la file d\'attente. Touche un son pour le relancer.']] },
  { v: 36, fix: ['Une petite coupure ne fait plus sauter le son.', 'Le bouton précédent ne saute plus deux sons.'] },
  { v: 35, items: [['heart', 'Une sélection « Pour toi »', 'Sur l\'accueil, des sons choisis selon l\'heure et ce que tu écoutes.']] },
];

/** fenêtre des nouveautés : la version sort comme un disque, les changements sont la liste des titres */
function newsOpen(since = NEWS[0].v - 1) {
  const l = NEWS.filter(n => n.v > since), items = l.flatMap(n => n.items || []), fix = l.flatMap(n => n.fix || []);
  modal(`<div class="nw"><div class="nw-art" aria-hidden="true"><div class="nw-disc"><i></i></div><div class="nw-sleeve"><span>aura</span><b>1.${NEWS[0].v}</b></div></div>
    <div class="nw-txt"><h2>Aura a du nouveau</h2>
      <div class="nw-list" tabindex="0">${items.map(([ic, t, d]) => `<div class="nw-it">${icon(ic)}<div><b>${esc(t)}</b><p>${esc(d)}</p></div></div>`).join('')}
      ${fix.length ? `<div class="nw-it">${icon('check')}<div><b>Corrigé</b>${fix.map(f => `<p>${esc(f)}</p>`).join('')}</div></div>` : ''}</div>
      <button class="btn solid" data-close>C'est parti</button></div></div>`, m => $('.nw .btn', m).focus({ preventScroll: true }));
}
/** au démarrage : une seule fois par version, et jamais par-dessus une autre fenêtre */
async function newsCheck() {
  if (GUEST) return;
  const last = NEWS[0].v, seen = store.get('newsSeen', 0);
  if (seen >= last) return;
  if (!seen && !S.recents.length && !S.liked.length && !S.playlists.length) return store.set('newsSeen', last);      // première installation : tout est nouveau
  while (document.hidden || $('#modal-root .backdrop') || document.body.classList.contains('deck') || $('#game')) await sleep(1500);
  store.set('newsSeen', last);
  newsOpen(seen || 34);
}
