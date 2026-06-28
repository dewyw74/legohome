### Task 3: `fetch_printables.js` — Phase 2

**Files:**
- Create: `fetch_printables.js`

**Interfaces:**
- Consumes: `httpGet`, `parseCsv`, `parseStl`, `build3mfFromStl` from `ldraw_utils.js`
- Produces: `lego/ldraw/{part_num}.3mf` per match; `.printables_checkpoint.json`; `main(): Promise<number>`

- [ ] **Step 1: Discover the Printables GraphQL field name**

```
node -e "
const https = require('https');
const body = Buffer.from(JSON.stringify({ query: '{ __type(name:\"Query\"){ fields{ name } } }' }));
const req = https.request({ hostname:'api.printables.com', path:'/graphql/', method:'POST',
  headers:{'Content-Type':'application/json','Content-Length':body.length,'User-Agent':'Mozilla/5.0'}
}, res => { const c=[]; res.on('data',d=>c.push(d)); res.on('end',()=>console.log(Buffer.concat(c).toString('utf8').slice(0,2000))); });
req.write(body); req.end();
"
```

Look for field names containing "print", "model", or "search". The list query is likely `printList` or `models`. Use whatever name appears in the schema output in Step 2.

- [ ] **Step 2: Test a search query with the discovered field name**

```
node -e "
const https = require('https');
// Replace 'printList' below with the field name found in Step 1 if different
const body = Buffer.from(JSON.stringify({ query: \`{ printList(query:\"LEGO 3001\",limit:3,ordering:\"-likes_count\") { items { id name likesCount stls { downloadUrl fileType name } } } }\` }));
const req = https.request({ hostname:'api.printables.com', path:'/graphql/', method:'POST',
  headers:{'Content-Type':'application/json','Content-Length':body.length,'User-Agent':'Mozilla/5.0'}
}, res => { const c=[]; res.on('data',d=>c.push(d)); res.on('end',()=>{ const r=JSON.parse(Buffer.concat(c)); console.log(JSON.stringify(r,null,2).slice(0,2000)); }); });
req.write(body); req.end();
"
```

Confirm: items array present with `stls[].downloadUrl`. Note actual field names and update `SEARCH_QUERY` in the script below if needed.

- [ ] **Step 3: Create `fetch_printables.js`**

```javascript
'use strict';
const fs    = require('fs');
const path  = require('path');
const https = require('https');
const { httpGet, parseCsv, parseStl, build3mfFromStl } = require('./ldraw_utils');

const BASE       = __dirname;
const OUT_DIR    = path.join(BASE, 'lego', 'ldraw');
const MISSING    = path.join(BASE, 'parts_missing.csv');
const CHECKPOINT = path.join(BASE, '.printables_checkpoint.json');
const DELAY_MS   = 600;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const loadCp = () => { try { return JSON.parse(fs.readFileSync(CHECKPOINT,'utf8')); } catch { return {}; } };
const saveCp = cp => fs.writeFileSync(CHECKPOINT, JSON.stringify(cp, null, 2));

function graphql(query) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify({ query }));
    const req = https.request({
      hostname: 'api.printables.com', path: '/graphql/', method: 'POST',
      headers: { 'Content-Type':'application/json', 'Content-Length':body.length, 'User-Agent':'Mozilla/5.0' }
    }, res => {
      const c = []; res.on('data', d => c.push(d));
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString('utf8'))); } catch(e){ reject(e); } });
      res.on('error', reject);
    });
    req.on('error', reject); req.write(body); req.end();
  });
}

async function findStlUrl(part) {
  const q = `LEGO ${part.part_num} ${part.name}`.replace(/['"]/g,' ').slice(0,100);
  // If Step 2 revealed a different field name than 'printList', update it here
  const data = await graphql(`{ printList(query:${JSON.stringify(q)},limit:5,ordering:"-likes_count") { items { id name likesCount stls { downloadUrl fileType name } } } }`);
  const items = data?.data?.printList?.items || [];
  for (const item of items) {
    const stl = (item.stls||[]).find(s => s.fileType==='stl' || (s.name||'').toLowerCase().endsWith('.stl'));
    if (stl?.downloadUrl) return stl.downloadUrl;
  }
  return null;
}

async function main() {
  console.log('Phase 2: Printables.com');
  const missing = parseCsv(MISSING).filter(p => !p.rb_category.toLowerCase().includes('duplo'));
  const cp = loadCp();
  const todo = missing.filter(p => !fs.existsSync(path.join(OUT_DIR,`${p.part_num}.3mf`)) && !cp[p.part_num]);
  console.log(`To search: ${todo.length}`);

  let done=0, notFound=0, errors=0;
  for (const part of todo) {
    await sleep(DELAY_MS);
    try {
      const url = await findStlUrl(part);
      if (!url) { cp[part.part_num]='not_found'; notFound++; continue; }
      const mesh = parseStl(await httpGet(url));
      if (!mesh||mesh.tris.length===0) { cp[part.part_num]='not_found'; notFound++; continue; }
      fs.writeFileSync(path.join(OUT_DIR,`${part.part_num}.3mf`), build3mfFromStl(part.name||part.part_num, mesh));
      cp[part.part_num]='found'; done++;
      process.stdout.write(`  [${done}] ${part.part_num}\r`);
    } catch(e) {
      errors++; cp[part.part_num]='error';
      if (errors<=5) console.log(`\n  ERR ${part.part_num}: ${e.message.slice(0,60)}`);
    }
    if ((done+notFound+errors)%10===0) saveCp(cp);
  }

  saveCp(cp);
  console.log(`\nPhase 2 done. Found: ${done} | Not found: ${notFound} | Errors: ${errors}`);
  return done;
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
```

- [ ] **Step 4: Run Phase 2**

```
node fetch_printables.js
```

- [ ] **Step 5: Commit**

```bash
git add fetch_printables.js
git commit -m "feat: Phase 2 Printables.com GraphQL fetcher"
```

---

