const http = require('http');
const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, 'lego');
const PORT = 3791;

const CATEGORIES = ['bricks', 'plates', 'technic', 'tiles', 'duplo'];
for (const c of CATEGORIES) fs.mkdirSync(path.join(OUT_DIR, c), { recursive: true });

let saved = 0, skipped = 0, errors = 0;

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');

  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.writeHead(200); res.end(); return;
  }

  if (req.method === 'GET' && req.url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ saved, skipped, errors, ready: true }));
    return;
  }

  if (req.method === 'POST' && req.url === '/save') {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', () => {
      try {
        const { filename, category, data, encoding } = JSON.parse(body);
        const outPath = path.join(OUT_DIR, category, filename);

        if (fs.existsSync(outPath)) {
          skipped++;
          res.writeHead(200);
          res.end(JSON.stringify({ status: 'skipped' }));
          return;
        }

        const buf = encoding === 'base64'
          ? Buffer.from(data, 'base64')
          : Buffer.from(data, 'binary');

        fs.writeFileSync(outPath, buf);
        saved++;
        const kb = Math.round(buf.length / 1024);
        console.log(`[${saved}] SAVED ${category}/${filename} (${kb}KB)`);
        res.writeHead(200);
        res.end(JSON.stringify({ status: 'ok', size: buf.length }));
      } catch (e) {
        errors++;
        console.error('Save error:', e.message);
        res.writeHead(500);
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (req.method === 'POST' && req.url === '/log') {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', () => {
      try { console.log('[BROWSER]', JSON.parse(body).msg); } catch {}
      res.writeHead(200); res.end('ok');
    });
    return;
  }

  if (req.method === 'POST' && req.url === '/done') {
    console.log(`\n=== DONE === saved:${saved} skipped:${skipped} errors:${errors}`);
    res.writeHead(200); res.end('ok');
    setTimeout(() => process.exit(0), 2000);
    return;
  }

  res.writeHead(404); res.end('not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Save server running on http://127.0.0.1:${PORT}`);
  console.log(`Output dir: ${OUT_DIR}`);
  console.log('Waiting for browser to start downloading...\n');
});
