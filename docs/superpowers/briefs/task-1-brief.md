# Task 1 Brief: Quantity-Weighted Scoring

**File to modify:** `build_set_catalog.js` (in the project root)
**Working directory:** `E:\Claude\3.Personal Projects\6-22-26`

**Context:** This is a LEGO 3D-print catalog project. `build_set_catalog.js` scores 8440 LEGO sets by how many of their parts can be 3D printed. Currently the score is unique-part-count based. This task switches it to quantity-weighted (actual piece counts).

---

## Step 1: Update `scoreSets()` — classification block

In `build_set_catalog.js`, find this exact block (around line 95):

```js
    const have = [], need = [];
    for (const [p, { qty, colors }] of Object.entries(partData)) {
      const noprint = p.replace(/pr\d+.*$/i, '');
      const noassy  = p.replace(/(?:[a-z]*)c\d+$/i, '');
      const nopat   = p.replace(/pat\d+$/i, '');
      if (library.has(p) || library.has(noprint) || library.has(noassy) || library.has(nopat)) {
        have.push([p, qty, colors.size]);
      } else {
        need.push(p);
      }
    }
    const total = Object.keys(partData).length;
    const pct = total > 0 ? Math.round(have.length / total * 100) : 0;
```

Replace with:

```js
    const have = [], need = [];
    let totalQty = 0, printableQty = 0;
    for (const [p, { qty, colors }] of Object.entries(partData)) {
      const noprint = p.replace(/pr\d+.*$/i, '');
      const noassy  = p.replace(/(?:[a-z]*)c\d+$/i, '');
      const nopat   = p.replace(/pat\d+$/i, '');
      totalQty += qty;
      if (library.has(p) || library.has(noprint) || library.has(noassy) || library.has(nopat)) {
        printableQty += qty;
        have.push([p, qty, colors.size]);
      } else {
        need.push(p);
      }
    }
    const total = Object.keys(partData).length;
    const pct = totalQty > 0 ? Math.round(printableQty / totalQty * 100) : 0;
```

## Step 2: Add fields to `scored.push({...})`

In the same `scoreSets()` function, find:
```js
      setNum: s.set_num, legoNum, name: s.name, theme: themes[s.theme_id] || 'Unknown',
      year: parseInt(s.year), totalParts: total, printableParts: have.length, pct,
```

Replace with:
```js
      setNum: s.set_num, legoNum, name: s.name, theme: themes[s.theme_id] || 'Unknown',
      year: parseInt(s.year), totalParts: total, printableParts: have.length,
      totalQty, printableQty, pct,
```

## Step 3: Add `q`/`rq` to DATA serialization

Search for `p: s.totalParts, r: s.printableParts, c: s.pct` (~line 158). Find:
```js
    p: s.totalParts, r: s.printableParts, c: s.pct, img: s.img
```

Replace with:
```js
    p: s.totalParts, r: s.printableParts, q: s.totalQty, rq: s.printableQty, c: s.pct, img: s.img
```

## Step 4: Rebuild and verify

```bash
node build_set_catalog.js
```

The avg % in the final log line will differ from 33% (the old unique-count average). The top 3 sets logged will show changed scores. Confirm the build completes without errors.

## Step 5: Commit

```bash
git add build_set_catalog.js
git commit -m "feat: quantity-weighted printability scoring (pieces, not unique parts)"
```

---

## Report contract

Write your report to: `E:\Claude\3.Personal Projects\6-22-26\docs\superpowers\briefs\task-1-report.md`

Report must include:
- STATUS: DONE / BLOCKED / NEEDS_CONTEXT
- Commit hash
- Avg % before (33%) and after (actual new value from build output)
- Any concerns
