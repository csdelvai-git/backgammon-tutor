// Finto server FIBS, per provare il client senza collegarsi a fibs.com.
// Parla il protocollo come lo descrive la «FIBS Client Protocol Detailed Specification»
// (login CLIP, messaggi numerati, righe "board:", messaggi di gioco) e fa giocare dei bot che
// scelgono a caso tra le mosse legali di Regole.
//
//   node test/finto-fibs.js [porta]          (di base 4321 su 127.0.0.1)
//   RITMO=0 node test/finto-fibs.js          senza pause
//   COLORE=-1 DIREZIONE=1 node test/…         tu sei X e muovi dall'1 al 24 (prova la conversione)
//   POSIZIONE=chiusa node test/…              ogni partita parte con te sulla barra contro un home board chiuso
//   POSIZIONE=chiusabot node test/…           … o con il bot sulla barra contro il tuo (per provare i tiri senza mosse)
//
// Utenti finti: bot_amico (accetta gli inviti), giocatore_z (ti invita), giocatore_x e giocatore_y
// (giocano tra loro: «watch giocatore_x»). Qualunque nome e password valgono, tranne la password «sbagliata».
// Login come «guest» per creare un account («name …», la password due volte), con i messaggi della
// specifica; gli account creati valgono finché il server resta acceso, e solo con la loro password.
'use strict';
const net = require('node:net');
const R = require('../js/regole.js');
const Clip = require('../js/clip.js');

const RITMO = process.env.RITMO === undefined ? 1 : +process.env.RITMO;
const COLORE = +(process.env.COLORE || 1);
const DIREZIONE = +(process.env.DIREZIONE || -1);
const dado = () => 1 + Math.floor(Math.random() * 6);
function partenza() {
  const chi = { chiusa: 0, chiusabot: 1 }[process.env.POSIZIONE];
  if (chi === undefined) return R.iniziale();
  const b = [new Array(25).fill(0), new Array(25).fill(0)], altro = 1 - chi;
  b[chi][24] = 1; b[chi][5] = 5; b[chi][7] = 3; b[chi][12] = 6;      // una pedina sulla barra
  for (let i = 0; i < 6; i++) b[altro][i] = 2; b[altro][12] = 3;      // home board chiuso
  return b;
}
const ora = () => Math.floor(Date.now() / 1000);

// Riga "board:" dal punto di vista del primo nome (giocatore 0), con la posizione b di Regole.
function rigaTavola({ nomi, lunghezza, punti, b, turno, dadi, cubo, puoRaddoppiare, colore, direzione, muovibili = 0 }) {
  const casella = new Array(26).fill(0);
  const t = { colore, direzione };
  for (const p of [0, 1]) {
    const segno = p === 0 ? colore : -colore;
    for (let P = 1; P <= 24; P++) if (b[p][P - 1]) casella[Clip.puntoDi(t, p, P)] = segno * b[p][P - 1];
  }
  // come FIBS, le pedine sulla barra anche nelle caselle 0 e 25 (la barra di chi va verso l'1 è la 25)
  const barra0 = direzione === -1 ? 25 : 0;
  casella[barra0] = colore * b[0][24];
  casella[25 - barra0] = -colore * b[1][24];
  const tv = turno === null ? 0 : turno === 0 ? colore : -colore;
  const d0 = turno === 0 && dadi ? dadi : [0, 0], d1 = turno === 1 && dadi ? dadi : [0, 0];
  const casa = direzione === -1 ? 0 : 25;
  return ['board', nomi[0], nomi[1], lunghezza || 9999, punti[0], punti[1], ...casella, tv, ...d0, ...d1, cubo,
    puoRaddoppiare[0] ? 1 : 0, puoRaddoppiare[1] ? 1 : 0, 0, colore, direzione, casa, 25 - casa,
    R.fuori(b, 0), R.fuori(b, 1), b[0][24], b[1][24], muovibili, 0, 0, 0].join(':');
}
// Passi del giocatore p ({ da, a } nel suo lato) scritti come li scrive FIBS: "8-5 6-5", "bar-22", "6-off".
function testoPassi(t, p, passi) {
  const pt = x => (x === 25 ? 'bar' : x === 0 ? 'off' : String(Clip.puntoDi(t, p, x)));
  return passi.map(s => `${pt(s.da)}-${pt(s.a)}`).join(' ');
}

// ---------- un match: tu contro un bot (umano = 0), oppure due bot che guardi (umano = null) ----------
class Match {
  constructor({ invia, nomi, lunghezza, umano, colore = COLORE, direzione = DIREZIONE, finito }) {
    Object.assign(this, { invia, nomi, lunghezza, umano, colore, direzione, finito });
    this.punti = [0, 0];
    this.crawfordFatta = false;
    this.timer = null;
    this.chiuso = false;
  }
  chi(p) { return this.umano === p ? 'You' : this.nomi[p]; }
  dopo(ms, f) { clearTimeout(this.timer); this.timer = setTimeout(() => { if (!this.chiuso) f(); }, ms * RITMO); }
  chiudi() { this.chiuso = true; clearTimeout(this.timer); }
  // un match salvato (leave o disconnessione) riparte da dov'era; un raddoppio o un abbandono in sospeso si annulla
  riprendi() {
    this.chiuso = false;
    if (this.fase === 'join') { this.nuovaPartita(); return; }
    if (this.fase === 'abbandono') this.fase = this.faseAbbandono;
    if (this.fase === 'raddoppio') this.fase = 'preTiro';
    if (this.fase === 'preTiro') this.inizioTurno(this.turno); else this.preparaMossa();
  }
  t() { return { colore: this.colore, direzione: this.direzione }; }
  puo(p) { return !this.crawford && (this.prop === -1 || this.prop === p) && this.cubo < 64; }
  tavola(muovibili = 0) {
    return rigaTavola({ nomi: [this.umano === 0 ? 'You' : this.nomi[0], this.nomi[1]], lunghezza: this.lunghezza, punti: this.punti, b: this.b,
      turno: this.fase === 'fine' ? null : this.turno, dadi: this.dadi, cubo: this.cubo, puoRaddoppiare: [this.puo(0), this.puo(1)],
      colore: this.colore, direzione: this.direzione, muovibili });
  }
  nuovaPartita() {
    const L = this.lunghezza;
    this.crawford = false;
    if (L && !this.crawfordFatta && (this.punti[0] === L - 1 || this.punti[1] === L - 1)) { this.crawford = true; this.crawfordFatta = true; }
    Object.assign(this, { b: partenza(), cubo: 1, prop: -1, dadi: null, fase: 'apertura' });
    this.invia(`Starting a new game with ${this.nomi[1]}.`);
    let a, c;
    do { a = dado(); c = dado(); } while (a === c);
    this.invia(`${this.chi(0)} rolled ${a}, ${this.nomi[1]} rolled ${c}`);
    const p = a > c ? 0 : 1;
    this.invia(p === this.umano ? "It's your turn to move." : `${this.nomi[p]} makes the first move.`);
    this.turno = p;
    this.dadi = p === 0 ? [a, c] : [c, a];
    this.preparaMossa();
  }
  inizioTurno(p, conTavola = true) {
    Object.assign(this, { turno: p, dadi: null, fase: 'preTiro' });
    if (conTavola) this.invia(this.tavola());
    if (p === this.umano) {
      if (this.puo(p)) this.invia("It's your turn. Please roll or double");
      else this.dopo(150, () => this.tira(p));
      return;
    }
    this.dopo(400, () => {
      const vantaggio = R.pip(this.b, 1 - p) - R.pip(this.b, p);
      if (this.puo(p) && vantaggio > 25 && Math.random() < 0.7) this.raddoppia(p); else this.tira(p);
    });
  }
  tira(p) {
    this.dadi = [dado(), dado()];
    this.invia(p === this.umano ? `You roll ${this.dadi[0]} and ${this.dadi[1]}.` : `${this.nomi[p]} rolls ${this.dadi[0]} and ${this.dadi[1]}.`);
    this.preparaMossa();
  }
  preparaMossa() {
    const p = this.turno;
    this.fase = 'muovi';
    this.legali = R.mosseLegali(this.b, p, this.dadi[0], this.dadi[1]);
    this.invia(this.tavola(p === 0 ? this.legali.lunghezza : 0));
    if (!this.legali.lunghezza) {
      this.invia(p === this.umano ? "You can't move." : `${this.nomi[p]} can't move.`);
      // come FIBS: dopo «can't move» il turno passa senza una tavola nuova (arriva solo «It's your turn…»)
      this.dopo(500, () => this.inizioTurno(1 - p, false));
      return;
    }
    if (p === this.umano) { this.invia(`Please move ${this.legali.lunghezza} piece${this.legali.lunghezza > 1 ? 's' : ''}.`); return; }
    this.dopo(700, () => {
      const m = this.legali.mosse[Math.floor(Math.random() * this.legali.mosse.length)];
      this.invia(`${this.nomi[p]} moves ${testoPassi(this.t(), p, m.passi)} .`);
      this.b = m.b;
      this.dopoMossa(p);
    });
  }
  mossaUmano(testo) {
    if (this.fase !== 'muovi' || this.turno !== this.umano) { this.invia("** It's not your turn to move."); return; }
    const passi = Clip.passiDaTesto(this.t(), 0, testo);
    if (passi.length !== this.legali.lunghezza) { this.invia(`** You must give ${this.legali.lunghezza} moves.`); return; }
    const nb = R.clona(this.b);
    for (const s of passi) {
      if (nb[0][s.da === 25 ? 24 : s.da - 1] <= 0) { this.invia(`** You can't move from ${s.da} in your first move.`); return; }
      R.applica(nb, 0, s.da, s.a);
    }
    if (!this.legali.mosse.some(m => m.chiave === R.chiave(nb, 0))) { this.invia("** You can't move to that point in your first move."); return; }
    this.b = nb;
    this.dopoMossa(0);
  }
  dopoMossa(p) {
    if (R.fuori(this.b, p) === 15) { this.fineGioco(p, R.valoreVittoria(this.b, p), 'uscita'); return; }
    this.inizioTurno(1 - p);
  }
  raddoppia(p) {
    if (this.fase !== 'preTiro' || this.turno !== p || !this.puo(p)) { this.invia('** You can only double before you roll the dice.'); return; }
    this.fase = 'raddoppio';
    const q = 1 - p;
    if (p === this.umano) this.invia(`You double. Please wait for ${this.nomi[q]} to accept or reject.`);
    else if (q === this.umano) this.invia(`${this.nomi[p]} doubles. Type 'accept' or 'reject'.`);
    else this.invia(`${this.nomi[p]} doubles.`);
    if (q !== this.umano) this.dopo(600, () => (R.pip(this.b, q) - R.pip(this.b, p) < 40 ? this.accetta(q) : this.rifiuta(q)));
  }
  accetta(q) {
    if (this.fase === 'abbandono') { this.fineAbbandono(); return; }
    if (this.fase !== 'raddoppio') { this.invia(`** ${this.nomi[1]} didn't double or resign.`); return; }
    this.cubo *= 2; this.prop = q;
    if (q === this.umano) this.invia(`You accept the double. The cube shows ${this.cubo}.`);
    else if (this.umano !== null) this.invia(`${this.nomi[q]} accepts the double. The cube shows ${this.cubo}.`);
    else this.invia(`${this.nomi[q]} accepts the double.`);
    this.dopo(200, () => this.tira(1 - q));
  }
  rifiuta(q) {
    if (this.fase === 'abbandono') { this.fase = this.faseAbbandono; this.invia('You reject. The game continues.'); return; }
    if (this.fase !== 'raddoppio') { this.invia(`** ${this.nomi[1]} didn't double or resign.`); return; }
    const v = 1 - q, n = this.cubo;
    const pt = `${n} point${n > 1 ? 's' : ''}`;
    if (q === this.umano) this.invia(`You give up. ${this.nomi[v]} wins ${pt}.`);
    else if (v === this.umano) this.invia(`${this.nomi[q]} gives up. You win ${pt}.`);
    else this.invia(`${this.nomi[q]} gives up. ${this.nomi[v]} wins ${pt}.`);
    this.fineGioco(v, 1, 'passa');
  }
  abbandona(tipo) {
    const valore = { n: 1, g: 2, b: 3 }[tipo];
    if (!valore) { this.invia("** Type 'n' (normal), 'g' (gammon) or 'b' (backgammon) after resign."); return; }
    this.faseAbbandono = this.fase;
    this.fase = 'abbandono';
    this.valoreAbbandono = valore;
    const n = valore * this.cubo;
    this.invia(`You want to resign. ${this.nomi[1]} will win ${n} point${n > 1 ? 's' : ''}.`);
    this.dopo(500, () => this.fineAbbandono());
  }
  fineAbbandono() {
    const n = this.valoreAbbandono * this.cubo;
    this.invia(`${this.nomi[1]} accepts and wins ${n} point${n > 1 ? 's' : ''}.`);
    this.fineGioco(1, this.valoreAbbandono, 'abbandono');
  }
  fineGioco(v, valore, modo) {
    const n = modo === 'passa' ? this.cubo : valore * this.cubo;
    const pt = `${n} point${n > 1 ? 's' : ''}`;
    this.fase = 'fine';
    if (modo === 'uscita') {
      if (v === this.umano) this.invia(`You win the game and get ${pt}. Congratulations!`);
      else this.invia(`${this.nomi[v]} wins the game and gets ${pt}.${this.umano === null ? '' : ' Sorry.'}`);
    }
    this.punti[v] += n;
    const L = this.lunghezza;
    if (L && this.punti[v] >= L) {
      const r = `${this.punti[v]}-${this.punti[1 - v]}`;
      this.invia(v === this.umano ? `You win the ${L} point match ${r} .` : `${this.nomi[v]} wins the ${L} point match ${r} .`);
      this.chiudi();
      if (this.finito) this.finito(v);
      return;
    }
    this.invia(`score in ${L ? `${L} point` : 'unlimited'} match: ${this.nomi[0]}-${this.punti[0]} ${this.nomi[1]}-${this.punti[1]}`);
    if (this.umano === null) { this.dopo(1200, () => this.nuovaPartita()); return; }
    this.fase = 'join';
    this.invia("Type 'join' if you want to play the next game, type 'leave' if you don't.");
  }
}

// ---------- una connessione ----------
const salvati = new Map(); // "io|avversario" → Match lasciato a metà, come i match salvati di FIBS
const registrati = new Map(); // account creati da guest → password
const NOMI_PRESI = ['guest', 'bot_amico', 'giocatore_z', 'giocatore_x', 'giocatore_y'];
const IAC_NO_ECO = Buffer.from([255, 251, 1]), IAC_ECO = Buffer.from([255, 252, 1]);
function sessione(sock) {
  let io = null, pronto = false, rating = 1500, esperienza = 120;
  let match = null, guardato = null;
  const inviti = new Map(); // chi mi ha invitato → lunghezza
  const altri = {
    bot_amico: { avv: null, pronto: true, rating: 1700.5, esp: 5000 },
    giocatore_z: { avv: null, pronto: true, rating: 1550, esp: 800 },
    giocatore_x: { avv: 'giocatore_y', pronto: false, rating: 1820.12, esp: 3000 },
    giocatore_y: { avv: 'giocatore_x', pronto: false, rating: 1650.4, esp: 2500 },
  };
  const invia = r => { if (!sock.destroyed) sock.write(r + '\r\n'); };
  const chiLinea = (nome, x) => `5 ${nome} ${x.avv || '-'} - ${x.pronto ? 1 : 0} 0 ${x.rating.toFixed(2)} ${x.esp} 5 ${ora() - 600} 127.0.0.1 ${nome === io ? Clip.CLIENT : '-'} -`;
  const io0 = () => ({ avv: match && match.umano === 0 ? match.nomi[1] : null, pronto, rating, esp: esperienza });
  const tuttiChi = () => { invia(chiLinea(io, io0())); for (const [n, x] of Object.entries(altri)) invia(chiLinea(n, x)); invia('6'); };
  const aggiornaIo = () => { invia(chiLinea(io, io0())); invia('6'); };

  function iniziaMatch(avv, L, vecchio) {
    if (match) match.chiudi();
    const finito = v => {
      const d = v === 0 ? 5.21 : -4.87;
      rating += d; esperienza += match.lunghezza;
      altri[avv].rating -= d; altri[avv].avv = null;
      match = null;
      aggiornaIo();
      invia(chiLinea(avv, altri[avv])); invia('6');
    };
    if (vecchio) Object.assign(vecchio, { invia, finito });
    match = vecchio || new Match({ invia, nomi: [io, avv], lunghezza: L, umano: 0, finito });
    altri[avv].avv = io;
    aggiornaIo();
    setTimeout(() => match && (vecchio ? match.riprendi() : match.nuovaPartita()), 300 * RITMO);
  }
  function salvaMatch() {
    if (!match) return;
    match.chiudi();
    salvati.set(`${io}|${match.nomi[1]}`, match);
    altri[match.nomi[1]].avv = null;
    match = null;
  }
  function guarda(nome) {
    if (guardato) guardato.chiudi();
    const altro = altri[nome].avv;
    guardato = new Match({ invia, nomi: [nome, altro], lunghezza: 3, umano: null, finito: () => { guardato = null; } });
    invia(`${nome} and ${altro} start a 3 point match.`);
    setTimeout(() => guardato && guardato.nuovaPartita(), 300 * RITMO);
  }

  function comando(riga) {
    const [c, ...arg] = riga.trim().split(/\s+/);
    const cmd = (c || '').toLowerCase();
    if (!cmd) return;
    if (cmd === 'set' && arg[0] === 'boardstyle') { invia(`Value of 'boardstyle' set to ${arg[1]}.`); return; }
    if (cmd === 'toggle' && arg[0] === 'ready') {
      pronto = !pronto;
      invia(pronto ? "** You're now ready to invite or join someone." : "** You're now refusing to play with someone.");
      aggiornaIo();
      return;
    }
    if (cmd === 'toggle') { invia(`** Toggled ${arg.join(' ')}.`); return; }
    if (cmd === 'rawwho' || cmd === 'who') { tuttiChi(); return; }
    if (cmd === 'invite') {
      const [nome, len] = arg;
      if (!altri[nome]) { invia(`** There is no one called ${nome}`); return; }
      if (altri[nome].avv) { invia(`** ${nome} is already playing with someone else.`); return; }
      const L = len === undefined || len === 'unlimited' ? 0 : parseInt(len, 10);
      if (isNaN(L)) { invia("** The second argument to 'invite' has to be a number or the word 'unlimited'"); return; }
      if (!pronto) { pronto = true; aggiornaIo(); }
      const vecchio = salvati.get(`${io}|${nome}`);
      if (vecchio) {
        salvati.delete(`${io}|${nome}`);
        invia(`** You invited ${nome} to resume a saved match.`);
        setTimeout(() => { invia(`${nome} has joined you. Your running match was loaded.`); iniziaMatch(nome, vecchio.lunghezza, vecchio); }, 800 * RITMO);
        return;
      }
      invia(L ? `** You invited ${nome} to a ${L} point match.` : `** You invited ${nome} to an unlimited match.`);
      setTimeout(() => { invia(L ? `** Player ${nome} has joined you for a ${L} point match.` : `Player ${nome} has joined you for an unlimited match.`); iniziaMatch(nome, L); }, 800 * RITMO);
      return;
    }
    if (cmd === 'watch') {
      const nome = arg[0];
      if (!altri[nome]) { invia(`** There's no one called ${nome}.`); return; }
      if (match) { invia("** You can't watch another game while you're playing."); return; }
      invia(`You're now watching ${nome}.`);
      if (!altri[nome].avv) { invia(`${nome} is not doing anything interesting.`); return; }
      guarda(nome);
      return;
    }
    if (cmd === 'unwatch') { if (!guardato) { invia("** You're not watching."); return; } invia(`You stop watching ${guardato.nomi[0]}.`); guardato.chiudi(); guardato = null; return; }
    if (cmd === 'join') {
      if (match && match.fase === 'join') { match.nuovaPartita(); return; }
      const nome = arg[0];
      if (!nome) { invia('** Error: Join who?'); return; }
      if (!inviti.has(nome)) { invia(`** ${nome} didn't invite you.`); return; }
      const L = inviti.get(nome);
      inviti.delete(nome);
      invia(L ? `** You are now playing a ${L} point match with ${nome}` : `** You are now playing an unlimited match with ${nome}`);
      iniziaMatch(nome, L);
      return;
    }
    if (['say', 'tell', 'kibitz', 'whisper', 'shout'].includes(cmd)) {
      const testo = (cmd === 'tell' ? arg.slice(1) : arg).join(' ');
      if (cmd === 'tell' || cmd === 'say') invia(`16 ${cmd === 'tell' ? arg[0] : (match ? match.nomi[1] : '?')} ${testo}`);
      else invia(`${{ kibitz: 19, whisper: 18, shout: 17 }[cmd]} ${testo}`);
      return;
    }
    if (cmd === 'bye') { invia('Goodbye.'); sock.end(); return; }
    // comandi di gioco
    const giochi = { roll: 1, move: 1, m: 1, double: 1, accept: 1, reject: 1, resign: 1, leave: 1, board: 1, off: 1 };
    if (giochi[cmd]) {
      if (cmd === 'board' && guardato) { if (guardato.b) invia(guardato.tavola()); return; } // prima della prima partita non c'è tavola
      if (!match) { invia("** You're not playing."); return; }
      if (cmd === 'board') { if (match.b) invia(match.tavola()); }
      else if (cmd === 'roll') { if (match.fase === 'preTiro' && match.turno === 0) match.tira(0); else invia('** You did already roll the dice.'); }
      else if (cmd === 'move' || cmd === 'm') match.mossaUmano(arg.join(' '));
      else if (cmd === 'double') match.raddoppia(0);
      else if (cmd === 'accept') match.accetta(0);
      else if (cmd === 'reject') match.rifiuta(0);
      else if (cmd === 'resign') match.abbandona(arg[0]);
      else if (cmd === 'leave') { invia('** You terminated the game. The game was saved.'); salvaMatch(); aggiornaIo(); }
      return;
    }
    invia(`** Unknown command: '${c}'`);
  }

  // benvenuto e login
  sock.write('\r\nWELCOME TO THE (finto) First Internet Backgammon Server\r\n\r\n');
  sock.write(Buffer.from([255, 251, 1]));
  sock.write(`${new Date().toUTCString()}\r\nlogin: `);
  let buf = '', ospite = null; // ospite: { fase: comando | password | ripeti | registrato, nome, pw }
  // modalità telnet del login come guest (vedi «Guest Log In» nella specifica)
  function rigaOspite(riga) {
    const o = ospite;
    if (o.fase === 'password') {
      if (!riga) { sock.write(IAC_ECO); sock.write('** No password given. Please choose a new name\r\n> '); o.fase = 'comando'; return; }
      if (riga.length < 4) { sock.write('Minimal password length is 4 characters.\r\nPlease give your password: '); return; }
      o.pw = riga; o.fase = 'ripeti'; sock.write('Please retype your password: '); return;
    }
    if (o.fase === 'ripeti') {
      if (riga !== o.pw) { o.fase = 'password'; sock.write('** The two passwords were not identical. Please give them again. Password: '); return; }
      registrati.set(o.nome, o.pw); o.fase = 'registrato';
      sock.write(IAC_ECO); sock.write("\r\nYou are registered.\r\nType 'help beginner' to get started.\r\n> "); return;
    }
    const [cmd, nome] = riga.trim().split(/\s+/);
    if (cmd === 'bye') { invia('Goodbye.'); sock.end(); return; }
    if (cmd === 'name' && o.fase === 'comando') {
      if (!nome || !/^[A-Za-z_]+$/.test(nome)) { sock.write('** Your name may only contain letters and the underscore character _ .\r\n> '); return; }
      if (NOMI_PRESI.includes(nome) || registrati.has(nome)) { sock.write(`** Please use another name. '${nome}' is already used by someone else.\r\n> `); return; }
      o.nome = nome; o.fase = 'password';
      sock.write(`Your name will be ${nome}\r\nType in no password and hit Enter/Return if you want to change it now.\r\n`);
      sock.write(IAC_NO_ECO); sock.write('Please give your password: '); return;
    }
    sock.write(`** Unknown command: '${riga.trim()}'\r\n> `);
  }
  sock.on('data', d => {
    buf += d.toString('latin1');
    const righe = buf.split(/\r?\n/);
    buf = righe.pop();
    for (const riga of righe) {
      if (ospite) { rigaOspite(riga); continue; }
      if (!io && riga.trim() === 'guest') {
        ospite = { fase: 'comando' };
        sock.write("Welcome to FIBS. You just logged in as guest.\r\nPlease register before using this server:\r\n\r\n" +
          "Type 'name username' where name is the word 'name' and\r\nusername is the login name you want to use.\r\n" +
          "The username may not contain blanks ' ' or colons ':'.\r\nThe system will then ask you for your password twice.\r\n" +
          "Please make sure that you don't forget your password. All\r\npasswords are encrypted before they are saved. If you forget\r\n" +
          "your password there is no way to find out what it was.\r\nPlease type 'bye' if you don't want to register now.\r\n\r\n" +
          'ONE USERNAME PER PERSON ONLY!!!\r\n\r\n> ');
        continue;
      }
      if (!io) {
        const m = riga.match(/^login (\S{1,20}) (\d+) ([A-Za-z_]+) (\S+)$/);
        if (!m || m[4] === 'sbagliata' || (registrati.has(m[3]) && registrati.get(m[3]) !== m[4])) { sock.write('login: '); continue; }
        io = m[3];
        if (registrati.has(io)) esperienza = 0; // account appena creato
        invia(`1 ${io} ${ora() - 86400} 127.0.0.1`);
        invia(`2 ${io} 1 1 0 0 0 0 1 1 ${esperienza} 0 1 0 1 ${rating.toFixed(2)} 0 0 0 0 0 Europe/Rome`);
        invia('3'); invia('+------------------------------------+'); invia('| Finto FIBS per le prove del Tutor  |'); invia('+------------------------------------+'); invia('4');
        tuttiChi();
        setTimeout(() => {
          if (sock.destroyed || match) return;
          inviti.set('giocatore_z', 3);
          invia('giocatore_z wants to play a 3 point match with you.');
          invia("Type 'join giocatore_z' to accept.");
        }, 2500 * RITMO);
        continue;
      }
      comando(riga);
    }
  });
  sock.on('close', () => { salvaMatch(); if (guardato) guardato.chiudi(); });
  sock.on('error', () => {});
}

function avvia(porta = 4321, host = '127.0.0.1') {
  return new Promise(ok => { const s = net.createServer(sessione); s.listen(porta, host, () => ok(s)); });
}

module.exports = { rigaTavola, testoPassi, Match, avvia };
if (require.main === module) {
  const porta = +(process.argv[2] || 4321);
  avvia(porta).then(() => console.log(`Finto FIBS su 127.0.0.1:${porta} (colore ${COLORE}, direzione ${DIREZIONE}, ritmo ${RITMO})`));
}
