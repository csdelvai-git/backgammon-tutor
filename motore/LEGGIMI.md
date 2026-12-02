# Motore: GNU Backgammon in WebAssembly

`gnubg.js`, `gnubg.wasm` e `gnubg.data` sono GNU Backgammon 1.05 compilato per il browser.
Il codice sorgente viene dal progetto [gnubg-web](https://github.com/hwatheod/gnubg-web)
(commit `95d0ffcbaa3f891571c28af5ba57ec831c6ee000`), che contiene i sorgenti di
[GNU Backgammon](https://www.gnu.org/software/gnubg/) e di glib.

GNU Backgammon è software libero distribuito con licenza **GNU GPL v3** (testo completo in `COPYING`, nella cartella principale).
Per questo anche Backgammon Tutor, che lo incorpora, è distribuito con la stessa licenza.

`gnubg.data` contiene le reti neurali (`gnubg.wd`), il database di uscita a un lato (`gnubg_os0.bd`)
e le tabelle di equity del match.

## Modifica rispetto a gnubg-web

Una sola, in `gnubg/gnubg.c` (comando `rollout`, solo nella versione web): a rollout finito il motore
scrive una riga `RISULTATO_ROLLOUT` con le 7 uscite (probabilità ed equity), le 7 deviazioni standard e
il numero di prove, perché senza barra di avanzamento i risultati non verrebbero stampati.
La modifica è nel file `rollout-web.patch`: va applicata ai sorgenti di gnubg-web prima di compilare
(`patch -p1 < rollout-web.patch` dalla cartella di gnubg-web).

## Come ricompilarlo

Serve [Emscripten](https://emscripten.org/) 6.0.8 (con `emsdk install 6.0.8 && emsdk activate 6.0.8`).
Dalla cartella di gnubg-web:

```bash
emcc gnubg/*.c gnubg/lib/*.c glib/glib-2.62.0/glib/*.c glib/glib-2.62.0/glib/libcharset/*.c -O2 -o build/gnubg.js --preload-file packaged_files@/ -s 'EXPORTED_FUNCTIONS=["_malloc","_free"]' -s 'EXPORTED_RUNTIME_METHODS=["getValue","setValue","HEAPU8"]' -s ALLOW_MEMORY_GROWTH=1 -DGLIB_COMPILATION=1 -DWEB=1 -I glib/glib-2.62.0/glib/ -I glib/glib-2.62.0/ -I glib/glib-2.62.0/_build/glib -I gnubg/lib/ -I gnubg/ -I glib/glib-2.62.0/_build/ -I glib/glib-2.62.0/glib/libcharset/
```

poi copia `build/gnubg.js`, `build/gnubg.wasm` e `build/gnubg.data` in questa cartella.

## Come lo usa l'app

`worker.js` carica il motore in un Web Worker e gli passa comandi testuali di gnubg:
`set xgid XGID=…` per impostare la posizione, poi `hint 9999` (tutte le mosse con la loro equity)
oppure `hint` senza dadi (analisi del cubo). L'output viene letto da `../js/gnubg-parse.js`.

Per i rollout `worker.js` usa il comando `rollout` e legge la riga `RISULTATO_ROLLOUT` (vedi sopra).
Attenzione: nel match gnubg restituisce l'equity cubeful come probabilità di vincere il match (MWC), non come equity.
Il worker la riporta a equity normalizzata come fa gnubg (`mwc2eq`), con la tabella letta da `show matchequitytable N`
(`GnubgParse.tabellaMET` e `GnubgParse.scalaMatch` in `../js/gnubg-parse.js`). In money invece l'equity è già
normalizzata al cubo della posizione. Con `cuboNorm` si chiede l'equity riportata a un altro cubo (per il «raddoppia, accetta»).
