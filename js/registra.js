/* global S, T, R, Motore, GnubgParse, PLY_TUTOR, $, su, esc, dt, messaggio, info, disegna, disegnaTutor, salva, sicuro,
   contesto, puoRaddoppiare, preparaMossa, mossaCompleta, apriEsame, chiudiEsame, giudizio, num, mossaHtml,
   ratingStimato, mostraRating, valutaLivello */
'use strict';
// Registrazione e analisi delle partite giocate dal vivo (Claudio e Roberto), collegata alla Cassa.
// Si inseriscono i dadi veri e le mosse di entrambi; gnubg analizza in sottofondo e alla fine
// mostra errori e rating stimato di ciascuno, con la revisione mossa per mossa.
// Questo file si carica prima di app.js: le funzioni usano i globali di app.js solo quando vengono chiamate.
const Registra = (() => {
  const CASSA = 'bg_cassa_v1', META = 'bg_sync_meta';
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
  const leggiLS = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const parametri = new URLSearchParams(location.search);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  let dadoPrimo = null;          // primo dado scelto nel tastierino
  const inCorso = new Set();     // analisi non ancora finite

  // ---------- archivio delle partite analizzate (IndexedDB: possono essere grandi) ----------
  const Archivio = (() => {
    let db = null;
    const apri = () => db || (db = new Promise((ok, ko) => {
      const r = indexedDB.open('bg-analisi', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('partite', { keyPath: 'id' });
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    }));
    const tx = async (modo, f) => {
      const d = await apri();
      return new Promise((ok, ko) => {
        const t = d.transaction('partite', modo);
        const req = f(t.objectStore('partite'));
        t.oncomplete = () => ok(req && req.result);
        t.onerror = () => ko(t.error);
      });
    };
    return { metti: x => tx('readwrite', st => st.put(x)), leggi: id => tx('readonly', st => st.get(id)), tutte: () => tx('readonly', st => st.getAll()) };
  })();

  // ---------- storico nel repo privato della Cassa (analisi/<id>.json) ----------
  // Usa la configurazione GitHub della Cassa (repo privato e token salvati su questo dispositivo).
  const GitHub = (() => {
    const cfg = () => { const c = leggiLS('bg_gh_cfg'); return c && c.token && c.owner && c.repo ? c : null; };
    const url = (c, id) => `https://api.github.com/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}/contents/analisi/${encodeURIComponent(id)}.json`;
    const intest = c => ({ Authorization: `Bearer ${c.token}`, Accept: 'application/vnd.github+json' });
    const b64enc = str => { const b = new TextEncoder().encode(str); let x = ''; for (let i = 0; i < b.length; i += 0x8000) x += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(x); };
    const b64dec = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), ch => ch.charCodeAt(0)));
    async function carica(partita) {
      const c = cfg();
      if (!c) return false;
      let sha;
      const r0 = await fetch(url(c, partita.id), { headers: intest(c), cache: 'no-store' });
      if (r0.status === 200) sha = (await r0.json()).sha; else if (r0.status !== 404) throw new Error('GitHub ' + r0.status);
      const corpo = { message: `Analisi partita ${partita.nomi.join(' – ')} ${(partita.fineIl || partita.inizio).slice(0, 10)}`, content: b64enc(JSON.stringify(partita)) };
      if (sha) corpo.sha = sha;
      const r = await fetch(url(c, partita.id), { method: 'PUT', headers: intest(c), body: JSON.stringify(corpo) });
      if (!r.ok) throw new Error('GitHub ' + r.status);
      return true;
    }
    async function scarica(id) {
      const c = cfg();
      if (!c) return null;
      const r = await fetch(url(c, id), { headers: intest(c), cache: 'no-store' });
      if (r.status !== 200) return null;
      return JSON.parse(b64dec((await r.json()).content));
    }
    return { attivo: () => !!cfg(), carica, scarica };
  })();

  // ---------- Cassa ----------
  const cassa = () => leggiLS(CASSA);
  function giornata() {
    const c = cassa();
    if (!c || !c.sessions) return null;
    return c.sessions.find(s => s.id === S.giornata && !s.closed) || c.sessions.find(s => !s.closed) || null;
  }
  const dataBreve = iso => new Date(iso + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });

  // ---------- utilità ----------
  const nome = p => (S.nomi && S.nomi[p]) || (p === 0 ? 'Giocatore 1' : 'Giocatore 2');
  function traccia(pr) { inCorso.add(pr); pr.finally(() => inCorso.delete(pr)); return pr; }
  async function attendiAnalisi(suAvanzamento) {
    while (inCorso.size) { if (suAvanzamento) suAvanzamento(inCorso.size); await Promise.allSettled([...inCorso]); }
  }
  function nuovaG() {
    return { id: uid(), inizio: new Date().toISOString(), b: R.iniziale(), turno: null, inizia: null, dadi: null, cubo: 1, proprietario: -1, fase: 'setup', storia: [], ultima: null, feedback: [], revisione: null, annulla: [] };
  }

  // ---------- avvio ----------
  function avvio() {
    // chiede al browser di non cancellare da solo l'archivio delle analisi
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* niente */ }
    setTimeout(recuperaCaricamenti, 3000);
    const c = cassa();
    const pl = (c && c.players) || { a: 'Claudio', b: 'Roberto' };
    if (!S.lati) S.lati = ['a', 'b'];
    S.nomi = S.lati.map(k => pl[k]);
    if (parametri.get('giornata')) S.giornata = parametri.get('giornata');
    if (S.jacoby === undefined) S.jacoby = false;
    const id = parametri.get('partita');
    // i parametri servono solo all'apertura: li tolgo dall'indirizzo, così ricaricando non si riapre la stessa cosa
    if (id || parametri.get('giornata')) history.replaceState(null, '', location.pathname + (parametri.has('veloce') ? '?veloce' : ''));
    if (id) { apriDallArchivio(id); return; }
    if (!S.g) S.g = nuovaG();
    riprendiPartita();
  }
  function riprendiPartita() {
    const g = S.g;
    T.esame = null;
    disegnaTutor();
    switch (g.fase) {
      case 'setup': messaggio('Scegliete chi sta in basso sulla tavola e iniziate la registrazione.'); disegna(); break;
      case 'apertura': messaggio("Tiro d'apertura: chi inizia e con quali dadi?"); disegna(); break;
      case 'preTiro': inizioTurno(); break;
      case 'muovi': preparaMossa(); break;
      case 'risposta': messaggio(`${nome(g.turno)} raddoppia a ${g.cubo * 2}: ${nome(1 - g.turno)} tocca il cubo per accettare, oppure passa.`); disegna(); break;
      default: disegna(); concludi(g);
    }
  }
  function nuova() {
    if (T.approfondimento) Motore.annulla();
    const g = S.g;
    if (g && !['setup', 'fine'].includes(g.fase) && g.storia.length && !confirm('Abbandonare la registrazione in corso?')) return;
    S.g = nuovaG();
    Object.assign(T, { esame: null, anteprima: null, passi: [], gruppi: [], legali: null, analisiCubo: null, analisiRisposta: null });
    T.cachePerche.clear();
    dadoPrimo = null;
    if ($('dlgFine').open) $('dlgFine').close('');
    messaggio('Scegliete chi sta in basso sulla tavola e iniziate la registrazione.');
    info('');
    disegna(); disegnaTutor(); salva();
  }

  // ---------- «Indietro»: annulla l'ultima azione registrata ----------
  function istantanea() {
    const g = S.g;
    g.annulla.push(JSON.stringify({ b: g.b, turno: g.turno, inizia: g.inizia, dadi: g.dadi, cubo: g.cubo, proprietario: g.proprietario, fase: g.fase, n: g.storia.length, ultima: g.ultima }));
    if (g.annulla.length > 120) g.annulla.shift();
  }
  function indietro() {
    const g = S.g;
    if (!g || !g.annulla.length || T.esame) return;
    if (g.inCassa) { messaggio('La partita è già stata aggiunta alla giornata della Cassa: non si può più annullare.'); return; }
    const x = JSON.parse(g.annulla.pop());
    Object.assign(g, { b: x.b, turno: x.turno, inizia: x.inizia, dadi: x.dadi, cubo: x.cubo, proprietario: x.proprietario, fase: x.fase, ultima: x.ultima });
    g.storia.length = x.n;
    for (const k of ['vincitore', 'punti', 'modo', 'valore', 'tipoCassa', 'fineIl']) delete g[k];
    Object.assign(T, { passi: [], gruppi: [], sel: null, analisiCubo: null, analisiRisposta: null, esame: null });
    dadoPrimo = null;
    if ($('dlgFine').open) $('dlgFine').close('');
    salva();
    riprendiPartita();
    info("Annullata l'ultima azione.");
  }

  // ---------- turni ----------
  function inizia() {
    const g = S.g;
    const basso = document.querySelector('#pannello [data-basso].on');
    S.lati = basso && basso.dataset.basso === 'b' ? ['b', 'a'] : ['a', 'b'];
    const pl = (cassa() || {}).players || { a: 'Claudio', b: 'Roberto' };
    S.nomi = S.lati.map(k => pl[k]);
    S.jacoby = !!($('regJacoby') && $('regJacoby').checked);
    istantanea();
    g.fase = 'apertura';
    messaggio("Tiro d'apertura: chi inizia e con quali dadi?");
    disegna(); salva();
  }
  function inizioTurno() {
    const g = S.g, p = g.turno;
    g.fase = 'preTiro';
    dadoPrimo = null;
    T.analisiCubo = puoRaddoppiare(p) ? sicuro(Motore.cubo(g.b, p, contesto(), PLY_TUTOR)) : null;
    messaggio(`Tocca a ${nome(p)}: inserisci i dadi${puoRaddoppiare(p) ? ' oppure raddoppia' : ''}.`);
    disegna(); salva();
  }
  function inserisciDadi(d) {
    const g = S.g;
    if (g.fase === 'apertura') {
      if (g.inizia === null || g.inizia === undefined) { messaggio('Prima scegli chi inizia.'); return; }
      if (d[0] === d[1]) { messaggio("Nel tiro d'apertura i due dadi sono diversi: se escono uguali si ritira."); return; }
      istantanea();
      g.turno = g.inizia; g.dadi = d; g.fase = 'muovi';
      preparaMossa();
      return;
    }
    if (g.fase !== 'preTiro') return;
    istantanea();
    if (T.analisiCubo) voceCubo({ giocatore: g.turno, tipo: 'cubo', decisione: 'tiro' }, T.analisiCubo, false);
    T.analisiCubo = null;
    g.dadi = d; g.fase = 'muovi';
    preparaMossa();
  }

  // ---------- cubo ----------
  function voceCubo(voce, promessa, haRaddoppiato) {
    const g = S.g;
    Object.assign(voce, { bPrima: R.clona(g.b), cuboVal: g.cubo, prop: g.proprietario, xgidCubo: R.xgid(g.b, voce.giocatore, contesto()) });
    g.storia.push(voce);
    traccia(promessa.then(c => {
      if (!c) { voce.irrilevante = true; return; }
      const conR = Math.min(c.dt, c.dp);
      const err = haRaddoppiato ? Math.max(0, c.nd - conR) : Math.max(0, conR - c.nd);
      // tirare senza raddoppiare quando il raddoppio era chiaramente sbagliato non è una decisione da valutare
      if (!haRaddoppiato && err < 0.02 && Math.abs(conR - c.nd) >= 0.06) { voce.irrilevante = true; return; }
      Object.assign(voce, { errore: err, corretta: GnubgParse.descriviCubo(c), c });
      salva();
    }).catch(e => console.error(e)));
  }
  function voceRisposta(voce, promessa, accetta) {
    const g = S.g;
    Object.assign(voce, { bPrima: R.clona(g.b), cuboVal: g.cubo, prop: g.proprietario, xgidCubo: R.xgid(g.b, 1 - voce.giocatore, contesto()) });
    g.storia.push(voce);
    traccia(promessa.then(c => {
      if (!c) { voce.irrilevante = true; return; }
      Object.assign(voce, { errore: accetta === c.accettare ? 0 : Math.abs(c.dt - c.dp), corretta: c.accettare ? 'Accetta' : 'Passa', c });
      salva();
    }).catch(e => console.error(e)));
  }
  function raddoppia() {
    const g = S.g, p = g.turno;
    if (!puoRaddoppiare(p)) return;
    istantanea();
    const analisi = T.analisiCubo || sicuro(Motore.cubo(g.b, p, contesto(), PLY_TUTOR));
    voceCubo({ giocatore: p, tipo: 'cubo', decisione: 'raddoppio' }, analisi, true);
    T.analisiCubo = null;
    T.analisiRisposta = analisi;
    g.fase = 'risposta';
    messaggio(`${nome(p)} raddoppia a ${g.cubo * 2}: ${nome(1 - p)} tocca il cubo per accettare, oppure passa.`);
    disegna(); salva();
  }
  function rispondi(accetta) {
    const g = S.g, p = g.turno, t = 1 - p; // p ha raddoppiato, t risponde
    if (g.fase !== 'risposta') return;
    istantanea();
    const analisi = T.analisiRisposta || sicuro(Motore.cubo(g.b, p, contesto(), PLY_TUTOR));
    T.analisiRisposta = null;
    voceRisposta({ giocatore: t, tipo: 'risposta', decisione: accetta ? 'accetta' : 'passa' }, analisi, accetta);
    if (!accetta) { fine(p, 1, 'passa'); return; }
    g.cubo *= 2; g.proprietario = t; g.fase = 'preTiro';
    dadoPrimo = null;
    messaggio(`${nome(t)} accetta: il cubo è a ${g.cubo}. ${nome(p)}: inserisci i dadi.`);
    disegna(); salva();
  }

  // ---------- fine ----------
  function fine(v, valore, modo) {
    const g = S.g;
    let mult = valore;
    if (modo === 'uscita' && S.jacoby && g.cubo === 1) mult = 1; // regola Jacoby
    const punti = modo === 'passa' ? g.cubo : mult * g.cubo;
    Object.assign(g, { fase: 'fine', vincitore: v, punti, modo, valore: modo === 'passa' ? 1 : valore, tipoCassa: modo === 'passa' ? 1 : mult, fineIl: new Date().toISOString() });
    T.occupato = false; T.mostra = null; T.legali = null;
    salva(); disegna();
    concludi(g);
  }
  async function concludi(g) {
    await attendiAnalisi(n => messaggio(`${nome(g.vincitore)} vince ${g.punti} punt${g.punti === 1 ? 'o' : 'i'}. Analisi in corso: ancora ${n} decision${n === 1 ? 'e' : 'i'}…`));
    if (S.g !== g) return;
    messaggio(`${nome(g.vincitore)} vince ${g.punti} punt${g.punti === 1 ? 'o' : 'i'}.`);
    salva();
    archivia(g);
    mostraFine();
  }
  function archivia(g) {
    const copia = JSON.parse(JSON.stringify({ ...g, annulla: [] }));
    Object.assign(copia, { nomi: S.nomi.slice(), lati: S.lati.slice(), jacoby: !!S.jacoby, giornata: S.giornata || null, riassunto: riassunto(g) });
    Archivio.metti(copia).then(() => caricaSuGitHub(copia)).catch(e => console.error('Archivio non disponibile', e));
  }
  // segno di "già caricata in questa versione" (cambia se cambia il riassunto o se la partita entra nella Cassa)
  const segno = x => `${JSON.stringify(x.riassunto || null)}|${!!x.inCassa}`;
  async function caricaSuGitHub(copia) {
    if (!copia.riassunto && copia.lati) copia.riassunto = riassunto(copia, copia.lati, copia.jacoby);
    if (!GitHub.attivo() || copia.suGitHub === segno(copia)) return;
    try {
      if (await GitHub.carica({ ...copia, suGitHub: undefined })) {
        copia.suGitHub = segno(copia);
        await Archivio.metti(copia);
        if (S.g && S.g.id === copia.id) { S.g.suGitHub = copia.suGitHub; salva(); }
      }
    } catch (e) { console.warn('Analisi non caricata su GitHub (riproverò):', e.message); }
  }
  // alla partenza: carica su GitHub le partite rimaste indietro (per esempio registrate offline)
  async function recuperaCaricamenti() {
    if (!GitHub.attivo()) return;
    try { for (const x of await Archivio.tutte()) if (x.fase === 'fine') await caricaSuGitHub(x); } catch (e) { /* niente */ }
  }

  // ---------- riassunto per lo storico (statistiche future: andamento dell'errore, rating) ----------
  function riassunto(g, lati = S.lati, jacoby = S.jacoby) {
    const giocatori = {};
    for (const p of [0, 1]) {
      const val = g.storia.filter(v => v.giocatore === p && typeof v.errore === 'number' && !v.irrilevante);
      const mosse = val.filter(v => v.tipo === 'mossa'), cubi = val.filter(v => v.tipo !== 'mossa');
      const somma = a => Math.round(a.reduce((x, v) => x + v.errore, 0) * 10000) / 10000;
      const epm = mosse.length ? somma(mosse) / mosse.length : 0, epc = cubi.length ? somma(cubi) / cubi.length : 0;
      giocatori[lati[p]] = {
        mosse: mosse.length, errMosse: somma(mosse), cubi: cubi.length, errCubi: somma(cubi),
        tasso: val.length ? Math.round(somma(val) / val.length * 10000) / 10 : null, // mEMG per decisione
        rating: mosse.length >= 10 ? ratingStimato(epm, epc) : null,
        gravi: val.filter(v => v.errore >= 0.16).length,
      };
    }
    return { v: 1, inizio: g.inizio, fine: g.fineIl, vincitore: lati[g.vincitore], punti: g.punti, cubo: g.cubo, modo: g.modo, jacoby: !!jacoby, giocatori };
  }

  // ---------- riepilogo ----------
  const decisioniValutate = (g, p) => g.storia.filter(v => v.giocatore === p && typeof v.errore === 'number' && !v.irrilevante);
  function scheda(g, p) {
    const val = decisioniValutate(g, p);
    const mosse = val.filter(v => v.tipo === 'mossa'), cubi = val.filter(v => v.tipo !== 'mossa');
    const somma = a => a.reduce((x, v) => x + v.errore, 0);
    const tot = somma(val);
    const tasso = val.length ? (tot / val.length) * 1000 : 0;
    const r = mosse.length >= 10 ? ratingStimato(somma(mosse) / mosse.length, cubi.length ? somma(cubi) / cubi.length : 0) : null;
    return `<div class="scheda-giocatore"><div class="nome-giocatore">${esc(nome(p))}${p === g.vincitore ? ' 🏆' : ''}</div>` +
      (val.length ? `<div>Decisioni valutate: <b>${val.length}</b></div><div>Errore totale: <b>${num(-tot)}</b></div>` +
        `<div>Tasso d'errore: <b>${tasso.toFixed(1).replace('.', ',')}</b> <span class="muted">(${valutaLivello(tasso)})</span></div>` +
        `<div>Rating stimato: <b>${r === null ? 'servono 10 mosse' : mostraRating(r)}</b></div>` : '<div class="muted">Nessuna decisione valutata.</div>') + '</div>';
  }
  function elencoRivedibili(g) {
    // in ordine di partita: mosse (anche obbligate) e decisioni di cubo con analisi
    return g.storia.map((v, i) => [v, i]).filter(([v]) => v.bPrima && ((v.tipo === 'mossa') || (v.c && !v.irrilevante))).map(([, i]) => i);
  }
  function mostraFine() {
    const g = S.g;
    if (!g || g.fase !== 'fine') return;
    const tipo = g.modo === 'passa' ? `${nome(1 - g.vincitore)} ha passato il raddoppio`
      : g.modo === 'abbandono' ? 'partita chiusa a tavolino' : ['', 'partita semplice', 'gammon', 'backgammon'][g.valore];
    let html = `<h3>${esc(nome(g.vincitore))} vince ${g.punti} punt${g.punti === 1 ? 'o' : 'i'}</h3>` +
      `<p class="muted">${tipo}${g.cubo > 1 ? `, cubo a ${g.cubo}` : ''}${S.jacoby ? ' · regola Jacoby' : ''}.</p>`;
    html += `<div class="due-giocatori">${scheda(g, 0)}${scheda(g, 1)}</div>`;
    // collegamento con la Cassa
    const gior = giornata();
    if (g.inCassa) html += `<p class="cassa-ok">✓ Aggiunta alla giornata del ${esc(dataBreve(g.inCassa.data))} nella Cassa.</p>`;
    else if (gior) html += `<button class="primary block" type="button" data-fine="cassa">Aggiungi alla giornata del ${esc(dataBreve(gior.date))}: +${g.punti} a ${esc(nome(g.vincitore))}</button>`;
    else html += '<p class="muted">Nessuna giornata aperta nella Cassa: aprila per registrare il risultato (l\'analisi resta nell\'archivio).</p>';
    html += '<button class="ghost block" type="button" data-fine="tutta" style="margin-top:10px">Rivedi tutta la partita, mossa per mossa</button>';
    // errori di ciascuno
    const rivedibili = [];
    for (const p of [0, 1]) {
      const errori = decisioniValutate(g, p).filter(v => v.errore >= 0.04).sort((a, b) => b.errore - a.errore);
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
    $('btnAvanti').textContent = 'Nuova partita';
    if (!$('dlgFine').open) { $('dlgFine').returnValue = ''; $('dlgFine').showModal(); }
  }
  // clic nei pulsanti del riepilogo (gli errori li gestisce app.js); true se gestito
  function clicRiepilogo(e) {
    const b = e.target.closest('[data-fine]');
    if (!b) return false;
    if (b.dataset.fine === 'cassa') { aggiungiAllaCassa(); mostraFine(); }
    if (b.dataset.fine === 'tutta') {
      const lista = elencoRivedibili(S.g);
      if (!lista.length) return true;
      $('dlgFine').close('esame');
      apriEsame(lista, 0);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    return true;
  }
  function aggiungiAllaCassa() {
    const g = S.g;
    if (!g || g.fase !== 'fine' || g.inCassa) return;
    const c = cassa();
    const s = c && c.sessions && (c.sessions.find(x => x.id === S.giornata && !x.closed) || c.sessions.find(x => !x.closed));
    if (!s) { messaggio('Nessuna giornata aperta nella Cassa.'); return; }
    // stesso formato delle partite inserite a mano nella Cassa, più il collegamento all'analisi
    s.games.push({ id: uid(), winner: S.lati[g.vincitore], points: g.punti, tipo: g.tipoCassa || 1, cubo: g.cubo, analisi: g.id, stat: riassunto(g) });
    const ora = new Date().toISOString();
    s.mod = ora; c.updatedAt = ora;
    localStorage.setItem(CASSA, JSON.stringify(c));
    const meta = leggiLS(META) || { dirty: false, last: null };
    meta.dirty = true;
    localStorage.setItem(META, JSON.stringify(meta));
    g.inCassa = { sessione: s.id, data: s.date };
    salva(); archivia(g);
    messaggio(`Aggiunta alla giornata del ${dataBreve(s.date)}: +${g.punti} a ${nome(g.vincitore)}.`);
  }

  // ---------- termina a tavolino ----------
  const scelta = { chi: 0, tipo: 1 };
  function apriTermina() {
    scelta.chi = S.g.turno === null ? 0 : S.g.turno; scelta.tipo = 1;
    disegnaTermina();
    $('dlgTermina').returnValue = '';
    $('dlgTermina').showModal();
  }
  function disegnaTermina() {
    $('terminaChi').innerHTML = [0, 1].map(p => `<button type="button" data-chi="${p}" class="${scelta.chi === p ? 'on' : ''}">${esc(nome(p))}</button>`).join('');
    $('terminaTipo').innerHTML = [[1, 'Semplice'], [2, 'Gammon'], [3, 'Backgammon']].map(([v, l]) => `<button type="button" data-tipo="${v}" class="${scelta.tipo === v ? 'on' : ''}">${l}</button>`).join('');
    const pt = scelta.tipo * S.g.cubo;
    $('terminaPunti').textContent = `${nome(scelta.chi)} vince ${scelta.tipo} × ${S.g.cubo} = ${pt} punt${pt === 1 ? 'o' : 'i'}`;
  }

  // ---------- archivio ----------
  async function apriArchivio() {
    const box = $('archivioLista');
    box.innerHTML = '<p class="muted">Carico…</p>';
    $('dlgArchivio').showModal();
    let tutte = [];
    try { tutte = await Archivio.tutte(); } catch (e) { box.innerHTML = '<p class="muted">Archivio non disponibile su questo dispositivo.</p>'; return; }
    tutte.sort((a, b) => (b.fineIl || b.inizio).localeCompare(a.fineIl || a.inizio));
    if (!tutte.length) { box.innerHTML = '<p class="muted">Nessuna partita registrata su questo dispositivo.</p>'; return; }
    box.innerHTML = '<ul class="errori-partita">' + tutte.map(x => {
      const d = new Date(x.fineIl || x.inizio).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
      return `<li class="cliccabile" data-id="${esc(x.id)}"><b>${d}</b> · ${esc(x.nomi[0])} – ${esc(x.nomi[1])}<br>` +
        `<span class="muted">vince ${esc(x.nomi[x.vincitore])} ${x.punti} punt${x.punti === 1 ? 'o' : 'i'}${x.inCassa ? ' · nella Cassa' : ''}</span></li>`;
    }).join('') + '</ul>';
  }
  async function apriDallArchivio(id) {
    let x = null;
    try { x = await Archivio.leggi(id); } catch (e) { /* niente */ }
    if (!x && GitHub.attivo()) {
      messaggio("Scarico l'analisi dal repo…");
      try { x = await GitHub.scarica(id); if (x) { x.suGitHub = segno(x); await Archivio.metti(x); } } catch (e) { x = null; }
    }
    if (!x) {
      if (!S.g) S.g = nuovaG();
      riprendiPartita();
      messaggio(GitHub.attivo() ? 'Analisi non trovata né qui né nel repo (forse non è ancora stata caricata dal telefono che l\'ha registrata).'
        : 'Questa analisi non è su questo dispositivo: collega GitHub nella Cassa per ritrovarla anche qui.');
      return;
    }
    const g = S.g;
    if (g && !['setup', 'fine'].includes(g.fase) && g.storia.length && !confirm('Aprire la partita archiviata? La registrazione in corso andrà persa.')) { riprendiPartita(); return; }
    S.g = { ...x, annulla: [] };
    S.nomi = x.nomi; S.lati = x.lati; S.jacoby = x.jacoby; S.giornata = x.giornata;
    Object.assign(T, { esame: null, anteprima: null, legali: null });
    T.cachePerche.clear();
    if ($('dlgArchivio').open) $('dlgArchivio').close();
    salva();
    disegna(); disegnaTutor();
    messaggio(`${nome(x.vincitore)} vince ${x.punti} punt${x.punti === 1 ? 'o' : 'i'} (partita archiviata).`);
    mostraFine();
  }

  // ---------- interfaccia sotto la tavola ----------
  const faccia = n => {
    const pos = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] }[n];
    return `<svg viewBox="-20 -20 40 40" aria-label="${n}"><rect x="-17" y="-17" width="34" height="34" rx="7" fill="#fffaf0" stroke="#6b5c45" stroke-width="2"/>` +
      pos.map(([a, b]) => `<circle cx="${a * 9}" cy="${b * 9}" r="3.6" fill="#2a2724"/>`).join('') + '</svg>';
  };
  function tastierino(titolo) {
    return `<div class="tastierino"><div class="tastierino-titolo">${titolo}` +
      `<span class="muted">${dadoPrimo ? ` · primo dado: ${dadoPrimo} <button type="button" class="link" data-azzera="1">cambia</button>` : ' · tocca due facce (per un doppio la stessa due volte)'}</span></div>` +
      `<div class="facce">${[1, 2, 3, 4, 5, 6].map(n => `<button type="button" data-dado="${n}" class="${dadoPrimo === n ? 'on' : ''}">${faccia(n)}</button>`).join('')}</div></div>`;
  }
  function htmlSetup() {
    const gior = giornata();
    const pl = (cassa() || {}).players || { a: 'Claudio', b: 'Roberto' };
    const basso = (S.lati || ['a', 'b'])[0];
    return `<div class="card setup"><h2>Nuova partita da registrare</h2>` +
      (gior ? `<p class="small">Giornata della Cassa: <b>${esc(dataBreve(gior.date))}</b>. A fine partita il risultato si aggiunge lì.</p>`
        : '<p class="small muted">Nessuna giornata aperta nella Cassa: potete analizzare la partita, ma per registrarne il risultato aprite prima la giornata.</p>') +
      `<label class="f">In basso sulla tavola (pedine chiare)</label>` +
      `<div class="seg">${['a', 'b'].map(k => `<button type="button" data-basso="${k}" class="${basso === k ? 'on' : ''}">${esc(pl[k])}</button>`).join('')}</div>` +
      `<label class="check"><input type="checkbox" id="regJacoby"${S.jacoby ? ' checked' : ''}> Regola Jacoby (gammon validi solo a cubo girato)</label>` +
      `<button type="button" class="primary block" data-a="inizia" style="margin-top:14px">Inizia la registrazione</button>` +
      `<p class="nota">Inserite i dadi veri e le mosse di entrambi sulla tavola. Durante la partita non compare nessun giudizio: l'analisi di gnubg lavora in sottofondo e la vedete alla fine.</p></div>`;
  }
  function azioni() {
    const g = S.g, box = $('azioni'), pan = $('pannello');
    if (T.esame && g && g.fase !== 'fine') { // si sta guardando il passato a partita in corso
      box.innerHTML = '<button class="primary" data-a="torna">◀ Torna alla partita</button>';
      pan.innerHTML = '';
      return;
    }
    const b = [];
    const btn = (testo, a, cls = '', dis = false) => b.push(`<button class="${cls}" data-a="${a}"${dis ? ' disabled' : ''}>${testo}</button>`);
    let pannello = '';
    if (!g || g.fase === 'setup') pannello = htmlSetup();
    else if (g.fase === 'apertura') {
      pannello = `<div class="card"><div class="tastierino-titolo">Tiro d'apertura: chi inizia?</div>` +
        `<div class="seg">${[0, 1].map(p => `<button type="button" data-inizia="${p}" class="${g.inizia === p ? 'on' : ''}">${esc(nome(p))}</button>`).join('')}</div>` +
        tastierino('Dadi del tiro d\'apertura') + '</div>';
    } else if (g.fase === 'preTiro') {
      if (puoRaddoppiare(g.turno)) btn(`${esc(nome(g.turno))} raddoppia a ${g.cubo * 2}`, 'raddoppiaR', 'ghost');
      pannello = `<div class="card">${tastierino(`Dadi di ${esc(nome(g.turno))}`)}</div>`;
    } else if (g.fase === 'muovi') {
      if (T.legali && T.legali.lunghezza) {
        btn('Annulla', 'annulla', 'ghost', !T.passi.length || T.occupato);
        btn('Conferma', 'conferma', 'primary', !mossaCompleta() || T.occupato);
      } else btn('Nessuna mossa possibile…', 'niente', 'ghost', true);
    } else if (g.fase === 'risposta') {
      const t = 1 - g.turno;
      btn(`${esc(nome(t))} passa`, 'passaR', 'ghost');
      btn(`${esc(nome(t))} accetta`, 'accettaR', 'primary');
    } else if (g.fase === 'fine') {
      btn(T.esame ? '◀ Riepilogo' : 'Riepilogo', 'riepilogoR', 'ghost');
      btn('Nuova partita', 'nuovaR', 'primary');
    }
    box.innerHTML = b.join('');
    if (g && !['setup', 'fine'].includes(g.fase)) {
      pannello += `<div class="riga-secondaria"><button type="button" class="ghost" data-a="indietro"${g.annulla.length ? '' : ' disabled'}>↶ Indietro</button>` +
        `<button type="button" class="ghost" data-a="termina">Termina partita…</button></div>`;
    }
    pan.innerHTML = pannello;
  }
  function infoTavola(b) {
    const gior = giornata();
    $('sottotitolo').textContent = (T.motorePronto ? '' : 'Carico il motore… · ') + `${nome(0)} (in basso) – ${nome(1)}` + (gior ? ` · giornata ${dataBreve(gior.date)}` : '');
    const g = S.g;
    const v = T.esame && g ? g.storia[T.esame.indice] : null; // nel riesame: il cubo di quel momento
    const cubo = v && v.cuboVal ? v.cuboVal : g && g.cubo, prop = v && v.prop !== undefined ? v.prop : g && g.proprietario;
    $('punteggio').innerHTML = g && g.fase !== 'setup' ? `Cubo: <b>${cubo}</b>${prop >= 0 ? ` (di ${esc(nome(prop))})` : ''}` : '';
    if (b) $('pip').textContent = `Pip: ${nome(0)} ${R.pip(b, 0)} · ${nome(1)} ${R.pip(b, 1)}`;
  }

  // ---------- eventi della pagina ----------
  const comandi = {
    inizia, raddoppiaR: raddoppia, accettaR: () => rispondi(true), passaR: () => rispondi(false),
    indietro, termina: apriTermina, riepilogoR: () => { chiudiEsame(); mostraFine(); }, nuovaR: nuova,
  };
  function collega() {
    on('pannello', 'click', e => {
      const el = e.target.closest('button');
      if (!el || el.disabled) return;
      const g = S.g;
      if (el.dataset.a && comandi[el.dataset.a]) { comandi[el.dataset.a](); return; }
      if (el.dataset.basso) { for (const x of document.querySelectorAll('#pannello [data-basso]')) x.classList.toggle('on', x === el); return; }
      if (el.dataset.inizia !== undefined) { g.inizia = +el.dataset.inizia; azioni(); return; }
      if (el.dataset.azzera) { dadoPrimo = null; azioni(); return; }
      if (el.dataset.dado) {
        const n = +el.dataset.dado;
        if (dadoPrimo === null) { dadoPrimo = n; azioni(); return; }
        const d = [dadoPrimo, n];
        dadoPrimo = null;
        inserisciDadi(d);
        if (S.g.fase === 'apertura' || S.g.fase === 'preTiro') azioni();
      }
    });
    on('pannello', 'change', e => { if (e.target.id === 'regJacoby') S.jacoby = e.target.checked; });
    on('terminaChi', 'click', e => { const b = e.target.closest('[data-chi]'); if (b) { scelta.chi = +b.dataset.chi; disegnaTermina(); } });
    on('terminaTipo', 'click', e => { const b = e.target.closest('[data-tipo]'); if (b) { scelta.tipo = +b.dataset.tipo; disegnaTermina(); } });
    on('dlgTermina', 'close', () => {
      if ($('dlgTermina').returnValue !== 'ok' || !S.g || ['setup', 'fine'].includes(S.g.fase)) return;
      istantanea();
      fine(scelta.chi, scelta.tipo, 'abbandono');
    });
    on('btnArchivio', 'click', apriArchivio);
    on('archivioLista', 'click', e => { const li = e.target.closest('li[data-id]'); if (li) apriDallArchivio(li.dataset.id); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', collega); else collega();

  return { avvio, nome, istantanea, traccia, inizioTurno, fine, mostraFine, clicRiepilogo, azioni, info: infoTavola, comandi, nuova, recuperaCaricamenti, apri: apriDallArchivio, riarchivia: () => { if (S.g && S.g.fase === 'fine') archivia(S.g); } };
})();
