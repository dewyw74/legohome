# Task 2 Brief: Build Part Library Index

## Context
Project: LEGO Set Printability Catalog  
Base dir: `E:/Claude/3.Personal Projects/6-22-26/`  
No git, no npm. Node.js built-ins only.  
Task 1 is complete — `rb_data/` exists with 4 CSVs.

## Your Job
Create `build_set_catalog.js` — the first section of this script that loads our printable parts library into a Set.

## File to Create
- `E:/Claude/3.Personal Projects/6-22-26/build_set_catalog.js`

## Exact Code to Write

```js
const fs = require('fs');
const path = require('path');

const BASE = __dirname;
const RB_DIR = path.join(BASE, 'rb_data');

// CSV parser — handles quoted fields with embedded commas
function parseCSV(text) {
  const lines = text.trim().split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/"/g, '').trim());
  return lines.slice(1).map(line => {
    const vals = [];
    let cur = '', inQ = false;
    for (const ch of line) {
      if (ch === '"') inQ = !inQ;
      else if (ch === ',' && !inQ) { vals.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    vals.push(cur.trim());
    return Object.fromEntries(headers.map((h, i) => [h, (vals[i] || '').replace(/"/g, '')]));
  });
}

// Load local library — set of part numbers we can print
function loadLibrary() {
  const rows = parseCSV(fs.readFileSync(path.join(BASE, 'parts_matched.csv'), 'utf8'));
  const parts = new Set(rows.map(r => r.part_num).filter(Boolean));
  console.log(`Library: ${parts.size} printable part numbers loaded`);
  return parts;
}

const libraryParts = loadLibrary();
```

## Steps
1. Write the exact code above to `build_set_catalog.js`
2. Run smoke check: `node -e "require('./build_set_catalog.js')" 2>&1`
   - Expected output: `Library: 787 printable part numbers loaded` (may vary slightly)
3. If count is 0 or errors occur, check that `parts_matched.csv` exists in the base dir

## Important
- `parts_matched.csv` is at `E:/Claude/3.Personal Projects/6-22-26/parts_matched.csv`
- The `parseCSV` function will be reused by Tasks 3 and 4 — do not modify it
- Do NOT run `node build_set_catalog.js` directly — the script is incomplete until Task 4 and will error

## Report File
Write results to: `E:/Claude/3.Personal Projects/6-22-26/.superpowers/sdd/task-2-report.md`

Include:
- Status: DONE / BLOCKED / NEEDS_CONTEXT
- Actual output of the smoke check command
- File size of `build_set_catalog.js`
