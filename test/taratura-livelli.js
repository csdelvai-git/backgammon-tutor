// Taratura dei livelli del bot: misura l'errore medio per mossa e per decisione di cubo
// di ogni livello e lo converte in un rating stile FIBS con la formula usata da gnubg
// (Kees van den Doel): rating = 2050 − (8798 + 25526/N)·EPM − (863 − 519/N)·EPC, con N = 7.
// Riferimento: gnubg a 3-ply per le mosse, 2-ply per il cubo.
// Uso: node gioca/test/taratura-livelli.js [numero posizioni]
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const R = require('../js/regole.js');
const P = require('../js/gnubg-parse.js');

const MOTORE = path.join(__dirname, '..', 'motore');
const N_POS = +(process.argv[2] || 250);
const N_MATCH = 7;
const rating = (epm, epc) => 2050 - (8798 + 25526 / N_MATCH) * epm - (863 - 519 / N_MATCH) * epc;
const SIGMA = [0, 0.01, 0.015, 0.02, 0.025, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.1, 0.12, 0.15];
const ESTRAZIONI = 60;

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
let seme = 4242;
const caso = () => ((seme = (seme * 1103515245 + 12345) % 2147483648) / 2147483648);
const dado = () => 1 + Math.floor(caso() * 6);
function gauss() { let u = 0, v = 0; while (!u) u = caso(); while (!v) v = caso(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

function lista(b, p, dadi, ply) {
  cmd(`set evaluation chequerplay evaluation plies ${ply}`);
  cmd('set xgid ' + R.xgid(b, p, { dadi }));
  return P.mosse(cmd('hint 9999')).map(m => ({ ...m, chiave: R.chiave(R.applicaNotazione(b, p, m.mossa), p) }));
}
function cubo(b, p, ply) {
  cmd(`set evaluation cubedecision evaluation plies ${ply}`);
  cmd('set xgid ' + R.xgid(b, p, {}));
  return P.cubo(cmd('hint'));
}

function main() {
  // 1. posizioni realistiche: partite in cui entrambi giocano la mossa migliore a 0-ply
  const posizioni = [];
  const preTiro = [];
  while (posizioni.length < N_POS) {
    let b = R.iniziale(), p = 0;
    for (let t = 0; t < 200 && R.fuori(b, 0) < 15 && R.fuori(b, 1) < 15; t++) {
      preTiro.push({ b: R.clona(b), p });
      const d = [dado(), dado()];
      const { mosse } = R.mosseLegali(b, p, d[0], d[1]);
      if (mosse.length > 1) {
        posizioni.push({ b: R.clona(b), p, d });
        const l0 = lista(b, p, d, 0);
        b = R.applicaNotazione(b, p, l0[0].mossa);
      } else if (mosse.length === 1) b = mosse[0].b;
      p = 1 - p;
    }
  }
  console.log(`Posizioni con scelta: ${posizioni.length}; posizioni prima del tiro: ${preTiro.length}`);

  // 2. errori sulle mosse
  const errTop = [], errExt = [], errSigma = SIGMA.map(() => []);
  const t0 = Date.now();
  posizioni.slice(0, N_POS).forEach((x, i) => {
    const rif = lista(x.b, x.p, x.d, 3);
    const eqRif = new Map(rif.map(m => [m.chiave, m.eq]));
    const best = rif[0].eq;
    const err = k => Math.max(0, best - (eqRif.has(k) ? eqRif.get(k) : best));
    const l2 = lista(x.b, x.p, x.d, 2), l0 = lista(x.b, x.p, x.d, 0);
    errExt.push(err(l2[0].chiave));
    errTop.push(err(l0[0].chiave));
    SIGMA.forEach((s, j) => {
      let somma = 0;
      for (let k = 0; k < ESTRAZIONI; k++) {
        let scelta = null, v = -Infinity;
        for (const m of l0) { const w = m.eq + gauss() * s; if (w > v) { v = w; scelta = m; } }
        somma += err(scelta.chiave);
      }
      errSigma[j].push(somma / ESTRAZIONI);
    });
    if ((i + 1) % 50 === 0) console.log(`  ${i + 1} posizioni (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  });
  const media = a => a.reduce((s, x) => s + x, 0) / a.length;

  // 3. errori sul cubo (decisioni vicine o raddoppi), riferimento 2-ply
  const cubi = [];
  for (const x of preTiro) {
    if (cubi.length >= 400) break;
    if (!(x.b[0].some((n, i) => n && i > 5) || x.b[1].some((n, i) => n && i > 5))) continue;
    const c = cubo(x.b, x.p, 2);
    if (!c) continue;
    const conR = Math.min(c.dt, c.dp);
    if (Math.abs(conR - c.nd) < 0.16 || c.raddoppiare) cubi.push(c);
  }
  const errCubo = s => {
    let tot = 0, n = 0;
    for (const c of cubi) {
      for (let k = 0; k < 20; k++) {
        const nn = () => gauss() * s * 1.5;
        const raddoppia = s ? Math.min(c.dt + nn(), c.dp) > c.nd + nn() : c.raddoppiare;
        const conR = Math.min(c.dt, c.dp);
        tot += raddoppia ? Math.max(0, c.nd - conR) : Math.max(0, conR - c.nd);
        n++;
        if (c.raddoppiare) { // risposta a un raddoppio
          const accetta = s ? c.dt + gauss() * s * 1.5 <= c.dp : c.accettare;
          tot += accetta === c.accettare ? 0 : Math.abs(c.dt - c.dp);
          n++;
        }
      }
    }
    return tot / n;
  };
  console.log(`Decisioni di cubo vicine: ${cubi.length}\n`);

  const riga = (nome, epm, epc) => console.log(`${nome.padEnd(22)} EPM ${(epm * 1000).toFixed(1).padStart(5)} mEMG   EPC ${(epc * 1000).toFixed(1).padStart(6)}   rating ≈ ${rating(epm, epc).toFixed(0)}`);
  riga('2-ply (Extreme)', media(errExt), 0);
  riga('0-ply (Top)', media(errTop), errCubo(0));
  SIGMA.forEach((s, j) => riga(`0-ply rumore ${s}`, media(errSigma[j]), errCubo(s)));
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
    ['set player 0 human', 'set player 1 human'].forEach(cmd);
    main();
    process.exit(0);
  },
};
vm.runInThisContext(fs.readFileSync(path.join(MOTORE, 'gnubg.js'), 'utf8'));
