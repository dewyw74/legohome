# Task 4 Brief: Generate HTML Catalog

## Context
Project: LEGO Set Printability Catalog  
Base dir: `E:/Claude/3.Personal Projects/6-22-26/`  
No git, no npm. Node.js built-ins only.

Tasks 1-3 complete. `build_set_catalog.js` now loads data and produces `scoredSets` — an array of:
```js
{ setNum, name, theme, year, totalParts, printableParts, pct, rbUrl }
```
Where `pct` is 0-100 (integer), sorted descending by pct.

Current state: Running the script produces scored sets but does NOT yet write any output file. Your job is to append the HTML generator and file writer.

**CRITICAL**: APPEND to the END of `build_set_catalog.js` — do NOT overwrite it.

**WARNING**: The current script ends with these lines (append AFTER them):
```js
console.log(`Scored ${scoredSets.length} sets`);
console.log(`Top 3:`);
scoredSets.slice(0, 3).forEach(s => console.log(`  ${s.setNum} "${s.name}" — ${s.pct}% (${s.printableParts}/${s.totalParts})`));
```

## Code to Append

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

## Steps
1. Append the code above to the END of `build_set_catalog.js`
2. Run: `node "E:/Claude/3.Personal Projects/6-22-26/build_set_catalog.js"`
   - This takes ~30-60 seconds (parsing 124MB CSV)
   - Expected final output: `Wrote catalog_current.html` + stats line
3. Verify `catalog_current.html` exists and is large (expect 5MB+ for 8440 sets)
4. Check the HTML opens and is valid: `node -e "const fs=require('fs'); const h=fs.readFileSync('E:/Claude/3.Personal Projects/6-22-26/catalog_current.html','utf8'); console.log('Size:', h.length, 'chars'); console.log('Has table:', h.includes('<table')); console.log('Has theme chips:', h.includes('filterTheme')); console.log('Row count:', (h.match(/<tr data-theme/g)||[]).length);"`

## Report File
Write results to: `E:/Claude/3.Personal Projects/6-22-26/.superpowers/sdd/task-4-report.md`

Include:
- Status: DONE / BLOCKED / NEEDS_CONTEXT
- Full console output from running the script
- File size of `catalog_current.html`
- Output of the HTML validation check
- Any issues encountered
