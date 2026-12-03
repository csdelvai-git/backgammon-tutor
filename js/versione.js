// Versione di Backgammon Tutor: la terza cifra sale da sola a ogni commit che cambia l'app
// (hook .githooks/pre-commit; si attiva una volta per copia con: git config core.hooksPath .githooks).
// La leggono le pagine (titolo in alto) e il service worker (nome della cache): una nuova versione
// aggiorna anche l'app installata.
var VERSIONE = '1.0.10';
if (typeof document !== 'undefined') {
  const metti = () => document.querySelectorAll('[data-versione]').forEach(el => { el.textContent = 'v.' + VERSIONE; });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', metti); else metti();
}
