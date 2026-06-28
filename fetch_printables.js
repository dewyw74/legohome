'use strict';
/**
 * fetch_printables.js — Phase 2 fetcher: Printables.com GraphQL API
 *
 * API discovery findings (2026-06-26):
 *  - Search field: searchPrints2(query, limit, ordering: SearchChoicesEnum)
 *    returns ListPrintType { items { id name likesCount stls { id name fileSize } } }
 *  - STL types may include non-STL files (.obj); filter by /\.stl$/i
 *  - Download: mutation getDownloadLink(printId, source, files) returns signed URL
 *    valid for 24h (ttl: 86400). Works anonymously for free models.
 *  - Correct enum values: ordering = best_match | latest | popular | rating | makes_count
 *                         source  = model_detail | model_viewer
 *                         fileType in files = stl | gcode | sla | other | pack
 */

const fs    = require('fs');
const path  = require('path');
const https = require('https');
const { httpGet, parseCsv, parseStl, build3mfFromStl } = require('./ldraw_utils');

const BASE       = __dirname;
const OUT_DIR    = path.join(BASE, 'lego', 'ldraw');
const MISSING    = path.join(BASE, 'parts_missing.csv');
const CHECKPOINT = path.join(BASE, '.printables_checkpoint.json');
const DELAY_MS   = 650;   // ~92 req/min — well under any reasonable rate limit

const sleep  = ms => new Promise(r => setTimeout(r, ms));
const loadCp = () => { try { return JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8')); } catch { return {}; } };
const saveCp = cp => fs.writeFileSync(CHECKPOINT, JSON.stringify(cp, null, 2));

// ─── GraphQL helper ─────────────────────────────────────────────────────────

function graphql(query) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify({ query }));
    const req  = https.request({
      hostname: 'api.printables.com',
      path:     '/graphql/',
      method:   'POST',
      timeout:  30000,
      headers:  {
        'Content-Type':   'application/json',
        'Content-Length': body.length,
        'User-Agent':     'Mozilla/5.0',
        'Origin':         'https://www.printables.com',
        'Referer':        'https://www.printables.com/'
      }
    }, res => {
      const chunks = [];
      res.on('data', d => chunks.push(d));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (e) { reject(new Error(`JSON parse failed: ${e.message}`)); }
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('GraphQL request timed out')); });
    req.write(body);
    req.end();
  });
}

// ─── Search + download URL resolution ───────────────────────────────────────

/**
 * Search Printables for a LEGO part, find the best STL file, and return its
 * signed download URL.  Returns null if nothing useful found.
 */
async function findStlUrl(part) {
  // Build search query: part number is most discriminating
  const rawQ = `LEGO ${part.part_num} ${part.name || ''}`.replace(/['"]/g, ' ').trim();
  const q    = rawQ.slice(0, 120);

  // Search — 5 results by best_match
  const searchResp = await graphql(`{
    searchPrints2(query: ${JSON.stringify(q)}, limit: 5, ordering: best_match) {
      items {
        id
        name
        likesCount
        stls { id name fileSize }
      }
    }
  }`);

  if (searchResp?.errors) {
    throw new Error(searchResp.errors[0]?.message || 'GraphQL search error');
  }

  const items = searchResp?.data?.searchPrints2?.items || [];

  for (const item of items) {
    // Only accept real STL files (not OBJ/3MF files that Printables places in stls[])
    const stlFiles = (item.stls || []).filter(s => /\.stl$/i.test(s.name) && (s.fileSize || 0) > 0);
    if (stlFiles.length === 0) continue;

    // Pick the first (often largest / primary) STL file
    const stl = stlFiles[0];

    // Request a signed download URL via the getDownloadLink mutation
    const dlResp = await graphql(`mutation {
      getDownloadLink(
        printId: ${JSON.stringify(String(item.id))},
        source: model_detail,
        files: [{ fileType: stl, ids: [${JSON.stringify(String(stl.id))}] }]
      ) {
        ok
        errors { field messages }
        output { link ttl }
      }
    }`);

    if (dlResp?.errors) continue;  // GraphQL-level error; try next result

    const dl = dlResp?.data?.getDownloadLink;
    if (!dl?.ok || !dl?.output?.link) continue;

    return dl.output.link;
  }

  return null;   // nothing found with an STL on Printables
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log('Phase 2: Printables.com GraphQL fetcher');

  if (!fs.existsSync(MISSING)) {
    console.log(`Missing file not found: ${MISSING}`);
    return 0;
  }

  // Load and filter the missing-parts list
  const allParts = parseCsv(MISSING);
  const missing  = allParts.filter(p => {
    const cat = (p.rb_category || '').toLowerCase();
    return !cat.includes('duplo');
  });

  const cp   = loadCp();
  const todo = missing.filter(p =>
    !fs.existsSync(path.join(OUT_DIR, `${p.part_num}.3mf`)) &&
    !cp[p.part_num]
  );

  console.log(`Parts in missing list: ${missing.length}`);
  console.log(`Already done (file or checkpoint): ${missing.length - todo.length}`);
  console.log(`To search on Printables: ${todo.length}`);
  if (todo.length === 0) { console.log('Nothing to do.'); return 0; }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  let done = 0, notFound = 0, errors = 0;

  for (const part of todo) {
    await sleep(DELAY_MS);
    try {
      const url = await findStlUrl(part);

      if (!url) {
        cp[part.part_num] = 'not_found';
        notFound++;
        continue;
      }

      // Download the STL (signed URL, follows redirects via httpGet)
      const buf  = await httpGet(url);
      const mesh = parseStl(buf);

      if (!mesh || mesh.tris.length === 0) {
        cp[part.part_num] = 'not_found';
        notFound++;
        continue;
      }

      const label = part.name || part.part_num;
      fs.writeFileSync(
        path.join(OUT_DIR, `${part.part_num}.3mf`),
        build3mfFromStl(label, mesh)
      );

      cp[part.part_num] = 'found';
      done++;
      process.stdout.write(`  [${done}] ${part.part_num}\r`);

    } catch (e) {
      errors++;
      cp[part.part_num] = 'error';
      if (errors <= 5) {
        console.log(`\n  ERR ${part.part_num}: ${e.message.slice(0, 80)}`);
      }
    }

    // Flush checkpoint every 10 parts
    if ((done + notFound + errors) % 10 === 0) saveCp(cp);
  }

  saveCp(cp);
  console.log(`\nPhase 2 done.  Found: ${done}  |  Not found: ${notFound}  |  Errors: ${errors}`);
  return done;
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
