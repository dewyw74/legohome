const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, 'rb_data');
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR);

const FILES = [
  { url: 'https://cdn.rebrickable.com/media/downloads/sets.csv.gz',            out: 'sets.csv' },
  { url: 'https://cdn.rebrickable.com/media/downloads/inventories.csv.gz',     out: 'inventories.csv' },
  { url: 'https://cdn.rebrickable.com/media/downloads/inventory_parts.csv.gz', out: 'inventory_parts.csv' },
  { url: 'https://cdn.rebrickable.com/media/downloads/themes.csv.gz',          out: 'themes.csv' },
];

function download(url, outPath) {
  return new Promise((resolve, reject) => {
    console.log(`Downloading ${path.basename(outPath)}...`);
    const file = fs.createWriteStream(outPath);
    https.get(url, res => {
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      res.pipe(zlib.createGunzip()).pipe(file);
      file.on('finish', () => { file.close(); console.log(`  ✓ ${path.basename(outPath)}`); resolve(); });
    }).on('error', reject);
  });
}

(async () => {
  for (const f of FILES) {
    await download(f.url, path.join(OUT_DIR, f.out));
  }
  console.log('All Rebrickable data downloaded.');
})();
