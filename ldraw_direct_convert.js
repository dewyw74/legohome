'use strict';
// Converts specific LDraw parts by part number directly from ldraw_complete.zip

const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');

const BASE     = __dirname;
const ZIP_PATH = path.join(BASE, 'ldraw_complete.zip');
const OUT_DIR  = path.join(BASE, 'lego', 'ldraw');
const SCALE    = 0.4;

// Parts confirmed in LDraw index and not yet converted
// Includes base parts for assembly items (c01/bc01/pat0001 variants)
const PARTS = [
  // Base for FLAT TILE 1X1, NO. ### series (DOTS)
  { part_num: '3070b', name: 'Tile 1 x 1 without Stud' },
  // Assembly base parts
  { part_num: '10247', name: 'Plate Special 2 x 2 with 1 Pin Hole' },
  { part_num: '26603', name: 'Tile 2 x 3' },
  { part_num: '3068b', name: 'Tile 2 x 2' },
  { part_num: '40344', name: 'Technic Brick 4 x 6 with 2 x 4 Opening' },
  { part_num: '72046', name: 'Tile Round 1 x 1' },
  { part_num: '72078', name: 'Tile Special 1 x 1 Diamond' },
  { part_num: '109373', name: 'Plate Special 2 x 2 with Rubber Foot' },
  { part_num: '11002',  name: 'Plate Special 2 x 2 with Wheels Holder Wide [Reinforced]' },
  { part_num: '11609',  name: 'Tile Special Star with Stud Holder Pin Hole' },
  { part_num: '24445',  name: 'Tile Special 1 x 2 with Minifig Neck Pin' },
  { part_num: '2539',   name: 'Plate Special 6 x 6 Octagonal with Square Hole' },
  { part_num: '2621',   name: 'Wedge Plate 9 x 10 Boat Bow' },
  { part_num: '2625',   name: 'Wedge Plate 7 x 6 Boat Bow without Stud Notches' },
  { part_num: '2654',   name: 'Plate Round 2 x 2 with Rounded Bottom' },
  { part_num: '27167',  name: 'Plate Special 2 x 2 Studs and Handle Closed Ends' },
  { part_num: '27259',  name: 'Plate Special 1 x 2 with Large Axe Head' },
  { part_num: '27261',  name: 'Plate Special 2 x 3 with Rocks' },
  { part_num: '27263',  name: 'Tile Special 2 x 2 Corner with Cut Corner Facet' },
  { part_num: '27507',  name: 'Tile 4 x 4 Curved Macaroni' },
  { part_num: '27925',  name: 'Tile 2 x 2 Curved Macaroni' },
  { part_num: '3160',   name: 'Tile 6 x 6 x 2/3 Angled Textured Surface Ice' },
  { part_num: '39611',  name: 'Plate Special 5-Point Star 4 x 4 2/3 with One Stud' },
  { part_num: '39613',  name: 'Plate Angled 3 x 3 with Heart Shape' },
  { part_num: '39739',  name: 'Tile 1 x 1 Heart' },
  { part_num: '39767',  name: 'Plate Special 2 x 2 with Wheels Holder Wide [Reinforced]' },
  { part_num: '4092',   name: 'Tile Special 6 x 4 with Beveled Edges and 7mm Pin' },
  { part_num: '42608',  name: 'Plate Special 2 x 4 Thin 4 Holes Struts and 2 Pins' },
  { part_num: '4623',   name: 'Plate Special 1 x 2 with Bar Up Horizontal Arm 6mm' },
  { part_num: '46342',  name: 'Plate Angled 6 x 6 Heart Shape' },
  { part_num: '47405',  name: 'Wedge Plate 8 x 12 Boat Bow' },
  { part_num: '47720',  name: 'Plate Special 2 x 2 with Wheels Holder Wide Technic' },
  { part_num: '4974',   name: 'Tile 8 x 16 with Smooth Surface' },
  { part_num: '50303',  name: 'Wedge Plate 7 x 6 Boat Bow with Stud Notches' },
  { part_num: '64566',  name: 'Technic Plate Rotor 6 Blade with Clip Ends Connected' },
  { part_num: '65486',  name: 'Plate Angled 9 x 9 Heart Shape' },
  { part_num: '69984',  name: 'Technic Plate Rotor 6 Blade with Clip Ends Connected' },
  { part_num: '737',    name: 'Plate Special 2 x 4 with Train Coupler Closed' },
  { part_num: '753',    name: 'Plate Special 2 x 4 with Train Coupler Open' },
  { part_num: '7836',   name: 'Tile 2 x 2 Curved Macaroni Center Anti-Stud' },
  { part_num: '79393',  name: 'Tile 3 x 3 Curved Macaroni' },
  { part_num: '88072',  name: 'Plate Special 1 x 2 with Bar Up Horizontal Arm 5mm' },
];

// ── ZIP Index ─────────────────────────────────────────────────────────────────

function buildZipIndex(zipPath) {
  const stat = fs.statSync(zipPath);
  const fd   = fs.openSync(zipPath, 'r');
  const tailSize = Math.min(65576, stat.size);
  const tail = Buffer.alloc(tailSize);
  fs.readSync(fd, tail, 0, tailSize, stat.size - tailSize);
  let eocdPos = -1;
  for (let i = tailSize - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) { eocdPos = i; break; }
  }
  if (eocdPos === -1) throw new Error('No EOCD');
  let cdOffset = tail.readUInt32LE(eocdPos + 16);
  let cdSize   = tail.readUInt32LE(eocdPos + 12);
  if (cdOffset === 0xFFFFFFFF || cdSize === 0xFFFFFFFF) {
    const z64Loc = eocdPos - 20;
    if (z64Loc >= 0 && tail.readUInt32LE(z64Loc) === 0x07064b50) {
      const z64Off = Number(tail.readBigUInt64LE(z64Loc + 8));
      const z64 = Buffer.alloc(56);
      fs.readSync(fd, z64, 0, 56, z64Off);
      cdSize   = Number(z64.readBigUInt64LE(40));
      cdOffset = Number(z64.readBigUInt64LE(48));
    }
  }
  const cd = Buffer.alloc(cdSize);
  fs.readSync(fd, cd, 0, cdSize, cdOffset);
  const index = new Map();
  let pos = 0;
  while (pos + 46 <= cd.length) {
    if (cd.readUInt32LE(pos) !== 0x02014b50) break;
    const method = cd.readUInt16LE(pos + 10), compSize = cd.readUInt32LE(pos + 20);
    const fnLen = cd.readUInt16LE(pos + 28), extraLen = cd.readUInt16LE(pos + 30);
    const commentLen = cd.readUInt16LE(pos + 32), localOff = cd.readUInt32LE(pos + 42);
    const name = cd.slice(pos+46, pos+46+fnLen).toString('ascii').toLowerCase().replace(/\\/g,'/');
    index.set(name, { localOff, compSize, method });
    pos += 46 + fnLen + extraLen + commentLen;
  }
  return { fd, index };
}

function extractEntry(fd, { localOff, compSize, method }) {
  const lh = Buffer.alloc(30);
  fs.readSync(fd, lh, 0, 30, localOff);
  if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('Bad local header');
  const fnLen = lh.readUInt16LE(26), extraLen = lh.readUInt16LE(28);
  const data = Buffer.alloc(compSize);
  fs.readSync(fd, data, 0, compSize, localOff + 30 + fnLen + extraLen);
  if (method === 0) return data;
  if (method === 8) return zlib.inflateRawSync(data);
  throw new Error(`Unsupported compression ${method}`);
}

function lookupDat(ref, zip) {
  const r = ref.toLowerCase().replace(/\\/g,'/'), base = r.split('/').pop();
  const hasDir = r.includes('/');
  const cands = hasDir
    ? [`ldraw/parts/${r}`,`ldraw/p/${r}`,`parts/${r}`,`p/${r}`]
    : [`ldraw/parts/${base}`,`ldraw/p/${base}`,`parts/${base}`,`p/${base}`,`ldraw/p/48/${base}`,`p/48/${base}`];
  for (const c of cands) if (zip.index.has(c)) return zip.index.get(c);
  return null;
}

// ── Geometry ──────────────────────────────────────────────────────────────────

const IDENTITY = { r:[1,0,0,0,1,0,0,0,1], t:[0,0,0] };

function composeXform(P,C) {
  const R=new Array(9);
  for(let r=0;r<3;r++) for(let c=0;c<3;c++){let s=0;for(let k=0;k<3;k++)s+=P.r[r*3+k]*C.r[k*3+c];R[r*3+c]=s;}
  return{r:R,t:[P.r[0]*C.t[0]+P.r[1]*C.t[1]+P.r[2]*C.t[2]+P.t[0],P.r[3]*C.t[0]+P.r[4]*C.t[1]+P.r[5]*C.t[2]+P.t[1],P.r[6]*C.t[0]+P.r[7]*C.t[1]+P.r[8]*C.t[2]+P.t[2]]};
}
function applyXform({r,t},x,y,z){return[r[0]*x+r[1]*y+r[2]*z+t[0],r[3]*x+r[4]*y+r[5]*z+t[1],r[6]*x+r[7]*y+r[8]*z+t[2]];}

function parseDat(content,xf,verts,tris,zip,depth){
  if(depth>30)return;
  for(const raw of content.split('\n')){
    const line=raw.trim(); if(!line)continue;
    const tok=line.split(/\s+/),type=tok[0];
    if(type==='0')continue;
    if(type==='1'){
      if(tok.length<15)continue;
      const tx=parseFloat(tok[2]),ty=parseFloat(tok[3]),tz=parseFloat(tok[4]);
      const a=parseFloat(tok[5]),b=parseFloat(tok[6]),c=parseFloat(tok[7]);
      const d=parseFloat(tok[8]),e=parseFloat(tok[9]),f=parseFloat(tok[10]);
      const g=parseFloat(tok[11]),h=parseFloat(tok[12]),i=parseFloat(tok[13]);
      if(!isFinite(tx+ty+tz+a+b+c+d+e+f+g+h+i))continue;
      const combined=composeXform(xf,{r:[a,b,c,d,e,f,g,h,i],t:[tx,ty,tz]});
      const entry=lookupDat(tok.slice(14).join(' '),zip);
      if(!entry)continue;
      try{parseDat(extractEntry(zip.fd,entry).toString('latin1'),combined,verts,tris,zip,depth+1);}catch(_){}
    } else if(type==='3'){
      if(tok.length<11)continue;
      const co=tok.slice(2,11).map(parseFloat);
      if(co.some(v=>!isFinite(v)))continue;
      const b=verts.length;
      verts.push(applyXform(xf,co[0],co[1],co[2]),applyXform(xf,co[3],co[4],co[5]),applyXform(xf,co[6],co[7],co[8]));
      tris.push([b,b+1,b+2]);
    } else if(type==='4'){
      if(tok.length<14)continue;
      const co=tok.slice(2,14).map(parseFloat);
      if(co.some(v=>!isFinite(v)))continue;
      const b=verts.length;
      verts.push(applyXform(xf,co[0],co[1],co[2]),applyXform(xf,co[3],co[4],co[5]),applyXform(xf,co[6],co[7],co[8]),applyXform(xf,co[9],co[10],co[11]));
      tris.push([b,b+1,b+2],[b,b+2,b+3]);
    }
  }
}

// ── 3MF Builder ───────────────────────────────────────────────────────────────

const crcTable=new Uint32Array(256);
for(let i=0;i<256;i++){let c=i;for(let j=0;j<8;j++)c=(c&1)?0xEDB88320^(c>>>1):c>>>1;crcTable[i]=c;}
function crc32(buf){let c=0xFFFFFFFF;for(const b of buf)c=crcTable[(c^b)&0xFF]^(c>>>8);return(c^0xFFFFFFFF)>>>0;}
function makeZip(entries){
  const now=new Date(),dt=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1),dd=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
  const parts=[],centrals=[];let offset=0;
  for(const{name,data}of entries){
    const nb=Buffer.from(name,'utf8'),crc=crc32(data);
    const lh=Buffer.alloc(30+nb.length);
    lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0,6);lh.writeUInt16LE(0,8);lh.writeUInt16LE(dt,10);lh.writeUInt16LE(dd,12);
    lh.writeUInt32LE(crc,14);lh.writeUInt32LE(data.length,18);lh.writeUInt32LE(data.length,22);lh.writeUInt16LE(nb.length,26);lh.writeUInt16LE(0,28);nb.copy(lh,30);
    parts.push(lh,data);
    const cd=Buffer.alloc(46+nb.length);
    cd.writeUInt32LE(0x02014b50,0);cd.writeUInt16LE(20,4);cd.writeUInt16LE(20,6);cd.writeUInt16LE(0,8);cd.writeUInt16LE(0,10);cd.writeUInt16LE(dt,12);cd.writeUInt16LE(dd,14);
    cd.writeUInt32LE(crc,16);cd.writeUInt32LE(data.length,20);cd.writeUInt32LE(data.length,24);cd.writeUInt16LE(nb.length,28);cd.writeUInt16LE(0,30);cd.writeUInt16LE(0,32);cd.writeUInt16LE(0,34);cd.writeUInt16LE(0,36);cd.writeUInt32LE(0,38);
    cd.writeUInt32LE(offset,42);nb.copy(cd,46);
    centrals.push(cd);offset+=lh.length+data.length;
  }
  const cdBuf=Buffer.concat(centrals),eocd=Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(0,4);eocd.writeUInt16LE(0,6);eocd.writeUInt16LE(entries.length,8);eocd.writeUInt16LE(entries.length,10);
  eocd.writeUInt32LE(cdBuf.length,12);eocd.writeUInt32LE(offset,16);eocd.writeUInt16LE(0,20);
  return Buffer.concat([...parts,cdBuf,eocd]);
}
function xmlEsc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function build3mf(name,verts,tris){
  const vs=verts.map(([x,y,z])=>`        <vertex x="${(x*SCALE).toFixed(4)}" y="${(y*SCALE).toFixed(4)}" z="${(z*SCALE).toFixed(4)}"/>`).join('\n');
  const ts=tris.map(([a,b,c])=>`        <triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('\n');
  const model=`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n  <metadata name="Title">${xmlEsc(name)}</metadata>\n  <resources>\n    <object id="1" name="${xmlEsc(name)}" type="model">\n      <mesh>\n        <vertices>\n${vs}\n        </vertices>\n        <triangles>\n${ts}\n        </triangles>\n      </mesh>\n    </object>\n  </resources>\n  <build><item objectid="1"/></build>\n</model>`;
  const ct=`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
  const rels=`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
  return makeZip([{name:'[Content_Types].xml',data:Buffer.from(ct)},{name:'_rels/.rels',data:Buffer.from(rels)},{name:'3D/3dmodel.model',data:Buffer.from(model)}]);
}

// ── Main ──────────────────────────────────────────────────────────────────────

function main(){
  const done = new Set(fs.readdirSync(OUT_DIR).map(f=>f.replace('.3mf','').toLowerCase()));
  const toConvert = PARTS.filter(p => !done.has(p.part_num.toLowerCase()));
  console.log(`Parts to convert: ${toConvert.length} (${PARTS.length - toConvert.length} already done)`);

  if (toConvert.length === 0) { console.log('All done!'); return; }

  console.log('Building ZIP index...');
  const zip = buildZipIndex(ZIP_PATH);

  let converted = 0, empty = 0, errors = 0;
  for (const p of toConvert) {
    const outPath = path.join(OUT_DIR, `${p.part_num}.3mf`);
    try {
      const entry = lookupDat(`${p.part_num}.dat`, zip);
      if (!entry) { errors++; console.log(`  MISSING in ZIP: ${p.part_num}`); continue; }
      const content = extractEntry(zip.fd, entry).toString('latin1');
      const verts = [], tris = [];
      parseDat(content, IDENTITY, verts, tris, zip, 0);
      if (tris.length === 0) { empty++; console.log(`  EMPTY geometry: ${p.part_num}`); continue; }
      fs.writeFileSync(outPath, build3mf(p.name, verts, tris));
      converted++;
      console.log(`  OK ${p.part_num} (${tris.length} tris)`);
    } catch(e) {
      errors++;
      console.log(`  ERR ${p.part_num}: ${e.message.slice(0,60)}`);
    }
  }

  fs.closeSync(zip.fd);
  console.log(`\nDone: ${converted} converted | ${empty} empty | ${errors} errors`);
}

main();
