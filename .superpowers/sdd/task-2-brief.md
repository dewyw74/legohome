### Task 2: `fetch_ldraw_tracker.js` — Phase 1

**Files:**
- Create: `fetch_ldraw_tracker.js`

**Interfaces:**
- Consumes: `IDENTITY`, `httpGet`, `parseCsv`, `parseDat`, `build3mfFromLdraw` from `ldraw_utils.js`
- Produces: `lego/ldraw/{part_num}.3mf` per match; `main(): Promise<number>`

- [ ] **Step 1: Probe the tracker index to confirm part number regex**

```
node -e "
const { httpGet } = require('./ldraw_utils');
httpGet('https://www.ldraw.org/cgi-bin/ptlist.cgi').then(buf => {
  const html = buf.toString('utf8');
  const hits = [...html.matchAll(/ptdetail\.cgi\?f=parts\/([^\"&]+)\.dat/gi)].map(m=>m[1]);
  console.log('Found:', hits.length, '— first 5:', hits.slice(0,5));
}).catch(e => console.error(e.message));
"
```

Expected: list of part numbers. If count is 0, print `html.slice(0,1000)` to inspect and adjust the regex.

- [ ] **Step 2: Create `fetch_ldraw_tracker.js`**

```javascript
'use strict';
const fs   = require('fs');
const path = require('path');
const { IDENTITY, httpGet, parseCsv, parseDat, build3mfFromLdraw } = require('./ldraw_utils');

const BASE    = __dirname;
const OUT_DIR = path.join(BASE, 'lego', 'ldraw');
const MISSING = path.join(BASE, 'parts_missing.csv');
const TRACKER = 'https://www.ldraw.org/cgi-bin/ptlist.cgi';
const DAT_URL = n => `https://www.ldraw.org/cgi-bin/ptdetail.cgi?f=parts/${n}.dat`;

// Stub zip: tracker .dat files may reference primitives we don't have — skip sub-refs gracefully
const STUB_ZIP = { lookupDat: () => null, extractEntry: () => Buffer.alloc(0) };

async function main() {
  console.log('Phase 1: LDraw Parts Tracker');
  const missing = parseCsv(MISSING).filter(p => !p.rb_category.toLowerCase().includes('duplo'));
  console.log(`Missing parts: ${missing.length}`);

  console.log('Fetching tracker index...');
  const html = (await httpGet(TRACKER)).toString('utf8');
  const trackerNums = new Set(
    [...html.matchAll(/ptdetail\.cgi\?f=parts\/([^"&]+)\.dat/gi)].map(m => m[1].toLowerCase())
  );
  console.log(`Tracker parts available: ${trackerNums.size}`);

  const toFetch = missing.filter(p => {
    const out = path.join(OUT_DIR, `${p.part_num}.3mf`);
    return trackerNums.has(p.part_num.toLowerCase()) && !fs.existsSync(out);
  });
  console.log(`To fetch: ${toFetch.length}`);
  if (toFetch.length === 0) { console.log('Nothing to do.'); return 0; }

  let done = 0, empty = 0, errors = 0;
  for (const part of toFetch) {
    const out = path.join(OUT_DIR, `${part.part_num}.3mf`);
    try {
      const content = (await httpGet(DAT_URL(part.part_num))).toString('latin1');
      const verts = [], tris = [];
      parseDat(content, IDENTITY, verts, tris, STUB_ZIP, 0);
      if (tris.length === 0) { empty++; continue; }
      fs.writeFileSync(out, build3mfFromLdraw(part.name || part.part_num, verts, tris));
      done++;
      process.stdout.write(`  [${done}/${toFetch.length}] ${part.part_num}\r`);
    } catch (e) {
      errors++;
      if (errors <= 5) console.log(`\n  ERR ${part.part_num}: ${e.message.slice(0,60)}`);
    }
  }

  console.log(`\nPhase 1 done. Converted: ${done} | Empty: ${empty} | Errors: ${errors}`);
  return done;
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
```

- [ ] **Step 3: Run Phase 1**

```
node fetch_ldraw_tracker.js
```
Expected: tracker index fetched, intersection computed, parts converted, summary line.

- [ ] **Step 4: Commit**

```bash
git add fetch_ldraw_tracker.js
git commit -m "feat: Phase 1 LDraw Parts Tracker fetcher"
```

---

