/**
 * apply_firecrawl.js
 * Merges parts_firecrawl_results.csv into parts_matched.csv and rebuilds catalogs.
 *
 * Usage (after running firecrawl_lookup.js):
 *   node apply_firecrawl.js
 */

const fs   = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const OUT_DIR        = __dirname;
const MATCHED_CSV    = path.join(OUT_DIR, 'parts_matched.csv');
const UNMATCHED_CSV  = path.join(OUT_DIR, 'parts_unmatched.csv');
const FIRECRAWL_CSV  = path.join(OUT_DIR, 'parts_firecrawl_results.csv');

function parseCsv(text) {
  const lines = text.trim().split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/"/g, '').trim());
  return lines.slice(1).map(line => {
    const cols = []; let cur = '', inQ = false;
    for (const ch of line) {
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === ',' && !inQ) { cols.push(cur); cur = ''; continue; }
      cur += ch;
    }
    cols.push(cur);
    const obj = {};
    headers.forEach((h, i) => obj[h] = (cols[i] || '').trim());
    return obj;
  });
}

function toCsv(rows) {
  if (!rows.length) return 'no data\n';
  const keys = Object.keys(rows[0]);
  return keys.join(',') + '\n' +
    rows.map(r => keys.map(k => `"${(r[k] || '').toString().replace(/"/g, '""')}"`).join(',')).join('\n');
}

function main() {
  if (!fs.existsSync(FIRECRAWL_CSV)) {
    console.error('parts_firecrawl_results.csv not found — run firecrawl_lookup.js first');
    process.exit(1);
  }

  const matched   = parseCsv(fs.readFileSync(MATCHED_CSV,   'utf8'));
  const unmatched = parseCsv(fs.readFileSync(UNMATCHED_CSV, 'utf8'));
  const results   = parseCsv(fs.readFileSync(FIRECRAWL_CSV, 'utf8'));

  // Build index of existing matched filenames to avoid duplicates
  const matchedSet = new Set(matched.map(m => m.filename));

  // Filter Firecrawl results to those with a real part_num
  const newMatches = results
    .filter(r => r.part_num && r.part_num !== '' && r.part_name !== 'NO MATCH')
    .filter(r => !matchedSet.has(r.filename))
    .map(r => ({
      category:        r.category,
      filename:        r.filename,
      part_num:        r.part_num,
      lego_name:       r.part_name,
      rb_category:     '',
      confidence_pct:  r.confidence_pct,
      rebrickable_url: r.rebrickable_url || `https://rebrickable.com/parts/${r.part_num}/`,
      bricklink_url:   r.bricklink_url   || `https://www.bricklink.com/v2/catalog/catalogitem.page?P=${r.part_num}`,
    }));

  console.log(`Existing matched:  ${matched.length}`);
  console.log(`Firecrawl results: ${results.length}`);
  console.log(`New matches found: ${newMatches.length}`);

  if (newMatches.length === 0) {
    console.log('Nothing new to integrate.');
    return;
  }

  // Merge and save
  const combined = [...matched, ...newMatches];
  fs.writeFileSync(MATCHED_CSV, toCsv(combined));
  console.log(`Updated ${MATCHED_CSV} → ${combined.length} total matched`);

  // Update unmatched: remove the ones we just matched
  const resolvedFilenames = new Set(newMatches.map(m => m.filename));
  const stillUnmatched = unmatched.filter(u => !resolvedFilenames.has(u.filename));
  fs.writeFileSync(UNMATCHED_CSV, toCsv(stillUnmatched));
  console.log(`Updated ${UNMATCHED_CSV} → ${stillUnmatched.length} still unmatched`);

  // Rebuild catalogs
  console.log('\nRebuilding catalogs...');
  try {
    execSync('node build_set_catalog.js', { cwd: OUT_DIR, stdio: 'inherit' });
    execSync('node build_legacy_catalog.js', { cwd: OUT_DIR, stdio: 'inherit' });
    console.log('Catalogs rebuilt.');
  } catch (e) {
    console.error('Catalog rebuild failed:', e.message);
    console.error('Run manually: node build_set_catalog.js && node build_legacy_catalog.js');
  }

  console.log('\nDone.');
}

main();
