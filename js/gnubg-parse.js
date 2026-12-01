// Lettura dell'output testuale di gnubg ("hint") in oggetti JavaScript.
(function (root) {
  'use strict';

  const PROB = /^\s*(\d\.\d+)\s+(\d\.\d+)\s+(\d\.\d+)\s+-\s+(\d\.\d+)\s+(\d\.\d+)\s+(\d\.\d+)/;
  const probabilita = m => ({ vince: +m[1], vinceGammon: +m[2], vinceBg: +m[3], perde: +m[4], perdeGammon: +m[5], perdeBg: +m[6] });

  // Lista delle mosse: [{ mossa, eq, ply, prob }], dalla migliore.
  function mosse(testo) {
    const righe = testo.split('\n');
    const out = [];
    for (let i = 0; i < righe.length; i++) {
      const m = righe[i].match(/^\s*\*?\s*(\d+)\.\s+Cube\w+\s+(\d+)-ply\s+(.+?)\s+Eq\.:\s*([+-]?\d+\.\d+)/);
      if (!m) continue;
      const p = (righe[i + 1] || '').match(PROB);
      out.push({ mossa: m[3].trim(), ply: +m[2], eq: +m[4], prob: p ? probabilita(p) : null });
    }
    return out;
  }

  // Analisi del cubo: equity (dal punto di vista di chi può raddoppiare) e decisioni corrette.
  function cubo(testo) {
    const r = { nd: null, dt: null, dp: null, prob: null, azione: null };
    const righe = testo.split('\n');
    for (let i = 0; i < righe.length; i++) {
      const l = righe[i];
      if (/cubeless equity/.test(l)) {
        const p = (righe[i + 1] || '').match(PROB);
        if (p) r.prob = probabilita(p);
      }
      const m = l.match(/^\s*\d\.\s+(.+?)\s{2,}([+-]?\d+\.\d+)/);
      if (m) {
        const t = m[1].toLowerCase();
        if (t.startsWith('no ')) r.nd = +m[2];
        else if (t.includes('take')) r.dt = +m[2];
        else if (t.includes('pass')) r.dp = +m[2];
      }
      const a = l.match(/Proper cube action:\s*(.+)$/);
      if (a) r.azione = a[1].trim();
    }
    if (r.nd === null || r.dt === null || r.dp === null) return null;
    const conRaddoppio = Math.min(r.dt, r.dp);
    r.raddoppiare = conRaddoppio > r.nd;
    r.accettare = r.dt <= r.dp;
    r.troppoForte = !r.raddoppiare && r.nd > r.dp && r.dt > r.dp;
    r.facoltativo = /optional/i.test(r.azione || '');
    return r;
  }

  // Testo in italiano della decisione corretta.
  function descriviCubo(c) {
    if (!c) return '';
    const risp = c.accettare ? 'accetta' : 'passa';
    if (c.facoltativo) return `Raddoppio facoltativo, ${risp}`;
    if (c.raddoppiare) return `Raddoppia, ${risp}`;
    if (c.troppoForte) return 'Troppo forte per raddoppiare: gioca per il gammon';
    return `Non raddoppiare (l'avversario ${c.accettare ? 'accetterebbe' : 'passerebbe'})`;
  }

  // Tabella delle equity del match da "show matchequitytable N" (valori in percentuale, colonne a blocchi).
  // pre[i][j]: probabilità di vincere il match di chi è a i+1 punti dalla fine contro chi è a j+1;
  // pc[k]: probabilità di chi è a k+1 punti dopo il Crawford, contro l'avversario a 1 punto.
  function tabellaMET(testo) {
    const t = { pre: [], pc: [] };
    let sezione = null, colonne = [];
    for (const l of testo.split('\n')) {
      if (/^Pre-Crawford/.test(l)) { sezione = 'pre'; continue; }
      if (/^Post-Crawford table for player 0/.test(l)) { sezione = 'pc'; continue; }
      if (/^Post-Crawford/.test(l)) { sezione = null; continue; }
      if (!sezione) continue;
      if (/^\s+(\d+-away\s*)+$/.test(l)) { colonne = l.trim().split(/\s+/).map(c => parseInt(c, 10) - 1); continue; }
      const m = l.match(/^\s*(\d+)-away\s+(.+)$/);
      if (!m) continue;
      const valori = m[2].trim().split(/\s+/).map(v => +v / 100);
      if (sezione === 'pc') { valori.forEach((v, k) => { t.pc[colonne[k]] = v; }); continue; }
      const riga = (t.pre[+m[1] - 1] = t.pre[+m[1] - 1] || []);
      valori.forEach((v, k) => { riga[colonne[k]] = v; });
    }
    return t.pre.length ? t : null;
  }

  // Nel match gnubg dà l'equity "cubeful" dei rollout come probabilità di vincere il match (MWC).
  // La riporta a equity normalizzata come fa gnubg (mwc2eq/getME): -1 = perdere n punti, +1 = vincerli.
  // a, o: punti che mancano a chi è di turno e all'avversario; postCrawford: Crawford o qualcuno a 1 punto.
  function mwcDopo(t, a, o, n, vince, postCrawford) {
    if (vince) a -= n; else o -= n;
    if (a <= 0) return 1;
    if (o <= 0) return 0;
    if (postCrawford) return a === 1 ? 1 - t.pc[o - 1] : t.pc[a - 1];
    return t.pre[a - 1][o - 1];
  }
  function scalaMatch(t, a, o, n, crawford) {
    const pc = crawford || a === 1 || o === 1;
    const vinci = mwcDopo(t, a, o, n, true, pc), perdi = mwcDopo(t, a, o, n, false, pc);
    return { eq: mwc => 2 * (mwc - perdi) / (vinci - perdi) - 1, sd: sd => 2 * sd / (vinci - perdi) };
  }

  const api = { mosse, cubo, descriviCubo, tabellaMET, scalaMatch };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GnubgParse = api;
})(typeof self !== 'undefined' ? self : this);
