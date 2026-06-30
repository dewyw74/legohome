'use strict';
const https = require('https');
const body = Buffer.from(JSON.stringify({
  query: '{ searchPrints2(query: "LEGO 3001", limit: 3, ordering: best_match) { items { id name stls { id name fileSize } } } }'
}));
const req = https.request({
  hostname: 'api.printables.com',
  path: '/graphql/',
  method: 'POST',
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
    'Content-Length': body.length,
    'User-Agent': 'Mozilla/5.0',
    'Origin': 'https://www.printables.com',
    'Referer': 'https://www.printables.com/'
  }
}, res => {
  const c = [];
  res.on('data', d => c.push(d));
  res.on('end', () => {
    const txt = Buffer.concat(c).toString('utf8');
    console.log(txt.slice(0, 800));
  });
});
req.on('error', e => console.error('ERROR:', e.message));
req.on('timeout', () => { req.destroy(new Error('timed out')); });
req.write(body);
req.end();
