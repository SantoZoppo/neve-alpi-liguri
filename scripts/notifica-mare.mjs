// Manda un messaggio su Telegram quando arrivano onde buone negli spot del sito mare.
// Lo esegue GitHub ogni 2 ore insieme alle previsioni neve (vedi .github/workflows/aggiorna.yml).
// Onda = valore di mezzo dei 4 modelli, come in mare.html di neve-mare.
// Ricorda cosa ha già mandato in data/notifiche-mare.json, così non ripete gli stessi messaggi.
import { readFile, writeFile } from 'node:fs/promises';

// ---- Impostazioni facili da cambiare ----
const SOGLIA_M = 1.0;     // avvisa se di giorno l'onda arriva almeno a tanti metri
const ORE_MIN = 2;        // ...per almeno tante ore
const AUMENTO_M = 0.5;    // riavvisa lo stesso giorno solo se l'onda cresce di almeno tanto
const SITO = 'https://santozoppo.github.io/neve-mare/mare.html';
// -----------------------------------------

// Stessi spot e modelli di mare.html
const SPOTS = [
  { id: 'tre', n: 'Tre Ponti', lat: 43.808, lon: 7.81 },
  { id: 'bussana', n: 'Bussana', lat: 43.8195, lon: 7.8386 },
  { id: 'imperia', n: 'Imperia', lat: 43.875, lon: 8.0212 },
  { id: 'andora', n: 'Andora', lat: 43.9496, lon: 8.1532 },
];
const MODS = ['meteofrance_wave', 'ecmwf_wam025', 'dwd_ewam', 'ncep_gfswave025'];
const FILE = 'data/notifiche-mare.json';

const token = process.env.TELEGRAM_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
const prova = process.env.PROVA === 'true';
if (!token || !chat) { console.log('Telegram non configurato: nessun messaggio.'); process.exit(0); }

const med = a => { a = a.filter(x => x != null).sort((p, q) => p - q); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const nf = v => v.toFixed(1).replace('.', ',');
const oggi = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const adesso = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Rome' }).slice(0, 13).replace(' ', 'T'); // AAAA-MM-GGTHH
const GIORNI = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const giorno = d => { const x = new Date(d + 'T12:00:00Z'); return `${GIORNI[x.getUTCDay()]} ${x.getUTCDate()}/${x.getUTCMonth() + 1}`; };

// Alba e tramonto (ora italiana, in ore decimali) calcolati per il giorno e il posto.
// Un'ora conta solo se c'è luce dall'inizio alla fine (un quarto d'ora di tolleranza).
function sole(d, lat, lon) {
  const t = new Date(d + 'T12:00:00Z'), n = (t - Date.UTC(t.getUTCFullYear(), 0, 0)) / 864e5;
  const g = 2 * Math.PI / 365 * (n - 1), rad = Math.PI / 180;
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const H = Math.acos(Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(dec)) - Math.tan(lat * rad) * Math.tan(dec)) / rad;
  const fuso = +new Date(d + 'T12:00:00Z').toLocaleString('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', hour12: false }) - 12;
  const mezzodi = 12 - lon / 15 - eqt / 60 + fuso;
  return [mezzodi - H / 15, mezzodi + H / 15];
}

async function onde(s) {
  const url = 'https://marine-api.open-meteo.com/v1/marine?' + new URLSearchParams({
    latitude: s.lat, longitude: s.lon, timezone: 'Europe/Rome', forecast_days: '7',
    hourly: 'wave_height,wave_period', models: MODS.join(','),
  });
  const r = await fetch(url);
  if (!r.ok) throw new Error('errore ' + r.status);
  const h = (await r.json()).hourly, giorni = {};
  h.time.forEach((t, i) => {
    const d = t.slice(0, 10), ora = +t.slice(11, 13);
    const [alba, tramonto] = sole(d, s.lat, s.lon);
    if (t.slice(0, 13) < adesso || ora < alba - 0.25 || ora + 1 > tramonto + 0.25) return;
    const v = med(MODS.map(m => h['wave_height_' + m]?.[i])), p = med(MODS.map(m => h['wave_period_' + m]?.[i]));
    if (v == null) return;
    const g = giorni[d] ||= { max: 0, ore: 0 };
    if (v >= SOGLIA_M) g.ore++;
    if (v > g.max) Object.assign(g, { max: v, per: p, ora });
  });
  return giorni;
}

let stato = {};
try { stato = JSON.parse(await readFile(FILE, 'utf8')); } catch { /* prima volta */ }
for (const k of Object.keys(stato)) if (k.split('|')[1] < oggi) delete stato[k];

const perSpot = SPOTS.map(() => []);
for (const [n, s] of SPOTS.entries()) {
  let giorni;
  try { giorni = await onde(s); } catch (e) { console.warn('Onde non disponibili per', s.n, e.message); continue; }
  if (prova) perSpot[n] = Object.entries(giorni).slice(0, 3).filter(([, g]) => g.max >= SOGLIA_M).map(([d, g]) => `   ▸ ${giorno(d)} · fino a <b>${nf(g.max)} m</b>`);
  for (const [d, g] of Object.entries(giorni)) {
    const k = `${s.id}|${d}`, prima = stato[k], m = Math.round(g.max * 10) / 10;
    if (g.ore >= ORE_MIN && (prima == null || m >= prima + AUMENTO_M)) {
      if (!prova) perSpot[n].push(`   ▸ ${giorno(d)} · fino a <b>${nf(m)} m</b>` + (g.per ? ` · ${Math.round(g.per)} s` : '') + ` · verso le ${g.ora}` + (prima != null ? ` <i>(prima ${nf(prima)})</i>` : ''));
      stato[k] = m;
    } else if (prima != null && g.ore === 0 && m < SOGLIA_M - 0.3) {
      if (!prova) perSpot[n].push(`   ▸ ${giorno(d)} · <s>${nf(prima)} m</s> ora solo ${nf(m)} m`);
      delete stato[k];
    }
  }
}

const blocchi = perSpot.map((r, i) => r.length ? `🏄 <b>${SPOTS[i].n}</b>\n${r.join('\n')}` : '').filter(Boolean);
if (prova && !blocchi.length) blocchi.push(`Nessuna onda sopra ${nf(SOGLIA_M)} m nei prossimi 3 giorni.`);
if (!blocchi.length) console.log('Nessuna novità da mandare.');
else {
  const testo = (prova ? '🔔 <b>PROVA MARE · il bot funziona!</b>\nOnde buone nei prossimi 3 giorni:' : '🌊 <b>ONDE IN ARRIVO</b>') + '\n\n'
    + blocchi.join('\n\n')
    + `\n\n<i>Solo ore con luce (alba-tramonto), valore di mezzo di 4 modelli</i>\n👉 <a href="${SITO}">${SITO.replace(/^https:\/\//, '')}</a>`;
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chat, text: testo, parse_mode: 'HTML', disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [[{ text: '🌊 Apri le previsioni mare', url: SITO }]] },
    }),
  });
  if (!r.ok) { console.error('Telegram ha risposto', r.status, await r.text()); process.exit(1); }
  console.log('Messaggio mandato:\n' + testo);
}
await writeFile(FILE, JSON.stringify(stato, null, 1));
