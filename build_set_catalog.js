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
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
    font-size: 14px; color: #222; background: #eef0f3; }

  /* ── Header ── */
  .header { background: #1a1a2e; color: #fff; padding: 18px 24px 14px; }
  .header h1 { font-size: 22px; font-weight: 700; margin-bottom: 2px; }
  .header .sub { font-size: 13px; color: #8899bb; }
  .header-links { margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap; }
  .header-links a { display: inline-block; padding: 7px 14px; background: rgba(255,255,255,.13);
    color: #fff; border: 1px solid rgba(255,255,255,.25); border-radius: 8px;
    font-size: 12px; text-decoration: none; }
  .header-links a:hover { background: rgba(255,255,255,.22); }

  /* ── Stats bar ── */
  .stats-bar { background: #16213e; display: flex; gap: 0; border-bottom: 2px solid #0f3460; }
  .stat { padding: 10px 24px; border-right: 1px solid #243060; }
  .stat .val { font-size: 22px; font-weight: 800; color: #4fc3f7; }
  .stat .lbl { font-size: 10px; color: #6688aa; text-transform: uppercase; letter-spacing: .5px; }

  /* ── Controls (sticky) ── */
  .controls { background: #1a1a2e; padding: 10px 20px; position: sticky; top: 0; z-index: 20;
    box-shadow: 0 3px 10px rgba(0,0,0,.4); }
  .controls-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .search-box { flex: 1 1 200px; padding: 0 14px; border: none; border-radius: 8px;
    font-size: 14px; height: 44px; min-width: 0; background: #fff; color: #222; }
  .search-box:focus { outline: 3px solid #4fc3f7; }
  .ctrl-select { padding: 0 10px; border: none; border-radius: 8px; font-size: 13px;
    height: 44px; background: #fff; color: #222; cursor: pointer; }
  .ctrl-select:focus { outline: 3px solid #4fc3f7; }
  .ctrl-num { width: 72px; padding: 0 8px; border: none; border-radius: 8px;
    font-size: 13px; height: 44px; background: #fff; color: #222; text-align: center; }
  .ctrl-num:focus { outline: 3px solid #4fc3f7; }
  .count-badge { color: #6688aa; font-size: 13px; white-space: nowrap; margin-left: auto; }

  /* ── Card grid ── */
  .grid { display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px; padding: 20px 24px; }
  @media (max-width: 1399px) { .grid { grid-template-columns: repeat(3, 1fr); } }
  @media (max-width: 899px)  { .grid { grid-template-columns: repeat(2, 1fr); } }
  @media (max-width: 539px)  { .grid { grid-template-columns: 1fr; } }

  .card { background: #fff; border-radius: 10px; overflow: hidden; cursor: pointer;
    box-shadow: 0 2px 8px rgba(0,0,0,.1); transition: box-shadow .15s, transform .1s;
    border-left: 5px solid #ccc; display: flex; flex-direction: column; }
  .card:hover  { box-shadow: 0 6px 20px rgba(0,0,0,.18); transform: translateY(-2px); }
  .card:focus  { outline: 3px solid #2980b9; outline-offset: 2px; box-shadow: 0 0 0 5px rgba(41,128,185,.3); }
  .card:active { transform: translateY(0); }
  .card-img img { width: 100%; aspect-ratio: 16/9; object-fit: cover; display: block; }
  .card-no-img { width: 100%; aspect-ratio: 16/9; display: flex; align-items: center;
    justify-content: center; font-size: 44px; background: #f5f5f5; }
  .card-body { padding: 12px 14px 14px; flex: 1; display: flex; flex-direction: column; gap: 6px; }
  .card-name { font-weight: 700; font-size: 14px; line-height: 1.3;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .card-meta { font-size: 12px; color: #888; }
  .progress-wrap { height: 10px; background: #eee; border-radius: 5px; overflow: hidden; }
  .progress-bar { height: 100%; border-radius: 5px; }
  .card-stat { font-size: 12px; color: #555; margin-top: 2px; }
  .empty-grid { grid-column: 1/-1; text-align: center; padding: 60px; color: #999; font-size: 16px; }

  /* ── Modal ── */
  .modal-overlay { display: none; position: fixed; inset: 0; background: rgba(0,0,0,.6);
    z-index: 100; overflow-y: auto; }
  .modal-overlay.open { display: flex; align-items: flex-start; justify-content: center; padding: 32px 16px; }
  .modal { background: #fff; border-radius: 14px; width: 100%; max-width: 820px;
    overflow: hidden; box-shadow: 0 12px 48px rgba(0,0,0,.35); }
  .modal-header { background: #1a1a2e; color: #fff; padding: 18px 20px;
    display: flex; align-items: center; gap: 16px; }
  .modal-header img { width: 90px; height: 68px; object-fit: contain; background: #fff;
    border-radius: 8px; padding: 4px; flex-shrink: 0; }
  .modal-title { flex: 1; min-width: 0; }
  .modal-title h2 { font-size: 17px; margin-bottom: 3px; }
  .modal-title .modal-sub { font-size: 12px; color: #8899bb; }
  .modal-close { background: rgba(255,255,255,.18); border: none; color: #fff;
    font-size: 20px; width: 48px; height: 48px; border-radius: 50%; cursor: pointer;
    flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
  .modal-close:hover { background: rgba(255,255,255,.32); }
  .modal-close:focus { outline: 3px solid #4fc3f7; }
  .modal-stats { padding: 16px 20px; border-bottom: 1px solid #eee; }
  .modal-bar-wrap { height: 16px; background: #eee; border-radius: 8px; overflow: hidden; margin-bottom: 8px; }
  .modal-bar { height: 100%; border-radius: 8px; }
  .modal-qty { font-size: 15px; font-weight: 700; margin-bottom: 3px; }
  .modal-unique { font-size: 12px; color: #888; }
  .modal-body { padding: 14px 20px 0; }
  .part-col h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .5px;
    margin-bottom: 8px; padding-bottom: 6px; border-bottom: 2px solid; }
  .part-col.need h3 { color: #e74c3c; border-color: #e74c3c; }
  .part-col.have h3 { color: #27ae60; border-color: #27ae60; }
  .part-list { list-style: none; max-height: 380px; overflow-y: auto; }
  .part-list li { padding: 7px 0; border-bottom: 1px solid #f0f0f0; font-size: 12px;
    display: flex; align-items: center; gap: 8px; min-height: 36px; }
  .part-list li .pnum a { font-family: monospace; color: #2980b9; text-decoration: none; font-size: 12px; }
  .part-list li .pnum a:hover { text-decoration: underline; }
  .part-list li .pname { color: #333; flex: 1; }
  .part-list li .qty { font-size: 11px; color: #27ae60; font-weight: bold; white-space: nowrap; flex-shrink: 0; }
  .part-list li .clr { font-size: 11px; color: #888; white-space: nowrap; flex-shrink: 0; }
  .part-list li .file { font-family: monospace; font-size: 10px; color: #999; white-space: nowrap; flex-shrink: 0; }
  .part-list li .bl-link { font-size: 11px; color: #aaa; text-decoration: none; white-space: nowrap; flex-shrink: 0; }
  .part-list li .bl-link:hover { color: #e74c3c; text-decoration: underline; }
  .modal-footer { padding: 14px 20px; background: #f8f8f8; border-top: 1px solid #eee;
    display: flex; gap: 10px; align-items: center; justify-content: flex-end; flex-wrap: wrap; }
  .build-btn { padding: 10px 18px; background: #27ae60; color: #fff; border: none;
    border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; min-height: 44px; }
  .build-btn:hover { background: #229954; }
  .build-btn:focus { outline: 3px solid #27ae60; outline-offset: 2px; }
  .rb-btn, .bs-btn { padding: 10px 18px; border-radius: 8px; text-decoration: none;
    font-size: 13px; font-weight: 600; min-height: 44px; display: flex; align-items: center; }
  .rb-btn { background: #e8f0fe; color: #1a73e8; }
  .rb-btn:hover { background: #d2e3fc; }
  .bs-btn { background: #f0f0f0; color: #333; }
  .bs-btn:hover { background: #e0e0e0; }
  .footer { text-align: center; padding: 24px; color: #aaa; font-size: 11px; }
</style>
</head>
<body>

<div class="header">
  <h1>🧱 ${title}</h1>
  <div class="sub">${subtitle}</div>
  <div class="header-links">
    <a href="LEGO_Print_Manual_AD5X.pdf" target="_blank">📄 Print Manual</a>
    <a href="https://www.lego.com/en-us/service/buildinginstructions" target="_blank">🧱 Build Instructions</a>
  </div>
</div>
<div class="stats-bar">
  <div class="stat"><div class="val">${total}</div><div class="lbl">Sets</div></div>
  <div class="stat"><div class="val">${withAny}</div><div class="lbl">Any Printable</div></div>
  <div class="stat"><div class="val">${avg}%</div><div class="lbl">Avg %</div></div>
  <div class="stat"><div class="val">${top.pct}%</div><div class="lbl">Best Match</div></div>
</div>

<div class="controls">
  <div class="controls-row">
    <input class="search-box" id="searchBox" type="search" placeholder="🔍 Search sets..." oninput="applyFilters()" aria-label="Search sets">
    <select class="ctrl-select" id="yearSelect" onchange="applyFilters()" aria-label="Year">
      <option value="__all__">All Years</option>
      ${yearOptions}
    </select>
    <select class="ctrl-select" id="themeSelect" onchange="applyFilters()" aria-label="Theme">
      <option value="__all__">All Themes</option>
      ${themeOptions}
    </select>
    <input class="ctrl-num" id="minPct" type="number" min="0" max="100" value="0"
      placeholder="Min %" oninput="applyFilters()" aria-label="Minimum printability percent">
    <select class="ctrl-select" id="sortSelect" onchange="doSort(this.value)" aria-label="Sort by">
      <option value="c">Best % ↓</option>
      <option value="rq">Most pieces</option>
      <option value="y">Newest</option>
      <option value="m">A–Z</option>
    </select>
    <span class="count-badge" id="countBadge" aria-live="polite">0 sets</span>
  </div>
</div>

<div class="grid" id="grid"></div>

<div class="modal-overlay" id="modalOverlay" onclick="closeModal(event)">
  <div class="modal" id="modal">
    <div class="modal-header">
      <img id="modalImg" src="" alt="">
      <div class="modal-title">
        <h2 id="modalName"></h2>
        <div class="modal-sub" id="modalSub"></div>
      </div>
      <button class="modal-close" onclick="closeDetail()" aria-label="Close">✕</button>
    </div>
    <div class="modal-stats" id="modalStats">
      <div class="modal-bar-wrap"><div class="modal-bar" id="modalBar"></div></div>
      <div class="modal-qty" id="modalQty"></div>
      <div class="modal-unique" id="modalUnique"></div>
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
const PAGE_SIZE = 200;
let filtered = DATA;
let sortKey = 'c';

function pctColor(c) { return c >= 50 ? '#27ae60' : c >= 20 ? '#e67e22' : '#e74c3c'; }

function renderCards() {
  const grid = document.getElementById('grid');
  if (filtered.length === 0) {
    grid.innerHTML = '<div class="empty-grid">No sets match your filters.</div>';
    document.getElementById('countBadge').textContent = '0 sets';
    return;
  }
  const slice = filtered.slice(0, PAGE_SIZE);
  grid.innerHTML = slice.map((s, idx) => {
    const col = pctColor(s.c);
    const imgHtml = s.img
      ? \`<img src="\${s.img}" alt="\${esc(s.m)}" loading="lazy">\`
      : '<div class="card-no-img">🧱</div>';
    return \`<div class="card" role="button" tabindex="0"
        style="border-left-color:\${col}"
        onclick="showDetail(\${idx})"
        onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();showDetail(\${idx});}">
      <div class="card-img">\${imgHtml}</div>
      <div class="card-body">
        <div class="card-name">\${esc(s.m)}</div>
        <div class="card-meta">\${s.y} · \${esc(s.t)}</div>
        <div class="progress-wrap">
          <div class="progress-bar" style="width:\${s.c}%;background:\${col}"></div>
        </div>
        <div class="card-stat">\${s.rq} / \${s.q} pieces · <strong style="color:\${col}">\${s.c}%</strong></div>
      </div>
    </div>\`;
  }).join('');
  document.getElementById('countBadge').textContent =
    filtered.length > PAGE_SIZE
      ? \`\${PAGE_SIZE} of \${filtered.length} sets\`
      : \`\${filtered.length} sets\`;
}

function applyFilters() {
  const theme = document.getElementById('themeSelect').value;
  const year  = document.getElementById('yearSelect').value;
  const minPct = parseInt(document.getElementById('minPct').value) || 0;
  const term   = document.getElementById('searchBox').value.toLowerCase();
  filtered = DATA.filter(s => {
    if (theme !== '__all__' && s.t !== theme) return false;
    if (year  !== '__all__' && s.y !== parseInt(year)) return false;
    if (s.c < minPct) return false;
    if (term && !s.m.toLowerCase().includes(term) &&
        !s.n.toLowerCase().includes(term) &&
        !s.rb.toLowerCase().includes(term)) return false;
    return true;
  });
  applySort();
}

function applySort() {
  const numKeys = ['y', 'p', 'r', 'q', 'rq', 'c'];
  filtered = [...filtered].sort((a, b) => {
    const av = a[sortKey], bv = b[sortKey];
    if (numKeys.includes(sortKey)) return bv - av;
    return String(av).localeCompare(String(bv));
  });
  renderCards();
}

function doSort(key) {
  sortKey = key;
  applySort();
}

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
  const s = filtered[dataIdx];
  _currentSet = s;
  document.getElementById('modalImg').src = s.img || '';
  document.getElementById('modalName').textContent = s.m;
  document.getElementById('modalSub').textContent = \`\${s.y} · \${s.t}\`;
  const col = pctColor(s.c);
  document.getElementById('modalBar').style.width = s.c + '%';
  document.getElementById('modalBar').style.background = col;
  document.getElementById('modalQty').innerHTML =
    \`<span style="color:\${col}">\${s.c}%</span> — \${s.rq.toLocaleString()} / \${s.q.toLocaleString()} pieces printable\`;
  document.getElementById('modalUnique').textContent =
    \`\${s.r} / \${s.p} unique part types covered\`;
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
  const printable = s.q > 0 ? s.c : 0;  // already quantity-weighted pct from DATA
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
      <div class="stat"><div class="val">\${s.q}</div><div class="lbl">Total Pieces</div></div>
      <div class="stat"><div class="val">\${s.rq}</div><div class="lbl">Printable Pieces</div></div>
      <div class="stat"><div class="val">\${nd.length}</div><div class="lbl">Parts to Buy</div></div>
      <div class="stat"><div class="val">\${printable}%</div><div class="lbl">Printable %</div></div>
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

applyFilters();
</script>
<div class="footer">${outputLabel} · ${total} sets · Generated ${new Date().toLocaleDateString('en-US', {year:'numeric',month:'long',day:'numeric'})}</div>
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
