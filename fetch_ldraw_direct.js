'use strict';
const fs   = require('fs');
const path = require('path');
const { IDENTITY, httpGet, parseCsv, parseDat, build3mfFromLdraw } = require('./ldraw_utils');

const BASE       = __dirname;
const OUT_DIR    = path.join(BASE, 'lego', 'ldraw');
const MISSING    = path.join(BASE, 'parts_missing.csv');
const CHECKPOINT = path.join(BASE, '.ldraw_direct_checkpoint.json');
const DELAY_MS   = 800;

const OFFICIAL_URL   = n => `https://www.ldraw.org/library/parts/${n}.dat`;
const UNOFFICIAL_URL = n => `https://library.ldraw.org/library/unofficial/parts/${n}.dat`;

// Sub-references in fetched .dat files are skipped gracefully — main geometry is captured
const STUB_ZIP = { lookupDat: () => null, extractEntry: () => Buffer.alloc(0) };

const sleep  = ms => new Promise(r => setTimeout(r, ms));
const loadCp = () => { try { return JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8')); } catch { return {}; } };
const saveCp = cp => fs.writeFileSync(CHECKPOINT, JSON.stringify(cp, null, 2));

// Strip print (pr), pattern (pat), and composite (c) suffixes to get base part number
function stemBase(partNum) {
  return partNum
    .replace(/(?:pr|pat)\d+.*$/i, '')   // 2835pr0001 → 2835, 41685pat0001 → 41685
    .replace(/c\d+$/i, '');              // 10247c01 → 10247, 737bc01 → 737b
}

// Try official URL first, then unofficial tracker. Returns dat string or null.
async function tryFetch(partNum) {
  for (const url of [OFFICIAL_URL(partNum), UNOFFICIAL_URL(partNum)]) {
    try {
      const buf  = await httpGet(url);
      const text = buf.toString('latin1');
      if (text.trim().startsWith('0 ')) return text;
    } catch (e) {
      const msg = e.message || '';
      if (msg.startsWith('HTTP 404') || msg.startsWith('HTTP 4')) continue;
      if (msg.startsWith('HTTP 429')) { await sleep(3000); continue; }
    }
  }
  return null;
}

async function main() {
  console.log('Phase 5C: Direct LDraw fetch (missing bases from ldraw.org)');

  const cp   = loadCp();
  const have = () => new Set(fs.readdirSync(OUT_DIR).filter(f => f.endsWith('.3mf')).map(f => f.replace('.3mf', '')));
  let h = have();

  const missing = parseCsv(MISSING).filter(p => !p.rb_category.toLowerCase().includes('duplo'));

  // Build fetch targets: bases for variants + direct non-variant parts
  const targets = new Map(); // key → { fetchNum, label }
  for (const p of missing) {
    if (h.has(p.part_num) || cp[p.part_num]) continue;

    const isVariant = /(?:pr|pat)\d+/i.test(p.part_num) || /c\d+$/i.test(p.part_num);
    if (isVariant) {
      const base = stemBase(p.part_num);
      const key  = `B:${base}`;
      if (base && base !== p.part_num && !h.has(base) && !cp[key]) {
        targets.set(key, { fetchNum: base, label: base });
      }
    } else {
      if (!targets.has(p.part_num)) {
        targets.set(p.part_num, { fetchNum: p.part_num, label: `${p.part_num} ${p.name}` });
      }
    }
  }

  console.log(`Targets: ${targets.size}`);
  if (targets.size === 0) { console.log('Nothing to do.'); return 0; }

  let done = 0, notFound = 0, empty = 0, errors = 0;

  for (const [key, { fetchNum, label }] of targets) {
    const outPath = path.join(OUT_DIR, `${fetchNum}.3mf`);
    if (fs.existsSync(outPath)) { cp[key] = 'exists'; continue; }

    await sleep(DELAY_MS);
    try {
      const content = await tryFetch(fetchNum);
      if (!content) { cp[key] = 'not_found'; notFound++; saveCp(cp); continue; }

      const verts = [], tris = [];
      parseDat(content, IDENTITY, verts, tris, STUB_ZIP, 0);
      if (tris.length === 0) { cp[key] = 'empty'; empty++; saveCp(cp); continue; }

      fs.writeFileSync(outPath, build3mfFromLdraw(fetchNum, verts, tris));
      cp[key] = 'fetched';
      done++;
      console.log(`  + ${label}`);
    } catch (e) {
      cp[key] = 'error';
      errors++;
      console.log(`  ERR ${fetchNum}: ${e.message.slice(0, 60)}`);
    }
    saveCp(cp);
  }

  console.log(`\nPhase 5C done. Fetched: ${done} | Not found: ${notFound} | Empty: ${empty} | Errors: ${errors}`);
  return done;
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
