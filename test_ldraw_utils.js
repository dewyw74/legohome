'use strict';
const assert = require('assert');
const path   = require('path');

const u = require('./ldraw_utils');

// parseCsv
{
  const rows = u.parseCsv(path.join(__dirname, 'parts_missing.csv'));
  assert(Array.isArray(rows) && rows.length > 0, 'parseCsv returns rows');
  assert(typeof rows[0].part_num === 'string', 'rows have part_num');
  console.log(`parseCsv: OK (${rows.length} rows)`);
}

// parseStl + build3mfFromStl round-trip using a minimal binary STL
{
  const buf = Buffer.alloc(84 + 50);
  buf.writeUInt32LE(1, 80); // 1 triangle
  // vertex 1: (1,0,0)  vertex 2: (0,1,0)  vertex 3: (0,0,1)
  buf.writeFloatLE(1, 84+12+0);  buf.writeFloatLE(0, 84+12+4);  buf.writeFloatLE(0, 84+12+8);
  buf.writeFloatLE(0, 84+12+12); buf.writeFloatLE(1, 84+12+16); buf.writeFloatLE(0, 84+12+20);
  buf.writeFloatLE(0, 84+12+24); buf.writeFloatLE(0, 84+12+28); buf.writeFloatLE(1, 84+12+32);

  const mesh = u.parseStl(buf);
  assert(mesh && mesh.verts.length === 3 && mesh.tris.length === 1, 'parseStl: 1 tri, 3 verts');
  const out = u.build3mfFromStl('test', mesh);
  assert(Buffer.isBuffer(out) && out.length > 100, 'build3mfFromStl returns buffer');
  console.log('parseStl + build3mfFromStl: OK');
}

// build3mfFromLdraw applies 0.4 scale
{
  const verts = [[10,0,0],[0,10,0],[0,0,10]];
  const tris  = [[0,1,2]];
  const out = u.build3mfFromLdraw('test', verts, tris);
  const xml = out.toString('utf8');
  assert(xml.includes('x="4.0000"') || xml.includes('x="4"'), 'LDraw scale 0.4 applied');
  console.log('build3mfFromLdraw scale: OK');
}

// httpGet live sanity
u.httpGet('https://example.com').then(buf => {
  assert(buf.length > 100, 'httpGet returns content');
  console.log('httpGet: OK');
  console.log('\nAll tests passed.');
}).catch(e => { console.error('httpGet FAIL:', e.message); process.exit(1); });
