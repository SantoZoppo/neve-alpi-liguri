// Manda un messaggio su Telegram quando arrivano onde buone negli spot del sito mare.
// Lo esegue GitHub ogni 2 ore insieme alle previsioni neve (vedi .github/workflows/aggiorna.yml).
// Onda = valore di mezzo dei 4 modelli, come in mare.html di neve-mare.
// Ricorda cosa ha già mandato in data/notifiche-mare.json, così non ripete gli stessi messaggi.
import { readFile, writeFile } from 'node:fs/promises';

// ---- Impostazioni facili da cambiare ----
const SOGLIA_M = 1.0;     // avvisa se di giorno l'onda arriva almeno a tanti metri
const ORE_MIN = 2;        // ...per almeno tante ore
const AUMENTO_M = 0.5;    // riavvisa lo stesso giorno solo se l'onda cresce di almeno tanto
const ORE_GIORNO = [8, 17]; // conta solo le ore di luce (dalle 8 alle 17)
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
    if (t.slice(0, 13) < adesso || ora < ORE_GIORNO[0] || ora > ORE_GIORNO[1]) return;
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

const nuove = [], tolte = [], riassunto = [];
for (const s of SPOTS) {
  let giorni;
  try { giorni = await onde(s); } catch (e) { console.warn('Onde non disponibili per', s.n, e.message); continue; }
  riassunto.push(`${s.n}: ` + (Object.entries(giorni).slice(0, 3).map(([d, g]) => `${giorno(d)} ${nf(g.max)} m`).join(', ') || 'nessun dato'));
  for (const [d, g] of Object.entries(giorni)) {
    const k = `${s.id}|${d}`, prima = stato[k], m = Math.round(g.max * 10) / 10;
    if (g.ore >= ORE_MIN && (prima == null || m >= prima + AUMENTO_M)) {
      nuove.push(`🌊 <b>${s.n}</b>: ${giorno(d)} fino a <b>${nf(m)} m</b>` + (g.per ? `, periodo ${Math.round(g.per)} s` : '') + `, verso le ${g.ora}` + (prima != null ? ` (prima ${nf(prima)} m)` : ''));
      stato[k] = m;
    } else if (prima != null && g.ore === 0 && m < SOGLIA_M - 0.3) {
      tolte.push(`➖ <b>${s.n}</b>: ${giorno(d)} ora solo ${nf(m)} m (prima ${nf(prima)} m)`);
      delete stato[k];
    }
  }
}

let righe = [...nuove, ...tolte];
if (prova) righe = ['🔔 Prova mare: il bot funziona!', '', 'Onda più alta di giorno, prossimi 3 giorni:', ...riassunto, ...(righe.length ? ['', ...righe] : [])];
else if (!righe.length) console.log('Nessuna novità da mandare.');

if (righe.length) {
  const testo = (prova ? '' : '🏄 <b>Novità mare</b>\n\n') + righe.join('\n') + `\n\n<a href="${SITO}">Apri il sito mare</a>`;
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text: testo, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  if (!r.ok) { console.error('Telegram ha risposto', r.status, await r.text()); process.exit(1); }
  console.log('Messaggio mandato:\n' + testo);
}
await writeFile(FILE, JSON.stringify(stato, null, 1));
