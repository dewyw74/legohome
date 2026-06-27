'use strict';
// Downloads LDraw unofficial parts library, extracts part numbers,
// cross-references against non-Duplo missing parts, converts found parts to 3MF.

const https = require('https');
const fs    = require('fs');
const path  = require('path');
const zlib  = require('zlib');

const { IDENTITY, parseCsv: parsecsv, parseDat, build3mfFromLdraw, composeXform, applyXform } = require('./ldraw_utils');

const BASE         = __dirname;
const UNF_URL      = 'https://www.ldraw.org/library/unofficial/ldrawunf.zip';
const ZIP_PATH     = path.join(BASE, 'ldraw_unofficial.zip');
const OUT_TXT      = path.join(BASE, 'ldraw_unofficial_parts.txt');
const MISSING_CSV  = path.join(BASE, 'parts_missing_printable.csv');
const OFFICIAL_TXT = path.join(BASE, 'ldraw_parts.txt');
const OUT_DIR      = path.join(BASE, 'lego', 'ldraw');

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
  const missing = parsecsv(MISSING_CSV).filter(p =>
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
      const zipAdapter = { lookupDat: ref => lookupDat(ref, zip), extractEntry: entry => extractEntry(zip.fd, entry) };
      parseDat(content, IDENTITY, verts, tris, zipAdapter, 0);
      if (tris.length === 0) { empty++; continue; }
      fs.writeFileSync(outPath, build3mfFromLdraw(part.name || part.part_num, verts, tris));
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
