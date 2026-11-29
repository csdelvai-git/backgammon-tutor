// Regole del backgammon: posizione, mosse legali, notazione, XGID per gnubg.
// Funziona sia nel browser (window.Regole) sia in Node (module.exports).
//
// Posizione: b = [lato0, lato1]; lato[i] = pedine del giocatore sul suo punto i+1 (i = 0..23),
// lato[24] = pedine sulla barra. Ogni giocatore conta i punti dal proprio lato (1 = casa, 24 = partenza).
// Giocatore 0 = umano (sotto), giocatore 1 = bot. Nei passi: 25 = barra, 0 = fuori.
(function (root) {
  'use strict';

  function iniziale() {
    const lato = () => { const a = new Array(25).fill(0); a[5] = 5; a[7] = 3; a[12] = 5; a[23] = 2; return a; };
    return [lato(), lato()];
  }
  const clona = b => [b[0].slice(), b[1].slice()];
  const fuori = (b, p) => 15 - b[p].reduce((s, x) => s + x, 0);
  const pip = (b, p) => b[p].reduce((s, x, i) => s + x * (i + 1), 0);
  const chiave = (b, p) => b[p].join(',') + '|' + b[1 - p].join(',');
  function tuttiInCasa(b, p) { for (let i = 6; i < 25; i++) if (b[p][i]) return false; return true; }
  // indice nel lato avversario del mio punto a (1..24)
  const opp = a => 24 - a;

  // Passi singoli possibili con il dado d: [da, a]
  function passiPossibili(b, p, d) {
    const mio = b[p], suo = b[1 - p], res = [];
    if (mio[24] > 0) {
      const a = 25 - d;
      if (suo[opp(a)] < 2) res.push([25, a]);
      return res;
    }
    const casa = tuttiInCasa(b, p);
    for (let da = 24; da >= 1; da--) {
      if (!mio[da - 1]) continue;
      const a = da - d;
      if (a >= 1) {
        if (suo[opp(a)] < 2) res.push([da, a]);
      } else if (casa) {
        if (a === 0) res.push([da, 0]);
        else {
          let alto = false;
          for (let i = da; i < 6; i++) if (mio[i]) { alto = true; break; }
          if (!alto) res.push([da, 0]);
        }
      }
    }
    return res;
  }

  // Esegue un passo; restituisce true se ha colpito una pedina avversaria.
  function applica(b, p, da, a) {
    const mio = b[p], suo = b[1 - p];
    mio[da === 25 ? 24 : da - 1]--;
    if (a === 0) return false;
    mio[a - 1]++;
    const j = opp(a);
    if (suo[j] === 1) { suo[j] = 0; suo[24]++; return true; }
    return false;
  }

  // Tutte le sequenze legali (in ogni ordine) e le mosse distinte per posizione risultante.
  function mosseLegali(b, p, d1, d2) {
    const dadi = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];
    const seq = [];
    let maxLen = 0;
    (function rec(bb, rest, passi) {
      let mosso = false;
      const provati = new Set();
      for (let k = 0; k < rest.length; k++) {
        const d = rest[k];
        if (provati.has(d)) continue;
        provati.add(d);
        for (const [da, a] of passiPossibili(bb, p, d)) {
          mosso = true;
          const nb = clona(bb);
          const colpo = applica(nb, p, da, a);
          rec(nb, rest.slice(0, k).concat(rest.slice(k + 1)), passi.concat([{ da, a, dado: d, colpo }]));
        }
      }
      if (!mosso) {
        seq.push({ passi, b: bb });
        if (passi.length > maxLen) maxLen = passi.length;
      }
    })(clona(b), dadi, []);
    let valide = seq.filter(s => s.passi.length === maxLen);
    if (maxLen === 1 && d1 !== d2) {
      const grande = Math.max(d1, d2);
      if (valide.some(s => s.passi[0].dado === grande)) valide = valide.filter(s => s.passi[0].dado === grande);
    }
    const perChiave = new Map();
    for (const s of valide) {
      const k = chiave(s.b, p);
      if (!perChiave.has(k)) perChiave.set(k, { passi: s.passi, b: s.b, chiave: k });
    }
    return { sequenze: valide, mosse: [...perChiave.values()], lunghezza: maxLen };
  }

  // Notazione stile gnubg: "24/18 13/9", "8/5*(2)", "bar/20*/14", "6/off".
  const nomePunto = x => (x === 25 ? 'bar' : x === 0 ? 'off' : String(x));
  function notazione(passi) {
    // come gnubg: passi ordinati per partenza e arrivo decrescenti, poi unione dei percorsi della stessa pedina
    const ordinati = passi.map(s => ({ ...s })).sort((x, y) => (y.da - x.da) || (y.a - x.a));
    // il colpo su un punto va attribuito al primo passo (in quest'ordine) che vi arriva
    for (const s of ordinati.filter(s => s.colpo)) {
      s.colpo = false;
      ordinati.find(t => t.a === s.a).colpo = true;
    }
    const usato = new Array(ordinati.length).fill(false);
    const percorsi = [];
    for (let i = 0; i < ordinati.length; i++) {
      if (usato[i]) continue;
      usato[i] = true;
      const pc = [{ x: ordinati[i].da, colpo: false }, { x: ordinati[i].a, colpo: ordinati[i].colpo }];
      for (let j = i + 1; j < ordinati.length; j++) {
        const fine = pc[pc.length - 1].x;
        if (!usato[j] && fine !== 0 && ordinati[j].da === fine) {
          usato[j] = true;
          pc.push({ x: ordinati[j].a, colpo: ordinati[j].colpo });
        }
      }
      percorsi.push(pc);
    }
    // raggruppa i percorsi con la stessa partenza e arrivo: "13/7(2)", "24/22*(2)"
    const gruppi = [];
    for (const pc of percorsi) {
      const da = pc[0].x, a = pc[pc.length - 1].x;
      const g = gruppi.find(g => g.da === da && g.a === a);
      if (g) { g.n++; if (pc.some(s => s.colpo) && !g.pc.some(s => s.colpo)) g.pc = pc; } else gruppi.push({ da, a, pc, n: 1 });
    }
    return gruppi.map(({ pc, n }) => {
      const parti = [nomePunto(pc[0].x)];
      for (let i = 1; i < pc.length; i++) {
        if (i === pc.length - 1 || pc[i].colpo) parti.push(nomePunto(pc[i].x) + (pc[i].colpo ? '*' : ''));
      }
      return parti.join('/') + (n > 1 ? `(${n})` : '');
    }).join(' ');
  }

  // Applica una mossa scritta in notazione gnubg; restituisce la nuova posizione o null.
  function applicaNotazione(b, p, testo) {
    const r = passiDaNotazione(b, p, testo);
    return r ? r.b : null;
  }
  // Come sopra, ma restituisce anche i singoli passi ({ da, a, colpo }), per disegnare le frecce.
  function passiDaNotazione(b, p, testo) {
    const nb = clona(b), passi = [];
    const val = s => (s === 'bar' ? 25 : s === 'off' ? 0 : parseInt(s, 10));
    for (const tok of testo.trim().split(/\s+/)) {
      if (!tok) continue;
      const m = tok.match(/^(.*?)(?:\((\d)\))?$/);
      const volte = m[2] ? +m[2] : 1;
      const punti = m[1].split('/').map(x => val(x.replace('*', '')));
      if (punti.some(x => isNaN(x))) return null;
      for (let v = 0; v < volte; v++) {
        for (let i = 0; i + 1 < punti.length; i++) {
          const da = punti[i], a = punti[i + 1];
          if (nb[p][da === 25 ? 24 : da - 1] <= 0) return null;
          passi.push({ da, a, colpo: applica(nb, p, da, a) });
        }
      }
    }
    return { b: nb, passi };
  }

  // XGID dal punto di vista del giocatore p (maiuscole = p, che è di turno).
  // cubo: valore (1, 2, 4...); proprietario: -1 centrato, altrimenti indice giocatore.
  function xgid(b, p, { dadi = null, cubo = 1, proprietario = -1, punteggio = [0, 0], lunghezza = 0, crawford = false, jacoby = true } = {}) {
    const s = new Array(26).fill('-');
    const mio = b[p], suo = b[1 - p];
    const lettera = (n, base) => String.fromCharCode(base + n);
    for (let i = 0; i < 24; i++) {
      if (mio[i]) s[i + 1] = lettera(mio[i], 64);
      if (suo[i]) s[24 - i] = lettera(suo[i], 96);
    }
    if (mio[24]) s[25] = lettera(mio[24], 64);
    if (suo[24]) s[0] = lettera(suo[24], 96);
    const logCubo = Math.round(Math.log2(cubo));
    const prop = proprietario === -1 ? 0 : proprietario === p ? 1 : -1;
    const d = dadi ? `${dadi[0]}${dadi[1]}` : '00';
    const regole = lunghezza > 0 ? (crawford ? 1 : 0) : (jacoby ? 1 : 0);
    return `XGID=${s.join('')}:${logCubo}:${prop}:1:${d}:${punteggio[p]}:${punteggio[1 - p]}:${regole}:${lunghezza}:10`;
  }

  // Punti vinti a fine partita da chi ha tolto tutte le pedine (vincitore v).
  function valoreVittoria(b, v) {
    const l = 1 - v;
    if (fuori(b, l) > 0) return 1;
    // backgammon: perdente con pedine sulla barra o nella casa del vincitore (suoi punti 19..24)
    for (let i = 18; i < 25; i++) if (b[l][i]) return 3;
    return 2;
  }

  const api = { iniziale, clona, fuori, pip, chiave, passiPossibili, applica, mosseLegali, notazione, applicaNotazione, passiDaNotazione, xgid, valoreVittoria, tuttiInCasa };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Regole = api;
})(typeof self !== 'undefined' ? self : this);
