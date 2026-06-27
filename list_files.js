const fs = require('fs');
const path = require('path');

const LEGO_DIR = path.join(__dirname, 'lego');
const CATS = ['bricks', 'plates', 'technic', 'tiles', 'duplo'];

const all = [];
for (const cat of CATS) {
  const dir = path.join(LEGO_DIR, cat);
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.3mf'));
  for (const f of files) {
    all.push({ category: cat, filename: f, name: f.replace('.3mf', '') });
  }
}

fs.writeFileSync(path.join(__dirname, 'our_files.json'), JSON.stringify(all, null, 2));
console.log(`Total: ${all.length} files`);
for (const cat of CATS) {
  console.log(`  ${cat}: ${all.filter(x => x.category === cat).length}`);
}
