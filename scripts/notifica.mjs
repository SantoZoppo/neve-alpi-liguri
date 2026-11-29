// Manda un messaggio su Telegram quando ICON prevede neve nelle località.
// Lo esegue GitHub dopo aver scaricato le previsioni (vedi .github/workflows/aggiorna.yml).
// Ricorda cosa ha già mandato in data/notifiche.json, così non ripete gli stessi messaggi.
// Serve che nei Secrets del repository ci siano TELEGRAM_TOKEN e TELEGRAM_CHAT_ID:
// se mancano, lo script non fa niente.
import { readFile, writeFile } from 'node:fs/promises';

// ---- Impostazioni facili da cambiare ----
const SOGLIA_CM = 5;      // avvisa se in un giorno ICON prevede almeno tanti cm
const AUMENTO_CM = 5;     // riavvisa lo stesso giorno solo se la neve aumenta di almeno tanti cm
const SITO = 'https://santozoppo.github.io/neve-alpi-liguri/';
// -----------------------------------------

// Stesso ordine di PLACES in aggiorna.mjs / index.html
const NOMI = ['Garessio 2000', 'Monesi', "Colle d'Oggia", 'Colle del Turini'];
const ICON = 1; // posizione di icon_seamless in MODELS
const FILE = 'data/notifiche.json';

const token = process.env.TELEGRAM_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
const prova = process.env.PROVA === 'true';
if (!token || !chat) { console.log('Telegram non configurato: nessun messaggio.'); process.exit(0); }

// Come wet() in index.html: sopra 0° la neve si riduce, a 1,5° è pioggia
const wet = T => T == null || T <= 0 ? 1 : T >= 1.5 ? 0 : (1.5 - T) / 1.5;
const oggi = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }); // AAAA-MM-GG
const GIORNI = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const giorno = d => { const x = new Date(d + 'T12:00:00Z'); return `${GIORNI[x.getUTCDay()]} ${x.getUTCDate()}/${x.getUTCMonth() + 1}`; };

const dati = JSON.parse(await readFile('data/meteo.json', 'utf8'));
let icon = dati.modelli?.[ICON];
if (!icon) { console.log('ICON non disponibile in questo giro.'); process.exit(0); }
if (!Array.isArray(icon)) icon = [icon];

// Neve di ICON giorno per giorno, con la correzione per la temperatura
const neve = icon.map(p => {
  const h = p.hourly, tot = {};
  h.time.forEach((t, i) => {
    const d = t.slice(0, 10);
    if (d < oggi || h.snowfall[i] == null) return;
    tot[d] = (tot[d] || 0) + h.snowfall[i] * wet(h.temperature_2m?.[i]);
  });
  return tot;
});

let stato = {};
try { stato = JSON.parse(await readFile(FILE, 'utf8')); } catch { /* prima volta */ }
for (const k of Object.keys(stato)) if (k.split('|')[1] < oggi) delete stato[k]; // giorni passati

const nuove = [], tolte = [];
neve.forEach((tot, i) => {
  for (const [d, cm0] of Object.entries(tot)) {
    const cm = Math.round(cm0), k = `${i}|${d}`, prima = stato[k];
    if (cm >= SOGLIA_CM && (prima == null || cm >= prima + AUMENTO_CM)) {
      nuove.push(`❄️ <b>${NOMI[i]}</b>: ${giorno(d)} circa <b>${cm} cm</b>` + (prima != null ? ` (prima ${prima} cm)` : ''));
      stato[k] = cm;
    } else if (prima != null && cm < 1) {
      tolte.push(`➖ <b>${NOMI[i]}</b>: ${giorno(d)} ora quasi niente (prima ${prima} cm)`);
      delete stato[k];
    }
  }
});

let righe = [...nuove, ...tolte];
if (prova) {
  const tutte = neve.map((tot, i) => `${NOMI[i]}: ` + (Object.entries(tot).filter(([, v]) => v >= 0.5).map(([d, v]) => `${giorno(d)} ${Math.round(v)} cm`).join(', ') || 'niente'));
  righe = ['🔔 Messaggio di prova: il bot funziona!', '', 'Neve prevista da ICON nei prossimi giorni:', ...tutte, ...(righe.length ? ['', ...righe] : [])];
} else if (!righe.length) { console.log('Nessuna novità da mandare.'); }

if (righe.length) {
  const testo = (prova ? '' : '🏔️ <b>Novità neve (ICON)</b>\n\n') + righe.join('\n') + `\n\n<a href="${SITO}">Apri il sito</a>`;
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text: testo, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  if (!r.ok) { console.error('Telegram ha risposto', r.status, await r.text()); process.exit(1); }
  console.log('Messaggio mandato:\n' + testo);
}
await writeFile(FILE, JSON.stringify(stato, null, 1));
