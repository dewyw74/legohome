const fs = require('fs');
const path = require('path');

const BASE = __dirname;
const RB_DIR = path.join(BASE, 'rb_data');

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

function loadLibrary() {
  const rows = parseCSV(fs.readFileSync(path.join(BASE, 'parts_matched.csv'), 'utf8'));
  const parts = new Set(rows.map(r => r.part_num).filter(Boolean));
  // Also include ldraw filenames directly (they are part numbers by design)
  const ldrawDir = path.join(BASE, 'lego', 'ldraw');
  for (const f of fs.readdirSync(ldrawDir)) {
    if (f.endsWith('.3mf')) parts.add(f.replace('.3mf', '').toLowerCase());
  }
  console.log(`Library: ${parts.size} printable part numbers loaded`);
  return parts;
}

const libraryParts = loadLibrary();

function loadSets() {
  const rows = parseCSV(fs.readFileSync(path.join(RB_DIR, 'sets.csv'), 'utf8'));
  const filtered = rows.filter(r => parseInt(r.year) >= 2020);
  console.log(`Sets: ${filtered.length} current sets (2020+) from ${rows.length} total`);
  return filtered;
}

function loadThemes() {
  const rows = parseCSV(fs.readFileSync(path.join(RB_DIR, 'themes.csv'), 'utf8'));
  const map = {};
  for (const r of rows) map[r.id] = r.name;
  return map;
}

function loadInventories() {
  const rows = parseCSV(fs.readFileSync(path.join(RB_DIR, 'inventories.csv'), 'utf8'));
  const map = {};
  for (const r of rows) {
    if (!map[r.set_num]) map[r.set_num] = [];
    map[r.set_num].push(r.id);
  }
  return map;
}

function loadInventoryParts() {
  console.log('Loading inventory_parts.csv (large file, please wait)...');
  const rows = parseCSV(fs.readFileSync(path.join(RB_DIR, 'inventory_parts.csv'), 'utf8'));
  const map = {};
  for (const r of rows) {
    if (r.is_spare === 't') continue;
    if (!map[r.inventory_id]) map[r.inventory_id] = {};
    const inv = map[r.inventory_id];
    if (!inv[r.part_num]) inv[r.part_num] = { qty: 0, colors: new Set() };
    inv[r.part_num].qty += parseInt(r.quantity) || 1;
    inv[r.part_num].colors.add(r.color_id);
  }
  console.log(`inventory_parts: ${rows.length} rows loaded`);
  return map;
}

function loadPartNames() {
  const rows = parseCSV(fs.readFileSync(path.join(BASE, 'parts.csv'), 'utf8'));
  const map = new Map();
  for (const r of rows) if (r.part_num && r.name) map.set(r.part_num, r.name);
  return map;
}

function scoreSets(sets, themes, inventories, invParts, library) {
  const scored = [];
  for (const s of sets) {
    const invIds = inventories[s.set_num] || [];
    // Aggregate qty + distinct colors per unique part across all inventory versions
    const partData = {};
    for (const id of invIds) {
      const parts = invParts[id];
      if (!parts) continue;
      for (const [p, { qty, colors }] of Object.entries(parts)) {
        if (!partData[p]) partData[p] = { qty: 0, colors: new Set() };
        partData[p].qty += qty;
        for (const c of colors) partData[p].colors.add(c);
      }
    }
    const have = [], need = [];
    let totalQty = 0, printableQty = 0;
    for (const [p, { qty, colors }] of Object.entries(partData)) {
      const noprint = p.replace(/pr\d+.*$/i, '');
      const noassy  = p.replace(/(?:[a-z]*)c\d+$/i, '');
      const nopat   = p.replace(/pat\d+$/i, '');
      totalQty += qty;
      if (library.has(p) || library.has(noprint) || library.has(noassy) || library.has(nopat)) {
        printableQty += qty;
        have.push([p, qty, colors.size]);
      } else {
        need.push(p);
      }
    }
    const total = Object.keys(partData).length;
    const pct = totalQty > 0 ? Math.round(printableQty / totalQty * 100) : 0;
    const legoNum = s.set_num.replace(/-\d+$/, '');
    scored.push({
      setNum: s.set_num, legoNum, name: s.name, theme: themes[s.theme_id] || 'Unknown',
      year: parseInt(s.year), totalParts: total, printableParts: have.length,
      totalQty, printableQty, pct,
      rbUrl: `https://rebrickable.com/sets/${s.set_num}/`,
      legoUrl: `https://brickset.com/sets/${encodeURIComponent(legoNum)}`,
      img: s.img_url || '', have, need
    });
  }
  scored.sort((a, b) => b.pct - a.pct || a.name.localeCompare(b.name));
  return scored;
}

const sets = loadSets();
const themes = loadThemes();
const inventories = loadInventories();
const invParts = loadInventoryParts();
const partNames = loadPartNames();
const scoredSets = scoreSets(sets, themes, inventories, invParts, libraryParts);

console.log(`Scored ${scoredSets.length} sets`);
scoredSets.slice(0, 3).forEach(s => console.log(`  ${s.setNum} "${s.name}" — ${s.pct}% (${s.printableParts}/${s.totalParts})`));

function generateHTML(scoredSets, opts, partNames) {
  const { title, subtitle, headerBg, accentColor, chipActiveBg, tagBg, tagColor, outputLabel } = opts;
  const themeList = [...new Set(scoredSets.map(s => s.theme))].sort();
  const total = scoredSets.length;
  const avg = Math.round(scoredSets.reduce((s, x) => s + x.pct, 0) / total);
  const top = scoredSets[0];
  const withAny = scoredSets.filter(s => s.pct > 0).length;

  const themeOptions = themeList.map(t => {
    const safe = t.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return `<option value="${safe}">${safe}</option>`;
  }).join('');

  const years = [...new Set(scoredSets.map(s => s.year))].sort((a, b) => b - a);
  const yearOptions = years.map(y => `<option value="${y}">${y}</option>`).join('');

  // Build part name lookup for all parts appearing in any set
  const usedParts = new Set();
  for (const s of scoredSets) { for (const p of s.have) usedParts.add(p); for (const p of s.need) usedParts.add(p); }
  const pnames = {};
  for (const p of usedParts) { const n = partNames.get(p); if (n) pnames[p] = n; }

  // u/rb_u reconstructed in JS to save ~1MB; img kept since CDN path varies
  const dataJson = JSON.stringify(scoredSets.map((s, i) => ({
    i, n: s.legoNum, rb: s.setNum, m: s.name, t: s.theme, y: s.year,
    p: s.totalParts, r: s.printableParts, q: s.totalQty, rq: s.printableQty, c: s.pct, img: s.img
  })));
  // h+nd stored as unparsed string — V8 skips parsing at startup, only deserializes on first modal open
  const detsJson = JSON.stringify(scoredSets.map(s => ({ h: s.have, nd: s.need })))
    .replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 12px; color: #222; background: #f0f0f0; }
  .header { background: ${headerBg}; color: #fff; padding: 20px 32px; }
  .header h1 { font-size: 24px; margin-bottom: 4px; }
  .header .sub { color: #aaa; font-size: 13px; }
  .manual-btn { display: inline-block; margin-top: 10px; padding: 6px 14px; background: rgba(255,255,255,0.15); color: #fff; border: 1px solid rgba(255,255,255,0.35); border-radius: 6px; font-size: 12px; text-decoration: none; cursor: pointer; }
  .manual-btn:hover { background: rgba(255,255,255,0.25); }
  .stats { display: flex; gap: 32px; margin-top: 14px; flex-wrap: wrap; }
  .stat .val { font-size: 26px; font-weight: bold; color: ${accentColor}; }
  .stat .lbl { font-size: 10px; color: #aaa; text-transform: uppercase; }
  .controls { background: #fff; padding: 10px 32px; border-bottom: 2px solid #ddd; position: sticky; top: 0; z-index: 10; box-shadow: 0 2px 6px rgba(0,0,0,.1); }
  .controls-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .controls label { font-size: 11px; font-weight: bold; color: #555; white-space: nowrap; }
  .theme-select { padding: 4px 8px; border: 1px solid #ccc; border-radius: 6px; font-size: 11px; min-width: 200px; max-width: 320px; background: #fff; cursor: pointer; }
  .pagination-row { display: flex; align-items: center; gap: 12px; padding-top: 4px; }
  .pagination-row button { padding: 3px 12px; border: 1px solid #ccc; border-radius: 4px; background: #f5f5f5; cursor: pointer; font-size: 11px; }
  .pagination-row button:disabled { opacity: 0.4; cursor: default; }
  .pagination-row button:not(:disabled):hover { background: #e0e0e0; }
  #pageInfo { font-size: 11px; color: #666; }
  .search-box { padding: 4px 10px; border: 1px solid #ccc; border-radius: 12px; font-size: 11px; width: 200px; }
  .year-select { padding: 4px 8px; border: 1px solid #ccc; border-radius: 6px; font-size: 11px; background: #fff; cursor: pointer; }
  .pct-input { width: 54px; padding: 4px 6px; border: 1px solid #ccc; border-radius: 6px; font-size: 11px; text-align: center; }
  .content { padding: 16px 32px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,.08); }
  thead tr { background: #f5f5f5; }
  th { padding: 8px 10px; text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: #555; border-bottom: 2px solid #ddd; cursor: pointer; user-select: none; white-space: nowrap; }
  th:hover { background: #e8e8e8; }
  td { padding: 6px 10px; border-bottom: 1px solid #eee; vertical-align: middle; }
  tr:hover { background: #fafafa; }
  td.rank { color: #bbb; font-size: 11px; width: 40px; }
  td.setnum { white-space: nowrap; }
  td.setnum a.lego-link { font-family: monospace; font-weight: bold; color: ${chipActiveBg}; text-decoration: none; display: block; }
  td.setnum a.lego-link:hover { text-decoration: underline; }
  td.setnum a.rb-link { font-family: monospace; font-size: 10px; color: #999; text-decoration: none; display: block; margin-top: 1px; }
  td.setnum a.rb-link:hover { color: #555; text-decoration: underline; }
  td.setname { font-weight: 600; max-width: 260px; }
  td.year { color: #888; }
  td.parts, td.printable { text-align: right; color: #555; }
  .theme-tag { font-size: 10px; padding: 2px 7px; background: ${tagBg}; color: ${tagColor}; border-radius: 10px; white-space: nowrap; }
  .bar-wrap { display: flex; align-items: center; gap: 6px; min-width: 120px; }
  .bar { height: 10px; border-radius: 5px; min-width: 2px; }
  .pct-label { font-weight: bold; font-size: 11px; white-space: nowrap; }
  .empty { text-align: center; padding: 40px; color: #aaa; }
  .footer { text-align: center; padding: 20px; color: #888; font-size: 11px; }
  td.setname a { color: inherit; text-decoration: none; cursor: pointer; }
  td.setname a:hover { text-decoration: underline; color: ${chipActiveBg}; }
  .modal-overlay { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.6); z-index: 100; overflow-y: auto; }
  .modal-overlay.open { display: flex; align-items: flex-start; justify-content: center; padding: 40px 16px; }
  .modal { background: #fff; border-radius: 12px; width: 100%; max-width: 800px; overflow: hidden; box-shadow: 0 8px 40px rgba(0,0,0,0.3); }
  .modal-header { background: ${headerBg}; color: #fff; padding: 16px 20px; display: flex; align-items: center; gap: 16px; }
  .modal-header img { width: 80px; height: 60px; object-fit: contain; background: #fff; border-radius: 6px; padding: 4px; flex-shrink: 0; }
  .modal-header .modal-title { flex: 1; }
  .modal-header .modal-title h2 { font-size: 16px; margin-bottom: 4px; }
  .modal-header .modal-title .modal-meta { font-size: 12px; color: #aaa; }
  .modal-close { background: rgba(255,255,255,0.2); border: none; color: #fff; font-size: 18px; width: 30px; height: 30px; border-radius: 50%; cursor: pointer; line-height: 30px; text-align: center; flex-shrink: 0; }
  .modal-close:hover { background: rgba(255,255,255,0.35); }
  .modal-body { padding: 12px 16px 0; }
  .part-col h3 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px; padding-bottom: 6px; border-bottom: 2px solid; }
  .part-col.need h3 { color: #e74c3c; border-color: #e74c3c; }
  .part-col.have h3 { color: #27ae60; border-color: #27ae60; }
  .part-list { list-style: none; max-height: 360px; overflow-y: auto; }
  .part-list li { padding: 5px 0; border-bottom: 1px solid #f0f0f0; font-size: 11px; display: flex; align-items: center; gap: 8px; }
  .part-list li .pnum a { font-family: monospace; color: #2980b9; text-decoration: none; font-size: 11px; }
  .part-list li .pnum a:hover { text-decoration: underline; }
  .part-list li .pname { color: #333; flex: 1; }
  .part-list li .qty { font-size: 10px; color: #27ae60; font-weight: bold; white-space: nowrap; flex-shrink: 0; }
  .part-list li .clr { font-size: 10px; color: #888; white-space: nowrap; flex-shrink: 0; }
  .part-list li .file { font-family: monospace; font-size: 10px; color: #999; white-space: nowrap; flex-shrink: 0; }
  .part-list li .bl-link { font-size: 10px; color: #aaa; text-decoration: none; white-space: nowrap; flex-shrink: 0; }
  .part-list li .bl-link:hover { color: #e74c3c; text-decoration: underline; }
  .modal-footer { padding: 12px 20px; background: #f8f8f8; border-top: 1px solid #eee; display: flex; gap: 8px; align-items: center; justify-content: flex-end; flex-wrap: wrap; }
  .modal-footer a { font-size: 12px; padding: 6px 14px; border-radius: 6px; text-decoration: none; }
  .modal-footer a.rb-btn { background: #e8f0fe; color: #1a73e8; }
  .modal-footer a.bs-btn { background: #fff3e0; color: #e65100; }
  .modal-footer button.build-btn { font-size: 12px; padding: 6px 14px; border-radius: 6px; border: none; cursor: pointer; background: #1a1a2e; color: #fff; margin-right: auto; }
  .modal-footer button.build-btn:hover { background: #2c2c4e; }
  @media print {
    body { background: #fff; }
    .controls { display: none; }
    .header { background: ${headerBg} !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .bar { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    table { box-shadow: none; }
  }
</style>
</head>
<body>

<div class="header">
  <h1>🧱 ${title}</h1>
  <div class="sub">${subtitle}</div>
  <a class="manual-btn" href="LEGO_Print_Manual_AD5X.pdf" target="_blank">📄 Open Print Manual</a>
  <a class="manual-btn" href="https://www.lego.com/en-us/service/buildinginstructions" target="_blank">🧱 Official Build Instructions</a>
  <div class="stats">
    <div class="stat"><div class="val">${total}</div><div class="lbl">Total Sets</div></div>
    <div class="stat"><div class="val">${withAny}</div><div class="lbl">Any Printable Parts</div></div>
    <div class="stat"><div class="val">${avg}%</div><div class="lbl">Avg Printability</div></div>
    <div class="stat"><div class="val">${top.pct}%</div><div class="lbl">Best Match</div></div>
  </div>
</div>

<div class="controls">
  <div class="controls-row">
    <label>THEME:</label>
    <select class="theme-select" id="themeSelect" onchange="applyFilters()">
      <option value="__all__">All Themes</option>
      ${themeOptions}
    </select>
    <label>YEAR:</label>
    <select class="year-select" id="yearSelect" onchange="applyFilters()">
      <option value="__all__">All Years</option>
      ${yearOptions}
    </select>
    <label>MIN&nbsp;%:</label>
    <input class="pct-input" id="minPct" type="number" min="0" max="100" value="0" oninput="applyFilters()">
    <input class="search-box" id="searchBox" placeholder="Search set name or number..." oninput="applyFilters()">
    <button id="prevBtn" onclick="prevPage()" disabled style="margin-left:auto">← Prev</button>
    <span id="pageInfo"></span>
    <button id="nextBtn" onclick="nextPage()">Next →</button>
  </div>
</div>

<div class="content">
<table id="setTable">
  <thead>
    <tr>
      <th onclick="doSort('rank')">#</th>
      <th onclick="doSort('n')">Set #</th>
      <th onclick="doSort('m')">Name</th>
      <th onclick="doSort('t')">Theme</th>
      <th onclick="doSort('y')">Year</th>
      <th onclick="doSort('p')" title="Unique part types in set">Parts</th>
      <th onclick="doSort('r')" title="Parts you can print">Printable</th>
      <th onclick="doSort('c')">Printability %</th>
    </tr>
  </thead>
  <tbody id="tableBody"></tbody>
</table>
</div>

<div class="footer">${outputLabel} · ${total} sets · Generated ${new Date().toLocaleDateString('en-US', {year:'numeric',month:'long',day:'numeric'})}</div>

<div class="modal-overlay" id="modalOverlay" onclick="closeModal(event)">
  <div class="modal" id="modal">
    <div class="modal-header">
      <img id="modalImg" src="" alt="">
      <div class="modal-title">
        <h2 id="modalName"></h2>
        <div class="modal-meta" id="modalMeta"></div>
      </div>
      <button class="modal-close" onclick="closeDetail()">✕</button>
    </div>
    <div class="modal-body">
      <div class="part-col have" id="haveSection" style="display:none">
        <h3 id="haveTitle">Can Print (0)</h3>
        <ul class="part-list" id="haveList"></ul>
      </div>
      <div class="part-col need" id="needSection">
        <h3 id="needTitle">Need to Buy (0)</h3>
        <ul class="part-list" id="needList"></ul>
      </div>
    </div>
    <div class="modal-footer">
      <button class="build-btn" onclick="showBuildGuide()">🖨 Build Guide</button>
      <a id="modalRbLink" class="rb-btn" target="_blank">Rebrickable</a>
      <a id="modalBsLink" class="bs-btn" target="_blank">Brickset</a>
    </div>
  </div>
</div>

<script>
const DATA = ${dataJson};
const _DETS_RAW = \`${detsJson}\`;
const _PNAMES_RAW = \`${JSON.stringify(pnames).replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$')}\`;
let _DETS = null, _PNAMES = null;
function getDets(i) { if (!_DETS) { _DETS = JSON.parse(_DETS_RAW); _PNAMES = JSON.parse(_PNAMES_RAW); } return _DETS[i] || {h:[],nd:[]}; }
function getPnames() { if (!_PNAMES) { _DETS = JSON.parse(_DETS_RAW); _PNAMES = JSON.parse(_PNAMES_RAW); } return _PNAMES; }
const PAGE_SIZE = 150;
let filtered = DATA;
let currentPage = 0;
let sortKey = 'c';
let sortDir = -1;

function pctColor(c) { return c >= 50 ? '#27ae60' : c >= 20 ? '#e67e22' : '#e74c3c'; }

function renderRows() {
  const start = currentPage * PAGE_SIZE;
  const slice = filtered.slice(start, start + PAGE_SIZE);
  const tbody = document.getElementById('tableBody');
  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty">No sets match your filters.</td></tr>';
    document.getElementById('pageInfo').textContent = '0 sets';
    document.getElementById('prevBtn').disabled = true;
    document.getElementById('nextBtn').disabled = true;
    return;
  }
  tbody.innerHTML = slice.map((s, i) => {
    const rank = start + i + 1;
    const dataIdx = s.i;
    const c = pctColor(s.c);
    const bw = Math.max(s.c, 1);
    const safeTheme = s.t.replace(/&/g,'&amp;').replace(/</g,'&lt;');
    const safeName = s.m.replace(/&/g,'&amp;').replace(/</g,'&lt;');
    return \`<tr>
      <td class="rank">\${rank}</td>
      <td class="setnum"><a class="lego-link" href="https://brickset.com/sets/\${encodeURIComponent(s.n)}" target="_blank" title="View on Brickset">\${s.n}</a><a class="rb-link" href="https://rebrickable.com/sets/\${s.rb}/" target="_blank" title="View on Rebrickable">\${s.rb}</a></td>
      <td class="setname"><a onclick="showDetail(\${dataIdx})">\${safeName}</a></td>
      <td class="theme"><span class="theme-tag">\${safeTheme}</span></td>
      <td class="year">\${s.y}</td>
      <td class="parts">\${s.p}</td>
      <td class="printable">\${s.r}</td>
      <td class="pct-cell">
        <div class="bar-wrap">
          <div class="bar" style="width:\${bw}%;background:\${c}"></div>
          <span class="pct-label" style="color:\${c}">\${s.c}%</span>
        </div>
      </td>
    </tr>\`;
  }).join('');
  const total = filtered.length;
  const totalPages = Math.ceil(total / PAGE_SIZE);
  document.getElementById('pageInfo').textContent = \`Page \${currentPage + 1} of \${totalPages} · \${total} sets\`;
  document.getElementById('prevBtn').disabled = currentPage === 0;
  document.getElementById('nextBtn').disabled = currentPage >= totalPages - 1;
}

function applyFilters() {
  const theme = document.getElementById('themeSelect').value;
  const year = document.getElementById('yearSelect').value;
  const minPct = parseInt(document.getElementById('minPct').value) || 0;
  const term = document.getElementById('searchBox').value.toLowerCase();
  filtered = DATA.filter(s => {
    if (theme !== '__all__' && s.t !== theme) return false;
    if (year !== '__all__' && s.y !== parseInt(year)) return false;
    if (s.c < minPct) return false;
    if (term && !s.m.toLowerCase().includes(term) && !s.n.toLowerCase().includes(term) && !s.rb.toLowerCase().includes(term)) return false;
    return true;
  });
  applySort();
}

function applySort() {
  const numKeys = ['y','p','r','c'];
  filtered = [...filtered].sort((a, b) => {
    if (sortKey === 'rank') return 0;
    const av = a[sortKey], bv = b[sortKey];
    if (numKeys.includes(sortKey)) return sortDir * (bv - av);
    return sortDir * String(av).localeCompare(String(bv));
  });
  currentPage = 0;
  renderRows();
}

function doSort(key) {
  if (sortKey === key) { sortDir *= -1; } else { sortKey = key; sortDir = -1; }
  applySort();
}

function prevPage() { if (currentPage > 0) { currentPage--; renderRows(); window.scrollTo(0, 0); } }
function nextPage() { const tp = Math.ceil(filtered.length / PAGE_SIZE); if (currentPage < tp - 1) { currentPage++; renderRows(); window.scrollTo(0, 0); } }

function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

function makePartList(nums) {
  if (!nums || !nums.length) return '<li style="color:#aaa;font-size:11px;padding:4px 0">None</li>';
  const pn = getPnames();
  return nums.slice().sort().map(p => {
    const name = esc(pn[p] || '');
    const ep = esc(p);
    const rbUrl = 'https://rebrickable.com/parts/' + encodeURIComponent(p) + '/';
    const blUrl = 'https://www.bricklink.com/v2/catalog/catalogitem.page?P=' + encodeURIComponent(p);
    return \`<li><span class="pnum"><a href="\${rbUrl}" target="_blank">\${ep}</a></span><span class="pname">\${name}</span><a class="bl-link" href="\${blUrl}" target="_blank">BrickLink</a></li>\`;
  }).join('');
}

function makeHaveList(parts) {
  if (!parts || !parts.length) return '<li style="color:#aaa;font-size:11px;padding:4px 0">None</li>';
  const pn = getPnames();
  return parts.slice().sort((a,b) => a[0].localeCompare(b[0])).map(([p, qty, colorCount]) => {
    const name = esc(pn[p] || '');
    const ep = esc(p);
    const rbUrl = 'https://rebrickable.com/parts/' + encodeURIComponent(p) + '/';
    const file = ep + '.3mf';
    const clrStr = colorCount === 1 ? '1 color' : colorCount + ' colors';
    return \`<li><span class="pnum"><a href="\${rbUrl}" target="_blank">\${ep}</a></span><span class="pname">\${name}</span><span class="qty">×\${qty}</span><span class="clr">\${clrStr}</span><span class="file">\${file}</span></li>\`;
  }).join('');
}

let _currentSet = null;

function showDetail(dataIdx) {
  const s = DATA[dataIdx];
  _currentSet = s;
  document.getElementById('modalImg').src = s.img || '';
  document.getElementById('modalName').textContent = s.m;
  document.getElementById('modalMeta').textContent = \`\${s.y} · \${s.t} · \${s.p} unique parts · \${s.r} printable (\${s.c}%)\`;
  const dets = getDets(s.i);
  const nd = dets.nd || [], h = dets.h || [];
  const showHave = nd.length === 0 && h.length > 0;
  document.getElementById('haveSection').style.display = showHave ? '' : 'none';
  document.getElementById('needSection').style.display = showHave ? 'none' : '';
  if (showHave) {
    document.getElementById('haveTitle').textContent = \`Can Print (\${h.length})\`;
    document.getElementById('haveList').innerHTML = makeHaveList(h);
  } else {
    document.getElementById('needTitle').textContent = \`Need to Buy (\${nd.length})\`;
    document.getElementById('needList').innerHTML = makePartList(nd);
  }
  document.getElementById('modalRbLink').href = 'https://rebrickable.com/sets/' + s.rb + '/';
  document.getElementById('modalBsLink').href = 'https://brickset.com/sets/' + encodeURIComponent(s.n);
  document.getElementById('modalOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
}

function showBuildGuide() {
  const s = _currentSet;
  if (!s) return;
  const dets = getDets(s.i);
  const nd = dets.nd || [], h = dets.h || [];
  const pn = getPnames();
  const instrUrl = 'https://www.lego.com/en-us/service/buildinginstructions/' + encodeURIComponent(s.n);
  const rbUrl = 'https://rebrickable.com/sets/' + s.rb + '/';
  const rows = nd.slice().sort().map(p => {
    const name = esc(pn[p] || '');
    const ep = esc(p);
    const partRb = 'https://rebrickable.com/parts/' + encodeURIComponent(p) + '/';
    const partBl = 'https://www.bricklink.com/v2/catalog/catalogitem.page?P=' + encodeURIComponent(p);
    return \`<tr><td><a href="\${partRb}" target="_blank">\${ep}</a></td><td>\${name}</td><td><a href="\${partBl}" target="_blank">BrickLink</a></td></tr>\`;
  }).join('');
  const printable = s.p > 0 ? Math.round(s.r / s.p * 100) : 0;
  const html = \`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<title>Build Guide – \${esc(s.m)}</title>
<style>
  body { font-family: Arial, sans-serif; font-size: 13px; color: #222; max-width: 860px; margin: 0 auto; padding: 24px; }
  .header { display: flex; gap: 20px; align-items: flex-start; margin-bottom: 20px; padding-bottom: 16px; border-bottom: 2px solid #eee; }
  .header img { width: 120px; height: 90px; object-fit: contain; border: 1px solid #eee; border-radius: 6px; background: #fafafa; }
  h1 { font-size: 22px; margin: 0 0 6px; }
  .meta { color: #666; font-size: 12px; margin-bottom: 10px; }
  .stats { display: flex; gap: 16px; flex-wrap: wrap; }
  .stat { background: #f5f5f5; border-radius: 8px; padding: 8px 16px; text-align: center; }
  .stat .val { font-size: 20px; font-weight: bold; color: #2980b9; }
  .stat .lbl { font-size: 10px; color: #888; text-transform: uppercase; }
  .actions { margin: 16px 0; display: flex; gap: 10px; flex-wrap: wrap; }
  .actions a { padding: 8px 16px; border-radius: 6px; text-decoration: none; font-size: 12px; font-weight: bold; }
  .btn-lego { background: #e31e24; color: #fff; }
  .btn-rb { background: #e8f0fe; color: #1a73e8; }
  .btn-print { background: #f0f0f0; color: #333; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.5px; color: #e74c3c; margin: 20px 0 8px; padding-bottom: 6px; border-bottom: 2px solid #e74c3c; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: #888; padding: 6px 8px; border-bottom: 2px solid #eee; }
  td { padding: 5px 8px; border-bottom: 1px solid #f0f0f0; font-size: 12px; }
  td:first-child { font-family: monospace; white-space: nowrap; }
  td a { color: #2980b9; text-decoration: none; }
  td a:hover { text-decoration: underline; }
  .none { color: #aaa; padding: 12px 0; }
  @media print { .actions .btn-print { display: none; } }
</style></head><body>
<div class="header">
  \${s.img ? \`<img src="\${esc(s.img)}" alt="">\` : ''}
  <div>
    <h1>\${esc(s.m)}</h1>
    <div class="meta">Set \${esc(s.n)} &nbsp;·&nbsp; \${s.y} &nbsp;·&nbsp; \${esc(s.t)}</div>
    <div class="stats">
      <div class="stat"><div class="val">\${s.p}</div><div class="lbl">Total Parts</div></div>
      <div class="stat"><div class="val">\${s.r}</div><div class="lbl">Can Print</div></div>
      <div class="stat"><div class="val">\${nd.length}</div><div class="lbl">Need to Buy</div></div>
      <div class="stat"><div class="val">\${printable}%</div><div class="lbl">Printable</div></div>
    </div>
  </div>
</div>
<div class="actions">
  <a class="btn-lego" href="\${instrUrl}" target="_blank">🧱 Build Instructions</a>
  <a class="btn-rb" href="\${rbUrl}" target="_blank">View on Rebrickable</a>
  <a class="btn-print" href="#" onclick="window.print();return false;">🖨 Print This Page</a>
</div>
<h2 style="color:#27ae60;border-color:#27ae60">Can Print (\${h.length})</h2>
\${h.length === 0 ? '<p class="none">No printable parts.</p>' : \`<table><thead><tr><th>Part #</th><th>Name</th><th>File</th><th>Qty</th><th>Colors</th></tr></thead><tbody>\${h.slice().sort((a,b)=>a[0].localeCompare(b[0])).map(([p,qty,colorCount])=>{const name=esc(pn[p]||'');const ep=esc(p);const rbUrl='https://rebrickable.com/parts/'+encodeURIComponent(p)+'/';return \`<tr><td><a href="\${rbUrl}" target="_blank">\${ep}</a></td><td>\${name}</td><td style="font-family:monospace;font-size:11px">\${ep}.3mf</td><td style="text-align:center">\${qty}</td><td style="text-align:center">\${colorCount}</td></tr>\`;}).join('')}</tbody></table>\`}
<h2>Parts to Buy (\${nd.length})</h2>
\${nd.length === 0
  ? '<p class="none">All parts in this set are printable!</p>'
  : \`<table><thead><tr><th>Part #</th><th>Name</th><th>Order</th></tr></thead><tbody>\${rows}</tbody></table>\`}
<p style="color:#aaa;font-size:10px;margin-top:24px">Generated from LEGO 3D Print Library · \${new Date().toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric'})}</p>
</body></html>\`;
  const w = window.open('', '_blank');
  w.document.write(html);
  w.document.close();
}

function closeDetail() {
  document.getElementById('modalOverlay').classList.remove('open');
  document.body.style.overflow = '';
}

function closeModal(e) { if (e.target === document.getElementById('modalOverlay')) closeDetail(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDetail(); });

renderRows();
</script>
</body>
</html>`;
}

const html = generateHTML(scoredSets, {
  title: 'LEGO Set Printability Catalog 2020–2026',
  subtitle: 'How much of each current LEGO set you can 3D print from your local library',
  headerBg: '#1a1a2e',
  accentColor: '#4fc3f7',
  chipActiveBg: '#2980b9',
  tagBg: '#eef2f7',
  tagColor: '#2c3e50',
  outputLabel: 'LEGO Set Printability Catalog · 2020–2026'
}, partNames);

fs.writeFileSync(path.join(BASE, 'catalog_current.html'), html, 'utf8');
console.log(`\nWrote catalog_current.html`);
console.log(`Sets: ${scoredSets.length} | Avg: ${Math.round(scoredSets.reduce((s,x)=>s+x.pct,0)/scoredSets.length)}%`);
