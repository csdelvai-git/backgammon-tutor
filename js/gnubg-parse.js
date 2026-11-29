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

  const api = { mosse, cubo, descriviCubo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GnubgParse = api;
})(typeof self !== 'undefined' ? self : this);
