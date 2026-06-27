// Downloads the LDraw complete library ZIP and extracts part numbers from the
// ZIP Central Directory — no decompression needed, reads only metadata.
const https = require('https');
const fs = require('fs');
const path = require('path');

const LDRAW_URL = 'https://library.ldraw.org/library/updates/complete.zip';
const ZIP_PATH  = path.join(__dirname, 'ldraw_complete.zip');
const OUT_PATH  = path.join(__dirname, 'ldraw_parts.txt');

function downloadZip(url, dest) {
  return new Promise((resolve, reject) => {
    const follow = (u) => {
      console.log(`Fetching ${u}`);
      https.get(u, res => {
        if (res.statusCode === 301 || res.statusCode === 302) return follow(res.headers.location);
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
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

function readZipFilenames(zipPath) {
  const stat = fs.statSync(zipPath);
  const fd   = fs.openSync(zipPath, 'r');

  // Read last 65KB to locate EOCD record (signature 0x06054b50)
  const tailSize = Math.min(65576, stat.size);
  const tail = Buffer.alloc(tailSize);
  fs.readSync(fd, tail, 0, tailSize, stat.size - tailSize);

  let eocdPos = -1;
  for (let i = tailSize - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) { eocdPos = i; break; }
  }
  if (eocdPos === -1) throw new Error('EOCD not found — not a valid ZIP');

  // Handle ZIP64 EOCD locator
  let cdOffset = tail.readUInt32LE(eocdPos + 16);
  let cdSize   = tail.readUInt32LE(eocdPos + 12);

  // If ZIP64 (offset/size === 0xFFFFFFFF), read ZIP64 EOCD
  if (cdOffset === 0xFFFFFFFF || cdSize === 0xFFFFFFFF) {
    const z64LocOff = eocdPos - 20;
    if (z64LocOff >= 0 && tail.readUInt32LE(z64LocOff) === 0x07064b50) {
      const z64EocdRelOff = Number(tail.readBigUInt64LE(z64LocOff + 8));
      const z64 = Buffer.alloc(56);
      fs.readSync(fd, z64, 0, 56, z64EocdRelOff);
      cdSize   = Number(z64.readBigUInt64LE(40));
      cdOffset = Number(z64.readBigUInt64LE(48));
    }
  }

  // Read central directory
  const cd = Buffer.alloc(cdSize);
  fs.readSync(fd, cd, 0, cdSize, cdOffset);
  fs.closeSync(fd);

  const names = [];
  let pos = 0;
  while (pos + 46 <= cd.length) {
    if (cd.readUInt32LE(pos) !== 0x02014b50) break;
    const fnLen      = cd.readUInt16LE(pos + 28);
    const extraLen   = cd.readUInt16LE(pos + 30);
    const commentLen = cd.readUInt16LE(pos + 32);
    names.push(cd.slice(pos + 46, pos + 46 + fnLen).toString('ascii'));
    pos += 46 + fnLen + extraLen + commentLen;
  }
  return names;
}

async function main() {
  // Download if not cached
  if (!fs.existsSync(ZIP_PATH)) {
    console.log('Downloading LDraw complete library (~80MB)...');
    await downloadZip(LDRAW_URL, ZIP_PATH);
    console.log('Download complete.');
  } else {
    console.log('Using cached ldraw_complete.zip');
  }

  console.log('Reading ZIP central directory...');
  const allFiles = readZipFilenames(ZIP_PATH);
  console.log(`Total entries in ZIP: ${allFiles.length}`);

  // Extract official parts: files matching ldraw/parts/XXXX.dat (not sub-parts /s/)
  const partNums = [];
  for (const f of allFiles) {
    const lower = f.toLowerCase();
    // Match official parts directory, skip sub-parts and primitives
    const m = lower.match(/(?:^|[\\/])parts[\\/](?!s[\\/])([^/\\]+)\.dat$/);
    if (m) {
      partNums.push(m[1]); // filename without .dat extension = part number
    }
  }

  console.log(`Official part files found: ${partNums.length}`);
  partNums.slice(0, 5).forEach(p => console.log(`  ${p}`));

  fs.writeFileSync(OUT_PATH, partNums.join('\n'), 'utf8');
  console.log(`\nWrote ${partNums.length} part numbers to ldraw_parts.txt`);
}

main().catch(e => { console.error(e.message); process.exit(1); });
