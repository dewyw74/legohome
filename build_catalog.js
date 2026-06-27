const fs = require('fs');
const path = require('path');

const BASE = 'E:/Claude/3.Personal Projects/6-22-26';
const LEGO_DIR = path.join(BASE, 'lego');
const CATEGORIES = ['bricks', 'duplo', 'plates', 'technic', 'tiles'];

// Parse CSV (handles quoted fields)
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
    return Object.fromEntries(headers.map((h, i) => [h, vals[i] || '']));
  });
}

// Load matched and unmatched data
const matched = parseCSV(fs.readFileSync(path.join(BASE, 'parts_matched.csv'), 'utf8'));
const unmatched = parseCSV(fs.readFileSync(path.join(BASE, 'parts_unmatched.csv'), 'utf8'));

// Index by category+filename
const matchedIdx = {};
for (const r of matched) matchedIdx[`${r.category}|${r.filename}`] = r;
const unmatchedIdx = {};
for (const r of unmatched) unmatchedIdx[`${r.category}|${r.filename}`] = r;

// Get all 3MF files per category
const catalog = {};
let totalParts = 0;

for (const cat of CATEGORIES) {
  const catDir = path.join(LEGO_DIR, cat);
  if (!fs.existsSync(catDir)) continue;

  const items = fs.readdirSync(catDir, { withFileTypes: true });
  const parts = [];

  for (const item of items) {
    const name = item.name.replace(/\.3mf$/i, '');
    const key = `${cat}|${name}`;
    const m = matchedIdx[key];
    const u = unmatchedIdx[key];

    const sizeBytes = item.isFile() ? fs.statSync(path.join(catDir, item.name)).size : 0;
    const sizeMB = (sizeBytes / 1024 / 1024).toFixed(1);

    if (m) {
      parts.push({
        filename: name,
        displayName: name.replace(/_/g, ' '),
        partNum: m.part_num,
        legoName: m.lego_name,
        rbCategory: m.rb_category,
        confidence: m.confidence_pct,
        rbUrl: m.rebrickable_url,
        blUrl: m.bricklink_url,
        status: 'matched',
        sizeMB: item.isFile() ? sizeMB : '—'
      });
    } else if (u) {
      parts.push({
        filename: name,
        displayName: name.replace(/_/g, ' '),
        partNum: u.best_guess_num || '?',
        legoName: u.best_guess_name || '—',
        rbCategory: '—',
        confidence: u.confidence_pct || '0',
        rbUrl: u.rebrickable_search || '',
        blUrl: '',
        status: 'unmatched',
        sizeMB: item.isFile() ? sizeMB : '—'
      });
    } else {
      parts.push({
        filename: name,
        displayName: name.replace(/_/g, ' '),
        partNum: '?',
        legoName: '—',
        rbCategory: '—',
        confidence: '0',
        rbUrl: '',
        blUrl: '',
        status: 'unknown',
        sizeMB: item.isFile() ? sizeMB : '—'
      });
    }
  }

  parts.sort((a, b) => a.displayName.localeCompare(b.displayName));
  catalog[cat] = parts;
  totalParts += parts.length;
}

// Build HTML
const catColors = {
  bricks: '#e74c3c',
  duplo: '#e67e22',
  plates: '#27ae60',
  technic: '#2980b9',
  tiles: '#8e44ad'
};

const catEmoji = {
  bricks: '🧱',
  duplo: '🟧',
  plates: '▬',
  technic: '⚙️',
  tiles: '🔲'
};

function renderTable(cat, parts) {
  const color = catColors[cat] || '#333';
  const matchedCount = parts.filter(p => p.status === 'matched').length;
  const rows = parts.map((p, i) => {
    const bg = i % 2 === 0 ? '#fff' : '#f8f8f8';
    const conf = parseInt(p.confidence) || 0;
    const confColor = conf >= 80 ? '#27ae60' : conf >= 50 ? '#e67e22' : '#e74c3c';
    const statusBadge = p.status === 'matched'
      ? `<span class="badge matched">✓ Matched</span>`
      : p.status === 'unmatched'
        ? `<span class="badge unmatched">~ Partial</span>`
        : `<span class="badge unknown">? Unknown</span>`;

    const links = [];
    if (p.rbUrl) links.push(`<a href="${p.rbUrl}" target="_blank">Rebrickable</a>`);
    if (p.blUrl) links.push(`<a href="${p.blUrl}" target="_blank">BrickLink</a>`);

    return `<tr style="background:${bg}">
      <td class="num">${i + 1}</td>
      <td class="name">${p.displayName}</td>
      <td class="partnum">${p.partNum}</td>
      <td class="legoname">${p.legoName}</td>
      <td class="conf" style="color:${confColor}">${conf}%</td>
      <td>${statusBadge}</td>
      <td class="size">${p.sizeMB} MB</td>
      <td class="links">${links.join(' · ')}</td>
    </tr>`;
  }).join('\n');

  return `
  <section class="category" id="${cat}">
    <div class="cat-header" style="background:${color}">
      <span class="cat-icon">${catEmoji[cat]}</span>
      <span class="cat-title">${cat.charAt(0).toUpperCase() + cat.slice(1)}</span>
      <span class="cat-count">${parts.length} parts &nbsp;·&nbsp; ${matchedCount} matched</span>
    </div>
    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>Model Name</th>
          <th>Part #</th>
          <th>Official LEGO Name</th>
          <th>Conf.</th>
          <th>Status</th>
          <th>File Size</th>
          <th>References</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  </section>`;
}

const sections = CATEGORIES.map(cat => renderTable(cat, catalog[cat] || [])).join('\n');

const navLinks = CATEGORIES.map(cat =>
  `<a href="#${cat}" style="color:${catColors[cat]}">${catEmoji[cat]} ${cat.charAt(0).toUpperCase() + cat.slice(1)} (${(catalog[cat] || []).length})</a>`
).join('\n');

const totalMatched = Object.values(catalog).flat().filter(p => p.status === 'matched').length;

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>LEGO 3D Print Catalog</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 12px; color: #222; background: #f0f0f0; }
  .header { background: #1a1a2e; color: #fff; padding: 24px 32px; }
  .header h1 { font-size: 28px; margin-bottom: 4px; }
  .header .subtitle { color: #aaa; font-size: 14px; }
  .stats { display: flex; gap: 32px; margin-top: 16px; }
  .stat { text-align: center; }
  .stat .val { font-size: 28px; font-weight: bold; color: #4fc3f7; }
  .stat .lbl { font-size: 11px; color: #aaa; text-transform: uppercase; }
  .nav { background: #fff; padding: 12px 32px; display: flex; gap: 24px; flex-wrap: wrap; border-bottom: 2px solid #ddd; position: sticky; top: 0; z-index: 10; box-shadow: 0 2px 6px rgba(0,0,0,.1); }
  .nav a { text-decoration: none; font-weight: bold; font-size: 13px; padding: 4px 8px; border-radius: 4px; }
  .nav a:hover { opacity: 0.8; background: #f5f5f5; }
  .content { padding: 24px 32px; }
  .category { margin-bottom: 40px; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,.08); }
  .cat-header { padding: 12px 20px; color: white; display: flex; align-items: center; gap: 12px; }
  .cat-icon { font-size: 20px; }
  .cat-title { font-size: 20px; font-weight: bold; text-transform: uppercase; letter-spacing: 1px; }
  .cat-count { margin-left: auto; font-size: 13px; opacity: 0.9; }
  table { width: 100%; border-collapse: collapse; }
  thead tr { background: #f5f5f5; }
  th { padding: 8px 10px; text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: #555; border-bottom: 2px solid #ddd; }
  td { padding: 7px 10px; border-bottom: 1px solid #eee; vertical-align: middle; }
  td.num { color: #999; font-size: 11px; width: 36px; }
  td.name { font-weight: 600; max-width: 220px; }
  td.partnum { font-family: monospace; font-size: 12px; font-weight: bold; }
  td.legoname { color: #444; max-width: 200px; }
  td.conf { font-weight: bold; text-align: center; width: 52px; }
  td.size { color: #888; font-size: 11px; white-space: nowrap; }
  td.links { white-space: nowrap; }
  td.links a { color: #2980b9; text-decoration: none; font-size: 11px; }
  td.links a:hover { text-decoration: underline; }
  .badge { font-size: 10px; padding: 2px 7px; border-radius: 10px; font-weight: bold; white-space: nowrap; }
  .badge.matched { background: #d5f5e3; color: #1e8449; }
  .badge.unmatched { background: #fef9e7; color: #b7950b; }
  .badge.unknown { background: #f0f0f0; color: #888; }
  .footer { text-align: center; padding: 24px; color: #888; font-size: 11px; }

  @media print {
    body { background: #fff; font-size: 10px; }
    .nav { display: none; }
    .header { background: #1a1a2e !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .cat-header { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .category { box-shadow: none; border: 1px solid #ccc; page-break-inside: avoid; }
    .badge { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    a { color: #2980b9 !important; }
  }
</style>
</head>
<body>

<div class="header">
  <h1>🧱 LEGO 3D Print Catalog</h1>
  <div class="subtitle">Printable Bricks Library — Generated ${new Date().toLocaleDateString('en-US', {year:'numeric',month:'long',day:'numeric'})}</div>
  <div class="stats">
    <div class="stat"><div class="val">${totalParts}</div><div class="lbl">Total Models</div></div>
    <div class="stat"><div class="val">${totalMatched}</div><div class="lbl">Identified</div></div>
    <div class="stat"><div class="val">${CATEGORIES.length}</div><div class="lbl">Categories</div></div>
    <div class="stat"><div class="val">${Math.round(totalMatched/totalParts*100)}%</div><div class="lbl">Match Rate</div></div>
  </div>
</div>

<nav class="nav">
  ${navLinks}
</nav>

<div class="content">
${sections}
</div>

<div class="footer">LEGO 3D Print Catalog · ${totalParts} models · Generated by Claude Code · ${new Date().toLocaleDateString()}</div>
</body>
</html>`;

fs.writeFileSync(path.join(BASE, 'catalog.html'), html, 'utf8');
console.log(`Catalog written: catalog.html`);
console.log(`Total: ${totalParts} models, ${totalMatched} matched (${Math.round(totalMatched/totalParts*100)}%)`);
CATEGORIES.forEach(cat => {
  const p = catalog[cat] || [];
  const m = p.filter(x => x.status === 'matched').length;
  console.log(`  ${cat}: ${p.length} models, ${m} matched`);
});
