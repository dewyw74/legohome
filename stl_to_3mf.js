const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// --- CRC32 ---
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) c = (c & 1) ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  crcTable[i] = c;
}
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// --- ZIP builder ---
function makeZip(entries) {
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [], centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nb = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30 + nb.length);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8); lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28); nb.copy(lh, 30);
    parts.push(lh, data);
    const cd = Buffer.alloc(46 + nb.length);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8); cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(dosTime, 12); cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nb.length, 28); cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34); cd.writeUInt16LE(0, 36); cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42); nb.copy(cd, 46);
    centrals.push(cd);
    offset += lh.length + data.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...parts, cdBuf, eocd]);
}

// --- STL parsers ---
function readBinaryStl(buf) {
  if (buf.length < 84) return null;
  const count = buf.readUInt32LE(80);
  if (buf.length < 84 + count * 50) return null;
  const verts = [], tris = [];
  for (let i = 0; i < count; i++) {
    const b = 84 + i * 50 + 12;
    const vi = verts.length;
    let ok = true;
    const tri = [];
    for (let j = 0; j < 3; j++) {
      const o = b + j * 12;
      const x = buf.readFloatLE(o), y = buf.readFloatLE(o + 4), z = buf.readFloatLE(o + 8);
      if (!isFinite(x) || !isFinite(y) || !isFinite(z)) { ok = false; break; }
      tri.push([x, y, z]);
    }
    if (!ok) continue;
    verts.push(...tri);
    tris.push([vi, vi + 1, vi + 2]);
  }
  return { verts, tris };
}

function readAsciiStl(text) {
  const verts = [], tris = [];
  const re = /vertex\s+([\d.eE+\-]+)\s+([\d.eE+\-]+)\s+([\d.eE+\-]+)/g;
  let m, fv = [];
  while ((m = re.exec(text)) !== null) {
    const x = parseFloat(m[1]), y = parseFloat(m[2]), z = parseFloat(m[3]);
    if (!isFinite(x) || !isFinite(y) || !isFinite(z)) continue;
    fv.push([x, y, z]);
    if (fv.length === 3) {
      const i = verts.length;
      verts.push(...fv);
      tris.push([i, i + 1, i + 2]);
      fv = [];
    }
  }
  return { verts, tris };
}

function parseStl(buf) {
  const head = buf.toString('ascii', 0, 80);
  if (head.trimStart().toLowerCase().startsWith('solid') && buf.toString('utf8').includes('\nvertex'))
    return readAsciiStl(buf.toString('utf8'));
  return readBinaryStl(buf);
}

// --- Extract file from ZIP by name matcher ---
function extractFromZip(buf, match) {
  let o = 0;
  while (o < buf.length - 30) {
    if (buf.readUInt32LE(o) !== 0x04034b50) break;
    const method = buf.readUInt16LE(o + 8);
    const csize  = buf.readUInt32LE(o + 18);
    const nlen   = buf.readUInt16LE(o + 26);
    const xlen   = buf.readUInt16LE(o + 28);
    const fname  = buf.toString('utf8', o + 30, o + 30 + nlen);
    const dstart = o + 30 + nlen + xlen;
    const data   = buf.slice(dstart, dstart + csize);
    if (typeof match === 'function' ? match(fname) : fname === match)
      return method === 0 ? data : zlib.inflateRawSync(data);
    o = dstart + csize;
  }
  return null;
}

// --- Build 3MF ---
function xmlEscape(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function build3mf(name, { verts, tris }) {
  const vertsXml = verts.map(([x, y, z]) =>
    `        <vertex x="${x}" y="${y}" z="${z}"/>`).join('\n');
  const trisXml = tris.map(([a, b, c]) =>
    `        <triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('\n');

  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Application">FlashPrint5</metadata>
  <metadata name="BambuStudio:Version">01.07.08.00</metadata>
  <metadata name="Title">${xmlEscape(name)}</metadata>
  <resources>
    <object id="1" name="${xmlEscape(name)}" type="model">
      <mesh>
        <vertices>
${vertsXml}
        </vertices>
        <triangles>
${trisXml}
        </triangles>
      </mesh>
    </object>
  </resources>
  <build>
    <item objectid="1"/>
  </build>
</model>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

  return makeZip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes) },
    { name: '_rels/.rels',         data: Buffer.from(rels) },
    { name: '3D/3dmodel.model',    data: Buffer.from(model) },
  ]);
}

// --- Main ---
const LEGO_DIR = path.join(__dirname, 'lego');
const CATS = ['bricks', 'plates', 'technic', 'tiles', 'duplo'];
let done = 0, skipped = 0, errors = 0;

for (const cat of CATS) {
  const dir = path.join(LEGO_DIR, cat);
  const files = fs.readdirSync(dir).filter(f => f.match(/\.(stl|3mf)$/i));
  console.log(`\n${cat}: ${files.length} files`);

  for (const file of files) {
    const inPath  = path.join(dir, file);
    const base    = file.replace(/\.(stl|3mf)$/i, '');
    const outPath = path.join(dir, base + '.3mf');

    try {
      const buf = fs.readFileSync(inPath);
      let stlBuf = buf;

      if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
        // It's a ZIP — could be old download (zip+stl) or previously converted 3MF
        const nlen = buf.readUInt16LE(26);
        const firstName = buf.toString('utf8', 30, 30 + nlen);
        const isProper3mf = firstName.includes('Content_Types');

        if (isProper3mf) {
          // Previously converted — extract the 3dmodel.model XML
          const modelXml = extractFromZip(buf, '3D/3dmodel.model');
          if (!modelXml) { console.log(`  BAD 3MF: ${file}`); errors++; continue; }
          // Check if already has our version tag
          if (modelXml.toString('utf8').includes('BambuStudio:Version')) { skipped++; continue; }
          // Re-parse geometry from XML vertex data
          stlBuf = null; // signal: use modelXml path below
          // Extract verts/tris from model XML via regex
          const xml = modelXml.toString('utf8');
          const verts = [...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)]
            .map(m => [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])]);
          const tris = [...xml.matchAll(/<triangle v1="([^"]+)" v2="([^"]+)" v3="([^"]+)"\/>/g)]
            .map(m => [parseInt(m[1]), parseInt(m[2]), parseInt(m[3])]);
          if (!tris.length) { console.log(`  EMPTY: ${file}`); errors++; continue; }
          const threemf = build3mf(base, { verts, tris });
          fs.writeFileSync(outPath, threemf);
          done++;
          process.stdout.write(`  [${done}] ${base}.3mf (repacked ${tris.length} tris)\r`);
          continue;
        }

        // Old zip-with-stl format
        stlBuf = extractFromZip(buf, f => f.toLowerCase().endsWith('.stl'));
        if (!stlBuf) { console.log(`  NO STL: ${file}`); errors++; continue; }
      }

      const mesh = parseStl(stlBuf);
      if (!mesh || mesh.tris.length === 0) { console.log(`  EMPTY MESH: ${file}`); errors++; continue; }

      const threemf = build3mf(base, mesh);
      fs.writeFileSync(outPath, threemf);
      if (inPath !== outPath) fs.unlinkSync(inPath);
      done++;
      process.stdout.write(`  [${done}] ${base}.3mf (${mesh.tris.length} tris)\r`);
    } catch (e) {
      console.log(`  ERR ${file}: ${e.message.slice(0, 80)}`);
      errors++;
    }
  }
}

console.log(`\n\n=== Done: ${done} converted, ${skipped} skipped, ${errors} errors ===`);
