// Elo personale (rating stile FIBS) del giocatore contro il bot: storico nel browser, esporta/importa su file.
// Ogni match finito (nel money: ogni partita, come match a 1 punto) aggiorna il rating con la formula di FIBS:
//   P(vittoria) = 1 / (1 + 10^((Ravv − Rtuo)·√N / 2000))
//   variazione  = 4·√N · fattore esperienza · (risultato − P)
// con N la lunghezza del match e fattore esperienza = max(1, 5 − esperienza/100) (i primi 400 punti giocati
// muovono di più il rating, come su FIBS). Il rating del bot è quello stimato del suo livello e non cambia.
// Si salvano i dati dei match, non il rating: il rating si ricalcola sempre dallo storico, in ordine di data,
// così un'importazione che aggiunge match vecchi lo rimette a posto.
const Elo = (() => {
  const CHIAVE = 'bg-elo-v1';
  const INIZIO = 1500;
  const vuoto = () => ({ versione: 1, nome: '', voci: [] });
  function leggi() {
    try { const d = JSON.parse(localStorage.getItem(CHIAVE)); return d && Array.isArray(d.voci) ? d : vuoto(); } catch (e) { return vuoto(); }
  }
  let D = leggi();
  const scrivi = () => { try { localStorage.setItem(CHIAVE, JSON.stringify(D)); } catch (e) { /* memoria non disponibile */ } };

  const probVittoria = (r, avv, n) => 1 / (1 + 10 ** (((avv - r) * Math.sqrt(n)) / 2000));
  // lo storico con il rating prima e dopo ogni match
  function calcola() {
    let r = INIZIO, esp = 0;
    return D.voci.slice().sort((a, b) => a.data.localeCompare(b.data)).map(v => {
      const n = v.lunghezza || 1;
      const p = probVittoria(r, v.avv, n);
      const k = 4 * Math.sqrt(n) * Math.max(1, 5 - esp / 100);
      const prima = r;
      r += k * ((v.vinto ? 1 : 0) - p);
      esp += n;
      return { ...v, prima, dopo: r, delta: r - prima, prob: p, esperienza: esp };
    });
  }
  const attuale = () => { const s = calcola(); return s.length ? s[s.length - 1].dopo : INIZIO; };
  const esperienza = () => { const s = calcola(); return s.length ? s[s.length - 1].esperienza : 0; };

  // v: { tipo: 'match'|'money', lunghezza, livello, nomeLivello, avv, punti: [tu, bot], vinto, mosse, errMosse, cubi, errCubi, auto? } (auto: decisioni prese dal pilota automatico)
  function registra(v) {
    const voce = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), data: new Date().toISOString(), ...v };
    D.voci.push(voce);
    scrivi();
    return calcola().find(x => x.id === voce.id);
  }

  // ---------- esporta / importa ----------
  function esporta() {
    const oggi = new Date().toISOString().slice(0, 10);
    const nome = (D.nome || 'giocatore').replace(/[^\w-]+/g, '_');
    const file = { app: 'backgammon-tutor', tipo: 'elo', versione: 1, nome: D.nome, esportato: new Date().toISOString(), rating: Math.round(attuale()), voci: D.voci };
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `elo-${nome}-${oggi}.json` });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  // unisce le voci del file a quelle presenti (le stesse voci non si duplicano); restituisce quante sono nuove
  function importa(testo) {
    let f;
    try { f = JSON.parse(testo); } catch (e) { throw new Error('il file non è un JSON valido'); }
    if (!f || f.tipo !== 'elo' || !Array.isArray(f.voci)) throw new Error("il file non è un'esportazione dell'Elo di Backgammon Tutor");
    const valida = v => v && typeof v.id === 'string' && typeof v.data === 'string' && typeof v.avv === 'number' && typeof v.vinto === 'boolean';
    const ids = new Set(D.voci.map(v => v.id));
    const nuove = f.voci.filter(v => valida(v) && !ids.has(v.id));
    D.voci.push(...nuove);
    if (!D.nome && f.nome) D.nome = String(f.nome).slice(0, 40);
    scrivi();
    return { nuove: nuove.length, scartate: f.voci.length - nuove.length };
  }
  function azzera() { D = vuoto(); scrivi(); }

  // ---------- finestra «Il mio Elo» ----------
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const intero = x => Math.round(x).toString();
  const segno = x => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1).replace('.', ',');
  const giorno = iso => new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: '2-digit' });
  const giornoBreve = iso => new Date(iso).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const ratingErrori = v => {
    if (!v.mosse || v.mosse < 10) return null;
    const n = v.lunghezza || 7;
    return Math.round(2050 - (8798 + 25526 / n) * (v.errMosse / v.mosse) - (863 - 519 / n) * (v.cubi ? v.errCubi / v.cubi : 0));
  };
  const descriviMatch = v => (v.tipo === 'money' ? 'money' : `match a ${v.lunghezza}`);
  const matchBreve = v => (v.tipo === 'money' ? 'money' : `${v.lunghezza} pt`);

  // andamento del rating: una sola serie (nessuna legenda, il titolo la nomina), riga tratteggiata a 1500
  function grafico(s) {
    if (s.length < 2) return '<p class="nota" style="margin-top:4px">Il grafico compare dal secondo match.</p>';
    const W = 480, H = 170, sx = 36, dx = 10, su = 10, giu = 22;
    const valori = [INIZIO, ...s.map(v => v.dopo)];
    let lo = Math.min(...valori), hi = Math.max(...valori);
    const margine = Math.max(10, (hi - lo) * 0.12); lo -= margine; hi += margine;
    const x = i => sx + (i * (W - sx - dx)) / (valori.length - 1);
    const y = r => su + ((hi - r) * (H - su - giu)) / (hi - lo);
    const passo = [10, 20, 25, 50, 100, 200].find(p => (hi - lo) / p <= 5) || 500;
    let griglia = '';
    for (let t = Math.ceil(lo / passo) * passo; t <= hi; t += passo)
      griglia += `<line x1="${sx}" x2="${W - dx}" y1="${y(t)}" y2="${y(t)}" class="g-griglia"/><text x="${sx - 6}" y="${y(t) + 4}" text-anchor="end" class="g-asse">${t}</text>`;
    const base = INIZIO >= lo && INIZIO <= hi ? `<line x1="${sx}" x2="${W - dx}" y1="${y(INIZIO)}" y2="${y(INIZIO)}" class="g-base"/>` : '';
    const linea = valori.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r).toFixed(1)}`).join(' ');
    const ultimo = valori.length - 1;
    const punti = s.map((v, i) => {
      const cx = x(i + 1), cy = y(v.dopo);
      const titolo = `${giorno(v.data)} · ${descriviMatch(v)} contro ${v.nomeLivello} (${v.avv}) · ${v.vinto ? 'vinto' : 'perso'} ${v.punti[0]}-${v.punti[1]} · Elo ${intero(v.dopo)} (${segno(v.delta)})`;
      return `<g class="g-punto"><title>${esc(titolo)}</title><circle cx="${cx}" cy="${cy}" r="11" class="g-area"/>` +
        (i + 1 === ultimo || s.length <= 30 ? `<circle cx="${cx}" cy="${cy}" r="${i + 1 === ultimo ? 4.5 : 3}" class="g-segno"/>` : '') + '</g>';
    }).join('');
    const etichette = `<text x="${sx}" y="${H - 6}" class="g-asse">${giorno(s[0].data)}</text><text x="${W - dx}" y="${H - 6}" text-anchor="end" class="g-asse">${giorno(s[s.length - 1].data)}</text>`;
    return `<svg class="grafico-elo" viewBox="0 0 ${W} ${H}" role="img" aria-label="Andamento del tuo Elo, da ${INIZIO} a ${intero(valori[ultimo])} in ${s.length} match">` +
      griglia + base + `<path d="${linea}" class="g-linea"/>` + punti + etichette + '</svg>';
  }

  function disegna() {
    const s = calcola();
    const r = s.length ? s[s.length - 1].dopo : INIZIO;
    const esp = s.length ? s[s.length - 1].esperienza : 0;
    const vinti = s.filter(v => v.vinto).length;
    const conErrori = s.map(ratingErrori).filter(x => x !== null);
    let html = `<div class="elo-testa"><div><div class="elo-numero">${intero(r)}</div><div class="muted">il tuo Elo</div></div>` +
      `<div class="elo-dati"><div><b>${s.length}</b> match · <b>${vinti}</b> vinti</div><div>esperienza <b>${esp}</b> punti${esp < 400 ? ' <span class="muted">(sotto 400 il rating si muove di più)</span>' : ''}</div>` +
      (conErrori.length ? `<div>rating dagli errori: <b>≈ ${Math.round(conErrori.reduce((a, b) => a + b, 0) / conErrori.length)}</b> <span class="muted">(media di ${conErrori.length} match)</span></div>` : '') + '</div></div>';
    html += '<h4 class="titolo-appro">Andamento</h4>' + grafico(s);
    html += '<h4 class="titolo-appro">Storico</h4>';
    html += s.length
      ? '<div class="tabella-elo"><table class="lista-mosse"><thead><tr><th>Data</th><th>Match</th><th>Bot</th><th class="num">Ris.</th><th class="num">Elo</th><th class="num">Errori</th></tr></thead><tbody>' +
        s.slice().reverse().map(v => {
          const re = ratingErrori(v);
          return `<tr title="${esc(`${giorno(v.data)} · ${descriviMatch(v)} contro ${v.nomeLivello} (${v.avv}) · probabilità di vincere ${Math.round(v.prob * 100)}%`)}"><td>${giornoBreve(v.data)}</td><td>${matchBreve(v)}</td><td>${esc(v.nomeLivello)} <span class="muted">${v.avv}</span></td>` +
            `<td class="num">${v.vinto ? '✓' : '✗'} ${v.punti[0]}-${v.punti[1]}</td><td class="num">${intero(v.dopo)} <span class="${v.delta >= 0 ? 'su' : 'giu'}">${segno(v.delta)}</span></td>` +
            `<td class="num muted">${re === null ? '—' : re}</td></tr>`;
        }).join('') + '</tbody></table></div>'
      : '<p class="vuoto">Nessun match ancora: l\'Elo si aggiorna alla fine di ogni match (nel money, di ogni partita).</p>';
    html += '<p class="nota">Formula di FIBS: si parte da 1500; vincere contro un avversario più forte, o in un match lungo, fa guadagnare di più. ' +
      'Il bot ha il rating stimato del suo livello. I match abbandonati non contano; nel money ogni partita vale come un match a 1 punto. ' +
      '«Errori» è il rating stimato dagli errori del match (con almeno 10 mosse valutate dal tutor).</p>';
    document.getElementById('eloCorpo').innerHTML = html;
    document.getElementById('eloNome').value = D.nome || '';
  }
  function apri() { disegna(); document.getElementById('eloMsg').textContent = ''; document.getElementById('dlgElo').showModal(); }

  function collega() {
    const $ = id => document.getElementById(id);
    if (!$('dlgElo')) return;
    $('eloNome').addEventListener('change', () => { D.nome = $('eloNome').value.trim().slice(0, 40); scrivi(); });
    $('eloEsporta').addEventListener('click', () => {
      if (!D.voci.length) { $('eloMsg').textContent = 'Non ci sono ancora match da esportare.'; return; }
      esporta(); $('eloMsg').textContent = 'File salvato nei download.';
    });
    $('eloImporta').addEventListener('click', () => $('eloFile').click());
    $('eloFile').addEventListener('change', async () => {
      const f = $('eloFile').files[0];
      $('eloFile').value = '';
      if (!f) return;
      try {
        const r = importa(await f.text());
        disegna();
        $('eloMsg').textContent = r.nuove ? `Importati ${r.nuove} match${r.scartate ? ` (${r.scartate} già presenti o non validi)` : ''}.` : 'Nessun match nuovo nel file.';
        document.dispatchEvent(new Event('elo-cambiato'));
      } catch (e) { $('eloMsg').textContent = 'Importazione non riuscita: ' + e.message + '.'; }
    });
    $('eloAzzera').addEventListener('click', () => {
      if (!D.voci.length || !confirm('Cancellare tutto lo storico dell\'Elo da questo browser? Conviene esportarlo prima.')) return;
      azzera(); disegna(); $('eloMsg').textContent = 'Storico cancellato.';
      document.dispatchEvent(new Event('elo-cambiato'));
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', collega); else collega();

  return { registra, attuale, esperienza, calcola, apri, importa, esporta, probVittoria, nome: () => D.nome || '' };
})();
