// Web Worker: carica GNU Backgammon (WebAssembly) e risponde alle richieste di analisi.
// Messaggi in ingresso: { id, tipo: 'mosse' | 'cubo', xgid, ply } oppure { id, tipo: 'rollout', xgid, prove, tronca, cuboNorm }
// Risposta: { id, ok, risultato | errore, ms }
/* global Module, GnubgParse */
let righeGnubg = [];
let pronto = false;
const coda = [];
let plyMosse = -1, plyCubo = -1, impRollout = '';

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

const tabelleMET = new Map();
function tabellaMET(lunghezza) {
  if (!tabelleMET.has(lunghezza)) {
    const t = GnubgParse.tabellaMET(comando(`show matchequitytable ${lunghezza}`));
    if (!t) throw new Error('Tabella delle equity del match non leggibile');
    tabelleMET.set(lunghezza, t);
  }
  return tabelleMET.get(lunghezza);
}

// Rollout della posizione (chi è di turno deve ancora tirare): probabilità, equity e deviazioni standard.
// eqCubo è l'equity cubeful normalizzata al cubo cuboNorm (di base quello dell'XGID), come nell'analisi del cubo.
function rollout(msg) {
  const imp = `${msg.prove}/${msg.tronca}`;
  if (imp !== impRollout) {
    comando(`set rollout trials ${msg.prove}`);
    comando(`set rollout truncation enable ${msg.tronca ? 'on' : 'off'}`);
    if (msg.tronca) comando(`set rollout truncation plies ${msg.tronca}`);
    impRollout = imp;
  }
  const imposta = comando('set xgid ' + msg.xgid);
  if (/Not a valid XGID/i.test(imposta)) throw new Error('XGID non valido: ' + msg.xgid);
  const testo = comando('rollout');
  const m = testo.match(/RISULTATO_ROLLOUT ([^\n]+)/);
  if (!m) throw new Error('Rollout non riuscito');
  const v = m[1].trim().split(/\s+/).map(Number);
  // XGID come lo scrive Regole.xgid: cubo (log2), ..., punteggio di chi è di turno, dell'avversario, regole, lunghezza
  const f = msg.xgid.replace(/^XGID=/, '').split(':');
  const cubo = 2 ** +f[1], lunghezza = +f[8], norm = msg.cuboNorm || cubo;
  let eqCubo, sdEqCubo;
  if (lunghezza > 0) {
    // nel match gnubg restituisce la probabilità di vincere il match: va convertita
    const s = GnubgParse.scalaMatch(tabellaMET(lunghezza), lunghezza - +f[5], lunghezza - +f[6], norm, +f[7] === 1);
    eqCubo = s.eq(v[6]); sdEqCubo = s.sd(v[13]);
  } else {
    // in money l'equity è normalizzata al cubo della posizione
    eqCubo = v[6] * cubo / norm; sdEqCubo = v[13] * cubo / norm;
  }
  return { vince: v[0], vinceGammon: v[1], vinceBg: v[2], perdeGammon: v[3], perdeBg: v[4], eq: v[5], eqCubo, sdEqCubo, sdVince: v[7], prove: v[14] };
}

function esegui(msg) {
  const t0 = performance.now();
  if (msg.tipo === 'rollout') {
    try { postMessage({ id: msg.id, ok: true, risultato: rollout(msg), ms: performance.now() - t0 }); }
    catch (e) { postMessage({ id: msg.id, ok: false, errore: String(e && e.message || e), ms: performance.now() - t0 }); }
    return;
  }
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
