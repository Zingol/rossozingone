#!/usr/bin/env node
// Imposta Max cache age (max_age del web crawler) sulle istanze AI Search "sfa-*"
// (Search for Agents), cambiando SOLO quel valore e verificando che nient'altro cambi.
//
// Uso (dal Terminale, nella cartella del progetto):
//   export CF_AISEARCH_TOKEN="$(pbpaste)"      # token con permesso AI Search Write, copiato dalla dashboard
//   node scripts/sfa-cache-age.mjs read                  # sola lettura + backup, non cambia niente
//   node scripts/sfa-cache-age.mjs apply <istanza>       # applica a UNA istanza (es. sfa-fractionalcfo-it)
//   node scripts/sfa-cache-age.mjs apply --all           # applica a tutte le sfa-*
//   node scripts/sfa-cache-age.mjs verify <cartella>     # confronta lo stato attuale con un backup di 'read'
//
// Backup: ~/sfa-cache-backup/<data-ora>/<istanza>.json (fuori dal repository).

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ACCOUNT_ID = 'acf561660ad578a2e7cae93d18bd2895';
const NAMESPACE = 'default';
const PREFIX = 'sfa-';
const TARGET = 604800; // 7 giorni in secondi
const EXPECTED_COUNT = 36;
// Campi che cambiano da soli a ogni aggiornamento o sincronizzazione: esclusi dal confronto.
const VOLATILE = ['modified_at', 'modified_by', 'last_activity', 'status', 'paused', 'last_sync', 'last_synced_at'];
// Valori che Cloudflare scrive da solo quando crea discover_options (verificato il 4/12/2026 su
// sfa-aimarketingmanager-it: identici a quelli salvati dalla dashboard su sfa-fractionalmanager-me).
const SERVER_DEFAULTS = { limit: 100000, depth: 5, source: 'all', include_external_links: false, include_subdomains: false };

const TOKEN = process.env.CF_AISEARCH_TOKEN;
if (!TOKEN) { console.error('Manca CF_AISEARCH_TOKEN. Vedi le istruzioni in cima al file.'); process.exit(1); }

const BASE = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai-search/namespaces/${NAMESPACE}/instances`;

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    throw new Error(`${method} ${url} → HTTP ${res.status} ${JSON.stringify(json.errors || json).slice(0, 500)}`);
  }
  return json;
}

async function listSfa() {
  const out = [];
  for (let page = 1; page < 50; page++) {
    const j = await api('GET', `${BASE}?page=${page}&per_page=50`);
    out.push(...(j.result || []));
    const info = j.result_info;
    if (!info || !j.result?.length || out.length >= (info.total_count ?? out.length)) break;
  }
  return out.map(i => i.id).filter(id => id.startsWith(PREFIX)).sort();
}

const getInst = async id => (await api('GET', `${BASE}/${id}`)).result;
const maxAgeOf = inst => inst?.source_params?.web_crawler?.discover_options?.max_age;

function diff(a, b, p = '', acc = []) {
  if (JSON.stringify(a) === JSON.stringify(b)) return acc;
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (p === '' && VOLATILE.includes(k)) continue;
      diff(a[k], b[k], p ? `${p}.${k}` : k, acc);
    }
    return acc;
  }
  acc.push(`${p}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
  return acc;
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupDir = path.join(os.homedir(), 'sfa-cache-backup', stamp);
function backup(id, inst) {
  fs.mkdirSync(backupDir, { recursive: true });
  fs.writeFileSync(path.join(backupDir, `${id}.json`), JSON.stringify(inst, null, 2));
}

async function read() {
  const ids = await listSfa();
  let todo = 0;
  for (const id of ids) {
    const inst = await getInst(id);
    backup(id, inst);
    const m = maxAgeOf(inst);
    const state = m === TARGET ? 'già 7 giorni' : 'DA CAMBIARE';
    if (m !== TARGET) todo++;
    console.log(`${id.padEnd(48)} max_age=${String(m).padEnd(8)} ${state}`);
  }
  console.log(`\nIstanze sfa-* trovate: ${ids.length} (attese ${EXPECTED_COUNT})   Da cambiare: ${todo}`);
  if (ids.length !== EXPECTED_COUNT) console.log('ATTENZIONE: il numero di istanze non è quello atteso.');
  console.log(`Backup in: ${backupDir}`);
}

async function applyOne(id) {
  const before = await getInst(id);
  backup(id, before);
  if (maxAgeOf(before) === TARGET) { console.log(`${id}: già 7 giorni, saltata`); return true; }
  if (!before?.source_params?.web_crawler) {
    console.log(`${id}: ERRORE — non ha source_params.web_crawler, non tocco niente`); return false;
  }
  // Unica modifica: aggiungere/impostare discover_options.max_age. Se discover_options manca,
  // lo si crea con il solo max_age: gli altri valori restano quelli predefiniti del servizio.
  const source_params = structuredClone(before.source_params);
  source_params.web_crawler.discover_options = { ...(source_params.web_crawler.discover_options || {}), max_age: TARGET };
  const expectedAfter = structuredClone(before);
  expectedAfter.source_params = structuredClone(source_params);
  if (!before.source_params.web_crawler.discover_options) {
    expectedAfter.source_params.web_crawler.discover_options = { ...SERVER_DEFAULTS, max_age: TARGET };
  }
  const put = await api('PUT', `${BASE}/${id}`, { source_params });
  // La modifica può comparire in lettura con ritardo (visto il 4/12: oltre 20 secondi).
  // Rilegge ogni 5 secondi fino a 120 secondi.
  let after;
  for (let t = 0; t <= 120; t += 5) {
    await new Promise(r => setTimeout(r, 5000));
    after = await getInst(id);
    if (maxAgeOf(after) === TARGET) break;
  }
  const others = diff(expectedAfter, after);
  if (maxAgeOf(after) === TARGET && others.length === 0) {
    console.log(`${id}: OK (max_age ${JSON.stringify(maxAgeOf(before))} → ${TARGET}, nient'altro cambiato)`); return true;
  }
  console.log(`${id}: ERRORE — max_age dopo=${maxAgeOf(after)}; differenze rispetto al previsto (previsto → reale):`);
  others.forEach(c => console.log(`   ${c}`));
  console.log(`   [diagnosi] source_params inviato: ${JSON.stringify(source_params)}`);
  console.log(`   [diagnosi] source_params nella risposta al PUT: ${JSON.stringify(put?.result?.source_params)}`);
  console.log(`   [diagnosi] stato prima: ${JSON.stringify(Object.fromEntries(VOLATILE.map(k => [k, before?.[k]])))}`);
  console.log(`   Configurazione precedente salvata in ${backupDir}/${id}.json`);
  return false;
}

// Confronta lo stato attuale di ogni istanza con un backup precedente: ammessi solo il nuovo max_age
// (più i valori predefiniti se discover_options mancava) e i campi volatili.
async function verify(dir) {
  if (!dir || !fs.existsSync(dir)) { console.error('Indica la cartella di backup da usare come riferimento'); process.exit(1); }
  const ids = await listSfa();
  let ok = 0, err = 0;
  for (const id of ids) {
    const f = path.join(dir, `${id}.json`);
    if (!fs.existsSync(f)) { err++; console.log(`${id}: ERRORE — nessun backup in ${dir}`); continue; }
    const before = JSON.parse(fs.readFileSync(f, 'utf8'));
    const expected = structuredClone(before);
    const wc = expected.source_params.web_crawler;
    wc.discover_options = wc.discover_options ? { ...wc.discover_options, max_age: TARGET } : { ...SERVER_DEFAULTS, max_age: TARGET };
    const now = await getInst(id);
    const d = diff(expected, now);
    if (d.length === 0) { ok++; console.log(`${id}: OK`); }
    else { err++; console.log(`${id}: DIFFERENZE (previsto → reale):`); d.forEach(c => console.log(`   ${c}`)); }
  }
  console.log(`\nVerificate: ${ids.length}   OK: ${ok}   Con differenze: ${err}`);
}

async function apply(arg) {
  if (!arg) { console.error('Indica un\'istanza oppure --all'); process.exit(1); }
  const ids = arg === '--all' ? await listSfa() : [arg];
  if (arg !== '--all' && !arg.startsWith(PREFIX)) { console.error('Solo istanze sfa-*'); process.exit(1); }
  let ok = 0, err = 0;
  for (const id of ids) {
    try { (await applyOne(id)) ? ok++ : err++; }
    catch (e) { err++; console.log(`${id}: ERRORE — ${e.message}`); }
    if (err && arg === '--all') { console.log('Mi fermo al primo errore.'); break; }
  }
  console.log(`\nOK: ${ok}   Errori: ${err}   Backup in: ${backupDir}`);
}

const [mode, arg] = process.argv.slice(2);
try {
  if (mode === 'read') await read();
  else if (mode === 'apply') await apply(arg);
  else if (mode === 'verify') await verify(arg);
  else { console.error('Modalità: read | apply <istanza> | apply --all | verify <cartella-backup>'); process.exit(1); }
} catch (e) { console.error(`ERRORE: ${e.message}`); process.exit(1); }
