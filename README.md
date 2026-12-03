# Backgammon Tutor

Gioco di backgammon contro il computer, con tutor: <https://csdelvai-git.github.io/backgammon-tutor/>

- Il motore è [GNU Backgammon](https://www.gnu.org/software/gnubg/) compilato in WebAssembly ([gnubg-web](https://github.com/hwatheod/gnubg-web)): gira nel browser, anche offline, senza server.
- Installabile come app: apri la pagina in Chrome → ⋮ → «Aggiungi a schermata Home» (su iPhone: Safari → Condividi → «Aggiungi alla schermata Home»).
- Avversario a cinque livelli, ciascuno con un rating stile FIBS stimato misurandone gli errori contro gnubg 3-ply (formula di rating di gnubg): Extreme ≈ 2040, Top ≈ 1990, Good ≈ 1860, Medium ≈ 1660, Poor ≈ 1450. A fine partita, stima del tuo rating con la stessa formula. «Nuovo match»: money (punti senza limite, regola Jacoby) oppure match a 1, 3, 5, 7, 9, 11, 13, 15, 17, 21 o 25 punti con regola Crawford; nel match bot e tutor decidono il cubo in base al punteggio.
- A partita finita, nel riesame di ogni decisione: analisi più profonda a 3-ply e rollout (144 partite troncate a 10 mosse, annullabile), sia per le mosse sia per il cubo. Per i rollout il motore ha una piccola modifica rispetto a gnubg-web (`motore/rollout-web.patch`).
- **Il mio Elo** (pulsante «Elo» in alto): rating personale stile FIBS aggiornato a ogni match finito (nel money a ogni partita, come match a 1 punto) contro il rating stimato del livello del bot, con esperienza come su FIBS; storico con grafico, rating stimato dagli errori di ogni match, esporta/importa su file JSON (le voci si uniscono senza doppioni e il rating si ricalcola in ordine di data). Resta nel browser.
- Sugli schermi larghi, lista delle mosse a sinistra: clic su una riga per rivedere quel momento, frecce per scorrere, Esc per tornare alla partita.
- Si gioca a tocchi: tocco su una pedina = la muove del primo dado (evidenziato), tocco sui dadi = inverte l'ordine o, a mossa completa, conferma. Trascinando una pedina si sceglie la destinazione. Le mosse del bot restano segnate con frecce e dadi in trasparenza, e si possono rivedere.
- «🤖 Finisci in automatico»: il motore gioca al posto tuo fino alla fine della partita (mosse e cubo, livello Extreme), utile per esempio quando sei bloccato sulla barra o nel bear-off; «Fermati: gioco io» ti ridà il controllo. Le sue decisioni sono segnate con 🤖 e non contano negli errori né nel rating stimato; il risultato vale per l'Elo, che annota quante decisioni sono state automatiche.
- Tutor: giudica ogni tua mossa e decisione di cubo (migliore / dubbia / errore / grave errore, con l'equity persa) e mostra la classifica delle mosse con la tua evidenziata.
- Spiega perché la migliore è meglio, con differenze misurate tra le due posizioni (tiri che ti colpiscono, punti fatti o tenuti, blocco, colpi, tiri per fare un punto chiave al turno dopo, probabilità di gnubg).
- Dopo la tua mossa il bot aspetta il tuo «via»: intanto tocchi le mosse in classifica e le vedi sulla tavola. A fine partita, riepilogo degli errori e tasso d'errore: toccando un errore lo rivedi sulla tavola com'era, con classifica e spiegazione.
- **Analisi delle partite dal vivo** (`registra.html`): si inseriscono i dadi veri e le mosse di entrambi; a fine partita gnubg mostra errori, tasso d'errore e rating stimato di ciascuno, con la revisione mossa per mossa. Le analisi restano nel dispositivo che ha registrato la partita (IndexedDB).
- **FIBS** (`fibs.html`): si gioca e si guarda su [FIBS](http://www.fibs.com) (il server di backgammon in rete) sulla tavola del Tutor. Sala con giocatori (rating, esperienza, chi è pronto), inviti, messaggi e console; il match si gioca con i tocchi di sempre. gnubg analizza le mosse e il cubo di entrambi i giocatori; a match finito, errori, tasso d'errore e rating stimato di ciascuno accanto al rating FIBS vero (prima e dopo). Nei match a punti, che valgono per il rating, il tutor resta spento fino alla fine; quando guardi un match e negli «unlimited» (non valgono per il rating, per allenarsi con gli amici) giudizi e 💡 sono dal vivo. Negli unlimited si può scegliere un **allenamento a N punti**: il Tutor tiene un punteggio virtuale con la regola Crawford e valuta cubo e mosse a quel punteggio, con il riepilogo a ogni match di allenamento finito. Se la connessione cade o lasci il match, FIBS lo tiene salvato: nella sala compare «Riprendi» e si continua da dove eravate, con l'analisi già fatta. I match restano nell'archivio del dispositivo (IndexedDB). FIBS parla telnet: serve il proxy WebSocket ↔ telnet `fibs-proxy` (repo a parte; per ora sul Mac: `node proxy.js`). Chi non ha un account lo crea dalla pagina («Crealo qui»: nome e password, poi si entra subito). La password va solo a FIBS e l'app non la salva.

## Licenza

Distribuito con licenza GNU GPL v3, come GNU Backgammon che incorpora: testo in [`COPYING`](COPYING), provenienza e build del motore in [`motore/LEGGIMI.md`](motore/LEGGIMI.md).

## Sviluppo

- Si pubblica con un push su `main` (GitHub Pages, cartella principale). Dopo una modifica ai file dell'app, alzare la versione della cache in `sw.js`.
- `?veloce` nell'indirizzo toglie le pause, per le prove automatiche.
- Protocollo FIBS (`js/clip.js`) e partite intere contro un finto FIBS: `node test/clip-prova.js`. Per provare `fibs.html` senza fibs.com: `node test/finto-fibs.js 4331` (bot che accettano gli inviti, un invito in arrivo, un match da guardare) e il proxy con `FIBS_HOST=127.0.0.1 FIBS_PORTA=4331 node proxy.js`.
- Test delle regole contro gnubg: `node test/confronto-gnubg.js 60`.
- Prova delle spiegazioni su posizioni note: `node test/spiega-prova.js`.
- Taratura dei livelli (qualche minuto): `node test/taratura-livelli.js 250`.
- `registra.html` si apre dal registro delle giornate (`/backgammon/`, repo a parte) e ne legge e aggiorna i dati nello stesso `localStorage`. Funziona perché i due siti hanno la stessa origine, `csdelvai-git.github.io`: non dare a uno solo dei due un dominio personalizzato. Per lo stesso motivo il service worker tocca solo le cache che iniziano con `tutor-`.
- Fino al 2026-12-03 il Tutor stava in `csdelvai-git.github.io/backgammon/gioca/` (ora tolto, dà 404); la storia dei commit precedenti viene da quella cartella.

## Versione

La versione (es. «v.1.0.1») è in alto in ogni pagina e sta in `js/versione.js`. La terza cifra sale da sola a ogni commit che cambia l'app grazie all'hook `.githooks/pre-commit`, da attivare una volta per copia del repo con `git config core.hooksPath .githooks`. Il service worker usa la versione come nome della cache, quindi ogni nuova versione aggiorna anche l'app installata.

## Analizza e telefono in orizzontale

- **📊 Analizza** (sotto la tavola, nel riepilogo di fine partita e nel menu in orizzontale): tutte le partite del match (nel money le ultime 30), con le statistiche tue e del bot per il match intero e per ogni partita (errore per mossa e sul cubo in millesimi, mosse migliori, errori ? e ??, suggerimenti usati, rating stimato) e «Rivedi» per scorrere ogni partita mossa per mossa, con classifica, 3-ply e rollout. A un nuovo match quello vecchio resta come «match precedente».
- **Telefono in orizzontale**: barra sottile con menu ☰, equity e probabilità di vincere della posizione (valutazione a 0-ply a ogni turno), pip, punteggio e Annulla; si gioca a tocchi (tira, muovi, conferma sui dadi, «via» al bot, raddoppio toccando il cubo). Tutor e classifica col telefono in verticale.
