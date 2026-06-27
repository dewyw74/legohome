'use strict';
// Downloads LDraw unofficial parts library, extracts part numbers,
// cross-references against non-Duplo missing parts, converts found parts to 3MF.

const https = require('https');
const fs    = require('fs');
const path  = require('path');
const zlib  = require('zlib');

const BASE         = __dirname;
const UNF_URL      = 'https://www.ldraw.org/library/unofficial/ldrawunf.zip';
const ZIP_PATH     = path.join(BASE, 'ldraw_unofficial.zip');
const OUT_TXT      = path.join(BASE, 'ldraw_unofficial_parts.txt');
const MISSING_CSV  = path.join(BASE, 'parts_missing_printable.csv');
const OFFICIAL_TXT = path.join(BASE, 'ldraw_parts.txt');
const OUT_DIR      = path.join(BASE, 'lego', 'ldraw');
const SCALE        = 0.4;

// ── Download ──────────────────────────────────────────────────────────────────

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const follow = (u) => {
      https.get(u, res => {
        if (res.statusCode === 301 || res.statusCode === 302) return follow(res.headers.location);
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} for ${u}`));
        const total = parseInt(res.headers['content-length'] || '0');
        let received = 0;
        const out = fs.createWriteStream(dest);
        res.on('data', chunk => {
          received += chunk.length;
          if (total) process.stdout.write(`\r  ${(received/1024/1024).toFixed(1)} / ${(total/1024/1024).toFixed(1)} MB`);
        });
        res.pipe(out);
        out.on('finish', () => { out.close(); console.log(); resolve(); });
        out.on('error', reject);
      }).on('error', reject);
    };
    follow(url);
  });
}

// ── ZIP Index ─────────────────────────────────────────────────────────────────

function buildZipIndex(zipPath) {
  const stat = fs.statSync(zipPath);
  const fd   = fs.openSync(zipPath, 'r');
  const tailSize = Math.min(65576, stat.size);
  const tail = Buffer.alloc(tailSize);
  fs.readSync(fd, tail, 0, tailSize, stat.size - tailSize);

  let eocdPos = -1;
  for (let i = tailSize - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) { eocdPos = i; break; }
  }
  if (eocdPos === -1) throw new Error('No EOCD');

  let cdOffset = tail.readUInt32LE(eocdPos + 16);
  let cdSize   = tail.readUInt32LE(eocdPos + 12);
  if (cdOffset === 0xFFFFFFFF || cdSize === 0xFFFFFFFF) {
    const z64Loc = eocdPos - 20;
    if (z64Loc >= 0 && tail.readUInt32LE(z64Loc) === 0x07064b50) {
      const z64Off = Number(tail.readBigUInt64LE(z64Loc + 8));
      const z64 = Buffer.alloc(56);
      fs.readSync(fd, z64, 0, 56, z64Off);
      cdSize   = Number(z64.readBigUInt64LE(40));
      cdOffset = Number(z64.readBigUInt64LE(48));
    }
  }

  const cd = Buffer.alloc(cdSize);
  fs.readSync(fd, cd, 0, cdSize, cdOffset);

  const index = new Map();
  const partNums = [];
  let pos = 0;
  while (pos + 46 <= cd.length) {
    if (cd.readUInt32LE(pos) !== 0x02014b50) break;
    const method     = cd.readUInt16LE(pos + 10);
    const compSize   = cd.readUInt32LE(pos + 20);
    const fnLen      = cd.readUInt16LE(pos + 28);
    const extraLen   = cd.readUInt16LE(pos + 30);
    const commentLen = cd.readUInt16LE(pos + 32);
    const localOff   = cd.readUInt32LE(pos + 42);
    const name = cd.slice(pos + 46, pos + 46 + fnLen).toString('ascii')
                   .toLowerCase().replace(/\\/g, '/');
    index.set(name, { localOff, compSize, method });

    // Collect official-style part entries (parts/ but not parts/s/)
    const m = name.match(/(?:^|[\\/])parts[\\/](?!s[\\/])([^/\\]+)\.dat$/);
    if (m) partNums.push(m[1]);

    pos += 46 + fnLen + extraLen + commentLen;
  }

  return { fd, index, partNums };
}

function extractEntry(fd, { localOff, compSize, method }) {
  const lh = Buffer.alloc(30);
  fs.readSync(fd, lh, 0, 30, localOff);
  if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('Bad local header');
  const fnLen    = lh.readUInt16LE(26);
  const extraLen = lh.readUInt16LE(28);
  const data = Buffer.alloc(compSize);
  fs.readSync(fd, data, 0, compSize, localOff + 30 + fnLen + extraLen);
  if (method === 0) return data;
  if (method === 8) return zlib.inflateRawSync(data);
  throw new Error(`Unsupported compression ${method}`);
}

function lookupDat(ref, zip) {
  const r = ref.toLowerCase().replace(/\\/g, '/');
  const base = r.split('/').pop();
  const hasDir = r.includes('/');
  const candidates = hasDir
    ? [`ldraw/parts/${r}`, `ldraw/p/${r}`, `parts/${r}`, `p/${r}`,
       `unofficial/parts/${r}`, `unofficial/p/${r}`]
    : [`ldraw/parts/${base}`, `ldraw/p/${base}`, `parts/${base}`, `p/${base}`,
       `unofficial/parts/${base}`, `unofficial/p/${base}`,
       `ldraw/p/48/${base}`, `p/48/${base}`, `unofficial/p/48/${base}`];
  for (const c of candidates) {
    if (zip.index.has(c)) return zip.index.get(c);
  }
  return null;
}

// ── LDraw Parser ──────────────────────────────────────────────────────────────

const IDENTITY = { r: [1,0,0,0,1,0,0,0,1], t: [0,0,0] };

function composeXform(P, C) {
  const R = new Array(9);
  for (let row = 0; row < 3; row++)
    for (let col = 0; col < 3; col++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += P.r[row*3+k] * C.r[k*3+col];
      R[row*3+col] = s;
    }
  return {
    r: R,
    t: [P.r[0]*C.t[0]+P.r[1]*C.t[1]+P.r[2]*C.t[2]+P.t[0],
        P.r[3]*C.t[0]+P.r[4]*C.t[1]+P.r[5]*C.t[2]+P.t[1],
        P.r[6]*C.t[0]+P.r[7]*C.t[1]+P.r[8]*C.t[2]+P.t[2]]
  };
}

function applyXform(xf, x, y, z) {
  const { r, t } = xf;
  return [r[0]*x+r[1]*y+r[2]*z+t[0], r[3]*x+r[4]*y+r[5]*z+t[1], r[6]*x+r[7]*y+r[8]*z+t[2]];
}

function parseDat(content, xf, verts, tris, zip, depth) {
  if (depth > 30) return;
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const tok = line.split(/\s+/);
    const type = tok[0];
    if (type === '0') continue;

    if (type === '1') {
      if (tok.length < 15) continue;
      const tx=parseFloat(tok[2]),ty=parseFloat(tok[3]),tz=parseFloat(tok[4]);
      const a=parseFloat(tok[5]),b=parseFloat(tok[6]),c=parseFloat(tok[7]);
      const d=parseFloat(tok[8]),e=parseFloat(tok[9]),f=parseFloat(tok[10]);
      const g=parseFloat(tok[11]),h=parseFloat(tok[12]),i=parseFloat(tok[13]);
      if (!isFinite(tx+ty+tz+a+b+c+d+e+f+g+h+i)) continue;
      const combined = composeXform(xf, { r:[a,b,c,d,e,f,g,h,i], t:[tx,ty,tz] });
      const entry = lookupDat(tok.slice(14).join(' '), zip);
      if (!entry) continue;
      try { parseDat(extractEntry(zip.fd, entry).toString('latin1'), combined, verts, tris, zip, depth+1); } catch(_) {}

    } else if (type === '3') {
      if (tok.length < 11) continue;
      const co = tok.slice(2, 11).map(parseFloat);
      if (co.some(v => !isFinite(v))) continue;
      const b = verts.length;
      verts.push(applyXform(xf,co[0],co[1],co[2]), applyXform(xf,co[3],co[4],co[5]), applyXform(xf,co[6],co[7],co[8]));
      tris.push([b,b+1,b+2]);

    } else if (type === '4') {
      if (tok.length < 14) continue;
      const co = tok.slice(2, 14).map(parseFloat);
      if (co.some(v => !isFinite(v))) continue;
      const b = verts.length;
      verts.push(applyXform(xf,co[0],co[1],co[2]), applyXform(xf,co[3],co[4],co[5]),
                 applyXform(xf,co[6],co[7],co[8]), applyXform(xf,co[9],co[10],co[11]));
      tris.push([b,b+1,b+2],[b,b+2,b+3]);
    }
  }
}

// ── 3MF Builder ───────────────────────────────────────────────────────────────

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
  const parts=[], centrals=[]; let offset=0;
  for (const {name,data} of entries) {
    const nb=Buffer.from(name,'utf8'), crc=crc32(data);
    const lh=Buffer.alloc(30+nb.length);
    lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0,6);
    lh.writeUInt16LE(0,8);lh.writeUInt16LE(dt,10);lh.writeUInt16LE(dd,12);
    lh.writeUInt32LE(crc,14);lh.writeUInt32LE(data.length,18);lh.writeUInt32LE(data.length,22);
    lh.writeUInt16LE(nb.length,26);lh.writeUInt16LE(0,28);nb.copy(lh,30);
    parts.push(lh,data);
    const cd=Buffer.alloc(46+nb.length);
    cd.writeUInt32LE(0x02014b50,0);cd.writeUInt16LE(20,4);cd.writeUInt16LE(20,6);
    cd.writeUInt16LE(0,8);cd.writeUInt16LE(0,10);cd.writeUInt16LE(dt,12);cd.writeUInt16LE(dd,14);
    cd.writeUInt32LE(crc,16);cd.writeUInt32LE(data.length,20);cd.writeUInt32LE(data.length,24);
    cd.writeUInt16LE(nb.length,28);cd.writeUInt16LE(0,30);cd.writeUInt16LE(0,32);
    cd.writeUInt16LE(0,34);cd.writeUInt16LE(0,36);cd.writeUInt32LE(0,38);
    cd.writeUInt32LE(offset,42);nb.copy(cd,46);
    centrals.push(cd); offset+=lh.length+data.length;
  }
  const cdBuf=Buffer.concat(centrals), eocd=Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(0,4);eocd.writeUInt16LE(0,6);
  eocd.writeUInt16LE(entries.length,8);eocd.writeUInt16LE(entries.length,10);
  eocd.writeUInt32LE(cdBuf.length,12);eocd.writeUInt32LE(offset,16);eocd.writeUInt16LE(0,20);
  return Buffer.concat([...parts,cdBuf,eocd]);
}
function xmlEsc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function build3mf(name, verts, tris) {
  const vs=verts.map(([x,y,z])=>`        <vertex x="${(x*SCALE).toFixed(4)}" y="${(y*SCALE).toFixed(4)}" z="${(z*SCALE).toFixed(4)}"/>`).join('\n');
  const ts=tris.map(([a,b,c])=>`        <triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('\n');
  const model=`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n  <metadata name="Title">${xmlEsc(name)}</metadata>\n  <resources>\n    <object id="1" name="${xmlEsc(name)}" type="model">\n      <mesh>\n        <vertices>\n${vs}\n        </vertices>\n        <triangles>\n${ts}\n        </triangles>\n      </mesh>\n    </object>\n  </resources>\n  <build><item objectid="1"/></build>\n</model>`;
  const ct=`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
  const rels=`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
  return makeZip([{name:'[Content_Types].xml',data:Buffer.from(ct)},{name:'_rels/.rels',data:Buffer.from(rels)},{name:'3D/3dmodel.model',data:Buffer.from(model)}]);
}

// ── CSV Parser ────────────────────────────────────────────────────────────────

function parseCsv(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/"/g,'').trim());
  return lines.slice(1).map(line => {
    const cols=[]; let cur='',inQ=false;
    for (const ch of line) {
      if (ch==='"'){inQ=!inQ;continue;}
      if (ch===','&&!inQ){cols.push(cur);cur='';continue;}
      cur+=ch;
    }
    cols.push(cur);
    const obj={}; headers.forEach((h,i)=>obj[h]=(cols[i]||'').trim()); return obj;
  });
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  // Download unofficial ZIP if not cached
  if (!fs.existsSync(ZIP_PATH)) {
    console.log('Downloading LDraw unofficial library...');
    await download(UNF_URL, ZIP_PATH);
    console.log('Download complete.');
  } else {
    console.log('Using cached ldraw_unofficial.zip');
  }

  console.log('Building ZIP index...');
  const zip = buildZipIndex(ZIP_PATH);
  console.log(`ZIP entries: ${zip.index.size} | Official-style parts: ${zip.partNums.length}`);

  // Save part list
  fs.writeFileSync(OUT_TXT, zip.partNums.join('\n'), 'utf8');

  // Load already-known sets
  const officialSet = new Set(
    fs.readFileSync(OFFICIAL_TXT, 'utf8').trim().split('\n').map(s => s.trim().toLowerCase())
  );
  const unofficialSet = new Set(zip.partNums.map(s => s.toLowerCase()));

  // Load non-Duplo missing parts (exclude parts already converted from official LDraw)
  const missing = parseCsv(MISSING_CSV).filter(p =>
    !p.rb_category.toLowerCase().includes('duplo') &&
    !officialSet.has(p.part_num.toLowerCase())
  );
  console.log(`Non-Duplo missing parts not in official LDraw: ${missing.length}`);

  const inUnofficial = missing.filter(p => unofficialSet.has(p.part_num.toLowerCase()));
  const stillMissing = missing.filter(p => !unofficialSet.has(p.part_num.toLowerCase()));

  console.log(`Found in unofficial library: ${inUnofficial.length}`);
  console.log(`Still not found: ${stillMissing.length}`);

  if (inUnofficial.length === 0) {
    console.log('Nothing to convert.');
    fs.closeSync(zip.fd);
    return;
  }

  // Convert found parts to 3MF
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

  let done=0, empty=0, errors=0;
  for (const part of inUnofficial) {
    const outPath = path.join(OUT_DIR, `${part.part_num}.3mf`);
    if (fs.existsSync(outPath)) { done++; continue; }
    try {
      const entry = lookupDat(`${part.part_num.toLowerCase()}.dat`, zip);
      if (!entry) { errors++; continue; }
      const content = extractEntry(zip.fd, entry).toString('latin1');
      const verts=[], tris=[];
      parseDat(content, IDENTITY, verts, tris, zip, 0);
      if (tris.length === 0) { empty++; continue; }
      fs.writeFileSync(outPath, build3mf(part.name || part.part_num, verts, tris));
      done++;
      if (done % 10 === 0) process.stdout.write(`  [${done}/${inUnofficial.length}]\r`);
    } catch(e) {
      errors++;
      console.log(`  ERR ${part.part_num}: ${e.message.slice(0,60)}`);
    }
  }

  fs.closeSync(zip.fd);
  console.log(`\nConverted: ${done} | Empty: ${empty} | Errors: ${errors}`);
  console.log(`Still missing after unofficial: ${stillMissing.length}`);
  if (stillMissing.length > 0) {
    console.log('\nRemaining missing (Printables/Thingiverse needed):');
    stillMissing.slice(0, 10).forEach(p => console.log(`  ${p.part_num}  ${p.name}`));
    if (stillMissing.length > 10) console.log(`  ... and ${stillMissing.length - 10} more`);
  }
}

main().catch(e => { console.error(e.message); process.exit(1); });
