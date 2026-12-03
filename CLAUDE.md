# Backgammon Tutor

- **Versione**: `js/versione.js` (`VERSIONE`), mostrata in alto in ogni pagina e usata dal service worker come nome della cache.
  La terza cifra sale da sola a ogni commit che cambia l'app, con l'hook `.githooks/pre-commit`.
  In ogni nuova copia del repo, prima del primo commit: `git config core.hooksPath .githooks`.
  Non serve più cambiare a mano `CACHE` in `sw.js`. Per un cambiamento grosso si alzano a mano la prima o la seconda cifra.
