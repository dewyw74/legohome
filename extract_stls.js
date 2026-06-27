const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const LEGO_DIR = path.join(__dirname, 'lego');
const CATS = ['bricks', 'plates', 'technic', 'tiles', 'duplo'];

function extractStlFromZip(zipBuffer) {
  let offset = 0;
  while (offset < zipBuffer.length - 30) {
    if (zipBuffer.readUInt32LE(offset) !== 0x04034b50) break;
    const compression  = zipBuffer.readUInt16LE(offset + 8);
    const compSize     = zipBuffer.readUInt32LE(offset + 18);
    const fileNameLen  = zipBuffer.readUInt16LE(offset + 26);
    const extraLen     = zipBuffer.readUInt16LE(offset + 28);
    const fileName     = zipBuffer.toString('utf8', offset + 30, offset + 30 + fileNameLen);
    const dataStart    = offset + 30 + fileNameLen + extraLen;
    const compressed   = zipBuffer.slice(dataStart, dataStart + compSize);

    if (fileName.toLowerCase().endsWith('.stl')) {
      if (compression === 0) return compressed;          // stored
      if (compression === 8) return zlib.inflateRawSync(compressed); // deflate
    }
    offset = dataStart + compSize;
  }
  return null;
}

let extracted = 0, skipped = 0, errors = 0;

for (const cat of CATS) {
  const catDir = path.join(LEGO_DIR, cat);
  const files = fs.readdirSync(catDir).filter(f => f.endsWith('.3mf'));
  console.log(`\n${cat}: ${files.length} files`);

  for (const file of files) {
    const zipPath = path.join(catDir, file);
    const stlPath = path.join(catDir, file.replace('.3mf', '.stl'));

    if (fs.existsSync(stlPath)) { skipped++; continue; }

    try {
      const buf = fs.readFileSync(zipPath);
      const stlData = extractStlFromZip(buf);
      if (!stlData || stlData.length < 100) {
        console.log(`  NO STL: ${file}`);
        errors++;
        continue;
      }
      fs.writeFileSync(stlPath, stlData);
      fs.unlinkSync(zipPath);
      extracted++;
      process.stdout.write(`  [${extracted}] ${path.basename(stlPath)} (${Math.round(stlData.length/1024)}KB)\r`);
    } catch (e) {
      console.log(`  ERR ${file}: ${e.message.slice(0, 80)}`);
      errors++;
    }
  }
}

console.log(`\n\n=== Done: ${extracted} extracted, ${skipped} skipped, ${errors} errors ===`);
