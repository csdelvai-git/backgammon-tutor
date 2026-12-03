# Backgammon Tutor

Gioco di backgammon contro il computer, con tutor: <https://csdelvai-git.github.io/backgammon-tutor/>

- Il motore è [GNU Backgammon](https://www.gnu.org/software/gnubg/) compilato in WebAssembly ([gnubg-web](https://github.com/hwatheod/gnubg-web)): gira nel browser, anche offline, senza server.
- Installabile come app: apri la pagina in Chrome → ⋮ → «Aggiungi a schermata Home» (su iPhone: Safari → Condividi → «Aggiungi alla schermata Home»).
- Avversario a cinque livelli, ciascuno con un rating stile FIBS stimato misurandone gli errori contro gnubg 3-ply (formula di rating di gnubg): Extreme ≈ 2040, Top ≈ 1990, Good ≈ 1860, Medium ≈ 1660, Poor ≈ 1450. A fine partita, stima del tuo rating con la stessa formula. «Nuovo match»: money (punti senza limite, regola Jacoby) oppure match a 1, 3, 5, 7, 9, 11, 13, 15, 17, 21 o 25 punti con regola Crawford; nel match bot e tutor decidono il cubo in base al punteggio.
- A partita finita, nel riesame di ogni decisione: analisi più profonda a 3-ply e rollout (144 partite troncate a 10 mosse, annullabile), sia per le mosse sia per il cubo. Per i rollout il motore ha una piccola modifica rispetto a gnubg-web (`motore/rollout-web.patch`).
- **Il mio Elo** (pulsante «Elo» in alto): rating personale stile FIBS aggiornato a ogni match finito (nel money a ogni partita, come match a 1 punto) contro il rating stimato del livello del bot, con esperienza come su FIBS; storico con grafico, rating stimato dagli errori di ogni match, esporta/importa su file JSON (le voci si uniscono senza doppioni e il rating si ricalcola in ordine di data). Resta nel browser.
- Sugli schermi larghi, lista delle mosse a sinistra: clic su una riga per rivedere quel momento, frecce per scorrere, Esc per tornare alla partita.
- Si gioca a tocchi: tocco su una pedina = la muove del primo dado (evidenziato), tocco sui dadi = inverte l'ordine o, a mossa completa, conferma. Trascinando una pedina si sceglie la destinazione. Le mosse del bot restano segnate con frecce e dadi in trasparenza, e si possono rivedere.
- **Dadi a mano** (⚙︎ Impostazioni → Dadi): invece del tiro automatico si scelgono le due facce di ogni tiro con un tastierino sotto la tavola (tocchi due facce, la stessa due volte per un doppio), per entrambi i giocatori, bot compreso, e anche nel tiro d'apertura (chi inizia e i due dadi, diversi). Il bot decide il cubo prima che tu inserisca i suoi dadi. «↶ Correggi i dadi» torna all'ultimo inserimento (anche se il bot ha già mosso), ma non riprende una tua mossa o decisione già confermata. Si cambia anche a partita in corso.
- **Due persone** («Nuovo match» → Contro: Due persone, con i nomi di chi sta in basso e in alto): muovete voi entrambi i lati, da soli o in due sullo stesso dispositivo, nel money o in un match, con il cubo; con i dadi a mano serve anche a ricopiare una partita che state guardando. Il tutor segue l'interruttore ⚙︎ (giudica entrambi durante la partita, oppure niente giudizi fino alla fine); in ogni caso gnubg analizza tutto e a fine partita mostra errori, tasso d'errore e rating stimato di ciascuno (nel match anche su tutto il match), con la revisione mossa per mossa. «↶ Indietro» annulla l'ultima azione (anche più volte, anche a partita finita), «Termina partita…» chiude a tavolino (abbandono o accordo). Queste partite non cambiano il tuo Elo né il tuo rating stimato.
- «🤖 Finisci in automatico»: il motore gioca al posto tuo fino alla fine della partita (mosse e cubo, livello Extreme), utile per esempio quando sei bloccato sulla barra o nel bear-off; «Fermati: gioco io» ti ridà il controllo. Le sue decisioni sono segnate con 🤖 e non contano negli errori né nel rating stimato; il risultato vale per l'Elo, che annota quante decisioni sono state automatiche.
- Tutor: giudica ogni tua mossa e decisione di cubo (migliore / dubbia / errore / grave errore, con l'equity persa) e mostra la classifica delle mosse con la tua evidenziata.
- Spiega perché la migliore è meglio, con differenze misurate tra le due posizioni (tiri che ti colpiscono, punti fatti o tenuti, blocco, colpi, tiri per fare un punto chiave al turno dopo, probabilità di gnubg).
- Dopo la tua mossa il bot aspetta il tuo «via»: intanto tocchi le mosse in classifica e le vedi sulla tavola. A fine partita, riepilogo degli errori e tasso d'errore: toccando un errore lo rivedi sulla tavola com'era, con classifica e spiegazione.
- **Analisi delle partite dal vivo** (`registra.html`, collegata alla Cassa; per una partita qualsiasi c'è la modalità «Due persone» con i dadi a mano): si inseriscono i dadi veri e le mosse di entrambi; a fine partita gnubg mostra errori, tasso d'errore e rating stimato di ciascuno, con la revisione mossa per mossa. Le analisi restano nel dispositivo che ha registrato la partita (IndexedDB).

## Licenza

Distribuito con licenza GNU GPL v3, come GNU Backgammon che incorpora: testo in [`COPYING`](COPYING), provenienza e build del motore in [`motore/LEGGIMI.md`](motore/LEGGIMI.md).

## Sviluppo

- Si pubblica con un push su `main` (GitHub Pages, cartella principale). Dopo una modifica ai file dell'app, alzare la versione della cache in `sw.js`.
- `?veloce` nell'indirizzo toglie le pause, per le prove automatiche.
- Tastierino dei dadi e scheda del riepilogo a due giocatori stanno in `js/app.js` e li usa anche `js/registra.js`; il loro stile è in `stile.css`.
- Test delle regole contro gnubg: `node test/confronto-gnubg.js 60`.
- Prova delle spiegazioni su posizioni note: `node test/spiega-prova.js`.
- Prova dei flussi della partita (due persone, dadi a mano, Indietro, Termina, registratore) con DOM e motore finti: `node test/flussi-prova.js` (`DETTAGLI=1` per vedere ogni controllo). Non sostituisce la prova nel browser.
- Taratura dei livelli (qualche minuto): `node test/taratura-livelli.js 250`.
- `registra.html` si apre dal registro delle giornate (`/backgammon/`, repo a parte) e ne legge e aggiorna i dati nello stesso `localStorage`. Funziona perché i due siti hanno la stessa origine, `csdelvai-git.github.io`: non dare a uno solo dei due un dominio personalizzato. Per lo stesso motivo il service worker tocca solo le cache che iniziano con `tutor-`.
- Fino al 2026-12-03 il Tutor stava in `csdelvai-git.github.io/backgammon/gioca/` (ora tolto, dà 404); la storia dei commit precedenti viene da quella cartella.
