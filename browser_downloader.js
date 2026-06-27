// Run this in Chrome DevTools console on printablebricks.com
// Start save_server.js first: node save_server.js

const SAVE_URL = 'http://127.0.0.1:3791/save';
const LOG_URL  = 'http://127.0.0.1:3791/log';
const DONE_URL = 'http://127.0.0.1:3791/done';
const BASE     = 'https://printablebricks.com';
const CATS     = ['bricks', 'plates', 'technic', 'tiles', 'duplo'];
const CONCURRENCY = 5;

const log = msg => { console.log(msg); fetch(LOG_URL, {method:'POST', body: JSON.stringify({msg})}); };

async function getHTML(url) {
  const r = await fetch(url, { credentials: 'include' });
  if (!r.ok) throw new Error(`HTTP ${r.status} on ${url}`);
  return r.text();
}

function extractBrickLinks(html, category) {
  const re = new RegExp(`href="(/(?:${CATS.join('|')})/[^"]+)"`, 'g');
  const m2 = [...html.matchAll(/href="(\/bricks\/[^"]+|\/plates\/[^"]+|\/technic\/[^"]+|\/tiles\/[^"]+|\/duplo\/[^"]+)"/g)];
  return [...new Set(m2.map(m => BASE + m[1]))];
}

function extractMaxPage(html) {
  const pages = [...html.matchAll(/[?&]page=(\d+)/g)].map(m => parseInt(m[1]));
  return pages.length ? Math.max(...pages) : 1;
}

function extractToken(html) {
  const m = html.match(/downloadlink&quot;:&quot;([^&]+)&quot;/)
         || html.match(/"downloadlink":"([^"]+)"/)
         || html.match(/downloadlink\\?":\s*\\?"([A-Za-z0-9_\-]{20,})/);
  return m ? m[1] : null;
}

async function saveToBrick(url, category, idx, total) {
  const slug = url.split('/').pop();
  try {
    const html = await getHTML(url);
    const token = extractToken(html);
    if (!token) { log(`[${idx}/${total}] NO TOKEN: ${slug}`); return; }

    const dlUrl = `${BASE}/downloadable/${token}`;
    const resp = await fetch(dlUrl, { credentials: 'include' });
    if (!resp.ok) { log(`[${idx}/${total}] DL FAIL ${resp.status}: ${slug}`); return; }

    const buf = await resp.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4B;
    const filename = slug + (isZip ? '.3mf' : '.stl');

    // base64 encode
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    const b64 = btoa(binary);

    const saveResp = await fetch(SAVE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, category, data: b64, encoding: 'base64' })
    });
    const result = await saveResp.json();
    log(`[${idx}/${total}] ${result.status === 'skipped' ? 'SKIP' : 'OK'} ${category}/${filename} (${Math.round(bytes.length/1024)}KB)`);
  } catch(e) {
    log(`[${idx}/${total}] ERR ${slug}: ${e.message}`);
  }
}

async function getCategoryBricks(cat) {
  log(`Crawling: ${cat}`);
  const first = await getHTML(`${BASE}/categories/${cat}`);
  const maxPage = extractMaxPage(first);
  log(`  ${cat}: ${maxPage} pages`);

  let links = extractBrickLinks(first, cat);
  for (let p = 2; p <= maxPage; p++) {
    const html = await getHTML(`${BASE}/categories/${cat}?page=${p}`);
    links = links.concat(extractBrickLinks(html, cat));
  }
  const unique = [...new Set(links)];
  log(`  ${cat}: ${unique.length} bricks`);
  return unique;
}

async function runPool(tasks) {
  let i = 0;
  async function worker() {
    while (i < tasks.length) {
      const { url, cat, idx } = tasks[i++];
      await saveToBrick(url, cat, idx, tasks.length);
    }
  }
  await Promise.all(Array.from({length: CONCURRENCY}, worker));
}

(async () => {
  log('=== PrintableBricks Browser Downloader ===');

  // Verify save server is up
  try {
    const s = await fetch('http://127.0.0.1:3791/status');
    if (!s.ok) throw new Error();
    log('Save server: OK');
  } catch {
    log('ERROR: save_server.js not running! Start it first.');
    return;
  }

  // Crawl all categories
  const allTasks = [];
  for (const cat of CATS) {
    const links = await getCategoryBricks(cat);
    links.forEach(url => allTasks.push({ url, cat, idx: allTasks.length + 1 }));
  }
  log(`\nTotal: ${allTasks.length} bricks. Starting downloads...\n`);

  await runPool(allTasks);

  await fetch(DONE_URL, { method: 'POST' });
  log('=== DONE ===');
})();
