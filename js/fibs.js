/* global S, T, R, Clip, Motore, GnubgParse, PLY_TUTOR, $, esc, dt, num, perc, ilPerc, messaggio, info, disegna, disegnaTutor,
   disegnaStoria, salva, sicuro, contesto, puoRaddoppiare, valutaMossa, messaggioMossa, applicaPassi, nascondiSuggerimento,
   aggiungiFeedback, giudizio, mossaHtml, tabellaMosse, tabellaCubo, apriEsame, chiudiEsame, ratingStimato, mostraRating, valutaLivello */
'use strict';
// Client per FIBS (fibs.com, il server di backgammon in rete) dentro il Tutor.
// FIBS parla telnet: la pagina si collega a un piccolo proxy WebSocket ↔ telnet (repo fibs-proxy).
// Il protocollo (righe, messaggi, tavola) sta in clip.js; qui la sala (giocatori, inviti, chat) e il match:
// tu (o il giocatore che guardi) sei il giocatore 0, in basso. Le mosse di entrambi passano a gnubg.
//
// Tutor dal vivo (giudizi, 💡) solo quando guardi e nei match «unlimited», che non valgono per il rating.
// Nei match a punti (validi per il rating) l'analisi lavora in sottofondo e la vedi solo a match finito.
// Questo file si carica prima di app.js: usa i globali di app.js solo dentro le funzioni.
const Fibs = (() => {
  const IMP = 'bg-fibs-imp';
  const PROXY_BASE = 'ws://127.0.0.1:4322/fibs';
  const LUNGHEZZE = [1, 3, 5, 7, 9, 11, 13, 15, 17, 21, 25];
  const ALLENAMENTI = [3, 5, 7, 9, 11, 13, 15, 17, 21, 25];
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
  const leggiLS = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const ora = () => new Date().toISOString();
  const pt = n => `${n} punt${n === 1 ? 'o' : 'i'}`;
  const fmtR = r => (typeof r === 'number' && !isNaN(r) ? r.toFixed(2).replace('.', ',') : '—');

  // impostazioni di questo dispositivo (mai la password)
  const imp = { proxy: PROXY_BASE, nome: '', ...(leggiLS(IMP) || {}) };
  const salvaImp = () => { try { localStorage.setItem(IMP, JSON.stringify({ proxy: imp.proxy, nome: imp.nome })); } catch (e) { /* niente */ } };

  // ---------- stato della connessione e della sala ----------
  let ws = null, leggiRighe = null, analizza = null;
  let credenziali = null; // nome e password dal modulo, solo fino al prompt di login; poi dimenticate
  // account nuovo: login come guest, «name …», la password due volte, poi bye e login normale.
  // La password resta in memoria solo fino al login con l'account nuovo.
  let registrazione = null; // { nome, password, fase: inizio | ospite | nome | password | ripeti | fatto }
  // Righe da FIBS in coda: mentre la tavola fa vedere la mossa dell'avversario, quelle dopo aspettano.
  let coda = [], fermo = false, generazione = 0;
  function scorri() {
    while (coda.length && !fermo) { const r = coda.shift(); try { suRiga(r); } catch (err) { console.error(err, r); } }
  }
  const C = {
    stato: 'spento', // spento | connessione | login | dentro
    nome: null, rating: null, esperienza: null, pronto: false,
    giocatori: new Map(), inviti: new Map(), chat: [], righe: [],
    guardo: null, tavola: null, attendeJoin: false, abbandono: null, testoMossa: null, turno: null,
    allenamentoProssimo: null, loginInviato: false, Mripresa: null, avviso: '',
    vistaRegistra: false, nuovoAccount: null,
  };
  let M = null;        // match in corso (o quello che stai rivedendo dall'archivio)
  let inAttesa = null; // la mia mossa mandata a FIBS, finché FIBS non la conferma con la tavola
  const inCorso = new Set(); // analisi non ancora finite

  // ---------- archivio dei match (IndexedDB) ----------
  const Archivio = (() => {
    let db = null;
    const apri = () => db || (db = new Promise((ok, ko) => {
      const r = indexedDB.open('bg-fibs', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('match', { keyPath: 'id' });
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    }));
    const tx = async (modo, f) => {
      const d = await apri();
      return new Promise((ok, ko) => {
        const t = d.transaction('match', modo);
        const req = f(t.objectStore('match'));
        t.oncomplete = () => ok(req && req.result);
        t.onerror = () => ko(t.error);
      });
    };
    return { metti: x => tx('readwrite', st => st.put(x)), leggi: id => tx('readonly', st => st.get(id)), tutte: () => tx('readonly', st => st.getAll()) };
  })();

  // ---------- utilità del match ----------
  const nome = p => (M && M.nomi[p]) || (p === 0 ? 'Giocatore 1' : 'Giocatore 2');
  const idx = n => (!M ? null : n === 'You' || n === M.nomi[0] ? 0 : n === M.nomi[1] ? 1 : null);
  const ioMuovo = p => !!M && M.modo === 'gioco' && p === 0 && !(S.g && S.g.unione) && M.id === (S.g && S.g.mid);
  const dalVivo = () => !!M && !M.finito && (M.modo === 'guarda' || !M.lunghezza); // 💡 e giudizi durante il gioco
  const giudiziVisibili = () => !M || M.modo === 'guarda' || !M.lunghezza || M.finito || !!M.svelato;
  const ratingDi = n => (n === C.nome ? C.rating : C.giocatori.has(n) ? C.giocatori.get(n).rating : null);
  const inGioco = () => !!M && !M.finito && !M.interrotto && C.stato === 'dentro' && (M.modo === 'guarda' ? !!C.guardo : true);
  // il mio match lasciato a metà (FIBS lo tiene salvato): si riprende invitando l'avversario senza lunghezza
  const salvato = () => { const x = C.Mripresa; return x && x.modo === 'gioco' && !x.finito && x.nomi[0] === C.nome && !(x === M && inGioco()) ? x : null; };
  function traccia(pr) { inCorso.add(pr); pr.finally(() => inCorso.delete(pr)); return pr; }
  async function attendiAnalisi(suAvanzamento) {
    while (inCorso.size) { if (suAvanzamento) suAvanzamento(inCorso.size); await Promise.allSettled([...inCorso]); }
  }

  function nuovoMatch(modo, nomi, lunghezza, extra = {}) {
    M = {
      id: uid(), modo, nomi, lunghezza, punteggio: [0, 0], partite: [], inizio: ora(), crawford: false, crawfordFatta: false, finito: false,
      rating: { prima: [ratingDi(nomi[0]), ratingDi(nomi[1])], dopo: null }, allenamento: null, ...extra,
    };
    if (!lunghezza && extra.allenamento === undefined && C.allenamentoProssimo && C.allenamentoProssimo.avversario === nomi[1] && C.allenamentoProssimo.n) {
      M.allenamento = { lunghezza: C.allenamentoProssimo.n, punteggio: [0, 0], crawford: false, crawfordFatta: false, numero: 1, da: 0 };
    }
    C.allenamentoProssimo = null;
    if (modo === 'gioco') { S.fibsId = M.id; C.Mripresa = M; }
    aggiornaMatch();
    salva();
    return M;
  }
  // S.match di app.js (contesto per gnubg, Crawford, cubo morto): il match vero, o quello virtuale di allenamento
  function aggiornaMatch() {
    const a = M && M.allenamento;
    if (a) S.match = { lunghezza: a.lunghezza, punteggio: a.punteggio, crawford: a.crawford, crawfordFatta: a.crawfordFatta, finito: false };
    else if (M) S.match = { lunghezza: M.lunghezza, punteggio: M.punteggio, crawford: !!M.crawford, crawfordFatta: !!M.crawfordFatta, finito: !!M.finito };
    else S.match = { lunghezza: 0, punteggio: [0, 0], crawford: false, crawfordFatta: false, finito: false };
  }
  function nuovaG(extra = {}) {
    return {
      id: uid(), mid: M.id, numero: M.partite.length + 1, b: R.iniziale(), turno: null, dadi: null, cubo: 1, proprietario: -1, fase: 'apertura',
      storia: [], ultima: null, feedback: [], revisione: null, inizio: ora(), punteggio: M.punteggio.slice(), crawford: !!M.crawford,
      allenamento: M.allenamento ? { numero: M.allenamento.numero, punteggio: M.allenamento.punteggio.slice(), crawford: M.allenamento.crawford } : null, ...extra,
    };
  }
  function azzeraT() {
    Object.assign(T, { occupato: false, mostra: null, analisi: null, analisiCubo: null, analisiRisposta: null, anteprima: null, esame: null, legali: null, passi: [], gruppi: [], sel: null });
    T.cachePerche.clear();
    inAttesa = null; C.abbandono = null; C.testoMossa = null; C.turno = null;
  }
  function mettiPartita(m, g) {
    const i = m.partite.findIndex(x => x.id === g.id);
    if (i >= 0) m.partite[i] = g; else m.partite.push(g);
  }

  // ---------- connessione ----------
  function collega() {
    if (ws) return;
    imp.proxy = ($('proxyUrl') && $('proxyUrl').value.trim()) || imp.proxy || PROXY_BASE;
    salvaImp();
    leggiRighe = Clip.Righe(); analizza = Clip.Analizzatore();
    coda = []; fermo = false; generazione++;
    C.stato = 'connessione'; C.loginInviato = false; C.avviso = '';
    try { ws = new WebSocket(imp.proxy); } catch (e) { ws = null; C.stato = 'spento'; C.avviso = 'Indirizzo del proxy non valido.'; disegnaSala(); return; }
    let aperta = false;
    ws.onopen = () => { aperta = true; C.stato = 'login'; disegnaSala(); };
    ws.onmessage = e => {
      const { righe, prompt } = leggiRighe(e.data);
      coda.push(...righe);
      scorri();
      if (prompt === 'login') suPromptLogin();
      else if (prompt && registrazione) suPromptRegistrazione(prompt);
    };
    ws.onclose = () => {
      ws = null; credenziali = null;
      const nuovo = registrazione && registrazione.fase === 'fatto' ? registrazione : null;
      if (registrazione && !nuovo && aperta) C.avviso = 'La creazione dell\'account si è interrotta: riprova.';
      registrazione = null;
      const eraDentro = C.stato === 'dentro';
      C.stato = 'spento'; C.guardo = null; C.attendeJoin = false;
      if (!aperta) C.avviso = `Proxy non raggiungibile (${imp.proxy}). Sul Mac avvialo con «node proxy.js» nella cartella fibs-proxy.`;
      else if (eraDentro) C.avviso = 'Connessione con FIBS chiusa.' + (M && !M.finito && M.modo === 'gioco' ? ' Il match resta salvato su FIBS: lo riprendete invitandovi di nuovo.' : '');
      if (M && !M.finito && M.modo === 'gioco') { M.interrotto = true; archivia(); }
      T.occupato = false;
      // account creato: si rientra subito con il nome e la password appena scelti
      if (nuovo) { credenziali = { nome: nuovo.nome, password: nuovo.password }; C.nuovoAccount = nuovo.nome; setTimeout(collega, 300); }
      disegnaSala(); if (S.g) disegna();
    };
  }
  function invia(cmd, segreto = false) {
    if (!ws || ws.readyState !== 1) { C.avviso = 'Non sei collegato a FIBS.'; disegnaSala(); return false; }
    ws.send(cmd + '\r\n');
    // la riga di login e le risposte alla domanda della password: nella console la password non compare mai
    console_('> ' + (segreto ? '••••' : cmd.startsWith('login ') ? 'login …' : cmd));
    return true;
  }
  function suPromptLogin() {
    if (registrazione) {
      if (registrazione.fase === 'inizio') { invia('guest'); registrazione.fase = 'ospite'; disegnaSala(); }
      else fallisciRegistrazione('FIBS non ha accettato la creazione dell\'account: riprova.');
      return;
    }
    if (C.loginInviato) { C.avviso = 'FIBS non ha accettato nome e password: riprova.'; C.loginInviato = false; }
    C.stato = 'login';
    if (credenziali) {
      invia(Clip.login(credenziali.nome, credenziali.password));
      credenziali = null;
      C.loginInviato = true;
    }
    disegnaSala();
  }
  function entra(e) {
    e.preventDefault();
    const n = $('loginNome').value.trim(), pw = $('loginPassword').value;
    if (!/^[A-Za-z_]{1,20}$/.test(n) || !pw) { C.avviso = 'Scrivi nome utente (solo lettere) e password di FIBS.'; disegnaSala(); return; }
    imp.nome = n; salvaImp();
    credenziali = { nome: n, password: pw };
    C.avviso = '';
    if (!ws) collega();
    else if (C.stato === 'login') { invia(Clip.login(n, pw)); credenziali = null; C.loginInviato = true; }
    disegnaSala();
  }
  // ---------- creare un account ----------
  function registra(e) {
    e.preventDefault();
    if (registrazione) return;
    const n = $('regNome').value.trim(), pw = $('regPassword').value, pw2 = $('regPassword2').value;
    let errore = '';
    if (!/^[A-Za-z_]{1,20}$/.test(n)) errore = 'Il nome può avere solo lettere (senza accenti) e il trattino basso _, al massimo 20.';
    else if (!/^[\x21-\x7e]{4,}$/.test(pw)) errore = 'La password: almeno 4 caratteri, senza spazi né lettere accentate.';
    else if (pw !== pw2) errore = 'Le due password non sono uguali.';
    if (errore) { C.avviso = errore; disegnaSala(); return; }
    registrazione = { nome: n, password: pw, fase: 'inizio' };
    C.avviso = '';
    // si parte sempre da una connessione nuova, al prompt «login:»
    if (ws) { const vecchio = ws; ws = null; vecchio.onclose = null; vecchio.onmessage = null; vecchio.close(); C.stato = 'spento'; }
    collega();
    disegnaSala();
  }
  function suPromptRegistrazione(prompt) {
    const r = registrazione;
    if (prompt === 'comando' && r.fase === 'ospite') { invia('name ' + r.nome); r.fase = 'nome'; }
    else if (prompt === 'password' && r.fase === 'nome') { invia(r.password, true); r.fase = 'password'; }
    else if (prompt === 'ripeti' && r.fase === 'password') { invia(r.password, true); r.fase = 'ripeti'; }
    else if (prompt === 'diverse') fallisciRegistrazione('FIBS dice che le due password non sono uguali: riprova.');
    disegnaSala();
  }
  function suRigaRegistrazione(ev) {
    const r = registrazione;
    switch (ev.tipo) {
      case 'nomeUsato': fallisciRegistrazione(`Il nome ${ev.nome} su FIBS è già preso: scegline un altro.`, 'regNome'); return true;
      case 'nomeNonValido': fallisciRegistrazione('FIBS accetta nel nome solo lettere e il trattino basso _.', 'regNome'); return true;
      case 'passwordCorta': fallisciRegistrazione('FIBS vuole una password di almeno 4 caratteri.', 'regPassword'); return true;
      case 'registrato':
        r.fase = 'fatto';
        imp.nome = r.nome; salvaImp();
        if ($('loginNome')) $('loginNome').value = r.nome;
        for (const id of ['regPassword', 'regPassword2']) if ($(id)) $(id).value = '';
        C.vistaRegistra = false;
        C.avviso = `Account ${r.nome} creato: entro su FIBS…`;
        // l'account nuovo è entrato in modalità telnet: esco e rientro in modalità client
        invia('bye');
        setTimeout(() => { if (ws && registrazione === r) ws.close(); }, 800);
        disegnaSala();
        return true;
      default: return false;
    }
  }
  function fallisciRegistrazione(testo, campo) {
    registrazione = null;
    C.avviso = testo;
    if (ws) { invia('bye'); const w = ws; setTimeout(() => { if (ws === w) w.close(); }, 800); }
    disegnaSala();
    if (campo && $(campo)) $(campo).focus();
  }
  function esci() {
    if (M && M.modo === 'gioco' && inGioco() && !confirm('Uscire da FIBS? Il match resta salvato e lo potrete riprendere.')) return;
    if (ws) { invia('bye'); setTimeout(() => { if (ws) ws.close(); }, 800); }
  }
  function console_(r) { C.righe.push(r); if (C.righe.length > 400) C.righe.splice(0, C.righe.length - 400); if ($('dettagliConsole') && $('dettagliConsole').open) disegnaConsole(); }

  // ---------- righe da FIBS ----------
  function suRiga(riga) {
    if (riga.trim()) console_(riga);
    const ev = analizza(riga);
    if (registrazione && suRigaRegistrazione(ev)) return;
    switch (ev.tipo) {
      case 'benvenuto':
        C.stato = 'dentro'; C.nome = ev.nome; C.loginInviato = false;
        C.avviso = C.nuovoAccount === ev.nome ? `Benvenuto su FIBS, ${ev.nome}: l'account è pronto. Per giocare spunta «Pronto a giocare» oppure invita qualcuno dalla lista.` : '';
        C.nuovoAccount = null;
        if ($('loginPassword')) $('loginPassword').value = '';
        invia('set boardstyle 3');
        break;
      case 'infoPropria':
        C.rating = ev.rating; C.esperienza = ev.esperienza; C.pronto = ev.ready;
        if (!ev.autoboard) invia('toggle autoboard'); // serve la tavola dopo ogni mossa
        break;
      case 'chi': suChi(ev); return;
      case 'chiFine': disegnaSala(); return;
      case 'entra': return;
      case 'esce': C.giocatori.delete(ev.nome); C.inviti.delete(ev.nome); disegnaSala(); return;
      case 'messaggio': chat({ da: ev.da, testo: ev.testo, modo: 'messaggio' }); return;
      case 'chat': chat({ da: ev.da, a: ev.a, testo: ev.testo, modo: ev.modo }); return;
      case 'invito':
        C.inviti.set(ev.da, { lunghezza: ev.lunghezza, ripresa: !!ev.ripresa, quando: Date.now(), allenamento: 0 });
        if (document.body.classList.contains('in-sala')) disegnaSala(); else messaggio(`${ev.da} ti invita a ${ev.ripresa ? 'riprendere un match salvato' : ev.lunghezza ? `un match a ${ev.lunghezza}` : 'un match unlimited'}: lo trovi nella sala.`);
        break;
      case 'invitoFatto': C.avviso = `Invito mandato a ${ev.a}.`; break;
      case 'pronto': C.pronto = ev.valore; break;
      case 'inizioMatch': inizioMatch(ev.avversario, ev.lunghezza); return;
      case 'ripresaMatch': ripresaMatch(ev.avversario); return;
      case 'inizioMatchAltri': if (C.guardo && ev.nomi.includes(C.guardo)) inizioGuardato(ev.nomi, ev.lunghezza); return;
      case 'guardi': C.guardo = ev.nome; invia('board'); mostraTavola(); break;
      case 'smettiDiGuardare': fineGuardare(); break;
      case 'nienteDaGuardare': C.avviso = `${ev.nome} non sta giocando: vedrai il suo prossimo match.`; break;
      case 'tavola': sincronizza(ev.tavola); return;
      case 'nuovaPartita': nuovaPartita(); return;
      case 'cuboApertura': if (S.g) { S.g.cubo = ev.cubo; disegna(); } return;
      case 'mossa': case 'mossaForzata': C.testoMossa = { chi: ev.chi || null, testo: ev.testo }; return;
      case 'nonPuoMuovere': {
        // FIBS manda la tavola con i dadi e subito dopo passa il turno, senza una tavola nuova:
        // lascio i dadi sulla tavola qualche secondo, poi chiedo a FIBS la tavola com'è adesso
        const g = S.g, p = idx(ev.chi);
        if (g && M && p !== null && g.fase === 'muovi' && g.turno === p && g.dadi) { disegna(); pausa(PAUSA_BOT * 5, () => invia('board')); }
        else invia('board');
        return;
      }
      case 'tiro': {
        // i dadi annunciati a parole: se la pagina non li ha ancora (il turno è passato senza tavola), li prendo da qui
        const g = S.g, p = idx(ev.chi);
        if (!g || !M || p === null || g.fase === 'fine' || g.fase === 'risposta') return;
        if (!(g.fase === 'muovi' && g.turno === p && g.dadi && dt(g.dadi) === dt(ev.dadi))) iniziaMossa(p, ev.dadi);
        if (ioMuovo(p)) T.occupato = false;
        disegna();
        return;
      }
      case 'tiraORaddoppia': {
        // tocca a te: FIBS può passarti il turno senza tavola (per esempio quando l'avversario non entra dalla barra)
        const g = S.g;
        if (g && M && M.modo === 'gioco' && g.fase !== 'fine' && !(g.turno === 0 && g.fase === 'preTiro')) { iniziaPreTiro(0); T.occupato = false; disegna(); salva(); }
        return;
      }
      case 'raddoppio': raddoppio(ev.chi); return;
      case 'accetta': accetta(ev.chi, ev.cubo); return;
      case 'rilancio': if (S.g) { S.g.cubo = ev.cubo || S.g.cubo * 2; disegna(); } return;
      case 'abbandonoOfferto': abbandonoOfferto(ev); return;
      case 'abbandonoRifiutato': C.abbandono = null; if (S.g) { messaggio(`${ev.chi === 'You' ? 'Hai' : `${ev.chi} ha`} rifiutato l'abbandono: si continua.`); disegna(); } return;
      case 'finePartita': finePartita(ev); return;
      case 'punteggio': if (M) { for (const p of [0, 1]) { const n = ev.punti[M.nomi[p]]; if (typeof n === 'number') M.punteggio[p] = n; } } return;
      case 'prossimaPartita': C.attendeJoin = true; if (S.g) disegna(); return;
      case 'attesaJoin': C.attendeJoin = false; messaggio(`Aspetto che anche ${ev.chi} entri nella prossima partita…`); if (S.g) disegna(); return;
      case 'fineMatch': fineMatch(ev); return;
      case 'interrotto': interrotto(ev); return;
      case 'errore': erroreFibs(ev.testo); return;
      case 'avviso': C.avviso = ev.testo; break;
      default: return;
    }
    disegnaSala();
  }
  function suChi(ev) {
    C.giocatori.set(ev.nome, ev);
    if (ev.nome === C.nome) { C.rating = ev.rating; C.esperienza = ev.esperienza; C.pronto = ev.pronto; }
    if (M && M.rating) {
      const p = M.nomi.indexOf(ev.nome);
      if (p >= 0 && !M.finito && M.rating.prima[p] === null) M.rating.prima[p] = ev.rating;
      // il rating nuovo arriva subito dopo la fine del match
      if (p >= 0 && M.finito && M.rating.dopo && M.rating.dopo[p] === null && !ev.avversario) {
        M.rating.dopo[p] = ev.rating;
        if (M.rating.dopo.every(x => x !== null)) { archivia(); if ($('dlgFine').open && T.ambito && T.ambito.tipo === 'match') mostraFine(); }
      }
    }
    disegnaSala();
  }
  const oraDi = t => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  function chat(x) {
    C.chat.push({ ...x, quando: Date.now() });
    if (C.chat.length > 200) C.chat.shift();
    disegnaSala(); disegnaChatPartita();
  }
  function erroreFibs(testo) {
    if (inAttesa && /move|can't|cannot|must|legal|turn|piece|first|second|third|fourth/i.test(testo)) { annullaMiaMossa(testo); return; }
    if (T.occupato && S.g && !/already|board will/i.test(testo)) { T.occupato = false; disegna(); }
    if (/already roll/i.test(testo)) return;
    if (document.body.classList.contains('in-sala') || !S.g) { C.avviso = testo; disegnaSala(); } else messaggio('FIBS: ' + testo);
  }

  // ---------- inizio e ripresa dei match ----------
  function inizioMatch(avversario, lunghezza) {
    if (M && M.modo === 'guarda') fineGuardare();
    nuovoMatch('gioco', [C.nome, avversario], lunghezza);
    C.inviti.delete(avversario);
    S.g = null; azzeraT();
    messaggio(`Match ${lunghezza ? `a ${lunghezza}` : 'unlimited'} con ${avversario}.` + (M.allenamento ? ` Allenamento: match a ${M.allenamento.lunghezza} punti dentro l'unlimited.` : ''));
    mostraTavola();
    disegnaSala();
  }
  function ripresaMatch(avversario) {
    const x = C.Mripresa;
    if (x && x.modo === 'gioco' && !x.finito && x.nomi[0] === C.nome && x.nomi[1] === avversario) {
      M = x; M.interrotto = false; S.fibsId = M.id;
      if (!(S.g && S.g.mid === M.id)) S.g = M.partite.length && M.partite[M.partite.length - 1].fase !== 'fine' ? M.partite[M.partite.length - 1] : null;
      // la prima tavola dopo la ripresa rimette a posto turno, dadi, mosse legali e analisi
      if (S.g && S.g.fase !== 'fine') S.g.fase = 'attesa';
      aggiornaMatch();
    } else nuovoMatch('gioco', [C.nome, avversario], 0, { parziale: true, allenamento: null });
    azzeraT();
    messaggio(`Riprendi il match con ${avversario}.`);
    invia('board');
    mostraTavola();
    disegnaSala();
  }
  function inizioGuardato(nomi, lunghezza) {
    const altro = nomi[0] === C.guardo ? nomi[1] : nomi[0];
    if (M && M.modo === 'guarda' && !M.finito) archivia();
    nuovoMatch('guarda', [C.guardo, altro], lunghezza, { allenamento: null });
    S.g = null; azzeraT();
    messaggio(`Guardi ${C.guardo} contro ${altro}: match ${lunghezza ? `a ${lunghezza}` : 'unlimited'}.`);
    mostraTavola();
  }
  function fineGuardare() {
    if (M && M.modo === 'guarda' && !M.finito) { M.interrotto = true; archivia(); }
    C.guardo = null;
    if (S.g) disegna();
  }
  function interrotto(ev) {
    if (!M || M.modo !== 'gioco') return;
    M.interrotto = true;
    T.occupato = false; C.attendeJoin = false;
    archivia();
    messaggio(`${ev.chi === 'You' ? 'Hai lasciato il match' : `${ev.chi} ha lasciato il match`}: resta salvato su FIBS e lo riprendete invitandovi di nuovo.`);
    if (S.g) disegna();
    disegnaSala();
  }
  // Una tavola di un match che non conosco (ripreso, o guardato da metà): lo comincio da qui.
  function assicuraMatch(t) {
    const modo = t.giocatore === 'You' ? 'gioco' : 'guarda';
    const n0 = modo === 'gioco' ? C.nome : t.giocatore, n1 = t.avversario;
    const L = t.lunghezza >= 9999 ? 0 : t.lunghezza;
    if (!M || M.finito || M.modo !== modo || M.nomi[0] !== n0 || M.nomi[1] !== n1 || (S.g && S.g.unione)) {
      if (modo === 'guarda' && !C.guardo) C.guardo = n0;
      nuovoMatch(modo, [n0, n1], L, { parziale: true, allenamento: null });
      M.punteggio = t.punti.slice();
      if (L && Clip.crawford(t)) { M.crawford = true; M.crawfordFatta = true; }
      aggiornaMatch();
      S.g = null;
    }
    if (!S.g || S.g.mid !== M.id) {
      S.g = nuovaG({ b: Clip.posizione(t), fase: 'attesa', parziale: true });
      azzeraT();
    }
  }

  // ---------- partita: la tavola di FIBS comanda ----------
  function nuovaPartita() {
    if (!M) return;
    const vecchia = S.g;
    if (vecchia && vecchia.mid === M.id && !vecchia.unione && vecchia.fase !== 'fine' && vecchia.storia.length) { vecchia.interrotta = true; mettiPartita(M, vecchia); }
    const L = M.lunghezza;
    M.crawford = false;
    if (L && !M.crawfordFatta && (M.punteggio[0] === L - 1 || M.punteggio[1] === L - 1)) { M.crawford = true; M.crawfordFatta = true; }
    aggiornaMatch();
    if (T.approfondimento) Motore.annulla();
    S.g = nuovaG();
    azzeraT();
    T.ambito = null;
    C.attendeJoin = false;
    if ($('dlgFine').open) $('dlgFine').close('');
    nascondiSuggerimento();
    disegnaTutor();
    const a = M.allenamento;
    messaggio(`Partita ${S.g.numero}: tiro d'apertura…`);
    info(M.crawford ? 'Partita Crawford: nessuno può raddoppiare.' : a && a.crawford ? `Allenamento: partita Crawford (${a.punteggio.join('-')} a ${a.lunghezza}): non si raddoppia.` : '');
    disegna(); salva();
  }

  function sincronizza(t) {
    C.tavola = t;
    assicuraMatch(t);
    const g = S.g;
    const pos = Clip.posizione(t);
    // punteggio del match (il primo nome della tavola è il giocatore 0)
    // (un match ripreso che questo dispositivo non conosceva: la lunghezza arriva solo con la tavola)
    if (t.lunghezza && t.lunghezza < 9999 && M.lunghezza !== t.lunghezza) { M.lunghezza = t.lunghezza; aggiornaMatch(); disegnaTutor(); }
    M.punteggio[0] = t.punti[0]; M.punteggio[1] = t.punti[1];
    // 1. la posizione è cambiata: qualcuno ha mosso
    let altrui = null;
    if (R.chiave(pos, 0) !== R.chiave(g.b, 0)) {
      const chi = g.turno;
      const fatto = g.fase === 'muovi' && g.dadi && chi !== null && !inAttesa && registraMossa(chi, g.dadi, g.b, pos);
      if (!fatto) { console_('· riallineo la posizione con quella di FIBS'); g.b = pos; g.ultima = null; T.passi = []; T.gruppi = []; T.sel = null; }
      else if (!ioMuovo(chi) && g.ultima && g.ultima.passi.length) altrui = g.ultima;
    }
    inAttesa = null;
    // la mossa dell'avversario (o di chi guardi) arriva tutta insieme: la faccio vedere pedina per pedina,
    // e solo dopo passo al turno successivo (se FIBS è molto più avanti, per esempio al rientro, no)
    if (altrui && coda.filter(r => r.startsWith('board:')).length < 3) {
      const gen = generazione;
      mostraMossa(altrui, g).then(() => { if (S.g === g && gen === generazione) dopoTavola(t); disegna(); scorri(); });
      return;
    }
    dopoTavola(t);
  }
  // Fa vedere una mossa già registrata: dalla posizione di prima, una pedina alla volta, con i dadi.
  // Intanto le righe da FIBS aspettano in coda e la tavola non si tocca.
  async function mostraMossa(u, g) {
    const gen = generazione, pausa = PAUSA_BOT * 1.5;
    fermo = true; T.occupato = true;
    try {
      const b = R.clona(u.bPrima);
      T.ultimaVis = { ...u, passi: [] }; T.mostra = R.clona(b);
      disegna();
      await attendi(pausa);
      for (let i = 0; i < u.passi.length && S.g === g && gen === generazione; i++) {
        R.applica(b, u.giocatore, u.passi[i].da, u.passi[i].a);
        T.mostra = R.clona(b); T.ultimaVis = { ...u, passi: u.passi.slice(0, i + 1) };
        disegna();
        await attendi(pausa);
      }
    } finally {
      T.mostra = null; T.ultimaVis = null; T.occupato = false; fermo = false;
    }
  }
  // Ferma per un po' le righe da FIBS: per esempio i dadi di chi non può muovere, che FIBS cambia subito.
  function pausa(ms, poi) {
    const gen = generazione;
    fermo = true;
    attendi(ms).then(() => { if (gen !== generazione) return; fermo = false; if (poi) poi(); scorri(); });
  }
  function rivedi() {
    const g = S.g, u = g && g.ultima;
    if (!u || !u.passi.length || !u.bPrima || T.occupato || fermo || T.passi.length) return;
    mostraMossa(u, g).then(() => { disegna(); scorri(); });
  }
  function dopoTavola(t) {
    const g = S.g;
    // 2. cubo
    g.cubo = t.cubo;
    const pr = Clip.proprietarioCubo(t);
    if (pr !== null) g.proprietario = pr; else if (t.cubo <= 1) g.proprietario = -1;
    // 3. turno e dadi
    const p = Clip.turnoDi(t), d = Clip.dadiDi(t);
    if (g.fase === 'fine' || p === null || g.fase === 'risposta') { T.occupato = false; disegna(); return; }
    if (d) { if (!(g.fase === 'muovi' && g.turno === p && g.dadi && dt(g.dadi) === dt(d))) iniziaMossa(p, d); }
    else if (!(g.fase === 'preTiro' && g.turno === p)) iniziaPreTiro(p);
    T.occupato = false;
    disegna(); salva();
  }

  function iniziaPreTiro(p) {
    const g = S.g;
    Object.assign(g, { turno: p, dadi: null, fase: 'preTiro' });
    Object.assign(T, { legali: null, passi: [], gruppi: [], sel: null, analisi: null, mostra: null });
    T.analisiCubo = puoRaddoppiare(p) ? sicuro(Motore.cubo(g.b, p, contesto(), PLY_TUTOR)) : null;
    if (ioMuovo(p)) messaggio(puoRaddoppiare(p) ? 'Tocca a te: tocca la tavola per tirare i dadi, oppure raddoppia.' : 'Tocca a te: tocca la tavola per tirare i dadi.');
    else messaggio(`Tocca a ${nome(p)}…`);
  }

  function iniziaMossa(p, d) {
    const g = S.g;
    if (g.fase === 'preTiro' && g.turno === p && T.analisiCubo) voceCubo(p, 'tiro', T.analisiCubo);
    T.analisiCubo = null;
    Object.assign(g, { turno: p, dadi: d.slice(), fase: 'muovi' });
    const legali = R.mosseLegali(g.b, p, d[0], d[1]);
    const analisi = legali.mosse.length > 1 ? sicuro(Motore.mosse(g.b, p, d, contesto(), PLY_TUTOR)) : null;
    C.turno = { p, dadi: d.slice(), chiave: R.chiave(g.b, p), legali, analisi };
    Object.assign(T, { passi: [], gruppi: [], sel: null, mostra: null, analisi: null, legali: null });
    if (!legali.lunghezza) {
      g.storia.push({ giocatore: p, tipo: 'mossa', dadi: d.slice(), notazione: 'nessuna mossa', bPrima: R.clona(g.b), passi: [], scelte: 0, cuboVal: g.cubo, prop: g.proprietario });
      g.ultima = { giocatore: p, passi: [], dadi: d.slice(), bPrima: R.clona(g.b) };
      if (ioMuovo(p)) T.legali = legali;
      messaggio(ioMuovo(p) ? `Hai tirato ${dt(d)}: nessuna mossa possibile.` : `${nome(p)} ha tirato ${dt(d)}: nessuna mossa possibile.`);
      return;
    }
    if (ioMuovo(p)) {
      Object.assign(T, { legali, analisi, ordine: [Math.max(...d), Math.min(...d)] });
      messaggioMossa();
    } else messaggio(`${nome(p)} ha tirato ${dt(d)}…`);
  }

  // Mossa di p riconosciuta dalla posizione nuova (sono le mosse dell'avversario, o di chi guardi).
  function registraMossa(p, d, bPrima, bDopo) {
    const g = S.g;
    const tu = C.turno && C.turno.p === p && C.turno.chiave === R.chiave(bPrima, p) ? C.turno : null;
    const legali = tu ? tu.legali : R.mosseLegali(bPrima, p, d[0], d[1]);
    const m = legali.mosse.find(x => x.chiave === R.chiave(bDopo, p));
    if (!m) return false;
    const voce = { giocatore: p, tipo: 'mossa', dadi: d.slice(), notazione: R.notazione(m.passi), xgid: R.xgid(bPrima, p, { ...contesto(), dadi: d }),
      scelte: legali.mosse.length, cuboVal: g.cubo, prop: g.proprietario, bPrima: R.clona(bPrima), passi: m.passi };
    g.storia.push(voce);
    g.ultima = { giocatore: p, passi: m.passi, dadi: d.slice(), bPrima: R.clona(bPrima) };
    g.b = R.clona(bDopo);
    C.testoMossa = null; C.turno = null;
    if (tu && tu.analisi) traccia(valutaMossa(voce, tu.analisi, R.clona(bDopo), R.clona(bPrima)));
    info(`${nome(p)} ha giocato ${dt(d)}: ${voce.notazione}.`);
    archiviaOgniTanto();
    return true;
  }

  // La mia mossa (dal tasto Conferma o dal tocco sui dadi): la registro e la mando a FIBS.
  function conferma() {
    const g = S.g;
    if (!g) return;
    const p = g.turno;
    if (!ioMuovo(p) || g.fase !== 'muovi' || !T.legali || !T.legali.lunghezza || T.passi.length !== T.legali.lunghezza || T.occupato || !C.tavola) return;
    const bPrima = R.clona(g.b), nb = applicaPassi(g.b, p, T.passi);
    const voce = { giocatore: p, tipo: 'mossa', dadi: g.dadi.slice(), notazione: R.notazione(T.passi), xgid: R.xgid(g.b, p, { ...contesto(), dadi: g.dadi }),
      scelte: T.legali.mosse.length, cuboVal: g.cubo, prop: g.proprietario, bPrima, passi: T.passi.slice() };
    if (!invia(Clip.comandoMossa(C.tavola, T.passi))) return;
    g.storia.push(voce);
    g.ultima = { giocatore: p, passi: T.passi.slice(), dadi: g.dadi.slice(), bPrima: R.clona(bPrima) };
    inAttesa = { voce, bPrima, dadi: g.dadi.slice() };
    const analisi = T.analisi;
    g.revisione = null; T.anteprima = null; T.cachePerche.clear();
    if (analisi) traccia(valutaMossa(voce, analisi, nb, R.clona(bPrima)));
    g.b = nb;
    Object.assign(T, { passi: [], gruppi: [], sel: null, analisi: null, legali: null, occupato: true });
    C.turno = null;
    nascondiSuggerimento();
    info(`Hai giocato ${dt(voce.dadi)}: ${voce.notazione}.`);
    messaggio('Mossa mandata a FIBS…');
    disegna(); salva();
  }
  function annullaMiaMossa(testo) {
    const g = S.g, x = inAttesa;
    inAttesa = null;
    const i = g.storia.indexOf(x.voce);
    if (i >= 0) g.storia.splice(i, 1);
    x.voce.annullata = true;
    g.b = x.bPrima; g.ultima = null; g.fase = 'muovi';
    T.occupato = false;
    iniziaMossa(0, x.dadi);
    messaggio(`FIBS ha rifiutato la mossa (${testo}): rifalla.`);
    disegna(); salva();
  }

  // ---------- cubo ----------
  function voceCubo(p, decisione, promessa) {
    const g = S.g;
    const voce = { giocatore: p, tipo: 'cubo', decisione, bPrima: R.clona(g.b), cuboVal: g.cubo, prop: g.proprietario, xgidCubo: R.xgid(g.b, p, contesto()) };
    g.storia.push(voce);
    traccia(promessa.then(c => {
      if (!c) { voce.irrilevante = true; return; }
      const conR = Math.min(c.dt, c.dp), raddoppio = decisione === 'raddoppio';
      const err = raddoppio ? Math.max(0, c.nd - conR) : Math.max(0, conR - c.nd);
      // tirare quando il raddoppio era chiaramente sbagliato non è una decisione da valutare
      if (!raddoppio && err < 0.02 && Math.abs(conR - c.nd) >= 0.06) { voce.irrilevante = true; return; }
      Object.assign(voce, { errore: err, corretta: GnubgParse.descriviCubo(c), c });
      if (S.g === g && giudiziVisibili()) {
        aggiungiFeedback({ ...giudizio(err), titolo: `${nome(p)} · cubo`, html: `${raddoppio ? 'Ha raddoppiato' : 'Non ha raddoppiato'}${err >= 0.0005 ? ` (${num(-err)})` : ''}. Giusto: <b>${esc(voce.corretta)}</b>. <span class="muted">Vince ${ilPerc(c.prob.vince)} (gammon ${perc(c.prob.vinceGammon)}).</span>` });
      }
      salva(); if (S.g === g) disegnaStoria();
    }).catch(e => console.error(e)));
  }
  function voceRisposta(t, decisione, promessa) {
    const g = S.g;
    const voce = { giocatore: t, tipo: 'risposta', decisione, bPrima: R.clona(g.b), cuboVal: g.cubo, prop: g.proprietario, xgidCubo: R.xgid(g.b, 1 - t, contesto()) };
    g.storia.push(voce);
    traccia(promessa.then(c => {
      if (!c) { voce.irrilevante = true; return; }
      const accetta = decisione === 'accetta';
      Object.assign(voce, { errore: accetta === c.accettare ? 0 : Math.abs(c.dt - c.dp), corretta: c.accettare ? 'Accetta' : 'Passa', c });
      if (S.g === g && giudiziVisibili()) {
        aggiungiFeedback({ ...giudizio(voce.errore), titolo: `${nome(t)} · risposta al raddoppio`, html: `Ha ${accetta ? 'accettato' : 'passato'}${voce.errore ? ` (${num(-voce.errore)})` : ''}. Giusto: <b>${voce.corretta}</b>. <span class="muted">Vince ${ilPerc(c.prob.perde)} (gammon ${perc(c.prob.perdeGammon)}).</span>` });
      }
      salva(); if (S.g === g) disegnaStoria();
    }).catch(e => console.error(e)));
  }
  function raddoppio(chi) {
    const g = S.g, p = idx(chi);
    if (!g || p === null || g.fase === 'fine') return;
    const analisi = (g.turno === p && T.analisiCubo) || sicuro(Motore.cubo(g.b, p, contesto(), PLY_TUTOR));
    g.turno = p;
    voceCubo(p, 'raddoppio', analisi);
    T.analisiCubo = null;
    T.analisiRisposta = analisi;
    g.fase = 'risposta';
    T.occupato = false;
    messaggio(ioMuovo(1 - p) ? `${nome(p)} raddoppia a ${g.cubo * 2}: tocca il cubo per accettare, oppure Accetta / Passa.`
      : p === 0 && M.modo === 'gioco' ? `Raddoppi a ${g.cubo * 2}: aspetta la risposta di ${nome(1)}…` : `${nome(p)} raddoppia a ${g.cubo * 2}.`);
    disegna(); salva();
  }
  function accetta(chi, cubo) {
    const g = S.g, t = idx(chi);
    if (!g || t === null) return;
    if (g.fase === 'risposta') voceRisposta(t, 'accetta', T.analisiRisposta || sicuro(Motore.cubo(g.b, 1 - t, contesto(), PLY_TUTOR)));
    T.analisiRisposta = null; T.analisiCubo = null;
    g.cubo = cubo || g.cubo * 2; g.proprietario = t;
    if (g.fase === 'risposta') { g.fase = 'preTiro'; g.turno = 1 - t; }
    T.occupato = false;
    messaggio(`${ioMuovo(t) ? 'Hai accettato' : `${nome(t)} accetta`}: il cubo è a ${g.cubo}.`);
    disegna(); salva();
  }
  function abbandonoOfferto(ev) {
    if (!S.g || !M) return;
    const p = idx(ev.chi);
    C.abbandono = { chi: p, punti: ev.punti };
    if (M.modo === 'gioco' && p === 1) messaggio(`${nome(1)} vuole abbandonare: vinci ${pt(ev.punti)} se accetti.`);
    else if (M.modo === 'gioco') messaggio(`Hai offerto l'abbandono (${nome(1)} vincerebbe ${pt(ev.punti)}): aspetta la risposta.`);
    else messaggio(`${nome(p)} vuole abbandonare (${pt(ev.punti)} all'altro).`);
    disegna();
  }

  // ---------- fine partita e fine match ----------
  function finePartita(ev) {
    const g = S.g;
    if (!g || !M || g.fase === 'fine') return;
    const v = idx(ev.vincitore);
    if (v === null) return;
    if (ev.modo === 'passa' && g.fase === 'risposta') voceRisposta(1 - v, 'passa', T.analisiRisposta || sicuro(Motore.cubo(g.b, v, contesto(), PLY_TUTOR)));
    // l'ultima mossa (quella che porta fuori l'ultima pedina) può arrivare senza tavola: la prendo dal testo
    if (ev.modo === 'uscita' && R.fuori(g.b, v) < 15 && C.testoMossa && g.fase === 'muovi' && g.turno === v && g.dadi && C.tavola) {
      const nb = R.clona(g.b);
      for (const s of Clip.passiDaTesto(C.tavola, v, C.testoMossa.testo)) R.applica(nb, v, s.da, s.a);
      registraMossa(v, g.dadi, g.b, nb);
    }
    const valore = ev.modo === 'passa' ? 1 : Math.max(1, Math.round(ev.punti / (g.cubo || 1)));
    Object.assign(g, { fase: 'fine', vincitore: v, punti: ev.punti, modo: ev.modo, valore, fineIl: ora() });
    M.punteggio[v] += ev.punti;
    // allenamento: punteggio virtuale con la regola Crawford
    const a = M.allenamento;
    if (a) {
      const N = a.lunghezza;
      a.punteggio[v] = Math.min(N, a.punteggio[v] + ev.punti);
      if (a.punteggio[v] >= N) {
        g.fineAllenamento = { numero: a.numero, da: a.da, lunghezza: N, punteggio: a.punteggio.slice(), vincitore: v };
        Object.assign(a, { numero: a.numero + 1, punteggio: [0, 0], crawford: false, crawfordFatta: false, da: null });
      } else if (a.crawford) a.crawford = false;
      else if (!a.crawfordFatta && a.punteggio[v] === N - 1) { a.crawford = true; a.crawfordFatta = true; }
    }
    mettiPartita(M, g);
    if (a && a.da === null) a.da = M.partite.length;
    aggiornaMatch();
    Object.assign(T, { occupato: false, legali: null, analisiCubo: null, analisiRisposta: null, mostra: null });
    inAttesa = null; C.abbandono = null; C.turno = null;
    const chi = ioMuovo(v) ? 'Hai vinto' : `${nome(v)} vince`;
    const tipo = ev.modo === 'passa' ? ' (raddoppio passato)' : ev.modo === 'abbandono' ? ' (abbandono)' : valore === 2 ? ' (gammon)' : valore === 3 ? ' (backgammon)' : '';
    messaggio(`${chi} ${pt(ev.punti)}${tipo}.` + (g.fineAllenamento ? ` Allenamento a ${a.lunghezza} finito: ${g.fineAllenamento.punteggio.join('-')}.` : ''));
    disegna(); salva();
    concludiPartita(g, M);
  }
  async function concludiPartita(g, m) {
    await attendiAnalisi(n => { if (S.g === g && giudiziVisibili()) info(`Analisi in corso: ancora ${n}…`); });
    if (S.g === g) info('');
    archivia(m);
    if (m !== M || m.finito) return;
    if (g.fineAllenamento) { mostraRiepilogo({ tipo: 'allenamento', partite: m.partite.slice(g.fineAllenamento.da, m.partite.indexOf(g) + 1), allenamento: g.fineAllenamento }); return; }
    if (m.modo === 'gioco' && giudiziVisibili() && S.g === g) mostraRiepilogo({ tipo: 'partita', partite: [g] });
  }
  function fineMatch(ev) {
    if (!M) return;
    const v = idx(ev.vincitore);
    Object.assign(M, { finito: true, vincitore: v, fineIl: ora(), lunghezza: ev.lunghezza || M.lunghezza });
    if (v !== null && ev.risultato) { M.punteggio[v] = ev.risultato[0]; M.punteggio[1 - v] = ev.risultato[1]; }
    M.rating.dopo = [null, null];
    C.attendeJoin = false;
    aggiornaMatch();
    if (M.modo === 'gioco') { S.fibsId = null; C.Mripresa = null; }
    messaggio(`${v === null ? ev.vincitore : ioMuovo(v) ? 'Hai vinto' : nome(v) + ' vince'} il match a ${M.lunghezza}: ${ev.risultato.join('-')}.`);
    if (S.g) disegna();
    salva();
    concludiMatch(M);
  }
  async function concludiMatch(m) {
    await attendiAnalisi(n => { if (M === m) info(`Analisi del match: ancora ${n} decision${n === 1 ? 'e' : 'i'}…`); });
    // il rating nuovo di FIBS arriva con le informazioni sui giocatori: lo aspetto un poco
    for (let i = 0; i < 20 && m.rating.dopo && m.rating.dopo.some(x => x === null) && C.stato === 'dentro'; i++) await new Promise(r => setTimeout(r, 200));
    archivia(m);
    if (M !== m) return;
    info('');
    mostraRiepilogo({ tipo: 'match', partite: m.partite });
  }

  // ---------- archivio ----------
  function partiteDaArchiviare(m) {
    const partite = m.partite.slice();
    const g = S.g;
    if (g && !g.unione && g.mid === m.id && g.storia.length && !partite.some(x => x.id === g.id)) partite.push(g);
    return partite;
  }
  // durante il gioco l'archivio si aggiorna ogni tanto: se la pagina si chiude (o si ricarica) a metà,
  // al ritorno il match c'è e si riprende su FIBS
  let ultimoArchivio = 0;
  function archiviaOgniTanto() {
    if (!M || M.finito || Date.now() - ultimoArchivio < 15000) return;
    ultimoArchivio = Date.now();
    archivia();
  }
  function archivia(m = M) {
    if (!m) return;
    const partite = partiteDaArchiviare(m);
    if (!partite.length && !m.finito) return;
    let copia;
    try { copia = JSON.parse(JSON.stringify({ ...m, partite, riassunto: riassunto(m, partite) })); } catch (e) { console.error(e); return; }
    Archivio.metti(copia).catch(e => console.warn('Archivio FIBS non disponibile', e));
  }
  function statistiche(storia, p) {
    const val = storia.filter(v => v.giocatore === p && typeof v.errore === 'number' && !v.irrilevante && !v.annullata);
    const mosse = val.filter(v => v.tipo === 'mossa'), cubi = val.filter(v => v.tipo !== 'mossa');
    const somma = a => a.reduce((x, v) => x + v.errore, 0);
    return { val, mosse, cubi, tot: somma(val), errMosse: somma(mosse), errCubi: somma(cubi) };
  }
  const lunghezzaRating = (m, ambito) => (ambito && ambito.tipo === 'allenamento' ? ambito.allenamento.lunghezza : m.lunghezza || (m.allenamento ? m.allenamento.lunghezza : 7));
  function riassunto(m, partite) {
    const storia = partite.flatMap(x => x.storia);
    const giocatori = {};
    for (const p of [0, 1]) {
      const s = statistiche(storia, p);
      giocatori[m.nomi[p]] = {
        mosse: s.mosse.length, errMosse: Math.round(s.errMosse * 10000) / 10000, cubi: s.cubi.length, errCubi: Math.round(s.errCubi * 10000) / 10000,
        tasso: s.val.length ? Math.round(s.tot / s.val.length * 10000) / 10 : null,
        rating: s.mosse.length >= 10 ? ratingStimato(s.errMosse / s.mosse.length, s.cubi.length ? s.errCubi / s.cubi.length : 0, lunghezzaRating(m)) : null,
      };
    }
    return { v: 1, partite: partite.length, punteggio: m.punteggio.slice(), giocatori };
  }

  // ---------- riepilogo (una partita, un allenamento, il match) ----------
  // Per rivedere le decisioni sulla tavola, S.g diventa l'unione delle partite del riepilogo.
  function unione(partite) {
    const ultima = partite[partite.length - 1];
    const storia = [];
    for (const x of partite) storia.push(...x.storia);
    return {
      id: 'unione', unione: true, mid: ultima.mid, fase: 'fine', b: ultima.b, turno: null, dadi: null, cubo: ultima.cubo, proprietario: ultima.proprietario,
      vincitore: ultima.vincitore, punti: ultima.punti, storia, ultima: null, feedback: [], revisione: null,
      toJSON() { return { unione: true, fase: 'fine' }; }, // non si salva: si ricostruisce dall'archivio
    };
  }
  function mostraRiepilogo(ambito) {
    if (!ambito.partite.length) return;
    T.ambito = ambito;
    if (T.esame) { T.esame = null; T.anteprima = null; }
    if (ambito.partite.length > 1 || S.g !== ambito.partite[0]) S.g = ambito.partite.length > 1 ? unione(ambito.partite) : ambito.partite[0];
    azzeraT();
    disegna(); disegnaTutor();
    mostraFine();
  }
  function scheda(storia, p, ambito) {
    const s = statistiche(storia, p);
    const n = lunghezzaRating(M, ambito);
    const tasso = s.val.length ? (s.tot / s.val.length) * 1000 : 0;
    const r = s.mosse.length >= 10 ? ratingStimato(s.errMosse / s.mosse.length, s.cubi.length ? s.errCubi / s.cubi.length : 0, n) : null;
    let fibs = '';
    if (ambito.tipo === 'match' && M.rating && M.modo === 'gioco' && M.lunghezza) {
      const a = M.rating.prima[p], b = M.rating.dopo && M.rating.dopo[p];
      fibs = `<div>Rating FIBS: <b>${fmtR(a)}</b>${typeof b === 'number' ? ` → <b>${fmtR(b)}</b> <span class="${b >= a ? 'su' : 'giu'}">(${b >= a ? '+' : '−'}${Math.abs(b - a).toFixed(2).replace('.', ',')})</span>` : ''}</div>`;
    } else if (M.rating && typeof M.rating.prima[p] === 'number') fibs = `<div>Rating FIBS: <b>${fmtR(M.rating.prima[p])}</b></div>`;
    const vince = ambito.tipo === 'match' ? M.vincitore === p : ambito.tipo === 'allenamento' ? ambito.allenamento.vincitore === p : ambito.partite[0].vincitore === p;
    return `<div class="scheda-giocatore"><div class="nome-giocatore">${esc(nome(p))}${vince ? ' 🏆' : ''}</div>` +
      (s.val.length ? `<div>Decisioni valutate: <b>${s.val.length}</b></div><div>Errore totale: <b>${num(-s.tot)}</b></div>` +
        `<div>Tasso d'errore: <b>${tasso.toFixed(1).replace('.', ',')}</b> <span class="muted">(${valutaLivello(tasso)})</span></div>` +
        `<div>Rating stimato: <b>${r === null ? 'servono 10 mosse' : mostraRating(r)}</b></div>` : '<div class="muted">Nessuna decisione valutata.</div>') + fibs + '</div>';
  }
  function mostraFine() {
    const g = S.g;
    if (!g || g.fase !== 'fine' || !M) return;
    const ambito = T.ambito || { tipo: 'partita', partite: [g] };
    T.ambito = ambito;
    const storia = ambito.partite.flatMap(x => x.storia);
    let html;
    if (ambito.tipo === 'match') {
      const L = M.lunghezza;
      const finito = M.finito;
      html = `<h3>${finito && M.vincitore !== null && M.vincitore !== undefined ? `${esc(nome(M.vincitore))} vince il match` : M.modo === 'guarda' ? 'Match guardato' : 'Match non finito'}${L ? ` a ${L}` : ' unlimited'}: ${M.punteggio.join('-')}</h3>` +
        `<p class="muted">${esc(nome(0))} – ${esc(nome(1))} · ${ambito.partite.length} partit${ambito.partite.length === 1 ? 'a' : 'e'}${M.parziale ? ' · registrato da metà match' : ''}${!finito && M.modo === 'gioco' && L ? ' · il match si può ancora riprendere su FIBS' : ''}.</p>`;
    } else if (ambito.tipo === 'allenamento') {
      const x = ambito.allenamento;
      html = `<h3>Allenamento a ${x.lunghezza}: vince ${esc(nome(x.vincitore))} ${Math.max(...x.punteggio)}-${Math.min(...x.punteggio)}</h3>` +
        `<p class="muted">Match di allenamento n. ${x.numero} dentro l'unlimited con ${esc(nome(1))}: ${ambito.partite.length} partit${ambito.partite.length === 1 ? 'a' : 'e'}, cubo e mosse valutati al punteggio del match a ${x.lunghezza}.</p>`;
    } else {
      const x = ambito.partite[0];
      const tipo = x.modo === 'passa' ? `${nome(1 - x.vincitore)} ha passato il raddoppio` : x.modo === 'abbandono' ? 'abbandono' : ['', 'partita semplice', 'gammon', 'backgammon'][x.valore] || '';
      html = `<h3>${esc(nome(x.vincitore))} vince ${pt(x.punti)}</h3><p class="muted">${esc(tipo)}${x.cubo > 1 ? `, cubo a ${x.cubo}` : ''}.` +
        (M.lunghezza ? ` Match a ${M.lunghezza}: ${M.punteggio.join('-')}.` : M.allenamento ? ` Allenamento a ${M.allenamento.lunghezza}: ${M.allenamento.punteggio.join('-')}.` : ` Unlimited: ${M.punteggio.join('-')}.`) + '</p>';
    }
    const rivedibili = [];
    if (!giudiziVisibili()) {
      // match valido per il rating ancora in corso: niente errori né giudizi fino alla fine
      html += '<p class="nota">Match valido per il rating: errori, tasso d\'errore e rating stimato di entrambi li vedi a match finito.</p>';
    } else {
      html += `<div class="due-giocatori">${scheda(storia, 0, ambito)}${scheda(storia, 1, ambito)}</div>`;
      html += '<button class="ghost block" type="button" data-fine="tutta">Rivedi tutto, mossa per mossa</button>';
    }
    for (const p of giudiziVisibili() ? [0, 1] : []) {
      const errori = statistiche(storia, p).val.filter(v => v.errore >= 0.04).sort((a, b) => b.errore - a.errore);
      html += `<h4 class="titolo-errori">Errori di ${esc(nome(p))} (${errori.length})</h4>`;
      if (!errori.length) { html += '<p class="muted">Nessun errore significativo.</p>'; continue; }
      html += '<ul class="errori-partita">' + errori.map(v => {
        const k = rivedibili.push(g.storia.indexOf(v)) - 1;
        const gz = giudizio(v.errore);
        const cosa = v.tipo === 'mossa' ? `Dadi ${dt(v.dadi)}: ${mossaHtml(v.notazione)}, meglio ${mossaHtml(v.migliore)}${v.perche && v.perche[0] ? ` <span class="muted">(${esc(v.perche[0])})</span>` : ''}`
          : v.tipo === 'risposta' ? `Risposta al raddoppio: giusto <b>${esc(v.corretta)}</b>` : `Cubo: giusto <b>${esc(v.corretta)}</b>`;
        return `<li class="cliccabile" data-k="${k}"><span class="etichetta ${gz.cls}">${gz.etichetta} ${num(-v.errore)}</span> ${cosa}</li>`;
      }).join('') + '</ul>';
    }
    $('fineCorpo').innerHTML = html;
    T.rivedibili = rivedibili;
    $('btnAvanti').textContent = testoAvanti();
    if (!$('dlgFine').open) { $('dlgFine').returnValue = ''; $('dlgFine').showModal(); }
  }
  const testoAvanti = () => (M && M.modo === 'gioco' && !M.finito && !M.interrotto && C.attendeJoin ? 'Prossima partita' : 'Torna alla sala');
  function avanti() {
    if (M && M.modo === 'gioco' && !M.finito && C.attendeJoin) invia('join'); else mostraSala();
  }
  function clicRiepilogo(e) {
    const b = e.target.closest('[data-fine]');
    if (!b) return false;
    if (b.dataset.fine === 'tutta') {
      const lista = S.g.storia.map((v, i) => [v, i]).filter(([v]) => v.bPrima && (v.tipo === 'mossa' || (v.c && !v.irrilevante))).map(([, i]) => i);
      if (!lista.length) return true;
      $('dlgFine').close('esame');
      apriEsame(lista, 0);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    return true;
  }

  // ---------- archivio: elenco e apertura ----------
  async function apriArchivio() {
    const box = $('archivioLista');
    box.innerHTML = '<p class="muted">Carico…</p>';
    $('dlgArchivio').showModal();
    let tutte = [];
    try { tutte = await Archivio.tutte(); } catch (e) { box.innerHTML = '<p class="muted">Archivio non disponibile su questo dispositivo.</p>'; return; }
    tutte.sort((a, b) => (b.fineIl || b.inizio).localeCompare(a.fineIl || a.inizio));
    if (!tutte.length) { box.innerHTML = '<p class="muted">Nessun match registrato su questo dispositivo.</p>'; return; }
    box.innerHTML = '<ul class="errori-partita">' + tutte.map(x => {
      const d = new Date(x.fineIl || x.inizio).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
      const tipo = x.modo === 'guarda' ? 'guardato' : x.lunghezza ? `match a ${x.lunghezza}` : x.allenamento ? `unlimited, allenamento a ${x.allenamento.lunghezza}` : 'unlimited';
      const stato = x.finito ? (x.vincitore !== null && x.vincitore !== undefined ? `vince ${esc(x.nomi[x.vincitore])}` : 'finito') : M && M.id === x.id && inGioco() ? 'in corso' : 'non finito';
      return `<li class="cliccabile" data-id="${esc(x.id)}"><b>${d}</b> · ${esc(x.nomi[0])} – ${esc(x.nomi[1])} <span class="muted">(${tipo})</span><br>` +
        `<span class="muted">${x.punteggio.join('-')} · ${stato} · ${x.partite.length} partit${x.partite.length === 1 ? 'a' : 'e'}</span></li>`;
    }).join('') + '</ul>';
  }
  async function apriDalArchivio(id) {
    if (inGioco()) { alert('Prima finisci (o lascia) il match che stai giocando o guardando.'); return; }
    let x = null;
    try { x = await Archivio.leggi(id); } catch (e) { /* niente */ }
    if (!x) return;
    if (x.modo === 'gioco' && x.lunghezza && !x.finito && !x.svelato &&
      !confirm('Questo match non è finito e vale per il rating: se lo riprendete, l\'analisi non va guardata prima della fine. Aprirla lo stesso?')) return;
    if (x.modo === 'gioco' && x.lunghezza && !x.finito) x.svelato = true;
    if ($('dlgArchivio').open) $('dlgArchivio').close();
    M = x;
    aggiornaMatch();
    if (!M.partite.length) { messaggio('Nessuna partita registrata in questo match.'); return; }
    mostraTavola();
    mostraRiepilogo({ tipo: 'match', partite: M.partite });
  }

  // ---------- 💡 suggerimento (solo dal vivo) ----------
  async function suggerimento() {
    const g = S.g, card = $('cardSuggerimento'), box = $('suggerimento');
    if (!g || T.occupato) return;
    card.hidden = false;
    if (!dalVivo()) { box.innerHTML = '<p class="vuoto">Nei match validi per il rating il suggerimento è spento: l\'analisi la vedi a fine match.</p>'; return; }
    box.innerHTML = '<p class="vuoto">Il motore sta analizzando…</p>';
    try {
      const p = g.turno;
      if (g.fase === 'muovi' && g.dadi && C.turno && C.turno.p === p && C.turno.analisi) {
        $('titoloSuggerimento').textContent = `${nome(p)}: migliori mosse con ${dt(g.dadi)}`;
        box.innerHTML = tabellaMosse(await C.turno.analisi, null) + '<p class="vuoto">Equity di ogni mossa, differenza dalla migliore e probabilità di vincere dopo la mossa.</p>';
      } else if (g.fase === 'preTiro' && p !== null && puoRaddoppiare(p)) {
        $('titoloSuggerimento').textContent = `${nome(p)}: raddoppiare?`;
        if (!T.analisiCubo) T.analisiCubo = sicuro(Motore.cubo(g.b, p, contesto(), PLY_TUTOR));
        box.innerHTML = tabellaCubo(await T.analisiCubo, false, p);
      } else if (g.fase === 'risposta' && p !== null) {
        $('titoloSuggerimento').textContent = `${nome(1 - p)}: accettare o passare?`;
        if (!T.analisiRisposta) T.analisiRisposta = sicuro(Motore.cubo(g.b, p, contesto(), PLY_TUTOR));
        box.innerHTML = tabellaCubo(await T.analisiRisposta, true, 1 - p);
      } else box.innerHTML = '<p class="vuoto">Il suggerimento è disponibile quando c\'è una decisione da prendere.</p>';
    } catch (e) { box.innerHTML = `<p class="vuoto">Analisi non riuscita: ${esc(e.message)}</p>`; }
  }
  const tutorVuoto = () => (!M ? 'Qui vedrai i giudizi sulle mosse e sul cubo (dal vivo quando guardi e nei match unlimited).'
    : giudiziVisibili() ? 'Qui vedrai i giudizi sulle mosse e sulle decisioni del cubo di entrambi i giocatori.'
      : 'Match valido per il rating: il tutor è spento. gnubg analizza in sottofondo e a match finito vedi gli errori e il rating stimato di entrambi.');

  // ---------- comandi della tavola ----------
  function tira() {
    const g = S.g;
    if (!g || !ioMuovo(g.turno) || g.fase !== 'preTiro' || T.occupato) return;
    if (T.esame) chiudiEsame();
    T.occupato = true;
    if (!invia('roll')) T.occupato = false;
    setTimeout(() => { if (S.g === g && T.occupato && g.fase === 'preTiro') { T.occupato = false; invia('board'); } }, 6000);
    disegna();
  }
  function raddoppiaR() {
    const g = S.g;
    if (!g || !ioMuovo(g.turno) || !puoRaddoppiare(0) || T.occupato) return;
    T.occupato = true;
    if (!invia('double')) T.occupato = false;
    disegna();
  }
  function rispondiR(si) {
    const g = S.g;
    if (!g || g.fase !== 'risposta' || !ioMuovo(1 - g.turno) || T.occupato) return;
    T.occupato = true;
    if (!invia(si ? 'accept' : 'reject')) T.occupato = false;
    disegna();
  }
  function abbandona(tipo) {
    if (!S.g || !M || M.modo !== 'gioco' || S.g.fase === 'fine') return;
    const n = { n: 1, g: 2, b: 3 }[tipo] * S.g.cubo;
    if (!confirm(`Offri l'abbandono: ${nome(1)} vince ${pt(n)} se accetta. Confermi?`)) return;
    invia('resign ' + tipo);
    C.menuAbbandono = false;
    disegna();
  }
  const comandi = {
    tira, raddoppiaR, accettaR: () => rispondiR(true), passaR: () => rispondiR(false),
    accettaAbb: () => { invia('accept'); C.abbandono = null; disegna(); }, rifiutaAbb: () => { invia('reject'); C.abbandono = null; disegna(); },
    join: () => invia('join'), sala: () => mostraSala(), riepilogoR: () => { chiudiEsame(); mostraFine(); },
    lascia: () => { if (confirm('Lasciare il match? Resta salvato su FIBS e lo potrete riprendere.')) invia('leave'); },
    smetti: () => invia('unwatch'), menuAbb: () => { C.menuAbbandono = !C.menuAbbandono; disegna(); },
    abbN: () => abbandona('n'), abbG: () => abbandona('g'), abbB: () => abbandona('b'),
    rivedi, aggiorna: () => invia('board'),
  };

  // ---------- interfaccia sotto la tavola ----------
  // l'ultima mossa dell'altro si può rivedere finché non tocca a lui di nuovo e finché non hai iniziato la tua
  function rivedibile(p) {
    const g = S.g, u = g && g.ultima;
    return !!(u && p !== null && p !== undefined && u.giocatore === p && u.passi.length && u.bPrima && !T.passi.length && !T.esame &&
      g.turno !== null && g.turno !== p && (g.fase === 'preTiro' || g.fase === 'muovi'));
  }
  function azioni() {
    const g = S.g, box = $('azioni'), pan = $('pannello');
    const b = [];
    const btn = (testo, a, cls = '', dis = false) => b.push(`<button class="${cls}" data-a="${a}"${dis ? ' disabled' : ''}>${testo}</button>`);
    let pannello = '';
    const gioco = M && M.modo === 'gioco' && g && !g.unione && g.mid === M.id;
    if (!g || !M) btn('Vai alla sala', 'sala', 'primary');
    else if (T.esame && g.fase !== 'fine') btn('◀ Torna alla partita', 'torna', 'primary');
    else if (g.fase === 'fine') {
      btn(T.esame ? '◀ Riepilogo' : 'Riepilogo', 'riepilogoR', 'ghost');
      if (gioco && C.attendeJoin && !M.finito && !M.interrotto) {
        btn('Prossima partita', 'join', 'primary');
        pannello = '<div class="riga-secondaria"><button type="button" class="ghost" data-a="lascia">Lascia il match</button></div>';
      } else btn('Torna alla sala', 'sala', 'primary');
    } else if (!inGioco()) btn('Torna alla sala', 'sala', 'primary');
    else if (gioco) {
      const occ = T.occupato;
      if (C.abbandono && C.abbandono.chi === 1) { btn('Rifiuta', 'rifiutaAbb', 'ghost'); btn(`Accetta (+${C.abbandono.punti})`, 'accettaAbb', 'primary'); }
      else if (g.fase === 'risposta' && g.turno === 1) { btn('Passa', 'passaR', 'ghost', occ); btn('Accetta', 'accettaR', 'primary', occ); }
      else if (g.fase === 'risposta') btn(`Aspetto la risposta di ${esc(nome(1))}…`, 'niente', 'ghost', true);
      else if (g.turno === 0 && g.fase === 'preTiro') {
        if (puoRaddoppiare(0)) btn(`Raddoppia a ${g.cubo * 2}`, 'raddoppiaR', 'ghost', occ);
        btn('Tira i dadi', 'tira', 'primary', occ);
      } else if (g.turno === 0 && g.fase === 'muovi' && T.legali && T.legali.lunghezza) {
        btn('Annulla', 'annulla', 'ghost', !T.passi.length || occ);
        btn('Conferma', 'conferma', 'primary', T.passi.length !== T.legali.lunghezza || occ);
      } else btn(occ ? 'Attendi FIBS…' : g.turno === 1 ? `Tocca a ${esc(nome(1))}…` : 'Attendi…', 'niente', 'ghost', true);
      // se la pagina resta indietro rispetto a FIBS, «Aggiorna» chiede la tavola com'è adesso
      const aspetto = (g.turno === 1 && g.fase !== 'risposta') || occ;
      pannello = `<div class="riga-secondaria">${rivedibile(1) ? `<button type="button" class="ghost" data-a="rivedi"${occ ? ' disabled' : ''}>↺ Rivedi la mossa di ${esc(nome(1))}</button>` : ''}${aspetto ? '<button type="button" class="ghost" data-a="aggiorna">⟳ Aggiorna la tavola</button>' : ''}<button type="button" class="ghost" data-a="menuAbb">Abbandona…</button><button type="button" class="ghost" data-a="lascia">Lascia il match</button></div>`;
      if (C.menuAbbandono) pannello += `<div class="riga-secondaria"><button type="button" class="ghost" data-a="abbN">Semplice (${g.cubo})</button><button type="button" class="ghost" data-a="abbG">Gammon (${2 * g.cubo})</button><button type="button" class="ghost" data-a="abbB">Backgammon (${3 * g.cubo})</button></div>`;
    } else {
      btn(g.turno !== null ? `Tocca a ${esc(nome(g.turno))}…` : 'Attendi…', 'niente', 'ghost', true);
      const u = g.ultima;
      pannello = `<div class="riga-secondaria">${rivedibile(u && u.giocatore) ? `<button type="button" class="ghost" data-a="rivedi"${T.occupato ? ' disabled' : ''}>↺ Rivedi la mossa di ${esc(nome(u.giocatore))}</button>` : ''}<button type="button" class="ghost" data-a="smetti">Smetti di guardare</button></div>`;
    }
    box.innerHTML = b.join('');
    pan.innerHTML = pannello;
    // 💡 solo dal vivo, quando c'è una decisione
    const decisione = g && !g.unione && dalVivo() && !T.esame && ((g.fase === 'muovi' && g.dadi) || g.fase === 'risposta' || (g.fase === 'preTiro' && g.turno !== null && puoRaddoppiare(g.turno)));
    if ($('btnSuggerimento')) { $('btnSuggerimento').disabled = !decisione || T.occupato; $('btnSuggerimento').hidden = !!M && !dalVivo() && !giudiziVisibili(); }
    $('chatPartita').hidden = !gioco && !(M && M.modo === 'guarda' && inGioco());
  }
  function sottotitolo() {
    const stato = C.stato === 'dentro' ? `${C.nome} su FIBS` : C.stato === 'spento' ? 'non collegato' : 'collegamento…';
    $('sottotitolo').textContent = (T.motorePronto ? '' : 'Carico il motore… · ') + stato + (M ? ` · ${M.modo === 'guarda' ? 'guardi ' : ''}${M.nomi[0]} – ${M.nomi[1]}` : '');
  }
  function infoTavola(b) {
    const g = S.g;
    sottotitolo();
    if (!M || !g) { $('punteggio').innerHTML = ''; $('pip').textContent = ''; return; }
    const a = M.allenamento;
    const v = T.esame && g ? g.storia[T.esame.indice] : null;
    const cubo = v && v.cuboVal ? v.cuboVal : g.cubo;
    const testa = M.lunghezza ? `Match a ${M.lunghezza}: <b>${esc(nome(0))} ${M.punteggio[0]}</b> · <b>${esc(nome(1))} ${M.punteggio[1]}</b>${M.crawford ? ' (Crawford)' : ''}`
      : `Unlimited: <b>${M.punteggio[0]}</b>-<b>${M.punteggio[1]}</b>` + (a ? ` · allenamento a ${a.lunghezza}: <b>${a.punteggio[0]}-${a.punteggio[1]}</b>${a.crawford ? ' (Crawford)' : ''}` : '');
    $('punteggio').innerHTML = testa + ` · cubo <b>${cubo}</b>`;
    if (b) $('pip').textContent = `Pip: ${nome(0)} ${R.pip(b, 0)} · ${nome(1)} ${R.pip(b, 1)}`;
  }
  function disegnaChatPartita() {
    const box = $('chatPartitaLista');
    if (!box || !M) return;
    const qui = C.chat.filter(x => x.modo !== 'grida' && (x.da === null || M.nomi.includes(x.da) || (x.a && M.nomi.includes(x.a)))).slice(-6);
    box.innerHTML = qui.map(x => `<div><span class="muted">${oraDi(x.quando)}</span> <b>${esc(x.da || 'tu')}</b>${x.a ? ` → ${esc(x.a)}` : ''}: ${esc(x.testo)}</div>`).join('');
  }

  // ---------- sala ----------
  let programmato = 0, premuto = false;
  // FIBS manda aggiornamenti di continuo: riscrivo un pezzo solo se è cambiato, e la lista dei giocatori
  // non si muove mentre il dito è premuto, altrimenti il tocco su «Invita» o «Guarda» andrebbe perso
  const metti = (el, h) => { if (el._h !== h) { el._h = h; el.innerHTML = h; } };
  function disegnaSala() { if (!programmato) programmato = requestAnimationFrame(() => { programmato = 0; disegnaSalaOra(); }); }
  function disegnaSalaOra() {
    const dentro = C.stato === 'dentro';
    $('formLogin').hidden = dentro || C.vistaRegistra;
    $('formRegistra').hidden = dentro || !C.vistaRegistra;
    $('statoLogin').hidden = !dentro;
    const occupato = C.stato === 'connessione' || (C.stato === 'login' && C.loginInviato) || !!registrazione;
    $('btnCollega').textContent = C.stato === 'connessione' && !registrazione ? 'Collegamento…' : 'Entra';
    $('btnCollega').disabled = occupato;
    $('btnRegistra').textContent = registrazione ? 'Creo l\'account…' : 'Crea l\'account';
    $('btnRegistra').disabled = occupato;
    $('avvisoSala').textContent = C.avviso || (registrazione ? 'Creo l\'account su FIBS…' : C.stato === 'login' && C.loginInviato ? 'Accesso in corso…' : '');
    if (dentro) {
      metti($('statoLogin'), `<p>Sei su FIBS come <b>${esc(C.nome)}</b> · rating <b>${fmtR(C.rating)}</b> · esperienza ${C.esperienza ?? '—'}</p>` +
        `<label class="check"><input type="checkbox" id="chkPronto"${C.pronto ? ' checked' : ''}> Pronto a giocare (gli altri possono invitarti)</label>` +
        '<button type="button" class="ghost" id="btnEsci" style="margin-top:8px">Esci da FIBS</button>');
    }
    // match in corso
    const corso = $('matchInCorso');
    if (M && inGioco()) {
      corso.hidden = false;
      metti(corso, `<p>${M.modo === 'guarda' ? `Stai guardando <b>${esc(M.nomi[0])}</b> contro ${esc(M.nomi[1])}` : `Stai giocando con <b>${esc(M.nomi[1])}</b>`} (${M.lunghezza ? `match a ${M.lunghezza}` : 'unlimited'}, ${M.punteggio.join('-')}).</p>` +
        '<button type="button" class="primary block" data-vai="tavola">Vai alla tavola</button>');
    } else if (dentro && salvato()) {
      const x = salvato(), c = C.giocatori.get(x.nomi[1]);
      corso.hidden = false;
      metti(corso, `<p>Il ${x.lunghezza ? `match a ${x.lunghezza}` : 'match unlimited'} con <b>${esc(x.nomi[1])}</b> (${x.punteggio.join('-')}) è rimasto a metà: FIBS lo tiene salvato e lo riprendete invitandovi. ${c ? '' : `${esc(x.nomi[1])} ora non è collegato.`}</p>` +
        `<button type="button" class="primary block" data-riprendi="${esc(x.nomi[1])}"${c && !c.avversario ? '' : ' disabled'}>Riprendi con ${esc(x.nomi[1])}</button>` +
        '<button type="button" class="ghost block" data-dimentica style="margin-top:8px">Non lo riprendo: toglilo da qui</button>');
    } else corso.hidden = true;
    // inviti ricevuti
    const inv = [...C.inviti.entries()];
    $('cardInviti').hidden = !dentro || !inv.length;
    metti($('listaInviti'), inv.map(([da, x]) => {
      const g = C.giocatori.get(da);
      const all = !x.lunghezza && !x.ripresa ? `<select data-allenamento="${esc(da)}"><option value="0">senza allenamento</option>${ALLENAMENTI.map(n => `<option value="${n}"${x.allenamento === n ? ' selected' : ''}>allenamento a ${n}</option>`).join('')}</select>` : '';
      return `<li><b>${esc(da)}</b> <span class="muted">${g ? fmtR(g.rating) : ''}</span> · ${x.ripresa ? 'riprendere il match salvato' : x.lunghezza ? `match a ${x.lunghezza}` : 'unlimited'} ${all}` +
        `<button type="button" class="primary" data-accetta="${esc(da)}">Accetta</button><button type="button" class="ghost" data-ignora="${esc(da)}">Ignora</button></li>`;
    }).join(''));
    // giocatori
    $('cardGiocatori').hidden = !dentro;
    if (dentro) disegnaGiocatori();
    // chat
    $('cardChat').hidden = !dentro;
    metti($('listaChat'), C.chat.slice(-30).reverse().map(x => {
      const ora_ = oraDi(x.quando);
      const modo = { grida: 'a tutti', sussurra: 'sussurra', commenta: 'commenta', messaggio: 'messaggio' }[x.modo] || '';
      return `<li><span class="muted">${ora_}</span> <b>${esc(x.da || 'tu')}</b>${x.a ? ` → ${esc(x.a)}` : ''}${modo ? ` <span class="muted">(${modo})</span>` : ''}: ${esc(x.testo)}</li>`;
    }).join('') || '<li class="muted">Nessun messaggio.</li>');
    if ($('dettagliConsole').open) disegnaConsole();
    sottotitolo();
  }
  function disegnaGiocatori() {
    if (premuto) return; // si ridisegna al rilascio
    const filtro = ($('filtroGiocatori').value || '').trim().toLowerCase();
    const soloPronti = $('soloPronti').checked;
    const ordine = $('ordineGiocatori').value;
    const sv = salvato();
    let lista = [...C.giocatori.values()].filter(x => x.nome !== C.nome && (!filtro || x.nome.toLowerCase().includes(filtro)) && (!soloPronti || (x.pronto && !x.avversario && !x.via)));
    lista.sort(ordine === 'nome' ? (a, b) => a.nome.localeCompare(b.nome) : ordine === 'esperienza' ? (a, b) => b.esperienza - a.esperienza : (a, b) => b.rating - a.rating);
    const tot = lista.length;
    lista = lista.slice(0, 200);
    $('contaGiocatori').textContent = `${C.giocatori.size} collegati${tot !== C.giocatori.size ? `, ${tot} mostrati` : ''}`;
    metti($('listaGiocatori'), lista.map(x => {
      const stato = x.avversario ? `gioca con ${esc(x.avversario)}` : x.via ? 'via' : x.pronto ? '<span class="pronto">pronto</span>' : '';
      const az = x.avversario ? `<button type="button" class="ghost" data-guarda="${esc(x.nome)}">Guarda</button>`
        : sv && sv.nomi[1] === x.nome ? `<button type="button" class="primary" data-riprendi="${esc(x.nome)}">Riprendi</button>`
        : x.pronto && !x.via ? `<button type="button" class="ghost" data-invita="${esc(x.nome)}">Invita</button>` : '';
      return `<tr><td><b>${esc(x.nome)}</b>${x.client && /tutor/i.test(x.client) ? ' <span class="muted">·T</span>' : ''}</td><td class="num">${fmtR(x.rating)}</td><td class="num muted">${x.esperienza}</td><td>${stato}</td><td class="num">${az}</td></tr>`;
    }).join('') || '<tr><td colspan="5" class="muted">Nessun giocatore.</td></tr>');
  }
  function disegnaConsole() {
    const el = $('console');
    el.textContent = C.righe.slice(-200).join('\n');
    el.scrollTop = el.scrollHeight;
  }
  function mostraSala() {
    if (T.esame) chiudiEsame();
    if ($('dlgFine').open) $('dlgFine').close('');
    document.body.classList.add('in-sala');
    $('btnVista').textContent = 'Tavola';
    disegnaSala();
    window.scrollTo({ top: 0 });
  }
  function mostraTavola() {
    document.body.classList.remove('in-sala');
    $('btnVista').textContent = 'Sala';
    disegna(); disegnaTutor(); disegnaChatPartita();
  }

  // ---------- inviti ----------
  const scelta = { a: null, lunghezza: 5, allenamento: 0 };
  function apriInvito(nome_) {
    scelta.a = nome_;
    disegnaInvito();
    $('dlgInvito').returnValue = '';
    $('dlgInvito').showModal();
  }
  function disegnaInvito() {
    const g = C.giocatori.get(scelta.a);
    $('invitoTitolo').textContent = `Invita ${scelta.a}` + (g ? ` (${fmtR(g.rating)})` : '');
    $('invitoLunghezza').innerHTML = LUNGHEZZE.map(n => `<button type="button" data-n="${n}" class="${scelta.lunghezza === n ? 'on' : ''}">${n}</button>`).join('') +
      `<button type="button" data-n="0" class="${scelta.lunghezza === 0 ? 'on' : ''}">Unlimited</button>`;
    $('invitoAllenamento').hidden = scelta.lunghezza !== 0;
    $('invitoAllenamentoScelta').innerHTML = [0, ...ALLENAMENTI].map(n => `<button type="button" data-n="${n}" class="${scelta.allenamento === n ? 'on' : ''}">${n || 'No'}</button>`).join('');
    $('invitoNota').textContent = scelta.lunghezza
      ? `Match a ${scelta.lunghezza}: vale per il rating. Il tutor resta spento durante il match; a match finito vedi l'analisi di entrambi.`
      : scelta.allenamento
        ? `Unlimited (non vale per il rating) con allenamento a ${scelta.allenamento}: il Tutor tiene un punteggio virtuale con la regola Crawford e valuta cubo e mosse a quel punteggio; tutor dal vivo attivo.`
        : 'Unlimited: non vale per il rating, tutor dal vivo attivo.';
  }
  function riprendi(e) {
    const r = e.target.closest('[data-riprendi]');
    if (!r || r.disabled) return;
    C.allenamentoProssimo = null;
    if (invia('invite ' + r.dataset.riprendi)) C.avviso = `Inviti ${r.dataset.riprendi} a riprendere il match salvato…`;
    disegnaSala();
  }
  function mandaInvito() {
    if (!scelta.a) return;
    C.allenamentoProssimo = scelta.lunghezza ? null : { avversario: scelta.a, n: scelta.allenamento };
    invia(`invite ${scelta.a} ${scelta.lunghezza || 'unlimited'}`);
  }

  // ---------- avvio ----------
  function avvio() {
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* niente */ }
    if (S.g && S.g.unione) S.g = null;
    M = null;
    aggiornaMatch();
    if ($('proxyUrl')) $('proxyUrl').value = imp.proxy;
    if ($('loginNome') && imp.nome) $('loginNome').value = imp.nome;
    // il match lasciato a metà (per riprenderlo su FIBS) e la partita salvata qui
    if (S.fibsId) {
      Archivio.leggi(S.fibsId).then(x => {
        if (!x || x.finito || M) return;
        C.Mripresa = x;
        if (S.g && S.g.mid === x.id) mettiPartita(x, S.g);
      }).catch(() => {});
    }
    disegnaTutor();
    mostraSala();
    messaggio('');
  }

  // ---------- eventi della pagina ----------
  function collegaPagina() {
    on('formLogin', 'submit', entra);
    on('formRegistra', 'submit', registra);
    on('btnNuovoAccount', 'click', () => { C.vistaRegistra = true; C.avviso = ''; disegnaSala(); const n = $('loginNome').value.trim(); if (n && !$('regNome').value) $('regNome').value = n; $('regNome').focus(); });
    on('btnHoAccount', 'click', () => { C.vistaRegistra = false; C.avviso = ''; disegnaSala(); });
    on('statoLogin', 'change', e => { if (e.target.id === 'chkPronto') invia('toggle ready'); });
    on('statoLogin', 'click', e => { if (e.target.id === 'btnEsci') esci(); });
    on('btnVista', 'click', () => (document.body.classList.contains('in-sala') ? mostraTavola() : mostraSala()));
    on('matchInCorso', 'click', e => {
      if (e.target.closest('[data-vai]')) mostraTavola();
      if (e.target.closest('[data-dimentica]')) { C.Mripresa = null; S.fibsId = null; salva(); disegnaSala(); }
      riprendi(e);
    });
    on('listaInviti', 'click', e => {
      const a = e.target.closest('[data-accetta]'), x = e.target.closest('[data-ignora]');
      if (a) {
        const da = a.dataset.accetta, inv = C.inviti.get(da);
        C.allenamentoProssimo = inv && !inv.lunghezza && !inv.ripresa ? { avversario: da, n: inv.allenamento || 0 } : null;
        invia('join ' + da);
      }
      if (x) { C.inviti.delete(x.dataset.ignora); disegnaSala(); }
    });
    on('listaInviti', 'change', e => { const s = e.target.closest('[data-allenamento]'); if (s) { const inv = C.inviti.get(s.dataset.allenamento); if (inv) inv.allenamento = +s.value; } });
    on('listaGiocatori', 'pointerdown', () => { premuto = true; });
    document.addEventListener('pointerup', () => { if (premuto) setTimeout(() => { premuto = false; disegnaSala(); }, 0); });
    document.addEventListener('pointercancel', () => { premuto = false; });
    on('listaGiocatori', 'click', e => {
      const i = e.target.closest('[data-invita]'), w = e.target.closest('[data-guarda]');
      if (i) apriInvito(i.dataset.invita);
      riprendi(e);
      if (w) { if (M && M.modo === 'gioco' && inGioco()) { alert('Non puoi guardare mentre giochi.'); return; } invia('watch ' + w.dataset.guarda); }
    });
    for (const id of ['filtroGiocatori', 'soloPronti', 'ordineGiocatori']) { on(id, 'input', disegnaSala); on(id, 'change', disegnaSala); }
    on('invitoLunghezza', 'click', e => { const b = e.target.closest('[data-n]'); if (b) { scelta.lunghezza = +b.dataset.n; disegnaInvito(); } });
    on('invitoAllenamentoScelta', 'click', e => { const b = e.target.closest('[data-n]'); if (b) { scelta.allenamento = +b.dataset.n; disegnaInvito(); } });
    on('dlgInvito', 'close', () => { if ($('dlgInvito').returnValue === 'invita') mandaInvito(); });
    on('formChat', 'submit', e => {
      e.preventDefault();
      const a = $('chatA').value.trim(), t = $('chatTesto').value.trim();
      if (!t) return;
      // i tuoi messaggi li rimanda FIBS (CLIP 16-19): non li aggiungo qui, se no compaiono due volte
      invia(a ? `tell ${a} ${t}` : `shout ${t}`);
      $('chatTesto').value = '';
    });
    on('formChatPartita', 'submit', e => {
      e.preventDefault();
      const t = $('chatPartitaTesto').value.trim();
      if (!t || !M) return;
      invia(M.modo === 'gioco' ? `say ${t}` : `kibitz ${t}`);
      $('chatPartitaTesto').value = '';
    });
    on('formComando', 'submit', e => { e.preventDefault(); const c = $('comando').value.trim(); if (c) { invia(c); $('comando').value = ''; } });
    on('dettagliConsole', 'toggle', () => { if ($('dettagliConsole').open) disegnaConsole(); });
    on('btnArchivio', 'click', apriArchivio);
    // sotto la tavola: lascia, abbandona, smetti di guardare (app.js ascolta solo #azioni)
    on('pannello', 'click', e => { const a = e.target.closest('button[data-a]'); if (a && comandi[a.dataset.a]) comandi[a.dataset.a](); });
    const sparisce = () => { if (M && !M.finito && document.visibilityState === 'hidden') archivia(); };
    document.addEventListener('visibilitychange', sparisce);
    window.addEventListener('pagehide', () => { if (M && !M.finito) archivia(); });
    on('archivioLista', 'click', e => { const li = e.target.closest('li[data-id]'); if (li) apriDalArchivio(li.dataset.id); });
    window.addEventListener('beforeunload', e => { if (M && M.modo === 'gioco' && inGioco()) { e.preventDefault(); e.returnValue = ''; } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', collegaPagina); else collegaPagina();

  return {
    avvio, nome, ioMuovo, dalVivo, giudiziVisibili, tutorVuoto, conferma, suggerimento, comandi, azioni, info: infoTavola, mostraFine, clicRiepilogo, avanti,
    riarchivia: () => { if (M) archivia(M); },
    // per le prove
    _stato: () => ({ C, M, inAttesa }),
  };
})();
