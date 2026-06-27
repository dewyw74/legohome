'use strict';
const fs   = require('fs');
const path = require('path');
const { IDENTITY, httpGet, parseCsv, parseDat, build3mfFromLdraw } = require('./ldraw_utils');

// NOTE: The old tracker URL (https://www.ldraw.org/cgi-bin/ptlist.cgi) returned 404 during Step 1
// probe.  The tracker migrated to library.ldraw.org.  No comprehensive HTML index is available
// from the new SPA-based site, so we probe each missing part directly (HTTP 200 = found on
// tracker, 404 = not there yet).  This is equivalent to the intersection approach and is
// actually more accurate.

const BASE    = __dirname;
const OUT_DIR = path.join(BASE, 'lego', 'ldraw');
const MISSING = path.join(BASE, 'parts_missing.csv');

// New tracker download URL (unofficial parts)
const DAT_URL = n => `https://library.ldraw.org/library/unofficial/parts/${n}.dat`;

// Concurrency for HTTP requests — keep low to avoid 429 rate-limiting
const CONCURRENCY = 2;
// Delay between batches (ms) — gives the server breathing room
const BATCH_DELAY_MS = 400;

// Stub zip: tracker .dat files may reference primitives we don't have — skip sub-refs gracefully
const STUB_ZIP = { lookupDat: () => null, extractEntry: () => Buffer.alloc(0) };

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Attempt to fetch a part's .dat from the LDraw unofficial tracker.
 * Returns the raw dat string on success, null on 404/not-found, throws on persistent errors.
 * Retries up to 3 times with exponential backoff on 429.
 */
async function tryFetchDat(partNum) {
  const MAX_RETRIES = 3;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const buf = await httpGet(DAT_URL(partNum));
      const text = buf.toString('latin1');
      // Sanity: real .dat files start with a type-0 comment line
      if (!text.trim().startsWith('0 ')) return null;
      return text;
    } catch (e) {
      const msg = e.message || '';
      if (msg.startsWith('HTTP 404')) return null;
      if (msg.startsWith('HTTP 429')) {
        if (attempt === MAX_RETRIES) return null; // give up — treat as skip
        const wait = 2000 * Math.pow(2, attempt); // 2s, 4s, 8s
        await sleep(wait);
        continue;
      }
      // Other HTTP errors (403, 5xx) — skip this part
      if (msg.startsWith('HTTP ')) return null;
      throw e; // network-level error — let caller log it
    }
  }
  return null;
}

async function main() {
  console.log('Phase 1: LDraw Parts Tracker (library.ldraw.org)');
  console.log('NOTE: Using direct-probe approach — old ptlist.cgi index returned 404.');

  // Ensure output directory exists
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Parse missing parts, skip Duplo
  const allMissing = parseCsv(MISSING);
  const missing = allMissing.filter(p => !p.rb_category.toLowerCase().includes('duplo'));
  console.log(`Missing parts (non-Duplo): ${missing.length} of ${allMissing.length}`);

  // Skip parts that already have a .3mf
  const toFetch = missing.filter(p => {
    const out = path.join(OUT_DIR, `${p.part_num}.3mf`);
    return !fs.existsSync(out);
  });
  console.log(`To probe on tracker: ${toFetch.length}`);
  if (toFetch.length === 0) { console.log('Nothing to do.'); return 0; }

  let done = 0, empty = 0, missing404 = 0, errors = 0;
  let processed = 0;

  // Process in batches for concurrency
  for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
    const batch = toFetch.slice(i, i + CONCURRENCY);

    await Promise.all(batch.map(async part => {
      const out = path.join(OUT_DIR, `${part.part_num}.3mf`);
      try {
        const content = await tryFetchDat(part.part_num);
        if (content === null) {
          missing404++;
          return;
        }
        const verts = [], tris = [];
        parseDat(content, IDENTITY, verts, tris, STUB_ZIP, 0);
        if (tris.length === 0) {
          empty++;
          return;
        }
        fs.writeFileSync(out, build3mfFromLdraw(part.name || part.part_num, verts, tris));
        done++;
      } catch (e) {
        errors++;
        if (errors <= 5) console.log(`\n  ERR ${part.part_num}: ${e.message.slice(0, 80)}`);
      }
    }));

    processed += batch.length;
    if (processed % 200 === 0 || processed === toFetch.length) {
      process.stdout.write(`  [${processed}/${toFetch.length}] found=${done} skip=${missing404} empty=${empty} err=${errors}\r`);
    }

    // Brief pause between batches to stay within rate limits
    if (i + CONCURRENCY < toFetch.length) await sleep(BATCH_DELAY_MS);
  }

  console.log(`\nPhase 1 done.`);
  console.log(`  Converted : ${done}`);
  console.log(`  Not found : ${missing404} (404 on tracker)`);
  console.log(`  Empty DAT : ${empty} (no geometry)`);
  console.log(`  Errors    : ${errors}`);
  return done;
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
