/* =====================================================================
   AURA — nouveautés montrées à l'ouverture après une mise à jour.
   Une entrée par version, la plus récente en premier (android/build.py
   refuse de créer une version sans son entrée).
     items : [icône, titre, explication]      fix : petites corrections
   (Chargé avant app.js.)
   ===================================================================== */
'use strict';
/* Nom d'une version : 1.0 à 1.59, puis 2.0 à partir du numéro 60 (le numéro interne continue de monter de 1 en 1). */
const vName = n => n < 60 ? `1.${n}` : `2.${n - 60}`;
const NEWS = [
  { v: 64, items: [['sparkle', 'Nightloop, jusqu’au bout', 'L’ancien nom a disparu des écrans, du widget, des images partagées et des raccourcis Windows.']], fix: [] },
  { v: 63, items: [['clock', 'ListenBrainz au complet', 'Dans les Réglages, « Vérifier mes écoutes » compare tous tes appareils avec ton profil, ajoute ce qui manque et retire les doublons.'],
    ['queue', 'Range ta file d’attente', 'Glisse un son plus haut ou plus bas : avec la poignée à droite sur téléphone, n’importe où sur la ligne à la souris.']],
    fix: ['Deux appareils réunissent maintenant leurs historiques. Avant, le dernier pouvait effacer des écoutes de l’autre : elles sont remises en place.', 'ListenBrainz affiche le même total sur tous tes appareils.'] },
  { v: 62, items: [['sparkle', '« Pour toi » ose enfin', 'Plus de la moitié de sons jamais écoutés : la suite d’un album que tu aimes, un artiste croisé en feat, des artistes proches des tiens.'],
    ['shuffle', 'Aléatoire intelligent imprévisible', 'Les suggestions arrivent au hasard, plus à rythme fixe. Plus tu écoutes, plus elles s’éloignent de tes habitudes. Si tu en passes une, elles se rapprochent.']],
    fix: ['Dans une playlist, la barre de recherche du haut cherche dans cette playlist. Un bouton permet de chercher partout.', 'Dans les Réglages, la même barre trouve un réglage : tape « réveil », « langue » ou « basses ».', 'Revenir en arrière pendant une suggestion ne la perd plus.'] },
  { v: 61, items: [['sparkle', 'ListenBrainz plus clair', 'Si tes écoutes sont refusées, Nightloop dit pourquoi et quoi faire, par exemple confirmer ton adresse e-mail.']],
    fix: ['Sur téléphone, le nombre de titres téléchargés indique bien « sur ton téléphone ».'] },
  { v: 60, items: [['sparkle', 'Nightloop 2.0', 'Sur Windows, l’appli a été entièrement réécrite en Rust : un seul petit programme, plus rapide à ouvrir et à chercher.'],
    ['devices', 'Une vraie fenêtre', 'Nightloop a sa propre fenêtre, qui garde sa taille et sa place. La musique continue quand tu la fermes : l’icône près de l’horloge la rouvre.'],
    ['next', 'Boutons dans la barre des tâches', 'Passe la souris sur l’icône de Nightloop : précédent, pause et suivant sont là, sans ouvrir la fenêtre.'],
    ['share', 'Le tag du son à portée de main', 'Dans le lecteur en grand, un petit bouton montre le tag du son. Un toucher le copie.']],
    fix: ['Au premier lancement, Windows peut demander d’autoriser Nightloop sur le réseau : accepte les réseaux privés, sinon ton téléphone ne verra plus le PC.', 'Le cadre Pionnier est maintenant réservé à ceux qui étaient là avant la 2.0. Merci à eux !'] },
  { v: 53, items: [['sparkle', 'Nightloop, nouveau nom', 'Nouveau nom et nouveau logo : une boucle en croissant de lune. C’est la même appli, avec ta musique, tes comptes et tes réglages.']], fix: ['La musique téléchargée reste à sa place : rien à déplacer.', 'Les liens déjà partagés marchent toujours.'] },
  { v: 52, items: [['alarm', 'Un vrai réveil', 'Sur Android, il sonne même appli fermée et écran verrouillé, avec son propre écran. Volume à part, montée douce, répétition et sonnerie de secours : Réglages > Réveil en musique.'],
    ['globe', 'English', 'L’appli existe aussi en anglais : Réglages > Langue.'],
    ['search', 'Trie et filtre tes playlists', 'Par titre, artiste, album, durée ou nombre d’écoutes, avec une recherche dans la liste.'],
    ['library', 'Bibliothèque mieux rangée', 'Épingle tes playlists en haut, et affiche seulement les playlists, albums, artistes ou podcasts.'],
    ['queue', 'Garde ta file', 'Un bouton transforme la file d’attente en playlist.'],
    ['clock', 'Vitesse et son mono', 'Musique et podcasts de ×0,75 à ×2, chacun sa vitesse. Le son mono aide avec un seul écouteur.'],
    ['sparkle', 'Thèmes tout faits', 'Six ambiances en un clic, la page d’ouverture au choix, et l’action du geste « glisser à droite ».'],
    ['devices', 'Synchronisation visible', 'Une petite carte animée dit ce que tes appareils viennent de partager. Tout l’historique est dans les Réglages.'],
    ['phone', 'La musique ne s’arrête plus', 'Sur Android, elle continue même si tu ouvres d’autres applis lourdes. Les téléchargements réessaient aussi tout seuls.']] },
  { v: 51, items: [['queue', 'Glisse un son vers la droite', 'Sur téléphone, dans n’importe quelle liste : il part directement dans la file d’attente. Le bouton de la file marche aussi à nouveau dans le lecteur.'],
    ['prev', 'Retour en arrière réparé', 'Revenir sur un son le garde à sa place dans l’historique, et les sons d’après se rejouent dans l’ordre.'],
    ['heart-f', 'Like et mode dans la notification', 'Sur Android, deux boutons en plus : J’aime, et un bouton qui passe d’aléatoire à répéter.'],
    ['share', 'Liens et tags', 'Un lien partagé s’ouvre dans Nightloop. Chaque son a aussi un tag, le même pour tout le monde, à taper dans la recherche.'],
    ['vol', 'Le son s’adapte à ton appareil', 'Nightloop reconnaît les casques à conduction osseuse, les enceintes, la voiture… et règle l’égaliseur. Tout se change dans les Réglages.'],
    ['sparkle', 'Plus vivant', 'Les pochettes défilent sous ton doigt, les boutons réagissent, et un effet verre se choisit dans Personnalisation.']] },
  { v: 50, items: [['trophy', 'Ton journal d’écoutes avec ListenBrainz', 'Réglages > ListenBrainz : avec un compte ListenBrainz, tes écoutes y sont gardées avec des statistiques. Tu peux couper quand tu veux.'],
    ['sparkle', 'Des sons conseillés', 'Une fois que ListenBrainz te connaît assez, ses conseils ont leur rangée à l’accueil, et tes artistes préférés là-bas aident Nightloop à mieux choisir.']] },
  { v: 49, items: [['users', 'Nightloop sur ton profil Discord', 'Sur PC, tes amis voient ce que tu écoutes, avec la pochette et la progression. Rien en pause, et tu peux le couper dans Réglages > Lecture.'],
    ['trophy', 'Plus de récompenses', 'Quatre cadres et six titres à débloquer en montant de niveau, un visualiseur « Ondes », et un cadre Pionnier pour tous ceux qui sont là avant la 1.60.'],
    ['sparkle', 'Un nouveau soleil', 'Le visualiseur Soleil est plus grand : son cœur respire avec les basses et ses rayons tournent doucement.'],
    ['share', 'Aide Nightloop à s’améliorer', 'Réglages > Aider Nightloop : propose une idée, ou envoie un diagnostic de ton appareil. Rien n’est mesuré sans ton accord, et jamais ta musique.']],
    fix: ['Un son téléchargé pendant qu’il joue ne se bloque plus à la fin.', 'Le volume monte plus doucement.', 'Sur PC, les fenêtres d’erreur « deno.exe » ou « ffmpeg.exe » ne devraient plus apparaître.'] },
  { v: 48, items: [['wifi', 'Sons filtrés en 4G', 'Certains réseaux mobiles filtrent une partie de YouTube (mode restreint). Nightloop le reconnaît : le son est passé tout de suite sans couper ta musique, puis il se télécharge tout seul dès que tu repasses en Wi-Fi, pour être lisible partout.'], ['wifi', 'Passage du Wi-Fi à la 4G', 'Quand tu quittes ton Wi-Fi, Nightloop ne se croit plus hors ligne : elle vérifie le réseau avant de sauter un son, et les sons non téléchargés continuent en 4G.'], ['queue', 'File d’attente vérifiée à l’avance', 'Les sons à venir sont préparés pendant que tu écoutes : ceux qui ne pourront pas être lus sont grisés avec une croix, et seront passés.']], fix: ['Le bouton « File d’attente » du lecteur en grand affiche bien la file, par-dessus le lecteur.', 'Sur PC, si YouTube bloque la connexion de ta box, Nightloop passe par une autre route toute seule.', 'Sur PC, beaucoup de sons ne se lançaient plus : YouTube impose maintenant une courte attente avant de donner le son, Nightloop la respecte.', 'Un son sans pochette n’empêche plus l’affichage du lecteur.', 'Le débit des sons au format Opus s’affiche dans « Qualité du son ».', 'Des petites erreurs invisibles en changeant vite de page ont disparu.'] },
  { v: 47, items: [['download', 'Mode hors ligne quand tu veux', 'Réglages > Hors ligne : Nightloop n’utilise plus Internet et ne lit que tes sons téléchargés. Pratique pour économiser tes données ou en avion. Touche la pastille « Hors ligne » pour repasser en ligne.'], ['tv', 'Chromecast depuis le téléphone, sans le PC', 'Sur l’appli Android seule, tes Chromecast et enceintes Google/Nest du Wi-Fi apparaissent dans Appareils : envoie-leur la musique, pilote-la depuis le téléphone, et « Écouter ici » la reprend.']] },
  { v: 46, items: [['sparkle', 'Le logo Nightloop pendant les chargements', 'Partout où Nightloop charge quelque chose, c’est son logo animé qui tourne. Une pochette pas encore prête n’affiche plus celle du son d’avant.'], ['next', 'Changer de son d’un geste, et annuler', 'Glisse le mini-lecteur ou la pochette : la barre suit ton doigt et t’indique le son suivant ou précédent. Un bouton « Annuler » te ramène au son d’avant, au même moment.'], ['music', 'Wrapped en musique', 'Chaque page de ton Wrapped a son son, affiché en haut à gauche comme sur Instagram (bouton pour couper). Plus d’animations et de transitions entre les pages.'], ['gear', 'Aperçu en direct dans les Réglages', 'Visualiseur, pochette plein écran et coins : un aperçu juste en dessous montre le changement tout de suite.'], ['radio', 'Radio : pas d’aléatoire', 'Une radio est déjà mélangée, le bouton aléatoire est grisé.']], fix: ['Le Wrapped affiche bien ton top artistes et tes sons les plus écoutés, même en mode calme.', 'Le champ « Comptes liés » de Mes goûts ne s’efface plus pendant que tu écris.', 'Quand un son n’a pas de paroles, le message est bien centré, sans barre de défilement.'] },
  { v: 45, items: [['tv', 'Chromecast et Google Home', 'Tes Chromecast, enceintes Google/Nest et télés Google TV apparaissent dans Appareils : envoie-leur la musique en un clic. Nightloop doit tourner sur le PC.'], ['mic', '« Ok Google, mets … sur Nightloop »', 'Sur le téléphone et dans Android Auto : demande une playlist, tes titres likés ou un artiste, Nightloop le lance.'], ['sparkle', 'Nouveautés version par version', 'Si tu as raté plusieurs mises à jour, chacune a son titre. L’historique complet est dans Réglages > Nouveautés de Nightloop.']], fix: ['Une notification de sortie touchée appli fermée ouvre bien l’album.'] },
  { v: 44, items: [['keyboard', 'Raccourcis partout sur le PC', 'Ctrl+Alt+P lecture/pause, Ctrl+Alt+→ et ← son suivant/précédent, Ctrl+Alt+↑ et ↓ volume, Ctrl+Alt+L j’aime. Ça marche même quand Nightloop est caché derrière une autre fenêtre. À couper dans Réglages > Lecture.']], fix: ['Les touches multimédia du clavier gèrent aussi « Stop », l’avance et le retour rapide.'] },
  { v: 43, items: [['sparkle', 'Ton Wrapped', 'Ton année en musique en plein écran : minutes, sons et artistes préférés, ton moment, tes découvertes et ton ambiance musicale. Sur l’accueil en décembre et janvier, ou dans ton récap « Cette année ».'], ['users', 'Blend', 'Une playlist qui mélange tes goûts et ceux d’un autre profil, avec votre % de goûts en commun. Bibliothèque > Blend.'], ['mic', 'Ton DJ', 'Une voix présente tes sons de temps en temps, comme à la radio. À activer dans Réglages > Lecture.'], ['radio', 'Alertes de sorties', 'Une notification le jour où un de tes artistes sort un son. Sur le téléphone, même appli fermée.']], fix: ['Une fenêtre ouverte juste après en avoir fermé une ne disparaît plus.'] },
  { v: 42, items: [['wifi', 'Le son suivant est déjà prêt', 'Sur le téléphone, le prochain son se charge en entier pendant que tu écoutes : en 4G faible, l’enchaînement ne coupe plus.'], ['folder', 'Sauvegarde automatique', 'Sur PC, tes playlists, likés et goûts sont sauvegardés chaque jour (les 10 dernières gardées). Réglages > Téléchargements pour en restaurer une.'], ['download', 'Lecteur YouTube toujours à jour', 'Sur PC, Nightloop met à jour son lecteur YouTube tout seul, et tout de suite si des sons refusent de se lancer.'], ['sparkle', 'Versions d’essai', 'Dans Réglages > Mises à jour, reçois les nouvelles versions avant tout le monde pour les tester.'], ['check', 'Signaler un problème', 'Réglages > Mises à jour : un rapport avec les erreurs récentes, à copier ou envoyer en un geste.']], fix: ['Une radio lente à se préparer ne remplace plus le son que tu as lancé entre-temps.'] },
  { v: 41, items: [['music', 'Un fondu enchaîné tout en douceur', 'Les sons se croisent sans à-coup ni bosse de volume, et une fin silencieuse enchaîne tout de suite.'], ['radio', 'Tes radios', 'Sur l’accueil : ta radio, celles de tes artistes, du moment, love, chill… Elles ne s’arrêtent jamais.'], ['wifi', 'Plus de son sauté quand le réseau faiblit', 'Nightloop attend la connexion et reprend le son là où il s’est arrêté.'], ['sparkle', 'Aléatoire intelligent', 'Ses sons sont marqués d’une étoile, ils viennent aussi de « Pour toi », et il se règle dans Réglages > Lecture.'], ['queue', 'Ta file d’attente', 'Tu la retrouves en rouvrant Nightloop, et un bouton la vide d’un coup.'], ['share', 'Liens de partage', 'Un lien qui s’ouvre chez tes amis dans Spotify, Deezer, Apple Music ou YouTube.'], ['users', 'Comptes liés', 'Dans Mes goûts, lie ton profil Deezer ou une playlist Spotify : Nightloop apprend tes artistes.'], ['next', 'Glisse la pochette', 'Vers la gauche ou la droite pour changer de son, elle suit ton doigt.'], ['wifi', 'La qualité du son', 'Affichée sous le titre, dans le lecteur en grand.'], ['download', 'Export vers Spotify, Deezer…', 'Dans Transférer des playlists, copie la liste ou enregistre un fichier pour tunemymusic.com.']] },
  { v: 40, items: [['sparkle', 'Les nouveautés à l\'ouverture', 'Après chaque mise à jour, Nightloop te montre ce qui change. Tu peux les revoir dans les Réglages.']] },
  { v: 39, items: [['radio', 'De meilleures découvertes', 'Nightloop ose plus de sons nouveaux, choisis d\'après tes goûts.']] },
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
  const body = l.length > 1 ? l.map(n => `<h3 class="nw-v">Version ${vName(n.v)}</h3>${block(n)}`).join('') : l.map(block).join('');
  const title = all ? 'Historique des versions' : l.length > 1 ? `${l.length} mises à jour d’un coup` : 'Nightloop a du nouveau';
  modal(`<div class="nw"><div class="nw-art" aria-hidden="true"><div class="nw-disc"><i></i></div><div class="nw-sleeve"><span>nightloop</span><b>${vName(NEWS[0].v)}</b></div></div>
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
