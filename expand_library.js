'use strict';
const { execSync } = require('child_process');
const fs   = require('fs');
const path = require('path');

const BASE    = __dirname;
const MISSING = path.join(BASE, 'parts_missing.csv');

function countMissing() {
  try { return Math.max(0, fs.readFileSync(MISSING,'utf8').trim().split('\n').length - 1); }
  catch { return '?'; }
}

async function main() {
  console.log('=== LEGO Library Expansion ===');
  console.log(`Starting missing parts: ${countMissing()}\n`);

  const { main: p1 } = require('./fetch_ldraw_tracker');
  const { main: p2 } = require('./fetch_printables');
  const { main: p3 } = require('./fetch_thingiverse');
  const { main: p4 } = require('./fetch_jina');

  const before = countMissing();

  console.log('── Phase 1: LDraw Parts Tracker ──');
  const found1 = await p1();

  console.log('\n── Phase 2: Printables.com ──');
  const found2 = await p2();

  console.log('\n── Phase 3: Thingiverse ──');
  const found3 = await p3();

  console.log('\n── Phase 4: Jina AI Reader ──');
  const found4 = await p4();

  console.log('\n── Rebuilding matches and catalogs ──');
  execSync('node match_parts.js',        { cwd: BASE, stdio: 'inherit' });
  execSync('node build_set_catalog.js',  { cwd: BASE, stdio: 'inherit' });
  execSync('node build_legacy_catalog.js', { cwd: BASE, stdio: 'inherit' });

  const after = countMissing();
  console.log('\n=== Summary ===');
  console.log(`Phase 1 (LDraw Tracker):  ${found1}`);
  console.log(`Phase 2 (Printables):     ${found2}`);
  console.log(`Phase 3 (Thingiverse):    ${found3}`);
  console.log(`Phase 4 (Jina):           ${found4}`);
  console.log(`Total new:                ${found1+found2+found3+found4}`);
  console.log(`Missing before:           ${before}`);
  console.log(`Missing after:            ${after}`);
  console.log('\nCatalogs rebuilt. Done.');
}

main().catch(e => { console.error(e.message); process.exit(1); });
