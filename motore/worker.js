// Web Worker: carica GNU Backgammon (WebAssembly) e risponde alle richieste di analisi.
// Messaggi in ingresso: { id, tipo: 'mosse' | 'cubo', xgid, ply }
// Risposta: { id, ok, risultato | errore, ms }
/* global Module, GnubgParse */
let righeGnubg = [];
let pronto = false;
const coda = [];
let plyMosse = -1, plyCubo = -1;

function comando(c) {
  righeGnubg = [];
  const len = c.length + 1;
  const buf = Module._malloc(len);
  for (let i = 0; i < c.length; i++) Module.setValue(buf + i, c.charCodeAt(i), 'i8');
  Module.setValue(buf + c.length, 0, 'i8');
  Module._run_command(buf);
  Module._free(buf);
  return righeGnubg.filter(l => !l.startsWith('board:')).join('\n');
}

function esegui(msg) {
  const t0 = performance.now();
  try {
    if (msg.tipo === 'mosse' && msg.ply !== plyMosse) { comando(`set evaluation chequerplay evaluation plies ${msg.ply}`); plyMosse = msg.ply; }
    if (msg.tipo === 'cubo' && msg.ply !== plyCubo) { comando(`set evaluation cubedecision evaluation plies ${msg.ply}`); plyCubo = msg.ply; }
    const imp = comando('set xgid ' + msg.xgid);
    if (/Not a valid XGID/i.test(imp)) throw new Error('XGID non valido: ' + msg.xgid);
    const testo = comando(msg.tipo === 'mosse' ? 'hint 9999' : 'hint');
    const risultato = msg.tipo === 'mosse' ? GnubgParse.mosse(testo) : GnubgParse.cubo(testo);
    postMessage({ id: msg.id, ok: true, risultato, testo: msg.conTesto ? testo : undefined, ms: performance.now() - t0 });
  } catch (e) {
    postMessage({ id: msg.id, ok: false, errore: String(e && e.message || e), ms: performance.now() - t0 });
  }
}

onmessage = e => { if (pronto) esegui(e.data); else coda.push(e.data); };

var Module = {
  locateFile: p => p,
  print: l => righeGnubg.push(l),
  printErr: l => righeGnubg.push(l),
  stdin: () => null,
  onRuntimeInitialized() {
    Module._start();
    comando('set player 0 human');
    comando('set player 1 human');
    pronto = true;
    postMessage({ pronto: true });
    while (coda.length) esegui(coda.shift());
  },
};
importScripts('../js/gnubg-parse.js', 'gnubg.js');
