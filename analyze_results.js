/**
 * Analyze matching results — filter noise, show actionable gaps
 */
const fs   = require('fs');
const path = require('path');

function readCsv(file) {
  const text = fs.readFileSync(path.join(__dirname, file), 'utf8');
  const lines = text.trim().split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/"/g,''));
  return lines.slice(1).map(line => {
    const cols = []; let cur = '', inQ = false;
    for (const ch of line) {
      if (ch==='"'){inQ=!inQ;continue;}
      if (ch===','&&!inQ){cols.push(cur);cur='';continue;}
      cur+=ch;
    }
    cols.push(cur);
    const obj = {};
    headers.forEach((h,i) => obj[h]=(cols[i]||'').replace(/^"|"$/g,'').trim());
    return obj;
  });
}

const missing   = readCsv('parts_missing.csv');
const unmatched = readCsv('parts_unmatched.csv');

// ── 1. Filter missing to GEOMETRIC/PRINTABLE pieces only ─────────────────────
// Exclude: decorated (printed patterns), stickers, non-brick items
const NOISE_WORDS = [
  'print','printed','pattern','sticker','label','decoration','decorated',
  'animal','figure','minifig','person','head','torso','leg','arm','hair','face',
  'vehicle','train','boat','car','plane','wheel','tyre','tire','axle cover',
  'tree','plant','flower','leaf','rock','food','fish','star','heart',
  'number','letter','digit','text','logo','flag',
  'cloth','fabric','string','rubber','band',
  'foil','chrome','transparent clear',
];

function isNoise(name) {
  const n = name.toLowerCase();
  return NOISE_WORDS.some(w => n.includes(w));
}

const printable = missing.filter(p => !isNoise(p.name));
const noise     = missing.filter(p =>  isNoise(p.name));

console.log('=== MISSING PARTS ANALYSIS ===\n');
console.log(`Total missing:    ${missing.length}`);
console.log(`Likely non-printable (decorated/figures/accessories): ${noise.length}`);
console.log(`Geometric / printable parts missing:                  ${printable.length}\n`);

// breakdown by category
const cats = [...new Set(printable.map(p => p.rb_category))].sort();
console.log('Printable missing by category:');
for (const c of cats) {
  const n = printable.filter(p => p.rb_category === c).length;
  if (n > 0) console.log(`  ${c.padEnd(35)}: ${n}`);
}

// ── 2. Sample of most common missing (first 30 per category) ─────────────────
const priority = printable.filter(p =>
  p.rb_category.includes('Plates') ||
  p.rb_category.includes('Tiles') ||
  p.rb_category.includes('Duplo') ||
  p.rb_category.includes('Technic')
);

console.log(`\n── Top missing PLATES (sample) ──`);
printable.filter(p=>p.rb_category==='Plates').slice(0,20)
  .forEach(p => console.log(`  ${p.part_num.padEnd(10)} ${p.name}`));

console.log(`\n── Top missing TILES (printable geometry only, sample) ──`);
printable.filter(p=>p.rb_category==='Tiles').slice(0,20)
  .forEach(p => console.log(`  ${p.part_num.padEnd(10)} ${p.name}`));

console.log(`\n── Top missing DUPLO BRICKS (sample) ──`);
printable.filter(p=>p.rb_category.includes('Duplo')).slice(0,20)
  .forEach(p => console.log(`  ${p.part_num.padEnd(10)} ${p.name}`));

// ── 3. Unmatched files breakdown ──────────────────────────────────────────────
console.log('\n=== UNMATCHED FILES (379 need manual check) ===\n');
const umCats = [...new Set(unmatched.map(u=>u.category))];
for (const c of umCats) {
  const items = unmatched.filter(u=>u.category===c);
  console.log(`── ${c} (${items.length}) ──`);
  items.slice(0,10).forEach(u =>
    console.log(`  ${u.filename.slice(0,55).padEnd(55)}  best: ${u.best_guess_num || 'none'} (${u.confidence_pct}%)`));
  if (items.length > 10) console.log(`  ... and ${items.length-10} more`);
}

// ── 4. Write filtered missing to a clean CSV ─────────────────────────────────
function toCsv(rows) {
  if (!rows.length) return 'no data\n';
  const keys = Object.keys(rows[0]);
  return keys.join(',') + '\n' +
    rows.map(r => keys.map(k=>`"${(r[k]||'').replace(/"/g,'""')}"`).join(',')).join('\n');
}
fs.writeFileSync(path.join(__dirname,'parts_missing_printable.csv'), toCsv(printable));
console.log(`\n\nWrote parts_missing_printable.csv — ${printable.length} geometric parts to find`);
console.log('Each row has direct Printables.com, Thingiverse, and LDraw search links.');
