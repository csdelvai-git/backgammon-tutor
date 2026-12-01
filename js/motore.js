// Interfaccia verso il motore gnubg che gira nel Web Worker.
/* global Regole */
const Motore = (() => {
  let worker = null;
  const attese = new Map();
  let prossimo = 1;
  let segnalaPronto;
  const pronto = new Promise(r => { segnalaPronto = r; });

  function avvia() {
    worker = new Worker('motore/worker.js');
    worker.onmessage = e => {
      const m = e.data;
      if (m.pronto) { segnalaPronto(); return; }
      const a = attese.get(m.id);
      if (!a) return;
      attese.delete(m.id);
      m.ok ? a.ok(m.risultato) : a.ko(new Error(m.errore));
    };
    worker.onerror = e => console.error('Errore nel motore', e.message);
  }
  avvia();

  function chiedi(tipo, xgid, ply, extra = {}) {
    return new Promise((ok, ko) => {
      const id = prossimo++;
      attese.set(id, { ok, ko });
      worker.postMessage({ id, tipo, xgid, ply, ...extra });
    });
  }
  const conChiavi = (lista, b, p) => {
    for (const m of lista) {
      const nb = Regole.applicaNotazione(b, p, m.mossa);
      m.chiave = nb ? Regole.chiave(nb, p) : null;
    }
    return lista;
  };

  // Valuta tutte le mosse legali del giocatore p con i dadi dati.
  // Restituisce la lista di gnubg arricchita con la chiave della posizione risultante.
  async function mosse(b, p, dadi, contesto, ply) {
    return conChiavi(await chiedi('mosse', Regole.xgid(b, p, { ...contesto, dadi }), ply), b, p);
  }
  // Come sopra, partendo da un XGID già pronto (b: la stessa posizione, per calcolare le chiavi).
  async function mosseXgid(xgid, b, p, ply) { return conChiavi(await chiedi('mosse', xgid, ply), b, p); }

  // Analisi del cubo prima del tiro, dal punto di vista di p (che potrebbe raddoppiare).
  function cubo(b, p, contesto, ply) { return chiedi('cubo', Regole.xgid(b, p, contesto), ply); }
  function cuboXgid(xgid, ply) { return chiedi('cubo', xgid, ply); }

  // Rollout della posizione (chi è di turno deve ancora tirare). Lungo: secondi o minuti.
  // cuboNorm: valore del cubo a cui riportare l'equity (di base quello della posizione).
  function rollout(xgid, prove = 144, tronca = 10, cuboNorm = 0) { return chiedi('rollout', xgid, 0, { prove, tronca, cuboNorm }); }

  // Interrompe tutto (anche un rollout in corso) riavviando il motore.
  function annulla() {
    if (worker) worker.terminate();
    for (const a of attese.values()) a.ko(new Error('annullato'));
    attese.clear();
    avvia();
  }

  return { pronto, mosse, mosseXgid, cubo, cuboXgid, rollout, annulla };
})();
