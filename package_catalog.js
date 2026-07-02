'use strict';
const fs   = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const BASE       = __dirname;
const CATEGORIES = ['bricks', 'plates', 'technic', 'tiles', 'duplo'];
const OUT_DIR    = path.join(BASE, 'lego-catalog');
const ZIP_OUT    = path.join(BASE, 'lego-catalog.zip');

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return 0;
  fs.mkdirSync(dest, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) count += copyDir(s, d);
    else { fs.copyFileSync(s, d); count++; }
  }
  return count;
}

function main() {
  // Clean output
  if (fs.existsSync(OUT_DIR)) fs.rmSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR);

  // Copy index.html
  const indexSrc = path.join(BASE, 'catalog-ui', 'index.html');
  if (!fs.existsSync(indexSrc)) {
    console.error('ERROR: catalog-ui/index.html not found. Run: node build_catalog_ui.js first.');
    process.exit(1);
  }
  fs.copyFileSync(indexSrc, path.join(OUT_DIR, 'index.html'));
  console.log('Copied index.html');

  // Copy README.html
  const readmeSrc = path.join(BASE, 'README.html');
  if (fs.existsSync(readmeSrc)) {
    fs.copyFileSync(readmeSrc, path.join(OUT_DIR, 'README.html'));
    console.log('Copied README.html');
  }

  // Copy profiles/ (filament/ and process/ only, skip machine/)
  const profilesSrc = path.join(BASE, 'presets');
  const profilesDst = path.join(OUT_DIR, 'profiles');
  for (const sub of ['filament', 'process']) {
    const n = copyDir(path.join(profilesSrc, sub), path.join(profilesDst, sub));
    console.log(`Copied profiles/${sub}/: ${n} files`);
  }

  // Copy lego/ 3MF files
  let totalMF = 0;
  for (const cat of CATEGORIES) {
    const src = path.join(BASE, 'lego', cat);
    const dst = path.join(OUT_DIR, 'lego', cat);
    const n = copyDir(src, dst);
    totalMF += n;
    console.log(`Copied lego/${cat}/: ${n} files`);
  }
  console.log(`Total 3MF files: ${totalMF}`);

  // Zip
  console.log('Creating lego-catalog.zip...');
  const zip = new AdmZip();
  zip.addLocalFolder(OUT_DIR, 'lego-catalog');
  zip.writeZip(ZIP_OUT);
  const sizeMB = (fs.statSync(ZIP_OUT).size / 1024 / 1024).toFixed(0);
  console.log(`Done: lego-catalog.zip (${sizeMB} MB)`);
  console.log('Give lego-catalog.zip to the other user — they unzip and open lego-catalog/index.html in Chrome.');
}

main();
