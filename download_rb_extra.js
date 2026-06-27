const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RB_DIR = path.join(__dirname, 'rb_data');

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const follow = (u) => {
      https.get(u, res => {
        if (res.statusCode === 301 || res.statusCode === 302) return follow(res.headers.location);
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} for ${u}`));
        const out = fs.createWriteStream(dest);
        const pipe = dest.endsWith('.gz') ? res : res.pipe(zlib.createGunzip());
        pipe.pipe(out);
        out.on('finish', () => { out.close(); resolve(); });
        out.on('error', reject);
        pipe.on('error', reject);
      }).on('error', reject);
    };
    follow(url);
  });
}

async function main() {
  const files = [
    { name: 'colors.csv', url: 'https://cdn.rebrickable.com/media/downloads/colors.csv.gz' },
    { name: 'parts.csv',  url: 'https://cdn.rebrickable.com/media/downloads/parts.csv.gz' },
  ];

  for (const f of files) {
    const dest = path.join(RB_DIR, f.name);
    if (fs.existsSync(dest)) {
      console.log(`${f.name} already exists — skipping`);
      continue;
    }
    process.stdout.write(`Downloading ${f.name}...`);
    await download(f.url, dest);
    const size = (fs.statSync(dest).size / 1024).toFixed(0);
    console.log(` ${size} KB`);
  }
  console.log('Done.');
}

main().catch(e => { console.error(e.message); process.exit(1); });
