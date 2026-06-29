'use strict';
// Downloads LDraw unofficial parts library, extracts part numbers,
// cross-references against non-Duplo missing parts, converts found parts to 3MF.

const https = require('https');
const fs    = require('fs');
const path  = require('path');
const zlib  = require('zlib');

const { IDENTITY, parseCsv: parsecsv, parseDat, build3mfFromLdraw, composeXform, applyXform } = require('./ldraw_utils');

const BASE         = __dirname;
const UNF_URL      = 'https://library.ldraw.org/library/unofficial/ldrawunf.zip';
const ZIP_PATH     = path.join(BASE, 'ldraw_unofficial.zip');
const OUT_TXT      = path.join(BASE, 'ldraw_unofficial_parts.txt');
const MISSING_CSV  = path.join(BASE, 'parts_missing.csv');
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

// ── Stem candidates for variant parts ────────────────────────────────────────

function stemCandidates(partNum) {
  const noPr   = partNum.replace(/(?:pr|pat)\d+.*$/i, '');
  const noComp = partNum.replace(/c\d+$/i, '');
  const noBoth = noPr.replace(/c\d+$/i, '');
  const base   = noBoth.replace(/[a-z]+$/i, '');
  return [...new Set([noPr, noComp, noBoth, base, base+'a', base+'b', base+'c'])].filter(v => v && v !== partNum);
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log('Phase 2 (unofficial): LDraw unofficial parts library');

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
  console.log(`ZIP entries: ${zip.index.size} | Parts: ${zip.partNums.length}`);
  fs.writeFileSync(OUT_TXT, zip.partNums.join('\n'), 'utf8');

  const officialSet   = new Set(fs.readFileSync(OFFICIAL_TXT,'utf8').trim().split('\n').map(s=>s.trim().toLowerCase()));
  const unofficialSet = new Set(zip.partNums.map(s => s.toLowerCase()));
  const zipAdapter    = { lookupDat: ref => lookupDat(ref, zip), extractEntry: e => extractEntry(zip.fd, e) };

  const missing = parsecsv(MISSING_CSV).filter(p =>
    !p.rb_category.toLowerCase().includes('duplo') &&
    !fs.existsSync(path.join(OUT_DIR, `${p.part_num}.3mf`))
  );
  console.log(`Still missing (no 3MF): ${missing.length}`);

  // Direct matches — part_num itself is in unofficial ZIP
  const direct = missing.filter(p => unofficialSet.has(p.part_num.toLowerCase()));

  // Variant matches — pr/pat/composite variants whose base is in unofficial ZIP
  const variantWork = [];
  const seenBase = new Set();
  for (const p of missing) {
    if (unofficialSet.has(p.part_num.toLowerCase())) continue; // handled by direct
    const base = stemCandidates(p.part_num).find(c => unofficialSet.has(c));
    if (base && !officialSet.has(base)) {
      if (!seenBase.has(base)) {
        seenBase.add(base);
        variantWork.push({ fetchAs: base, label: base, isBase: true });
      }
      variantWork.push({ fetchAs: p.part_num, srcBase: base, label: p.part_num, isBase: false });
    }
  }

  console.log(`Direct: ${direct.length} | Via base: ${variantWork.filter(v=>!v.isBase).length}`);

  if (direct.length === 0 && variantWork.length === 0) {
    console.log('Nothing to convert.');
    fs.closeSync(zip.fd);
    return 0;
  }

  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

  const baseCache = new Map();
  let done = 0, empty = 0, errors = 0;

  // Convert direct matches
  for (const part of direct) {
    const outPath = path.join(OUT_DIR, `${part.part_num}.3mf`);
    if (fs.existsSync(outPath)) { done++; continue; }
    try {
      const entry = lookupDat(`${part.part_num.toLowerCase()}.dat`, zip);
      if (!entry) { errors++; continue; }
      const verts = [], tris = [];
      parseDat(extractEntry(zip.fd, entry).toString('latin1'), IDENTITY, verts, tris, zipAdapter, 0);
      if (tris.length === 0) { empty++; continue; }
      fs.writeFileSync(outPath, build3mfFromLdraw(part.name || part.part_num, verts, tris));
      done++;
    } catch(e) { errors++; console.log(`  ERR ${part.part_num}: ${e.message.slice(0,60)}`); }
  }

  // Convert variant bases + copy to variant filenames
  for (const work of variantWork) {
    const outPath = path.join(OUT_DIR, `${work.fetchAs}.3mf`);
    if (fs.existsSync(outPath)) { if (!work.isBase) done++; continue; }
    try {
      if (work.isBase) {
        const entry = lookupDat(`${work.fetchAs}.dat`, zip);
        if (!entry) { errors++; continue; }
        const verts = [], tris = [];
        parseDat(extractEntry(zip.fd, entry).toString('latin1'), IDENTITY, verts, tris, zipAdapter, 0);
        if (tris.length === 0) { empty++; continue; }
        const buf = build3mfFromLdraw(work.fetchAs, verts, tris);
        fs.writeFileSync(outPath, buf);
        baseCache.set(work.fetchAs, buf);
      } else {
        const buf = baseCache.get(work.srcBase);
        if (!buf) continue; // base failed — skip variant
        fs.writeFileSync(outPath, buf);
        done++;
      }
    } catch(e) { errors++; console.log(`  ERR ${work.fetchAs}: ${e.message.slice(0,60)}`); }
  }

  fs.closeSync(zip.fd);
  console.log(`Converted: ${done} | Empty: ${empty} | Errors: ${errors}`);
  return done;
}

module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
