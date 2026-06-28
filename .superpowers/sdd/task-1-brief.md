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

