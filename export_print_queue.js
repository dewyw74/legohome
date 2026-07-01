'use strict';
const fs = require('fs');
const path = require('path');
const { parseStl, build3mfFromStl } = require('./ldraw_utils');
const { PROFILES, MATERIALS } = require('./lego_profiles');

const BASE = __dirname;
const RB_DIR = path.join(BASE, 'rb_data');
const LEGO_DIR = path.join(BASE, 'lego');
const OUT_DIR = path.join(BASE, 'print_queue');
const LEGO_SUBDIRS = ['bricks', 'plates', 'technic', 'tiles', 'duplo', 'ldraw'];

// Exported for tests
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

function buildPartFileMap() {
  const map = new Map();
  for (const subdir of LEGO_SUBDIRS) {
    const dir = path.join(LEGO_DIR, subdir);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.3mf')) continue;
      const partNum = f.slice(0, -4).toLowerCase();
      if (!map.has(partNum)) map.set(partNum, path.join(dir, f));
    }
  }
  return map;
}

async function loadInventoryParts() {
  const { createReadStream } = require('fs');
  const { createInterface } = require('readline');

  console.log('Loading inventory_parts.csv (streaming)...');
  const invParts = {};
  let headers = null;
  let count = 0;

  await new Promise((resolve, reject) => {
    const rl = createInterface({ input: createReadStream(path.join(RB_DIR, 'inventory_parts.csv')), crlfDelay: Infinity });
    rl.on('line', line => {
      if (!headers) { headers = splitCSVLine(line); return; }
      const vals = splitCSVLine(line);
      const row = {};
      headers.forEach((h, i) => { row[h] = vals[i] ?? ''; });
      if (!invParts[row.inventory_id]) invParts[row.inventory_id] = {};
      const p = row.part_num.toLowerCase();
      invParts[row.inventory_id][p] = (invParts[row.inventory_id][p] || 0) + (parseInt(row.quantity, 10) || 0);
      count++;
    });
    rl.on('close', resolve);
    rl.on('error', reject);
  });

  console.log(`inventory_parts: ${count} rows loaded`);
  return invParts;
}

async function loadRebrickableData() {
  const sets = {};
  for (const row of parseCSV(fs.readFileSync(path.join(RB_DIR, 'sets.csv'), 'utf8')))
    sets[row.set_num] = row;

  const inventories = {};
  const invVersions = {};
  for (const row of parseCSV(fs.readFileSync(path.join(RB_DIR, 'inventories.csv'), 'utf8'))) {
    // Only keep the latest version per set
    if (!inventories[row.set_num] || parseInt(row.version, 10) > (invVersions[row.set_num] || 0)) {
      inventories[row.set_num] = row.id;
      invVersions[row.set_num] = parseInt(row.version, 10);
    }
  }

  const invParts = await loadInventoryParts();

  return { sets, inventories, invParts };
}

async function exportPrintQueue(setNum, materials) {
  const partFileMap = buildPartFileMap();
  const { sets, inventories, invParts } = await loadRebrickableData();

  // Normalize set number (Rebrickable uses e.g. "42083-1")
  const setKey = Object.keys(sets).find(k => k === setNum || k.startsWith(setNum + '-'));
  if (!setKey) { console.error(`Set "${setNum}" not found in sets.csv`); process.exit(1); }

  const setInfo = sets[setKey];
  const invId = inventories[setKey];
  if (!invId) { console.error(`No inventory for set ${setKey}`); process.exit(1); }

  const parts = invParts[invId] || {};
  const printable = Object.entries(parts)
    .filter(([partNum]) => partFileMap.has(partNum))
    .sort(([a], [b]) => a.localeCompare(b));

  if (!printable.length) { console.log(`No printable parts found for set ${setNum}`); return; }

  const outDir = path.join(OUT_DIR, setNum);
  fs.mkdirSync(outDir, { recursive: true });

  let checklist = `# Print Queue: ${setInfo.name} (${setKey})\n\n`;
  checklist += `Generated: ${new Date().toISOString().slice(0, 10)}\n`;
  checklist += `Materials: ${materials.join(', ')}\n\n`;

  let fileCount = 0;
  let skippedCount = 0;
  let content = '';

  for (const [partNum, qty] of printable) {
    const srcPath = partFileMap.get(partNum);
    const srcBuf = fs.readFileSync(srcPath);
    const mesh = parseStl(srcBuf);

    if (!mesh) {
      // Source is already a 3MF — copy with settings injected
      // For now, report and skip (most files are .3mf, not STL)
      console.warn(`  [skip] ${partNum}: source is 3MF, not STL — settings not injected`);
      content += `### ${partNum} × ${qty}\n- [ ] Source is 3MF (settings injection not yet supported)\n\n`;
      skippedCount++;
      continue;
    }

    content += `### ${partNum} × ${qty}\n`;
    for (const mat of materials) {
      const outName = `${partNum}_x${qty}_${mat}.3mf`;
      const outPath = path.join(outDir, outName);
      const buf = build3mfFromStl(partNum, mesh, PROFILES[mat]);
      fs.writeFileSync(outPath, buf);
      fileCount++;
      content += `- [ ] ${outName}\n`;
    }
    content += '\n';
  }

  checklist += `${fileCount} files written (${printable.length - skippedCount} parts × ${materials.length} materials; ${skippedCount} pre-built 3MF sources skipped)\n\n---\n\n`;
  checklist += content;

  const checklistPath = path.join(outDir, 'CHECKLIST.md');
  fs.writeFileSync(checklistPath, checklist);

  console.log(`\nDone: ${fileCount} files written to print_queue/${setNum}/`);
  console.log(`Checklist: ${checklistPath}`);
}

// Exported for tests
module.exports = { buildPartFileMap, parseCSV };

// CLI entry point
if (require.main === module) {
  const args = process.argv.slice(2);
  const setIdx = args.indexOf('--set');
  const matIdx = args.indexOf('--material');

  if (setIdx === -1 || !args[setIdx + 1]) {
    console.error('Usage: node export_print_queue.js --set <setNum> [--material ABS|PETG|PLA|all]');
    process.exit(1);
  }

  const setNum = args[setIdx + 1];
  let materials = MATERIALS; // default: all three
  if (matIdx !== -1 && args[matIdx + 1] && args[matIdx + 1] !== 'all') {
    const m = args[matIdx + 1].toUpperCase();
    if (!MATERIALS.includes(m)) { console.error(`Unknown material: ${m}. Use ABS, PETG, PLA, or all`); process.exit(1); }
    materials = [m];
  }

  exportPrintQueue(setNum, materials).catch(err => { console.error(err); process.exit(1); });
}
