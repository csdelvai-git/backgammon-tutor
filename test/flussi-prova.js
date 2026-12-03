// Prova dei flussi della partita (js/app.js e js/registra.js) con un DOM finto e un motore finto:
// due persone con dadi a mano, Indietro, Termina partita, match a punti, dadi a mano contro il bot
// con «Correggi i dadi», e il registratore delle partite dal vivo. Non serve il browser né gnubg:
// controlla gli stati della partita e i testi, non la grafica né le analisi vere.
// Uso: node test/flussi-prova.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const DIR = path.join(__dirname, '..');

class El {
  constructor(id) {
    this.id = id; this.innerHTML = ''; this.textContent = ''; this.hidden = false; this.disabled = false; this.value = ''; this.checked = false;
    this.dataset = {}; this.style = { setProperty() {} }; this.ascoltatori = {}; this.open = false; this.returnValue = ''; this.offsetHeight = 60;
    const cl = new Set(); this.classList = { toggle: (c, v) => (v ?? !cl.has(c)) ? cl.add(c) : cl.delete(c), add: c => cl.add(c), remove: c => cl.delete(c), contains: c => cl.has(c) };
  }
  addEventListener(ev, fn) { (this.ascoltatori[ev] = this.ascoltatori[ev] || []).push(fn); }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  get lastElementChild() { return null; }
  showModal() { this.open = true; }
  close(v) { this.open = false; if (v !== undefined) this.returnValue = v; (this.ascoltatori.close || []).forEach(f => f({})); }
  setPointerCapture() {}
  createSVGPoint() { return { x: 0, y: 0, matrixTransform: () => ({ x: 0, y: 0 }) }; }
  getScreenCTM() { return { inverse: () => ({}) }; }
}
// Dadi dell'app (tiro automatico) ripetibili: crypto.getRandomValues con un seme fisso (SEME=n per cambiarlo).
const SEME_DADI = +(process.env.SEME || 1);
function cryptoFinto(seme) {
  let x = seme >>> 0 || 1;
  return { getRandomValues: a => { for (let i = 0; i < a.length; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; a[i] = x & 255; } return a; } };
}
// Una pagina finta: index.html (modo 'gioco') o registra.html (modo 'registra'), con il suo localStorage.
function pagina(modo) {
  const elementi = new Map();
  const document = {
    readyState: 'complete', body: Object.assign(new El('body'), { dataset: modo === 'registra' ? { modo } : {} }), documentElement: new El('html'),
    getElementById: id => { if (!elementi.has(id)) elementi.set(id, new El(id)); return elementi.get(id); },
    querySelector: s => (s === 'header' ? new El('header') : null),
    querySelectorAll: () => [],
    addEventListener() {}, dispatchEvent() {},
  };
  const memoria = new Map();
  // il registratore archivia in IndexedDB, che qui non c'è: quell'errore è atteso
  const console2 = { ...console, error: (...a) => { if (!String(a[0]).startsWith('Archivio non disponibile')) console.error(...a); } };
  const ctx = {
    document, console: console2, setTimeout, clearTimeout, setInterval, clearInterval, URLSearchParams, Promise, crypto: cryptoFinto(SEME_DADI),
    location: { search: '?veloce', pathname: '/', protocol: 'http:' }, history: { replaceState() {} }, navigator: {},
    window: { addEventListener() {}, scrollTo() {} }, confirm: () => true, Event: class {},
    localStorage: { getItem: k => (memoria.has(k) ? memoria.get(k) : null), setItem: (k, v) => memoria.set(k, String(v)), removeItem: k => memoria.delete(k) },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  const carica = f => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f });
  carica('js/regole.js'); carica('js/gnubg-parse.js'); carica('js/spiega.js');
  // motore finto: equity = meno pip è meglio; cubo fisso (CUBO.raddoppia: il bot raddoppia, e chi decide dovrebbe raddoppiare)
  vm.runInContext(`
  var CUBO = { raddoppia: false, accetta: true };
  const Motore = {
    pronto: Promise.resolve(),
    async mosse(b, p, dadi) {
      const l = Regole.mosseLegali(b, p, dadi[0], dadi[1]);
      return l.mosse.map(m => ({ mossa: Regole.notazione(m.passi), chiave: m.chiave, eq: -Regole.pip(m.b, p) / 100, prob: { vince: 0.5, vinceGammon: 0.1, perdeGammon: 0.1 } }))
        .sort((a, b) => b.eq - a.eq);
    },
    async cubo() { return CUBO.raddoppia ? { nd: 0.4, dt: 0.6, dp: CUBO.accetta ? 1 : 0.5, raddoppiare: true, accettare: CUBO.accetta, troppoForte: false, facoltativo: false, prob: { vince: 0.7, vinceGammon: 0.1, perde: 0.3, perdeGammon: 0.05 } }
      : { nd: 0.1, dt: 0.05, dp: 1, raddoppiare: false, accettare: true, troppoForte: false, facoltativo: false, prob: { vince: 0.55, vinceGammon: 0.1, perde: 0.45, perdeGammon: 0.05 } }; },
    annulla() {},
  };`, ctx);
  if (modo === 'registra') carica('js/registra.js'); else carica('js/elo.js');
  carica('js/app.js');
  return ctx;
}

const AIUTI = `
  const pausa = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
  let controlli = 0;
  const ok = (c, msg) => { controlli++; if (!c) throw new Error('FALLITO: ' + msg); if (process.env.DETTAGLI) console.log('  ✓ ' + msg); };
`;
const GIOCO = `  let seme = 7; const caso = () => ((seme = (seme * 1103515245 + 12345) % 2147483648) / 2147483648); const d6 = () => 1 + Math.floor(caso() * 6);
  // una persona muove: la mossa che porta avanti di più le pedine (così la partita finisce presto)
  const muovi = () => {
    if (!(T.legali && T.legali.lunghezza > 0)) throw new Error('nessuna mossa');
    const p = S.g.turno, m = T.legali.mosse.slice().sort((a, b) => R.pip(a.b, p) - R.pip(b.b, p))[0];
    T.passi = m.passi.slice(); T.gruppi = [T.passi.length]; conferma();
  };
  // gioca a caso fino alla fine (due persone); raddoppio ogni tanto
  async function giocaDue(maxTurni = 400, conIndietro = false) {
    for (let i = 0; i < maxTurni && S.g.fase !== 'fine'; i++) {
      const g = S.g;
      if (g.fase === 'preTiro') {
        if (puoRaddoppiare(g.turno) && caso() < 0.04) { raddoppia(); await pausa(); ok(g.fase === 'risposta', 'raddoppio: tocca rispondere'); rispondi(caso() < 0.85); await pausa(); continue; }
        if (aMano()) inserisciDadi([d6(), d6()]); else tiraUmano();
      } else if (g.fase === 'dadi') inserisciDadi([d6(), d6()]);
      else if (g.fase === 'muovi') {
        if (T.legali.lunghezza) {
          muovi();
          if (conIndietro && caso() < 0.1) { const n = g.storia.length; indietro(); await pausa(); ok(S.g.fase === 'muovi' && S.g.storia.length < n, 'Indietro annulla la mossa'); muovi(); }
        }
      }
      await pausa();
    }
    await pausa(60);
  }

  console.log('A. Due persone, money, dadi a mano, tutor spento, con Indietro');
  S.imp.avversario = 'umano'; S.imp.nomi = ['Anna', 'Bruno']; S.imp.dadi = 'mano'; S.imp.tutor = false; S.imp.lunghezza = 0;
  cambiaMatch(0); S.sessione = [0, 0];
  nuovaPartita();
  ok(S.g.fase === 'apertura', 'apertura a mano');
  ok($('pannello').innerHTML.includes('chi inizia'), 'tastierino d\\'apertura');
  inserisciDadi([3, 1]); ok(S.g.fase === 'apertura' && $('messaggio').textContent.includes('chi inizia'), 'serve chi inizia');
  S.g.inizia = 1; inserisciDadi([4, 4]); ok(S.g.fase === 'apertura', 'niente doppi in apertura');
  inserisciDadi([3, 1]); await pausa();
  ok(S.g.fase === 'muovi' && S.g.turno === 1, 'inizia Bruno con 3-1');
  ok($('messaggio').textContent.startsWith('Bruno ha tirato 3-1'), 'messaggio con il nome: ' + $('messaggio').textContent);
  indietro(); await pausa(); ok(S.g.fase === 'apertura' && S.g.turno === null, 'Indietro torna all\\'apertura');
  ok($('pannello').innerHTML.includes('due facce diverse') && !$('pannello').innerHTML.includes('per un doppio'), 'nota del tastierino d\\'apertura: facce diverse');
  S.g.inizia = 0; inserisciDadi([6, 1]); await pausa();
  muovi(); await pausa();
  ok(S.g.fase === 'preTiro' && S.g.turno === 1, 'tocca a Bruno, prima del tiro');
  ok($('messaggio').textContent.startsWith('Tocca a Bruno'), 'messaggio: ' + $('messaggio').textContent);
  S.g.turno = 0; messaggioTurno(); ok($('messaggio').textContent.startsWith('Tocca ad Anna'), '«ad» davanti ad Anna: ' + $('messaggio').textContent);
  S.g.turno = 1; messaggioTurno();
  ok($('pannello').innerHTML.includes('Dadi di Bruno') && $('pannello').innerHTML.includes('Indietro') && $('pannello').innerHTML.includes('Termina'), 'tastierino e riga Indietro/Termina');
  ok(document.body.classList.contains('serve-pannello'), 'tastierino segnalato (resta visibile col telefono in orizzontale)');
  ok($('btnAuto').hidden, 'niente pilota automatico tra due persone');
  ok($('punteggio').innerHTML.includes('Anna') && $('pip').textContent.includes('Bruno'), 'punteggio e pip con i nomi');
  await giocaDue(400, true);
  ok(S.g.fase === 'fine', 'partita finita: vince ' + nomeDi(S.g.vincitore) + ' ' + S.g.punti);
  await pausa(60);
  ok($('dlgFine').open && $('fineCorpo').innerHTML.includes('Errori di Anna') && $('fineCorpo').innerHTML.includes('Errori di Bruno'), 'riepilogo con entrambi');
  ok($('fineCorpo').innerHTML.includes('Elo non cambia') && Elo.calcola().length === 0, 'Elo non toccato');
  const valA = S.g.storia.filter(v => v.giocatore === 0 && typeof v.errore === 'number').length, valB = S.g.storia.filter(v => v.giocatore === 1 && typeof v.errore === 'number').length;
  ok(valA > 5 && valB > 5, 'decisioni analizzate anche a tutor spento: ' + valA + ' e ' + valB);
  ok(S.sessione[S.g.vincitore] === S.g.punti, 'punti nel money: ' + S.sessione.join('-'));
  // Indietro anche a partita finita
  const vinc = S.g.vincitore, sess = S.sessione.slice();
  $('dlgFine').close('chiudi');
  indietro(); await pausa();
  ok(S.g.fase !== 'fine', 'Indietro dopo la fine riapre la partita (' + S.g.fase + ')');
  ok(S.sessione[0] + S.sessione[1] === 0, 'il punteggio del money torna com\\'era');

  console.log('B. Termina partita (Jacoby nel money)');
  cambiaMatch(0); S.sessione = [0, 0];
  nuovaPartita(); S.g.inizia = 0; inserisciDadi([5, 2]); await pausa(); muovi(); await pausa();
  // dal menu ☰ del telefono in orizzontale
  $('btnMenuOrizz').ascoltatori.click[0]({});
  ok(!$('menuIndietro').hidden && $('menuIndietro').textContent.includes('Indietro') && !$('menuTermina').hidden, 'menu in orizzontale: Indietro e Termina');
  $('dlgMenu').close('termina'); ok($('dlgTermina').open, 'finestra Termina dal menu');
  TERMINA.chi = 1; TERMINA.tipo = 2; disegnaTermina();
  ok($('terminaPunti').textContent.includes('1 punto') && $('terminaPunti').textContent.includes('Jacoby'), 'gammon a cubo centrato vale 1: ' + $('terminaPunti').textContent);
  $('dlgTermina').close('ok'); await pausa(60);
  ok(S.g.fase === 'fine' && S.g.vincitore === 1 && S.sessione[1] === 1 && S.g.modo === 'abbandono', 'chiusa a tavolino');
  ok($('fineCorpo').innerHTML.includes('abbandono: gammon'), 'riepilogo: abbandono');
  $('dlgFine').close('chiudi');

  console.log('C. Due persone, match a 3, tiro automatico, tutor acceso');
  let provatoK1 = false;
  S.imp.dadi = 'auto'; S.imp.tutor = true; S.imp.lunghezza = 3; cambiaMatch(3); S.sessione = [0, 0];
  for (let k = 0; k < 15 && !S.match.finito; k++) {
    nuovaPartita(); await pausa();
    ok(S.g.fase === 'muovi', 'apertura automatica: ' + $('info').textContent);
    if (k === 0) {
      // tra due persone non c'è la pausa del bot: la classifica si vede finché l'altro non tira, poi resta il link
      muovi(); await pausa();
      ok(S.g.fase === 'preTiro' && $('tutor').innerHTML.includes('lista-mosse') && !$('tutor').innerHTML.includes('data-classifica'), 'classifica dopo la mossa, prima del tiro dell\\'altro');
      T.analisiCubo = null; // senza il giudizio sul cubo, che andrebbe in cima
      tiraUmano(); await pausa();
      if (S.g.fase === 'muovi') ok($('tutor').innerHTML.includes('data-classifica'), 'al tiro dell\\'altro resta il link «Rivedi la classifica»');
    }
    if (k === 1) {
      ok(S.match.partite.length === 1 && S.g.nelMatch === 2, 'la prima partita è nell\\'elenco del match');
      provatoK1 = true;
      muovi(); await pausa();
      ok(S.g.annulla.length && S.g.annulla.every(x => !x.includes('"partite"')), 'le istantanee di Indietro non copiano le partite del match');
      indietro(); await pausa();
      ok(S.match.partite.length === 1, 'Indietro tiene le partite del match');
    }
    await giocaDue(500);
    ok(S.g.fase === 'fine', 'partita ' + (k + 1) + ' finita, match ' + S.match.punteggio.join('-'));
    await pausa(60);
    $('dlgFine').close('chiudi');
  }
  ok(S.match.finito, 'match finito');
  ok(provatoK1, 'il match ha avuto almeno due partite (altrimenti cambiare SEME)');
  ok(S.g.feedback.length > 0 && S.g.feedback[0].titolo, 'giudizi durante la partita: ' + S.g.feedback[0].titolo);
  ok($('fineCorpo').innerHTML.includes('Match vinto da'), 'vincitore del match nel riepilogo');
  ok(Elo.calcola().length === 0, 'Elo ancora non toccato');
  apriAnalisi();
  ok($('dlgAnalisi').open && $('analisiCorpo').innerHTML.includes('>Anna</th>') && $('analisiCorpo').innerHTML.includes('>Bruno</th>') && !$('analisiCorpo').innerHTML.includes('>Bot</th>'), 'Analizza con i nomi delle due persone');
  ok($('analisiCorpo').innerHTML.includes('vince ' + nomeDi(S.match.punteggio[0] >= 3 ? 0 : 1)), 'Analizza: chi ha vinto il match');
  $('dlgAnalisi').close('chiudi');

  console.log('D. Contro il bot, dadi a mano, Correggi i dadi');
  S.imp.avversario = 'bot'; S.imp.dadi = 'mano'; S.imp.tutor = true; S.imp.pausa = false; S.imp.lunghezza = 0; cambiaMatch(0); S.sessione = [0, 0];
  nuovaPartita();
  ok(S.g.fase === 'apertura' && $('pannello').innerHTML.includes('>Bot<'), 'apertura a mano contro il bot');
  S.g.inizia = 1; inserisciDadi([6, 5]); await pausa(80);
  ok(S.g.turno === 0 && S.g.fase === 'preTiro' && S.g.storia.length === 1, 'il bot ha mosso con 6-5: ' + S.g.storia[0].notazione);
  ok($('pannello').innerHTML.includes('Correggi i dadi'), 'Correggi i dadi disponibile');
  indietro(); await pausa();
  ok(S.g.fase === 'apertura' && S.g.storia.length === 0, 'Correggi i dadi: si torna al tiro d\\'apertura');
  S.g.inizia = 1; inserisciDadi([6, 4]); await pausa(80);
  ok(S.g.storia[0].dadi.join() === '6,4', 'il bot rigioca con 6-4');
  inserisciDadi([3, 1]); await pausa();
  ok(S.g.fase === 'muovi' && S.g.turno === 0 && puoAnnullare(), 'tuoi dadi, correggibili prima di confermare');
  muovi(); await pausa(20);
  ok(!puoAnnullare(), 'dopo la tua mossa confermata non si torna indietro');
  ok(S.g.fase === 'dadi' && S.g.turno === 1 && $('pannello').innerHTML.includes('Dadi del bot'), 'il bot aspetta i suoi dadi: ' + $('messaggio').textContent);
  // il bot raddoppia, tu accetti, poi i dadi del bot
  CUBO.raddoppia = true;
  inserisciDadi([2, 2]); await pausa(80);
  ok(S.g.turno === 0 && S.g.fase === 'preTiro', 'il bot ha giocato 2-2');
  inserisciDadi([5, 3]); await pausa(); muovi(); await pausa(80);
  ok(S.g.fase === 'risposta', 'il bot raddoppia prima dei suoi dadi');
  rispondi(true); await pausa();
  ok(S.g.cubo === 2 && S.g.proprietario === 0 && S.g.fase === 'dadi' && S.g.turno === 1, 'accettato: dadi del bot');
  ok($('info').textContent.startsWith('Hai accettato') && !$('messaggio').textContent.includes('accettato'), 'accettazione detta una volta sola: ' + $('messaggio').textContent);
  // cambio a tiro automatico mentre si aspettano i dadi del bot
  S.imp.dadi = 'auto'; cambioDadi(); await pausa(80);
  ok(S.g.turno === 0 && S.g.fase === 'preTiro', 'passando al tiro automatico il bot tira e muove');
  CUBO.raddoppia = false;
  S.imp.dadi = 'mano';
  for (let i = 0; i < 3000 && S.g.fase !== 'fine'; i++) {
    const g = S.g;
    if (g.fase === 'preTiro' && g.turno === 0) inserisciDadi([d6(), d6()]);
    else if (g.fase === 'dadi') inserisciDadi([d6(), d6()]);
    else if (g.fase === 'muovi' && g.turno === 0 && T.legali.lunghezza && !T.occupato) { const m = T.legali.mosse.slice().sort((a, b) => R.pip(a.b, 0) - R.pip(b.b, 0))[0]; T.passi = m.passi.slice(); T.gruppi = [T.passi.length]; conferma(); }
    else if (g.fase === 'risposta') rispondi(true);
    await pausa(40);
  }
  ok(S.g.fase === 'fine', 'partita contro il bot finita: vince ' + (S.g.vincitore ? 'il bot' : 'tu'));
  await pausa(80);
  ok(Elo.calcola().length === 1, 'Elo aggiornato contro il bot');
  ok($('fineCorpo').innerHTML.includes('Il tuo Elo'), 'riepilogo contro il bot con Elo');
  apriAnalisi();
  ok($('analisiCorpo').innerHTML.includes('>Tu</th>') && $('analisiCorpo').innerHTML.includes('>Bot</th>'), 'Analizza contro il bot: Tu e Bot');
  $('dlgAnalisi').close('chiudi');
  `;
const REGISTRA = `  let seme = 11; const caso = () => ((seme = (seme * 1103515245 + 12345) % 2147483648) / 2147483648); const d6 = () => 1 + Math.floor(caso() * 6);
  const pan = $('pannello');
  const clic = dataset => pan.ascoltatori.click.forEach(f => f({ target: { closest: () => ({ dataset, disabled: false }) } }));
  const dadi = (a, b) => { clic({ dado: String(a) }); clic({ dado: String(b) }); };
  console.log('R. Registratore delle partite dal vivo');
  await pausa();
  ok(S.g && S.g.fase === 'setup' && pan.innerHTML.includes('Inizia la registrazione'), 'setup');
  Registra.comandi.inizia(); ok(S.g.fase === 'apertura' && pan.innerHTML.includes('facce'), 'apertura con tastierino comune');
  clic({ inizia: '0' }); dadi(6, 1); await pausa();
  ok(S.g.fase === 'muovi' && S.g.turno === 0, 'inizia Claudio con 6-1');
  let raddoppiato = false;
  for (let i = 0; i < 3000 && S.g.fase !== 'fine'; i++) {
    const g = S.g;
    if (g.fase === 'preTiro') {
      if (!raddoppiato && puoRaddoppiare(g.turno) && i > 20) { raddoppiato = true; Registra.comandi.raddoppiaR(); await pausa(); ok(S.g.fase === 'risposta', 'raddoppio'); Registra.comandi.accettaR(); await pausa(); ok(S.g.cubo === 2, 'accettato'); continue; }
      dadi(d6(), d6());
    } else if (g.fase === 'muovi' && T.legali && T.legali.lunghezza) {
      const m = T.legali.mosse.slice().sort((a, b) => R.pip(a.b, g.turno) - R.pip(b.b, g.turno))[0];
      T.passi = m.passi.slice(); T.gruppi = [T.passi.length]; conferma();
    }
    await pausa();
  }
  await pausa(80);
  ok(S.g.fase === 'fine', 'partita registrata finita: vince ' + Registra.nome(S.g.vincitore));
  ok($('dlgFine').open && $('fineCorpo').innerHTML.includes('scheda-giocatore') && $('fineCorpo').innerHTML.includes('Errori di Roberto'), 'riepilogo a due del registratore');
  ok($('fineCorpo').innerHTML.includes('Tasso d'), 'scheda con tasso d\\'errore');
  Registra.comandi.indietro(); await pausa();
`;

(async () => {
  for (const [modo, prova] of [['gioco', GIOCO], ['registra', REGISTRA]]) {
    const ctx = pagina(modo);
    ctx.process = { env: process.env };
    const n = await vm.runInContext(`(async () => {${AIUTI}${prova}\nreturn controlli; })()`, ctx);
    console.log(`${modo === 'gioco' ? 'index.html' : 'registra.html'}: ${n} controlli superati`);
  }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
