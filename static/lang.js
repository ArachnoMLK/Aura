/* =====================================================================
   AURA — langue de l'interface. Chargé en premier, jamais traduit.
   Le serveur choisit la page (static/ ou static/en/) d'après le cookie « aura_lang », sinon d'après la langue de l'appareil.
   ===================================================================== */
'use strict';
const LANG = document.documentElement.lang === 'en' ? 'en' : 'fr';
/** Traduit un texte gardé ou envoyé en français (titre de récompense, message du serveur…). */
const tr = s => window.AURA_DICO?.[s] || s;
/** Change la langue sur cet appareil : la page se recharge, la lecture reprend où elle en était. */
function langSet(l) {
  if (l === LANG) return;
  document.cookie = `aura_lang=${l}; path=/; max-age=315360000; samesite=lax`;
  location.reload();
}
const langHTML = () => `<div class="set-row"><div class="lab"><b>${LANG === 'en' ? 'Language' : 'Langue'}</b><small>${LANG === 'en' ? 'Langue de l’appli. Only on this device.' : 'App language. Sur cet appareil seulement.'}</small></div>
  <div class="seg"><button data-lang="fr" class="${LANG === 'fr' ? 'on' : ''}">Français</button><button data-lang="en" class="${LANG === 'en' ? 'on' : ''}">English</button></div></div>`;
document.addEventListener('click', e => { const b = e.target.closest?.('[data-lang]'); if (b) langSet(b.dataset.lang); });
window.AuraNative?.lang?.(LANG);          // les notifications Android suivent la même langue
