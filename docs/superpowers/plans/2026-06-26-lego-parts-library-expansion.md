# LEGO Parts Library Expansion — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add four automated pipeline phases (LDraw Tracker, Printables, Thingiverse, Jina) to expand the 3D-printable LEGO parts library with zero npm dependencies.

**Architecture:** Each phase is a standalone Node.js script reading `parts_missing.csv`, writing `.3mf` files to `lego/ldraw/`, checkpointing progress. A shared `ldraw_utils.js` eliminates duplication across phase scripts. An orchestrator runs all phases in sequence then rebuilds catalogs.

**Tech Stack:** Node.js built-ins only — `https`, `http`, `fs`, `path`, `zlib`, `assert`, `child_process`.

## Global Constraints

- No npm packages — Node.js built-ins only
- All output 3MF files go to `lego/ldraw/{part_num}.3mf`
- Skip any part where `lego/ldraw/{part_num}.3mf` already exists
- Exclude Duplo parts (`rb_category` contains "duplo", case-insensitive)
- LDraw `.dat` → 3MF: multiply all coordinates × 0.4 (existing pipeline scale)
- STL → 3MF: no scaling (STL files are already in mm)
- Checkpoint files are JSON: `{ "{part_num}": "found" | "not_found" | "error" }`
- `THINGIVERSE_TOKEN` read from `.env` as `KEY=VALUE` (manual parse)
- Each phase script exports `main(): Promise<number>` (returns count of parts found)

## File Map

| File | Action | Responsibility |
|------|--------|----------------|
| `ldraw_utils.js` | Create | Shared: `parseCsv`, `httpGet`, `parseDat`, `build3mfFromLdraw`, `parseStl`, `build3mfFromStl`, `composeXform`, `applyXform`, `IDENTITY` |
| `test_ldraw_utils.js` | Create | Tests for `ldraw_utils.js` |
| `fetch_ldraw_unofficial.js` | Modify | Replace inline helpers with imports from `ldraw_utils.js` |
| `fetch_ldraw_tracker.js` | Create | Phase 1: LDraw Parts Tracker → 3MF |
| `fetch_printables.js` | Create | Phase 2: Printables GraphQL API → STL → 3MF |
| `fetch_thingiverse.js` | Create | Phase 3: Thingiverse REST API → STL → 3MF |
| `fetch_jina.js` | Create | Phase 4: Jina AI Reader → BrickHub/Cults3D/GrabCAD → STL → 3MF |
| `expand_library.js` | Create | Orchestrator: runs phases 1–4, rebuilds catalogs |
| `.env` | Create (manual) | `THINGIVERSE_TOKEN=...` |

---

### Task 1: Create `ldraw_utils.js` — shared utility module

**Files:**
- Create: `ldraw_utils.js`
- Create: `test_ldraw_utils.js`
- Modify: `fetch_ldraw_unofficial.js` (import shared utils)

**Interfaces:**
- Produces:
  - `IDENTITY: { r: number[], t: number[] }`
  - `httpGet(url: string, headers?: object): Promise<Buffer>`
  - `parseCsv(filePath: string): Array<object>`
  - `composeXform(P, C): { r: number[], t: number[] }`
  - `applyXform(xf, x, y, z): [number, number, number]`
  - `parseDat(content: string, xf, verts: Array, tris: Array, zip: { lookupDat, extractEntry }, depth: number): void`
  - `build3mfFromLdraw(name: string, verts: Array<[number,number,number]>, tris: Array<[number,number,number]>): Buffer`
  - `parseStl(buf: Buffer): { verts: Array<[number,number,number]>, tris: Array<[number,number,number]> } | null`
  - `build3mfFromStl(name: string, mesh: { verts, tris }): Buffer`

- [ ] **Step 1: Write `test_ldraw_utils.js`**

```javascript
'use strict';
const assert = require('assert');
const path   = require('path');

const u = require('./ldraw_utils');

// parseCsv
{
  const rows = u.parseCsv(path.join(__dirname, 'parts_missing.csv'));
  assert(Array.isArray(rows) && rows.length > 0, 'parseCsv returns rows');
  assert(typeof rows[0].part_num === 'string', 'rows have part_num');
  console.log(`parseCsv: OK (${rows.length} rows)`);
}

// parseStl + build3mfFromStl round-trip using a minimal binary STL
{
  const buf = Buffer.alloc(84 + 50);
  buf.writeUInt32LE(1, 80); // 1 triangle
  // vertex 1: (1,0,0)  vertex 2: (0,1,0)  vertex 3: (0,0,1)
  buf.writeFloatLE(1, 84+12+0);  buf.writeFloatLE(0, 84+12+4);  buf.writeFloatLE(0, 84+12+8);
  buf.writeFloatLE(0, 84+12+12); buf.writeFloatLE(1, 84+12+16); buf.writeFloatLE(0, 84+12+20);
  buf.writeFloatLE(0, 84+12+24); buf.writeFloatLE(0, 84+12+28); buf.writeFloatLE(1, 84+12+32);

  const mesh = u.parseStl(buf);
  assert(mesh && mesh.verts.length === 3 && mesh.tris.length === 1, 'parseStl: 1 tri, 3 verts');
  const out = u.build3mfFromStl('test', mesh);
  assert(Buffer.isBuffer(out) && out.length > 100, 'build3mfFromStl returns buffer');
  console.log('parseStl + build3mfFromStl: OK');
}

// build3mfFromLdraw applies 0.4 scale
{
  const verts = [[10,0,0],[0,10,0],[0,0,10]];
  const tris  = [[0,1,2]];
  const out = u.build3mfFromLdraw('test', verts, tris);
  const xml = out.toString('utf8');
  assert(xml.includes('x="4.0000"') || xml.includes('x="4"'), 'LDraw scale 0.4 applied');
  console.log('build3mfFromLdraw scale: OK');
}

// httpGet live sanity
u.httpGet('https://example.com').then(buf => {
  assert(buf.length > 100, 'httpGet returns content');
  console.log('httpGet: OK');
  console.log('\nAll tests passed.');
}).catch(e => { console.error('httpGet FAIL:', e.message); process.exit(1); });
```

- [ ] **Step 2: Run — confirm it fails**

```
node test_ldraw_utils.js
```
Expected: `Error: Cannot find module './ldraw_utils'`

- [ ] **Step 3: Create `ldraw_utils.js`**

```javascript
'use strict';
const fs    = require('fs');
const https = require('https');
const http  = require('http');
const zlib  = require('zlib');

const LDRAW_SCALE = 0.4;
const IDENTITY = { r: [1,0,0,0,1,0,0,0,1], t: [0,0,0] };

function httpGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0', ...headers } }, res => {
      if (res.statusCode === 301 || res.statusCode === 302)
        return httpGet(res.headers.location, headers).then(resolve).catch(reject);
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    }).on('error', reject);
  });
}

function parseCsv(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n');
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

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) c = (c & 1) ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  crcTable[i] = c;
}
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (const b of buf) c = crcTable[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function makeZip(entries) {
  const now = new Date();
  const dt = (now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1);
  const dd = ((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
  const parts = [], centrals = []; let offset = 0;
  for (const { name, data } of entries) {
    const nb = Buffer.from(name, 'utf8'), crc = crc32(data);
    const lh = Buffer.alloc(30 + nb.length);
    lh.writeUInt32LE(0x04034b50,0); lh.writeUInt16LE(20,4); lh.writeUInt16LE(0,6);
    lh.writeUInt16LE(0,8); lh.writeUInt16LE(dt,10); lh.writeUInt16LE(dd,12);
    lh.writeUInt32LE(crc,14); lh.writeUInt32LE(data.length,18); lh.writeUInt32LE(data.length,22);
    lh.writeUInt16LE(nb.length,26); lh.writeUInt16LE(0,28); nb.copy(lh,30);
    parts.push(lh, data);
    const cd = Buffer.alloc(46 + nb.length);
    cd.writeUInt32LE(0x02014b50,0); cd.writeUInt16LE(20,4); cd.writeUInt16LE(20,6);
    cd.writeUInt16LE(0,8); cd.writeUInt16LE(0,10); cd.writeUInt16LE(dt,12); cd.writeUInt16LE(dd,14);
    cd.writeUInt32LE(crc,16); cd.writeUInt32LE(data.length,20); cd.writeUInt32LE(data.length,24);
    cd.writeUInt16LE(nb.length,28); cd.writeUInt16LE(0,30); cd.writeUInt16LE(0,32);
    cd.writeUInt16LE(0,34); cd.writeUInt16LE(0,36); cd.writeUInt32LE(0,38);
    cd.writeUInt32LE(offset,42); nb.copy(cd,46);
    centrals.push(cd); offset += lh.length + data.length;
  }
  const cdBuf = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50,0); eocd.writeUInt16LE(0,4); eocd.writeUInt16LE(0,6);
  eocd.writeUInt16LE(entries.length,8); eocd.writeUInt16LE(entries.length,10);
  eocd.writeUInt32LE(cdBuf.length,12); eocd.writeUInt32LE(offset,16); eocd.writeUInt16LE(0,20);
  return Buffer.concat([...parts, cdBuf, eocd]);
}

function xmlEsc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function _build3mf(name, verts, tris) {
  const vs = verts.map(([x,y,z]) =>
    `        <vertex x="${x.toFixed(4)}" y="${y.toFixed(4)}" z="${z.toFixed(4)}"/>`).join('\n');
  const ts = tris.map(([a,b,c]) =>
    `        <triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('\n');
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n  <metadata name="Title">${xmlEsc(name)}</metadata>\n  <resources>\n    <object id="1" name="${xmlEsc(name)}" type="model">\n      <mesh>\n        <vertices>\n${vs}\n        </vertices>\n        <triangles>\n${ts}\n        </triangles>\n      </mesh>\n    </object>\n  </resources>\n  <build><item objectid="1"/></build>\n</model>`;
  const ct = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
  return makeZip([
    { name: '[Content_Types].xml', data: Buffer.from(ct) },
    { name: '_rels/.rels',         data: Buffer.from(rels) },
    { name: '3D/3dmodel.model',    data: Buffer.from(model) }
  ]);
}

function build3mfFromLdraw(name, verts, tris) {
  return _build3mf(name, verts.map(([x,y,z]) => [x*LDRAW_SCALE, y*LDRAW_SCALE, z*LDRAW_SCALE]), tris);
}

function build3mfFromStl(name, mesh) {
  return _build3mf(name, mesh.verts, mesh.tris);
}

function readBinaryStl(buf) {
  if (buf.length < 84) return null;
  const count = buf.readUInt32LE(80);
  if (buf.length < 84 + count * 50) return null;
  const verts = [], tris = [];
  for (let i = 0; i < count; i++) {
    const b = 84 + i*50 + 12, vi = verts.length;
    let ok = true; const tri = [];
    for (let j = 0; j < 3; j++) {
      const o = b + j*12;
      const x = buf.readFloatLE(o), y = buf.readFloatLE(o+4), z = buf.readFloatLE(o+8);
      if (!isFinite(x)||!isFinite(y)||!isFinite(z)){ok=false;break;}
      tri.push([x,y,z]);
    }
    if (!ok) continue;
    verts.push(...tri); tris.push([vi,vi+1,vi+2]);
  }
  return { verts, tris };
}

function readAsciiStl(text) {
  const verts = [], tris = [];
  const re = /vertex\s+([\d.eE+\-]+)\s+([\d.eE+\-]+)\s+([\d.eE+\-]+)/g;
  let m, fv = [];
  while ((m = re.exec(text)) !== null) {
    const x=parseFloat(m[1]),y=parseFloat(m[2]),z=parseFloat(m[3]);
    if (!isFinite(x)||!isFinite(y)||!isFinite(z)) continue;
    fv.push([x,y,z]);
    if (fv.length===3){const i=verts.length;verts.push(...fv);tris.push([i,i+1,i+2]);fv=[];}
  }
  return { verts, tris };
}

function parseStl(buf) {
  const head = buf.toString('ascii', 0, Math.min(80, buf.length));
  if (head.trimStart().toLowerCase().startsWith('solid') && buf.toString('utf8').includes('\nvertex'))
    return readAsciiStl(buf.toString('utf8'));
  return readBinaryStl(buf);
}

function composeXform(P, C) {
  const R = new Array(9);
  for (let row=0;row<3;row++) for (let col=0;col<3;col++){
    let s=0; for(let k=0;k<3;k++) s+=P.r[row*3+k]*C.r[k*3+col]; R[row*3+col]=s;
  }
  return { r:R, t:[P.r[0]*C.t[0]+P.r[1]*C.t[1]+P.r[2]*C.t[2]+P.t[0],
                   P.r[3]*C.t[0]+P.r[4]*C.t[1]+P.r[5]*C.t[2]+P.t[1],
                   P.r[6]*C.t[0]+P.r[7]*C.t[1]+P.r[8]*C.t[2]+P.t[2]] };
}

function applyXform(xf, x, y, z) {
  const{r,t}=xf;
  return [r[0]*x+r[1]*y+r[2]*z+t[0], r[3]*x+r[4]*y+r[5]*z+t[1], r[6]*x+r[7]*y+r[8]*z+t[2]];
}

function parseDat(content, xf, verts, tris, zip, depth) {
  if (depth > 30) return;
  for (const raw of content.split('\n')) {
    const line = raw.trim(); if (!line) continue;
    const tok = line.split(/\s+/), type = tok[0];
    if (type==='0') continue;
    if (type==='1') {
      if (tok.length<15) continue;
      const tx=parseFloat(tok[2]),ty=parseFloat(tok[3]),tz=parseFloat(tok[4]);
      const a=parseFloat(tok[5]),b=parseFloat(tok[6]),c=parseFloat(tok[7]);
      const d=parseFloat(tok[8]),e=parseFloat(tok[9]),f=parseFloat(tok[10]);
      const g=parseFloat(tok[11]),h=parseFloat(tok[12]),i=parseFloat(tok[13]);
      if (!isFinite(tx+ty+tz+a+b+c+d+e+f+g+h+i)) continue;
      const combined=composeXform(xf,{r:[a,b,c,d,e,f,g,h,i],t:[tx,ty,tz]});
      const entry=zip.lookupDat(tok.slice(14).join(' '));
      if (!entry) continue;
      try{parseDat(zip.extractEntry(entry).toString('latin1'),combined,verts,tris,zip,depth+1);}catch(_){}
    } else if (type==='3') {
      if (tok.length<11) continue;
      const co=tok.slice(2,11).map(parseFloat);
      if (co.some(v=>!isFinite(v))) continue;
      const b=verts.length;
      verts.push(applyXform(xf,co[0],co[1],co[2]),applyXform(xf,co[3],co[4],co[5]),applyXform(xf,co[6],co[7],co[8]));
      tris.push([b,b+1,b+2]);
    } else if (type==='4') {
      if (tok.length<14) continue;
      const co=tok.slice(2,14).map(parseFloat);
      if (co.some(v=>!isFinite(v))) continue;
      const b=verts.length;
      verts.push(applyXform(xf,co[0],co[1],co[2]),applyXform(xf,co[3],co[4],co[5]),
                 applyXform(xf,co[6],co[7],co[8]),applyXform(xf,co[9],co[10],co[11]));
      tris.push([b,b+1,b+2],[b,b+2,b+3]);
    }
  }
}

module.exports = {
  IDENTITY, httpGet, parseCsv,
  composeXform, applyXform, parseDat,
  build3mfFromLdraw, parseStl, build3mfFromStl
};
```

- [ ] **Step 4: Run tests — confirm they pass**

```
node test_ldraw_utils.js
```
Expected:
```
parseCsv: OK (N rows)
parseStl + build3mfFromStl: OK
build3mfFromLdraw scale: OK
httpGet: OK

All tests passed.
```

- [ ] **Step 5: Update `fetch_ldraw_unofficial.js` to import from `ldraw_utils.js`**

At the top of `fetch_ldraw_unofficial.js`, after the existing `require` statements, add:
```javascript
const { IDENTITY, parseCsv: parsecsv, parseDat, build3mfFromLdraw, composeXform, applyXform } = require('./ldraw_utils');
```

Then delete the inline definitions of `IDENTITY`, `composeXform`, `applyXform`, `parseDat`, `crc32`, `makeZip`, `xmlEsc`, `build3mf`, and `parseCsv` (lines 130–260 approximately).

Replace the `build3mf(...)` call in the convert loop with:
```javascript
fs.writeFileSync(outPath, build3mfFromLdraw(part.name || part.part_num, verts, tris));
```

Replace the `parseCsv(MISSING_CSV)` call with `parsecsv(MISSING_CSV)`.

- [ ] **Step 6: Verify `fetch_ldraw_unofficial.js` still runs correctly**

```
node fetch_ldraw_unofficial.js
```
Expected: same output as before — "Using cached ldraw_unofficial.zip", part counts, converted/empty/errors summary.

- [ ] **Step 7: Commit**

```bash
git add ldraw_utils.js test_ldraw_utils.js fetch_ldraw_unofficial.js
git commit -m "refactor: extract shared LDraw/STL/3MF utilities into ldraw_utils.js"
```

---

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

### Task 5: `fetch_jina.js` — Phase 4

**Files:**
- Create: `fetch_jina.js`

**Interfaces:**
- Consumes: `httpGet`, `parseCsv`, `parseStl`, `build3mfFromStl` from `ldraw_utils.js`
- Produces: `lego/ldraw/{part_num}.3mf` per match; `.jina_checkpoint.json`; `main(): Promise<number>`

- [ ] **Step 1: Test Jina on BrickHub search to confirm markdown structure**

```
node -e "
const { httpGet } = require('./ldraw_utils');
httpGet('https://r.jina.ai/https://brickhub.org/search?q=3001').then(b => {
  console.log(b.toString('utf8').slice(0, 2000));
}).catch(e => console.error(e.message));
"
```

Look for: model page URLs (e.g. `https://brickhub.org/i/...`) and any `.stl` download links in the markdown. Note the URL pattern for model pages.

- [ ] **Step 2: Create `fetch_jina.js`**

```javascript
'use strict';
const fs   = require('fs');
const path = require('path');
const { httpGet, parseCsv, parseStl, build3mfFromStl } = require('./ldraw_utils');

const BASE       = __dirname;
const OUT_DIR    = path.join(BASE, 'lego', 'ldraw');
const MISSING    = path.join(BASE, 'parts_missing.csv');
const CHECKPOINT = path.join(BASE, '.jina_checkpoint.json');
const DELAY_MS   = 1200;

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
  for (const part of todo) {
    try {
      const url = await findForPart(part);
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
    if ((done+notFound+errors)%5===0) saveCp(cp);
  }

  saveCp(cp);
  console.log(`\nPhase 4 done. Found: ${done} | Not found: ${notFound} | Errors: ${errors}`);
  return done;
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
```

- [ ] **Step 3: Run Phase 4**

```
node fetch_jina.js
```

- [ ] **Step 4: Commit**

```bash
git add fetch_jina.js
git commit -m "feat: Phase 4 Jina AI Reader fallback fetcher"
```

---

### Task 6: `expand_library.js` — Orchestrator

**Files:**
- Create: `expand_library.js`

**Interfaces:**
- Consumes: `main(): Promise<number>` from all four phase scripts; `match_parts.js`, `build_set_catalog.js`, `build_legacy_catalog.js` via `child_process.execSync`
- Produces: full pipeline run with per-phase summary; rebuilt catalog HTML files

- [ ] **Step 1: Create `expand_library.js`**

```javascript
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
```

- [ ] **Step 2: Verify all modules load**

```
node -e "
require('./fetch_ldraw_tracker');
require('./fetch_printables');
require('./fetch_thingiverse');
require('./fetch_jina');
console.log('All phase modules load OK');
"
```

Expected: `All phase modules load OK`

- [ ] **Step 3: Run full pipeline**

```
node expand_library.js
```

Expected: all four phases run in sequence, then `match_parts.js` and both catalog builders run, then summary prints.

- [ ] **Step 4: Commit**

```bash
git add expand_library.js
git commit -m "feat: expand_library.js orchestrator — runs all 4 phases and rebuilds catalogs"
```
