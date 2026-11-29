// Spiegazioni delle mosse: confronta la posizione dopo la mossa migliore con quella dopo la tua
// e descrive le differenze misurabili (contatto, tiri che colpiscono, punti fatti, prime, barra, potenziale).
// Funziona sia nel browser (window.Spiega) sia in Node (module.exports).
(function (root) {
  'use strict';
  const R = root.Regole || (typeof require !== 'undefined' ? require('./regole.js') : null);

  // Tutti i 21 tiri distinti con il loro peso su 36.
  const TIRI = [];
  for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) TIRI.push([a, b, a === b ? 1 : 2]);

  const fatti = (b, p) => { const s = new Set(); for (let i = 0; i < 24; i++) if (b[p][i] >= 2) s.add(i + 1); return s; };
  // Il prime più lungo: punti fatti consecutivi.
  function blocco(b, p) {
    let migliore = { lung: 0, da: 0, a: 0 }, inizio = 0, lung = 0;
    for (let q = 1; q <= 24; q++) {
      if (b[p][q - 1] >= 2) { if (!lung) inizio = q; lung++; if (lung > migliore.lung) migliore = { lung, da: inizio, a: q }; } else lung = 0;
    }
    return migliore;
  }
  const puntiCasa = (b, p) => { let n = 0; for (let i = 0; i < 6; i++) if (b[p][i] >= 2) n++; return n; };
  const arretrate = (b, p) => { let n = b[p][24]; for (let i = 18; i < 24; i++) n += b[p][i]; return n; };
  // C'è ancora contatto (qualcuno deve ancora superare l'altro)?
  function contatto(b) {
    const piuLontano = p => { if (b[p][24]) return 25; for (let i = 23; i >= 0; i--) if (b[p][i]) return i + 1; return 0; };
    return piuLontano(0) + piuLontano(1) > 25;
  }
  // L'avversario ha ancora pedine che devono passare davanti al mio punto q (o sulla barra)?
  // Solo allora quel punto (o un prime che finisce lì) gli fa da ostacolo.
  function avversarioDietro(b, p, q) {
    const o = 1 - p;
    if (b[o][24]) return true;
    for (let i = 0; i < 24; i++) if (b[o][i] && 24 - i < q) return true; // suo punto i+1 = mio punto 24-i
    return false;
  }
  // Casa avversaria forte (almeno 3 punti) o avversario ormai a fine corsa: allora gli conviene colpire anche in casa sua.
  const casaForte = (b, o) => puntiCasa(b, o) >= 3 || R.pip(b, o) <= 90;
  // Tiri (su 36) con cui l'avversario di p può colpire almeno una pedina scoperta di p.
  // Le pedine scoperte nella casa avversaria (punti 19-24) contano solo se colpirle lì gli conviene.
  function tiriCheColpiscono(b, p) {
    const o = 1 - p;
    if (!contatto(b)) return 0;
    const scoperte = [];
    const fino = casaForte(b, o) ? 24 : 18;
    for (let q = 1; q <= fino; q++) if (b[p][q - 1] === 1) scoperte.push(q);
    if (!scoperte.length) return 0;
    let n = 0;
    for (const [d1, d2, peso] of TIRI) {
      const { mosse } = R.mosseLegali(b, o, d1, d2);
      if (mosse.some(m => scoperte.some(q => m.b[p][q - 1] === 0))) n += peso;
    }
    return n;
  }
  // Per ogni punto chiave non ancora fatto: tiri (su 36) con cui p potrebbe farlo al prossimo turno
  // (a posizione invariata, cioè se l'avversario non interviene).
  function tiriPerFarePunti(b, p, punti) {
    const conta = new Map(punti.map(q => [q, 0]));
    if (!punti.length) return conta;
    for (const [d1, d2, peso] of TIRI) {
      const fattiOra = new Set();
      for (const m of R.mosseLegali(b, p, d1, d2).mosse) for (const q of punti) if (m.b[p][q - 1] >= 2) fattiOra.add(q);
      for (const q of fattiOra) conta.set(q, conta.get(q) + peso);
    }
    return conta;
  }

  const PESO_PUNTO = { 5: 3, 4: 2.4, 7: 2, 6: 2, 20: 2, 21: 1.8, 3: 1.5, 8: 1.2, 18: 1.2 };
  function nomePunto(q) {
    if (q === 5) return 'il punto 5, il più importante della casa';
    if (q === 4) return 'il punto 4, in casa';
    if (q === 7) return 'il bar point (7)';
    if (q === 18) return 'il bar point avversario (18)';
    if (q === 20) return 'il punto 20 (ancora sul punto 5 avversario)';
    if (q === 21) return 'il punto 21 (ancora sul punto 4 avversario)';
    if (q >= 19) return `il punto ${q} (ancora nella casa avversaria)`;
    if (q <= 6) return `il punto ${q}, in casa`;
    return `il punto ${q}`;
  }
  const elenco = a => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a[a.length - 1]);
  const pedine = n => (n === 1 ? '1 pedina' : `${n} pedine`);
  const pc = x => (x * 100).toFixed(1).replace('.', ',') + '%';
  // articolo con l'elisione giusta: "il 22,7%" ma "l'11,9%", "del 13,8%" ma "dell'8,5%"
  const vocale = x => { const n = Math.floor(x * 100 + 1e-9); return n === 1 || n === 8 || n === 11 || (n >= 80 && n <= 89); };
  const il = x => (vocale(x) ? "l'" : 'il ') + pc(x);
  const del = x => (vocale(x) ? "dell'" : 'del ') + pc(x);

  // Confronta due posizioni dopo la mossa (b1 = migliore, b2 = tua) dal punto di vista di p;
  // b0 è la posizione prima della mossa. prob1/prob2: probabilità di gnubg dopo ciascuna mossa.
  // Restituisce { pro: [...], contro: [...], prob: '...' }.
  function confronta(b0, b1, b2, p, prob1, prob2) {
    const o = 1 - p;
    const pro = [], contro = [];
    const aggiungi = (peso, testo) => (peso > 0 ? pro : contro).push({ peso: Math.abs(peso), testo });
    const c1 = contatto(b1), c2 = contatto(b2);
    const conContatto = c1 || c2;
    const corsa = bb => `nella corsa tu hai ${R.pip(bb, p)} pip, l'avversario ${R.pip(bb, o)} e tocca a lui`;

    // contatto rotto da una sola delle due mosse: è la differenza più importante
    if (c1 !== c2) {
      const t = tiriCheColpiscono(c1 ? b1 : b2, p);
      aggiungi(c1 ? -4 : 4, !c1
        ? `rompe il contatto: diventa una corsa e non puoi più essere colpito (${corsa(b1)})` + (t ? `; con la tua resti in contatto e l'avversario può colpirti con ${t} tiri su 36` : '')
        : `la tua rompe il contatto e diventa una corsa (${corsa(b2)})`);
    }

    if (conContatto) {
      // colpi: pedine avversarie mandate sulla barra
      const barra1 = b1[o][24], barra2 = b2[o][24];
      if (barra1 !== barra2) {
        const pip = Math.abs(R.pip(b1, o) - R.pip(b2, o));
        aggiungi((barra1 - barra2) * 3, barra1 > barra2
          ? `colpisce: manda ${pedine(barra1 - barra2)} dell'avversario sulla barra (gli costa ${pip} pip)`
          : `la tua colpisce ${pedine(barra2 - barra1)} dell'avversario`);
      }
      // tiri che ti colpiscono (se il contatto è rotto, è già detto sopra)
      const t1 = tiriCheColpiscono(b1, p), t2 = tiriCheColpiscono(b2, p);
      if (c1 === c2 && Math.abs(t1 - t2) >= 3) {
        aggiungi((t2 - t1) / 3.6, t1 < t2
          ? `è più sicura: l'avversario può colpirti con ${t1} tiri su 36, contro ${t2} con la tua`
          : `rischia di più: l'avversario può colpirti con ${t1} tiri su 36 (con la tua ${t2})`);
      }
      // punti fatti
      // contano solo i punti davanti a pedine avversarie che devono ancora passare
      const f0 = fatti(b0, p), f1 = fatti(b1, p), f2 = fatti(b2, p);
      const solo1 = [...f1].filter(q => !f2.has(q) && avversarioDietro(b1, p, q));
      const solo2 = [...f2].filter(q => !f1.has(q) && avversarioDietro(b2, p, q));
      const peso = qs => qs.reduce((s, q) => s + (PESO_PUNTO[q] || 0.8), 0);
      const nuovi1 = solo1.filter(q => !f0.has(q)), tenuti1 = solo1.filter(q => f0.has(q));
      const nuovi2 = solo2.filter(q => !f0.has(q)), tenuti2 = solo2.filter(q => f0.has(q));
      if (nuovi1.length) aggiungi(peso(nuovi1), `fa ${elenco(nuovi1.map(nomePunto))}`);
      if (tenuti1.length) aggiungi(peso(tenuti1), `tiene ${elenco(tenuti1.map(nomePunto))}, che la tua lascia`);
      if (nuovi2.length) aggiungi(-peso(nuovi2), `la tua fa ${elenco(nuovi2.map(nomePunto))}`);
      if (tenuti2.length) aggiungi(-peso(tenuti2), `la tua tiene ${elenco(tenuti2.map(nomePunto))}`);
      // prime: conta solo se l'avversario ha pedine dietro
      const primeUtile = bb => { const k = blocco(bb, p); return avversarioDietro(bb, p, k.a) ? k : { lung: 0, da: 0, a: 0 }; };
      const k1 = primeUtile(b1), k2 = primeUtile(b2);
      if (k1.lung !== k2.lung && Math.max(k1.lung, k2.lung) >= 3) {
        aggiungi((k1.lung - k2.lung) * 1.2, k1.lung > k2.lung
          ? `allunga il prime: ${k1.lung} punti consecutivi (dal ${k1.da} al ${k1.a}) contro ${k2.lung}`
          : `la tua ha un prime più lungo (${k2.lung} punti consecutivi contro ${k1.lung})`);
      }
      // casa chiusa contro pedine sulla barra
      if (b1[o][24] || b2[o][24]) {
        const c1 = puntiCasa(b1, p), c2 = puntiCasa(b2, p);
        if (c1 !== c2) aggiungi((c1 - c2) * 1.5, c1 > c2
          ? `chiude più punti in casa (${c1} contro ${c2}): l'avversario sulla barra rientra più difficilmente`
          : `la tua chiude più punti in casa (${c2} contro ${c1})`);
      }
      // pedine arretrate
      const a1 = arretrate(b1, p), a2 = arretrate(b2, p);
      if (c1 === c2 && a1 !== a2 && !(solo1.some(q => q >= 19) || solo2.some(q => q >= 19))) {
        aggiungi((a2 - a1) * 1, a1 < a2
          ? `porta avanti ${pedine(a2 - a1)} rimast${a2 - a1 === 1 ? 'a' : 'e'} indietro nella casa avversaria`
          : `lascia ${pedine(a1 - a2)} in più nella casa avversaria`);
      }
      // potenziale: tiri per fare un punto chiave al prossimo turno
      const chiave = [5, 4, 7, 6, 3, 8, 20, 21].filter(q => !f1.has(q) && !f2.has(q) && (avversarioDietro(b1, p, q) || avversarioDietro(b2, p, q)));
      const pot1 = tiriPerFarePunti(b1, p, chiave), pot2 = tiriPerFarePunti(b2, p, chiave);
      let migliore = null;
      for (const q of chiave) {
        const d = (pot1.get(q) - pot2.get(q)) * (PESO_PUNTO[q] || 1);
        if (!migliore || Math.abs(d) > Math.abs(migliore.d)) migliore = { q, d, n1: pot1.get(q), n2: pot2.get(q) };
      }
      if (migliore && Math.abs(migliore.n1 - migliore.n2) >= 4) {
        aggiungi(migliore.d / 6, migliore.n1 > migliore.n2
          ? `prepara ${nomePunto(migliore.q)}: al prossimo turno lo fai con ${migliore.n1} tiri su 36, contro ${migliore.n2} con la tua`
          : `la tua prepara meglio ${nomePunto(migliore.q)}: lo fa al prossimo turno con ${migliore.n2} tiri su 36, contro ${migliore.n1}`);
      }
    } else {
      // corsa: conta portare le pedine in casa presto e poi toglierle
      const u1 = R.fuori(b1, p), u2 = R.fuori(b2, p);
      if (u1 !== u2) aggiungi(u1 - u2, u1 > u2 ? `toglie ${pedine(u1 - u2)} in più` : `la tua toglie ${pedine(u2 - u1)} in più`);
      const fc = bb => { let n = bb[p][24]; for (let i = 6; i < 24; i++) n += bb[p][i]; return n; };
      const e1 = fc(b1), e2 = fc(b2);
      if (e1 !== e2) aggiungi((e2 - e1) * 0.8, e1 < e2
        ? `nella corsa lascia meno pedine fuori casa (${e1} contro ${e2}): cominci prima a togliere senza sprecare tiri`
        : `la tua lascia meno pedine fuori casa (${e2} contro ${e1})`);
    }

    pro.sort((a, b) => b.peso - a.peso);
    contro.sort((a, b) => b.peso - a.peso);
    let prob = '';
    if (prob1 && prob2) {
      const parti = [Math.abs(prob1.vince - prob2.vince) >= 0.001
        ? `vinci ${il(prob1.vince)} invece ${del(prob2.vince)}`
        : `vinci quanto con la tua (${pc(prob1.vince)})`];
      if (Math.abs(prob1.vinceGammon - prob2.vinceGammon) >= 0.01) parti.push(`gammon a favore ${pc(prob1.vinceGammon)} invece ${del(prob2.vinceGammon)}`);
      if (Math.abs(prob1.perdeGammon - prob2.perdeGammon) >= 0.01) parti.push(`gammon subiti ${pc(prob1.perdeGammon)} invece ${del(prob2.perdeGammon)}`);
      prob = 'Con la migliore ' + elenco(parti) + '.';
    }
    return { pro: pro.slice(0, 3).map(x => x.testo), contro: contro.slice(0, 2).map(x => x.testo), prob, contatto: conContatto };
  }

  const api = { confronta, tiriCheColpiscono, tiriPerFarePunti, blocco, contatto, avversarioDietro };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Spiega = api;
})(typeof self !== 'undefined' ? self : this);
