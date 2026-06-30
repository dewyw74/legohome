'use strict';
// fetch_external_models.js
// Searches Printables (then Thingiverse) for real community 3MF/STL models
// to replace the parametrically-generated approximations in lego/ldraw/.
//
// Run: node fetch_external_models.js
// Then: node alias_missing.js  (re-copies base → printed variants)
// Then: node build_set_catalog.js

const fs    = require('fs');
const path  = require('path');
const https = require('https');
const { httpGet, parseStl, build3mfFromStl } = require('./ldraw_utils');

const BASE       = __dirname;
const OUT_DIR    = path.join(BASE, 'lego', 'ldraw');
const CHECKPOINT = path.join(BASE, '.external_models_checkpoint.json');
const DELAY_MS   = 700;   // ~85 req/min — under Printables rate limit

// The 17 parts generated parametrically by generate_parts.js.
// These are approximate shapes; real community models are preferable.
const PARAMETRIC_PARTS = [
  { part_num: '2835',    name: 'Tile Special 1x2 x5/6 with Stud Hole in End' },
  { part_num: '80909',   name: 'Plate Special Book 11x16' },
  { part_num: 'upn0145', name: 'Tile Special 2x2 without Quarter Circle' },
  { part_num: '41685',   name: 'Plate Special 2x2' },
  { part_num: '4623a',   name: 'Plate Special 1x2 with Bottom Clip' },
  { part_num: '56752',   name: 'Plate Special 1x2 with Top Clip' },
  { part_num: '67687',   name: 'Plate Special 2x2' },
  { part_num: '737b',    name: 'Plate Special 2x4' },
  { part_num: '6512',    name: 'Plate Special 2x4 with Cross Hole' },
  { part_num: '30569',   name: 'Plate Special 6x6 x2/3' },
  { part_num: '41733',   name: 'Sports Soccer Goalie Stick Holder Base 4x4' },
  { part_num: '3700b',   name: 'Technic Brick 1x2 with Axle Hole' },
  { part_num: '6919',    name: 'Dish 2x2 Concave' },
  { part_num: 'upn0089', name: 'Pencil Topper Integrated 2x2 Plate Inverted' },
  { part_num: 'upn0181', name: 'Pencil Sharpener Integrated 2x4 Plate Inverted' },
  { part_num: 'upn0199', name: 'Pencil Topper Integrated 2x2 Plates' },
  { part_num: '79998',   name: 'Plate Special 6x6 Flexible' },
];

const sleep  = ms => new Promise(r => setTimeout(r, ms));
const loadCp = () => { try { return JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8')); } catch { return {}; } };
const saveCp = cp => fs.writeFileSync(CHECKPOINT, JSON.stringify(cp, null, 2));

// ── Printables GraphQL (no auth required) ───────────────────────────────────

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
        const raw = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) {
          reject(new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 120)}`));
          return;
        }
        try { resolve(JSON.parse(raw)); }
        catch (e) { reject(new Error('JSON parse failed: ' + e.message)); }
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('GraphQL timeout')));
    req.write(body);
    req.end();
  });
}

async function findOnPrintables(part) {
  const q = `LEGO ${part.part_num} ${part.name}`.replace(/['"]/g, ' ').slice(0, 120);
  const resp = await graphql(`{
    searchPrints2(query: ${JSON.stringify(q)}, limit: 5, ordering: best_match) {
      items { id name likesCount stls { id name fileSize } }
    }
  }`);
  if (resp?.errors) throw new Error(resp.errors[0]?.message || 'GraphQL error');
  const items = resp?.data?.searchPrints2?.items || [];
  for (const item of items) {
    const stl = (item.stls || []).find(s => /\.stl$/i.test(s.name) && (s.fileSize || 0) > 0);
    if (!stl) continue;
    const dlResp = await graphql(`mutation {
      getDownloadLink(
        printId: ${JSON.stringify(String(item.id))},
        source: model_detail,
        files: [{ fileType: stl, ids: [${JSON.stringify(String(stl.id))}] }]
      ) { ok output { link } }
    }`);
    const link = dlResp?.data?.getDownloadLink?.output?.link;
    if (dlResp?.data?.getDownloadLink?.ok && link) return link;
  }
  return null;
}

// ── Thingiverse (requires THINGIVERSE_TOKEN in .env) ────────────────────────

function loadThingiverseToken() {
  try {
    const env = fs.readFileSync(path.join(BASE, '.env'), 'utf8');
    for (const line of env.split('\n')) {
      if (line.startsWith('THINGIVERSE_TOKEN')) {
        const token = line.split('=').slice(1).join('=').trim();
        if (token) return token;
      }
    }
  } catch {}
  return null;
}

async function findOnThingiverse(token, part) {
  const q = encodeURIComponent(`LEGO ${part.part_num}`);
  const searchBuf = await httpGet(
    `https://api.thingiverse.com/search/${q}?type=things&per_page=5`,
    { Authorization: `Bearer ${token}` }
  );
  const things = JSON.parse(searchBuf.toString('utf8'));
  const list = Array.isArray(things) ? things : (things.hits || []);
  for (const thing of list.slice(0, 3)) {
    try {
      const filesBuf = await httpGet(
        `https://api.thingiverse.com/things/${thing.id}/files`,
        { Authorization: `Bearer ${token}` }
      );
      const files = JSON.parse(filesBuf.toString('utf8'));
      const stl = (Array.isArray(files) ? files : []).find(f =>
        (f.name || '').toLowerCase().endsWith('.stl') || (f.mime_type || '').includes('stl')
      );
      if (stl?.download_url) return stl.download_url;
    } catch {}
    await sleep(300);
  }
  return null;
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('External model fetcher — replacing parametric 3MF files with community models\n');
  const tvToken = loadThingiverseToken();
  if (!tvToken) console.log('No THINGIVERSE_TOKEN in .env — will only try Printables.\n');

  const cp = loadCp();
  // Only attempt parts not already confirmed found (allow retrying 'not_found' by deleting checkpoint key)
  const todo = PARAMETRIC_PARTS.filter(p => cp[p.part_num] !== 'found');

  console.log(`Parts to search: ${todo.length} / ${PARAMETRIC_PARTS.length}`);
  if (todo.length === 0) { console.log('All already found. Done.'); return; }

  let replaced = 0, notFound = 0, errors = 0;

  for (const part of todo) {
    await sleep(DELAY_MS);
    const dest = path.join(OUT_DIR, part.part_num + '.3mf');

    try {
      let url = await findOnPrintables(part);
      let source = 'Printables';

      if (!url && tvToken) {
        await sleep(500);
        url = await findOnThingiverse(tvToken, part);
        source = 'Thingiverse';
      }

      if (!url) {
        console.log(`  NOT FOUND  ${part.part_num}`);
        cp[part.part_num] = 'not_found';
        notFound++;
        continue;
      }

      const buf  = await httpGet(url);
      const mesh = parseStl(buf);
      if (!mesh || mesh.tris.length === 0) {
        console.log(`  EMPTY STL  ${part.part_num}`);
        cp[part.part_num] = 'not_found';
        notFound++;
        continue;
      }

      // Replace the parametric file
      fs.writeFileSync(dest, build3mfFromStl(part.name || part.part_num, mesh));
      cp[part.part_num] = 'found';
      replaced++;
      console.log(`  REPLACED   ${part.part_num.padEnd(12)} ← ${source}`);

    } catch (e) {
      errors++;
      cp[part.part_num] = 'error';
      console.log(`  ERROR      ${part.part_num}: ${e.message.slice(0, 80)}`);
    }

    if ((replaced + notFound + errors) % 5 === 0) saveCp(cp);
  }

  saveCp(cp);
  console.log(`\nDone. Replaced: ${replaced} | Not found: ${notFound} | Errors: ${errors}`);
  console.log('Next steps:');
  console.log('  node alias_missing.js    # re-copy updated base parts to printed variants');
  console.log('  node build_set_catalog.js');
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
