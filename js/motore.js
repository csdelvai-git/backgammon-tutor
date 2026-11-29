// Interfaccia verso il motore gnubg che gira nel Web Worker.
/* global Regole */
const Motore = (() => {
  const worker = new Worker('motore/worker.js');
  const attese = new Map();
  let prossimo = 1;
  let segnalaPronto;
  const pronto = new Promise(r => { segnalaPronto = r; });

  worker.onmessage = e => {
    const m = e.data;
    if (m.pronto) { segnalaPronto(); return; }
    const a = attese.get(m.id);
    if (!a) return;
    attese.delete(m.id);
    m.ok ? a.ok(m.risultato) : a.ko(new Error(m.errore));
  };
  worker.onerror = e => console.error('Errore nel motore', e.message);

  function chiedi(tipo, xgid, ply) {
    return new Promise((ok, ko) => {
      const id = prossimo++;
      attese.set(id, { ok, ko });
      worker.postMessage({ id, tipo, xgid, ply });
    });
  }

  // Valuta tutte le mosse legali del giocatore p con i dadi dati.
  // Restituisce la lista di gnubg arricchita con la chiave della posizione risultante.
  async function mosse(b, p, dadi, contesto, ply) {
    const lista = await chiedi('mosse', Regole.xgid(b, p, { ...contesto, dadi }), ply);
    for (const m of lista) {
      const nb = Regole.applicaNotazione(b, p, m.mossa);
      m.chiave = nb ? Regole.chiave(nb, p) : null;
    }
    return lista;
  }

  // Analisi del cubo prima del tiro, dal punto di vista di p (che potrebbe raddoppiare).
  function cubo(b, p, contesto, ply) {
    return chiedi('cubo', Regole.xgid(b, p, contesto), ply);
  }

  return { pronto, mosse, cubo };
})();
