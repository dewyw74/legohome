'use strict';
// Applies high-confidence matches from parts_rematch.csv to parts_matched.csv
// Then rebuilds both catalogs

const fs   = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const BASE = __dirname;

function parseCsv(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/"/g, '').trim());
  return lines.slice(1).map(line => {
    const vals = [];
    let cur = '', inQ = false;
    for (const ch of line) {
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === ',' && !inQ) { vals.push(cur); cur = ''; continue; }
      cur += ch;
    }
    vals.push(cur);
    const obj = {};
    headers.forEach((h, i) => obj[h] = (vals[i] || '').replace(/"/g, '').trim());
    return obj;
  });
}

function main() {
  const rematch  = parseCsv(path.join(BASE, 'parts_rematch.csv'));
  const matched  = parseCsv(path.join(BASE, 'parts_matched.csv'));
  const partsCsv = parseCsv(path.join(BASE, 'parts.csv'));
  const catsCsv  = parseCsv(path.join(BASE, 'part_categories.csv'));

  // Build lookup maps
  const partByNum = new Map(partsCsv.map(p => [p.part_num, p]));
  const catById   = new Map(catsCsv.map(c => [c.id, c.name]));
  const alreadyMatched = new Set(matched.map(r => r.filename));

  // Threshold: apply >= 60% confidence matches
  const THRESHOLD = 60;
  const toApply = rematch.filter(r =>
    parseInt(r.confidence_pct) >= THRESHOLD &&
    !alreadyMatched.has(r.filename) &&
    r.part_num
  );

  console.log(`Rematch candidates at >=${THRESHOLD}%: ${toApply.length}`);

  const newRows = [];
  for (const r of toApply) {
    const part = partByNum.get(r.part_num);
    const rbCat = part ? (catById.get(part.part_cat_id) || 'Unknown') : 'Unknown';
    const partName = part ? part.name : r.matched_name;

    newRows.push({
      category:       r.category,
      filename:       r.filename,
      part_num:       r.part_num,
      lego_name:      partName,
      rb_category:    rbCat,
      confidence_pct: r.confidence_pct,
      rebrickable_url:`https://rebrickable.com/parts/${r.part_num}/`,
      bricklink_url:  `https://www.bricklink.com/v2/catalog/catalogitem.page?P=${r.part_num}`
    });

    console.log(`  [${r.confidence_pct}%] ${r.filename} → ${r.part_num} "${partName}"`);
  }

  if (newRows.length === 0) {
    console.log('No new rows to add.');
    return;
  }

  // Append to parts_matched.csv
  const addLines = newRows.map(r =>
    `"${r.category}","${r.filename}","${r.part_num}","${r.lego_name.replace(/"/g,"'")}","${r.rb_category}","${r.confidence_pct}","${r.rebrickable_url}","${r.bricklink_url}"`
  );
  fs.appendFileSync(path.join(BASE, 'parts_matched.csv'), '\n' + addLines.join('\n'), 'utf8');
  console.log(`\nAppended ${newRows.length} rows to parts_matched.csv`);

  // Rebuild both catalogs
  console.log('\nRebuilding current catalog...');
  execSync(`node "${path.join(BASE, 'build_set_catalog.js')}"`, { stdio: 'inherit' });
  console.log('\nRebuilding legacy catalog...');
  execSync(`node "${path.join(BASE, 'build_legacy_catalog.js')}"`, { stdio: 'inherit' });
}

main();
