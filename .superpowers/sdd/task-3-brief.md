# Task 3 Brief: Parse and Join Rebrickable Data

## Context
Project: LEGO Set Printability Catalog  
Base dir: `E:/Claude/3.Personal Projects/6-22-26/`  
No git, no npm. Node.js built-ins only.

Tasks 1 & 2 are complete:
- `rb_data/` contains sets.csv (2.5MB), inventories.csv (844KB), inventory_parts.csv (124MB), themes.csv (10KB)
- `build_set_catalog.js` already exists with `parseCSV()` and `loadLibrary()` — DO NOT overwrite it, APPEND to it

**CRITICAL**: `sets.csv` actual header is `set_num,name,year,theme_id,num_parts,img_url` (extra img_url column — harmless, access by name).

## Your Job
APPEND the following code to the END of `build_set_catalog.js`.

## Code to Append

```js
// Load and filter sets (year >= 2020)
function loadSets() {
  const rows = parseCSV(fs.readFileSync(path.join(RB_DIR, 'sets.csv'), 'utf8'));
  const filtered = rows.filter(r => parseInt(r.year) >= 2020);
  console.log(`Sets: ${filtered.length} current sets (2020+) from ${rows.length} total`);
  return filtered;
}

// Load themes — id → name map
function loadThemes() {
  const rows = parseCSV(fs.readFileSync(path.join(RB_DIR, 'themes.csv'), 'utf8'));
  const map = {};
  for (const r of rows) map[r.id] = r.name;
  return map;
}

// Load inventories — set_num → [inventory_id, ...]
function loadInventories() {
  const rows = parseCSV(fs.readFileSync(path.join(RB_DIR, 'inventories.csv'), 'utf8'));
  const map = {};
  for (const r of rows) {
    if (!map[r.set_num]) map[r.set_num] = [];
    map[r.set_num].push(r.id);
  }
  return map;
}

// Load inventory_parts — inventory_id → Set<part_num> (unique parts only, skip spares)
function loadInventoryParts() {
  console.log('Loading inventory_parts.csv (large file, please wait)...');
  const rows = parseCSV(fs.readFileSync(path.join(RB_DIR, 'inventory_parts.csv'), 'utf8'));
  const map = {};
  for (const r of rows) {
    if (r.is_spare === 't') continue; // skip spare parts
    if (!map[r.inventory_id]) map[r.inventory_id] = new Set();
    map[r.inventory_id].add(r.part_num);
  }
  console.log(`inventory_parts: ${rows.length} rows loaded`);
  return map;
}

// Score each set
function scoreSets(sets, themes, inventories, invParts, library) {
  const scored = [];
  for (const s of sets) {
    const invIds = inventories[s.set_num] || [];
    // Collect all unique part nums across all inventories for this set
    const allParts = new Set();
    for (const id of invIds) {
      const parts = invParts[id];
      if (parts) for (const p of parts) allParts.add(p);
    }
    const totalParts = allParts.size;
    let printableParts = 0;
    for (const p of allParts) {
      if (library.has(p)) printableParts++;
    }
    const pct = totalParts > 0 ? Math.round(printableParts / totalParts * 100) : 0;
    scored.push({
      setNum: s.set_num,
      name: s.name,
      theme: themes[s.theme_id] || 'Unknown',
      year: parseInt(s.year),
      totalParts,
      printableParts,
      pct,
      rbUrl: `https://rebrickable.com/sets/${s.set_num}/`
    });
  }
  // Sort by pct descending, then name
  scored.sort((a, b) => b.pct - a.pct || a.name.localeCompare(b.name));
  return scored;
}

const sets = loadSets();
const themes = loadThemes();
const inventories = loadInventories();
const invParts = loadInventoryParts();
const scoredSets = scoreSets(sets, themes, inventories, invParts, libraryParts);

console.log(`Scored ${scoredSets.length} sets`);
console.log(`Top 3:`);
scoredSets.slice(0, 3).forEach(s => console.log(`  ${s.setNum} "${s.name}" — ${s.pct}% (${s.printableParts}/${s.totalParts})`));
```

## Steps
1. Append the code above to the END of `build_set_catalog.js` (do not overwrite)
2. Run: `node "E:/Claude/3.Personal Projects/6-22-26/build_set_catalog.js"`
   - NOTE: inventory_parts.csv is 124MB — this may take 30-60 seconds
   - If it crashes with ENOMEM (out of memory), use the streaming fallback below
3. Expected output shape:
   ```
   Library: 491 printable part numbers loaded
   Sets: ~3000 current sets (2020+) from ~22000 total
   Loading inventory_parts.csv (large file, please wait)...
   inventory_parts: ~1000000 rows loaded
   Scored ~3000 sets
   Top 3:
     XXXXX "Some Set Name" — XX% (X/X)
     ...
   ```
4. Verify Top 3 shows reasonable sets with non-zero % printability

## Streaming Fallback (if ENOMEM)
If `readFileSync` crashes on inventory_parts.csv, replace `loadInventoryParts()` with this async streaming version and wrap the bottom execution block in an async IIFE:

```js
const readline = require('readline');

function loadInventoryPartsStream() {
  return new Promise(resolve => {
    const map = {};
    const rl = readline.createInterface({ input: fs.createReadStream(path.join(RB_DIR, 'inventory_parts.csv')) });
    let headers = null;
    let count = 0;
    rl.on('line', line => {
      if (!headers) { headers = line.split(','); return; }
      const vals = line.split(',');
      const row = Object.fromEntries(headers.map((h, i) => [h, vals[i] || '']));
      if (row.is_spare === 't') return;
      if (!map[row.inventory_id]) map[row.inventory_id] = new Set();
      map[row.inventory_id].add(row.part_num);
      count++;
    });
    rl.on('close', () => { console.log(`inventory_parts: ${count} rows loaded`); resolve(map); });
  });
}
```

Then replace bottom execution block with:
```js
const sets = loadSets();
const themes = loadThemes();
const inventories = loadInventories();

(async () => {
  const invParts = await loadInventoryPartsStream();
  const scoredSets = scoreSets(sets, themes, inventories, invParts, libraryParts);
  console.log(`Scored ${scoredSets.length} sets`);
  console.log(`Top 3:`);
  scoredSets.slice(0, 3).forEach(s => console.log(`  ${s.setNum} "${s.name}" — ${s.pct}% (${s.printableParts}/${s.totalParts})`));
})();
```

## Report File
Write results to: `E:/Claude/3.Personal Projects/6-22-26/.superpowers/sdd/task-3-report.md`

Include:
- Status: DONE / BLOCKED / NEEDS_CONTEXT
- Full actual console output from running the script
- Whether streaming fallback was needed
- Top 3 sets with their percentages
