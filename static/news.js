/* =====================================================================
   AURA — nouveautés montrées à l'ouverture après une mise à jour.
   Une entrée par version, la plus récente en premier (android/build.py
   refuse de créer une version sans son entrée).
     items : [icône, titre, explication]      fix : petites corrections
   (Chargé avant app.js.)
   ===================================================================== */
'use strict';
const NEWS = [
  { v: 47, items: [['download', 'Mode hors ligne quand tu veux', 'Réglages > Hors ligne : Aura n’utilise plus Internet et ne lit que tes sons téléchargés. Pratique pour économiser tes données ou en avion. Touche la pastille « Hors ligne » pour repasser en ligne.'], ['tv', 'Chromecast depuis le téléphone, sans le PC', 'Sur l’appli Android seule, tes Chromecast et enceintes Google/Nest du Wi-Fi apparaissent dans Appareils : envoie-leur la musique, pilote-la depuis le téléphone, et « Écouter ici » la reprend.']] },
  { v: 46, items: [['sparkle', 'Le logo Aura pendant les chargements', 'Partout où Aura charge quelque chose, c’est son logo animé qui tourne. Une pochette pas encore prête n’affiche plus celle du son d’avant.'], ['next', 'Changer de son d’un geste, et annuler', 'Glisse le mini-lecteur ou la pochette : la barre suit ton doigt et t’indique le son suivant ou précédent. Un bouton « Annuler » te ramène au son d’avant, au même moment.'], ['music', 'Wrapped en musique', 'Chaque page de ton Wrapped a son son, affiché en haut à gauche comme sur Instagram (bouton pour couper). Plus d’animations et de transitions entre les pages.'], ['gear', 'Aperçu en direct dans les Réglages', 'Visualiseur, pochette plein écran et coins : un aperçu juste en dessous montre le changement tout de suite.'], ['radio', 'Radio : pas d’aléatoire', 'Une radio est déjà mélangée, le bouton aléatoire est grisé.']], fix: ['Le Wrapped affiche bien ton top artistes et tes sons les plus écoutés, même en mode calme.', 'Le champ « Comptes liés » de Mes goûts ne s’efface plus pendant que tu écris.', 'Quand un son n’a pas de paroles, le message est bien centré, sans barre de défilement.'] },
  { v: 45, items: [['tv', 'Chromecast et Google Home', 'Tes Chromecast, enceintes Google/Nest et télés Google TV apparaissent dans Appareils : envoie-leur la musique en un clic. Aura doit tourner sur le PC.'], ['mic', '« Ok Google, mets … sur Aura »', 'Sur le téléphone et dans Android Auto : demande une playlist, tes titres likés ou un artiste, Aura le lance.'], ['sparkle', 'Nouveautés version par version', 'Si tu as raté plusieurs mises à jour, chacune a son titre. L’historique complet est dans Réglages > Nouveautés d’Aura.']], fix: ['Une notification de sortie touchée appli fermée ouvre bien l’album.'] },
  { v: 44, items: [['keyboard', 'Raccourcis partout sur le PC', 'Ctrl+Alt+P lecture/pause, Ctrl+Alt+→ et ← son suivant/précédent, Ctrl+Alt+↑ et ↓ volume, Ctrl+Alt+L j’aime. Ça marche même quand Aura est caché derrière une autre fenêtre. À couper dans Réglages > Lecture.']], fix: ['Les touches multimédia du clavier gèrent aussi « Stop », l’avance et le retour rapide.'] },
  { v: 43, items: [['sparkle', 'Ton Wrapped', 'Ton année en musique en plein écran : minutes, sons et artistes préférés, ton moment, tes découvertes et ton aura musicale. Sur l’accueil en décembre et janvier, ou dans ton récap « Cette année ».'], ['users', 'Blend', 'Une playlist qui mélange tes goûts et ceux d’un autre profil, avec votre % de goûts en commun. Bibliothèque > Blend.'], ['mic', 'Ton DJ', 'Une voix présente tes sons de temps en temps, comme à la radio. À activer dans Réglages > Lecture.'], ['radio', 'Alertes de sorties', 'Une notification le jour où un de tes artistes sort un son. Sur le téléphone, même appli fermée.']], fix: ['Une fenêtre ouverte juste après en avoir fermé une ne disparaît plus.'] },
  { v: 42, items: [['wifi', 'Le son suivant est déjà prêt', 'Sur le téléphone, le prochain son se charge en entier pendant que tu écoutes : en 4G faible, l’enchaînement ne coupe plus.'], ['folder', 'Sauvegarde automatique', 'Sur PC, tes playlists, likés et goûts sont sauvegardés chaque jour (les 10 dernières gardées). Réglages > Téléchargements pour en restaurer une.'], ['download', 'Lecteur YouTube toujours à jour', 'Sur PC, Aura met à jour son lecteur YouTube tout seul, et tout de suite si des sons refusent de se lancer.'], ['sparkle', 'Versions d’essai', 'Dans Réglages > Mises à jour, reçois les nouvelles versions avant tout le monde pour les tester.'], ['check', 'Signaler un problème', 'Réglages > Mises à jour : un rapport avec les erreurs récentes, à copier ou envoyer en un geste.']], fix: ['Une radio lente à se préparer ne remplace plus le son que tu as lancé entre-temps.'] },
  { v: 41, items: [['music', 'Un fondu enchaîné tout en douceur', 'Les sons se croisent sans à-coup ni bosse de volume, et une fin silencieuse enchaîne tout de suite.'], ['radio', 'Tes radios', 'Sur l’accueil : ta radio, celles de tes artistes, du moment, love, chill… Elles ne s’arrêtent jamais.'], ['wifi', 'Plus de son sauté quand le réseau faiblit', 'Aura attend la connexion et reprend le son là où il s’est arrêté.'], ['sparkle', 'Aléatoire intelligent', 'Ses sons sont marqués d’une étoile, ils viennent aussi de « Pour toi », et il se règle dans Réglages > Lecture.'], ['queue', 'Ta file d’attente', 'Tu la retrouves en rouvrant Aura, et un bouton la vide d’un coup.'], ['share', 'Liens de partage', 'Un lien qui s’ouvre chez tes amis dans Spotify, Deezer, Apple Music ou YouTube.'], ['users', 'Comptes liés', 'Dans Mes goûts, lie ton profil Deezer ou une playlist Spotify : Aura apprend tes artistes.'], ['next', 'Glisse la pochette', 'Vers la gauche ou la droite pour changer de son, elle suit ton doigt.'], ['wifi', 'La qualité du son', 'Affichée sous le titre, dans le lecteur en grand.'], ['download', 'Export vers Spotify, Deezer…', 'Dans Transférer des playlists, copie la liste ou enregistre un fichier pour tunemymusic.com.']] },
  { v: 40, items: [['sparkle', 'Les nouveautés à l\'ouverture', 'Après chaque mise à jour, Aura te montre ce qui change. Tu peux les revoir dans les Réglages.']] },
  { v: 39, items: [['radio', 'De meilleures découvertes', 'Aura ose plus de sons nouveaux, choisis d\'après tes goûts.']] },
  { v: 38, items: [['pl-add', 'Ajouter à une playlist en deux clics', 'Utilise le bouton à côté du cœur, dans le lecteur.'], ['trash', 'Retirer un téléchargement', 'Touche à nouveau le bouton de téléchargement du son.']] },
  { v: 37, items: [['queue', 'Tes 20 derniers sons', 'Ils sont en haut de la file d\'attente. Touche un son pour le relancer.']] },
  { v: 36, fix: ['Une petite coupure ne fait plus sauter le son.', 'Le bouton précédent ne saute plus deux sons.'] },
  { v: 35, items: [['heart', 'Une sélection « Pour toi »', 'Sur l\'accueil, des sons choisis selon l\'heure et ce que tu écoutes.']] },
];

/** fenêtre des nouveautés : la version sort comme un disque, les changements sont la liste des titres.
    Plusieurs versions d'un coup (ou l'historique complet) : chacune garde son titre « Version 1.xx ». */
function newsOpen(since = NEWS[0].v - 1, { all = false } = {}) {
  const l = NEWS.filter(n => n.v > since);
  const block = n => (n.items || []).map(([ic, t, d]) => `<div class="nw-it">${icon(ic)}<div><b>${esc(t)}</b><p>${esc(d)}</p></div></div>`).join('')
    + (n.fix?.length ? `<div class="nw-it">${icon('check')}<div><b>Corrigé</b>${n.fix.map(f => `<p>${esc(f)}</p>`).join('')}</div></div>` : '');
  const body = l.length > 1 ? l.map(n => `<h3 class="nw-v">Version 1.${n.v}</h3>${block(n)}`).join('') : l.map(block).join('');
  const title = all ? 'Historique des versions' : l.length > 1 ? `${l.length} mises à jour d’un coup` : 'Aura a du nouveau';
  modal(`<div class="nw"><div class="nw-art" aria-hidden="true"><div class="nw-disc"><i></i></div><div class="nw-sleeve"><span>aura</span><b>1.${NEWS[0].v}</b></div></div>
    <div class="nw-txt"><h2>${title}</h2>
      <div class="nw-list" tabindex="0">${body}</div>
      <button class="btn solid" data-close>${all ? 'Fermer' : 'C’est parti'}</button></div></div>`, m => $('.nw .btn', m).focus({ preventScroll: true }));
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
