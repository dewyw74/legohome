const https = require('https');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const CF_CLEARANCE = 'TTfgDoiRnu9tDXg8xlLCgu6lswfTAT7gQqHLD4yjit8-1782218208-1.2.1.1-To97CrwP8JrPDM4HwGw48x2dsmNJKyNl4V1rIXwfbGDr5AnPBzX78p4Top2X.Egrty.PINpZ5sPLtH_QNcCcJKKf7cF9rhuyWJeO1yisBLKxndNIggA8_JXSOobGJ86SA7fpmUBu4VIwHZFEoD1M4kXFXMUx8q9Oqn68WA5v1z32FkXanVDYBTZ7tGsYLrIsE_P04JAexXpK2gxs61pByxjw.6kln7D4_RkaUvkPwgcZlcgE3EpuR0BS7HLEnTGw.gD4nKkog6anusAUHqiYvnatc5H9KaN333RfASrs.22g1zl7taxL7NcwRBNICiD8bOvirDUTcFmamQ9aWnq_REzMEj4WED7rSQGVG3rBT4_1IUGUu6MNdWOSvIhHs8tb8v5RDr4vfTA17llm6V3_d1yhB16F9N3EwQfHUFkPmjr_Ljgiym6d0bPmGmnm6Gqo';
const XSRF_TOKEN = 'eyJpdiI6IlpjNytJZnYralVpcjJNYzZ6QWdxOEE9PSIsInZhbHVlIjoicG1xSzVZazNMbVptR1Fuc2NOOEpZVURhU1V5YTdWL1hWNGM3VFNocWdOc0NxSVh2VlB3dys3RjliYlgrOHNmcEs0Yy81bC8vSklFbFU4ZFlDZDNMRVBoaFozSEtSL0JzZ0xJR3FxaEV1NC9OQmVINUhmbnJoaHdZRTA5UnpZSTciLCJtYWMiOiI0NmVlZDcyNzc3OTU5OTg2NWFlMGEwNDllMzZhYjc0ZWU3N2M0NjJmYzc4ODhiYzg2MzE1ZTBiZjBhZGExNWQ0IiwidGFnIjoiIn0=';

const COOKIE = `cf_chl_rc_ni=6; cf_clearance=${CF_CLEARANCE}; XSRF-TOKEN=${XSRF_TOKEN}`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const BASE = 'https://printablebricks.com';
const OUT_DIR = path.join(__dirname, 'lego');

const CATEGORIES = ['bricks', 'plates', 'technic', 'tiles', 'duplo'];

function curlGet(url) {
  const cmd = `curl -s -L --max-time 30 `
    + `-H "User-Agent: ${UA}" `
    + `-H "Cookie: ${COOKIE}" `
    + `-H "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" `
    + `-H "Accept-Language: en-US,en;q=0.5" `
    + `-H "Referer: ${BASE}/" `
    + `"${url}"`;
  return execSync(cmd, { maxBuffer: 10 * 1024 * 1024 }).toString();
}

function curlPost(url, data, extraHeaders = {}) {
  let headerArgs = Object.entries(extraHeaders).map(([k, v]) => `-H "${k}: ${v}"`).join(' ');
  const cmd = `curl -s -L --max-time 30 `
    + `-H "User-Agent: ${UA}" `
    + `-H "Cookie: ${COOKIE}" `
    + `-H "Accept: application/json" `
    + `-H "Content-Type: application/json" `
    + `-H "X-Livewire: true" `
    + `-H "Referer: ${BASE}/" `
    + `${headerArgs} `
    + `-d '${data.replace(/'/g, "'\\''")}' `
    + `"${url}"`;
  return execSync(cmd, { maxBuffer: 5 * 1024 * 1024 }).toString();
}

function curlDownload(url, outPath) {
  const cmd = `curl -s -L --max-time 60 `
    + `-H "User-Agent: ${UA}" `
    + `-H "Cookie: ${COOKIE}" `
    + `-H "Referer: ${BASE}/" `
    + `-o "${outPath}" `
    + `"${url}"`;
  execSync(cmd);
}

function extractBrickLinks(html) {
  const matches = [...html.matchAll(/href="(\/bricks\/[^"]+)"/g)];
  return [...new Set(matches.map(m => BASE + m[1]))];
}

function extractPagination(html, category) {
  const matches = [...html.matchAll(/page=(\d+)/g)];
  const pages = [...new Set(matches.map(m => parseInt(m[1])))];
  return Math.max(...pages, 1);
}

function extractLivewireSnapshot(html) {
  // Extract wire:snapshot data from download-brick component
  const snap = html.match(/wire:snapshot="([^"]+)"/g);
  if (!snap) return null;
  for (const s of snap) {
    const decoded = s.replace(/wire:snapshot="/, '').replace(/"$/, '')
      .replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    try {
      const obj = JSON.parse(decoded);
      if (obj.memo?.name === 'download-brick') return { snapshot: decoded, id: obj.memo.id };
    } catch {}
  }
  return null;
}

function extractWireEffects(html, componentId) {
  const pattern = new RegExp(`wire:id="${componentId}"[^>]*wire:effects="([^"]+)"`, 'g');
  const m = html.match(pattern);
  return m ? '[]' : '[]';
}

async function getDownloadToken(brickPath, html) {
  // Extract snapshot for download-brick component
  const snapData = extractLivewireSnapshot(html);
  if (!snapData) {
    console.log(`  No snapshot found for ${brickPath}`);
    return null;
  }

  const payload = JSON.stringify({
    components: [{
      snapshot: snapData.snapshot,
      updates: {},
      calls: [{ path: '', method: 'startDownload', params: [] }]
    }]
  });

  try {
    const resp = curlPost(`${BASE}/livewire/update`, payload, {
      'X-Csrf-Token': decodeURIComponent(XSRF_TOKEN.split('.')[0])
    });
    const json = JSON.parse(resp);
    // Look for downloadlink in the response
    const respStr = JSON.stringify(json);
    const dlMatch = respStr.match(/"downloadlink":"([^"]+)"/);
    if (dlMatch) return dlMatch[1];

    // Alternative: look in HTML for the download URL
    const urlMatch = respStr.match(/downloadable\\\/([A-Za-z0-9_\-]+)/);
    if (urlMatch) return urlMatch[1];
  } catch (e) {
    console.log(`  Livewire error: ${e.message}`);
  }
  return null;
}

async function getAllBricksForCategory(category) {
  console.log(`\nCrawling category: ${category}`);
  const firstPage = curlGet(`${BASE}/categories/${category}`);

  if (firstPage.includes('Just a moment') || firstPage.includes('cf-browser-verification')) {
    console.log(`  BLOCKED by Cloudflare on ${category}`);
    return [];
  }

  const maxPage = extractPagination(firstPage, category);
  console.log(`  Found ${maxPage} pages`);

  let allLinks = extractBrickLinks(firstPage);

  for (let p = 2; p <= maxPage; p++) {
    try {
      const html = curlGet(`${BASE}/categories/${category}?page=${p}`);
      const links = extractBrickLinks(html);
      allLinks = allLinks.concat(links);
      process.stdout.write(`  Page ${p}/${maxPage} (${links.length} bricks)\r`);
    } catch (e) {
      console.log(`  Error on page ${p}: ${e.message}`);
    }
  }

  return [...new Set(allLinks)];
}

async function downloadBrick(brickUrl, category, index, total) {
  const slug = brickUrl.split('/bricks/')[1];
  const name = slug.replace(/_/g, ' ');
  const outDir = path.join(OUT_DIR, category);
  const stlPath = path.join(outDir, `${slug}.stl`);
  const mfPath = path.join(outDir, `${slug}.3mf`);

  if (fs.existsSync(stlPath) || fs.existsSync(mfPath)) {
    console.log(`  [${index}/${total}] SKIP ${slug} (exists)`);
    return;
  }

  process.stdout.write(`  [${index}/${total}] ${slug}...`);

  try {
    const html = curlGet(brickUrl);
    if (html.includes('Just a moment')) {
      console.log(' BLOCKED');
      return;
    }

    // Extract the initial downloadlink token from page HTML
    const dlMatch = html.match(/downloadlink&quot;:&quot;([^&]+)&quot;/) ||
                    html.match(/"downloadlink":"([^"]+)"/) ||
                    html.match(/downloadlink\\?":(?:\\?")?([A-Za-z0-9_\-]{20,})/);

    if (!dlMatch) {
      console.log(' NO TOKEN');
      return;
    }

    const token = dlMatch[1];
    const dlUrl = `${BASE}/downloadable/${token}`;

    // Try downloading - server will redirect to actual file
    const tmpPath = path.join(outDir, `${slug}.tmp`);
    curlDownload(dlUrl, tmpPath);

    if (!fs.existsSync(tmpPath) || fs.statSync(tmpPath).size < 100) {
      fs.existsSync(tmpPath) && fs.unlinkSync(tmpPath);
      console.log(' EMPTY');
      return;
    }

    // Detect file type from content
    const buf = fs.readFileSync(tmpPath);
    const header = buf.slice(0, 4).toString('hex');
    let finalPath;

    if (header === '504b0304') {
      // ZIP = likely .3mf
      finalPath = mfPath;
    } else if (buf.toString('utf8', 0, 20).toLowerCase().includes('solid') || buf.includes('endsolid')) {
      finalPath = stlPath;
    } else {
      // Default to STL (binary)
      finalPath = stlPath;
    }

    fs.renameSync(tmpPath, finalPath);
    console.log(` OK (${Math.round(fs.statSync(finalPath).size / 1024)}KB)`);

  } catch (e) {
    console.log(` ERR: ${e.message.slice(0, 60)}`);
  }
}

async function main() {
  console.log('=== PrintableBricks Downloader ===');
  console.log(`Output: ${OUT_DIR}\n`);

  // Create output dirs
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const cat of CATEGORIES) {
    fs.mkdirSync(path.join(OUT_DIR, cat), { recursive: true });
  }

  // Test connectivity first
  console.log('Testing connectivity...');
  const testHtml = curlGet(`${BASE}/`);
  if (testHtml.includes('Just a moment')) {
    console.error('BLOCKED: Cloudflare is active. Cookie may have expired.');
    process.exit(1);
  }
  console.log('Connected OK\n');

  const manifest = {};

  for (const category of CATEGORIES) {
    const bricks = await getAllBricksForCategory(category);
    manifest[category] = bricks;
    console.log(`\n  Total for ${category}: ${bricks.length} bricks`);
  }

  const total = Object.values(manifest).flat().length;
  console.log(`\n=== Total bricks to download: ${total} ===\n`);

  // Save manifest
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const CONCURRENCY = 5;
  let globalIdx = 0;

  async function runBatch(tasks) {
    const results = [];
    for (let i = 0; i < tasks.length; i += CONCURRENCY) {
      const batch = tasks.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map(({ url, cat }) => {
        globalIdx++;
        return downloadBrick(url, cat, globalIdx, total);
      }));
    }
  }

  const allTasks = CATEGORIES.flatMap(cat => manifest[cat].map(url => ({ url, cat })));
  console.log(`\n--- Downloading ${total} bricks (${CONCURRENCY} concurrent) ---`);
  await runBatch(allTasks);

  console.log('\n=== Done! ===');
  for (const cat of CATEGORIES) {
    const files = fs.readdirSync(path.join(OUT_DIR, cat)).filter(f => f.endsWith('.stl') || f.endsWith('.3mf'));
    console.log(`  ${cat}: ${files.length} files`);
  }
}

main().catch(console.error);
