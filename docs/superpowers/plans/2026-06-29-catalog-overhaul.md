# LEGO Catalog Overhaul — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quantity-weighted printability scoring, accessible card-grid UI (CP/ADHD), and Printables-sourced 3D models replacing parametric approximations.

**Architecture:** Three changes to `build_set_catalog.js` (scoring + UI), plus one new script `fetch_external_models.js`. Changes are sequential: scoring first (new DATA fields), then UI (reads new fields), then external models (replace files before rebuild).

**Tech Stack:** Node.js (build scripts), vanilla HTML/CSS/JS (catalog output), Printables GraphQL API (no auth), Thingiverse REST API (requires token in `.env`), `ldraw_utils.js` for STL→3MF conversion.

## Global Constraints

- Output file: `catalog_current.html` (written by `build_set_catalog.js`)
- Lazy-parse infrastructure (`_DETS_RAW`, `_PNAMES_RAW`, `getDets()`, `getPnames()`) must be preserved unchanged
- All interactive elements: minimum 44px tall, no hover-only interactions
- `build3mfFromStl` and `parseStl` imported from `./ldraw_utils`
- Parametric files in `lego/ldraw/*.3mf` — replace in-place, no gaps allowed (keep parametric if external not found)
- Part numbers for parametric shapes (17 total): `2835 80909 upn0145 41685 4623a 56752 67687 737b 6512 30569 41733 3700b 6919 upn0089 upn0181 upn0199 79998`

---

### Task 1: Quantity-Weighted Scoring

**Files:**
- Modify: `build_set_catalog.js` (two locations: `scoreSets()` function, DATA serialization)

**Interfaces:**
- Produces: `s.totalQty` (int), `s.printableQty` (int) on each scored set object
- Produces: `q` and `rq` fields added to each DATA entry in `dataJson`

- [ ] **Step 1: Update `scoreSets()` to track piece quantities**

In `build_set_catalog.js`, find the `scoreSets()` function (~line 84). The existing loop builds `partData` and then classifies into `have`/`need`. Replace the classification block and `pct` line:

Current code (find this):
```js
    const have = [], need = [];
    for (const [p, { qty, colors }] of Object.entries(partData)) {
      const noprint = p.replace(/pr\d+.*$/i, '');
      const noassy  = p.replace(/(?:[a-z]*)c\d+$/i, '');
      const nopat   = p.replace(/pat\d+$/i, '');
      if (library.has(p) || library.has(noprint) || library.has(noassy) || library.has(nopat)) {
        have.push([p, qty, colors.size]);
      } else {
        need.push(p);
      }
    }
    const total = Object.keys(partData).length;
    const pct = total > 0 ? Math.round(have.length / total * 100) : 0;
```

Replace with:
```js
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
```

- [ ] **Step 2: Add `totalQty`/`printableQty` to the scored object**

In the same function, find the `scored.push({...})` call. Add the two new fields:

Current code (find this):
```js
      setNum: s.set_num, legoNum, name: s.name, theme: themes[s.theme_id] || 'Unknown',
      year: parseInt(s.year), totalParts: total, printableParts: have.length, pct,
```

Replace with:
```js
      setNum: s.set_num, legoNum, name: s.name, theme: themes[s.theme_id] || 'Unknown',
      year: parseInt(s.year), totalParts: total, printableParts: have.length,
      totalQty, printableQty, pct,
```

- [ ] **Step 3: Add `q`/`rq` to the DATA serialization**

Find the `dataJson` line (~line 158):
```js
    p: s.totalParts, r: s.printableParts, c: s.pct, img: s.img
```

Replace with:
```js
    p: s.totalParts, r: s.printableParts, q: s.totalQty, rq: s.printableQty, c: s.pct, img: s.img
```

- [ ] **Step 4: Rebuild and verify scoring changed**

```bash
node build_set_catalog.js
```

Expected output:
```
Library: NNNN printable part numbers loaded
Sets: NNNN current sets (2020+) from MMMM total
...
Sets: 8440 | Avg: XX%
Wrote catalog_current.html
```

Verify the average % differs from the old 33% (quantity-weighting will change it). Check the top 3 logged sets — their % should differ from unique-part-count based scores.

- [ ] **Step 5: Commit**

```bash
git add build_set_catalog.js
git commit -m "feat: quantity-weighted printability scoring (pieces, not unique parts)"
```

---

### Task 2: Card Grid UI Overhaul

**Files:**
- Modify: `build_set_catalog.js` — replace the `generateHTML()` function's CSS, HTML structure, and JS render/filter/sort/modal functions

**Interfaces:**
- Consumes: `s.q` (totalQty), `s.rq` (printableQty), `s.c` (pct) from Task 1 DATA
- Preserves: `getDets()`, `getPnames()`, `makeHaveList()`, `makePartList()`, `showBuildGuide()`, `esc()` unchanged
- Replaces: `renderRows()` → `renderCards()`, `doSort(key)` → `doSort(val)` from select element

**New DATA fields used in JS:**
- `s.q` — totalQty (total piece count, quantity-weighted denominator)
- `s.rq` — printableQty (printable piece count, quantity-weighted numerator)
- `s.c` — pct (now quantity-weighted %)
- `s.r` — printableParts (unique printable part count, shown as secondary stat in modal)
- `s.p` — totalParts (total unique parts, shown as secondary stat in modal)

- [ ] **Step 1: Replace CSS in `generateHTML()`**

Inside `generateHTML()`, find the `<style>` block (starts after `<title>${title}</title>`). Replace everything between `<style>` and `</style>` with:

```css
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
```

- [ ] **Step 2: Replace header and stats HTML template**

Find the `<div class="header">` block inside the template literal and replace through to the `</div>` closing the stats:

Current block (find and replace):
```js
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
```

Replace with:
```js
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
```

- [ ] **Step 3: Replace controls and table with card grid HTML**

Find the `<div class="controls">` block through `</table>\n</div>` and replace with:

```js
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
```

Also remove the `<div class="footer">` line that follows the old `</table></div>` (it will be added back below).

- [ ] **Step 4: Update modal HTML**

Find the `<div class="modal-overlay"` block. Replace the existing `<div class="modal">` interior with:

```js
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
```

Add footer before closing `</body>`:
```js
<div class="footer">${outputLabel} · ${total} sets · Generated ${new Date().toLocaleDateString('en-US', {year:'numeric',month:'long',day:'numeric'})}</div>
```

- [ ] **Step 5: Replace JavaScript render/filter/sort functions**

Inside the `<script>` block, after the existing `getDets`/`getPnames`/`esc` declarations, find and replace `renderRows()`, `applyFilters()`, `applySort()`, `doSort()`, `prevPage()`, `nextPage()`, `showDetail()`, and the final `renderRows()` call:

```js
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
```

- [ ] **Step 6: Update `showDetail()` for new modal elements**

Find `function showDetail(dataIdx)` and replace with:

```js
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
```

- [ ] **Step 7: Replace `renderRows()` init call at bottom of script with `renderCards()`**

Find the line `renderRows();` at the very end of the `<script>` block and replace with:
```js
applyFilters();
```

- [ ] **Step 8: Update `showBuildGuide()` to use qty stats**

In `showBuildGuide()`, find:
```js
  const printable = s.p > 0 ? Math.round(s.r / s.p * 100) : 0;
```
Replace with:
```js
  const printable = s.q > 0 ? s.c : 0;  // already quantity-weighted pct from DATA
```

Also in the build guide HTML stats section, find:
```js
      <div class="stat"><div class="val">\${s.p}</div><div class="lbl">Total Parts</div></div>
      <div class="stat"><div class="val">\${s.r}</div><div class="lbl">Can Print</div></div>
      <div class="stat"><div class="val">\${nd.length}</div><div class="lbl">Need to Buy</div></div>
      <div class="stat"><div class="val">\${printable}%</div><div class="lbl">Printable</div></div>
```
Replace with:
```js
      <div class="stat"><div class="val">\${s.q}</div><div class="lbl">Total Pieces</div></div>
      <div class="stat"><div class="val">\${s.rq}</div><div class="lbl">Printable Pieces</div></div>
      <div class="stat"><div class="val">\${nd.length}</div><div class="lbl">Parts to Buy</div></div>
      <div class="stat"><div class="val">\${printable}%</div><div class="lbl">Printable %</div></div>
```

- [ ] **Step 9: Rebuild and verify card grid renders**

```bash
node build_set_catalog.js
```

Open `catalog_current.html` in a browser. Verify:
- Cards render in a grid (not a table)
- Each card has image, name, year·theme, progress bar, piece count
- Clicking a card opens a modal with progress bar + piece stats
- All controls (search, year, theme, min%, sort) work
- Keyboard: Tab navigates cards, Enter opens modal
- Sort dropdown changes card order

- [ ] **Step 10: Commit**

```bash
git add build_set_catalog.js
git commit -m "feat: card grid UI with accessibility improvements for CP/ADHD"
```

---

### Task 3: External Model Fetcher

**Files:**
- Create: `fetch_external_models.js`
- Checkpoint file (auto-created): `.external_models_checkpoint.json`

**Interfaces:**
- Consumes: `graphql()` and STL download pattern from `fetch_printables.js` (copy function, same API)
- Consumes: `{ httpGet, parseStl, build3mfFromStl }` from `./ldraw_utils`
- Produces: Replaced `.3mf` files in `lego/ldraw/` for any parametric parts found on Printables
- Fallback: Thingiverse via `https://api.thingiverse.com/` (requires `THINGIVERSE_TOKEN` in `.env`)

- [ ] **Step 1: Create `fetch_external_models.js`**

```js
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
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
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
```

- [ ] **Step 2: Test-run in dry mode (no writes)**

Temporarily add `return null;` at the top of `findOnPrintables()` to confirm the script finds the right parts and runs without crashing:

```bash
node -e "
const {main} = require('./fetch_external_models.js');
// just verify imports don't crash
console.log('imports ok');
"
```

Expected: `imports ok` (no crash)

- [ ] **Step 3: Run the fetcher**

Remove the `return null;` dry-run patch if added, then:

```bash
node fetch_external_models.js
```

Expected output pattern:
```
External model fetcher — replacing parametric 3MF files with community models

Parts to search: 17 / 17
  REPLACED   2835         ← Printables
  NOT FOUND  upn0145
  ...
Done. Replaced: N | Not found: M | Errors: 0
```

Any `NOT FOUND` parts keep their parametric file — that's correct behavior.

- [ ] **Step 4: Re-run alias and rebuild**

```bash
node alias_missing.js
node build_set_catalog.js
```

Expected: `alias_missing.js` logs COPY for any variants of replaced parts. `build_set_catalog.js` completes successfully.

- [ ] **Step 5: Commit**

```bash
git add fetch_external_models.js .external_models_checkpoint.json
git commit -m "feat: external model fetcher replaces parametric 3MF with community models"
```

---

## Build Pipeline Reference

Full rebuild order (when starting fresh):

```bash
node generate_parts.js           # skip if lego/ldraw/ already has parametric shapes
node fetch_external_models.js    # replace parametric with Printables/Thingiverse where found
node alias_missing.js            # copy base → printed variant 3MF files
node build_set_catalog.js        # score 8440 sets → catalog_current.html
```
