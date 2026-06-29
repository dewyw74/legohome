'use strict';
// alias_missing.js
// Resolves missing parts by copying existing 3MF files:
//   1. Printed/pattern variants (pr####, pat####) → base part
//   2. Standard-geometry tiles → equivalent base tile
// Run: node alias_missing.js
// Then rebuild: node build_set_catalog.js

const fs   = require('fs');
const path = require('path');

const BASE  = __dirname;
const LDRAW = path.join(BASE, 'lego', 'ldraw');
const CSV   = path.join(BASE, 'parts_missing.csv');

// Parts whose 3D geometry is identical to an existing part (only print differs)
const GEOMETRY_ALIASES = {
  // FLAT TILE 1×1 (printed) → standard 1×1 tile
  '101651': '3024',   // FLAT TILE 1X1, NO. 282
  '66404':  '3024',   // FLAT TILE 1X1, NO. 269
  '67211':  '3024',   // Tile 1×1 Random DOTS Series 2
  // Round 1×1 tiles (DOTS series) → 98138
  '83079':  '98138',  // FLAT TILE 1X1 ROUND NO. 184
  '83085':  '98138',  // FLAT TILE 1X1 ROUND NO. 208
  '67216':  '98138',  // Tile Round 1×1 DOTS Mega Pack 1
  '67217':  '98138',  // Tile Round 1×1 DOTS Mega Pack 2
  '67222':  '98138',  // Tile Round 1×1 DOTS Series 1
  '73095':  '98138',  // Tile Round 1×1 DOTS Series 4
  '77485':  '98138',  // Tile Round 1×1 DOTS Series 5
  // FLAT TILE 2×2 → 3068b
  '78171':  '3068b',  // FLAT TILE 2X2, NO. 500
};

// Retail packs / non-printable display pieces — skip
const SKIP = new Set([
  '66402',    // Tile Pack for 41957-1
  '67401',    // Tile 2x2 Pack for 40503-1
  '77486',    // Tile Pack 169 Letters
  '83087',    // Tile Pack for 41947-1, 41964-1
  '83152',    // Tile Pack for 41949-1
  '30971',    // Tile Special 2x3 Pentagonal Dummy for 70372
  '33798',    // Tile Special 2x3 Pentagonal Dummy for 70373
  '41819',    // Sports Field Section 8x16 (not practical to print)
  '72045',    // Plate Special Book 10x12 (display piece)
  '6314484',  // Plate Special 10x13 Cutout
]);

// Strip pr#### or pat#### suffix to get base part number
function basePart(num) {
  return num.replace(/pr\d+$/, '').replace(/pat\d+$/, '');
}

function parseCSV(file) {
  return fs.readFileSync(file, 'utf8')
    .split('\n').slice(1)
    .map(l => { const m = l.match(/^"([^"]+)"/); return m ? m[1] : null; })
    .filter(Boolean);
}

const missing = parseCSV(CSV);
let copied = 0, skipped = 0;
const noBase = [];

for (const part of missing) {
  const dest = path.join(LDRAW, part + '.3mf');
  if (fs.existsSync(dest)) { skipped++; continue; }

  if (SKIP.has(part)) {
    console.log(`SKIP (pack/display): ${part}`);
    skipped++;
    continue;
  }

  // Check explicit geometry alias first, then fall back to printed-variant stripping
  let srcPart = GEOMETRY_ALIASES[part];
  if (!srcPart) {
    const base = basePart(part);
    if (base !== part) srcPart = base;
  }

  if (!srcPart) {
    noBase.push(part);
    continue;
  }

  const src = path.join(LDRAW, srcPart + '.3mf');
  if (!fs.existsSync(src)) {
    noBase.push(`${part}→${srcPart}`);
    continue;
  }

  fs.copyFileSync(src, dest);
  console.log(`COPY  ${part.padEnd(20)} ← ${srcPart}`);
  copied++;
}

console.log(`\n=== ${copied} aliased, ${skipped} skipped ===`);
if (noBase.length) {
  console.log(`Needs base 3MF (run generate_parts.js first):\n  ${noBase.join('\n  ')}`);
}
