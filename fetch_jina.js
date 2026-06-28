'use strict';
const fs   = require('fs');
const path = require('path');
const { httpGet, parseCsv, parseStl, build3mfFromStl } = require('./ldraw_utils');

const BASE       = __dirname;
const OUT_DIR    = path.join(BASE, 'lego', 'ldraw');
const MISSING    = path.join(BASE, 'parts_missing.csv');
const CHECKPOINT = path.join(BASE, '.jina_checkpoint.json');
const DELAY_MS   = 800;
const CONCURRENCY = 5;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const loadCp = () => { try { return JSON.parse(fs.readFileSync(CHECKPOINT,'utf8')); } catch { return {}; } };
const saveCp = cp => fs.writeFileSync(CHECKPOINT, JSON.stringify(cp, null, 2));

function jinaFetch(url) {
  return httpGet(`https://r.jina.ai/${encodeURIComponent(url)}`, { Accept: 'text/markdown' });
}

function findStlUrl(markdown) {
  const m = markdown.match(/https?:\/\/\S+\.stl(?:\?\S*)?/i);
  return m ? m[0].replace(/[)\]'"]+$/, '') : null;
}

const SITES = [
  {
    name: 'BrickHub',
    searchUrl: p => `https://brickhub.org/search?q=${encodeURIComponent(p.part_num)}`,
    modelPattern: /https:\/\/brickhub\.org\/i\/\S+/
  },
  {
    name: 'Cults3D',
    searchUrl: p => `https://cults3d.com/en/search?q=LEGO+${encodeURIComponent(p.part_num)}`,
    modelPattern: /https:\/\/cults3d\.com\/en\/3d-model\/\S+/
  },
  {
    name: 'GrabCAD',
    searchUrl: p => `https://grabcad.com/library?query=LEGO+${encodeURIComponent(p.part_num)}`,
    modelPattern: /https:\/\/grabcad\.com\/library\/\S+/
  }
];

async function findForPart(part) {
  for (const site of SITES) {
    try {
      await sleep(DELAY_MS);
      const searchMd = (await jinaFetch(site.searchUrl(part))).toString('utf8');
      const modelMatch = searchMd.match(site.modelPattern);
      if (!modelMatch) continue;
      await sleep(DELAY_MS);
      const modelMd = (await jinaFetch(modelMatch[0].replace(/[)\]'"]+$/, ''))).toString('utf8');
      const stlUrl = findStlUrl(modelMd);
      if (stlUrl) return stlUrl;
    } catch { continue; }
  }
  return null;
}

async function main() {
  console.log('Phase 4: Jina AI Reader (BrickHub → Cults3D → GrabCAD)');
  const missing = parseCsv(MISSING).filter(p => !p.rb_category.toLowerCase().includes('duplo'));
  const cp = loadCp();
  const todo = missing.filter(p => !fs.existsSync(path.join(OUT_DIR,`${p.part_num}.3mf`)) && !cp[p.part_num]);
  console.log(`To search: ${todo.length}`);

  let done=0, notFound=0, errors=0;

  async function processPart(part) {
    try {
      const url = await findForPart(part);
      if (!url) { cp[part.part_num]='not_found'; notFound++; return; }
      const mesh = parseStl(await httpGet(url));
      if (!mesh||mesh.tris.length===0) { cp[part.part_num]='not_found'; notFound++; return; }
      fs.writeFileSync(path.join(OUT_DIR,`${part.part_num}.3mf`), build3mfFromStl(part.name||part.part_num, mesh));
      cp[part.part_num]='found'; done++;
      process.stdout.write(`  [${done}] ${part.part_num}\r`);
    } catch(e) {
      errors++; cp[part.part_num]='error';
      if (errors<=5) console.log(`\n  ERR ${part.part_num}: ${e.message.slice(0,60)}`);
    }
    if ((done+notFound+errors)%5===0) saveCp(cp);
  }

  const queue = [...todo];
  const workers = Array.from({length: CONCURRENCY}, async () => {
    while (queue.length) await processPart(queue.shift());
  });
  await Promise.all(workers);

  saveCp(cp);
  console.log(`\nPhase 4 done. Found: ${done} | Not found: ${notFound} | Errors: ${errors}`);
  return done;
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
