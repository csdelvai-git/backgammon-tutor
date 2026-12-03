/* global Regole, Motore, GnubgParse, Spiega, Registra, Fibs */
'use strict';
// Backgammon contro gnubg, con tutor. Giocatore 0 = tu (pedine chiare, in basso), 1 = bot.
// In modalità "registra" (registra.html) i due giocatori sono persone: si registra una partita dal vivo
// e la si analizza; la logica specifica sta in registra.js, qui ci sono gli agganci.
// In modalità "fibs" (fibs.html) si gioca o si guarda su FIBS: la logica sta in fibs.js.
// In index.html si può giocare anche «Due persone» (S.imp.avversario = 'umano'): entrambi i lati li muove
// chi usa l'app (da solo o con un amico); gnubg analizza tutto e a fine partita giudica entrambi.
const MODO = document.body.dataset.modo || 'gioco';
const REG = MODO === 'registra';
const FIBS = MODO === 'fibs';
const EXT = REG ? Registra : FIBS ? Fibs : null; // modulo della modalità esterna
const persone = () => !EXT && S.imp.avversario === 'umano'; // due persone nel Tutor (index.html)
const due = () => REG || FIBS || persone(); // due giocatori con un nome (niente bot)
const umano = p => REG || persone() || (FIBS ? Fibs.ioMuovo(p) : p === 0);
// dadi a mano: si inseriscono le facce con il tastierino (per entrambi i lati, bot compreso)
const aMano = () => !EXT && S.imp.dadi === 'mano';
// giudizi del tutor visibili adesso: nel registratore e tra due persone a tutor spento solo a partita finita,
// su FIBS dal vivo solo fuori dai match per il rating
const giudiziOk = () => (REG || (persone() && !S.imp.tutor) ? !!S.g && S.g.fase === 'fine' : FIBS ? Fibs.giudiziVisibili() : true);

const R = Regole;
// Livelli dell'avversario. rumore = disturbo casuale sull'equity delle mosse (e del cubo):
// più è alto, più spesso il bot sceglie una mossa peggiore. Il rating è stimato con
// test/taratura-livelli.js (errori misurati contro gnubg 3-ply, formula di rating di gnubg).
// Taratura del 2026-11-29 (275 posizioni, riferimento 3-ply): errore medio per mossa
// Extreme 0,6 · Top 5,2 · Good 14,8 · Medium 30,7 · Poor 47,5 mEMG.
const LIVELLI = {
  extreme: { nome: 'Extreme', ply: 2, rumore: 0, rating: 2040 },
  top: { nome: 'Top', ply: 0, rumore: 0, rating: 1990 },
  good: { nome: 'Good', ply: 0, rumore: 0.05, rating: 1860 },
  medium: { nome: 'Medium', ply: 0, rumore: 0.1, rating: 1660 },
  poor: { nome: 'Poor', ply: 0, rumore: 0.15, rating: 1450 },
};
const LIV_AUTO = LIVELLI.extreme; // pilota automatico («Finisci in automatico»): gioca al posto tuo
const PLY_TUTOR = 2;
const conPausa = () => S.imp.tutor && S.imp.pausa !== false; // aspetta il tuo "via" prima della mossa del bot
const SALVA = REG ? 'bg-registra-v1' : FIBS ? 'bg-fibs-v1' : 'bg-gioca-v1';
const PAUSA_BOT = 450;
// ?veloce nell'indirizzo toglie le pause (serve per i test automatici)
const RITMO = new URLSearchParams(location.search).has('veloce') ? 0 : 1;

// ---------- stato ----------
const matchNuovo = lunghezza => ({ lunghezza, punteggio: [0, 0], crawford: false, crawfordFatta: false, finito: false });
function statoNuovo() {
  // avversario: 'bot' o 'umano' (due persone, con i nomi in nomi); dadi: 'auto' o 'mano'
  const imp = { livello: 'top', tutor: true, lunghezza: 0, avversario: 'bot', dadi: 'auto' };
  return { imp, match: matchNuovo(0), sessione: [0, 0], partite: 0, g: null };
}
function carica() { try { const s = JSON.parse(localStorage.getItem(SALVA)); return s && s.imp ? s : null; } catch (e) { return null; } }
function salva() { try { localStorage.setItem(SALVA, JSON.stringify(S)); } catch (e) { /* memoria non disponibile */ } }

let S = carica() || statoNuovo();
// livelli con i nomi di prima (versioni precedenti dell'app)
const VECCHI_LIVELLI = { campione: 'extreme', esperto: 'top', avanzato: 'good', intermedio: 'medium', principiante: 'poor' };
if (!LIVELLI[S.imp.livello]) S.imp.livello = VECCHI_LIVELLI[S.imp.livello] || 'top';
S.stat = S.stat || { mosse: 0, errMosse: 0, cubi: 0, errCubi: 0 };
// stato temporaneo (non salvato)
// gen cresce a ogni «Indietro»: le azioni rimandate (timer, analisi) di prima non toccano più la partita
const T = { ordine: [], legali: null, passi: [], gruppi: [], sel: null, analisi: null, analisiCubo: null, analisiRisposta: null, mostra: null, occupato: false, feedback: [], motorePronto: false, drag: null, ultimaVis: null, anteprima: null, cachePerche: new Map(), gen: 0, dadoPrimo: null, inCorso: new Set() };

const $ = id => document.getElementById(id);
const su = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
// nome del giocatore p nei messaggi
const NOMI_PRED = ['Io', 'Avversario'];
const nomeDi = p => (REG ? Registra.nome(p) : FIBS ? Fibs.nome(p) : persone() ? (S.imp.nomi && S.imp.nomi[p]) || NOMI_PRED[p] : p === 0 ? 'tu' : 'il bot');
// nome breve nel punteggio, nei pip e nella lista delle mosse
const etichetta = p => (due() ? nomeDi(p) : p === 0 ? 'tu' : 'bot');
// «Hai» contro il bot, «Claudio ha» con due giocatori con un nome (già con l'HTML protetto)
const ha = p => (due() ? `${esc(nomeDi(p))} ha` : 'Hai');
// giudizi in diretta (pannello del tutor) nascosti: nel registratore, e tra due persone a tutor spento
const giudiziNascosti = () => REG || (persone() && !S.imp.tutor);
// zona della tavola (numerazione del giocatore in basso) ↔ punto del giocatore p; barra (25) e fuori (0) non cambiano
const daTavola = (p, z) => (z === null || z === 0 || z === 25 || p === 0 ? z : 25 - z);
const aTavola = daTavola;
const sicuro = p => { p.catch(e => console.error(e)); return p; };
const attendi = ms => new Promise(r => setTimeout(r, ms * RITMO));
// esegue fn più tardi solo se nel frattempo non è iniziata un'altra partita (né si è tornati indietro)
function dopo(ms, fn) { const g = S.g, gen = T.gen; setTimeout(() => { if (S.g === g && T.gen === gen) fn(); }, ms * RITMO); }
// analisi in sottofondo: a fine partita il riepilogo aspetta che siano finite
function traccia(pr) { if (pr && pr.finally) { T.inCorso.add(pr); pr.finally(() => T.inCorso.delete(pr)); } return pr; }
async function attendiAnalisi(suAvanzamento) {
  while (T.inCorso.size) { if (suAvanzamento) suAvanzamento(T.inCorso.size); await Promise.allSettled([...T.inCorso]); }
}
function dado() { const a = new Uint8Array(1); do { crypto.getRandomValues(a); } while (a[0] >= 252); return 1 + (a[0] % 6); }
function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const num = (x, d = 3) => (x < 0 ? '−' : '+') + Math.abs(x).toFixed(d).replace('.', ',');
const perc = x => (x * 100).toFixed(1).replace('.', ',') + '%';
// "il 22,7%" ma "l'11,9%" (elisione davanti a uno, otto, undici, ottanta…)
const ilPerc = x => { const n = Math.floor(x * 100 + 1e-9); return (n === 1 || n === 8 || n === 11 || (n >= 80 && n <= 89) ? "l'" : 'il ') + perc(x); };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dt = d => (d[0] >= d[1] ? `${d[0]}-${d[1]}` : `${d[1]}-${d[0]}`); // dadi, il più alto per primo
const mossaHtml = t => `<span class="mossa">${esc(t)}</span>`;

function contesto() {
  const m = S.match;
  return { cubo: S.g.cubo, proprietario: S.g.proprietario, punteggio: m.lunghezza ? m.punteggio : [0, 0], lunghezza: m.lunghezza, crawford: m.crawford, jacoby: REG ? !!S.jacoby : !FIBS };
}
function puoRaddoppiare(p) {
  const g = S.g, m = S.match;
  if (!g || g.fase !== 'preTiro' || g.turno !== p) return false;
  if (g.proprietario !== -1 && g.proprietario !== p) return false;
  if (m.lunghezza && (m.crawford || m.punteggio[p] + g.cubo >= m.lunghezza)) return false; // Crawford o cubo inutile
  return g.cubo < 64;
}
function applicaPassi(b, p, passi) { const nb = R.clona(b); for (const s of passi) R.applica(nb, p, s.da, s.a); return nb; }
function messaggio(t) { $('messaggio').textContent = t; }
function info(t) { $('info').textContent = t; }

// ---------- partite del match (per «Analizza») ----------
// Una partita finita entra nell'elenco del match quando ne comincia un'altra; a un nuovo match
// l'elenco passa in S.matchPrecedente. Nel money si tengono le ultime MAX_MONEY partite.
// Una partita si archivia una volta sola (g.archiviata): dopo «Nuovo match» nuovaPartita non deve
// rimettere l'ultima partita del match vecchio anche in quello nuovo.
const MAX_MONEY = 30;
function archiviaPartita() {
  const g = S.g, m = S.match;
  if (!g || g.fase !== 'fine' || g.archiviata) return;
  m.partite = m.partite || [];
  g.archiviata = true;
  if (m.partite.some(p => p.numero === g.numero)) return;
  m.partite.push({ numero: g.numero, nelMatch: g.nelMatch, fase: 'fine', storia: g.storia, vincitore: g.vincitore, punti: g.punti, modo: g.modo, valore: g.valore, cubo: g.cubo,
    livello: g.livello || S.imp.livello, suggerimenti: g.suggerimenti || 0, suggerimenti1: g.suggerimenti1 || 0, punteggioDopo: m.lunghezza ? m.punteggio.slice() : S.sessione.slice() });
  if (!m.lunghezza && m.partite.length > MAX_MONEY) m.partite.splice(0, m.partite.length - MAX_MONEY);
}
// chiude il match corrente (lo conserva come «precedente», se ha partite) e ne apre uno nuovo
function cambiaMatch(lunghezza) {
  archiviaPartita();
  const vecchio = S.match;
  if (vecchio.partite && vecchio.partite.length) S.matchPrecedente = { ...vecchio, sessione: S.sessione.slice() };
  S.match = matchNuovo(lunghezza);
  if (persone()) S.match.nomi = [nomeDi(0), nomeDi(1)];
}

// ---------- flusso della partita ----------
function nuovaPartita() {
  if (T.approfondimento) Motore.annulla();
  if (REG) { Registra.nuova(); return; }
  if (S.match.finito) cambiaMatch(S.imp.lunghezza); else archiviaPartita();
  S.partite++;
  S.g = { numero: S.partite, nelMatch: (S.match.partite || []).length + 1, livello: S.imp.livello, b: R.iniziale(), turno: null, dadi: null, cubo: 1, proprietario: -1, fase: 'apertura', storia: [], ultima: null, feedback: [], revisione: null, annulla: [] };
  Object.assign(T, { occupato: false, mostra: null, analisiCubo: null, analisiRisposta: null, anteprima: null, esame: null, dadoPrimo: null, valut: null });
  T.cachePerche.clear();
  T.gen++;
  nascondiSuggerimento();
  disegnaTutor();
  info('');
  if (aMano()) { messaggioApertura(); disegna(); salva(); return; }
  tiroApertura();
}
// Tiro d'apertura automatico: un dado a testa, chi fa di più inizia con i due dadi.
function tiroApertura() {
  let a, c;
  do { a = dado(); c = dado(); } while (a === c);
  const p = a > c ? 0 : 1;
  info(persone() ? `Tiro d'apertura: ${nomeDi(0)} ${a}, ${nomeDi(1)} ${c}: inizia ${nomeDi(p)}.` : `Tiro d'apertura: tu ${a}, bot ${c}: ${p === 0 ? 'inizi tu' : 'inizia il bot'}.`);
  apertura(p, [Math.max(a, c), Math.min(a, c)]);
}
function apertura(p, dadi) {
  const g = S.g;
  Object.assign(g, { turno: p, dadi, fase: 'muovi' });
  delete g.inizia;
  preparaMossa();
}
function messaggioApertura() { messaggio("Tiro d'apertura (dadi a mano): scegli qui sotto chi inizia, poi i due dadi."); }

function preparaMossa() {
  const g = S.g;
  T.legali = R.mosseLegali(g.b, g.turno, g.dadi[0], g.dadi[1]);
  T.passi = []; T.gruppi = []; T.sel = null; T.analisi = null; T.mostra = null; T.dadoPrimo = null;
  if (T.legali.lunghezza === 0) {
    g.storia.push({ giocatore: g.turno, tipo: 'mossa', dadi: g.dadi.slice(), notazione: 'nessuna mossa', bPrima: R.clona(g.b), passi: [], scelte: 0, cuboVal: g.cubo, prop: g.proprietario, ...(g.auto && !REG && g.turno === 0 ? { auto: true } : {}) });
    if (g.turno === 1 || REG || persone()) g.ultima = { giocatore: g.turno, passi: [], dadi: g.dadi.slice(), bPrima: R.clona(g.b) };
    messaggio(REG || persone() ? `${nomeDi(g.turno)} ha tirato ${dt(g.dadi)}: nessuna mossa possibile.` : g.turno === 0 ? `Hai tirato ${dt(g.dadi)}: nessuna mossa possibile.` : `Il bot ha tirato ${dt(g.dadi)} e non può muovere.`);
    disegna(); salva();
    dopo(1700, passaTurno);
    return;
  }
  if (umano(g.turno) && !(g.auto && !REG)) {
    if ((S.imp.tutor || REG || persone()) && T.legali.mosse.length > 1) T.analisi = sicuro(Motore.mosse(g.b, g.turno, g.dadi, contesto(), PLY_TUTOR));
    T.ordine = [Math.max(...g.dadi), Math.min(...g.dadi)];
    messaggioMossa();
    disegna(); salva();
  } else {
    T.occupato = true; // muove il motore (il bot, o il pilota automatico al posto tuo)
    disegna(); salva();
    mossaMotore(g.turno);
  }
}

function passaTurno() {
  const g = S.g;
  if (!g || g.fase === 'fine') return; // per esempio partita chiusa a tavolino nel frattempo
  g.turno = 1 - g.turno; g.dadi = null; g.fase = 'preTiro';
  T.legali = null; T.passi = []; T.gruppi = []; T.sel = null;
  iniziaTurno();
}

// Valutazione della posizione per la barra in orizzontale (equity e probabilità di vincere, dal tuo punto
// di vista): a ogni inizio turno, a 0-ply (veloce); se il tutor ha già analizzato il cubo, si usa quella.
function valutaPosizione(promessa) {
  const g = S.g, p = g.turno;
  const pr = promessa || Motore.cubo(g.b, p, contesto(), 0);
  pr.then(c => {
    if (!c || !c.prob || S.g !== g) return;
    T.valut = { eq: p === 0 ? c.nd : -c.nd, vince: p === 0 ? c.prob.vince : 1 - c.prob.vince };
    disegnaBarraOrizz();
  }).catch(() => {});
}

async function iniziaTurno() {
  const g = S.g;
  salva();
  if (REG) { Registra.inizioTurno(); return; }
  // analisi del cubo per chi è di turno: tra due persone sempre (serve al riepilogo), contro il bot solo con il tutor;
  // quando c'è, la valutazione per la barra in orizzontale arriva da lì
  const cuboTutor = umano(g.turno) && !g.auto && puoRaddoppiare(g.turno) && (S.imp.tutor || persone());
  if (!EXT && !cuboTutor) valutaPosizione();
  if (g.turno === 0 && g.auto) { turnoAuto(); return; }
  if (umano(g.turno)) {
    T.analisiCubo = cuboTutor ? sicuro(Motore.cubo(g.b, g.turno, contesto(), PLY_TUTOR)) : null;
    if (T.analisiCubo) valutaPosizione(T.analisiCubo);
    T.dadoPrimo = null;
    // niente tiro automatico: tiri tu, così intanto vedi la mossa dell'avversario
    messaggioTurno();
    disegna();
    return;
  }
  T.occupato = true;
  messaggio('Tocca al bot…');
  disegna();
  let pensato = false;
  if (puoRaddoppiare(1)) {
    const liv = LIVELLI[S.imp.livello];
    pensato = true;
    try {
      const c = await Motore.cubo(g.b, 1, contesto(), liv.ply);
      if (S.g !== g) return;
      if (botVuoleRaddoppiare(c, liv)) { T.occupato = false; botRaddoppia(c); return; }
    } catch (e) { console.error(e); }
  }
  await attendi(PAUSA_BOT);
  if (S.g !== g) return;
  T.occupato = false;
  tira(null, pensato ? 'Il bot non raddoppia: inserisci i suoi dadi.' : null);
}
// Prima del tiro, quando tocca a una persona.
function messaggioTurno() {
  const g = S.g, p = g.turno, puo = puoRaddoppiare(p);
  const n = nomeDi(p), chi = persone() ? `Tocca ${/^a/i.test(n) ? 'ad' : 'a'} ${n}` : 'Tocca a te'; // «ad Anna», «a Marco»
  messaggio(aMano() ? `${chi}: inserisci i dadi qui sotto${puo ? ', oppure raddoppia' : ''}.` : `${chi}: tocca la tavola per tirare i dadi${puo ? ', oppure raddoppia' : ''}.`);
}

// Chi è di turno tira senza raddoppiare (dadi: quelli inseriti a mano, se ci sono).
function tira(dadi, msgDadi) {
  const g = S.g;
  if (!g || g.fase !== 'preTiro' || REG) return;
  if (FIBS) { Fibs.comandi.tira(); return; }
  const p = g.turno;
  if (umano(p) && T.analisiCubo) traccia(valutaCubo({ giocatore: p, tipo: 'cubo', decisione: 'tiro', bPrima: R.clona(g.b), cuboVal: g.cubo, prop: g.proprietario, xgidCubo: R.xgid(g.b, p, contesto()) }, T.analisiCubo, false));
  T.analisiCubo = null;
  lanciaDadi(dadi, msgDadi);
}
// Il cubo è deciso: servono i dadi di chi è di turno. Tirati dall'app, oppure (dadi a mano) si aspetta il tastierino.
function lanciaDadi(dadi, msgDadi) {
  const g = S.g;
  if (!dadi && aMano()) {
    g.fase = 'dadi'; g.dadi = null; T.dadoPrimo = null;
    messaggioDadi(msgDadi);
    disegna(); salva();
    return;
  }
  g.dadi = dadi || [dado(), dado()];
  g.fase = 'muovi';
  preparaMossa();
  disegnaTutor(); // la classifica della mossa precedente sparisce
}
function messaggioDadi(testo) {
  const p = S.g.turno;
  messaggio(testo || (persone() ? `Inserisci i dadi di ${nomeDi(p)} qui sotto.` : p === 0 ? 'Inserisci i tuoi dadi qui sotto.' : 'Inserisci i dadi del bot qui sotto.'));
}
// Tiro chiesto da una persona (tocco sulla tavola o pulsante), con i dadi dell'app.
function tiraUmano() {
  const g = S.g;
  if (!g || g.fase !== 'preTiro' || !umano(g.turno) || g.auto || T.occupato || aMano()) return;
  if (persone()) istantanea();
  tira();
}
// Dadi scelti nel tastierino: tiro d'apertura, tiro di chi è di turno o dadi del bot.
function inserisciDadi(d) {
  const g = S.g;
  if (!g || EXT || T.occupato || T.esame) return;
  if (g.fase === 'apertura') {
    if (g.inizia !== 0 && g.inizia !== 1) { messaggio('Prima scegli chi inizia.'); return; }
    if (d[0] === d[1]) { messaggio("Nel tiro d'apertura i due dadi sono diversi: se escono uguali si ritira."); return; }
    istantanea();
    info('');
    apertura(g.inizia, d);
    return;
  }
  if (g.fase === 'preTiro' && umano(g.turno) && !g.auto) { istantanea(); tira(d); return; }
  if (g.fase === 'dadi') { istantanea(); lanciaDadi(d); }
}

// ---------- «Indietro» (due persone) e «Correggi i dadi» (contro il bot, dadi a mano) ----------
// Prima di ogni azione si salva com'era la partita. Tra due persone si torna indietro quanto si vuole;
// contro il bot si tiene solo l'ultimo inserimento dei dadi, e una tua decisione lo cancella
// (così si corregge un tiro inserito male, ma non si riprende una mossa confermata).
function istantanea() {
  const g = S.g;
  if (!g || REG || (!persone() && !aMano())) return;
  const x = JSON.stringify({ b: g.b, turno: g.turno, dadi: g.dadi, cubo: g.cubo, proprietario: g.proprietario, fase: g.fase, inizia: g.inizia, n: g.storia.length, ultima: g.ultima, feedback: g.feedback, revisione: g.revisione, match: { ...S.match, partite: undefined }, sessione: S.sessione });
  if (!persone()) { g.annulla = [x]; return; }
  g.annulla = g.annulla || [];
  g.annulla.push(x);
  if (g.annulla.length > 120) g.annulla.shift();
}
const puoAnnullare = () => { const g = S.g; return !!(g && g.annulla && g.annulla.length && !T.occupato && !T.esame && (persone() || (aMano() && g.fase !== 'fine'))); };
function indietro() {
  const g = S.g;
  if (!puoAnnullare()) return;
  if (T.approfondimento) Motore.annulla();
  const x = JSON.parse(g.annulla.pop());
  Object.assign(g, { b: x.b, turno: x.turno, dadi: x.dadi, cubo: x.cubo, proprietario: x.proprietario, fase: x.fase, ultima: x.ultima, feedback: x.feedback || [], revisione: x.revisione });
  if (x.inizia === 0 || x.inizia === 1) g.inizia = x.inizia; else delete g.inizia;
  g.storia.length = x.n;
  for (const k of ['vincitore', 'punti', 'modo', 'valore', 'statContata']) delete g[k];
  S.match = Object.assign(x.match, S.match.partite ? { partite: S.match.partite } : {}); S.sessione = x.sessione;
  T.valut = null;
  T.gen++;
  Object.assign(T, { passi: [], gruppi: [], sel: null, analisi: null, analisiCubo: null, analisiRisposta: null, anteprima: null, mostra: null, dadoPrimo: null, ultimaVis: null });
  T.cachePerche.clear();
  if ($('dlgFine').open) $('dlgFine').close('');
  nascondiSuggerimento();
  salva();
  disegnaTutor();
  riprendiFase();
  info(persone() ? "Annullata l'ultima azione." : 'Dadi annullati: inseriscili di nuovo.');
}

function conferma() {
  if (FIBS) { Fibs.conferma(); return; }
  const g = S.g;
  const p = g.turno;
  if (!umano(p) || g.fase !== 'muovi' || !T.legali || T.passi.length !== T.legali.lunghezza || T.occupato) return;
  if (REG) Registra.istantanea();
  else if (persone()) istantanea();
  else g.annulla = []; // contro il bot: una mossa confermata non si riprende
  const nb = applicaPassi(g.b, p, T.passi);
  const voce = { giocatore: p, tipo: 'mossa', dadi: g.dadi.slice(), notazione: R.notazione(T.passi), xgid: R.xgid(g.b, p, { ...contesto(), dadi: g.dadi }), scelte: T.legali.mosse.length, cuboVal: g.cubo, prop: g.proprietario };
  Object.assign(voce, { bPrima: R.clona(g.b), passi: T.passi.slice() });
  g.storia.push(voce);
  g.ultima = due() ? { giocatore: p, passi: T.passi.slice(), dadi: g.dadi.slice(), bPrima: R.clona(g.b) } : { giocatore: 0, passi: T.passi.slice() };
  const analisi = T.analisi;
  g.revisione = null; T.anteprima = null; T.cachePerche.clear();
  if (analisi) { const pv = valutaMossa(voce, analisi, nb, R.clona(g.b)); if (REG) Registra.traccia(pv); else traccia(pv); }
  g.b = nb;
  T.passi = []; T.gruppi = []; T.sel = null; T.analisi = null;
  nascondiSuggerimento();
  info(due() ? `${nomeDi(p)} ha giocato ${dt(voce.dadi)}: ${voce.notazione}.` : `Hai giocato ${dt(voce.dadi)}: ${voce.notazione}.`);
  if (due()) { dopoMossa(p); return; }
  if (analisi && conPausa() && R.fuori(g.b, 0) < 15) {
    g.fase = 'revisione';
    messaggio('Tocca le mosse in classifica per vederle sulla tavola; poi tocca la tavola per far giocare il bot.');
    disegna(); salva();
    return;
  }
  dopoMossa(0);
}

// Fine della pausa di revisione: tocca al bot.
function via() {
  const g = S.g;
  if (!g || g.fase !== 'revisione') return;
  T.anteprima = null;
  g.fase = 'muovi';
  disegnaTutor();
  dopoMossa(0);
}

function dopoMossa(p) {
  const g = S.g;
  if (R.fuori(g.b, p) === 15) { fineGioco(p, R.valoreVittoria(g.b, p), 'uscita'); return; }
  passaTurno();
}

// Mossa scelta dal motore: quella del bot (p = 1, al suo livello) o del pilota automatico (p = 0, livello Extreme).
async function mossaMotore(p) {
  const g = S.g;
  const auto = p === 0;
  const liv = auto ? LIV_AUTO : LIVELLI[S.imp.livello];
  const dadi = g.dadi.slice();
  const legali = T.legali;
  T.occupato = true;
  messaggio(auto ? `Pilota automatico: hai tirato ${dt(dadi)}…` : `Il bot ha tirato ${dt(dadi)}…`);
  disegna();
  let scelta = legali.mosse.length === 1 ? legali.mosse[0] : null;
  const xgid = R.xgid(g.b, p, { ...contesto(), dadi });
  let lista = null;
  if (!scelta) {
    try {
      lista = await Motore.mosse(g.b, p, dadi, contesto(), liv.ply);
      let migliore = null, val = -Infinity;
      for (const m of lista) {
        if (!m.chiave) continue;
        const v = m.eq + (liv.rumore ? gauss() * liv.rumore : 0);
        if (v > val) { val = v; migliore = m; }
      }
      if (migliore) scelta = legali.mosse.find(x => x.chiave === migliore.chiave);
    } catch (e) { console.error(e); }
    if (!scelta) scelta = legali.mosse[0];
  }
  await attendi(PAUSA_BOT);
  // animazione passo per passo
  const bPrima = R.clona(g.b);
  let b = R.clona(g.b);
  for (let i = 0; i < scelta.passi.length; i++) {
    if (S.g !== g) return;
    const s = scelta.passi[i];
    R.applica(b, p, s.da, s.a);
    T.mostra = b;
    g.ultima = { giocatore: p, passi: scelta.passi.slice(0, i + 1), dadi, bPrima, auto };
    disegna();
    await attendi(PAUSA_BOT);
    b = R.clona(b);
  }
  if (S.g !== g) return;
  const notazione = R.notazione(scelta.passi);
  const voce = { giocatore: p, tipo: 'mossa', dadi, notazione, bPrima, passi: scelta.passi, scelte: legali.mosse.length, cuboVal: g.cubo, prop: g.proprietario, xgid };
  if (auto) voce.auto = true; // giocata dal pilota: rivedibile, ma non conta tra i tuoi errori
  // la classifica del motore resta con la mossa: nel riesame si vedono le alternative del bot
  const iMia = lista ? lista.findIndex(m => m.chiave === scelta.chiave) : -1;
  if (iMia >= 0) {
    const righe = righeClassifica(lista, iMia);
    Object.assign(voce, { righe, iMia: righe.findIndex(r => r.mia), totale: lista.length, errore: Math.max(0, lista[0].eq - lista[iMia].eq), migliore: lista[0].mossa, ply: liv.ply });
  }
  g.storia.push(voce);
  g.b = scelta.b; T.mostra = null; T.occupato = false;
  g.ultima = { giocatore: p, passi: scelta.passi, dadi, bPrima, auto };
  info(auto ? `Pilota automatico: ${dt(dadi)} ${notazione}.` : `Il bot ha giocato ${dt(dadi)}: ${notazione} (dal suo lato).`);
  dopoMossa(p);
}
const mossaBot = () => mossaMotore(1);

// ---------- pilota automatico: finisce la partita al posto tuo (mosse e cubo), al livello Extreme ----------
const MSG_AUTO = 'Pilota automatico (Extreme): gioca al posto tuo fino alla fine della partita.';
async function turnoAuto() {
  const g = S.g;
  T.occupato = true;
  messaggio(MSG_AUTO);
  disegna();
  let raddoppio = false;
  if (puoRaddoppiare(0)) {
    try { const c = await Motore.cubo(g.b, 0, contesto(), LIV_AUTO.ply); raddoppio = !!(c && c.raddoppiare); } catch (e) { console.error(e); }
  }
  await attendi(PAUSA_BOT);
  if (S.g !== g) return;
  T.occupato = false;
  if (!g.auto) { iniziaTurno(); return; } // fermato nel frattempo: decidi tu
  if (raddoppio) raddoppia(); else tira();
}
async function rispostaAuto() {
  const g = S.g;
  T.occupato = true;
  messaggio(`Il bot raddoppia a ${g.cubo * 2}: decide il pilota automatico…`);
  disegna();
  let accetta = true;
  try { const c = await Motore.cubo(g.b, 1, contesto(), LIV_AUTO.ply); if (c) accetta = c.accettare; } catch (e) { console.error(e); }
  await attendi(PAUSA_BOT);
  if (S.g !== g) return;
  T.occupato = false;
  if (!g.auto) { preparaRisposta(null); messaggio(`Il bot raddoppia a ${g.cubo * 2}: tocca il cubo per accettare, oppure Accetta / Passa.`); disegna(); return; }
  rispondi(accetta);
}
function avviaAuto() {
  const g = S.g;
  if (!g || EXT || persone() || g.auto || g.fase === 'fine' || (T.occupato && g.turno === 0)) return;
  if (T.esame) chiudiEsame();
  g.auto = true;
  // la decisione in sospeso passa al pilota: il tutor non la giudica
  T.analisi = null; T.analisiCubo = null; T.analisiRisposta = null;
  T.passi = []; T.gruppi = []; T.sel = null; T.anteprima = null;
  nascondiSuggerimento();
  salva();
  messaggio(MSG_AUTO);
  if (g.fase === 'risposta') rispostaAuto();
  else if (g.fase === 'revisione') via();
  else if (g.turno === 0 && g.fase === 'preTiro') turnoAuto();
  else if (g.turno === 0 && g.fase === 'muovi' && T.legali && T.legali.lunghezza) mossaMotore(0);
  disegna(); // se tocca al bot, il pilota parte al tuo prossimo turno
}
function fermaAuto() {
  const g = S.g;
  if (!g || !g.auto) return;
  g.auto = false;
  salva();
  messaggio(T.occupato ? 'Pilota automatico fermato: finisce questa mossa, poi decidi tu.' : 'Pilota automatico fermato: decidi tu.');
  disegna();
}

// Rianima l'ultima mossa dell'avversario (il bot, o l'altra persona), partendo dalla posizione prima della mossa.
async function rivediMossaBot() {
  const g = S.g, u = g && g.ultima;
  if (!u || u.giocatore === g.turno || !u.passi.length || !u.bPrima || T.occupato || T.passi.length) return;
  T.occupato = true;
  const b = R.clona(u.bPrima);
  T.ultimaVis = { ...u, passi: [] };
  T.mostra = R.clona(b);
  disegna();
  await attendi(PAUSA_BOT * 1.5);
  for (let i = 0; i < u.passi.length && S.g === g; i++) {
    R.applica(b, u.giocatore, u.passi[i].da, u.passi[i].a);
    T.mostra = R.clona(b);
    T.ultimaVis = { ...u, passi: u.passi.slice(0, i + 1) };
    disegna();
    await attendi(PAUSA_BOT * 1.5);
  }
  T.mostra = null; T.ultimaVis = null; T.occupato = false;
  if (S.g === g) disegna();
}

// ---------- cubo ----------
function botVuoleRaddoppiare(c, liv) {
  if (!c) return false;
  if (!liv.rumore) return c.raddoppiare;
  const n = () => gauss() * liv.rumore * 1.5;
  return Math.min(c.dt + n(), c.dp) > c.nd + n();
}
function botAccetta(c, liv) {
  if (!c) return true;
  if (!liv.rumore) return c.accettare;
  return c.dt + gauss() * liv.rumore * 1.5 <= c.dp;
}

async function raddoppia() {
  const g = S.g;
  if (!g || !umano(g.turno) || !puoRaddoppiare(g.turno) || T.occupato) return;
  const p = g.turno;
  if (persone()) istantanea();
  else g.annulla = []; // contro il bot: dopo una tua decisione non si correggono i dadi di prima
  const nuovo = g.cubo * 2;
  const analisi = T.analisiCubo || (persone() ? sicuro(Motore.cubo(g.b, p, contesto(), PLY_TUTOR)) : null);
  if (analisi) traccia(valutaCubo({ giocatore: p, tipo: 'cubo', decisione: 'raddoppio', bPrima: R.clona(g.b), cuboVal: g.cubo, prop: g.proprietario, xgidCubo: R.xgid(g.b, p, contesto()) }, analisi, true));
  T.analisiCubo = null;
  g.storia.push({ giocatore: p, tipo: 'raddoppio', cubo: nuovo, ...(g.auto ? { auto: true } : {}) });
  nascondiSuggerimento();
  if (persone()) {
    // risponde l'altra persona: tocca il cubo offerto, oppure Accetta / Passa
    g.fase = 'risposta';
    T.analisiRisposta = analisi;
    messaggioRisposta();
    disegna(); salva();
    return;
  }
  T.occupato = true;
  messaggio(`${g.auto ? 'Il pilota automatico raddoppia' : 'Raddoppi'} a ${nuovo}: il bot ci pensa…`);
  disegna();
  const liv = LIVELLI[S.imp.livello];
  let accetta = true;
  try { accetta = botAccetta(await Motore.cubo(g.b, 0, contesto(), liv.ply), liv); } catch (e) { console.error(e); }
  await attendi(PAUSA_BOT);
  if (S.g !== g) return;
  T.occupato = false;
  if (!accetta) {
    g.storia.push({ giocatore: 1, tipo: 'risposta', decisione: 'passa' });
    info('Il bot ha passato il tuo raddoppio.');
    fineGioco(0, 1, 'passa');
    return;
  }
  g.storia.push({ giocatore: 1, tipo: 'risposta', decisione: 'accetta' });
  g.cubo = nuovo; g.proprietario = 1;
  info(`Il bot ha accettato: il cubo è a ${nuovo}.`);
  lanciaDadi(); // con i dadi a mano: «Inserisci i tuoi dadi qui sotto.» (l'accettazione è già nella riga sotto)
}

function botRaddoppia(c) {
  const g = S.g;
  g.fase = 'risposta';
  g.storia.push({ giocatore: 1, tipo: 'raddoppio', cubo: g.cubo * 2 });
  if (g.auto) { salva(); rispostaAuto(); return; }
  preparaRisposta(c);
  messaggio(`Il bot raddoppia a ${g.cubo * 2}: tocca il cubo per accettare, oppure Accetta / Passa.`);
  disegna(); salva();
}
// Analisi per la risposta al raddoppio (dal punto di vista di chi raddoppia, g.turno).
function preparaRisposta(c) {
  const g = S.g;
  if (persone()) { T.analisiRisposta = sicuro(Motore.cubo(g.b, g.turno, contesto(), PLY_TUTOR)); return; }
  const liv = LIVELLI[S.imp.livello];
  T.analisiRisposta = !S.imp.tutor ? null : (c && liv.ply === PLY_TUTOR ? Promise.resolve(c) : sicuro(Motore.cubo(g.b, 1, contesto(), PLY_TUTOR)));
}
function messaggioRisposta() {
  const g = S.g;
  messaggio(persone() ? `${nomeDi(g.turno)} raddoppia a ${g.cubo * 2}: ${nomeDi(1 - g.turno)} tocca il cubo per accettare, oppure Accetta / Passa.`
    : `Il bot raddoppia a ${g.cubo * 2}: tocca il cubo per accettare, oppure Accetta / Passa.`);
}

// Risposta di una persona al raddoppio di chi è di turno (il bot, o l'altra persona).
function rispondi(accetta) {
  const g = S.g;
  if (!g || g.fase !== 'risposta' || T.occupato) return;
  const t = 1 - g.turno; // chi risponde
  if (!umano(t)) return;
  if (persone()) istantanea();
  else g.annulla = [];
  const voce = { giocatore: t, tipo: 'risposta', decisione: accetta ? 'accetta' : 'passa', bPrima: R.clona(g.b), cuboVal: g.cubo, prop: g.proprietario, xgidCubo: R.xgid(g.b, g.turno, contesto()) };
  if (g.auto) voce.auto = true;
  g.storia.push(voce);
  if (T.analisiRisposta && !g.auto) traccia(valutaRisposta(voce, T.analisiRisposta, accetta));
  T.analisiRisposta = null;
  nascondiSuggerimento();
  const chi = persone() ? `${nomeDi(t)} ha` : g.auto ? 'Il pilota automatico ha' : 'Hai';
  const di = persone() ? `di ${nomeDi(g.turno)}` : 'del bot';
  if (!accetta) { info(`${chi} passato il raddoppio ${di}.`); fineGioco(g.turno, 1, 'passa'); return; }
  g.cubo *= 2; g.proprietario = t;
  info(`${chi} accettato: il cubo è a ${g.cubo}.`);
  lanciaDadi();
}

// ---------- fine partita ----------
function fineGioco(v, valore, modo) {
  if (REG) { Registra.fine(v, valore, modo); return; }
  const g = S.g;
  let mult = valore;
  // regola Jacoby (money): senza cubo girato gammon e backgammon valgono come partita semplice
  if ((modo === 'uscita' || modo === 'abbandono') && !S.match.lunghezza && g.cubo === 1) mult = 1;
  const punti = modo === 'passa' ? g.cubo : mult * g.cubo;
  Object.assign(g, { fase: 'fine', vincitore: v, punti, modo, valore: modo === 'passa' ? 1 : valore });
  if (!persone()) g.annulla = []; // contro il bot, a partita finita non si torna indietro
  T.legali = null; T.passi = []; T.gruppi = [];
  const m = S.match;
  if (m.lunghezza) {
    m.punteggio[v] = Math.min(m.lunghezza, m.punteggio[v] + punti);
    if (m.punteggio[v] >= m.lunghezza) m.finito = true;
    else if (m.crawford) m.crawford = false;
    else if (!m.crawfordFatta && m.punteggio[v] === m.lunghezza - 1) { m.crawford = true; m.crawfordFatta = true; }
  } else S.sessione[v] += punti;
  T.occupato = false; T.mostra = null;
  messaggio(persone() ? `${nomeDi(v)} vince ${punti} punt${punti === 1 ? 'o' : 'i'}.` : v === 0 ? `Hai vinto ${punti} punt${punti === 1 ? 'o' : 'i'}.` : `Il bot vince ${punti} punt${punti === 1 ? 'o' : 'i'}.`);
  salva(); disegna();
  dopo(900, mostraFine);
}

// ---------- tutor ----------
function giudizio(err) {
  if (err < 0.0005) return { cls: 'ottima', etichetta: 'Migliore' };
  if (err < 0.04) return { cls: 'buona', etichetta: 'Buona' };
  if (err < 0.08) return { cls: 'dubbia', etichetta: 'Dubbia' };
  if (err < 0.16) return { cls: 'errore', etichetta: 'Errore' };
  return { cls: 'grave', etichetta: 'Grave errore' };
}

// Classifica delle mosse: la prima con la sua equity, le altre con la differenza; la tua evidenziata.
function tabellaMosse(lista, chiaveMia, quante = 5) {
  if (!lista.length) return '';
  const best = lista[0].eq;
  const mia = chiaveMia ? lista.findIndex(m => m.chiave === chiaveMia) : -1;
  const indici = lista.slice(0, quante).map((m, i) => i);
  if (mia >= quante) indici.push(-1, mia);
  const riga = i => {
    if (i === -1) return '<tr class="salto"><td colspan="5">⋮</td></tr>';
    const m = lista[i];
    return `<tr${i === mia ? ' class="mia"' : ''}><td class="num">${i + 1}.</td>` +
      `<td class="mossa">${esc(m.mossa)}${i === mia ? '<span class="tu">tu</span>' : ''}</td>` +
      `<td class="num">${i ? num(m.eq) : `<b>${num(m.eq)}</b>`}</td><td class="num diff">${i ? num(m.eq - best) : ''}</td><td class="num muted">${m.prob ? perc(m.prob.vince) : ''}</td></tr>`;
  };
  return '<table class="lista-mosse"><thead><tr><th>#</th><th>Mossa</th><th class="num">Equity</th><th class="num">Diff.</th><th class="num">Vinci</th></tr></thead><tbody>' +
    indici.map(riga).join('') + '</tbody></table>';
}

const maiuscola = t => t.charAt(0).toUpperCase() + t.slice(1);
// "Perché la migliore è meglio di un'altra mossa": differenze misurate tra le due posizioni.
// best e altra: righe della classifica ({ mossa, prob, mia }).
function perche(bPrima, best, altra, p = 0) {
  if (!best || !altra) return null;
  const b1 = R.applicaNotazione(bPrima, p, best.mossa), b2 = R.applicaNotazione(bPrima, p, altra.mossa);
  if (!b1 || !b2) return null;
  const s = Spiega.confronta(bPrima, b1, b2, p, best.prob, altra.prob);
  const giocata = due() || p === 1; // la mossa giocata non è «la tua»: di una delle due persone, o del bot
  const adatta = t => (altra.mia ? (giocata ? t.replace(/\bla tua\b/g, 'quella giocata') : t) : t.replace(/\bla tua\b/g, 'l\'altra'));
  const pro = (s.pro.length ? s.pro : ['nessuna differenza semplice da misurare: conta la disposizione complessiva delle pedine, che gnubg valuta migliore']).map(adatta);
  const html = `<div class="perche"><b>Perché ${esc(best.mossa)} è meglio ${altra.mia ? (giocata ? 'di quella giocata' : 'della tua') : 'di ' + esc(altra.mossa)}</b><ul>` +
    pro.map(t => `<li>${esc(maiuscola(t))}.</li>`).join('') + '</ul>' +
    (s.contro.length ? `<p class="contro">In cambio: ${esc(adatta(s.contro.join('; ')))}.</p>` : '') +
    (s.prob ? `<p class="muted">${esc(s.prob)}</p>` : '') + '</div>';
  return { html, motivi: s.pro.map(adatta) };
}

async function valutaMossa(voce, promessa, bMia, bPrima) {
  const g = S.g;
  const p = voce.giocatore;
  try {
    const chiave = R.chiave(bMia, p);
    const lista = await promessa;
    // su FIBS la partita può finire prima dell'analisi: la mossa resta nella sua partita (nel match)
    const corrente = S.g === g;
    if ((!corrente && !FIBS) || voce.annullata) return;
    const best = lista[0], mia = lista.find(m => m.chiave === chiave);
    if (!best || !mia) return;
    voce.errore = Math.max(0, best.eq - mia.eq);
    voce.migliore = best.mossa;
    voce.prob = mia.prob;
    voce.alternative = lista.slice(0, 3).map(m => ({ mossa: m.mossa, eq: m.eq }));
    const posto = lista.indexOf(mia) + 1;
    // tra due persone il nome è già nel titolo del giudizio
    const html = voce.errore < 0.0005
      ? `${mossaHtml(voce.notazione)} è la mossa migliore (su ${lista.length}).`
      : `${persone() || FIBS ? 'Ha' : ha(p)} giocato ${mossaHtml(voce.notazione)}: ${posto}ª su ${lista.length}, ${num(-voce.errore)} dalla migliore.`;
    // righe della classifica: le prime 5 e, se è più in basso, la tua
    const iMia = lista.indexOf(mia);
    const indici = lista.slice(0, 5).map((m, i) => i);
    if (iMia >= 5) indici.push(iMia);
    const righe = indici.map(i => ({ pos: i + 1, mossa: lista[i].mossa, eq: lista[i].eq, prob: lista[i].prob, mia: i === iMia }));
    const rev = { bPrima, bMia, righe, iMia: righe.findIndex(r => r.mia), totale: lista.length, dadi: voce.dadi, giocatore: p };
    Object.assign(voce, { bPrima, righe, iMia: rev.iMia, totale: lista.length }); // per rivederla dal riepilogo
    if (voce.errore >= 0.005) {
      try { const sp = perche(bPrima, righe[0], righe.find(r => r.mia), p); if (sp) voce.perche = sp.motivi; } catch (e) { console.error(e); }
    }
    if (!g.storia.includes(voce)) return; // mossa annullata («Indietro», o su FIBS) mentre gnubg la analizzava
    if (corrente) g.revisione = rev;
    if (giudiziNascosti() || (FIBS && (!corrente || !giudiziOk()))) { salva(); if (corrente) disegnaStoria(); return; }
    aggiungiFeedback({ ...giudizio(voce.errore), titolo: persone() || FIBS ? `${nomeDi(p)} · dadi ${dt(voce.dadi)}` : `Dadi ${dt(voce.dadi)}`, html, mossa: true });
    if (g.fase === 'revisione') disegna();
    salva(); disegnaStoria();
  } catch (e) { console.error(e); }
}

async function valutaCubo(voce, promessa, haRaddoppiato) {
  const g = S.g;
  g.storia.push(voce); // subito, così la storia resta in ordine; i dati arrivano con l'analisi
  try {
    const c = await promessa;
    if (S.g !== g) return;
    if (!c) { voce.irrilevante = true; return; }
    const conRaddoppio = Math.min(c.dt, c.dp);
    const err = haRaddoppiato ? Math.max(0, c.nd - conRaddoppio) : Math.max(0, conRaddoppio - c.nd);
    const vicino = Math.abs(conRaddoppio - c.nd) < 0.06;
    if (!haRaddoppiato && err < 0.02 && !vicino) { voce.irrilevante = true; salva(); return; } // decisione ovvia: niente da dire
    Object.assign(voce, { errore: err, corretta: GnubgParse.descriviCubo(c), c });
    if (!g.storia.includes(voce)) return; // annullata con «Indietro» nel frattempo
    disegnaStoria();
    if (giudiziNascosti()) { salva(); return; }
    const chi = due() ? esc(nomeDi(voce.giocatore)) : null;
    const fatto = chi ? `${chi} ${haRaddoppiato ? 'ha raddoppiato' : 'non ha raddoppiato'}` : haRaddoppiato ? 'Hai raddoppiato' : 'Non hai raddoppiato';
    aggiungiFeedback({ ...giudizio(err), titolo: 'Cubo', html: `${fatto}${err >= 0.0005 ? ` (${num(-err)})` : ''}. Giusto: <b>${esc(voce.corretta)}</b>. <span class="muted">${chi ? `${chi} vince` : 'Vinci'} ${ilPerc(c.prob.vince)} (gammon ${perc(c.prob.vinceGammon)}).</span>` });
    salva();
  } catch (e) { console.error(e); }
}

async function valutaRisposta(voce, promessa, accetta) {
  const g = S.g;
  try {
    const c = await promessa;
    if (!c || S.g !== g) return;
    voce.errore = accetta === c.accettare ? 0 : Math.abs(c.dt - c.dp);
    voce.corretta = c.accettare ? 'Accetta' : 'Passa';
    voce.c = c;
    if (!g.storia.includes(voce)) return; // annullata con «Indietro» nel frattempo
    disegnaStoria();
    if (giudiziNascosti()) { salva(); return; }
    const chi = due() ? esc(nomeDi(voce.giocatore)) : null;
    aggiungiFeedback({ ...giudizio(voce.errore), titolo: 'Risposta al raddoppio', html: `${ha(voce.giocatore)} ${accetta ? 'accettato' : 'passato'}${voce.errore ? ` (${num(-voce.errore)})` : ''}. Giusto: <b>${voce.corretta}</b>. <span class="muted">${chi ? `${chi} vince` : 'Vinci'} ${ilPerc(c.prob.perde)} (gammon ${perc(c.prob.perdeGammon)}).</span>` });
    salva();
  } catch (e) { console.error(e); }
}

function aggiungiFeedback(f) {
  const g = S.g;
  if (!g) return;
  g.feedback = [f, ...(g.feedback || [])].slice(0, 4);
  disegnaTutor();
}
// Quale classifica si sta guardando: una decisione riaperta dal riepilogo (riesame)
// oppure l'ultima mossa (attiva durante la pausa di revisione).
// la partita che si sta rivedendo: una del match (T.esame.g) oppure quella corrente
const gEsame = () => (T.esame && T.esame.g) || S.g;
function voceEsame() { const g = gEsame(); return T.esame && g ? g.storia[T.esame.indice] : null; }
function revAttiva() {
  const g = S.g;
  if (!g) return { rev: null, attiva: false };
  if (T.esame) { const v = voceEsame(); return { rev: v && v.tipo === 'mossa' && v.righe ? v : null, attiva: true }; }
  return { rev: g.revisione, attiva: g.fase === 'revisione' };
}
// Classifica di una mossa; quando è attiva le righe si toccano per vederle sulla tavola.
function dettaglioRevisione(rev = S.g.revisione, attiva = S.g.fase === 'revisione') {
  const sel = attiva ? (T.anteprima ?? (T.esame ? rev.iMia : -1)) : -1;
  const best = rev.righe[0].eq;
  const righe = rev.righe.map((r, i) => {
    const salto = i > 0 && r.pos !== rev.righe[i - 1].pos + 1 ? '<tr class="salto"><td colspan="5">⋮</td></tr>' : '';
    const cls = [r.mia ? 'mia' : '', i === sel ? 'scelta' : '', attiva ? 'tocca' : ''].filter(Boolean).join(' ');
    return salto + `<tr${cls ? ` class="${cls}"` : ''}${attiva ? ` data-i="${i}"` : ''}><td class="num">${r.pos}.</td>` +
      `<td class="mossa">${esc(r.mossa)}${r.mia ? `<span class="tu">${due() ? 'giocata' : rev.giocatore === 1 ? 'bot' : 'tu'}</span>` : ''}</td>` +
      `<td class="num">${i ? num(r.eq) : `<b>${num(r.eq)}</b>`}</td><td class="num diff">${i ? num(r.eq - best) : ''}</td><td class="num muted">${r.prob ? perc(r.prob.vince) : ''}</td></tr>`;
  }).join('');
  let html = (attiva ? `<p class="suggerimento-tocca">Tocca una mossa per vederla sulla tavola.${rev.ply === 3 ? ' <span class="muted">· analisi a 3-ply</span>' : ''}</p>` : '') +
    '<table class="lista-mosse"><thead><tr><th>#</th><th>Mossa</th><th class="num">Equity</th><th class="num">Diff.</th><th class="num">Vinci</th></tr></thead><tbody>' + righe + '</tbody></table>';
  // spiegazione: la migliore contro la mossa scelta (o la tua, se è scelta la migliore)
  const confronto = sel > 0 ? sel : rev.iMia > 0 ? rev.iMia : -1;
  if (confronto > 0) {
    if (!T.cachePerche.has(confronto)) {
      let sp = null;
      try { sp = perche(rev.bPrima, rev.righe[0], rev.righe[confronto], rev.giocatore || 0); } catch (e) { console.error(e); }
      T.cachePerche.set(confronto, sp);
    }
    const sp = T.cachePerche.get(confronto);
    if (sp) html += sp.html;
  }
  return html;
}
// Riesame di una decisione scelta nel riepilogo di fine partita.
function disegnaEsame() {
  const v = voceEsame(), box = $('tutor');
  const { pos, lista } = T.esame;
  const senzaAnalisi = v.notazione === 'nessuna mossa' ? 'Nessuna' : v.scelte === 1 ? 'Obbligata' : !due() && v.giocatore === 1 ? 'Bot' : '—';
  const mostraGiudizio = typeof v.errore === 'number' && giudiziOk();
  const gz = mostraGiudizio ? giudizio(v.errore) : { cls: 'buona', etichetta: v.tipo === 'mossa' ? senzaAnalisi : '—' };
  let testo, dettaglio;
  const chi = due() ? `${esc(nomeDi(v.giocatore))} ha` : v.giocatore === 1 ? 'Il bot ha' : 'Hai';
  if (v.tipo === 'mossa' && (!v.righe || !mostraGiudizio)) {
    testo = `<b>Dadi ${dt(v.dadi)}</b> · ` + (v.notazione === 'nessuna mossa' ? `${due() ? esc(nomeDi(v.giocatore)) : v.giocatore === 1 ? 'Il bot' : 'Tu'}: nessuna mossa possibile.`
      : `${chi} giocato ${mossaHtml(v.notazione)}${v.scelte === 1 ? ": era l'unica mossa possibile" : ''}.`);
    dettaglio = '';
  } else if (v.tipo === 'mossa') {
    const posto = v.righe[v.iMia].pos;
    testo = `<b>Dadi ${dt(v.dadi)}</b> · ` + (v.errore < 0.0005 ? `${due() ? esc(nomeDi(v.giocatore)) + ': ' : ''}${mossaHtml(v.notazione)} è la mossa migliore.` : `${chi} giocato ${mossaHtml(v.notazione)}: ${posto}ª su ${v.totale}, ${num(-v.errore)} dalla migliore.`);
    dettaglio = dettaglioRevisione(v, true);
  } else if (v.tipo === 'risposta') {
    testo = `<b>Risposta al raddoppio</b> · ${chi} ${v.decisione === 'accetta' ? 'accettato' : 'passato'}.` + (mostraGiudizio ? ` Giusto: <b>${esc(v.corretta || '?')}</b>.` : '');
    dettaglio = mostraGiudizio ? tabellaCubo(v.c, true, v.giocatore) : '';
  } else {
    testo = `<b>Cubo</b> · ${chi} ${v.decisione === 'raddoppio' ? 'raddoppiato' : 'tirato senza raddoppiare'}.` + (mostraGiudizio ? ` Giusto: <b>${esc(v.corretta || '?')}</b>.` : '');
    dettaglio = mostraGiudizio ? tabellaCubo(v.c, false, v.giocatore) : '';
  }
  box.innerHTML = `<div class="esame-testa"><b>${due() ? esc(nomeDi(v.giocatore)) : v.giocatore === 1 ? 'Bot' : v.auto ? 'Tu · 🤖 automatico' : 'Tu'}</b><span class="muted">${pos + 1} di ${lista.length}</span>` +
    `<span class="spazio"></span><button class="ghost" data-esame="-1"${pos ? '' : ' disabled'}>◀</button><button class="ghost" data-esame="1"${pos < lista.length - 1 ? '' : ' disabled'}>▶</button></div>` +
    `<div class="voce"><div class="giudizio"><span class="etichetta ${gz.cls}">${gz.etichetta}</span><div class="dettaglio">${testo}</div></div>${dettaglio}${pannelloApprofondisci(v)}</div>`;
}

// ---------- analisi più profonda a partita finita: 3-ply e rollout ----------
const ROLLOUT = { prove: 144, tronca: 10 }; // ~20-30 s per posizione su un computer, di più sul telefono
// contesto (cubo, punteggio, regole) dall'XGID salvato con la decisione; p è il giocatore di turno nell'XGID
function ctxDaXgid(xgid, p) {
  const f = xgid.replace(/^XGID=/, '').split(':');
  const own = +f[2], regole = +f[7], lunghezza = +f[8];
  const punteggio = [0, 0];
  punteggio[p] = +f[5]; punteggio[1 - p] = +f[6];
  return { cubo: 2 ** +f[1], proprietario: own === 0 ? -1 : own === 1 ? p : 1 - p, punteggio, lunghezza, crawford: lunghezza > 0 && regole === 1, jacoby: lunghezza === 0 && (regole & 1) === 1 };
}
// chi decide nel cubo (chi può raddoppiare): per la risposta è l'avversario di chi risponde
const decisoreCubo = v => (v.tipo === 'risposta' ? 1 - v.giocatore : v.giocatore);
function xgidCubo(v) {
  if (v.xgidCubo) return v.xgidCubo;
  const m = S.match;
  return R.xgid(v.bPrima, decisoreCubo(v), { cubo: v.cuboVal || 1, proprietario: v.prop ?? -1, punteggio: [0, 0], lunghezza: m.lunghezza, crawford: false, jacoby: REG ? !!S.jacoby : !FIBS });
}
const approfondibile = v => gEsame() && gEsame().fase === 'fine' && giudiziOk() && v && v.bPrima &&
  (v.tipo === 'mossa' ? !!(v.righe && v.xgid) : !!v.c);
function pannelloApprofondisci(v) {
  if (!approfondibile(v)) return '';
  const a = T.approfondimento, qui = a && a.indice === T.esame.indice;
  let html = '<div class="approfondisci">';
  if (qui) {
    const sec = Math.round((Date.now() - a.inizio) / 1000);
    html += `<p class="stato-appro">⏳ ${a.tipo === '3ply' ? 'Analisi a 3-ply in corso' : `Rollout in corso: ${a.fatti + 1} di ${a.totale}`} · <span id="secAppro">${sec}</span> s ` +
      '<button type="button" class="link" data-annulla-appro="1">annulla</button></p>';
  } else {
    html += `<div class="riga-appro"><button type="button" class="ghost" data-appro="3ply"${a || v.ply === 3 ? ' disabled' : ''}>${v.ply === 3 ? 'Già a 3-ply' : 'Analizza a 3-ply'}</button>` +
      `<button type="button" class="ghost" data-appro="rollout"${a ? ' disabled' : ''}>${v.rollout || v.rolloutCubo ? 'Rifai il rollout' : 'Rollout'}</button></div>` +
      `<p class="nota" style="margin:6px 0 0">${a ? "C'è già un'analisi in corso su un'altra decisione." : `Rollout: ${ROLLOUT.prove} partite troncate a ${ROLLOUT.tronca} mosse${v.tipo === 'mossa' ? ', per le prime mosse e quella giocata' : ', senza raddoppio e con raddoppio accettato'}; può richiedere qualche minuto.`}</p>`;
  }
  if (T.erroreAppro && !a) html += `<p class="nota" style="color:var(--bad)">${esc(T.erroreAppro)}</p>`;
  if (v.rollout) {
    const best = v.rollout.righe[0].eq;
    html += `<h4 class="titolo-appro">Rollout · ${v.rollout.prove} partite troncate a ${v.rollout.tronca} mosse</h4><table class="lista-mosse"><thead><tr><th>Mossa</th><th class="num">Equity</th><th class="num">Diff.</th><th class="num">Vinci</th></tr></thead><tbody>` +
      v.rollout.righe.map((r, i) => `<tr${r.mia ? ' class="mia"' : ''}><td class="mossa">${esc(r.mossa)}${r.mia ? `<span class="tu">${due() ? 'giocata' : v.giocatore === 1 ? 'bot' : 'tu'}</span>` : ''}</td>` +
        `<td class="num">${i ? num(r.eq) : `<b>${num(r.eq)}</b>`} <span class="muted">±${r.sd.toFixed(3).replace('.', ',')}</span></td><td class="num diff">${i ? num(r.eq - best) : ''}</td><td class="num muted">${perc(r.prob.vince)}</td></tr>`).join('') + '</tbody></table>';
  }
  if (v.rolloutCubo) {
    const c = v.rolloutCubo.c;
    const risposta = v.tipo === 'risposta';
    html += `<h4 class="titolo-appro">Rollout · ${v.rolloutCubo.prove} partite troncate a ${v.rolloutCubo.tronca} mosse</h4>` +
      `<p class="grande">${esc(risposta ? (c.accettare ? 'Accetta' : 'Passa') : GnubgParse.descriviCubo(c))}</p><table class="lista-mosse">` +
      [['Non raddoppiare', c.nd, c.sdNd], ['Raddoppia, accetta', c.dt, c.sdDt], ['Raddoppia, passa', c.dp, null]]
        .map(([n, x, sd]) => `<tr><td>${n}</td><td class="num">${num(x)}${sd !== null ? ` <span class="muted">±${sd.toFixed(3).replace('.', ',')}</span>` : ''}</td></tr>`).join('') + '</table>';
  }
  return html + '</div>';
}
function righeClassifica(lista, iMia) {
  const indici = lista.slice(0, 5).map((m, i) => i);
  if (iMia >= 5) indici.push(iMia);
  return indici.map(i => ({ pos: i + 1, mossa: lista[i].mossa, eq: lista[i].eq, prob: lista[i].prob, mia: i === iMia }));
}
async function mossaA3ply(v) {
  const p = v.giocatore;
  const lista = await Motore.mosseXgid(v.xgid, v.bPrima, p, 3);
  const bMia = v.passi ? applicaPassi(v.bPrima, p, v.passi) : R.applicaNotazione(v.bPrima, p, v.righe[v.iMia].mossa);
  const chiave = R.chiave(bMia, p);
  const iMia = lista.findIndex(m => m.chiave === chiave);
  if (iMia < 0) throw new Error('Mossa giocata non trovata nella nuova analisi.');
  const righe = righeClassifica(lista, iMia);
  Object.assign(v, { righe, iMia: righe.findIndex(r => r.mia), totale: lista.length, errore: Math.max(0, lista[0].eq - lista[iMia].eq), migliore: lista[0].mossa, prob: lista[iMia].prob, ply: 3 });
  const sp = v.errore >= 0.005 ? perche(v.bPrima, righe[0], righe[v.iMia], p) : null;
  v.perche = sp ? sp.motivi : undefined;
}
async function mossaRollout(v) {
  const p = v.giocatore, ctx = ctxDaXgid(v.xgid, p);
  const candidati = v.righe.slice(0, 3);
  if (!candidati.some(r => r.mia)) candidati.push(v.righe[v.iMia]);
  T.approfondimento.totale = candidati.length;
  disegnaTutor();
  const ris = [];
  for (const r of candidati) {
    const bDopo = R.applicaNotazione(v.bPrima, p, r.mossa);
    // dopo la mossa tocca all'avversario: la sua equity cambiata di segno è quella della mossa
    const ro = await Motore.rollout(R.xgid(bDopo, 1 - p, ctx), ROLLOUT.prove, ROLLOUT.tronca);
    ris.push({ mossa: r.mossa, mia: r.mia, eq: -ro.eqCubo, sd: ro.sdEqCubo, prob: { vince: 1 - ro.vince, vinceGammon: ro.perdeGammon, perdeGammon: ro.vinceGammon } });
    T.approfondimento.fatti++;
    disegnaTutor();
  }
  ris.sort((a, b) => b.eq - a.eq);
  v.rollout = { prove: ROLLOUT.prove, tronca: ROLLOUT.tronca, righe: ris };
}
function aggiornaCubo(v, c) {
  if (v.tipo === 'risposta') Object.assign(v, { errore: v.decisione === 'accetta' === c.accettare ? 0 : Math.abs(c.dt - c.dp), corretta: c.accettare ? 'Accetta' : 'Passa', c });
  else {
    const conR = Math.min(c.dt, c.dp);
    Object.assign(v, { errore: v.decisione === 'raddoppio' ? Math.max(0, c.nd - conR) : Math.max(0, conR - c.nd), corretta: GnubgParse.descriviCubo(c), c });
  }
}
async function cuboA3ply(v) { aggiornaCubo(v, await Motore.cuboXgid(xgidCubo(v), 3)); v.ply = 3; }
async function cuboRollout(v) {
  const p = decisoreCubo(v), xg = xgidCubo(v), ctx = ctxDaXgid(xg, p);
  T.approfondimento.totale = 2;
  disegnaTutor();
  const nd = await Motore.rollout(xg, ROLLOUT.prove, ROLLOUT.tronca);
  T.approfondimento.fatti++; disegnaTutor();
  // raddoppio accettato: cubo doppio in mano all'avversario, equity riportata alla scala del cubo attuale
  const dt = await Motore.rollout(R.xgid(v.bPrima, p, { ...ctx, cubo: ctx.cubo * 2, proprietario: 1 - p }), ROLLOUT.prove, ROLLOUT.tronca, ctx.cubo);
  const c = { nd: nd.eqCubo, dt: dt.eqCubo, dp: v.c ? v.c.dp : 1, sdNd: nd.sdEqCubo, sdDt: dt.sdEqCubo,
    prob: { vince: nd.vince, vinceGammon: nd.vinceGammon, perde: 1 - nd.vince, perdeGammon: nd.perdeGammon } };
  c.raddoppiare = Math.min(c.dt, c.dp) > c.nd;
  c.accettare = c.dt <= c.dp;
  c.troppoForte = !c.raddoppiare && c.nd > c.dp && c.dt > c.dp;
  c.facoltativo = false;
  v.rolloutCubo = { prove: ROLLOUT.prove, tronca: ROLLOUT.tronca, c };
}
async function approfondisci(tipo) {
  const v = voceEsame(), g = S.g;
  if (!approfondibile(v) || T.approfondimento) return;
  T.erroreAppro = null;
  T.approfondimento = { tipo, fatti: 0, totale: 1, indice: T.esame.indice, inizio: Date.now() };
  const orologio = setInterval(() => { const el = $('secAppro'); if (el) el.textContent = Math.round((Date.now() - T.approfondimento.inizio) / 1000); }, 1000);
  disegnaTutor();
  try {
    if (v.tipo === 'mossa') await (tipo === '3ply' ? mossaA3ply(v) : mossaRollout(v));
    else await (tipo === '3ply' ? cuboA3ply(v) : cuboRollout(v));
    salva();
    if (EXT) EXT.riarchivia();
  } catch (e) {
    if (e.message !== 'annullato') T.erroreAppro = 'Analisi non riuscita: ' + e.message;
  } finally {
    clearInterval(orologio);
    T.approfondimento = null;
    T.cachePerche.clear();
  }
  if (S.g === g) { disegna(); disegnaTutor(); }
}
// gp: una partita già finita del match (null = la partita corrente)
function apriEsame(lista, pos, gp = null) {
  if (!lista.length) return;
  pos = Math.max(0, Math.min(lista.length - 1, pos));
  // partita in corso: ricordo cosa diceva la pagina, per rimetterlo quando si torna al gioco
  if (!T.esame) T.prima = { messaggio: $('messaggio').textContent, info: $('info').textContent };
  T.esame = { lista, pos, indice: lista[pos], g: gp && gp !== S.g ? gp : null };
  T.anteprima = null;
  T.cachePerche.clear();
  const v = voceEsame();
  const inCorso = S.g.fase !== 'fine';
  if (T.esame.g) messaggio(`Stai rivedendo la partita ${numeroNelMatch(T.esame.g)}: ◀ ▶ per scorrere le mosse${inCorso ? ', «Torna alla partita» (o Esc) per riprendere' : ''}.`);
  else messaggio(inCorso ? 'Stai rivedendo la partita: ◀ ▶ (o le frecce della tastiera) per scorrere, «Torna alla partita» (o Esc) per riprendere.'
    : v.tipo === 'mossa' ? `Riesame: la tavola mostra la posizione con la mossa ${due() ? `giocata da ${nomeDi(v.giocatore)}` : v.giocatore === 1 ? 'del bot' : 'tua'}; tocca le altre mosse in classifica per confrontarle.` : 'Riesame: la tavola mostra la posizione al momento della decisione di cubo.');
  info('');
  disegna(); disegnaTutor();
}
function chiudiEsame() {
  T.esame = null; T.anteprima = null; T.cachePerche.clear();
  if (S.g.fase === 'fine') messaggio('Partita finita.');
  else if (T.prima) { messaggio(T.prima.messaggio); info(T.prima.info); }
  T.prima = null;
  disegna(); disegnaTutor();
}

// ---------- lista delle mosse (a sinistra, solo sugli schermi larghi) ----------
function righeStoria(g = gEsame()) {
  if (!g) return [];
  const giudizi = giudiziOk(); // nel registratore (e su FIBS nei match per il rating) niente giudizi durante il gioco
  const out = [];
  g.storia.forEach((v, i) => {
    let testo;
    if (v.tipo === 'mossa') testo = `${v.auto ? '🤖 ' : ''}${dt(v.dadi)}: ${v.notazione}`;
    else if (v.tipo === 'cubo' && v.decisione === 'raddoppio') testo = `raddoppia a ${(v.cuboVal || 1) * 2}`;
    else if (v.tipo === 'cubo') { if (typeof v.errore !== 'number' || v.irrilevante || !giudizi) return; testo = 'tira senza raddoppiare'; }
    else if (v.tipo === 'raddoppio') {
      const prec = g.storia[i - 1];
      if (prec && prec.tipo === 'cubo' && prec.decisione === 'raddoppio' && prec.giocatore === v.giocatore) return; // già in lista
      testo = `${v.auto ? '🤖 ' : ''}raddoppia a ${v.cubo}`;
    } else if (v.tipo === 'risposta') testo = (v.auto ? '🤖 ' : '') + (v.decisione === 'accetta' ? 'accetta' : 'passa');
    else return;
    const rivedibile = !!(v.bPrima && (v.tipo === 'mossa' || v.c));
    let segno = null;
    if (giudizi && typeof v.errore === 'number' && !v.irrilevante && v.errore >= 0.04) segno = v.errore >= 0.16 ? ['??', 'grave'] : v.errore >= 0.08 ? ['?', 'errore'] : ['?!', 'dubbia'];
    out.push({ i, v, testo, rivedibile, segno });
  });
  return out;
}
function disegnaStoria() {
  const box = $('storia');
  if (!box) return;
  document.body.classList.toggle('con-storico', S.imp.storico !== false);
  const righe = righeStoria();
  const sel = T.esame ? T.esame.indice : null;
  const chi = p => (due() ? nomeDi(p) : p === 0 ? 'Tu' : 'Bot');
  box.innerHTML = righe.length ? righe.map(r => `<li class="riga-storia ${r.v.giocatore === 0 ? 'g0' : 'g1'}${r.rivedibile ? ' tocca' : ''}${r.i === sel ? ' sel' : ''}"${r.rivedibile ? ` data-i="${r.i}"` : ''}>` +
    `<span class="pallino"></span><span class="chi">${esc(chi(r.v.giocatore))}</span><span class="testo">${esc(r.testo)}</span>` +
    (r.segno ? `<span class="segno ${r.segno[1]}">${r.segno[0]}</span>` : '') + '</li>').join('')
    : '<li class="vuoto">Le mosse compariranno qui.</li>';
  const torna = $('btnTornaPartita');
  if (torna) torna.hidden = !(T.esame && S.g && (S.g.fase !== 'fine' || T.esame.g));
  const titolo = $('titoloStoria');
  if (titolo) titolo.textContent = T.esame && T.esame.g ? `Partita ${numeroNelMatch(T.esame.g)}` : 'Partita';
  // segue l'ultima mossa (o quella selezionata)
  const evid = box.querySelector('.sel') || (T.esame ? null : box.lastElementChild);
  if (evid && evid.scrollIntoView) evid.scrollIntoView({ block: 'nearest' });
}

function disegnaTutor() {
  const box = $('tutor');
  if (T.esame && voceEsame()) { disegnaEsame(); return; }
  const fb = (S.g && S.g.feedback) || [];
  if (!S.imp.tutor) {
    box.innerHTML = persone() ? '<p class="vuoto">Tutor disattivato durante la partita (lo riattivi dalle impostazioni ⚙︎): gnubg analizza comunque tutto e a fine partita mostra errori e rating di entrambi. Il suggerimento 💡 resta disponibile.</p>'
      : '<p class="vuoto">Tutor disattivato: lo riattivi dalle impostazioni ⚙︎. Il suggerimento 💡 resta disponibile.</p>';
    return;
  }
  if (!fb.length) { box.innerHTML = `<p class="vuoto">${FIBS ? esc(Fibs.tutorVuoto()) : `Qui vedrai il giudizio sulle ${persone() ? 'mosse e sulle decisioni del cubo di entrambi' : 'tue mosse e sulle decisioni del cubo'}.`}</p>`; return; }
  // la classifica completa solo per l'ultima decisione, a tutta larghezza
  // la classifica della tua mossa si vede da quando confermi a quando il turno passa al bot (con la pausa)
  // o finché non ritiri i dadi (senza pausa); dopo resta solo il giudizio, con il link per riaprirla
  const g = S.g;
  const pausa = conPausa() && !persone();
  const classificaVisibile = FIBS || g.fase === 'revisione' || (!pausa && !(umano(g.turno) && g.fase === 'muovi'));
  box.innerHTML = fb.map((f, i) => {
    let dettaglio = '';
    if (!i && f.mossa && g.revisione) {
      dettaglio = classificaVisibile ? dettaglioRevisione(g.revisione, g.fase === 'revisione')
        : '<p class="nota" style="margin:6px 0 0"><button type="button" class="link" data-classifica="1">Rivedi la classifica</button></p>';
    } else if (!i) dettaglio = f.dettaglio || '';
    return `<div class="voce"${i ? ' style="opacity:.6"' : ''}><div class="giudizio"><span class="etichetta ${f.cls}">${f.etichetta}</span>` +
      `<div class="dettaglio"><b>${esc(f.titolo)}</b> · ${f.html}</div></div>${dettaglio}</div>`;
  }).join('');
}

async function suggerimento() {
  if (FIBS) { Fibs.suggerimento(); return; }
  const g = S.g;
  if (!g || T.occupato) return;
  const chiDecide = g.fase === 'risposta' ? 1 - g.turno : g.turno;
  if (persone() && chiDecide === 1) g.suggerimenti1 = (g.suggerimenti1 || 0) + 1; else g.suggerimenti = (g.suggerimenti || 0) + 1;
  const card = $('cardSuggerimento'), box = $('suggerimento');
  card.hidden = false;
  box.innerHTML = '<p class="vuoto">Il motore sta analizzando…</p>';
  try {
    const p = g.turno, per = persone() ? ` · ${nomeDi(p)}` : '';
    if (g.fase === 'muovi' && umano(p) && T.legali && T.legali.lunghezza) {
      $('titoloSuggerimento').textContent = `Migliori mosse con ${dt(g.dadi)}${per}`;
      if (!T.analisi) T.analisi = sicuro(Motore.mosse(g.b, p, g.dadi, contesto(), PLY_TUTOR));
      const lista = await T.analisi;
      box.innerHTML = tabellaMosse(lista, null) +
        '<p class="vuoto">Equity di ogni mossa, differenza dalla migliore e probabilità di vincere dopo la mossa.</p>';
    } else if (g.fase === 'preTiro' && umano(p) && puoRaddoppiare(p)) {
      $('titoloSuggerimento').textContent = `Decisione del cubo${per}`;
      if (!T.analisiCubo) T.analisiCubo = sicuro(Motore.cubo(g.b, p, contesto(), PLY_TUTOR));
      box.innerHTML = tabellaCubo(await T.analisiCubo, false, p);
    } else if (g.fase === 'risposta' && umano(1 - p)) {
      $('titoloSuggerimento').textContent = `Accettare o passare?${persone() ? ` · ${nomeDi(1 - p)}` : ''}`;
      if (!T.analisiRisposta) T.analisiRisposta = sicuro(Motore.cubo(g.b, p, contesto(), PLY_TUTOR));
      box.innerHTML = tabellaCubo(await T.analisiRisposta, true, 1 - p);
    } else {
      box.innerHTML = '<p class="vuoto">Il suggerimento è disponibile quando tocca a te decidere.</p>';
    }
  } catch (e) {
    box.innerHTML = `<p class="vuoto">Analisi non riuscita: ${esc(e.message)}</p>`;
  }
}
// p: chi decide (chi raddoppia o chi risponde); nella modalità di gioco sei sempre tu.
function tabellaCubo(c, risposta, p = 0) {
  if (!c) return '<p class="vuoto">Analisi non disponibile.</p>';
  const righe = [['Non raddoppiare', c.nd], ['Raddoppia, accetta', c.dt], ['Raddoppia, passa', c.dp]];
  const consiglio = risposta ? (c.accettare ? 'Accetta' : 'Passa') : GnubgParse.descriviCubo(c);
  const io = due() ? esc(nomeDi(p)) : 'Tu', lui = due() ? esc(nomeDi(1 - p)) : 'il bot';
  const pr = c.prob;
  const prob = risposta
    ? `${io} vince ${ilPerc(pr.perde)} (gammon ${perc(pr.perdeGammon)}), ${lui} ${ilPerc(pr.vince)} (gammon ${perc(pr.vinceGammon)}).`
    : `${io} vince ${ilPerc(pr.vince)} (gammon ${perc(pr.vinceGammon)}), ${lui} ${ilPerc(pr.perde)} (gammon ${perc(pr.perdeGammon)}).`;
  return `<p class="grande">${esc(consiglio)}</p><table class="lista-mosse">` +
    righe.map(([n, v]) => `<tr><td>${n}</td><td class="num">${num(v)}</td></tr>`).join('') +
    `</table><p class="vuoto">${prob} Equity dal punto di vista di chi raddoppia.</p>`;
}
function nascondiSuggerimento() { if ($('cardSuggerimento')) $('cardSuggerimento').hidden = true; }

// ---------- input sulla tavola ----------
function compatibili() {
  const k = T.passi.length;
  return T.legali.sequenze.filter(s => s.passi.length > k && T.passi.every((p, i) => s.passi[i].da === p.da && s.passi[i].a === p.a && s.passi[i].dado === p.dado));
}
function sorgenti() {
  if (!T.legali || T.passi.length >= T.legali.lunghezza) return new Set();
  const k = T.passi.length;
  return new Set(compatibili().map(s => s.passi[k].da));
}
// destinazioni raggiungibili dalla pedina in src, anche usando più dadi di fila
function destinazioni(src) {
  const k = T.passi.length, res = new Map();
  const somma = st => st.reduce((x, s) => x + s.dado, 0);
  for (const s of compatibili()) {
    let cur = src;
    for (let j = k; j < s.passi.length; j++) {
      const st = s.passi[j];
      if (st.da !== cur) break;
      cur = st.a;
      const strada = s.passi.slice(k, j + 1);
      const prima = res.get(cur);
      if (!prima || strada.length < prima.length || (strada.length === prima.length && somma(strada) < somma(prima))) res.set(cur, strada);
      if (cur === 0) break;
    }
  }
  return res;
}
// Dadi ancora da usare, nell'ordine scelto (il primo è quello che usa il tocco su una pedina).
function dadiRimasti() {
  const g = S.g;
  if (g.dadi[0] === g.dadi[1]) return new Array(Math.max(0, T.legali.lunghezza - T.passi.length)).fill(g.dadi[0]);
  const usati = T.passi.map(s => s.dado);
  return T.ordine.filter(d => !usati.includes(d));
}
const mossaCompleta = () => T.legali && T.passi.length === T.legali.lunghezza;
function messaggioMossa() {
  const g = S.g;
  if (mossaCompleta()) { messaggio('Mossa completa: tocca i dadi per confermare, oppure Annulla.'); return; }
  const r = dadiRimasti();
  const inizio = T.passi.length ? '' : REG || persone() ? `${nomeDi(g.turno)} ha tirato ${dt(g.dadi)}: ` : `Hai tirato ${dt(g.dadi)}: `; // su FIBS muovi tu
  messaggio(inizio + (r.length > 1 && r[0] !== r[1]
    ? `tocca una pedina per muovere il ${r[0]} (tocca i dadi per usare prima il ${r[1]}), o trascinala.`
    : `tocca una pedina per muovere il ${r[0]}, o trascinala.`));
}
// Tocco su una pedina: la muove del primo dado disponibile (se con quello non può, del secondo).
function tocca(zonaTavola) {
  const g = S.g;
  if (!g || T.esame || !umano(g.turno) || g.fase !== 'muovi' || !T.legali || T.occupato || mossaCompleta() || zonaTavola === null || zonaTavola === 0) return;
  const p = g.turno, zona = daTavola(p, zonaTavola);
  const k = T.passi.length, comp = compatibili();
  for (const d of new Set(dadiRimasti())) {
    const seq = comp.find(x => x.passi[k].da === zona && x.passi[k].dado === d);
    if (seq) {
      T.passi.push(seq.passi[k]);
      T.gruppi.push(1);
      T.sel = null;
      messaggioMossa();
      disegna();
      return;
    }
  }
  const b = applicaPassi(g.b, p, T.passi);
  if (b[p][zona === 25 ? 24 : zona - 1] > 0) messaggio('Questa pedina non può muovere con i dadi rimasti.');
}
// Trascinamento: porta la pedina sulla destinazione scelta (anche usando entrambi i dadi).
function muoviVerso(da, z) {
  const strada = destinazioni(da).get(z);
  T.sel = null;
  if (strada) { T.passi.push(...strada); T.gruppi.push(strada.length); messaggioMossa(); }
  disegna();
}
// Tocco sui dadi: a mossa completa conferma, altrimenti inverte l'ordine.
function toccaDadi() {
  const g = S.g;
  if (g && g.fase === 'revisione') { via(); return; } // in revisione i dadi fanno da «Gioca il bot»
  if (!g || T.esame || !umano(g.turno) || g.fase !== 'muovi' || !T.legali || T.occupato || !T.legali.lunghezza) return;
  if (mossaCompleta()) { conferma(); return; }
  if (g.dadi[0] !== g.dadi[1]) { T.ordine.reverse(); messaggioMossa(); disegna(); }
}
const sulDadi = (x, y) => S.g && umano(S.g.turno) && (S.g.fase === 'muovi' || S.g.fase === 'revisione') && S.g.dadi && Math.abs(x - (S.g.turno === 0 ? RX : LX) - 3 * PW) <= 64 && Math.abs(y - CY) <= 34;
function annulla() {
  if (!T.gruppi.length) return;
  T.passi.splice(T.passi.length - T.gruppi.pop());
  T.sel = null;
  messaggioMossa();
  disegna();
}

// ---------- disegno della tavola (SVG 1000 × 640) ----------
const PW = 64, LX = 88, RX = 528, BX = 472, BW = 56, TX = 936, TW = 52, TOP = 32, BOT = 608, PL = 232, RAGGIO = 27, PASSO = 50, CY = 320;
const COL = { telaio: '#5a3b22', panno: '#1f4d3a', puntoA: '#e6d7b8', puntoB: '#b5452f', chiara: '#f7f1e3', bordoChiara: '#8a7d66', scura: '#2a2724', bordoScura: '#000', oro: '#e8b84a', verde: '#7be0a0', freccia: '#ffb347', anteprima: '#5cc8ff', colpo: '#ff5a4a' };
function xPunto(q) {
  if (q <= 6) return RX + (6 - q) * PW + PW / 2;
  if (q <= 12) return LX + (12 - q) * PW + PW / 2;
  if (q <= 18) return LX + (q - 13) * PW + PW / 2;
  return RX + (q - 19) * PW + PW / 2;
}
const inAlto = q => q >= 13;
const yPedina = (q, i) => (inAlto(q) ? TOP + RAGGIO + i * PASSO : BOT - RAGGIO - i * PASSO);
const qDi = (p, punto) => (p === 0 ? punto : 25 - punto); // punto del giocatore p → numerazione della tavola (la tua)

function pedina(x, y, chiara, evidenzia) {
  const bordo = evidenzia ? COL.oro : chiara ? COL.bordoChiara : COL.bordoScura;
  return `<circle cx="${x}" cy="${y}" r="${RAGGIO}" fill="${chiara ? COL.chiara : COL.scura}" stroke="${bordo}" stroke-width="${evidenzia ? 5 : 2}"/>` +
    `<circle cx="${x}" cy="${y}" r="${RAGGIO - 8}" fill="none" stroke="${chiara ? '#d9cfbb' : '#46413c'}" stroke-width="2"/>`;
}
const PUNTINI = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };
function dadoSvg(x, y, v, spento, opacita) {
  const s = 46, r = 4.6, o = 11;
  const pos = PUNTINI[v];
  return `<g opacity="${opacita ?? (spento ? 0.35 : 1)}"><rect x="${x - s / 2}" y="${y - s / 2}" width="${s}" height="${s}" rx="8" fill="#fffaf0" stroke="#6b5c45" stroke-width="2"/>` +
    pos.map(([a, b]) => `<circle cx="${x + a * o}" cy="${y + b * o}" r="${r}" fill="#2a2724"/>`).join('') + '</g>';
}
const numeroPila = (x, y, n, chiara) => `<text x="${x}" y="${y + 7}" text-anchor="middle" font-size="20" font-weight="700" fill="${chiara ? '#222' : '#fff'}" font-family="system-ui">${n}</text>`;

// Posizione della pedina del bot coinvolta in un passo, sulla posizione bb (prima o dopo il passo).
// Posizione della pedina del giocatore p coinvolta in un passo, sulla posizione bb (prima o dopo il passo).
function posPedina(bb, p, punto) {
  const alto = n => Math.max(n - 1, 0);
  if (punto === 25) return { x: BX + BW / 2, y: p === 1 ? CY + 44 + Math.min(alto(bb[1][24]), 3) * 40 : CY - 44 - Math.min(alto(bb[0][24]), 3) * 40 };
  if (punto === 0) return p === 1 ? { x: TX + TW / 2, y: TOP + 12 + alto(R.fuori(bb, 1)) * 15 } : { x: TX + TW / 2, y: BOT - 14 - alto(R.fuori(bb, 0)) * 15 };
  const q = qDi(p, punto);
  return { x: xPunto(q), y: yPedina(q, Math.min(alto(bb[p][punto - 1]), 4)) };
}
function freccia(a, b, colore = COL.freccia, punta = 'punta') {
  // curva verso il centro della tavola, così le frecce sulla stessa fila non escono dal bordo
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const cx = mx + (500 - mx) * 0.2, cy = my + (CY - my) * 0.4;
  const dx = b.x - cx, dy = b.y - cy, l = Math.hypot(dx, dy) || 1;
  const ex = b.x - (dx / l) * RAGGIO * 0.75, ey = b.y - (dy / l) * RAGGIO * 0.75;
  const d = `M${a.x.toFixed(1)},${a.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}`;
  return `<path d="${d}" fill="none" stroke="#000" stroke-opacity=".4" stroke-width="10" stroke-linecap="round"/>` +
    `<path d="${d}" fill="none" stroke="${colore}" stroke-width="5.5" stroke-linecap="round" marker-end="url(#${punta})"/>`;
}
// Restituisce [sotto, sopra]: i "fantasmi" vanno sotto le pedine, frecce e colpi sopra.
function mossaSvg(u) {
  if (!u || !u.bPrima || !u.passi.length) return ['', ''];
  const p = u.giocatore, colore = p === 1 ? COL.freccia : COL.anteprima, punta = p === 1 ? 'punta' : 'punta2';
  const sotto = [], sopra = [];
  const b = R.clona(u.bPrima);
  u.passi.forEach((s, i) => {
    const p0 = posPedina(b, p, s.da);
    const intermedio = s.da !== 25 && u.passi.slice(0, i).some(t => t.a === s.da);
    R.applica(b, p, s.da, s.a);
    const p1 = posPedina(b, p, s.a);
    if (intermedio) sopra.push(`<circle cx="${p0.x}" cy="${p0.y}" r="7" fill="${colore}" stroke="#000" stroke-opacity=".4" stroke-width="2"/>`);
    else sotto.push(`<circle cx="${p0.x}" cy="${p0.y}" r="${RAGGIO - 1}" fill="${p === 1 ? COL.scura : COL.chiara}" fill-opacity=".3" stroke="${p === 1 ? '#000' : '#fff'}" stroke-opacity=".7" stroke-width="2" stroke-dasharray="5 4"/>`);
    sopra.push(freccia(p0, p1, colore, punta));
    if (s.colpo) sopra.push(`<circle cx="${p1.x}" cy="${p1.y}" r="${RAGGIO + 4}" fill="none" stroke="${COL.colpo}" stroke-width="4"/>`);
  });
  return [sotto.join(''), sopra.join('')];
}

// Raddoppio in attesa di risposta da una persona: dove disegnare il cubo offerto (lato di chi risponde).
function cuboOfferto() {
  const g = S.g;
  if (!g || g.fase !== 'risposta' || T.esame) return null;
  const chiRisponde = 1 - g.turno;
  if (!umano(chiRisponde)) return null;
  return { x: (chiRisponde === 0 ? RX : LX) + 3 * PW, chi: chiRisponde };
}
const sulCuboOfferto = (x, y) => { const c = cuboOfferto(); return c && Math.abs(x - c.x) <= 56 && Math.abs(y - CY) <= 56; };

// Mossa da mostrare sulla tavola durante la revisione: quella scelta in classifica, altrimenti la tua.
function anteprima() {
  const { rev } = revAttiva();
  const p = (rev && rev.giocatore) || 0;
  // nel riesame di una mossa obbligata (senza classifica) si mostra la mossa giocata
  const v = voceEsame();
  if (!rev && v && v.tipo === 'mossa' && v.passi && v.bPrima) return { b: applicaPassi(v.bPrima, v.giocatore, v.passi), passi: v.passi, bPrima: v.bPrima, p: v.giocatore };
  if (!rev) return null;
  const i = T.anteprima ?? (T.esame ? rev.iMia : null);
  if (i === null) return null;
  const r = rev.righe[i];
  const x = r && R.passiDaNotazione(rev.bPrima, p, r.mossa);
  return x ? { b: x.b, passi: x.passi, bPrima: rev.bPrima, riga: r, i, p } : null;
}

function disegna() {
  const g = S.g;
  const svg = $('tavola');
  if (!g) { svg.innerHTML = ''; disegnaAzioni(); return; }
  const esame = voceEsame();
  const ant = g.fase === 'revisione' || esame ? anteprima() : null;
  const pg = g.turno === 1 ? 1 : 0; // chi sta muovendo (nella modalità di gioco, se tocca a te è 0)
  const b = ant ? ant.b : esame && esame.bPrima ? esame.bPrima : T.mostra || (T.passi.length ? applicaPassi(g.b, pg, T.passi) : g.b);
  const mioTurno = umano(g.turno) && g.fase === 'muovi' && T.legali && !T.occupato && !esame;
  // sorgenti, selezione e destinazioni sono nella numerazione di chi muove: le porto in quella della tavola
  const src = new Set(mioTurno ? [...sorgenti()].map(k => aTavola(pg, k)) : []);
  const dest = new Map(mioTurno && T.sel !== null ? [...destinazioni(T.sel).entries()].map(([k, v]) => [aTavola(pg, k), v]) : []);
  const selT = mioTurno && T.sel !== null ? aTavola(pg, T.sel) : null;
  svg.classList.toggle('trascinabile', !!mioTurno);
  const trascino = T.drag && T.drag.mosso;
  // posizione da disegnare: durante il trascinamento la pedina presa non è più sul suo punto
  const bVis = trascino ? R.clona(b) : b;
  if (trascino) bVis[pg][T.drag.da === 25 ? 24 : T.drag.da - 1]--;
  const u = ant ? { giocatore: ant.p || 0, passi: ant.passi, bPrima: ant.bPrima } : esame ? null : T.ultimaVis || g.ultima;
  // la mossa dell'avversario resta sulla tavola finché chi è di turno non ha tirato i dadi (o mentre la si rivede);
  // su FIBS, quando tocca a te, resta finché non inizi a muovere: i tuoi dadi possono arrivare subito dopo la sua mossa
  const tirato = (FIBS ? !umano(g.turno) : umano(g.turno)) && g.fase === 'muovi' && u && u.giocatore !== g.turno && !ant && !T.ultimaVis;
  const [fantasmi, frecce] = !T.passi.length && !trascino && !tirato && u && (u.giocatore === 1 || u.auto || ant || due()) ? mossaSvg(u) : ['', ''];
  const marker = (id, c) => `<marker id="${id}" viewBox="0 0 10 10" refX="3" refY="5" markerWidth="3.6" markerHeight="3.6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${c}"/></marker>`;
  const o = [`<defs>${marker('punta', COL.freccia)}${marker('punta2', COL.anteprima)}</defs>`];
  // telaio, panno, vassoio
  o.push(`<rect x="72" y="16" width="${TX + TW + 8 - 72}" height="608" rx="10" fill="${COL.telaio}"/>`);
  o.push(`<rect x="${LX}" y="${TOP}" width="${6 * PW}" height="${BOT - TOP}" fill="${COL.panno}"/>`);
  o.push(`<rect x="${RX}" y="${TOP}" width="${6 * PW}" height="${BOT - TOP}" fill="${COL.panno}"/>`);
  o.push(`<rect x="${TX}" y="${TOP}" width="${TW}" height="${BOT - TOP}" rx="4" fill="#3b2715"/>`);
  // punte e numeri (dal tuo punto di vista)
  for (let q = 1; q <= 24; q++) {
    const x = xPunto(q), alto = inAlto(q);
    const yb = alto ? TOP : BOT, yp = alto ? TOP + PL : BOT - PL;
    o.push(`<polygon points="${x - PW / 2 + 2},${yb} ${x + PW / 2 - 2},${yb} ${x},${yp}" fill="${q % 2 ? COL.puntoB : COL.puntoA}"/>`);
    o.push(`<text x="${x}" y="${alto ? 12 : 636}" text-anchor="middle" font-size="15" fill="currentColor" opacity=".6" font-family="system-ui">${q}</text>`);
  }
  // evidenziazioni
  for (let q = 1; q <= 24; q++) {
    const x = xPunto(q), alto = inAlto(q);
    let colore = null, op = 0;
    if (selT === q) { colore = COL.oro; op = 0.35; } else if (src.has(q) && selT === null) { colore = COL.oro; op = 0.16; }
    if (dest.has(q)) { colore = COL.verde; op = 0.28; }
    if (colore) o.push(`<rect x="${x - PW / 2}" y="${alto ? TOP : CY}" width="${PW}" height="${alto ? CY - TOP : BOT - CY}" fill="${colore}" opacity="${op}"/>`);
  }
  // da dove sono partite le pedine del bot (sotto le pedine: si vedono solo dove il punto è rimasto vuoto)
  o.push(fantasmi);
  // pedine sui punti
  for (let q = 1; q <= 24; q++) {
    const n0 = bVis[0][q - 1], n1 = bVis[1][24 - q], n = n0 || n1;
    if (!n) continue;
    const chiara = n0 > 0, x = xPunto(q), vis = Math.min(n, 5);
    for (let i = 0; i < vis; i++) o.push(pedina(x, yPedina(q, i), chiara, selT === q && i === vis - 1));
    if (n > 5) o.push(numeroPila(x, yPedina(q, 4), n, chiara));
  }
  // barra
  const bx = BX + BW / 2;
  o.push(`<rect x="${BX}" y="16" width="${BW}" height="608" fill="${COL.telaio}"/>`);
  if (selT === 25) o.push(`<rect x="${BX}" y="${pg === 0 ? TOP : CY}" width="${BW}" height="${pg === 0 ? CY - TOP : BOT - CY}" fill="${COL.oro}" opacity=".35"/>`);
  for (let i = 0; i < bVis[0][24]; i++) o.push(pedina(bx, CY - 44 - Math.min(i, 3) * 40, true, selT === 25 && pg === 0 && i === bVis[0][24] - 1));
  if (bVis[0][24] > 4) o.push(numeroPila(bx, CY - 44 - 3 * 40, bVis[0][24], true));
  for (let i = 0; i < bVis[1][24]; i++) o.push(pedina(bx, CY + 44 + Math.min(i, 3) * 40, false, selT === 25 && pg === 1 && i === bVis[1][24] - 1));
  if (bVis[1][24] > 4) o.push(numeroPila(bx, CY + 44 + 3 * 40, bVis[1][24], false));
  // vassoio: pedine uscite (tue in basso, del bot in alto)
  const f0 = R.fuori(b, 0), f1 = R.fuori(b, 1);
  for (let i = 0; i < f0; i++) o.push(`<rect x="${TX + 5}" y="${BOT - 6 - (i + 1) * 15}" width="${TW - 10}" height="13" rx="3" fill="${COL.chiara}" stroke="${COL.bordoChiara}"/>`);
  for (let i = 0; i < f1; i++) o.push(`<rect x="${TX + 5}" y="${TOP + 6 + i * 15}" width="${TW - 10}" height="13" rx="3" fill="${COL.scura}" stroke="#555"/>`);
  const contatore = (y, n) => `<text x="${TX + TW / 2}" y="${y}" text-anchor="middle" font-size="19" font-weight="800" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke" font-family="system-ui">${n}</text>`;
  if (f0) o.push(contatore(BOT - 6 - f0 * 15 - 7, f0));
  if (f1) o.push(contatore(TOP + 6 + f1 * 15 + 19, f1));
  if (dest.has(0)) o.push(`<rect x="${TX}" y="${pg === 0 ? CY : TOP}" width="${TW}" height="${pg === 0 ? BOT - CY : CY - TOP}" rx="4" fill="${COL.verde}" opacity=".45"/>`);
  // segnaposto delle destinazioni
  for (const q of dest.keys()) {
    if (q === 0) continue;
    const k = daTavola(pg, q);
    o.push(`<circle cx="${xPunto(q)}" cy="${yPedina(q, Math.min(b[pg][k - 1], 4))}" r="${RAGGIO - 4}" fill="none" stroke="${COL.verde}" stroke-width="4" stroke-dasharray="7 5"/>`);
  }
  // dadi (a destra i tuoi, a sinistra quelli del bot)
  if (g.dadi && g.fase !== 'fine' && !esame) {
    const cx = g.turno === 0 ? RX + 3 * PW : LX + 3 * PW;
    const usati = T.passi.map(s => s.dado);
    const mie = umano(g.turno) && !(g.auto && !REG) && g.fase === 'muovi' && T.legali && T.legali.lunghezza;
    const [d1, d2] = mie && T.ordine ? T.ordine : g.dadi;
    if (mie && mossaCompleta()) {
      o.push(`<rect x="${cx - 64}" y="${CY - 32}" width="128" height="64" rx="12" fill="${COL.verde}" fill-opacity=".18" stroke="${COL.verde}" stroke-width="4"/>`);
    } else if (mie) {
      const primo = d1 === d2 ? 0 : !usati.includes(d1) ? 0 : 1;
      o.push(`<rect x="${cx - 30 + primo * 60 - 29}" y="${CY - 29}" width="58" height="58" rx="11" fill="none" stroke="${COL.oro}" stroke-width="4"/>`);
    }
    if (d1 === d2) {
      const resto = 4 - usati.length;
      o.push(dadoSvg(cx - 30, CY, d1, resto < 1), dadoSvg(cx + 30, CY, d2, resto < 2));
      if (umano(g.turno) && resto > 0 && resto < 4) o.push(`<text x="${cx + 64}" y="${CY + 7}" font-size="20" fill="#fff" font-weight="700">×${resto}</text>`);
    } else {
      o.push(dadoSvg(cx - 30, CY, d1, usati.includes(d1)), dadoSvg(cx + 30, CY, d2, usati.includes(d2)));
    }
  }
  // nel riesame: i dadi della mossa che stai guardando
  if (esame && esame.dadi) { const ex = (esame.giocatore === 1 ? LX : RX) + 3 * PW; o.push(dadoSvg(ex - 30, CY, Math.max(...esame.dadi)), dadoSvg(ex + 30, CY, Math.min(...esame.dadi))); }
  // dadi dell'ultimo tiro dell'avversario, in trasparenza, sul suo lato
  if (u && !ant && !tirato && !cuboOfferto() && u.dadi && u.giocatore !== g.turno && g.fase !== 'fine' && (due() || (g.turno === 0 && u.giocatore === 1))) {
    const ux = (u.giocatore === 1 ? LX : RX) + 3 * PW;
    o.push(dadoSvg(ux - 30, CY, u.dadi[0], false, 0.5), dadoSvg(ux + 30, CY, u.dadi[1], false, 0.5));
  }
  // frecce della mossa del bot
  o.push(frecce);
  // cubo: al centro se libero, verso chi lo possiede
  const cuboVal = esame ? esame.cuboVal || 1 : g.cubo, cuboProp = esame && esame.prop !== undefined ? esame.prop : esame ? -1 : g.proprietario;
  const cuboY = cuboProp === -1 ? CY : cuboProp === 0 ? BOT - 26 : TOP + 26;
  const offerta = cuboOfferto();
  if (offerta) {
    // raddoppio offerto: il cubo, con il nuovo valore, passa sul lato di chi deve rispondere; toccandolo si accetta
    o.push(`<rect x="${offerta.x - 38}" y="${CY - 38}" width="76" height="76" rx="12" fill="#fffaf0" stroke="${COL.oro}" stroke-width="6"/>` +
      `<text x="${offerta.x}" y="${CY + 13}" text-anchor="middle" font-size="38" font-weight="800" fill="#2a2724" font-family="system-ui">${g.cubo * 2}</text>` +
      `<text x="${offerta.x}" y="${CY + 64}" text-anchor="middle" font-size="17" font-weight="700" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke" font-family="system-ui">tocca per accettare</text>`);
  } else {
    // bordo dorato quando puoi raddoppiare: toccando il cubo raddoppi
    const puoi = !esame && !EXT && umano(g.turno) && g.fase === 'preTiro' && !g.auto && puoRaddoppiare(g.turno);
    o.push(`<rect x="16" y="${cuboY - 24}" width="48" height="48" rx="7" fill="#fffaf0" stroke="${puoi ? COL.oro : '#6b5c45'}" stroke-width="${puoi ? 5 : 2}"/>` +
      `<text x="40" y="${cuboY + 8}" text-anchor="middle" font-size="22" font-weight="800" fill="#2a2724" font-family="system-ui">${cuboVal === 1 ? 64 : cuboVal}</text>`);
  }
  if (S.match.lunghezza && S.match.crawford) o.push(`<text x="40" y="${CY + 44}" text-anchor="middle" font-size="12" fill="currentColor" opacity=".7" font-family="system-ui">Crawford</text>`);
  // zone toccabili (sopra a tutto)
  for (let q = 1; q <= 24; q++) {
    const x = xPunto(q), alto = inAlto(q);
    o.push(`<rect class="zona" data-z="${q}" x="${x - PW / 2}" y="${alto ? 0 : CY}" width="${PW}" height="${alto ? CY : 640 - CY}" fill="transparent"/>`);
  }
  o.push(`<rect class="zona" data-z="25" x="${BX}" y="0" width="${BW}" height="640" fill="transparent"/>`);
  o.push(`<rect class="zona" data-z="0" x="${TX - 4}" y="0" width="${TW + 12}" height="640" fill="transparent"/>`);
  // pedina trascinata (segue il dito)
  if (trascino) o.push(`<g id="volante" transform="translate(${T.drag.x.toFixed(1)},${T.drag.y.toFixed(1)})" pointer-events="none">` +
    `<circle r="${RAGGIO + 3}" cy="5" fill="#000" opacity=".3"/>${pedina(0, 0, pg === 0, true)}</g>`);
  svg.innerHTML = o.join('');
  document.body.classList.toggle('in-revisione', g.fase === 'revisione' || !!esame);
  document.body.classList.toggle('partita-finita', g.fase === 'fine');
  // telefono in orizzontale si vede solo la tavola: i pulsanti compaiono solo per ciò che non si fa con un tocco
  document.body.classList.toggle('serve-azioni', g.fase === 'fine' || !!esame || !!g.auto || (g.fase === 'risposta' && umano(1 - g.turno)));
  disegnaInfo(b);
  disegnaAzioni();
  disegnaStoria();
}

function disegnaInfo(b) {
  if (EXT) { EXT.info(b); return; }
  const m = S.match;
  const e0 = esc(etichetta(0)), e1 = esc(etichetta(1));
  $('sottotitolo').textContent = (T.motorePronto ? '' : 'Carico il motore… · ') + (persone() ? `${nomeDi(0)} (in basso) – ${nomeDi(1)}` : `Bot: ${nomeLivello(S.imp.livello)}`) +
    (S.imp.tutor ? ' · tutor attivo' : '') + (aMano() ? ' · dadi a mano' : '');
  $('punteggio').innerHTML = m.lunghezza
    ? `Match a ${m.lunghezza}: <b>${e0} ${m.punteggio[0]}</b> · <b>${e1} ${m.punteggio[1]}</b>${m.crawford ? ' (Crawford)' : ''}`
    : `Money: <b>${e0} ${S.sessione[0]}</b> · <b>${e1} ${S.sessione[1]}</b>`;
  if (b) $('pip').textContent = `Pip: ${etichetta(0)} ${R.pip(b, 0)} · ${etichetta(1)} ${R.pip(b, 1)}`;
  disegnaBarraOrizz(b);
}
// barra sottile del telefono in orizzontale: menu, equity con probabilità, pip, punteggio, Annulla
function disegnaBarraOrizz(b) {
  if (!$('barraOrizz') || !S.g) return;
  const g = S.g, m = S.match;
  b = b || g.b;
  // nel riesame la tavola mostra il passato: la valutazione (della posizione attuale) non si mostra
  const v = T.esame ? null : T.valut;
  if ($('vEq')) $('vEq').innerHTML = v ? `<b>${num(v.eq, 2)}</b><span class="v-prob"><span style="width:${Math.round(v.vince * 100)}%"></span></span>${Math.round(v.vince * 100)}%` : '';
  $('oEq').textContent = v ? num(v.eq, 2) : '';
  $('oProb').style.width = v ? `${Math.round(v.vince * 100)}%` : '50%';
  $('oProbTesto').textContent = v ? `${Math.round(v.vince * 100)}%` : '';
  $('oPip').innerHTML = `pip <b>${R.pip(b, 0)}</b> · ${R.pip(b, 1)}`;
  $('oPunti').innerHTML = m.lunghezza ? `<b>${m.punteggio[0]}</b>–${m.punteggio[1]} <span class="muted">/${m.lunghezza}${m.crawford ? ' C' : ''}</span>` : `<b>${S.sessione[0]}</b>–${S.sessione[1]}`;
  $('btnAnnullaOrizz').hidden = !(umano(g.turno) && !g.auto && g.fase === 'muovi' && T.passi.length && !T.occupato && !T.esame);
}


// ---------- tastierino dei dadi (dadi a mano; lo usa anche il registratore) ----------
const facciaDado = n => `<svg viewBox="-20 -20 40 40" aria-hidden="true"><rect x="-17" y="-17" width="34" height="34" rx="7" fill="#fffaf0" stroke="#6b5c45" stroke-width="2"/>` +
  PUNTINI[n].map(([a, b]) => `<circle cx="${a * 9}" cy="${b * 9}" r="3.6" fill="#2a2724"/>`).join('') + '</svg>';
// primo: la faccia già toccata (o null); due tocchi danno il tiro, la stessa faccia due volte un doppio
// (nel tiro d'apertura, apertura = true, i doppi non valgono)
function tastierinoDadi(titolo, primo, apertura) {
  const nota = apertura ? ' · tocca due facce diverse' : ' · tocca due facce (per un doppio la stessa due volte)';
  return `<div class="tastierino"><div class="tastierino-titolo">${titolo}` +
    `<span class="muted">${primo ? ` · primo dado: ${primo} <button type="button" class="link" data-azzera="1">cambia</button>` : nota}</span></div>` +
    `<div class="facce">${[1, 2, 3, 4, 5, 6].map(n => `<button type="button" data-dado="${n}" aria-label="Dado ${n}" class="${primo === n ? 'on' : ''}">${facciaDado(n)}</button>`).join('')}</div></div>`;
}
// Sotto la tavola: il tastierino quando servono i dadi a mano, e «Indietro» / «Termina partita» / «Correggi i dadi».
function disegnaPannello() {
  const g = S.g, pan = $('pannello');
  if (!pan || EXT) return; // nel registratore e su FIBS il pannello lo disegnano registra.js e fibs.js
  let html = '';
  const nome = p => esc(persone() ? nomeDi(p) : p === 0 ? 'Tu' : 'Bot');
  if (g && !T.esame && aMano()) {
    if (g.fase === 'apertura') {
      html = `<div class="card"><div class="tastierino-titolo">Tiro d'apertura: chi inizia?</div>` +
        `<div class="seg">${[0, 1].map(p => `<button type="button" data-inizia="${p}" class="${g.inizia === p ? 'on' : ''}">${nome(p)}</button>`).join('')}</div>` +
        tastierinoDadi("Dadi del tiro d'apertura", T.dadoPrimo, true) + '</div>';
    } else if (g.fase === 'dadi' || (g.fase === 'preTiro' && umano(g.turno) && !g.auto)) {
      const titolo = persone() ? `Dadi di ${esc(nomeDi(g.turno))}` : g.turno === 0 ? 'I tuoi dadi' : 'Dadi del bot';
      html = `<div class="card">${tastierinoDadi(titolo, T.dadoPrimo)}</div>`;
    }
  }
  const tastiera = !!html; // col telefono in orizzontale il tastierino resta visibile, sopra la tavola
  if (g && !T.esame) {
    const sec = [];
    const dis = puoAnnullare() ? '' : ' disabled';
    if (persone()) {
      sec.push(`<button type="button" class="ghost" data-a="indietro"${dis}>↶ Indietro</button>`);
      if (g.fase !== 'fine') sec.push(`<button type="button" class="ghost" data-a="termina"${T.occupato ? ' disabled' : ''}>Termina partita…</button>`);
    } else if (aMano() && g.annulla && g.annulla.length && g.fase !== 'fine') {
      sec.push(`<button type="button" class="ghost" data-a="indietro"${dis} title="Torna all'ultimo inserimento dei dadi (anche se il bot ha già mosso)">↶ Correggi i dadi</button>`);
    }
    if (sec.length) html += `<div class="riga-secondaria">${sec.join('')}</div>`;
  }
  pan.innerHTML = html;
  document.body.classList.toggle('serve-pannello', tastiera);
}

function disegnaAzioni() {
  if (EXT) { EXT.azioni(); return; }
  const g = S.g, box = $('azioni');
  const bottoni = [];
  const btn = (testo, azione, cls = '', disab = false) => bottoni.push(`<button class="${cls}" data-a="${azione}"${disab ? ' disabled' : ''}>${testo}</button>`);
  const P = persone(), n = p => esc(nomeDi(p));
  // nel riesame col telefono in orizzontale (senza il pannello del tutor) le frecce stanno qui
  const frecceEsame = () => { btn('◀', 'esamePrima', 'ghost solo-orizz', !T.esame.pos); btn('▶', 'esameDopo', 'ghost solo-orizz', T.esame.pos >= T.esame.lista.length - 1); };
  if (!g) btn('Nuova partita', 'nuova', 'primary');
  else if (T.esame && (g.fase !== 'fine' || T.esame.g)) { frecceEsame(); btn('◀ Torna alla partita', 'torna', 'primary'); }
  else if (g.fase === 'fine') { if (T.esame) frecceEsame(); btn(T.esame ? '◀ Riepilogo' : 'Riepilogo', 'riepilogo', 'ghost'); btn(S.match.finito ? 'Nuovo match…' : 'Prossima partita', 'avanti', 'primary'); }
  else if (g.auto) btn('■ Fermati: gioco io', 'ferma', 'primary');
  else if (g.fase === 'apertura' || g.fase === 'dadi') { /* si usa il tastierino qui sotto */ }
  else if (g.fase === 'risposta' && umano(1 - g.turno)) { btn(P ? `${n(1 - g.turno)} passa` : 'Passa', 'passa', 'ghost'); btn(P ? `${n(1 - g.turno)} accetta` : 'Accetta', 'accetta', 'primary'); }
  else if (g.fase === 'revisione') btn('▶ Gioca il bot', 'via', 'primary');
  else if (umano(g.turno) && g.fase === 'preTiro') {
    if (puoRaddoppiare(g.turno)) btn(`${P ? `${n(g.turno)} raddoppia` : 'Raddoppia'} a ${g.cubo * 2}`, 'raddoppia', 'ghost', T.occupato);
    if (!aMano()) btn('Tira i dadi', 'tira', 'primary', T.occupato);
  } else if (umano(g.turno) && g.fase === 'muovi' && T.legali && T.legali.lunghezza) {
    btn('Annulla', 'annulla', 'ghost', !T.passi.length || T.occupato);
    btn('Conferma', 'conferma', 'primary', T.passi.length !== T.legali.lunghezza || T.occupato);
  } else btn(g.turno === 1 && !P ? 'Gioca il bot…' : 'Attendi…', 'niente', 'ghost', true);
  box.innerHTML = bottoni.join('');
  disegnaPannello();
  const decidoIo = g && !g.auto && !T.esame && ((umano(g.turno) && (g.fase === 'muovi' || (g.fase === 'preTiro' && puoRaddoppiare(g.turno)))) || (g.fase === 'risposta' && umano(1 - g.turno)));
  if ($('btnSuggerimento')) $('btnSuggerimento').disabled = !decidoIo || T.occupato;
  if ($('btnAuto')) {
    $('btnAuto').hidden = !g || P || g.auto || g.fase === 'fine' || !!T.esame;
    $('btnAuto').disabled = T.occupato && g && g.turno === 0;
  }
  if ($('btnAnalizza')) $('btnAnalizza').hidden = !g || !!T.esame || !!g.auto || !partiteDi(S.match, true).length;
  const u = g && g.ultima;
  if (!$('btnRivedi')) return;
  const rivedi = g && !g.auto && !T.esame && umano(g.turno) && ['preTiro', 'dadi', 'muovi'].includes(g.fase) && u && u.giocatore !== g.turno && u.passi.length && u.bPrima && !T.passi.length;
  $('btnRivedi').hidden = !rivedi;
  $('btnRivedi').textContent = P && u ? `↺ Rivedi la mossa di ${nomeDi(u.giocatore)}` : '↺ Rivedi la mossa del bot';
  $('btnRivedi').disabled = T.occupato;
}

// ---------- fine partita: riepilogo ----------
// Rating stile FIBS (l'"Elo" del backgammon, 1500 = media) dalla formula usata da gnubg (Kees van den Doel):
// 2050 − (8798 + 25526/N)·errore medio per mossa − (863 − 519/N)·errore medio per decisione di cubo.
// N è la lunghezza del match; per le partite a soldi si usa 7.
const ratingStimato = (epm, epc, n = 7) => Math.round(2050 - (8798 + 25526 / n) * epm - (863 - 519 / n) * epc);
// la formula è lineare: sotto 1000 non ha più senso un numero preciso
const mostraRating = r => (r === null ? '—' : r < 1000 ? 'sotto 1000' : `≈ ${r}`);
const nomeLivello = k => `${LIVELLI[k].nome} · rating ≈ ${LIVELLI[k].rating}`;
function valutaLivello(tasso) {
  const scala = [[2, 'soprannaturale'], [5, 'classe mondiale'], [8, 'esperto'], [12, 'avanzato'], [18, 'intermedio'], [26, 'dilettante'], [35, 'principiante'], [Infinity, 'molto debole']];
  return scala.find(([s]) => tasso < s)[1];
}
// Elo personale: a match finito (nel money a ogni partita) si registra il risultato, una volta sola.
function eloFinePartita(g, valutate, automatiche = 0) {
  if (typeof Elo === 'undefined') return '';
  const m = S.match;
  if (!g.eloContato) {
    g.eloContato = true;
    const mv = valutate.filter(v => v.tipo === 'mossa'), cv = valutate.filter(v => v.tipo !== 'mossa');
    const somma = a => a.reduce((x, v) => x + v.errore, 0);
    const e = { mosse: mv.length, errMosse: somma(mv), cubi: cv.length, errCubi: somma(cv) };
    if (m.lunghezza) {
      m.err = m.err || { mosse: 0, errMosse: 0, cubi: 0, errCubi: 0 };
      for (const k in e) m.err[k] += e[k];
      m.auto = (m.auto || 0) + automatiche;
    }
    if (!m.lunghezza || m.finito) {
      const liv = LIVELLI[S.imp.livello];
      const r = Elo.registra({ tipo: m.lunghezza ? 'match' : 'money', lunghezza: m.lunghezza || 1, livello: S.imp.livello, nomeLivello: liv.nome, avv: liv.rating,
        punti: m.lunghezza ? m.punteggio.slice() : [g.vincitore === 0 ? g.punti : 0, g.vincitore === 1 ? g.punti : 0],
        vinto: m.lunghezza ? m.punteggio[0] >= m.lunghezza : g.vincitore === 0, ...(m.lunghezza ? m.err : e),
        ...((m.lunghezza ? m.auto : automatiche) ? { auto: m.lunghezza ? m.auto : automatiche } : {}) });
      g.elo = { prima: r.prima, dopo: r.dopo, delta: r.delta, prob: r.prob };
    }
    salva();
    aggiornaElo();
  }
  if (!g.elo) return m.lunghezza ? '<p class="muted">Il tuo Elo si aggiorna a fine match.</p>' : '';
  const d = g.elo.delta;
  return `<p class="riga-elo">Il tuo Elo: <b>${Math.round(g.elo.prima)} → ${Math.round(g.elo.dopo)}</b> <span class="${d >= 0 ? 'su' : 'giu'}">(${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1).replace('.', ',')})</span>` +
    ` <span class="muted">· contro ${esc(LIVELLI[S.imp.livello].nome)} (${LIVELLI[S.imp.livello].rating}) avevi il ${Math.round(g.elo.prob * 100)}% di probabilità di vincere${m.lunghezza ? '' : ' (money: ogni partita vale come un match a 1 punto)'}.</span>` +
    ' <button type="button" class="link" data-elo="1">Il mio Elo</button></p>';
}
function aggiornaElo() {
  const b = $('btnElo');
  if (b && typeof Elo !== 'undefined') b.textContent = `Elo ${Math.round(Elo.attuale())}`;
}
document.addEventListener('elo-cambiato', aggiornaElo);

async function mostraFine() {
  if (EXT) { EXT.mostraFine(); return; }
  const g = S.g;
  if (!g || g.fase !== 'fine') return;
  // il riepilogo aspetta le analisi delle ultime decisioni
  if (T.inCorso.size) {
    const testo = $('messaggio').textContent;
    await attendiAnalisi(n => messaggio(`${testo} Analisi in corso: ancora ${n} decision${n === 1 ? 'e' : 'i'}…`));
    if (S.g !== g || g.fase !== 'fine') return;
    messaggio(testo);
  }
  if (persone()) { mostraFineDue(); return; }
  const vinto = g.vincitore === 0;
  const tipo = g.modo === 'passa' ? (vinto ? 'il bot ha passato il raddoppio' : 'hai passato il raddoppio') : ['', 'partita semplice', 'gammon', 'backgammon'][g.valore];
  // le decisioni del pilota automatico non sono tue: non contano negli errori né nel rating
  const valutate = g.storia.filter(v => v.giocatore === 0 && typeof v.errore === 'number' && !v.auto);
  const automatiche = g.storia.filter(v => v.auto && ((v.tipo === 'mossa' && v.scelte > 0) || v.tipo === 'raddoppio' || v.tipo === 'risposta')).length;
  const totale = valutate.reduce((s, v) => s + v.errore, 0);
  const errori = valutate.filter(v => v.errore >= 0.04).sort((a, b) => b.errore - a.errore);
  const m = S.match;
  let rivedibili = [];
  let html = `<h3>${vinto ? 'Hai vinto' : 'Ha vinto il bot'}: ${g.punti} punt${g.punti === 1 ? 'o' : 'i'}</h3><p class="muted">${tipo}${g.cubo > 1 ? `, cubo a ${g.cubo}` : ''}.`;
  if (m.lunghezza) html += ` Match a ${m.lunghezza}: tu ${m.punteggio[0]}, bot ${m.punteggio[1]}.${m.finito ? ` <b>${m.punteggio[0] >= m.lunghezza ? 'Match vinto!' : 'Match perso.'}</b>` : ''}`;
  html += '</p>';
  if (valutate.length) {
    const tasso = (totale / valutate.length) * 1000;
    html += `<p>Decisioni valutate: <b>${valutate.length}</b> · errore totale <b>${num(-totale)}</b> · tasso d'errore <b>${tasso.toFixed(1).replace('.', ',')}</b> (livello stimato: ${valutaLivello(tasso)}).</p>`;
    // rating stimato: di questa partita e di tutte quelle giocate finora
    const mosse = valutate.filter(v => v.tipo === 'mossa'), cubi = valutate.filter(v => v.tipo !== 'mossa');
    const somma = a => a.reduce((x, v) => x + v.errore, 0);
    if (!g.statContata) {
      Object.assign(S.stat, { mosse: S.stat.mosse + mosse.length, errMosse: S.stat.errMosse + somma(mosse), cubi: S.stat.cubi + cubi.length, errCubi: S.stat.errCubi + somma(cubi) });
      g.statContata = true;
      salva();
    }
    const n = m.lunghezza || 7;
    const rp = mosse.length >= 10 ? ratingStimato(somma(mosse) / mosse.length, cubi.length ? somma(cubi) / cubi.length : 0, n) : null;
    const st = S.stat;
    const rt = st.mosse ? ratingStimato(st.errMosse / st.mosse, st.cubi ? st.errCubi / st.cubi : 0, n) : null;
    html += `<p>Il tuo rating stimato: <b>${rp === null ? 'servono almeno 10 mosse valutate' : mostraRating(rp)}</b> in questa partita` + (st.mosse > mosse.length ? `, <b>${mostraRating(rt)}</b> su tutte le ${st.mosse} mosse valutate finora` : '') +
      `. <span class="muted">Il bot (${esc(LIVELLI[S.imp.livello].nome)}) è ≈ ${LIVELLI[S.imp.livello].rating}. Stima con la formula di gnubg: diventa affidabile dopo qualche centinaio di mosse.</span></p>`;
    rivedibili = errori.filter(v => v.bPrima && (v.righe || v.c)).map(v => g.storia.indexOf(v));
    if (rivedibili.length) html += '<p class="muted" style="margin-bottom:0">Tocca un errore per rivederlo sulla tavola.</p>';
    html += errori.length ? '<ul class="errori-partita">' + errori.map(v => {
      const gz = giudizio(v.errore);
      const k = rivedibili.indexOf(g.storia.indexOf(v));
      const cosa = v.tipo === 'mossa' ? `Dadi ${dt(v.dadi)}: hai giocato ${mossaHtml(v.notazione)}, meglio ${mossaHtml(v.migliore)}${v.perche && v.perche[0] ? ` <span class="muted">(${esc(v.perche[0])})</span>` : ''}`
        : v.tipo === 'risposta' ? `Risposta al raddoppio: giusto <b>${esc(v.corretta)}</b>` : `Cubo: giusto <b>${esc(v.corretta)}</b>`;
      return `<li${k >= 0 ? ` class="cliccabile" data-k="${k}"` : ''}><span class="etichetta ${gz.cls}">${gz.etichetta} ${num(-v.errore)}</span> ${cosa}</li>`;
    }).join('') + '</ul>' : '<p>Nessun errore significativo. Ottimo!</p>';
  } else if (S.imp.tutor) html += '<p class="muted">Nessuna decisione valutata in questa partita.</p>';
  if (automatiche) html += `<p class="muted">🤖 Il pilota automatico ha preso ${automatiche === 1 ? 'una decisione' : `${automatiche} decisioni`} al posto tuo: non sono contate negli errori né nel rating stimato.</p>`;
  html += eloFinePartita(g, valutate, automatiche);
  html += `<p style="margin:12px 0 0"><button type="button" class="ghost" data-analizza="1">📊 Analizza ${m.lunghezza ? 'il match' : 'le partite'}</button></p>`;
  $('fineCorpo').innerHTML = html;
  T.rivedibili = rivedibili;
  $('btnAvanti').textContent = m.finito ? 'Nuovo match…' : 'Prossima partita';
  // la scelta precedente non deve valere se la finestra si chiude con Esc
  if (!$('dlgFine').open) { $('dlgFine').returnValue = ''; $('dlgFine').showModal(); }
}

// Scheda di un giocatore nel riepilogo a due (anche nel registratore): decisioni, errore, tasso e rating stimato.
// titolo: HTML già protetto; n: lunghezza del match per la formula del rating (7 per il money).
function schedaGiocatore(val, titolo, n = 7) {
  const mosse = val.filter(v => v.tipo === 'mossa'), cubi = val.filter(v => v.tipo !== 'mossa');
  const somma = a => a.reduce((x, v) => x + v.errore, 0);
  const tot = somma(val);
  const tasso = val.length ? (tot / val.length) * 1000 : 0;
  const r = mosse.length >= 10 ? ratingStimato(somma(mosse) / mosse.length, cubi.length ? somma(cubi) / cubi.length : 0, n) : null;
  return `<div class="scheda-giocatore"><div class="nome-giocatore">${titolo}</div>` +
    (val.length ? `<div>Decisioni valutate: <b>${val.length}</b></div><div>Errore totale: <b>${num(-tot)}</b></div>` +
      `<div>Tasso d'errore: <b>${tasso.toFixed(1).replace('.', ',')}</b> <span class="muted">(${valutaLivello(tasso)})</span></div>` +
      `<div>Rating stimato: <b>${r === null ? 'servono 10 mosse' : mostraRating(r)}</b></div>` : '<div class="muted">Nessuna decisione valutata.</div>') + '</div>';
}
const TIPI_VITTORIA = ['', 'partita semplice', 'gammon', 'backgammon'];
// Riepilogo di una partita tra due persone: gnubg giudica entrambi; l'Elo personale non cambia.
function mostraFineDue() {
  const g = S.g, m = S.match;
  const nome = p => esc(nomeDi(p));
  const tipo = g.modo === 'passa' ? `${nome(1 - g.vincitore)} ha passato il raddoppio` : g.modo === 'abbandono' ? `abbandono: ${TIPI_VITTORIA[g.valore]}` : TIPI_VITTORIA[g.valore];
  const n = m.lunghezza || 7;
  const valutate = p => g.storia.filter(v => v.giocatore === p && typeof v.errore === 'number' && !v.irrilevante);
  let html = `<h3>${nome(g.vincitore)} vince ${g.punti} punt${g.punti === 1 ? 'o' : 'i'}</h3><p class="muted">${tipo}${g.cubo > 1 ? `, cubo a ${g.cubo}` : ''}.`;
  if (m.lunghezza) html += ` Match a ${m.lunghezza}: ${nome(0)} ${m.punteggio[0]}, ${nome(1)} ${m.punteggio[1]}.${m.finito ? ` <b>Match vinto da ${nome(m.punteggio[0] >= m.lunghezza ? 0 : 1)}!</b>` : ''}`;
  else html += ` Money: ${nome(0)} ${S.sessione[0]}, ${nome(1)} ${S.sessione[1]}.`;
  html += '</p>';
  html += `<div class="due-giocatori">${[0, 1].map(p => schedaGiocatore(valutate(p), nome(p) + (p === g.vincitore ? ' 🏆' : ''), n)).join('')}</div>`;
  // nel match: errori sommati partita dopo partita, per il rating stimato su tutto il match
  if (m.lunghezza) {
    if (!g.statContata) {
      m.errDue = m.errDue || [0, 1].map(() => ({ mosse: 0, errMosse: 0, cubi: 0, errCubi: 0 }));
      for (const p of [0, 1]) {
        const val = valutate(p), mv = val.filter(v => v.tipo === 'mossa'), cv = val.filter(v => v.tipo !== 'mossa');
        const e = m.errDue[p];
        e.mosse += mv.length; e.errMosse += mv.reduce((x, v) => x + v.errore, 0);
        e.cubi += cv.length; e.errCubi += cv.reduce((x, v) => x + v.errore, 0);
      }
      g.statContata = true;
      salva();
    }
    const tutte = m.errDue.reduce((x, e) => x + e.mosse, 0) > valutate(0).concat(valutate(1)).filter(v => v.tipo === 'mossa').length;
    if (tutte) {
      const rm = e => (e.mosse >= 10 ? mostraRating(ratingStimato(e.errMosse / e.mosse, e.cubi ? e.errCubi / e.cubi : 0, n)) : 'servono 10 mosse');
      html += `<p>Su tutto il match finora, rating stimato: <b>${nome(0)} ${rm(m.errDue[0])}</b> · <b>${nome(1)} ${rm(m.errDue[1])}</b>.</p>`;
    }
  }
  html += '<p class="muted" style="margin:0">Partita tra due persone: il tuo Elo non cambia.</p>';
  html += '<button class="ghost block" type="button" data-fine="tutta" style="margin-top:10px">Rivedi tutta la partita, mossa per mossa</button>';
  html += `<button class="ghost block" type="button" data-analizza="1" style="margin-top:8px">📊 Analizza ${m.lunghezza ? 'il match' : 'le partite'}</button>`;
  // errori di ciascuno, dal più grave
  const rivedibili = [];
  for (const p of [0, 1]) {
    const errori = valutate(p).filter(v => v.errore >= 0.04).sort((a, b) => b.errore - a.errore);
    html += `<h4 class="titolo-errori">Errori di ${nome(p)} (${errori.length})</h4>`;
    if (!errori.length) { html += '<p class="muted">Nessun errore significativo.</p>'; continue; }
    html += '<ul class="errori-partita">' + errori.map(v => {
      const rivedibile = v.bPrima && (v.righe || v.c);
      const k = rivedibile ? rivedibili.push(g.storia.indexOf(v)) - 1 : -1;
      const gz = giudizio(v.errore);
      const cosa = v.tipo === 'mossa' ? `Dadi ${dt(v.dadi)}: ${mossaHtml(v.notazione)}, meglio ${mossaHtml(v.migliore)}${v.perche && v.perche[0] ? ` <span class="muted">(${esc(v.perche[0])})</span>` : ''}`
        : v.tipo === 'risposta' ? `Risposta al raddoppio: giusto <b>${esc(v.corretta)}</b>` : `Cubo: giusto <b>${esc(v.corretta)}</b>`;
      return `<li${k >= 0 ? ` class="cliccabile" data-k="${k}"` : ''}><span class="etichetta ${gz.cls}">${gz.etichetta} ${num(-v.errore)}</span> ${cosa}</li>`;
    }).join('') + '</ul>';
  }
  $('fineCorpo').innerHTML = html;
  T.rivedibili = rivedibili;
  $('btnAvanti').textContent = m.finito ? 'Nuovo match…' : 'Prossima partita';
  if (!$('dlgFine').open) { $('dlgFine').returnValue = ''; $('dlgFine').showModal(); }
}

// ---------- termina a tavolino (due persone): abbandono o accordo ----------
const TERMINA = { chi: 0, tipo: 1 };
function apriTermina() {
  const g = S.g;
  if (REG || !persone() || !g || g.fase === 'fine' || T.occupato) return;
  TERMINA.chi = g.turno === null || g.turno === undefined ? 0 : g.turno;
  TERMINA.tipo = 1;
  disegnaTermina();
  $('dlgTermina').returnValue = '';
  $('dlgTermina').showModal();
}
function disegnaTermina() {
  const cubo = S.g.cubo;
  $('terminaChi').innerHTML = [0, 1].map(p => `<button type="button" data-chi="${p}" class="${TERMINA.chi === p ? 'on' : ''}">${esc(nomeDi(p))}</button>`).join('');
  $('terminaTipo').innerHTML = [[1, 'Semplice'], [2, 'Gammon'], [3, 'Backgammon']].map(([v, l]) => `<button type="button" data-tipo="${v}" class="${TERMINA.tipo === v ? 'on' : ''}">${l}</button>`).join('');
  const jacoby = !S.match.lunghezza && cubo === 1 && TERMINA.tipo > 1;
  const pt = (jacoby ? 1 : TERMINA.tipo) * cubo;
  $('terminaPunti').textContent = `${nomeDi(TERMINA.chi)} vince ${pt} punt${pt === 1 ? 'o' : 'i'}` + (jacoby ? ' (regola Jacoby: senza cubo girato vale come partita semplice)' : cubo > 1 ? ` (${TERMINA.tipo} × cubo a ${cubo})` : '');
}
su('terminaChi', 'click', e => { if (REG) return; const b = e.target.closest('[data-chi]'); if (b) { TERMINA.chi = +b.dataset.chi; disegnaTermina(); } });
su('terminaTipo', 'click', e => { if (REG) return; const b = e.target.closest('[data-tipo]'); if (b) { TERMINA.tipo = +b.dataset.tipo; disegnaTermina(); } });
su('dlgTermina', 'close', () => {
  if (REG || $('dlgTermina').returnValue !== 'ok' || !S.g || S.g.fase === 'fine' || !persone()) return;
  istantanea();
  info(`Partita chiusa a tavolino: vince ${nomeDi(TERMINA.chi)}.`);
  fineGioco(TERMINA.chi, TERMINA.tipo, 'abbandono');
});

// ---------- «Analizza»: le partite del match, con le statistiche tue e del bot ----------
// Tasso d'errore in millesimi di equity per decisione (come gnubg). Le mosse obbligate non contano;
// le tue decisioni prese dal pilota automatico nemmeno. Le mosse del bot sono valutate dal motore
// al livello del bot (senza il disturbo casuale), le tue dal tutor. In un match tra due persone
// (m.nomi) gnubg valuta entrambi e le colonne portano i loro nomi.
const nomiMatch = m => m.nomi || (m === S.match && persone() ? [nomeDi(0), nomeDi(1)] : null);
function statistiche(partite, p) {
  const st = { mosse: 0, errMosse: 0, migliori: 0, cubi: 0, errCubi: 0, errori: 0, gravi: 0, suggerimenti: 0 };
  for (const g of partite) {
    st.suggerimenti += (p === 0 ? g.suggerimenti : g.suggerimenti1) || 0;
    for (const v of g.storia) {
      if (v.giocatore !== p || typeof v.errore !== 'number' || v.irrilevante || v.auto) continue;
      if (v.tipo === 'mossa') { st.mosse++; st.errMosse += v.errore; if (v.errore < 0.0005) st.migliori++; }
      else if (v.tipo === 'cubo' || v.tipo === 'risposta') { st.cubi++; st.errCubi += v.errore; }
      else continue;
      if (v.errore >= 0.16) st.gravi++; else if (v.errore >= 0.04) st.errori++;
    }
  }
  return st;
}
const tasso = (err, n) => (n ? ((err / n) * 1000).toFixed(1).replace('.', ',') : '—');
function tabellaStatistiche(partite, lunghezza, nomi = null) {
  const a = statistiche(partite, 0), b = statistiche(partite, 1);
  const [ta, tb] = nomi ? nomi.map(esc) : ['Tu', 'Bot'];
  const n = lunghezza || 7;
  const rating = x => (x.mosse >= 10 ? mostraRating(ratingStimato(x.errMosse / x.mosse, x.cubi ? x.errCubi / x.cubi : 0, n)) : '—');
  const pm = x => (x.mosse ? `<span class="muted">${Math.round((x.migliori / x.mosse) * 100)}% migliori</span>` : '');
  const riga = (nome, ta, tb, nota = '') => `<tr><td>${nome}${nota ? ` <span class="muted">${nota}</span>` : ''}</td><td class="num">${ta}</td><td class="num">${tb}</td></tr>`;
  return `<table class="lista-mosse tabella-stat"><thead><tr><th></th><th class="num">${ta}</th><th class="num">${tb}</th></tr></thead><tbody>` +
    riga('Mosse', `${tasso(a.errMosse, a.mosse)} ${pm(a)}`, `${tasso(b.errMosse, b.mosse)} ${pm(b)}`, 'errore per mossa') +
    riga('Cubo', tasso(a.errCubi, a.cubi), b.cubi ? tasso(b.errCubi, b.cubi) : '—', 'errore per decisione') +
    riga('Totale', `<b>${tasso(a.errMosse + a.errCubi, a.mosse + a.cubi)}</b>`, `<b>${tasso(b.errMosse + b.errCubi, b.mosse + b.cubi)}</b>`) +
    riga('Errori', `${a.errori} ? · ${a.gravi} ??`, `${b.errori} ? · ${b.gravi} ??`) +
    riga('Decisioni valutate', a.mosse + a.cubi, b.mosse + b.cubi) +
    riga('Suggerimenti usati', a.suggerimenti, nomi ? b.suggerimenti : '—') +
    riga('Rating stimato', rating(a), rating(b)) + '</tbody></table>';
}
// partite di un match: quelle archiviate più, per il match corrente, quella in corso (o appena finita)
function partiteDi(m, corrente) {
  const lista = (m.partite || []).slice();
  if (corrente && S.g && !lista.some(p => p.numero === S.g.numero) && S.g.storia.length) lista.push(S.g);
  return lista;
}
const rivedibiliDi = g => righeStoria(g).filter(r => r.rivedibile).map(r => r.i);
const numeroNelMatch = g => g.nelMatch || g.numero;
let analisiPrecedente = false; // la finestra mostra il match precedente
function disegnaAnalisi() {
  const prec = analisiPrecedente && S.matchPrecedente;
  const m = prec ? S.matchPrecedente : S.match;
  const partite = partiteDi(m, !prec);
  const titolo = m.lunghezza ? `Match a ${m.lunghezza}` : 'Partite money';
  const nomi = nomiMatch(m);
  const [na, nb] = nomi ? nomi.map(esc) : ['tu', 'bot'];
  const pt = m.lunghezza ? m.punteggio : prec ? m.sessione : S.sessione;
  const esitoMatch = !m.lunghezza || !m.finito ? '' : nomi ? ` · vince ${nomi.map(esc)[m.punteggio[0] >= m.lunghezza ? 0 : 1]}` : m.punteggio[0] >= m.lunghezza ? ' · vinto' : ' · perso';
  const punteggio = `${na} ${pt[0]} · ${nb} ${pt[1]}${esitoMatch}`;
  let html = `<h3>${prec ? 'Match precedente: ' : ''}${titolo} <span class="muted" style="font-weight:500;font-size:15px">${punteggio}</span></h3>`;
  if (!partite.length) html += '<p class="vuoto">Ancora nessuna partita da analizzare.</p>';
  else {
    html += `<h4 class="titolo-appro">${m.lunghezza ? 'Tutto il match' : `Le ultime ${partite.length} partite`}</h4>` + tabellaStatistiche(partite, m.lunghezza, nomi);
    html += '<h4 class="titolo-appro">Partite</h4><ol class="elenco-partite">' + partite.slice().reverse().map(g => {
      const corrente = g === S.g;
      const finita = g.fase === 'fine';
      const esito = !finita ? 'in corso' : `${nomi ? `vince ${nomi.map(esc)[g.vincitore]}` : g.vincitore === 0 ? 'hai vinto' : 'ha vinto il bot'} ${g.punti} punt${g.punti === 1 ? 'o' : 'i'}` +
        (g.modo === 'passa' ? ' (raddoppio passato)' : g.modo === 'abbandono' ? ' (a tavolino)' : g.valore > 1 ? ` (${g.valore === 2 ? 'gammon' : 'backgammon'})` : '');
      const a = statistiche([g], 0), b = statistiche([g], 1);
      const riv = rivedibiliDi(g).length;
      return `<li><details><summary><b>Partita ${numeroNelMatch(g)}</b> · ${esito}<span class="spazio"></span>` +
        `<span class="muted tnum">${na} ${tasso(a.errMosse + a.errCubi, a.mosse + a.cubi)} · ${nb} ${tasso(b.errMosse + b.errCubi, b.mosse + b.cubi)}</span></summary>` +
        tabellaStatistiche([g], m.lunghezza, nomi) + '</details>' +
        `<button type="button" class="ghost" data-rivedi="${g.numero}" data-corrente="${corrente ? 1 : 0}"${riv ? '' : ' disabled'}>Rivedi ▸</button></li>`;
    }).join('') + '</ol>';
    html += '<p class="nota">Errore in millesimi di equity per decisione (come gnubg): più è basso, meglio è. «?» errore (oltre 0,040), «??» grave errore (oltre 0,160). ' +
      (nomi ? 'gnubg valuta le decisioni di entrambi; le mosse obbligate non contano.</p>'
        : 'Le tue decisioni le valuta il tutor; quelle del bot il motore al livello del bot. Le mosse obbligate e quelle del pilota automatico non contano.</p>');
  }
  if (S.matchPrecedente) html += `<p style="margin:8px 0 0"><button type="button" class="link" data-match="${prec ? 'corrente' : 'precedente'}">${prec ? '◀ Match in corso' : 'Match precedente ▸'}</button></p>`;
  $('analisiCorpo').innerHTML = html;
}
function apriAnalisi() {
  if ($('dlgFine').open) $('dlgFine').close('analisi');
  analisiPrecedente = false;
  disegnaAnalisi();
  $('dlgAnalisi').showModal();
}
su('analisiCorpo', 'click', e => {
  const sw = e.target.closest('[data-match]');
  if (sw) { analisiPrecedente = sw.dataset.match === 'precedente'; disegnaAnalisi(); return; }
  const b = e.target.closest('button[data-rivedi]');
  if (!b) return;
  const m = analisiPrecedente ? S.matchPrecedente : S.match;
  const g = partiteDi(m, !analisiPrecedente).find(p => p.numero === +b.dataset.rivedi);
  if (!g) return;
  $('dlgAnalisi').close();
  if (T.esame) chiudiEsame();
  apriEsame(rivedibiliDi(g), 0, g === S.g ? null : g);
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
su('btnAnalizza', 'click', apriAnalisi);
// menu della barra in orizzontale
su('btnMenuOrizz', 'click', () => {
  const g = S.g;
  $('menuRivedi').hidden = $('btnRivedi').hidden;
  $('menuRivedi').textContent = $('btnRivedi').textContent;
  // «Indietro» (due persone) o «Correggi i dadi» (contro il bot, dadi a mano), come nella riga sotto la tavola
  const correggi = !persone() && aMano() && g && g.annulla && g.annulla.length && g.fase !== 'fine';
  $('menuIndietro').hidden = !(persone() || correggi);
  $('menuIndietro').textContent = persone() ? '↶ Indietro' : '↶ Correggi i dadi';
  $('menuIndietro').disabled = !puoAnnullare();
  $('menuTermina').hidden = !(persone() && g && g.fase !== 'fine');
  $('menuTermina').disabled = T.occupato;
  $('menuAuto').hidden = $('btnAuto').hidden;
  $('menuAnalizza').disabled = !partiteDi(S.match, true).length;
  $('dlgMenu').showModal();
});
su('dlgMenu', 'close', () => {
  const a = $('dlgMenu').returnValue;
  const azioni = { nuovo: apriNuovo, analizza: apriAnalisi, elo: () => Elo.apri(), impostazioni: apriImpostazioni, rivedi: rivediMossaBot, auto: avviaAuto, indietro, termina: apriTermina };
  if (azioni[a]) azioni[a]();
});
su('btnAnnullaOrizz', 'click', () => { annulla(); });

// ---------- impostazioni ----------
const IMP = { dadi: 'auto' }; // scelta dei dadi nella finestra, applicata alla chiusura
function disegnaImpDadi() { for (const b of $('impDadi').querySelectorAll('button')) b.classList.toggle('on', b.dataset.d === IMP.dadi); }
function apriImpostazioni() {
  $('impLivello').innerHTML = Object.keys(LIVELLI).map(k => `<option value="${k}">${nomeLivello(k)}</option>`).join('');
  $('impLivello').value = S.imp.livello;
  $('impTutor').checked = S.imp.tutor;
  $('impPausa').checked = S.imp.pausa !== false;
  if ($('impStorico')) $('impStorico').checked = S.imp.storico !== false;
  IMP.dadi = S.imp.dadi === 'mano' ? 'mano' : 'auto';
  disegnaImpDadi();
  // tra due persone: niente livello né pausa del bot, e il tutor giudica entrambi
  $('impPerBot').hidden = persone();
  $('impPerBotPausa').hidden = persone();
  $('impPerBotNota').hidden = persone();
  $('impTutorTesto').textContent = persone() ? 'Il tutor giudica le mosse e i cubi di entrambi durante la partita (a fine partita l\'analisi c\'è comunque)' : 'Il tutor valuta le mie mosse e i miei cubi';
  $('dlgImpostazioni').showModal();
}
su('impDadi', 'click', e => { const b = e.target.closest('button[data-d]'); if (b) { IMP.dadi = b.dataset.d; disegnaImpDadi(); } });
su('dlgImpostazioni', 'close', () => {
  const primaAMano = aMano();
  S.imp.livello = $('impLivello').value;
  S.imp.tutor = $('impTutor').checked;
  S.imp.pausa = $('impPausa').checked;
  if ($('impStorico')) S.imp.storico = $('impStorico').checked;
  S.imp.dadi = IMP.dadi;
  salva();
  disegnaTutor();
  disegna();
  if (primaAMano !== aMano()) cambioDadi();
});
// Dadi cambiati a partita in corso: se si aspettavano i dadi a mano e ora sono automatici, si tira subito.
function cambioDadi() {
  const g = S.g;
  T.dadoPrimo = null;
  if (!g || T.occupato) { disegna(); return; }
  if (g.fase === 'dadi' && !aMano()) lanciaDadi();
  else if (g.fase === 'apertura' && !aMano()) tiroApertura();
  else if (g.fase === 'preTiro' && umano(g.turno) && !g.auto) { messaggioTurno(); disegna(); }
}

// ---------- nuovo match: money o match a punti ----------
const LUNGHEZZE = [1, 3, 5, 7, 9, 11, 13, 15, 17, 21, 25];
const SCELTA = { tipo: 'money', punti: 5, contro: 'bot' };
function disegnaNuovo() {
  for (const b of $('nuovoContro').querySelectorAll('button')) b.classList.toggle('on', b.dataset.c === SCELTA.contro);
  $('nuovoPerUmani').hidden = SCELTA.contro !== 'umano';
  $('nuovoPerBot').hidden = SCELTA.contro !== 'bot';
  for (const b of $('nuovoTipo').querySelectorAll('button')) b.classList.toggle('on', b.dataset.t === SCELTA.tipo);
  $('nuovoPunti').innerHTML = LUNGHEZZE.map(n => `<button type="button" data-n="${n}" class="${n === SCELTA.punti ? 'on' : ''}">${n}</button>`).join('');
  $('nuovoPerMatch').hidden = SCELTA.tipo !== 'match';
  $('nuovoPerMoney').hidden = SCELTA.tipo !== 'money';
}
function apriNuovo() {
  SCELTA.tipo = S.imp.lunghezza ? 'match' : 'money';
  SCELTA.punti = S.imp.lunghezza || SCELTA.punti;
  $('nuovoLivello').innerHTML = Object.keys(LIVELLI).map(k => `<option value="${k}">${nomeLivello(k)}</option>`).join('');
  $('nuovoLivello').value = S.imp.livello;
  SCELTA.contro = S.imp.avversario === 'umano' ? 'umano' : 'bot';
  const mioNome = typeof Elo !== 'undefined' && Elo.nome ? Elo.nome() : '';
  const nomi = S.imp.nomi || [mioNome || NOMI_PRED[0], NOMI_PRED[1]];
  $('nuovoNome0').value = nomi[0]; $('nuovoNome1').value = nomi[1];
  disegnaNuovo();
  $('dlgNuovo').returnValue = '';
  $('dlgNuovo').showModal();
}
su('nuovoContro', 'click', e => { const b = e.target.closest('button[data-c]'); if (b) { SCELTA.contro = b.dataset.c; disegnaNuovo(); } });
su('nuovoTipo', 'click', e => { const b = e.target.closest('button[data-t]'); if (b) { SCELTA.tipo = b.dataset.t; disegnaNuovo(); } });
su('nuovoPunti', 'click', e => { const b = e.target.closest('button[data-n]'); if (b) { SCELTA.punti = +b.dataset.n; disegnaNuovo(); } });
su('dlgNuovo', 'close', () => {
  if ($('dlgNuovo').returnValue !== 'inizia') return;
  const m = S.match;
  const inCorso = (S.g && S.g.fase !== 'fine') || (m.lunghezza && !m.finito && (m.punteggio[0] || m.punteggio[1]));
  if (inCorso && !confirm(m.lunghezza ? 'Abbandonare il match in corso?' : 'Abbandonare la partita in corso?')) return;
  S.imp.lunghezza = SCELTA.tipo === 'match' ? SCELTA.punti : 0;
  S.imp.avversario = SCELTA.contro;
  if (SCELTA.contro === 'umano') S.imp.nomi = [0, 1].map(p => ($(`nuovoNome${p}`).value.trim() || NOMI_PRED[p]).slice(0, 24));
  else S.imp.livello = $('nuovoLivello').value;
  cambiaMatch(S.imp.lunghezza);
  S.sessione = [0, 0];
  salva();
  nuovaPartita();
});
// dopo una partita: la prossima, oppure (a match finito) la scelta del nuovo match
function avanti() { if (FIBS) { Fibs.avanti(); return; } if (S.match.finito) apriNuovo(); else nuovaPartita(); }
su('dlgFine', 'close', () => { if ($('dlgFine').returnValue === 'avanti') avanti(); });
su('btnNuovoMatch', 'click', apriNuovo);

// ---------- eventi ----------
// Tocco tollerante: sul telefono le punte sono strette, quindi un tocco vale per la zona valida
// (pedina da muovere o destinazione) più vicina, se è entro poco più di una punta di distanza.
function zonaToccata(x, y) {
  const esatta = x >= TX - 4 ? 0 : (x >= BX && x < BX + BW) ? 25 : null;
  let zona = esatta;
  if (zona === null) {
    for (let q = 1; q <= 24; q++) if (Math.abs(xPunto(q) - x) <= PW / 2 && inAlto(q) === (y < CY)) zona = q;
  }
  const g = S.g;
  if (!g || !umano(g.turno) || g.fase !== 'muovi' || !T.legali || T.occupato) return zona;
  // candidati nella numerazione della tavola
  const pg = g.turno;
  const candidati = new Set([...sorgenti()].map(k => aTavola(pg, k)));
  if (T.sel !== null) for (const d of destinazioni(T.sel).keys()) candidati.add(aTavola(pg, d));
  if (candidati.has(zona)) return zona;
  let migliore = zona, distanza = Infinity;
  for (const z of candidati) {
    const cx = z === 25 ? BX + BW / 2 : z === 0 ? TX + TW / 2 : xPunto(z);
    if (z >= 1 && z <= 24 && inAlto(z) !== (y < CY)) continue;
    const d = Math.abs(cx - x);
    if (d < distanza && d <= PW * 0.9) { distanza = d; migliore = z; }
  }
  return migliore;
}
function puntoSvg(e) {
  const svg = $('tavola'), pt = svg.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}
// Dove è stata lasciata la pedina trascinata: la destinazione valida più vicina (nella numerazione di chi muove).
function zonaRilascio(x, y, da) {
  const pg = S.g.turno;
  let migliore = null, distanza = Infinity;
  for (const z of destinazioni(da).keys()) {
    let d;
    if (z === 0) d = x >= TX - 40 ? 0 : Infinity;
    else {
      const q = aTavola(pg, z);
      if (inAlto(q) !== (y < CY)) continue;
      d = Math.abs(xPunto(q) - x);
      if (d > PW * 1.3) continue;
    }
    if (d < distanza) { distanza = d; migliore = z; }
  }
  return migliore;
}
// Un solo gestore per mouse e dito: tocco breve = selezione/destinazione, trascinamento = drag & drop.
const tavola = $('tavola');
tavola.addEventListener('pointerdown', e => {
  if (e.button > 0) return;
  T.premuto = { cx: e.clientX, cy: e.clientY };
  const g = S.g;
  if (!g || T.esame || !umano(g.turno) || g.fase !== 'muovi' || !T.legali || T.occupato) return;
  const p = puntoSvg(e);
  if (sulDadi(p.x, p.y)) return;
  const z = daTavola(g.turno, zonaToccata(p.x, p.y));
  if (z !== null && z !== 0 && sorgenti().has(z)) {
    T.drag = { da: z, x: p.x, y: p.y, mosso: false };
    try { tavola.setPointerCapture(e.pointerId); } catch (err) { /* niente */ }
  }
});
tavola.addEventListener('pointermove', e => {
  if (!T.drag) return;
  const p = puntoSvg(e);
  T.drag.x = p.x; T.drag.y = p.y;
  if (!T.drag.mosso) {
    if (Math.hypot(e.clientX - T.premuto.cx, e.clientY - T.premuto.cy) < 8) return;
    T.drag.mosso = true;
    T.sel = T.drag.da;
    disegna();
  } else {
    const v = document.getElementById('volante');
    if (v) v.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
  }
});
tavola.addEventListener('pointerup', e => {
  const p = puntoSvg(e);
  const drag = T.drag;
  T.drag = null;
  if (drag && drag.mosso) {
    muoviVerso(drag.da, zonaRilascio(p.x, p.y, drag.da));
    T.premuto = null;
    return;
  }
  if (!T.premuto) return;
  T.premuto = null;
  const g = S.g;
  if (T.esame) return; // si sta guardando il passato: la tavola non risponde
  if (g && g.auto && !REG) return; // gioca il pilota automatico: la tavola non risponde
  if (g && !T.occupato && sulCuboOfferto(p.x, p.y)) { if (EXT) EXT.comandi.accettaR(); else rispondi(true); return; }
  if (g && !T.occupato && !T.esame && !REG) {
    if (!EXT && umano(g.turno) && g.fase === 'preTiro' && puoRaddoppiare(g.turno) && Math.abs(p.x - 40) <= 44 &&
      Math.abs(p.y - (g.proprietario === -1 ? CY : g.proprietario === 0 ? BOT - 26 : TOP + 26)) <= 44) { raddoppia(); return; }
    if (g.fase === 'revisione') { via(); return; }
    if (umano(g.turno) && g.fase === 'preTiro' && !aMano()) { tiraUmano(); return; }
  }
  if (sulDadi(p.x, p.y)) { toccaDadi(); return; }
  tocca(zonaToccata(p.x, p.y));
});
tavola.addEventListener('pointercancel', () => { T.premuto = null; if (T.drag) { T.drag = null; disegna(); } });
su('btnRivedi', 'click', rivediMossaBot);
su('fineCorpo', 'click', e => {
  if (EXT && EXT.clicRiepilogo(e)) return;
  if (e.target.closest('[data-elo]')) { Elo.apri(); return; }
  if (e.target.closest('[data-analizza]')) { apriAnalisi(); return; }
  if (e.target.closest('[data-fine="tutta"]')) { // due persone: tutta la partita, dalla prima mossa
    const lista = righeStoria().filter(r => r.rivedibile).map(r => r.i);
    if (!lista.length) return;
    $('dlgFine').close('esame');
    apriEsame(lista, 0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  const li = e.target.closest('li[data-k]');
  if (!li) return;
  $('dlgFine').close('esame');
  const tutte = righeStoria(S.g).filter(r => r.rivedibile).map(r => r.i);
  const i = T.rivedibili[+li.dataset.k];
  apriEsame(tutte.includes(i) ? tutte : T.rivedibili, tutte.includes(i) ? tutte.indexOf(i) : +li.dataset.k);
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
su('tutor', 'click', e => {
  if (e.target.closest('[data-classifica]')) {
    const i = S.g.storia.findLastIndex(v => umano(v.giocatore) && v.tipo === 'mossa' && v.righe);
    const lista = righeStoria(S.g).filter(r => r.rivedibile).map(r => r.i);
    if (i >= 0) apriEsame(lista.includes(i) ? lista : [i], lista.includes(i) ? lista.indexOf(i) : 0);
    return;
  }
  const ap = e.target.closest('button[data-appro]');
  if (ap) { approfondisci(ap.dataset.appro); return; }
  if (e.target.closest('[data-annulla-appro]')) { Motore.annulla(); return; }
  const nav = e.target.closest('button[data-esame]');
  if (nav && T.esame) { apriEsame(T.esame.lista, T.esame.pos + +nav.dataset.esame, T.esame.g); return; }
  const tr = e.target.closest('tr[data-i]');
  const { rev, attiva } = revAttiva();
  if (!tr || !attiva || !rev) return;
  T.anteprima = +tr.dataset.i;
  const r = rev.righe[T.anteprima];
  info(r.mia ? `Sulla tavola: la mossa ${due() ? 'giocata' : rev.giocatore === 1 ? 'del bot' : 'tua'}.` : `Sulla tavola: ${r.pos}ª ${r.mossa}${r.pos === 1 ? ' (la migliore)' : ''}.`);
  disegna(); disegnaTutor();
});
const AZIONI = { torna: chiudiEsame, riepilogo: () => { chiudiEsame(); mostraFine(); }, tira: tiraUmano, raddoppia, conferma, annulla, via, accetta: () => rispondi(true), passa: () => rispondi(false), avanti, nuova: apriNuovo, ferma: fermaAuto, indietro, termina: apriTermina,
  esamePrima: () => apriEsame(T.esame.lista, T.esame.pos - 1, T.esame.g), esameDopo: () => apriEsame(T.esame.lista, T.esame.pos + 1, T.esame.g) };
su('azioni', 'click', e => {
  const a = e.target.closest('button')?.dataset.a;
  const f = (EXT && EXT.comandi[a]) || AZIONI[a];
  if (f) f();
});
// tastierino dei dadi e riga sotto (nel registratore e su FIBS il pannello lo gestiscono registra.js e fibs.js)
su('pannello', 'click', e => {
  if (EXT) return;
  const el = e.target.closest('button');
  const g = S.g;
  if (!el || el.disabled || !g) return;
  if (el.dataset.a) { const f = AZIONI[el.dataset.a]; if (f) f(); return; }
  if (el.dataset.inizia !== undefined) { if (g.fase === 'apertura') { g.inizia = +el.dataset.inizia; salva(); disegnaPannello(); } return; }
  if (el.dataset.azzera) { T.dadoPrimo = null; disegnaPannello(); return; }
  if (el.dataset.dado) {
    const n = +el.dataset.dado;
    if (T.dadoPrimo === null) { T.dadoPrimo = n; disegnaPannello(); return; }
    const d = [T.dadoPrimo, n];
    T.dadoPrimo = null;
    inserisciDadi(d);
    disegnaPannello();
  }
});
su('btnSuggerimento', 'click', suggerimento);
su('btnAuto', 'click', avviaAuto);
su('storia', 'click', e => {
  const li = e.target.closest('li[data-i]');
  if (!li || !S.g) return;
  const lista = righeStoria().filter(r => r.rivedibile).map(r => r.i);
  apriEsame(lista, lista.indexOf(+li.dataset.i), T.esame ? T.esame.g : null);
});
su('btnTornaPartita', 'click', chiudiEsame);
document.addEventListener('keydown', e => {
  if (!T.esame || document.querySelector('dialog[open]') || e.target.closest('input, select, textarea')) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); apriEsame(T.esame.lista, T.esame.pos + (e.key === 'ArrowLeft' ? -1 : 1), T.esame.g); }
  if (e.key === 'Escape' && (S.g.fase !== 'fine' || T.esame.g)) chiudiEsame();
});
su('btnImpostazioni', 'click', apriImpostazioni);
su('btnElo', 'click', () => Elo.apri());
aggiornaElo();

// altezza dell'intestazione, per la tavola fissa durante la revisione sul telefono
function misuraIntestazione() { document.documentElement.style.setProperty('--alt-header', document.querySelector('header').offsetHeight + 'px'); }
window.addEventListener('resize', misuraIntestazione);
misuraIntestazione();

// ---------- avvio / ripresa ----------
Motore.pronto.then(() => { T.motorePronto = true; disegnaInfo(); });
function riprendi() {
  if (EXT) { EXT.avvio(); return; }
  const g = S.g;
  disegnaTutor();
  if (!g) { nuovaPartita(); return; }
  riprendiFase();
}
// Rimette in moto la partita dalla fase salvata (all'apertura della pagina e dopo «Indietro»).
function riprendiFase() {
  const g = S.g;
  switch (g.fase) {
    case 'apertura': if (!aMano()) { tiroApertura(); break; } messaggioApertura(); disegna(); break;
    case 'dadi': if (!aMano()) { lanciaDadi(); break; } messaggioDadi(); disegna(); break;
    case 'muovi': preparaMossa(); break;
    case 'preTiro': iniziaTurno(); break;
    case 'risposta': if (g.auto) { rispostaAuto(); break; } preparaRisposta(null); messaggioRisposta(); disegna(); break;
    case 'revisione': messaggio('Guarda il giudizio del tutor, poi tocca la tavola per far giocare il bot.'); disegna(); break;
    default: disegna(); messaggio('Partita finita.');
  }
}
riprendi();
