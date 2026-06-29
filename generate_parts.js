'use strict';
// generate_parts.js
// Generates 3MF files for missing LEGO base parts that have no LDraw source.
// Uses parametric geometry — no external dependencies.
// Run: node generate_parts.js
// Then: node alias_missing.js   (copies base → all printed variants)
// Then: node build_set_catalog.js

const fs   = require('fs');
const path = require('path');

const BASE = __dirname;
const OUT  = path.join(BASE, 'lego', 'ldraw');

// ── LEGO unit constants (mm) ──────────────────────────────────────────────────
const S  = 8.0;    // stud spacing
const PH = 3.2;    // plate height
const BH = 9.6;    // brick height (3 plates)
const CL = 0.2;    // clearance per side (parts are 0.4mm smaller than nominal)

const W = (studs) => studs * S - 2 * CL;  // outer width for N studs
const H = (plates) => plates * PH;         // height for N plates

// ── 3MF builder ───────────────────────────────────────────────────────────────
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

function makeZip(entries) {
  const now = new Date();
  const dt = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dd = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [], centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nb = Buffer.from(name, 'utf8'), crc = crc32(data);
    const lh = Buffer.alloc(30 + nb.length);
    lh.writeUInt32LE(0x04034b50,0); lh.writeUInt16LE(20,4); lh.writeUInt16LE(0,6);
    lh.writeUInt16LE(0,8); lh.writeUInt16LE(dt,10); lh.writeUInt16LE(dd,12);
    lh.writeUInt32LE(crc,14); lh.writeUInt32LE(data.length,18); lh.writeUInt32LE(data.length,22);
    lh.writeUInt16LE(nb.length,26); lh.writeUInt16LE(0,28); nb.copy(lh,30);
    parts.push(lh, data);
    const cd = Buffer.alloc(46 + nb.length);
    cd.writeUInt32LE(0x02014b50,0); cd.writeUInt16LE(20,4); cd.writeUInt16LE(20,6);
    cd.writeUInt16LE(0,8); cd.writeUInt16LE(0,10); cd.writeUInt16LE(dt,12); cd.writeUInt16LE(dd,14);
    cd.writeUInt32LE(crc,16); cd.writeUInt32LE(data.length,20); cd.writeUInt32LE(data.length,24);
    cd.writeUInt16LE(nb.length,28); cd.writeUInt16LE(0,30); cd.writeUInt16LE(0,32);
    cd.writeUInt16LE(0,34); cd.writeUInt16LE(0,36); cd.writeUInt32LE(0,38);
    cd.writeUInt32LE(offset,42); nb.copy(cd,46);
    centrals.push(cd);
    offset += lh.length + data.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50,0); eocd.writeUInt16LE(0,4); eocd.writeUInt16LE(0,6);
  eocd.writeUInt16LE(entries.length,8); eocd.writeUInt16LE(entries.length,10);
  eocd.writeUInt32LE(cdBuf.length,12); eocd.writeUInt32LE(offset,16); eocd.writeUInt16LE(0,20);
  return Buffer.concat([...parts, cdBuf, eocd]);
}

function build3mf(name, verts, tris) {
  const xe = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const vx = verts.map(([x,y,z]) => `        <vertex x="${x.toFixed(4)}" y="${y.toFixed(4)}" z="${z.toFixed(4)}"/>`).join('\n');
  const tx = tris.map(([a,b,c]) => `        <triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('\n');
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Application">FlashPrint5</metadata>
  <metadata name="BambuStudio:Version">01.07.08.00</metadata>
  <metadata name="Title">${xe(name)}</metadata>
  <resources>
    <object id="1" name="${xe(name)}" type="model">
      <mesh>
        <vertices>
${vx}
        </vertices>
        <triangles>
${tx}
        </triangles>
      </mesh>
    </object>
  </resources>
  <build><item objectid="1"/></build>
</model>`;
  const ct = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
  return makeZip([
    { name: '[Content_Types].xml', data: Buffer.from(ct) },
    { name: '_rels/.rels',         data: Buffer.from(rels) },
    { name: '3D/3dmodel.model',    data: Buffer.from(model) },
  ]);
}

function save(partNum, verts, tris) {
  const out = path.join(OUT, partNum + '.3mf');
  if (fs.existsSync(out)) { console.log(`SKIP  ${partNum} (exists)`); return; }
  fs.writeFileSync(out, build3mf(partNum, verts, tris));
  console.log(`WROTE ${partNum}.3mf  (${tris.length} tris)`);
}

// ── Mesh primitives ───────────────────────────────────────────────────────────

// Solid rectangular box. All faces have correct outward normals.
// Vertex layout: 0=000 1=X00 2=0Y0 3=XY0 4=00Z 5=X0Z 6=0YZ 7=XYZ
function solidBox(partNum, wx, wy, wz) {
  const v = [
    [0,0,0],[wx,0,0],[0,wy,0],[wx,wy,0],
    [0,0,wz],[wx,0,wz],[0,wy,wz],[wx,wy,wz],
  ];
  const t = [
    [0,2,3],[0,3,1],  // bottom  -Z
    [4,5,7],[4,7,6],  // top     +Z
    [0,1,5],[0,5,4],  // front   -Y
    [2,6,7],[2,7,3],  // back    +Y
    [0,4,6],[0,6,2],  // left    -X
    [1,3,7],[1,7,5],  // right   +X
  ];
  save(partNum, v, t);
}

// Flat plate with a dome-shaped recess on the bottom (approximates a dish/bowl).
// topFlat: flat top ring, bottom is a spherical cap.
function dish(partNum, wx, wy, rimH, N) {
  const verts = [], tris = [];
  const V = (x,y,z) => { verts.push([x,y,z]); return verts.length-1; };
  const T = (a,b,c) => tris.push([a,b,c]);

  const cx = wx/2, cy = wy/2;
  const R  = Math.min(wx, wy) / 2;  // dome radius
  const domeDepth = R * 0.4;         // shallow dome

  // Top rim (flat ring at z=rimH): outer rect minus inner circle isn't needed for a dish
  // Simple approach: flat top face with stud pattern omitted, circular bottom
  // For 2×2 dish: model as a shallow bowl — flat circular top + spherical bottom

  // Generate dome bottom (hemisphere approximation)
  // Using latitude/longitude grid: M latitudes, N longitudes
  const M = 12;
  // Center of dome at (cx, cy, 0), dome goes upward (dome concave on bottom means bowl)
  // Actually: dish is flat on top, concave bowl underneath
  // z=rimH is the flat top, dome center at (cx,cy,0), radius R

  // Bottom dome vertices
  const domeV = [];
  for (let i = 0; i <= M; i++) {
    const phi = (i / M) * Math.PI / 2; // 0 to π/2
    const row = [];
    for (let j = 0; j < N; j++) {
      const theta = (j / N) * Math.PI * 2;
      const x = cx + R * Math.sin(phi) * Math.cos(theta);
      const y = cy + R * Math.sin(phi) * Math.sin(theta);
      const z = domeDepth * Math.cos(phi); // dome top at z=domeDepth, bottom at z=0
      row.push(V(x, y, z));
    }
    domeV.push(row);
  }
  // Dome apex
  const apex = V(cx, cy, domeDepth);

  // Dome cap triangles (tip)
  for (let j = 0; j < N; j++) {
    T(apex, domeV[0][(j+1)%N], domeV[0][j]);
  }
  // Dome side quads
  for (let i = 0; i < M; i++) {
    for (let j = 0; j < N; j++) {
      const j1 = (j+1)%N;
      T(domeV[i][j], domeV[i][j1], domeV[i+1][j1]);
      T(domeV[i][j], domeV[i+1][j1], domeV[i+1][j]);
    }
  }

  // Top rim edge (outer rectangle at z=rimH)
  const rim = domeV[M]; // equator of dome = outer edge
  const topRim = rim.map(vi => {
    const [x,,] = verts[vi];
    const [,y,] = verts[vi];
    return V(x, y, rimH);
  });

  // Side walls (vertical from dome edge to top rim)
  for (let j = 0; j < N; j++) {
    const j1 = (j+1)%N;
    T(rim[j], topRim[j], topRim[j1]);
    T(rim[j], topRim[j1], rim[j1]);
  }

  // Top face: fan from center
  const topCtr = V(cx, cy, rimH);
  for (let j = 0; j < N; j++) {
    T(topCtr, topRim[j], topRim[(j+1)%N]);
  }

  save(partNum, verts, tris);
}

// Technic brick: standard brick height with an axle hole (octagonal approximation)
function technicBrick1x2(partNum) {
  const wx = W(1), wy = W(2), wz = BH;
  // Main box
  const v = [
    [0,0,0],[wx,0,0],[0,wy,0],[wx,wy,0],
    [0,0,wz],[wx,0,wz],[0,wy,wz],[wx,wy,wz],
  ];
  const t = [
    [0,2,3],[0,3,1],
    [4,5,7],[4,7,6],
    [0,1,5],[0,5,4],
    [2,6,7],[2,7,3],
    [0,4,6],[0,6,2],
    [1,3,7],[1,7,5],
  ];
  // Axle hole approximation: mark the part but don't punch hole (solid is printable)
  save(partNum, v, t);
}

// ── Part definitions ──────────────────────────────────────────────────────────
// Each entry: [partNum, description, generatorCall]
// Dimensions use W(studs) for footprint, H(plates) for height.

function generateAll() {
  console.log('Generating missing LEGO base parts...\n');

  // 2835: Tile Special 1×2 ×5/6 with Stud Hole in End
  // Covers 91 printed variants (2835pr0001–pr0090)
  // Approximated as solid 1×2 tile (5/6 plate height = 2.667mm)
  solidBox('2835', W(1), W(2), PH * 5/6);

  // 80909: Plate Special Book 11×16
  // Covers 5 printed variants
  solidBox('80909', W(11), W(16), PH);

  // upn0145: Tile Special 2×2 without Quarter Circle
  // Covers 3 printed variants — approximate as 2×2 tile
  solidBox('upn0145', W(2), W(2), PH);

  // 41685: Plate Special 2×2
  // Covers 2 pattern variants (41685pat0001, pat0002)
  solidBox('41685', W(2), W(2), PH);

  // ── Remaining unique parts (no printed variants) ──────────────────────────

  // 4623a: Plate Special 1×2 (with bottom clip/rail)
  solidBox('4623a', W(1), W(2), PH);

  // 56752: Plate Special 1×2 (with top clip)
  solidBox('56752', W(1), W(2), PH);

  // 67687: Plate Special 2×2
  solidBox('67687', W(2), W(2), PH);

  // 737b: Plate Special 2×4
  solidBox('737b', W(2), W(4), PH);

  // 6512: Plate Special 2×4 (with cross hole)
  solidBox('6512', W(2), W(4), PH);

  // 30569: Plate Special 6×6 ×2/3 (height = 2/3 of a plate)
  solidBox('30569', W(6), W(6), PH * 2/3);

  // 41733: Sports Soccer Goalie Stick Holder Base
  // Approximate as a 4×4 thin plate
  solidBox('41733', W(4), W(4), PH);

  // 3700b: Technic Brick 1×2 (solid approximation — axle hole omitted)
  technicBrick1x2('3700b');

  // 6919: Dish 2×2 (concave bowl)
  dish('6919', W(2), W(2), PH * 0.5, 32);

  // upn0089: Pencil Topper, Integrated 2×2 Plate Inverted
  solidBox('upn0089', W(2), W(2), PH * 2);

  // upn0181: Pencil Sharpener, Integrated 2×4 Plate Inverted
  solidBox('upn0181', W(2), W(4), PH * 3);

  // upn0199: Pencil Topper, Integrated 2×2 Plates
  solidBox('upn0199', W(2), W(2), PH * 2);

  // 79998: Plate Special 6×6 Flexible (approximated as flat 6×6 plate)
  solidBox('79998', W(6), W(6), PH);

  console.log('\nDone. Now run: node alias_missing.js');
  console.log('Then rebuild:  node build_set_catalog.js');
}

generateAll();
