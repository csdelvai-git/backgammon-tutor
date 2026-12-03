// Protocollo di FIBS (fibs.com) in modalità client, CLIP: righe, messaggi e tavola.
// Funziona sia nel browser (window.Clip) sia in Node (module.exports), come regole.js.
// Riferimento: «FIBS Client Protocol Detailed Specification» (www.fibs.com/fibs_interface.html).
//
// Tavola: FIBS numera i punti da 1 a 24 in assoluto; qui si converte nella posizione di Regole
// dal punto di vista del primo nome della riga "board:" (tu, o il giocatore che stai guardando) = giocatore 0.
(function (root) {
  'use strict';

  // ---------- righe ----------
  // FIBS termina le righe con \r\n; il prompt "login: " arriva senza a capo. Le sequenze telnet
  // (IAC = carattere 255 + due byte) e i campanelli (7) si tolgono. Dal proxy i byte arrivano come caratteri.
  function Righe() {
    let buf = '';
    return function (pezzo) {
      buf += pezzo;
      buf = buf.replace(/\xff[\xfb-\xfe][\s\S]/g, '').replace(/\x07/g, '');
      const parti = buf.split('\n');
      buf = parti.pop();
      // prompt senza a capo: login, e quelli della modalità telnet usati per creare un account (login come guest)
      let prompt = null;
      if (/^\s*login: ?$/.test(buf)) prompt = 'login';
      else if (buf === '> ') prompt = 'comando';
      else if (/^\*\* The two passwords were not identical\..*Password: ?$/.test(buf)) prompt = 'diverse';
      else if (/Please give your password: ?$/.test(buf)) prompt = 'password';
      else if (/Please retype your password: ?$/.test(buf)) prompt = 'ripeti';
      if (prompt) buf = '';
      const righe = [];
      for (const p of parti) for (const r of separaAppese(p.replace(/\r$/, ''))) righe.push(r);
      return { righe, prompt };
    };
  }

  // A volte un messaggio asincrono si attacca senza a capo alla fine di una riga "board:" o di
  // "… The cube shows n." (vedi «A Spanner In The Works»): le separo.
  function separaAppese(riga) {
    if (riga.startsWith('board:')) {
      const f = riga.split(':');
      if (f.length >= 53) {
        const resto = f.slice(52).join(':');
        const m = resto.match(/^(-?\d)(\d+ .*)$/);
        if (m && !/^-?\d+\s*$/.test(resto)) return [f.slice(0, 52).join(':') + ':' + m[1], ...separaAppese(m[2])];
      }
      return [riga];
    }
    const m = riga.match(/^(.* The cube shows \d+\.)\s*(\d+ .*)$/);
    if (m) return [m[1], ...separaAppese(m[2])];
    return [riga];
  }

  // ---------- tavola ----------
  function tavola(riga) {
    const f = riga.trim().split(':');
    if (f[0] !== 'board' || f.length < 53) return null;
    const n = i => parseInt(f[i], 10);
    const t = {
      giocatore: f[1], avversario: f[2], lunghezza: n(3), punti: [n(4), n(5)],
      caselle: f.slice(6, 32).map(x => parseInt(x, 10)),
      turno: n(32), dadi: [[n(33), n(34)], [n(35), n(36)]], cubo: n(37), puoRaddoppiare: [n(38) === 1, n(39) === 1],
      raddoppiato: n(40) === 1, colore: n(41), direzione: n(42), casa: n(43), barra: n(44),
      fuori: [n(45), n(46)], sullaBarra: [n(47), n(48)], muovibili: n(49), crawfordFatto: n(51), rilanci: n(52),
    };
    if (t.caselle.some(isNaN) || ![1, -1].includes(t.colore) || ![1, -1].includes(t.direzione)) return null;
    return t;
  }
  // direzione del giocatore p (0 = primo nome della tavola): -1 = va dal 24 verso l'1
  const direzioneDi = (t, p) => (p === 0 ? t.direzione : -t.direzione);
  // punto assoluto di FIBS (1..24) ↔ punto dal lato del giocatore p (1 = casa); l'operazione è la stessa nei due sensi
  const puntoDi = (t, p, x) => (direzioneDi(t, p) === -1 ? x : 25 - x);
  // Posizione di Regole ([lato0, lato1]) con il giocatore 0 = primo nome della riga.
  function posizione(t) {
    const b = [new Array(25).fill(0), new Array(25).fill(0)];
    for (let i = 1; i <= 24; i++) {
      const v = t.caselle[i];
      if (!v) continue;
      const p = Math.sign(v) === t.colore ? 0 : 1;
      b[p][puntoDi(t, p, i) - 1] += Math.abs(v);
    }
    b[0][24] = t.sullaBarra[0]; b[1][24] = t.sullaBarra[1];
    return b;
  }
  // Di chi è il turno: 0, 1, oppure null a partita finita.
  const turnoDi = t => (t.turno === 0 ? null : t.turno === t.colore ? 0 : 1);
  // Dadi del giocatore di turno (null se non ha ancora tirato).
  function dadiDi(t) {
    const p = turnoDi(t);
    if (p === null) return null;
    const d = t.dadi[p];
    return d[0] > 0 && d[1] > 0 ? [d[0], d[1]] : null;
  }
  // Chi ha il cubo: -1 al centro, 0 o 1; null se dalla tavola non si capisce (il chiamante tiene il valore che sa).
  function proprietarioCubo(t) {
    if (t.cubo <= 1) return -1;
    const [a, b] = t.puoRaddoppiare;
    return a && !b ? 0 : b && !a ? 1 : null;
  }
  // Partita Crawford: nel match, uno dei due a un punto dal traguardo, cubo fermo e nessuno può raddoppiare.
  function crawford(t) {
    const L = t.lunghezza;
    if (!L || L >= 9999 || t.cubo !== 1) return false;
    return (t.punti[0] === L - 1 || t.punti[1] === L - 1) && t.punti[0] < L && t.punti[1] < L && !t.puoRaddoppiare[0] && !t.puoRaddoppiare[1];
  }

  // ---------- mosse ----------
  // Comando per FIBS dai passi del giocatore 0 ({ da, a }, 25 = barra, 0 = fuori): "move 8-5 6-5".
  function comandoMossa(t, passi) {
    const pt = x => (x === 25 ? 'bar' : x === 0 ? 'off' : String(puntoDi(t, 0, x)));
    return 'move ' + passi.map(s => `${pt(s.da)}-${pt(s.a)}`).join(' ');
  }
  // Passi scritti da FIBS ("8-5 6-5", "bar-22", "6-off", "Bearing off: 3 o 1 o") per il giocatore p, nel suo lato.
  function passiDaTesto(t, p, testo) {
    const val = s => (s === 'bar' ? 25 : s === 'off' || s === 'home' || s === 'o' ? 0 : puntoDi(t, p, parseInt(s, 10)));
    const out = [];
    const re = /\b(\d+|bar|off|home)\s*-\s*(\d+|bar|off|home)\b|\b(\d+) o\b/g;
    let m;
    while ((m = re.exec(testo))) out.push(m[3] ? { da: val(m[3]), a: 0 } : { da: val(m[1]), a: val(m[2]) });
    return out;
  }

  // ---------- messaggi ----------
  const N = '([A-Za-z0-9_]+)'; // nome utente FIBS
  const PUNTI = '(\\d+) ?points?';
  const nulloSeTrattino = s => (s === '-' || s === undefined ? null : s);
  // Messaggi di gioco e di servizio (testo libero, non numerato): [espressione, costruttore dell'evento].
  const MESSAGGI = [
    // inviti e inizio match
    [`^${N} wants to play a (\\d+) point match with you\\.`, m => ({ tipo: 'invito', da: m[1], lunghezza: +m[2] })],
    [`^${N} wants to play an unlimited match with you\\.`, m => ({ tipo: 'invito', da: m[1], lunghezza: 0 })],
    [`^${N} wants to resume a saved match with you\\.`, m => ({ tipo: 'invito', da: m[1], ripresa: true })],
    [`^Type 'join ${N}' to accept\\.`, () => ({ tipo: 'ignora' })],
    [`^\\*\\* You invited ${N} to a (\\d+) point match\\.`, m => ({ tipo: 'invitoFatto', a: m[1], lunghezza: +m[2] })],
    [`^\\*\\* You invited ${N} to an unlimited match\\.`, m => ({ tipo: 'invitoFatto', a: m[1], lunghezza: 0 })],
    [`^\\*\\* You invited ${N} to resume a saved match\\.`, m => ({ tipo: 'invitoFatto', a: m[1], ripresa: true })],
    [`^(?:\\*\\* )?Player ${N} has joined you for a (\\d+) point match\\.`, m => ({ tipo: 'inizioMatch', avversario: m[1], lunghezza: +m[2] })],
    [`^(?:\\*\\* )?Player ${N} has joined you for an unlimited match\\.`, m => ({ tipo: 'inizioMatch', avversario: m[1], lunghezza: 0 })],
    [`^(?:\\*\\* )?You are now playing a (\\d+) point match with ${N}`, m => ({ tipo: 'inizioMatch', avversario: m[2], lunghezza: +m[1] })],
    [`^(?:\\*\\* )?You are now playing an unlimited match with ${N}`, m => ({ tipo: 'inizioMatch', avversario: m[1], lunghezza: 0 })],
    [`^${N} has joined you\\. Your running match was loaded\\.`, m => ({ tipo: 'ripresaMatch', avversario: m[1] })],
    [`^You are now playing with ${N}\\. Your running match was loaded\\.`, m => ({ tipo: 'ripresaMatch', avversario: m[1] })],
    [`^match length: (\\d+)`, m => ({ tipo: 'sinossi', lunghezza: +m[1] })],
    [`^unlimited matchlength`, () => ({ tipo: 'sinossi', lunghezza: 0 })],
    [`^points for ${N}: (\\d+)`, m => ({ tipo: 'sinossi', nome: m[1], punti: +m[2] })],
    [`^turn: ${N}\\.`, () => ({ tipo: 'ignora' })],
    // partite di altri (quando guardi, o con «toggle report»)
    [`^${N} and ${N} start a (\\d+) point match\\.`, m => ({ tipo: 'inizioMatchAltri', nomi: [m[1], m[2]], lunghezza: +m[3] })],
    [`^${N} and ${N} start an unlimited match\\.`, m => ({ tipo: 'inizioMatchAltri', nomi: [m[1], m[2]], lunghezza: 0 })],
    [`^${N} and ${N} are resuming their (\\d+)-point match\\.`, m => ({ tipo: 'inizioMatchAltri', nomi: [m[1], m[2]], lunghezza: +m[3], ripresa: true })],
    [`^${N} and ${N} are resuming their unlimited match\\.`, m => ({ tipo: 'inizioMatchAltri', nomi: [m[1], m[2]], lunghezza: 0, ripresa: true })],
    [`^${N} wins a (\\d+) point match against ${N}`, m => ({ tipo: 'rapporto', vincitore: m[1], perdente: m[3], lunghezza: +m[2] })],
    // partita
    [`^Starting a new game with ${N}\\.`, m => ({ tipo: 'nuovaPartita', con: m[1] })],
    [`^${N} rolled (\\d), ${N} rolled (\\d)`, m => ({ tipo: 'apertura', tiri: [[m[1], +m[2]], [m[3], +m[4]]] })],
    [`^It's your turn to move\\.`, () => ({ tipo: 'ignora' })],
    [`^${N} makes the first move\\.`, () => ({ tipo: 'ignora' })],
    [`^The number on the doubling cube is now (\\d+)`, m => ({ tipo: 'cuboApertura', cubo: +m[1] })],
    [`^It's your turn\\. Please roll or double`, () => ({ tipo: 'tiraORaddoppia' })],
    [`^You roll (\\d) and (\\d)`, m => ({ tipo: 'tiro', chi: 'You', dadi: [+m[1], +m[2]] })],
    [`^${N} rolls (\\d) and (\\d)`, m => ({ tipo: 'tiro', chi: m[1], dadi: [+m[2], +m[3]] })],
    [`^Please move (\\d) pieces?`, m => ({ tipo: 'muovi', n: +m[1] })],
    [`^You can't move\\.`, () => ({ tipo: 'nonPuoMuovere', chi: 'You' })],
    [`^${N} can't move\\.`, m => ({ tipo: 'nonPuoMuovere', chi: m[1] })],
    [`^${N} moves (.*)$`, m => ({ tipo: 'mossa', chi: m[1], testo: m[2] })],
    [`^The only possible move is (.*)$`, m => ({ tipo: 'mossaForzata', testo: m[1] })],
    [`^Bear(?:ing)? off: (.*)$`, m => ({ tipo: 'uscitaAutomatica', testo: m[1] })],
    // cubo
    [`^You double\\. Please wait for ${N} to accept`, m => ({ tipo: 'raddoppio', chi: 'You', a: m[1] })],
    [`^${N} doubles\\.`, m => ({ tipo: 'raddoppio', chi: m[1] })],
    [`^You accept the double\\. The cube shows (\\d+)`, m => ({ tipo: 'accetta', chi: 'You', cubo: +m[1] })],
    [`^${N} accepts the double\\.(?: The cube shows (\\d+))?`, m => ({ tipo: 'accetta', chi: m[1], cubo: m[2] ? +m[2] : null })],
    [`^You accept the redouble\\. The cube shows (\\d+)`, m => ({ tipo: 'accetta', chi: 'You', cubo: +m[1] })],
    [`^${N} accepts the redouble\\.(?: The cube shows (\\d+))?`, m => ({ tipo: 'accetta', chi: m[1], cubo: m[2] ? +m[2] : null })],
    [`^${N} redoubles(?: to (\\d+))?`, m => ({ tipo: 'rilancio', chi: m[1], cubo: m[2] ? +m[2] : null })],
    [`^You accept the double to (\\d+) and redouble`, m => ({ tipo: 'rilancio', chi: 'You', cubo: +m[1] * 2 })],
    // abbandono (resign)
    [`^${N} wants to resign\\. You will win ${PUNTI}`, m => ({ tipo: 'abbandonoOfferto', chi: m[1], punti: +m[2] })],
    [`^You want to resign\\. ${N} will win ${PUNTI}`, m => ({ tipo: 'abbandonoOfferto', chi: 'You', punti: +m[2] })],
    [`^${N} wants to resign\\. ${N} will win ${PUNTI}`, m => ({ tipo: 'abbandonoOfferto', chi: m[1], punti: +m[3] })],
    [`^You reject\\. The game continues\\.`, () => ({ tipo: 'abbandonoRifiutato', chi: 'You' })],
    [`^${N} rejects\\. The game continues\\.`, m => ({ tipo: 'abbandonoRifiutato', chi: m[1] })],
    // fine partita
    [`^You win the game and get ${PUNTI}`, m => ({ tipo: 'finePartita', vincitore: 'You', punti: +m[1], modo: 'uscita' })],
    [`^${N} wins the game and gets ${PUNTI}`, m => ({ tipo: 'finePartita', vincitore: m[1], punti: +m[2], modo: 'uscita' })],
    [`^${N} gives up\\. You win ${PUNTI}`, m => ({ tipo: 'finePartita', vincitore: 'You', perdente: m[1], punti: +m[2], modo: 'passa' })],
    [`^You give up\\. ${N} wins ${PUNTI}`, m => ({ tipo: 'finePartita', vincitore: m[1], perdente: 'You', punti: +m[2], modo: 'passa' })],
    [`^${N} gives up\\. ${N} wins ${PUNTI}`, m => ({ tipo: 'finePartita', vincitore: m[2], perdente: m[1], punti: +m[3], modo: 'passa' })],
    [`^You accept and win ${PUNTI}`, m => ({ tipo: 'finePartita', vincitore: 'You', punti: +m[1], modo: 'abbandono' })],
    [`^${N} accepts and wins ${PUNTI}`, m => ({ tipo: 'finePartita', vincitore: m[1], punti: +m[2], modo: 'abbandono' })],
    [`^score in (\\d+) point match: ${N}-(\\d+) ${N}-(\\d+)`, m => ({ tipo: 'punteggio', lunghezza: +m[1], punti: { [m[2]]: +m[3], [m[4]]: +m[5] } })],
    [`^score in unlimited match: ${N}-(\\d+) ${N}-(\\d+)`, m => ({ tipo: 'punteggio', lunghezza: 0, punti: { [m[1]]: +m[2], [m[3]]: +m[4] } })],
    [`^Type 'join' if you want to play the next game`, () => ({ tipo: 'prossimaPartita' })],
    [`^\\*\\* Please wait for ${N} to join too\\.`, m => ({ tipo: 'attesaJoin', chi: m[1] })],
    [`^You win the (\\d+) point match (\\d+)-(\\d+)`, m => ({ tipo: 'fineMatch', vincitore: 'You', lunghezza: +m[1], risultato: [+m[2], +m[3]] })],
    [`^${N} wins the (\\d+) point match (\\d+)-(\\d+)`, m => ({ tipo: 'fineMatch', vincitore: m[1], lunghezza: +m[2], risultato: [+m[3], +m[4]] })],
    // interruzioni (il match resta salvato su FIBS)
    [`^\\*\\* You terminated the game\\. The game was saved\\.`, () => ({ tipo: 'interrotto', chi: 'You' })],
    [`^\\*\\* Player ${N} has left the game\\. The game was saved\\.`, m => ({ tipo: 'interrotto', chi: m[1] })],
    [`^${N} (?:logs out|drops connection)\\. The game was saved\\.`, m => ({ tipo: 'interrotto', chi: m[1] })],
    [`^Connection with ${N} timed out\\. The game was saved\\.`, m => ({ tipo: 'interrotto', chi: m[1] })],
    [`^Your game with ${N} was saved\\.`, m => ({ tipo: 'interrotto', chi: 'You', con: m[1] })],
    // guardare
    [`^You're now watching ${N}\\.`, m => ({ tipo: 'guardi', nome: m[1] })],
    [`^(?:\\*\\* )?You stop watching ${N}\\.`, m => ({ tipo: 'smettiDiGuardare', nome: m[1] })],
    [`^${N} (?:logs out|drops connection)\\.\\. You're not watching anymore\\.`, m => ({ tipo: 'smettiDiGuardare', nome: m[1] })],
    [`^Connection with ${N} timed out\\.\\. You're not watching anymore\\.`, m => ({ tipo: 'smettiDiGuardare', nome: m[1] })],
    [`^${N} bans you from watching\\.`, m => ({ tipo: 'smettiDiGuardare', nome: m[1] })],
    [`^${N} is not doing anything interesting\\.`, m => ({ tipo: 'nienteDaGuardare', nome: m[1] })],
    // stato
    [`^\\*\\* You're now ready to invite or join someone\\.`, () => ({ tipo: 'pronto', valore: true })],
    [`^\\*\\* You're now refusing to play with someone\\.`, () => ({ tipo: 'pronto', valore: false })],
    [`^\\*\\* Warning: You are already logged in\\.`, () => ({ tipo: 'avviso', testo: 'Risulti già collegato da un altro dispositivo.' })],
    [`^Connection timed out\\.`, () => ({ tipo: 'avviso', testo: 'FIBS ha chiuso la connessione per inattività.' })],
    // creare un account (login come guest, poi «name …» e la password due volte)
    [`^\\*\\* Please use another name\\. '(.*)' is already used by someone else\\.`, m => ({ tipo: 'nomeUsato', nome: m[1] })],
    [`^\\*\\* Your name may only contain letters and the underscore character`, () => ({ tipo: 'nomeNonValido' })],
    [`^\\*\\* No password given\\.`, () => ({ tipo: 'passwordCorta' })],
    [`^Minimal password length is (\\d+) characters\\.`, () => ({ tipo: 'passwordCorta' })],
    [`^You are registered\\.`, () => ({ tipo: 'registrato' })],
    [`^\\*\\* (.*)$`, m => ({ tipo: 'errore', testo: m[1].trim() })],
  ].map(([re, f]) => [new RegExp(re), f]);

  // Analizzatore con stato (il messaggio del giorno è un blocco tra le righe "3" e "4").
  function Analizzatore() {
    let motd = false;
    return function (rigaGrezza) {
      const riga = rigaGrezza.replace(/\s+$/, '');
      if (motd) {
        if (riga === '4') { motd = false; return { tipo: 'motdFine' }; }
        return { tipo: 'motd', testo: riga };
      }
      if (riga === '') return { tipo: 'vuota' };
      if (riga.startsWith('board:')) { const t = tavola(riga); return t ? { tipo: 'tavola', tavola: t, riga } : { tipo: 'testo', testo: riga }; }
      const c = riga.match(/^(\d{1,2})(?: (.*))?$/);
      if (c) {
        const ev = clip(+c[1], c[2] || '');
        if (ev) { if (ev.tipo === 'motdInizio') motd = true; return ev; }
      }
      for (const [re, f] of MESSAGGI) { const m = riga.match(re); if (m) return { ...f(m), testo: riga }; }
      return { tipo: 'testo', testo: riga };
    };
  }

  // Messaggi CLIP numerati.
  function clip(codice, resto) {
    const f = resto.split(/\s+/);
    const testoDopo = k => resto.replace(new RegExp(`^(?:\\S+\\s+){${k}}`), '');
    switch (codice) {
      case 1: return f.length >= 1 && f[0] ? { tipo: 'benvenuto', nome: f[0], ultimoLogin: +f[1] || null, ultimoHost: f[2] || null } : null;
      case 2: {
        if (f.length < 20) return null;
        const b = i => f[i] === '1';
        return { tipo: 'infoPropria', nome: f[0], allowpip: b(1), autoboard: b(2), autodouble: b(3), automove: b(4), away: b(5), bell: b(6), crawford: b(7), double: b(8),
          esperienza: +f[9], greedy: b(10), moreboards: b(11), moves: b(12), notify: b(13), rating: +f[14], ratings: b(15), ready: b(16), redoubles: f[17], report: b(18), silent: b(19), timezone: f[20] || '' };
      }
      case 3: return resto ? null : { tipo: 'motdInizio' };
      case 4: return resto ? null : { tipo: 'motdFine' };
      case 5: {
        if (f.length < 12) return null;
        return { tipo: 'chi', nome: f[0], avversario: nulloSeTrattino(f[1]), guarda: nulloSeTrattino(f[2]), pronto: f[3] === '1', via: f[4] === '1',
          rating: +f[5], esperienza: +f[6], inattivo: +f[7], login: +f[8], host: f[9], client: nulloSeTrattino(f[10]), email: nulloSeTrattino(f[11]) };
      }
      case 6: return resto ? null : { tipo: 'chiFine' };
      case 7: return f[0] ? { tipo: 'entra', nome: f[0], testo: testoDopo(1) } : null;
      case 8: return f[0] ? { tipo: 'esce', nome: f[0], testo: testoDopo(1) } : null;
      case 9: return f.length >= 2 ? { tipo: 'messaggio', da: f[0], ora: +f[1], testo: testoDopo(2) } : null;
      case 10: return f[0] ? { tipo: 'consegnato', nome: f[0] } : null;
      case 11: return f[0] ? { tipo: 'salvato', nome: f[0] } : null;
      case 12: return f[0] ? { tipo: 'chat', modo: 'dice', da: f[0], testo: testoDopo(1) } : null;
      case 13: return f[0] ? { tipo: 'chat', modo: 'grida', da: f[0], testo: testoDopo(1) } : null;
      case 14: return f[0] ? { tipo: 'chat', modo: 'sussurra', da: f[0], testo: testoDopo(1) } : null;
      case 15: return f[0] ? { tipo: 'chat', modo: 'commenta', da: f[0], testo: testoDopo(1) } : null;
      case 16: return f[0] ? { tipo: 'chat', modo: 'dice', da: null, a: f[0], testo: testoDopo(1) } : null;
      case 17: return { tipo: 'chat', modo: 'grida', da: null, testo: resto };
      case 18: return { tipo: 'chat', modo: 'sussurra', da: null, testo: resto };
      case 19: return { tipo: 'chat', modo: 'commenta', da: null, testo: resto };
      default: return null;
    }
  }

  // Riga di login della modalità client. Il nome del client: al massimo 20 caratteri, senza spazi.
  const CLIENT = 'BackgammonTutor';
  const login = (nome, password) => `login ${CLIENT} 1008 ${nome} ${password}`;

  const api = { Righe, separaAppese, Analizzatore, tavola, posizione, turnoDi, dadiDi, proprietarioCubo, crawford, puntoDi, direzioneDi, comandoMossa, passiDaTesto, login, CLIENT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Clip = api;
})(typeof self !== 'undefined' ? self : this);
