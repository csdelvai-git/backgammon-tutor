// Prove del protocollo FIBS (js/clip.js) e di una partita intera contro il finto FIBS (test/finto-fibs.js).
//   node test/clip-prova.js
'use strict';
const assert = require('node:assert');
const net = require('node:net');
const R = require('../js/regole.js');
const Clip = require('../js/clip.js');
process.env.RITMO = '0';
const Finto = require('./finto-fibs.js');

let prove = 0;
const prova = (nome, f) => { f(); prove++; };

// ---------- tavola ----------
const ESEMPIO = 'board:You:someplayer:3:0:0:0:-2:0:0:0:0:5:0:3:0:0:0:-5:5:0:0:0:-3:0:-5:0:0:0:0:2:0:1:6:2:0:0:1:1:1:0:1:-1:0:25:0:0:0:0:2:0:0:0';
prova('tavola dell\'esempio della specifica', () => {
  assert.strictEqual(ESEMPIO.split(':').length, 53);
  const t = Clip.tavola(ESEMPIO);
  assert.ok(t);
  assert.deepStrictEqual([t.giocatore, t.avversario, t.lunghezza, t.punti], ['You', 'someplayer', 3, [0, 0]]);
  assert.strictEqual(t.turno, 1);
  assert.deepStrictEqual(t.dadi, [[6, 2], [0, 0]]);
  assert.deepStrictEqual([t.cubo, t.puoRaddoppiare, t.colore, t.direzione, t.casa, t.barra], [1, [true, true], 1, -1, 0, 25]);
  assert.strictEqual(t.muovibili, 2);
  assert.deepStrictEqual(Clip.posizione(t), R.iniziale());
  assert.strictEqual(Clip.turnoDi(t), 0);
  assert.deepStrictEqual(Clip.dadiDi(t), [6, 2]);
  assert.strictEqual(Clip.proprietarioCubo(t), -1);
  assert.strictEqual(Clip.crawford(t), false);
});

prova('riga board: costruita dal finto FIBS e riletta (tutti i colori e direzioni)', () => {
  // una posizione qualunque, con pedine sulla barra e fuori
  const b = R.iniziale();
  b[0][5] = 3; b[0][24] = 1; b[0][23] = 0; b[0][1] = 1;      // 15 - 3 - 1 - 3 - 5 - 1 = 2 fuori
  b[1][12] = 3; b[1][24] = 2;                                  // 15 - 5 - 3 - 3 - 2 - 2 = 0 fuori
  for (const colore of [1, -1]) for (const direzione of [1, -1]) {
    const riga = Finto.rigaTavola({ nomi: ['You', 'altro'], lunghezza: 5, punti: [1, 2], b, turno: 1, dadi: [3, 4], cubo: 2,
      puoRaddoppiare: [true, false], colore, direzione });
    const t = Clip.tavola(riga);
    assert.ok(t, riga);
    assert.deepStrictEqual(Clip.posizione(t), b, `colore ${colore}, direzione ${direzione}`);
    assert.strictEqual(Clip.turnoDi(t), 1);
    assert.deepStrictEqual(Clip.dadiDi(t), [3, 4]);
    assert.strictEqual(Clip.proprietarioCubo(t), 0);
    assert.deepStrictEqual(t.fuori, [R.fuori(b, 0), R.fuori(b, 1)]);
    assert.deepStrictEqual(t.sullaBarra, [1, 2]);
  }
});

prova('Crawford riconosciuta dalla tavola', () => {
  const riga = Finto.rigaTavola({ nomi: ['You', 'altro'], lunghezza: 5, punti: [4, 2], b: R.iniziale(), turno: 0, dadi: null, cubo: 1,
    puoRaddoppiare: [false, false], colore: 1, direzione: -1 });
  assert.strictEqual(Clip.crawford(Clip.tavola(riga)), true);
});

// ---------- mosse: comando e testo, nei due sensi ----------
prova('comandoMossa e passiDaTesto si corrispondono', () => {
  for (const colore of [1, -1]) for (const direzione of [1, -1]) {
    const t = { colore, direzione };
    const passi = [{ da: 25, a: 22 }, { da: 8, a: 5 }, { da: 6, a: 0 }];
    const cmd = Clip.comandoMossa(t, passi);
    assert.ok(cmd.startsWith('move bar-'), cmd);
    assert.ok(cmd.endsWith('-off'), cmd);
    assert.deepStrictEqual(Clip.passiDaTesto(t, 0, cmd.slice(5)), passi);
    // l'avversario: il testo scritto da FIBS per i suoi passi torna nel suo lato
    assert.deepStrictEqual(Clip.passiDaTesto(t, 1, Finto.testoPassi(t, 1, passi)), passi);
  }
  const t = { colore: 1, direzione: -1 };
  assert.deepStrictEqual(Clip.comandoMossa(t, [{ da: 8, a: 5 }, { da: 6, a: 5 }]), 'move 8-5 6-5');
  assert.deepStrictEqual(Clip.passiDaTesto(t, 0, '3 o 1 o'), [{ da: 3, a: 0 }, { da: 1, a: 0 }]);
  assert.deepStrictEqual(Clip.passiDaTesto({ colore: 1, direzione: 1 }, 0, '1-4 bar-3'), [{ da: 24, a: 21 }, { da: 25, a: 22 }]);
});

// ---------- righe ----------
prova('Righe: telnet, prompt di login, \\r\\n, pezzi spezzati', () => {
  const r = Clip.Righe();
  let x = r('\xff\xfb\x01WELCOME\r\nsecond');
  assert.deepStrictEqual(x.righe, ['WELCOME']);
  x = r(' line\r\nlogin: ');
  assert.deepStrictEqual(x, { righe: ['second line'], prompt: 'login' });
  x = r('1 nome 123 host\r\n2 nome 1 1');
  assert.deepStrictEqual(x.righe, ['1 nome 123 host']);
  x = r(' 0\x07\r\n');
  assert.deepStrictEqual(x.righe, ['2 nome 1 1 0']);
});

prova('messaggi attaccati a una riga board: o a «The cube shows»', () => {
  assert.deepStrictEqual(Clip.separaAppese(ESEMPIO + '12 pippo ciao'), [ESEMPIO, '12 pippo ciao']);
  const conMeno = ESEMPIO.replace(/0$/, '-1');
  assert.deepStrictEqual(Clip.separaAppese(conMeno), [conMeno]);
  assert.deepStrictEqual(Clip.separaAppese('pippo accepts the double. The cube shows 2.7 pluto 12345 host'),
    ['pippo accepts the double. The cube shows 2.', '7 pluto 12345 host']);
  assert.deepStrictEqual(Clip.separaAppese('normale'), ['normale']);
});

// ---------- messaggi ----------
prova('Analizzatore: CLIP numerati e testo libero', () => {
  const a = Clip.Analizzatore();
  const ev = r => a(r);
  assert.strictEqual(ev('1 pippo 1041253132 192.168.1.308').tipo, 'benvenuto');
  const i = ev('2 pippo 1 1 0 0 0 0 1 1 2396 0 1 0 1 3457.85 0 0 0 0 0 Australia/Melbourne');
  assert.deepStrictEqual([i.tipo, i.rating, i.esperienza, i.timezone, i.autoboard], ['infoPropria', 3457.85, 2396, 'Australia/Melbourne', true]);
  assert.strictEqual(ev('3').tipo, 'motdInizio');
  assert.deepStrictEqual(ev('| 5 cose |'), { tipo: 'motd', testo: '| 5 cose |' });
  assert.strictEqual(ev('4').tipo, 'motdFine');
  const c = ev('5 pippo pluto - 0 0 1735.23 1260 3 1040823022 host.it BackgammonTutor -');
  assert.deepStrictEqual([c.tipo, c.nome, c.avversario, c.guarda, c.rating, c.client, c.email], ['chi', 'pippo', 'pluto', null, 1735.23, 'BackgammonTutor', null]);
  assert.strictEqual(ev('6').tipo, 'chiFine');
  assert.deepStrictEqual(ev('12 pluto ciao a tutti'), { tipo: 'chat', modo: 'dice', da: 'pluto', testo: 'ciao a tutti' });
  assert.deepStrictEqual(ev('9 pluto 1041253132 messaggio lasciato'), { tipo: 'messaggio', da: 'pluto', ora: 1041253132, testo: 'messaggio lasciato' });
  const casi = [
    ['pluto wants to play a 5 point match with you.', { tipo: 'invito', da: 'pluto', lunghezza: 5 }],
    ['pluto wants to play an unlimited match with you.', { tipo: 'invito', da: 'pluto', lunghezza: 0 }],
    ['** Player pluto has joined you for a 3 point match.', { tipo: 'inizioMatch', avversario: 'pluto', lunghezza: 3 }],
    ['** You are now playing a 7 point match with pluto', { tipo: 'inizioMatch', avversario: 'pluto', lunghezza: 7 }],
    ['pluto rolls 3 and 1.', { tipo: 'tiro', chi: 'pluto', dadi: [3, 1] }],
    ['You roll 6 and 6.', { tipo: 'tiro', chi: 'You', dadi: [6, 6] }],
    ['pluto moves 8-5 6-5 .', { tipo: 'mossa', chi: 'pluto', testo: '8-5 6-5 .' }],
    ['pluto doubles.', { tipo: 'raddoppio', chi: 'pluto' }],
    ["You double. Please wait for pluto to accept or reject.", { tipo: 'raddoppio', chi: 'You', a: 'pluto' }],
    ['pluto accepts the double. The cube shows 4.', { tipo: 'accetta', chi: 'pluto', cubo: 4 }],
    ['You win the game and get 2 points. Congratulations!', { tipo: 'finePartita', vincitore: 'You', punti: 2, modo: 'uscita' }],
    ['pluto gives up. You win 2 points.', { tipo: 'finePartita', vincitore: 'You', perdente: 'pluto', punti: 2, modo: 'passa' }],
    ['score in 5 point match: pippo-2 pluto-1', { tipo: 'punteggio', lunghezza: 5, punti: { pippo: 2, pluto: 1 } }],
    ['score in unlimited match: pippo-4 pluto-0', { tipo: 'punteggio', lunghezza: 0, punti: { pippo: 4, pluto: 0 } }],
    ['pluto wins the 5 point match 5-3 .', { tipo: 'fineMatch', vincitore: 'pluto', lunghezza: 5, risultato: [5, 3] }],
    ["You're now watching pluto.", { tipo: 'guardi', nome: 'pluto' }],
    ['** You terminated the game. The game was saved.', { tipo: 'interrotto', chi: 'You' }],
    ["** You can't move from 12 in your first move.", { tipo: 'errore', testo: "You can't move from 12 in your first move." }],
  ];
  for (const [riga, atteso] of casi) assert.deepStrictEqual(ev(riga), { ...atteso, testo: riga }, riga);
  const tv = ev(ESEMPIO);
  assert.strictEqual(tv.tipo, 'tavola');
  assert.strictEqual(ev('qualcosa di nuovo').tipo, 'testo');
});

prova('Righe: i prompt della creazione di un account (login come guest)', () => {
  const r = Clip.Righe();
  assert.deepStrictEqual(r("Please type 'bye' if you don't want to register now.\r\n\r\nONE USERNAME PER PERSON ONLY!!!\r\n\r\n> "),
    { righe: ["Please type 'bye' if you don't want to register now.", '', 'ONE USERNAME PER PERSON ONLY!!!', ''], prompt: 'comando' });
  assert.deepStrictEqual(r('Your name will be pippo\r\nType in no password and hit Enter/Return if you want to change it now.\r\n\xff\xfb\x01Please give your'),
    { righe: ['Your name will be pippo', 'Type in no password and hit Enter/Return if you want to change it now.'], prompt: null });
  assert.deepStrictEqual(r(' password: '), { righe: [], prompt: 'password' });
  assert.deepStrictEqual(r('Please retype your password: '), { righe: [], prompt: 'ripeti' });
  assert.deepStrictEqual(r('** The two passwords were not identical. Please give them again. Password: '), { righe: [], prompt: 'diverse' });
  assert.deepStrictEqual(r('Minimal password length is 4 characters.\r\nPlease give your password: '), { righe: ['Minimal password length is 4 characters.'], prompt: 'password' });
  assert.deepStrictEqual(r("\xff\xfc\x01\r\nYou are registered.\r\nType 'help beginner' to get started.\r\n> "),
    { righe: ['', 'You are registered.', "Type 'help beginner' to get started."], prompt: 'comando' });
  const an = Clip.Analizzatore();
  assert.deepStrictEqual(an("** Please use another name. 'bot_amico' is already used by someone else.").nome, 'bot_amico');
  assert.strictEqual(an("** Please use another name. 'bot_amico' is already used by someone else.").tipo, 'nomeUsato');
  assert.strictEqual(an('** Your name may only contain letters and the underscore character _ .').tipo, 'nomeNonValido');
  assert.strictEqual(an('** No password given. Please choose a new name').tipo, 'passwordCorta');
  assert.strictEqual(an('Minimal password length is 4 characters.').tipo, 'passwordCorta');
  assert.strictEqual(an('You are registered.').tipo, 'registrato');
});

prova('riga di login', () => {
  assert.strictEqual(Clip.login('pippo', 'x y'), 'login BackgammonTutor 1008 pippo x y');
});

// ---------- creare un account sul finto FIBS ----------
// Come fa la pagina: login come guest, «name …», password due volte (con gli errori della specifica lungo la strada),
// bye; poi il login CLIP vale solo con la password scelta.
async function registrazioneContro() {
  delete require.cache[require.resolve('./finto-fibs.js')];
  const F = require('./finto-fibs.js');
  const srv = await F.avvia(0);
  const porta = srv.address().port;
  const passi = [];
  const sessione = (copione) => new Promise((ok, ko) => {
    const sock = net.connect(porta, '127.0.0.1');
    const righe = Clip.Righe(), an = Clip.Analizzatore();
    const timer = setTimeout(() => { sock.destroy(); ko(new Error('sessione bloccata: ' + passi.join(' | '))); }, 5000);
    sock.on('data', d => {
      const { righe: rr, prompt } = righe(d.toString('latin1'));
      for (const r of rr) { const ev = an(r); if (ev.tipo !== 'testo' && ev.tipo !== 'vuota') { passi.push(ev.tipo); copione(ev.tipo, x => sock.write(x + '\r\n'), ev); } }
      if (prompt) { passi.push('>' + prompt); copione('>' + prompt, x => sock.write(x + '\r\n')); }
    });
    sock.on('close', () => { clearTimeout(timer); ok(); });
    sock.on('error', ko);
  });
  try {
    // creazione: nome preso, nome non valido, password corta, password diverse, poi va
    const nomi = ['bot_amico', 'non-valido', 'nuovo_utente'];
    const pw = ['abc', 'prova1', 'diversa', 'prova1', 'prova1'];
    await sessione((p, invia) => {
      if (p === '>login') invia('guest');
      else if (p === '>comando') invia(nomi.length ? 'name ' + nomi.shift() : 'bye');
      else if (p === '>password' || p === '>ripeti' || p === '>diverse') invia(pw.shift());
    });
    assert.deepStrictEqual(passi.filter(x => !x.startsWith('>')), ['nomeUsato', 'nomeNonValido', 'passwordCorta', 'registrato']);
    assert.ok(passi.includes('>diverse') && passi.includes('>ripeti'));
    // login CLIP: con la password sbagliata torna il prompt, con quella giusta si entra
    passi.length = 0;
    let tentativi = 0, entrato = null;
    await sessione((p, invia, ev) => {
      if (p === '>login') { tentativi++; if (tentativi === 1) invia(Clip.login('nuovo_utente', 'altra')); else if (tentativi === 2) invia(Clip.login('nuovo_utente', 'prova1')); else invia('bye'); }
      if (p === 'benvenuto') { entrato = ev.nome; invia('bye'); }
    });
    assert.strictEqual(tentativi, 2);
    assert.strictEqual(entrato, 'nuovo_utente');
  } finally { srv.close(); }
}

// ---------- una partita intera contro il finto FIBS ----------
// Un client minimo: login, invito a bot_amico per 3 punti, mosse a caso tra quelle legali lette dalla tavola,
// raddoppi accettati, fino alla fine del match. Controlla che ogni tavola sia coerente con le mosse annunciate.
// Con interrompiDopo = n, dopo la mia n-esima mossa chiude la connessione, rientra e riprende il match salvato.
async function matchContro(colore, direzione, { interrompiDopo = 0 } = {}) {
  // un server per ogni combinazione di colore e direzione: il modulo legge l'ambiente all'avvio, quindi lo carico di nuovo
  delete require.cache[require.resolve('./finto-fibs.js')];
  process.env.COLORE = String(colore);
  process.env.DIREZIONE = String(direzione);
  const F = require('./finto-fibs.js');
  const srv = await F.avvia(0);
  const porta = srv.address().port;
  let sock = null, interrotto = false;
  const invia = r => sock.write(r + '\r\n');
  const eventi = [];
  let tavola = null, finito = null, mosse = 0, partite = 0, ultimaPos = null;
  return new Promise((ok, ko) => {
    const timer = setTimeout(() => ko(new Error('match non finito in tempo')), 20000);
    const fine = e => { clearTimeout(timer); sock.destroy(); srv.close(); e ? ko(e) : ok({ eventi, mosse, partite, finito }); };
    const collega = () => {
      const io = net.connect(porta, '127.0.0.1');
      sock = io;
      const righe = Clip.Righe(), an = Clip.Analizzatore();
      let invitato = false;
      io.on('data', d => {
        if (io !== sock) return; // la connessione chiusa apposta
        try {
          const { righe: rr, prompt } = righe(d.toString('latin1'));
          if (prompt === 'login') invia(Clip.login('provatore', 'segreta'));
          for (const r of rr) {
            const ev = an(r);
            eventi.push(ev);
            // dopo l'interruzione l'invito senza lunghezza riprende il match salvato
            if (ev.tipo === 'chiFine' && !invitato) { invitato = true; invia(interrotto ? 'invite bot_amico' : 'invite bot_amico 3'); }
            if (ev.tipo === 'nuovaPartita') { partite++; ultimaPos = null; }
            if (ev.tipo === 'tavola') {
              tavola = ev.tavola;
              const pos = Clip.posizione(tavola);
              for (const p of [0, 1]) assert.strictEqual(pos[p].reduce((a, x) => a + x, 0) + tavola.fuori[p], 15, 'quindici pedine');
              // se tocca all'avversario dopo la mia mossa, la posizione deve essere quella che ho mandato
              if (ultimaPos && Clip.turnoDi(tavola) === 1 && !Clip.dadiDi(tavola)) {
                assert.strictEqual(R.chiave(pos, 0), ultimaPos, 'la tavola dopo la mia mossa');
                ultimaPos = null;
              }
            }
            if (ev.tipo === 'tiraORaddoppia') invia('roll');
            if (ev.tipo === 'muovi') {
              const [d1, d2] = Clip.dadiDi(tavola);
              const pos = Clip.posizione(tavola);
              const l = R.mosseLegali(pos, 0, d1, d2);
              assert.strictEqual(l.lunghezza, ev.n);
              const m = l.mosse[Math.floor(Math.random() * l.mosse.length)];
              ultimaPos = m.chiave;
              invia(Clip.comandoMossa(tavola, m.passi));
              mosse++;
              if (mosse === interrompiDopo && !interrotto) { interrotto = true; io.end(); setTimeout(collega, 50); return; }
            }
            if (ev.tipo === 'mossa') {
              // la mossa dell'avversario, riletta dal testo, è legale nella posizione dell'ultima tavola
              const pos = Clip.posizione(tavola);
              const passi = Clip.passiDaTesto(tavola, 1, ev.testo);
              const nb = R.clona(pos);
              for (const s of passi) R.applica(nb, 1, s.da, s.a);
              const l = R.mosseLegali(pos, 1, ...Clip.dadiDi(tavola));
              assert.ok(l.mosse.some(x => x.chiave === R.chiave(nb, 1)), `mossa avversaria legale: ${ev.testo}`);
            }
            if (ev.tipo === 'raddoppio' && ev.chi !== 'You') invia('accept');
            if (ev.tipo === 'prossimaPartita') invia('join');
            if (ev.tipo === 'errore' && !/You (?:invited|'re now)/.test(ev.testo)) throw new Error('errore da FIBS: ' + ev.testo);
            if (ev.tipo === 'fineMatch') { finito = ev; fine(); return; }
          }
        } catch (e) { e.message += '\n  ultime righe:\n    ' + eventi.slice(-8).map(x => x.testo || x.riga || x.tipo).join('\n    '); fine(e); }
      });
      io.on('error', fine);
    };
    collega();
  });
}

(async () => {
  for (const [colore, direzione] of [[1, -1], [-1, 1], [1, 1], [-1, -1]]) {
    const r = await matchContro(colore, direzione);
    assert.ok(r.finito && r.finito.lunghezza === 3 && Math.max(...r.finito.risultato) >= 3, 'il match finisce a 3 punti');
    assert.ok(r.eventi.some(e => e.tipo === 'benvenuto') && r.eventi.some(e => e.tipo === 'infoPropria'));
    assert.ok(r.eventi.filter(e => e.tipo === 'chi').length >= 5);
    const dopoLogin = r.eventi.slice(r.eventi.findIndex(e => e.tipo === 'benvenuto'));
    const ignota = dopoLogin.find(e => e.tipo === 'testo');
    assert.ok(!ignota, 'riga non riconosciuta: ' + (ignota || {}).testo);
    prove++;
    console.log(`  match colore ${colore} direzione ${direzione}: ${r.partite} partite, ${r.mosse} mosse mie, vince ${r.finito.vincitore} ${r.finito.risultato.join('-')}`);
  }
  await registrazioneContro();
  prove++;
  console.log('  account creato da guest e login con la password scelta');
  // la connessione cade a metà della prima partita: rientro, invito senza lunghezza e il match salvato riparte
  const r = await matchContro(1, -1, { interrompiDopo: 5 });
  assert.ok(r.eventi.some(e => e.tipo === 'invitoFatto' && e.ripresa), 'invito a riprendere');
  assert.ok(r.eventi.some(e => e.tipo === 'ripresaMatch' && e.avversario === 'bot_amico'), 'match ripreso');
  assert.ok(r.finito && r.finito.lunghezza === 3 && Math.max(...r.finito.risultato) >= 3, 'il match ripreso finisce a 3 punti');
  prove++;
  console.log(`  match interrotto e ripreso: ${r.partite} partite, ${r.mosse} mosse mie, vince ${r.finito.vincitore} ${r.finito.risultato.join('-')}`);
  console.log(`OK: ${prove} prove del protocollo FIBS`);
})().catch(e => { console.error('ERRORE:', e.stack || e.message); process.exitCode = 1; });
