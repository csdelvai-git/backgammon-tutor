// Prova delle spiegazioni: per alcune posizioni chiede a gnubg la classifica delle mosse
// e stampa il "perché" della migliore rispetto a un'altra, con i tempi di calcolo.
// Uso: node gioca/test/spiega-prova.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const R = require('../js/regole.js');
const P = require('../js/gnubg-parse.js');
const Sp = require('../js/spiega.js');

const MOTORE = path.join(__dirname, '..', 'motore');
let righe = [];
function cmd(c) {
  righe = [];
  const b = Module._malloc(c.length + 1);
  for (let i = 0; i < c.length; i++) Module.setValue(b + i, c.charCodeAt(i), 'i8');
  Module.setValue(b + c.length, 0, 'i8');
  Module._run_command(b);
  Module._free(b);
  return righe.join('\n');
}
const lato = o => { const a = new Array(25).fill(0); for (const [p, n] of Object.entries(o)) a[p === 'bar' ? 24 : p - 1] = n; return a; };
const START = { 6: 5, 8: 3, 13: 5, 24: 2 };

function prova(nome, b, dadi, confronti) {
  const imp = cmd('set xgid ' + R.xgid(b, 0, { dadi }));
  const testo = cmd('hint 9999');
  const lista = P.mosse(testo);
  if (!lista.length) { console.log(`\n=== ${nome}: nessuna mossa letta\n${imp}\n${testo.slice(0, 400)}`); return; }
  console.log(`\n=== ${nome} (dadi ${dadi.join('-')}): migliore ${lista[0].mossa}`);
  for (const altra of confronti) {
    const i = typeof altra === 'number' ? altra : lista.findIndex(m => m.mossa === altra);
    if (i < 0 || i >= lista.length) { console.log('  (mossa non trovata: ' + altra + ')'); continue; }
    const m = lista[i];
    const b1 = R.applicaNotazione(b, 0, lista[0].mossa), b2 = R.applicaNotazione(b, 0, m.mossa);
    const t0 = performance.now();
    const s = Sp.confronta(b, b1, b2, 0, lista[0].prob, m.prob);
    const ms = performance.now() - t0;
    console.log(`  contro ${m.mossa} (${(m.eq - lista[0].eq).toFixed(3)}), ${ms.toFixed(0)} ms`);
    for (const t of s.pro) console.log('   + ' + t);
    for (const t of s.contro) console.log('   − ' + t);
    console.log('   ' + s.prob);
  }
}

globalThis.require = require;
globalThis.__dirname = MOTORE;
globalThis.Module = {
  locateFile: p => path.join(MOTORE, p),
  print: l => righe.push(l),
  printErr: l => righe.push(l),
  stdin: () => null,
  onRuntimeInitialized() {
    Module._start();
    ['set player 0 human', 'set player 1 human', 'set evaluation chequerplay evaluation plies 2'].forEach(cmd);
    const ini = [lato(START), lato(START)];
    prova('Apertura', ini, [3, 1], ['13/10 6/5', '24/21 6/5', '24/20']);
    prova('Apertura', ini, [6, 4], [3, 6]);
    prova('Apertura', ini, [5, 5], [1, 2]);
    // colpo possibile: l'avversario ha un pedina scoperta sul suo punto 5 (il mio 20)
    prova('Colpire o no', [lato(START), lato({ 6: 4, 8: 3, 13: 5, 24: 2, 5: 1 })], [4, 2], [1, 2, 3]);
    // attacco con avversario sulla barra
    prova('Avversario sulla barra', [lato({ 6: 3, 5: 2, 4: 2, 8: 3, 13: 3, 24: 2 }), lato({ bar: 1, 6: 5, 8: 3, 13: 4, 21: 2 })], [3, 1], [1, 2]);
    // dallo screenshot dell'utente: due pedine sul 21 contro la casa del bot, 5-5 (giocato 21/1)
    prova('Uscire dal contatto', [lato({ 21: 2, 7: 1, 6: 2, 5: 2, 4: 3, 3: 3, 2: 1, 1: 1 }), lato({ 6: 5, 5: 5, 3: 2, 2: 3 })], [5, 5], ['21/1', '21/11(2)']);
    process.exit(0);
  },
};
vm.runInThisContext(fs.readFileSync(path.join(MOTORE, 'gnubg.js'), 'utf8'));
