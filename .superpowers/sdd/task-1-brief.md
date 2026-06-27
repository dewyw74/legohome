# Task 1 Brief: Download Rebrickable Bulk Data

## Context
Project: LEGO Set Printability Catalog  
Base dir: `E:/Claude/3.Personal Projects/6-22-26/`  
No git repo. No npm. Node.js built-ins only.

## Your Job
Create `download_rb_data.js` that downloads and decompresses 4 Rebrickable bulk CSV files.

## Files to Create
- `E:/Claude/3.Personal Projects/6-22-26/download_rb_data.js`
- Will create dir `E:/Claude/3.Personal Projects/6-22-26/rb_data/` with: `sets.csv`, `inventories.csv`, `inventory_parts.csv`, `themes.csv`

## Exact Script to Write

```js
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
```

## Steps
1. Write the script exactly as above to `download_rb_data.js`
2. Run: `node "E:/Claude/3.Personal Projects/6-22-26/download_rb_data.js"`
3. Verify these 4 files exist with correct headers:
   - `rb_data/sets.csv` → header: `set_num,name,year,theme_id,num_parts`
   - `rb_data/inventories.csv` → header: `id,version,set_num`
   - `rb_data/inventory_parts.csv` → header: `inventory_id,part_num,color_id,quantity,is_spare,img_url`
   - `rb_data/themes.csv` → header: `id,name,parent_id`
4. Check file sizes are reasonable (sets.csv ~1MB+, inventory_parts.csv ~50MB+)

## If Download Fails
- HTTP redirects: add `followRedirects` logic or check if Rebrickable returns 301/302
- If a file returns HTML instead of CSV (wrong content), the gunzip will throw — log the raw first 200 bytes to diagnose

## Report File
Write your results to: `E:/Claude/3.Personal Projects/6-22-26/.superpowers/sdd/task-1-report.md`

Include:
- Status: DONE / BLOCKED / NEEDS_CONTEXT
- Files created (with sizes)
- Actual header lines from each CSV
- Any issues encountered
