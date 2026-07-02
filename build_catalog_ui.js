'use strict';
const fs = require('fs');
const path = require('path');

const CATEGORIES = ['bricks', 'plates', 'technic', 'tiles', 'duplo'];

function splitCSVLine(line) {
  const fields = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { inQ = !inQ; continue; }
    if (c === ',' && !inQ) { fields.push(cur); cur = ''; continue; }
    cur += c;
  }
  fields.push(cur);
  return fields;
}

function parseCSV(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter(Boolean);
  if (!lines.length) return [];
  const headers = splitCSVLine(lines[0]);
  return lines.slice(1).map(l => {
    const vals = splitCSVLine(l);
    const row = {};
    headers.forEach((h, i) => { row[h] = vals[i] ?? ''; });
    return row;
  });
}

function scanExisting3mf(base) {
  const result = {};
  for (const cat of CATEGORIES) {
    result[cat] = new Set();
    const dir = path.join(base, 'lego', cat);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.3mf')) result[cat].add(f.slice(0, -4));
    }
  }
  return result;
}

function normalizeParts(matched, unmatched, existing) {
  const parts = [];
  for (const r of matched) {
    if (!existing[r.category]?.has(r.filename)) continue;
    parts.push({
      filename: r.filename,
      displayName: r.filename.replace(/_/g, ' '),
      partNum: r.part_num || '?',
      legoName: r.lego_name || '',
      category: r.category,
      status: 'matched',
      confidence: parseInt(r.confidence_pct || '100', 10),
      rbUrl: r.rebrickable_url || ''
    });
  }
  for (const r of unmatched) {
    if (!existing[r.category]?.has(r.filename)) continue;
    parts.push({
      filename: r.filename,
      displayName: r.filename.replace(/_/g, ' '),
      partNum: r.best_guess_num || '?',
      legoName: r.best_guess_name || '',
      category: r.category,
      status: 'unmatched',
      confidence: parseInt(r.confidence_pct || '0', 10),
      rbUrl: r.rebrickable_search || ''
    });
  }
  parts.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return parts;
}

const PART_FILE_MAP_MIN_CONFIDENCE = 80;

function buildPartFileMap(parts) {
  const map = {};
  for (const p of parts) {
    if (p.partNum && p.partNum !== '?' && p.confidence >= PART_FILE_MAP_MIN_CONFIDENCE) {
      map[p.partNum.toLowerCase()] = p.filename;
    }
  }
  return map;
}

function buildSetCatalog(sets, inventories, invParts, partFileMap) {
  // invParts: array of {inventory_id, part_num, quantity, is_spare} row objects
  const invPartsAgg = {};
  for (const row of invParts) {
    if (row.is_spare === 't') continue;
    const invId = row.inventory_id;
    const partNum = row.part_num.toLowerCase();
    if (!invPartsAgg[invId]) invPartsAgg[invId] = {};
    invPartsAgg[invId][partNum] = (invPartsAgg[invId][partNum] || 0) + (parseInt(row.quantity, 10) || 0);
  }
  return buildSetCatalogFromAgg(sets, inventories, invPartsAgg, partFileMap);
}

function buildSetCatalogFromAgg(sets, inventories, invPartsAgg, partFileMap) {
  // invPartsAgg: pre-aggregated { [inventory_id]: { [part_num_lower]: quantity } }
  const latestInv = {};
  for (const r of inventories) {
    if (!latestInv[r.set_num] || parseInt(r.version) > parseInt(latestInv[r.set_num].version)) {
      latestInv[r.set_num] = r;
    }
  }
  const invMap = {};
  for (const [invId, partQtys] of Object.entries(invPartsAgg)) {
    for (const [partNum, qty] of Object.entries(partQtys)) {
      const fn = partFileMap[partNum];
      if (!fn) continue;
      if (!invMap[invId]) invMap[invId] = {};
      invMap[invId][fn] = (invMap[invId][fn] || 0) + qty;
    }
  }
  const catalog = {};
  for (const s of sets) {
    const inv = latestInv[s.set_num];
    if (!inv) continue;
    const parts = invMap[inv.id];
    if (!parts || !Object.keys(parts).length) continue;
    catalog[s.set_num] = { name: s.name, year: s.year || '', theme_id: s.theme_id || '', img_url: s.img_url || '', parts };
  }
  return catalog;
}

function loadParts(base) {
  const existing = scanExisting3mf(base);
  const matched = fs.existsSync(path.join(base, 'parts_matched.csv'))
    ? parseCSV(fs.readFileSync(path.join(base, 'parts_matched.csv'), 'utf8')) : [];
  const unmatched = fs.existsSync(path.join(base, 'parts_unmatched.csv'))
    ? parseCSV(fs.readFileSync(path.join(base, 'parts_unmatched.csv'), 'utf8')) : [];
  return { parts: normalizeParts(matched, unmatched, existing), existing };
}

async function loadSetData(base) {
  const rb = path.join(base, 'rb_data');
  if (!fs.existsSync(rb)) return {};
  const sets = parseCSV(fs.readFileSync(path.join(rb, 'sets.csv'), 'utf8'));
  const inventories = parseCSV(fs.readFileSync(path.join(rb, 'inventories.csv'), 'utf8'));

  const { createInterface } = require('readline');
  // Pre-aggregate during streaming: { [inventory_id]: { [part_num_lower]: quantity } }
  // Spare parts are skipped here to reduce memory.
  const invParts = {};
  let headers = null;
  let count = 0;
  await new Promise((resolve, reject) => {
    const rl = createInterface({
      input: fs.createReadStream(path.join(rb, 'inventory_parts.csv')),
      crlfDelay: Infinity
    });
    rl.on('line', line => {
      if (!headers) { headers = splitCSVLine(line); return; }
      const vals = splitCSVLine(line);
      const row = {};
      headers.forEach((h, i) => { row[h] = vals[i] ?? ''; });
      if (row.is_spare === 't') return;
      const invId = row.inventory_id;
      const partNum = row.part_num.toLowerCase();
      if (!invParts[invId]) invParts[invId] = {};
      invParts[invId][partNum] = (invParts[invId][partNum] || 0) + (parseInt(row.quantity, 10) || 0);
      count++;
    });
    rl.on('close', () => { console.log(`  inventory_parts: ${count} rows loaded`); resolve(); });
    rl.on('error', reject);
  });

  return { sets, inventories, invParts };
}

function loadThemes(base) {
  const f = path.join(base, 'rb_data', 'themes.csv');
  if (!fs.existsSync(f)) return [];
  return parseCSV(fs.readFileSync(f, 'utf8'));
}

module.exports = { parseCSV, normalizeParts, buildSetCatalog, buildSetCatalogFromAgg, loadParts, loadSetData, loadThemes, buildPartFileMap, scanExisting3mf, CATEGORIES };

// ── Build script (run directly) ──────────────────────────────────────────────

async function downloadVendors(vendorDir) {
  const https = require('https');
  const files = {
    'fflate.js':         'https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js',
    'three.min.js':      'https://unpkg.com/three@0.128.0/build/three.min.js',
    '3MFLoader.js':      'https://unpkg.com/three@0.128.0/examples/js/loaders/3MFLoader.js',
    'OrbitControls.js':  'https://unpkg.com/three@0.128.0/examples/js/controls/OrbitControls.js'
  };
  fs.mkdirSync(vendorDir, { recursive: true });
  for (const [name, url] of Object.entries(files)) {
    const dest = path.join(vendorDir, name);
    if (fs.existsSync(dest)) { console.log(`  cached: ${name}`); continue; }
    console.log(`  downloading: ${name}`);
    await new Promise((resolve, reject) => {
      const file = fs.createWriteStream(dest);
      https.get(url, res => {
        if (res.statusCode === 301 || res.statusCode === 302) {
          file.close();
          fs.unlinkSync(dest);
          https.get(res.headers.location, res2 => res2.pipe(file).on('finish', resolve).on('error', reject))
            .on('error', reject);
          return;
        }
        res.pipe(file).on('finish', resolve).on('error', reject);
      }).on('error', reject);
    });
  }
  return {
    fflate:        fs.readFileSync(path.join(vendorDir, 'fflate.js'), 'utf8'),
    three:         fs.readFileSync(path.join(vendorDir, 'three.min.js'), 'utf8'),
    threeMF:       fs.readFileSync(path.join(vendorDir, '3MFLoader.js'), 'utf8'),
    orbitControls: fs.readFileSync(path.join(vendorDir, 'OrbitControls.js'), 'utf8')
  };
}

function generateHtml(parts, setCatalog, vendor, themes) {
  const partsJson  = JSON.stringify(parts).replace(/<\/script>/gi, '<\\/script>');
  const setsJson   = JSON.stringify(setCatalog).replace(/<\/script>/gi, '<\\/script>');
  // Build themes list: only themes that appear in the set catalog, sorted by name
  const usedThemeIds = new Set(Object.values(setCatalog).map(s => s.theme_id).filter(Boolean));
  const filteredThemes = (themes || [])
    .filter(t => usedThemeIds.has(t.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const themesJson = JSON.stringify(filteredThemes).replace(/<\/script>/gi, '<\\/script>');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>LEGO Print Catalog</title>
<style>
/* ── Reset & base ── */
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Arial,sans-serif;font-size:13px;color:#222;background:#f0f0f0;height:100vh;display:flex;flex-direction:column;overflow:hidden}
/* ── Header ── */
#header{background:#1a1a2e;color:#fff;padding:10px 20px;display:flex;align-items:center;gap:16px;flex-shrink:0}
#header h1{font-size:18px;white-space:nowrap}
#header .filters{display:flex;gap:8px;align-items:center;flex:1}
#header input,#header select{padding:5px 8px;border-radius:4px;border:1px solid #555;background:#2a2a4e;color:#fff;font-size:12px}
#header input{width:160px}
#header select{width:120px}
#set-filter{width:90px}
#grant-btn{background:#e74c3c;color:#fff;border:none;padding:6px 14px;border-radius:4px;cursor:pointer;font-weight:bold;white-space:nowrap;font-size:12px}
#grant-btn.granted{background:#27ae60}
/* ── Main layout ── */
#main{display:flex;flex:1;overflow:hidden}
/* ── Catalog list ── */
#list-panel{width:340px;flex-shrink:0;display:flex;flex-direction:column;border-right:2px solid #ddd;background:#fff}
#list-toolbar{padding:6px 10px;background:#f5f5f5;border-bottom:1px solid #ddd;display:flex;gap:6px}
#list-toolbar button{padding:3px 10px;border:1px solid #bbb;border-radius:3px;cursor:pointer;font-size:11px;background:#fff}
#list-toolbar button:hover{background:#e8e8e8}
#list-count{font-size:11px;color:#888;margin-left:auto;line-height:1.8}
#parts-list{flex:1;overflow-y:auto}
.part-row{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid #f0f0f0;cursor:pointer}
.part-row:hover{background:#f9f9f9}
.part-row.active{background:#e8f4fd}
.part-row input[type=checkbox]{width:14px;height:14px;cursor:pointer;flex-shrink:0}
.part-row .name{flex:1;font-size:12px;font-weight:500;line-height:1.3}
.part-row .qty{font-size:10px;color:#fff;background:#2980b9;border-radius:10px;padding:1px 6px;flex-shrink:0}
.part-row .pnum{font-size:10px;color:#999;font-family:monospace;flex-shrink:0}
/* ── Detail panel ── */
#detail-panel{flex:1;display:flex;flex-direction:column;overflow:hidden;background:#fff}
#viewer-wrap{flex:1;position:relative;background:#2a2a3e;min-height:0}
#viewer-canvas{width:100%;height:100%;display:block}
#viewer-msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#888;font-size:14px}
#part-info{padding:14px 18px;border-top:1px solid #eee;display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:12px}
#part-info .label{color:#888;font-weight:bold}
#part-info .val{color:#222}
#part-actions{padding:10px 18px;border-top:1px solid #eee;display:flex;gap:10px;align-items:center;flex-shrink:0}
.mat-btn{padding:5px 14px;border:2px solid #bbb;border-radius:4px;cursor:pointer;font-size:12px;background:#fff;font-weight:bold}
.mat-btn.active{background:#1a1a2e;color:#fff;border-color:#1a1a2e}
#download-btn{margin-left:auto;padding:7px 18px;background:#27ae60;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:bold;font-size:12px}
#download-btn:disabled{background:#bbb;cursor:default}
#queue-btn{padding:7px 14px;background:#2980b9;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:bold;font-size:12px}
/* ── Footer queue bar ── */
#footer{background:#1a1a2e;color:#fff;padding:8px 20px;display:flex;align-items:center;gap:12px;flex-shrink:0;font-size:12px}
#queue-count{flex:1}
#footer select{padding:4px 8px;border-radius:4px;border:1px solid #555;background:#2a2a4e;color:#fff;font-size:12px}
#export-btn{padding:6px 16px;background:#e74c3c;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:bold;font-size:12px}
#export-btn:disabled{background:#555;cursor:default}
/* ── Browse overlay ── */
#browse-btn{background:#8e44ad;color:#fff;border:none;padding:6px 14px;border-radius:4px;cursor:pointer;font-weight:bold;white-space:nowrap;font-size:12px}
#browse-overlay{display:none;position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:100;flex-direction:column}
#browse-overlay.open{display:flex}
#browse-header{background:#1a1a2e;padding:12px 20px;display:flex;align-items:center;gap:12px;flex-shrink:0}
#browse-header h2{color:#fff;font-size:16px;flex:1}
#browse-controls{display:flex;gap:8px;align-items:center}
#browse-controls select,#browse-controls input{padding:5px 8px;border-radius:4px;border:1px solid #555;background:#2a2a4e;color:#fff;font-size:12px}
#browse-controls select{width:220px}
#browse-controls input{width:180px}
#browse-close{background:#e74c3c;color:#fff;border:none;padding:6px 14px;border-radius:4px;cursor:pointer;font-weight:bold;font-size:12px}
#browse-body{flex:1;overflow-y:auto;padding:16px 20px}
#browse-stats{color:#aaa;font-size:12px;margin-bottom:12px}
#set-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px}
.set-card{background:#fff;border-radius:6px;overflow:hidden;cursor:pointer;border:2px solid transparent;transition:border-color 0.15s}
.set-card:hover{border-color:#8e44ad}
.set-card img{width:100%;height:110px;object-fit:contain;background:#f5f5f5;display:block}
.set-card .set-info{padding:8px 10px}
.set-card .set-name{font-size:12px;font-weight:600;line-height:1.3;margin-bottom:4px;color:#1a1a2e}
.set-card .set-meta{font-size:11px;color:#888}
.set-card .set-printable{font-size:11px;color:#27ae60;font-weight:bold}
</style>
</head>
<body>

<div id="header">
  <h1>🧱 LEGO Print Catalog</h1>
  <div class="filters">
    <input id="search" placeholder="Search name or part #" oninput="applyFilters()">
    <select id="cat-filter" onchange="applyFilters()">
      <option value="">All Categories</option>
      <option value="bricks">Bricks</option>
      <option value="plates">Plates</option>
      <option value="technic">Technic</option>
      <option value="tiles">Tiles</option>
      <option value="duplo">Duplo</option>
    </select>
    <input id="set-filter" placeholder="Set # e.g. 42083" oninput="applyFilters()">
  </div>
  <button id="browse-btn" onclick="openBrowse()">🗂 Browse Sets</button>
  <button id="grant-btn" onclick="grantAccess()">📁 Grant Access</button>
</div>

<div id="main">
  <div id="list-panel">
    <div id="list-toolbar">
      <button onclick="selectAll()">Select All</button>
      <button onclick="clearAll()">Clear</button>
      <span id="list-count"></span>
    </div>
    <div id="parts-list"></div>
  </div>
  <div id="detail-panel">
    <div id="viewer-wrap">
      <canvas id="viewer-canvas"></canvas>
      <div id="viewer-msg">Select a part to view its 3D model</div>
    </div>
    <div id="part-info">
      <span class="label">Name</span><span class="val" id="info-name">—</span>
      <span class="label">Part #</span><span class="val" id="info-partnum">—</span>
      <span class="label">Category</span><span class="val" id="info-cat">—</span>
      <span class="label">File</span><span class="val" id="info-file">—</span>
      <span class="label">Status</span><span class="val" id="info-status">—</span>
    </div>
    <div id="part-actions">
      <span style="font-size:11px;color:#888">Material:</span>
      <button class="mat-btn active" data-mat="ABS" onclick="selectMat('ABS')">ABS</button>
      <button class="mat-btn" data-mat="PETG" onclick="selectMat('PETG')">PETG</button>
      <button class="mat-btn" data-mat="PLA" onclick="selectMat('PLA')">PLA</button>
      <button id="download-btn" disabled onclick="downloadCurrent()">⬇ Download for Print</button>
      <button id="queue-btn" onclick="addToQueue()">+ Add to Queue</button>
    </div>
  </div>
</div>

<div id="footer">
  <span id="queue-count">Print Queue: 0 parts selected</span>
  <span style="color:#aaa">Batch material:</span>
  <select id="queue-mat">
    <option>ABS</option><option>PETG</option><option>PLA</option>
  </select>
  <button id="export-btn" disabled onclick="exportQueue()">Export Queue HTML</button>
</div>

<div id="browse-overlay">
  <div id="browse-header">
    <h2>🗂 Browse LEGO Sets</h2>
    <div id="browse-controls">
      <select id="browse-theme" onchange="renderSetGrid()"><option value="">All Themes</option></select>
      <input id="browse-search" placeholder="Search sets…" oninput="renderSetGrid()">
    </div>
    <button id="browse-close" onclick="closeBrowse()">✕ Close</button>
  </div>
  <div id="browse-body">
    <div id="browse-stats"></div>
    <div id="set-grid"></div>
  </div>
</div>

<script>
// ── Embedded data ──
const PARTS  = ${partsJson};
const SETS   = ${setsJson};
const THEMES = ${themesJson};
</script>
<script>
${vendor.fflate}
</script>
<script>
${vendor.three}
</script>
<script>
${vendor.threeMF}
</script>
<script>
${vendor.orbitControls}
</script>
<script>
// ── App state ──
let fsRoot = null;        // FileSystemDirectoryHandle for lego-catalog/
let filtered = [];        // currently visible parts
let activePart = null;    // Part object shown in detail panel
let activeMat = 'ABS';
let queue = new Map();    // filename -> { part, material }
let currentFileBuffer = null; // ArrayBuffer of active part's .3mf
let loadGen = 0;              // incremented on each load3D call to cancel stale loads

// ── File System Access ──
async function grantAccess() {
  try {
    const root = await window.showDirectoryPicker({ mode: 'read' });
    fsRoot = root;
    document.getElementById('grant-btn').textContent = '✅ Access Granted';
    document.getElementById('grant-btn').classList.add('granted');
  } catch (e) {
    if (e.name !== 'AbortError') alert('Could not get folder access: ' + e.message);
  }
}

async function getFileHandle(category, filename) {
  if (!fsRoot) return null;
  try {
    const legoDir = await fsRoot.getDirectoryHandle('lego');
    const catDir  = await legoDir.getDirectoryHandle(category);
    return await catDir.getFileHandle(filename + '.3mf');
  } catch { return null; }
}

// ── Filters ──
function applyFilters() {
  const q   = document.getElementById('search').value.trim().toLowerCase();
  const cat = document.getElementById('cat-filter').value;
  const set = document.getElementById('set-filter').value.trim();

  let pool = PARTS;

  // Set filter: restrict to parts in that set, show quantities
  let setQty = null;
  if (set) {
    const setKey = Object.keys(SETS).find(k => k === set || k.startsWith(set + '-'));
    if (setKey) {
      setQty = SETS[setKey].parts;
      pool = PARTS.filter(p => setQty[p.filename] !== undefined);
    } else {
      pool = [];
    }
  }

  if (cat) pool = pool.filter(p => p.category === cat);
  if (q)   pool = pool.filter(p =>
    p.displayName.toLowerCase().includes(q) || p.partNum.toLowerCase().includes(q));

  filtered = pool;
  renderList(setQty);
  document.getElementById('list-count').textContent = filtered.length + ' parts';
}

// ── List render ──
function renderList(setQty) {
  const container = document.getElementById('parts-list');
  if (!filtered.length) {
    container.innerHTML = '<div style="padding:20px;color:#aaa;text-align:center">No parts match</div>';
    return;
  }
  container.innerHTML = filtered.map(p => {
    const checked = queue.has(p.filename) ? 'checked' : '';
    const active  = activePart?.filename === p.filename ? ' active' : '';
    const qty     = setQty?.[p.filename];
    const qtyTag  = qty ? \`<span class="qty">\${qty}×</span>\` : '';
    const pnumDisplay = (p.confidence != null && p.confidence < 80) ? \`~\${p.partNum}\` : p.partNum;
    return \`<div class="part-row\${active}" data-fn="\${p.filename}" onclick="selectPart(this.dataset.fn)">
      <input type="checkbox" \${checked} onclick="event.stopPropagation();toggleQueue(this.closest('[data-fn]').dataset.fn)">
      <span class="name">\${p.displayName}</span>
      \${qtyTag}
      <span class="pnum" title="\${p.confidence != null && p.confidence < 80 ? 'Low confidence match (~' + p.confidence + '%)' : ''}">\${pnumDisplay}</span>
    </div>\`;
  }).join('');
}

function selectAll() {
  filtered.forEach(p => { if (!queue.has(p.filename)) queue.set(p.filename, { part: p, material: activeMat }); });
  updateQueueBar();
  renderList(null);
}

function clearAll() {
  filtered.forEach(p => queue.delete(p.filename));
  updateQueueBar();
  renderList(null);
}

function toggleQueue(filename) {
  const p = PARTS.find(x => x.filename === filename);
  if (queue.has(filename)) queue.delete(filename);
  else queue.set(filename, { part: p, material: activeMat });
  updateQueueBar();
}

function updateQueueBar() {
  const n = queue.size;
  document.getElementById('queue-count').textContent = 'Print Queue: ' + n + ' part' + (n !== 1 ? 's' : '') + ' selected';
  document.getElementById('export-btn').disabled = n === 0;
}

// ── Detail panel ──
async function selectPart(filename) {
  const p = PARTS.find(x => x.filename === filename);
  if (!p) return;
  activePart = p;
  currentFileBuffer = null;
  document.getElementById('download-btn').disabled = true;
  document.getElementById('info-name').textContent    = p.displayName;
  const confNote = (p.confidence != null && p.confidence < 80) ? \` (~\${p.confidence}% conf)\` : '';
  document.getElementById('info-partnum').textContent = p.partNum + confNote;
  document.getElementById('info-cat').textContent     = p.category[0].toUpperCase() + p.category.slice(1);
  document.getElementById('info-file').textContent    = p.filename + '.3mf';
  document.getElementById('info-status').textContent  = p.status === 'matched' ? (p.confidence >= 80 ? '✅ Identified' : '⚠️ Low-confidence match') : '⚠️ Partial match';
  // Re-render list to show active highlight
  applyFilters();
  // Load 3D
  await load3D(p);
}

// ── Three.js viewer ──
let renderer, scene, camera, controls, animId;
function initRenderer() {
  if (renderer) return;
  const canvas = document.getElementById('viewer-canvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2a2a3e);
  scene.add(new THREE.AmbientLight(0xffffff, 0.6));
  const dir = new THREE.DirectionalLight(0xffffff, 0.8);
  dir.position.set(1, 2, 3);
  scene.add(dir);
  camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
  camera.position.set(0, 50, 150);
  controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true;
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();
  (function animate() { animId = requestAnimationFrame(animate); controls.update(); renderer.render(scene, camera); })();
}

async function load3D(part) {
  const gen = ++loadGen;
  const msg = document.getElementById('viewer-msg');
  if (!fsRoot) { msg.textContent = '📁 Grant folder access first'; msg.style.display = 'flex'; return; }
  msg.textContent = 'Loading…'; msg.style.display = 'flex';
  initRenderer();

  try {
    const fh = await getFileHandle(part.category, part.filename);
    if (gen !== loadGen) return;
    if (!fh) { msg.textContent = '⚠️ File not found — check Grant Access points to lego-catalog/'; return; }

    const file = await fh.getFile();
    if (gen !== loadGen) return;
    const buffer = await file.arrayBuffer();
    if (gen !== loadGen) return;

    currentFileBuffer = buffer;
    document.getElementById('download-btn').disabled = false;

    // Yield before synchronous parse so browser stays responsive
    await new Promise(r => setTimeout(r, 0));
    if (gen !== loadGen) return;

    const loader = new THREE.ThreeMFLoader();
    const obj = loader.parse(buffer);
    if (gen !== loadGen) return;

    // Clear old model only once new one is ready
    scene.children.filter(c => c.isMesh || c.isGroup).forEach(c => scene.remove(c));

    const box = new THREE.Box3().setFromObject(obj);
    const centre = box.getCenter(new THREE.Vector3());
    obj.position.sub(centre);
    const size = box.getSize(new THREE.Vector3()).length();
    const scale = 100 / (size || 1);
    obj.scale.setScalar(scale);

    scene.add(obj);
    msg.style.display = 'none';
  } catch (e) {
    if (gen === loadGen) msg.textContent = '⚠️ Load failed: ' + e.message;
  }
}

// ── Material selector ──
function selectMat(mat) {
  activeMat = mat;
  document.querySelectorAll('.mat-btn').forEach(b => b.classList.toggle('active', b.dataset.mat === mat));
}

// ── Download ──
function downloadCurrent() {
  if (!currentFileBuffer || !activePart) return;
  const blob = new Blob([currentFileBuffer], { type: 'model/3mf' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = activePart.filename + '.3mf';
  a.click();
  URL.revokeObjectURL(url);
}

function addToQueue() {
  if (!activePart) return;
  queue.set(activePart.filename, { part: activePart, material: activeMat });
  updateQueueBar();
  renderList(null);
}

// ── Export queue HTML ──
async function exportQueue() {
  if (!queue.size) return;
  const mat = document.getElementById('queue-mat').value;
  const rows = [];
  for (const [fn, { part }] of queue) {
    let b64 = '';
    const fh = await getFileHandle(part.category, fn);
    if (fh) {
      const buf = await (await fh.getFile()).arrayBuffer();
      const bytes = new Uint8Array(buf);
      let b64str = '';
      for (let i = 0; i < bytes.length; i += 8192)
        b64str += String.fromCharCode(...bytes.subarray(i, i + 8192));
      b64 = btoa(b64str);
    }
    rows.push({ part, material: mat, b64 });
  }
  const rowsHtml = rows.map(({ part, material, b64 }) => {
    const dlLink = b64
      ? \`<a href="data:model/3mf;base64,\${b64}" download="\${part.filename}.3mf"
            style="padding:4px 14px;background:#27ae60;color:#fff;border-radius:4px;text-decoration:none;font-size:12px">⬇ Download</a>\`
      : \`<span style="color:#e74c3c">File unavailable</span>\`;
    return \`<tr>
      <td style="padding:8px 10px;font-weight:600">\${part.displayName}</td>
      <td style="padding:8px 10px;font-family:monospace;color:#888">\${part.partNum}</td>
      <td style="padding:8px 10px">\${part.category}</td>
      <td style="padding:8px 10px;font-weight:bold;color:#2980b9">\${material}</td>
      <td style="padding:8px 10px">\${dlLink}</td>
    </tr>\`;
  }).join('');
  const html = \`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>LEGO Print Queue</title>
<style>body{font-family:Arial,sans-serif;padding:24px}h1{margin-bottom:8px}
table{border-collapse:collapse;width:100%}th{background:#1a1a2e;color:#fff;padding:8px 10px;text-align:left}
tr:nth-child(even){background:#f5f5f5}</style></head><body>
<h1>🧱 LEGO Print Queue</h1>
<p style="color:#888;margin-bottom:16px">Generated \${new Date().toLocaleDateString()} · \${rows.length} parts · Material: \${mat}</p>
<p style="color:#555;margin-bottom:16px;font-size:13px">In Flash Studio: select <strong>LEGO \${mat} @Flashforge AD5X 0.4 nozzle</strong> filament and <strong>0.10mm LEGO @FF AD5X</strong> process.</p>
<table><thead><tr><th>Part Name</th><th>Part #</th><th>Category</th><th>Material</th><th>Download</th></tr></thead>
<tbody>\${rowsHtml}</tbody></table></body></html>\`;
  const blob = new Blob([html], { type: 'text/html' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url; a.download = 'print-queue.html'; a.click();
  URL.revokeObjectURL(url);
}

// ── Browse overlay ──
function openBrowse() {
  // Populate theme dropdown
  const sel = document.getElementById('browse-theme');
  if (sel.options.length === 1) {
    THEMES.forEach(t => {
      const o = document.createElement('option');
      o.value = t.id; o.textContent = t.name;
      sel.appendChild(o);
    });
  }
  document.getElementById('browse-overlay').classList.add('open');
  renderSetGrid();
}

function closeBrowse() {
  document.getElementById('browse-overlay').classList.remove('open');
}

function renderSetGrid() {
  const themeId = document.getElementById('browse-theme').value;
  const q = document.getElementById('browse-search').value.trim().toLowerCase();

  let entries = Object.entries(SETS);
  if (themeId) entries = entries.filter(([, s]) => s.theme_id === themeId);
  if (q) entries = entries.filter(([num, s]) =>
    s.name.toLowerCase().includes(q) || num.toLowerCase().includes(q));

  // Sort by year desc, then name
  entries.sort(([, a], [, b]) => (b.year || '0').localeCompare(a.year || '0') || a.name.localeCompare(b.name));

  document.getElementById('browse-stats').textContent =
    entries.length + ' sets' + (themeId || q ? ' (filtered)' : '');

  document.getElementById('set-grid').innerHTML = entries.map(([setNum, s]) => {
    const printCount = Object.keys(s.parts).length;
    const imgTag = s.img_url
      ? \`<img src="\${s.img_url}" alt="" loading="lazy" onerror="this.style.display='none'">\`
      : \`<div style="height:110px;background:#eee;display:flex;align-items:center;justify-content:center;color:#bbb;font-size:22px">🧱</div>\`;
    return \`<div class="set-card" onclick="selectSetFromBrowse('\${setNum}')">
      \${imgTag}
      <div class="set-info">
        <div class="set-name">\${s.name}</div>
        <div class="set-meta">#\${setNum.replace(/-1$/, '')} · \${s.year || '?'}</div>
        <div class="set-printable">\${printCount} printable part\${printCount !== 1 ? 's' : ''}</div>
      </div>
    </div>\`;
  }).join('');
}

function selectSetFromBrowse(setNum) {
  closeBrowse();
  // Strip version suffix for the filter (42083-1 → 42083)
  const num = setNum.replace(/-\d+$/, '');
  document.getElementById('set-filter').value = num;
  applyFilters();
  // Show set info in viewer message
  const s = SETS[setNum];
  if (s) {
    const msg = document.getElementById('viewer-msg');
    msg.textContent = s.name + ' — select a part to view in 3D';
    msg.style.display = 'flex';
    if (renderer) scene.children.filter(c => c.isMesh || c.isGroup).forEach(c => scene.remove(c));
    activePart = null;
    currentFileBuffer = null;
    document.getElementById('download-btn').disabled = true;
  }
}

// ── Init ──
applyFilters();
</script>
</body>
</html>`;
}

async function main() {
  const base = __dirname;
  const vendorDir = path.join(base, '_vendor');
  const outDir    = path.join(base, 'catalog-ui');
  fs.mkdirSync(outDir, { recursive: true });

  console.log('Downloading vendor JS...');
  const vendor = await downloadVendors(vendorDir);

  console.log('Loading part data...');
  const { parts } = loadParts(base);
  console.log(`  ${parts.length} parts with .3mf files`);

  console.log('Loading set data...');
  let setCatalog = {};
  let themes = [];
  try {
    const { sets, inventories, invParts } = await loadSetData(base);
    const pfm = buildPartFileMap(parts);
    setCatalog = buildSetCatalogFromAgg(sets, inventories, invParts, pfm);
    themes = loadThemes(base);
    console.log(`  ${Object.keys(setCatalog).length} sets with printable parts`);
    console.log(`  ${themes.length} themes loaded`);
  } catch (e) {
    console.log(`  (no rb_data: ${e.message})`);
  }

  console.log('Generating index.html...');
  const html = generateHtml(parts, setCatalog, vendor, themes);
  fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
  const sizeMB = (html.length / 1024 / 1024).toFixed(1);
  console.log(`  catalog-ui/index.html — ${sizeMB} MB`);
  console.log('Done. Open catalog-ui/index.html in Chrome.');
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
