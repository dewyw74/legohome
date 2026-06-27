# LEGO Set Printability Catalog — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate `catalog_current.html` — a printable catalog of all LEGO sets from 2020–2026 showing what percentage of each set's parts are in the local 3D print library.

**Architecture:** Download Rebrickable bulk CSVs → decompress → join sets+inventories+inventory_parts+themes → cross-reference against local `parts_matched.csv` part numbers → render static HTML sorted by printability %.

**Tech Stack:** Node.js (built-ins only: `https`, `fs`, `zlib`, `path`). No npm install needed. Same CSV parsing pattern as existing `build_catalog.js`.

## Global Constraints

- Node.js built-ins only — no `npm install`
- All scripts in `E:/Claude/3.Personal Projects/6-22-26/`
- Downloaded Rebrickable CSVs go in `E:/Claude/3.Personal Projects/6-22-26/rb_data/`
- Output: `E:/Claude/3.Personal Projects/6-22-26/catalog_current.html`
- "Printable" = part number exists in `parts_matched.csv` (quantity-agnostic)
- Filter sets: `year >= 2020` only
- Show ALL sets including 0% printability

---

### Task 1: Download Rebrickable Bulk Data

**Files:**
- Create: `download_rb_data.js`
- Creates dir: `rb_data/` containing `sets.csv`, `inventories.csv`, `inventory_parts.csv`, `themes.csv`

**Interfaces:**
- Produces: `rb_data/sets.csv`, `rb_data/inventories.csv`, `rb_data/inventory_parts.csv`, `rb_data/themes.csv`

- [ ] **Step 1: Create `download_rb_data.js`**

```js
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, 'rb_data');
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR);

const FILES = [
  { url: 'https://cdn.rebrickable.com/media/downloads/sets.csv.gz',            out: 'sets.csv' },
  { url: 'https://cdn.rebrickable.com/media/downloads/inventories.csv.gz',     out: 'inventories.csv' },
  { url: 'https://cdn.rebrickable.com/media/downloads/inventory_parts.csv.gz', out: 'inventory_parts.csv' },
  { url: 'https://cdn.rebrickable.com/media/downloads/themes.csv.gz',          out: 'themes.csv' },
];

function download(url, outPath) {
  return new Promise((resolve, reject) => {
    console.log(`Downloading ${path.basename(outPath)}...`);
    const file = fs.createWriteStream(outPath);
    https.get(url, res => {
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      res.pipe(zlib.createGunzip()).pipe(file);
      file.on('finish', () => { file.close(); console.log(`  ✓ ${path.basename(outPath)}`); resolve(); });
    }).on('error', reject);
  });
}

(async () => {
  for (const f of FILES) {
    await download(f.url, path.join(OUT_DIR, f.out));
  }
  console.log('All Rebrickable data downloaded.');
})();
```

- [ ] **Step 2: Run and verify**

```bash
node download_rb_data.js
```

Expected output:
```
Downloading sets.csv...
  ✓ sets.csv
Downloading inventories.csv...
  ✓ inventories.csv
Downloading inventory_parts.csv...
  ✓ inventory_parts.csv
Downloading themes.csv...
  ✓ themes.csv
All Rebrickable data downloaded.
```

- [ ] **Step 3: Verify file headers**

```bash
head -2 rb_data/sets.csv
head -2 rb_data/inventories.csv
head -2 rb_data/inventory_parts.csv
head -2 rb_data/themes.csv
```

Expected — `sets.csv`: `set_num,name,year,theme_id,num_parts`  
Expected — `inventories.csv`: `id,version,set_num`  
Expected — `inventory_parts.csv`: `inventory_id,part_num,color_id,quantity,is_spare,img_url`  
Expected — `themes.csv`: `id,name,parent_id`

---

### Task 2: Build Part Library Index

**Files:**
- Create: `build_set_catalog.js` (sections added incrementally across tasks)

**Interfaces:**
- Consumes: `parts_matched.csv` (columns: `category`, `filename`, `part_num`, `lego_name`, `rb_category`, `confidence_pct`, `rebrickable_url`, `bricklink_url`)
- Produces: `libraryParts` — `Set<string>` of part numbers (e.g. `'3005'`, `'3062a'`)

- [ ] **Step 1: Create `build_set_catalog.js` with CSV parser and library loader**

```js
const fs = require('fs');
const path = require('path');

const BASE = __dirname;
const RB_DIR = path.join(BASE, 'rb_data');

// CSV parser — handles quoted fields with embedded commas
function parseCSV(text) {
  const lines = text.trim().split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/"/g, '').trim());
  return lines.slice(1).map(line => {
    const vals = [];
    let cur = '', inQ = false;
    for (const ch of line) {
      if (ch === '"') inQ = !inQ;
      else if (ch === ',' && !inQ) { vals.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    vals.push(cur.trim());
    return Object.fromEntries(headers.map((h, i) => [h, (vals[i] || '').replace(/"/g, '')]));
  });
}

// Load local library — set of part numbers we can print
function loadLibrary() {
  const rows = parseCSV(fs.readFileSync(path.join(BASE, 'parts_matched.csv'), 'utf8'));
  const parts = new Set(rows.map(r => r.part_num).filter(Boolean));
  console.log(`Library: ${parts.size} printable part numbers loaded`);
  return parts;
}

const libraryParts = loadLibrary();
```

- [ ] **Step 2: Run smoke check**

```bash
node -e "require('./build_set_catalog.js')" 2>&1 | head -5
```

Expected: `Library: 787 printable part numbers loaded` (number may vary slightly)

---

### Task 3: Parse and Join Rebrickable Data

**Files:**
- Modify: `build_set_catalog.js` — append data loading and join logic

**Interfaces:**
- Consumes: `rb_data/sets.csv`, `rb_data/inventories.csv`, `rb_data/inventory_parts.csv`, `rb_data/themes.csv`
- Produces: `scoredSets` — array of `{ setNum, name, theme, year, totalParts, printableParts, pct, rbUrl }`

- [ ] **Step 1: Append data loading to `build_set_catalog.js`**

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

- [ ] **Step 2: Run and verify scoring**

```bash
node build_set_catalog.js
```

Expected output (values will vary):
```
Library: 787 printable part numbers loaded
Sets: ~3000 current sets (2020+) from ~22000 total
Loading inventory_parts.csv (large file, please wait)...
inventory_parts: ~1000000 rows loaded
Scored ~3000 sets
Top 3:
  XXXXX "Some Set" — 45% (9/20)
  ...
```

If `inventory_parts.csv` load throws `ENOMEM`, the file is too large for `readFileSync`. In that case, replace with streaming line-reader (see note at end of plan).

---

### Task 4: Generate HTML Catalog

**Files:**
- Modify: `build_set_catalog.js` — append HTML generation and file write

**Interfaces:**
- Consumes: `scoredSets` array from Task 3
- Produces: `catalog_current.html`

- [ ] **Step 1: Append HTML generator to `build_set_catalog.js`**

```js
function generateHTML(scoredSets) {
  // Collect unique themes for nav chips
  const themeSet = [...new Set(scoredSets.map(s => s.theme))].sort();

  // Stats
  const total = scoredSets.length;
  const avg = Math.round(scoredSets.reduce((s, x) => s + x.pct, 0) / total);
  const top = scoredSets[0];
  const withAny = scoredSets.filter(s => s.pct > 0).length;

  // Theme chips for nav
  const themeChips = themeSet.map(t =>
    `<button class="chip" onclick="filterTheme(this,'${t.replace(/'/g, "\\'")}')">${t}</button>`
  ).join('\n    ');

  // Table rows
  const rows = scoredSets.map((s, i) => {
    const pctColor = s.pct >= 50 ? '#27ae60' : s.pct >= 20 ? '#e67e22' : '#e74c3c';
    const barWidth = Math.max(s.pct, 1);
    return `<tr data-theme="${s.theme.replace(/"/g, '&quot;')}">
      <td class="rank">${i + 1}</td>
      <td class="setnum"><a href="${s.rbUrl}" target="_blank">${s.setNum}</a></td>
      <td class="setname">${s.name}</td>
      <td class="theme"><span class="theme-tag">${s.theme}</span></td>
      <td class="year">${s.year}</td>
      <td class="parts">${s.totalParts}</td>
      <td class="printable">${s.printableParts}</td>
      <td class="pct-cell">
        <div class="bar-wrap">
          <div class="bar" style="width:${barWidth}%;background:${pctColor}"></div>
          <span class="pct-label" style="color:${pctColor}">${s.pct}%</span>
        </div>
      </td>
    </tr>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>LEGO Set Printability Catalog (2020–2026)</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 12px; color: #222; background: #f0f0f0; }
  .header { background: #1a1a2e; color: #fff; padding: 20px 32px; }
  .header h1 { font-size: 24px; margin-bottom: 4px; }
  .header .sub { color: #aaa; font-size: 13px; }
  .stats { display: flex; gap: 32px; margin-top: 14px; }
  .stat .val { font-size: 26px; font-weight: bold; color: #4fc3f7; }
  .stat .lbl { font-size: 10px; color: #aaa; text-transform: uppercase; }
  .controls { background: #fff; padding: 10px 32px; border-bottom: 2px solid #ddd; position: sticky; top: 0; z-index: 10; box-shadow: 0 2px 6px rgba(0,0,0,.1); }
  .controls-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .controls label { font-size: 11px; font-weight: bold; color: #555; }
  .chip { font-size: 11px; padding: 3px 10px; border-radius: 12px; border: 1px solid #ccc; background: #f5f5f5; cursor: pointer; }
  .chip.active { background: #2980b9; color: #fff; border-color: #2980b9; }
  .chip-all { background: #1a1a2e; color: #fff; border-color: #1a1a2e; }
  .chip-all.active { opacity: 0.7; }
  .content { padding: 16px 32px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,.08); }
  thead tr { background: #f5f5f5; }
  th { padding: 8px 10px; text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: #555; border-bottom: 2px solid #ddd; cursor: pointer; user-select: none; }
  th:hover { background: #e8e8e8; }
  td { padding: 6px 10px; border-bottom: 1px solid #eee; vertical-align: middle; }
  tr:hover { background: #fafafa; }
  tr.hidden { display: none; }
  td.rank { color: #bbb; font-size: 11px; width: 40px; }
  td.setnum a { font-family: monospace; font-weight: bold; color: #2980b9; text-decoration: none; }
  td.setnum a:hover { text-decoration: underline; }
  td.setname { font-weight: 600; max-width: 260px; }
  td.year { color: #888; }
  td.parts, td.printable { text-align: right; color: #555; }
  .theme-tag { font-size: 10px; padding: 2px 7px; background: #eef2f7; color: #2c3e50; border-radius: 10px; white-space: nowrap; }
  .bar-wrap { display: flex; align-items: center; gap: 6px; min-width: 120px; }
  .bar { height: 10px; border-radius: 5px; min-width: 2px; transition: width 0.2s; }
  .pct-label { font-weight: bold; font-size: 11px; white-space: nowrap; }
  .footer { text-align: center; padding: 20px; color: #888; font-size: 11px; }
  .count-label { font-size: 11px; color: #888; margin-left: auto; }

  @media print {
    body { background: #fff; }
    .controls { display: none; }
    .header { background: #1a1a2e !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .bar { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    table { box-shadow: none; }
  }
</style>
</head>
<body>

<div class="header">
  <h1>🧱 LEGO Set Printability Catalog <span style="font-size:16px;color:#aaa">2020–2026</span></h1>
  <div class="sub">How much of each LEGO set you can 3D print from your local library</div>
  <div class="stats">
    <div class="stat"><div class="val">${total}</div><div class="lbl">Sets</div></div>
    <div class="stat"><div class="val">${withAny}</div><div class="lbl">Any Printable Parts</div></div>
    <div class="stat"><div class="val">${avg}%</div><div class="lbl">Avg Printability</div></div>
    <div class="stat"><div class="val">${top.pct}%</div><div class="lbl">Best: ${top.name.substring(0,20)}</div></div>
  </div>
</div>

<div class="controls">
  <div class="controls-row">
    <label>THEME:</label>
    <button class="chip chip-all active" onclick="filterTheme(this,'__all__')">All</button>
    ${themeChips}
    <span class="count-label" id="countLabel">${total} sets shown</span>
  </div>
</div>

<div class="content">
<table id="setTable">
  <thead>
    <tr>
      <th onclick="sortTable(0)">#</th>
      <th onclick="sortTable(1)">Set #</th>
      <th onclick="sortTable(2)">Name</th>
      <th onclick="sortTable(3)">Theme</th>
      <th onclick="sortTable(4)">Year</th>
      <th onclick="sortTable(5)" title="Unique part types in set">Parts</th>
      <th onclick="sortTable(6)" title="Parts you can print">Printable</th>
      <th onclick="sortTable(7)">Printability %</th>
    </tr>
  </thead>
  <tbody id="tableBody">
${rows}
  </tbody>
</table>
</div>

<div class="footer">LEGO Set Printability Catalog · ${total} sets · Generated ${new Date().toLocaleDateString('en-US', {year:'numeric',month:'long',day:'numeric'})}</div>

<script>
let activeTheme = '__all__';

function filterTheme(btn, theme) {
  activeTheme = theme;
  document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
  btn.classList.add('active');
  const rows = document.querySelectorAll('#tableBody tr');
  let shown = 0;
  rows.forEach(row => {
    const match = theme === '__all__' || row.dataset.theme === theme;
    row.classList.toggle('hidden', !match);
    if (match) shown++;
  });
  document.getElementById('countLabel').textContent = shown + ' sets shown';
}

function sortTable(col) {
  const tbody = document.getElementById('tableBody');
  const rows = Array.from(tbody.querySelectorAll('tr'));
  const getText = (row, c) => row.querySelectorAll('td')[c]?.textContent.trim() || '';
  const numCols = [0, 4, 5, 6, 7];
  rows.sort((a, b) => {
    const av = getText(a, col), bv = getText(b, col);
    if (numCols.includes(col)) return parseFloat(bv) - parseFloat(av);
    return av.localeCompare(bv);
  });
  rows.forEach(r => tbody.appendChild(r));
  // Renumber rank column
  rows.forEach((r, i) => { const td = r.querySelector('td.rank'); if (td) td.textContent = i + 1; });
}
</script>
</body>
</html>`;
}

const html = generateHTML(scoredSets);
fs.writeFileSync(path.join(BASE, 'catalog_current.html'), html, 'utf8');
console.log(`\nWrote catalog_current.html`);
console.log(`Sets: ${scoredSets.length} | Avg printability: ${Math.round(scoredSets.reduce((s,x)=>s+x.pct,0)/scoredSets.length)}%`);
```

- [ ] **Step 2: Run full pipeline**

```bash
node build_set_catalog.js
```

Expected output:
```
Library: 787 printable part numbers loaded
Sets: ~3000 current sets (2020+) from ~22000 total
...
Wrote catalog_current.html
Sets: ~3000 | Avg printability: X%
```

- [ ] **Step 3: Open and verify `catalog_current.html` in browser**

Check:
- Header stats show correct set count, avg %, best set
- Theme chips filter rows correctly
- % bars are color-coded (green ≥ 50%, orange 20–49%, red < 20%)
- Clicking column headers re-sorts
- 0% sets are visible (not hidden)
- Set numbers link to Rebrickable

---

## Fallback: Streaming Parser for Large `inventory_parts.csv`

If Task 3 fails with `ENOMEM` (out of memory), replace the `loadInventoryParts()` call with this streaming version:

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
// Then call: const invParts = await loadInventoryPartsStream();
// (wrap main body in async IIFE if using this)
```
