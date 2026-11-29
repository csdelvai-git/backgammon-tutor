// Verifica le regole (mosse legali, XGID, notazione) confrontandole con gnubg su partite casuali.
// Uso: node gioca/test/confronto-gnubg.js [numero partite]
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const R = require('../js/regole.js');
const P = require('../js/gnubg-parse.js');

const MOTORE = path.join(__dirname, '..', 'motore');
const PARTITE = +(process.argv[2] || 30);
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

// generatore pseudo-casuale riproducibile
let seme = 12345;
const caso = () => ((seme = (seme * 1103515245 + 12345) % 2147483648) / 2147483648);
const dado = () => 1 + Math.floor(caso() * 6);

function prova() {
  let posizioni = 0, errori = 0, notazioniDiverse = 0, cubi = 0, esempiNotazione = [];
  const visti = { colpi: 0, barra: 0, uscite: 0, doppi: 0, nessuna: 0, una: 0, soloUnDado: 0 };
  for (let g = 0; g < PARTITE; g++) {
    let b = R.iniziale();
    let p = g % 2;
    for (let t = 0; t < 400; t++) {
      if (R.fuori(b, 0) === 15 || R.fuori(b, 1) === 15) break;
      const d1 = dado(), d2 = dado();
      const { mosse, lunghezza } = R.mosseLegali(b, p, d1, d2);
      const id = R.xgid(b, p, { dadi: [d1, d2] });
      cmd('set xgid ' + id);
      const testo = cmd('hint 9999');
      posizioni++;
      if (d1 === d2) visti.doppi++;
      if (b[p][24]) visti.barra++;
      if (R.tuttiInCasa(b, p)) visti.uscite++;
      if (!mosse.length || lunghezza === 0) visti.nessuna++;
      if (mosse.length === 1) visti.una++;
      if (lunghezza === 1 && d1 !== d2) visti.soloUnDado++;

      const mie = new Map(mosse.filter(m => m.passi.length).map(m => [m.chiave, m]));
      const sue = new Map();
      if (/no legal moves/i.test(testo)) {
        // nessuna mossa per gnubg
      } else {
        for (const m of P.mosse(testo)) {
          const nb = R.applicaNotazione(b, p, m.mossa);
          if (!nb) { console.log('notazione non applicabile', id, m.mossa); errori++; continue; }
          sue.set(R.chiave(nb, p), m.mossa);
        }
      }
      const mancanti = [...sue.keys()].filter(k => !mie.has(k));
      const inPiu = [...mie.keys()].filter(k => !sue.has(k));
      if (mancanti.length || inPiu.length) {
        errori++;
        if (errori <= 5) {
          console.log(`\nDIFFERENZA ${id} dadi ${d1}${d2}: mie ${mie.size}, gnubg ${sue.size}`);
          console.log('  gnubg ha in più:', mancanti.map(k => sue.get(k)).join(' | '));
          console.log('  io ho in più:', inPiu.map(k => R.notazione(mie.get(k).passi)).join(' | '));
        }
      }
      for (const [k, n] of sue) {
        if (!mie.has(k)) continue;
        const mia = R.notazione(mie.get(k).passi);
        if (mia !== n) { notazioniDiverse++; if (esempiNotazione.length < 8) esempiNotazione.push(`${n}  ≠  ${mia}`); }
      }
      for (const m of mie.values()) if (m.passi.some(s => s.colpo)) { visti.colpi++; break; }

      // ogni tanto, verifica la lettura dell'analisi del cubo
      if (posizioni % 25 === 0) {
        cmd('set xgid ' + R.xgid(b, p, {}));
        const c = P.cubo(cmd('hint'));
        if (!c) { console.log('cubo non letto', R.xgid(b, p, {})); errori++; } else cubi++;
      }

      // mossa casuale e cambio turno
      if (mosse.length && mosse[0].passi.length) b = mosse[Math.floor(caso() * mosse.length)].b;
      p = 1 - p;
    }
  }
  console.log(`\nPosizioni confrontate: ${posizioni}, differenze: ${errori}, analisi cubo lette: ${cubi}`);
  console.log('Casi coperti:', JSON.stringify(visti));
  console.log(`Notazioni diverse da gnubg (solo estetica): ${notazioniDiverse}`);
  if (esempiNotazione.length) console.log('  es.: ' + esempiNotazione.join('\n       '));
  return errori;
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
    for (const c of ['set player 0 human', 'set player 1 human', 'set evaluation chequerplay evaluation plies 0', 'set evaluation cubedecision evaluation plies 0']) cmd(c);
    const t0 = Date.now();
    const errori = prova();
    console.log(`Tempo: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    process.exit(errori ? 1 : 0);
  },
};
vm.runInThisContext(fs.readFileSync(path.join(MOTORE, 'gnubg.js'), 'utf8'));
