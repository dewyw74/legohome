### Task 4: `fetch_thingiverse.js` — Phase 3

**Files:**
- Create: `fetch_thingiverse.js`
- Create: `.env` (manually — `THINGIVERSE_TOKEN=your_token`)

**Interfaces:**
- Consumes: `httpGet`, `parseCsv`, `parseStl`, `build3mfFromStl` from `ldraw_utils.js`
- Produces: `lego/ldraw/{part_num}.3mf` per match; `.thingiverse_checkpoint.json`; `main(): Promise<number>`

- [ ] **Step 1: Create `.env` with your Thingiverse token**

Create file `.env` in project root:
```
THINGIVERSE_TOKEN=paste_your_token_here
```

Get the token from `thingiverse.com/developers` → your app → personal access token.

- [ ] **Step 2: Verify token works**

```
node -e "
const fs = require('fs');
const { httpGet } = require('./ldraw_utils');
const line = fs.readFileSync('.env','utf8').split('\n').find(l=>l.startsWith('THINGIVERSE_TOKEN'));
const token = line.split('=').slice(1).join('=').trim();
httpGet('https://api.thingiverse.com/search/LEGO+3001?type=things&per_page=3',
  { Authorization: 'Bearer '+token })
  .then(b => console.log(b.toString('utf8').slice(0,500)))
  .catch(e => console.error(e.message));
"
```

Expected: JSON array of thing objects. If 401, the token is invalid — re-check the Thingiverse developer page.

- [ ] **Step 3: Create `fetch_thingiverse.js`**

```javascript
'use strict';
const fs   = require('fs');
const path = require('path');
const { httpGet, parseCsv, parseStl, build3mfFromStl } = require('./ldraw_utils');

const BASE       = __dirname;
const OUT_DIR    = path.join(BASE, 'lego', 'ldraw');
const MISSING    = path.join(BASE, 'parts_missing.csv');
const CHECKPOINT = path.join(BASE, '.thingiverse_checkpoint.json');
const DELAY_MS   = 800;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const loadCp = () => { try { return JSON.parse(fs.readFileSync(CHECKPOINT,'utf8')); } catch { return {}; } };
const saveCp = cp => fs.writeFileSync(CHECKPOINT, JSON.stringify(cp, null, 2));

function loadToken() {
  const envPath = path.join(BASE, '.env');
  if (!fs.existsSync(envPath)) throw new Error('.env not found. Create it with THINGIVERSE_TOKEN=...');
  for (const line of fs.readFileSync(envPath,'utf8').split('\n')) {
    if (line.startsWith('THINGIVERSE_TOKEN')) return line.split('=').slice(1).join('=').trim();
  }
  throw new Error('THINGIVERSE_TOKEN not in .env');
}

async function findStlUrl(token, part) {
  const q = encodeURIComponent(`LEGO ${part.part_num}`);
  const search = JSON.parse((await httpGet(
    `https://api.thingiverse.com/search/${q}?type=things&per_page=5`,
    { Authorization: `Bearer ${token}` }
  )).toString('utf8'));
  const things = Array.isArray(search) ? search : (search.hits || []);
  for (const thing of things.slice(0,3)) {
    try {
      const files = JSON.parse((await httpGet(
        `https://api.thingiverse.com/things/${thing.id}/files`,
        { Authorization: `Bearer ${token}` }
      )).toString('utf8'));
      const stl = (Array.isArray(files)?files:[]).find(f =>
        (f.name||'').toLowerCase().endsWith('.stl') || (f.mime_type||'').includes('stl')
      );
      if (stl?.download_url) return stl.download_url;
    } catch { continue; }
    await sleep(300);
  }
  return null;
}

async function main() {
  console.log('Phase 3: Thingiverse');
  const token = loadToken();
  const missing = parseCsv(MISSING).filter(p => !p.rb_category.toLowerCase().includes('duplo'));
  const cp = loadCp();
  const todo = missing.filter(p => !fs.existsSync(path.join(OUT_DIR,`${p.part_num}.3mf`)) && !cp[p.part_num]);
  console.log(`To search: ${todo.length}`);

  let done=0, notFound=0, errors=0;
  for (const part of todo) {
    await sleep(DELAY_MS);
    try {
      const url = await findStlUrl(token, part);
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
  console.log(`\nPhase 3 done. Found: ${done} | Not found: ${notFound} | Errors: ${errors}`);
  return done;
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
```

- [ ] **Step 4: Run Phase 3**

```
node fetch_thingiverse.js
```

- [ ] **Step 5: Commit**

```bash
git add fetch_thingiverse.js
git commit -m "feat: Phase 3 Thingiverse REST API fetcher"
```

---

