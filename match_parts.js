/**
 * LEGO Part Number Matcher — fast inverted-index version
 */
const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');
const https = require('https');

const OUT_DIR  = __dirname;
const LEGO_DIR = path.join(__dirname, 'lego');
const CATS     = ['bricks', 'plates', 'technic', 'tiles', 'ldraw'];

// ── helpers ───────────────────────────────────────────────────────────────────
function getOurFiles() {
  const all = [];
  for (const cat of CATS) {
    const dir = path.join(LEGO_DIR, cat);
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.3mf'));
    for (const f of files) all.push({ category: cat, slug: f.replace('.3mf','') });
  }
  return all;
}

function downloadGz(url) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    https.get(url, { headers: {'User-Agent':'Mozilla/5.0'} }, res => {
      if (res.statusCode === 301 || res.statusCode === 302)
        return downloadGz(res.headers.location).then(resolve).catch(reject);
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    }).on('error', reject);
  });
}

function parseCsv(text) {
  const lines = text.trim().split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/"/g,'').trim());
  return lines.slice(1).map(line => {
    const cols = []; let cur = '', inQ = false;
    for (const ch of line) {
      if (ch==='"'){inQ=!inQ;continue;}
      if (ch===','&&!inQ){cols.push(cur);cur='';continue;}
      cur+=ch;
    }
    cols.push(cur);
    const obj = {};
    headers.forEach((h,i) => obj[h]=(cols[i]||'').trim());
    return obj;
  });
}

// stop words that add noise to matching
const STOP = new Set(['with','and','the','for','of','on','in','at','a','an','to',
  'by','or','from','into','out','up','as','is','it']);

// Common LEGO compound words that Rebrickable splits into two words
const COMPOUND_SPLITS = [
  [/axleholders?/g,  'axle holder'],
  [/axleholes?/g,    'axle hole'],
  [/pegholes?/g,     'pin hole'],   // RB calls these "pin holes" not "peg holes"
  [/pinholes?/g,     'pin hole'],
  [/crossholes?/g,   'cross hole'],
  [/understud(s?)/g, 'understud$1'],// RB uses "understud" as-is in some names
  // fraction denominators encoded as 4-digit ints (LDraw convention)
  [/\b0667\b/g, '0.667'],
  [/\b1333\b/g, '1.333'],
  [/\b1667\b/g, '1.667'],
  [/\b2333\b/g, '2.333'],
  [/\b3333\b/g, '3.333'],
];

function normalize(s) {
  let n = s.toLowerCase().replace(/_/g,' ');
  for (const [pat, rep] of COMPOUND_SPLITS) n = n.replace(pat, rep);
  return n.replace(/[^a-z0-9. ]/g,' ').replace(/\s+/g,' ').trim();
}

function keywords(norm) {
  return norm.split(' ').filter(w => w.length > 1 && !STOP.has(w));
}

// ── main ──────────────────────────────────────────────────────────────────────
async function main() {
  console.log('=== LEGO Part Matcher ===\n');

  const ourFiles = getOurFiles();
  console.log(`Our files: ${ourFiles.length}`);

  // load / download CSVs
  async function getCsv(filename, url) {
    const fp = path.join(OUT_DIR, filename);
    if (fs.existsSync(fp)) { process.stdout.write(`Using cached ${filename}\n`); return fs.readFileSync(fp,'utf8'); }
    process.stdout.write(`Downloading ${filename} ... `);
    const gz = await downloadGz(url);
    const data = zlib.gunzipSync(gz).toString('utf8');
    fs.writeFileSync(fp, data);
    process.stdout.write(`${Math.round(data.length/1024)}KB\n`);
    return data;
  }

  const partsData = await getCsv('parts.csv','https://cdn.rebrickable.com/media/downloads/parts.csv.gz');
  const catData   = await getCsv('part_categories.csv','https://cdn.rebrickable.com/media/downloads/part_categories.csv.gz');

  const parts = parseCsv(partsData);
  console.log(`Rebrickable parts: ${parts.length}`);

  const catMap = {};
  parseCsv(catData).forEach(c => catMap[c.id] = c.name);

  // Build inverted index: keyword → [part indices]
  process.stdout.write('Building index ... ');
  const index = new Map(); // keyword → Set of part indices
  const partNorms = new Array(parts.length);
  const partKws   = new Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    const n = normalize(parts[i].name);
    partNorms[i] = n;
    const kw = keywords(n);
    partKws[i] = kw;
    for (const w of kw) {
      if (!index.has(w)) index.set(w, new Set());
      index.get(w).add(i);
    }
  }
  console.log(`${index.size} keywords`);

  // Direct lookup map: exact normalized name → first part
  const exactMap = new Map();
  for (let i = 0; i < parts.length; i++) exactMap.set(partNorms[i], i);

  // Direct part number map for ldraw category (filenames are part numbers)
  const partNumMap = new Map();
  for (let i = 0; i < parts.length; i++) partNumMap.set(parts[i].part_num.toLowerCase(), i);

  function slugToQuery(slug) {
    let norm = normalize(slug);

    // Detect trailing Type_N pattern (e.g. "type 1", "type 2")
    // Map: Type_1 → letter suffix 'a', Type_2 → 'b', etc.
    let typeVariant = null;
    const typeMatch = norm.match(/^(.*?)\s+type\s+(\d+)$/);
    if (typeMatch) {
      typeVariant = parseInt(typeMatch[2], 10);
      norm = typeMatch[1].trim();
    }

    // produce two variants: with category word and without
    const words = norm.split(' ');
    const catWords = ['brick','plate','technic','tile','duplo','slope','panel','arch','wedge','door','window'];
    let stripped = norm;
    if (catWords.includes(words[0])) stripped = words.slice(1).join(' ');
    return { full: norm, stripped, kw: [...new Set([...keywords(norm), ...keywords(stripped)])], typeVariant };
  }

  // Score: Jaccard over keyword sets
  function score(queryKw, partIdx) {
    const pkw = partKws[partIdx];
    if (!pkw.length || !queryKw.length) return 0;
    const s = new Set(pkw);
    const inter = queryKw.filter(w => s.has(w)).length;
    const union = new Set([...queryKw, ...pkw]).size;
    return inter / union;
  }

  // Match each file
  console.log('Matching ...');
  const matched   = [];
  const unmatched = [];

  for (const f of ourFiles) {
    // ldraw category: filename IS the part number — direct lookup, skip fuzzy matching
    if (f.category === 'ldraw') {
      const idx = partNumMap.get(f.slug.toLowerCase());
      if (idx !== undefined) {
        const p = parts[idx];
        matched.push({
          category:        f.category,
          filename:        f.slug,
          part_num:        p.part_num,
          lego_name:       p.name,
          rb_category:     catMap[p.part_cat_id] || p.part_cat_id,
          confidence_pct:  100,
          rebrickable_url: `https://rebrickable.com/parts/${p.part_num}/`,
          bricklink_url:   `https://www.bricklink.com/v2/catalog/catalogitem.page?P=${p.part_num}`,
        });
      } else {
        unmatched.push({ category: f.category, filename: f.slug, best_guess_num: '', best_guess_name: '', confidence_pct: 0, rebrickable_search: `https://rebrickable.com/parts/?q=${encodeURIComponent(f.slug)}` });
      }
      continue;
    }

    const q = slugToQuery(f.slug);

    // 1. Exact match first
    let bestIdx = exactMap.has(q.full) ? exactMap.get(q.full)
               : exactMap.has(q.stripped) ? exactMap.get(q.stripped)
               : -1;
    let bestScore = bestIdx >= 0 ? 1.0 : 0;

    // 2. Candidate lookup via inverted index
    if (bestScore < 1.0) {
      const candidates = new Set();
      for (const w of q.kw) {
        if (index.has(w)) index.get(w).forEach(i => candidates.add(i));
      }
      for (const i of candidates) {
        const s = score(q.kw, i);
        if (s > bestScore) { bestScore = s; bestIdx = i; }
      }
    }

    let confidence = Math.round(bestScore * 100);
    let p = bestIdx >= 0 ? parts[bestIdx] : null;

    // Resolve Type_N → letter-suffix variant (Type_1→'a', Type_2→'b', ...)
    if (q.typeVariant !== null && p) {
      const baseNum = p.part_num.replace(/[a-z]+$/i, '');
      const suffix  = String.fromCharCode(96 + q.typeVariant); // 1→'a', 2→'b', …
      const varIdx  = partNumMap.get((baseNum + suffix).toLowerCase());
      if (varIdx !== undefined) {
        p = parts[varIdx];
        confidence = Math.max(confidence, 85);
      }
    }

    if (confidence >= 50 && p) {
      matched.push({
        category:        f.category,
        filename:        f.slug,
        part_num:        p.part_num,
        lego_name:       p.name,
        rb_category:     catMap[p.part_cat_id] || p.part_cat_id,
        confidence_pct:  confidence,
        rebrickable_url: `https://rebrickable.com/parts/${p.part_num}/`,
        bricklink_url:   `https://www.bricklink.com/v2/catalog/catalogitem.page?P=${p.part_num}`,
      });
    } else {
      unmatched.push({
        category:       f.category,
        filename:       f.slug,
        best_guess_num: p ? p.part_num : '',
        best_guess_name:p ? p.name     : '',
        confidence_pct: confidence,
        rebrickable_search: `https://rebrickable.com/parts/?q=${encodeURIComponent(q.full.replace(/_/g,' '))}`,
      });
    }
  }

  // ── Find standard LEGO parts NOT in our collection ───────────────────────
  // Category names that correspond to our 5 types
  const wantCats = ['Standard Bricks','Plates','Technic Bricks','Tiles'];
  const wantIds  = new Set(
    Object.entries(catMap)
      .filter(([,name]) => wantCats.some(w => name.includes(w.split(',')[0])))
      .map(([id]) => id)
  );

  const ourNums = new Set(matched.map(m => m.part_num));
  const missing = parts
    .filter(p => wantIds.has(p.part_cat_id) && !ourNums.has(p.part_num))
    .map(p => ({
      part_num:        p.part_num,
      name:            p.name,
      rb_category:     catMap[p.part_cat_id] || p.part_cat_id,
      rebrickable_url: `https://rebrickable.com/parts/${p.part_num}/`,
      bricklink_url:   `https://www.bricklink.com/v2/catalog/catalogitem.page?P=${p.part_num}`,
      printables_search:`https://www.printables.com/search/models?q=${encodeURIComponent(p.name)}`,
      thingiverse_search:`https://www.thingiverse.com/search?q=${encodeURIComponent('LEGO '+p.name)}`,
      ldraw_url:       `https://www.ldraw.org/cgi-bin/ptdetail.cgi?f=parts/${p.part_num}.dat`,
    }));

  // ── Write CSVs ────────────────────────────────────────────────────────────
  function toCsv(rows) {
    if (!rows.length) return 'no data\n';
    const keys = Object.keys(rows[0]);
    return keys.join(',') + '\n' +
      rows.map(r => keys.map(k => `"${(r[k]||'').toString().replace(/"/g,'""')}"`).join(',')).join('\n');
  }

  fs.writeFileSync(path.join(OUT_DIR,'parts_matched.csv'),   toCsv(matched));
  fs.writeFileSync(path.join(OUT_DIR,'parts_unmatched.csv'), toCsv(unmatched));
  fs.writeFileSync(path.join(OUT_DIR,'parts_missing.csv'),   toCsv(missing));

  // ── Report ────────────────────────────────────────────────────────────────
  console.log('\n=== RESULTS ===');
  console.log(`Matched:   ${matched.length} / ${ourFiles.length} files have LEGO part numbers`);
  console.log(`Unmatched: ${unmatched.length} files (no confident match)`);
  console.log(`Missing:   ${missing.length} standard LEGO parts not in our collection\n`);

  console.log('Matched by category:');
  for (const cat of CATS) {
    const m = matched.filter(x=>x.category===cat).length;
    const u = unmatched.filter(x=>x.category===cat).length;
    console.log(`  ${cat.padEnd(10)}: ${String(m).padStart(4)} matched  ${String(u).padStart(4)} unmatched`);
  }

  console.log('\nMissing by category:');
  for (const w of wantCats) {
    const short = w.split(',')[0];
    const n = missing.filter(x=>x.rb_category.includes(short)).length;
    console.log(`  ${short.padEnd(22)}: ${n}`);
  }

  console.log('\nOutput files:');
  console.log('  parts_matched.csv   — your files with LEGO part numbers + links');
  console.log('  parts_unmatched.csv — files needing manual lookup');
  console.log('  parts_missing.csv   — missing parts with Printables/Thingiverse/LDraw links');
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
