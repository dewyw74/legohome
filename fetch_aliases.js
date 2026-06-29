'use strict';
const fs   = require('fs');
const path = require('path');
const { parseCsv } = require('./ldraw_utils');

const BASE       = __dirname;
const OUT_DIR    = path.join(BASE, 'lego', 'ldraw');
const MISSING    = path.join(BASE, 'parts_missing.csv');
const CHECKPOINT = path.join(BASE, '.aliases_checkpoint.json');

const loadCp = () => { try { return JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8')); } catch { return {}; } };
const saveCp = cp => fs.writeFileSync(CHECKPOINT, JSON.stringify(cp, null, 2));

function stemCandidates(partNum) {
  const noPr      = partNum.replace(/(?:pr|pat)\d+.*$/i, '');  // strip print/pattern suffix
  const noComp    = partNum.replace(/c\d+$/i, '');              // strip composite suffix
  const noBoth    = noPr.replace(/c\d+$/i, '');
  const base      = noBoth.replace(/[a-z]+$/i, '');             // strip trailing letter variant
  return [...new Set([noPr, noComp, noBoth, base, base + 'a', base + 'b', base + 'c'])].filter(v => v && v !== partNum);
}

function isVariant(partNum) {
  return /(?:pr|pat)\d+/i.test(partNum) || /c\d+$/i.test(partNum);
}

async function main() {
  console.log('Phase 5A: Alias Copy (variant → base geometry)');
  const missing = parseCsv(MISSING).filter(p => !p.rb_category.toLowerCase().includes('duplo'));
  const cp = loadCp();
  const todo = missing.filter(p =>
    isVariant(p.part_num) &&
    !fs.existsSync(path.join(OUT_DIR, `${p.part_num}.3mf`)) &&
    !cp[p.part_num]
  );
  console.log(`To alias: ${todo.length}`);

  let done = 0, noBase = 0;
  for (const part of todo) {
    const candidates = stemCandidates(part.part_num);
    const src = candidates.map(c => path.join(OUT_DIR, `${c}.3mf`)).find(p => fs.existsSync(p));
    if (src) {
      fs.copyFileSync(src, path.join(OUT_DIR, `${part.part_num}.3mf`));
      cp[part.part_num] = 'aliased';
      done++;
      if (done % 500 === 0) process.stdout.write(`  [${done}] copied\r`);
    } else {
      cp[part.part_num] = 'no_base';
      noBase++;
    }
    if ((done + noBase) % 200 === 0) saveCp(cp);
  }

  saveCp(cp);
  console.log(`\nPhase 5A done. Aliased: ${done} | No base: ${noBase}`);
  return done;
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
