# Task 4 Report: Print Queue Exporter

## What Was Implemented

- Created `export_print_queue.js` — CLI tool that exports per-set 3MF print queues
- Appended Tests 6-7 to `test_print_queue.js` (TDD: fail first, then pass)
- `buildPartFileMap()` — scans `lego/` subdirs, returns `Map<partNum→absPath>` (7,679 parts found)
- `parseCSV(text)` — quoted-field-aware CSV parser used for all three Rebrickable CSVs
- `exportPrintQueue(setNum, materials)` — loads RB data, matches parts, writes `<partNum>_x<qty>_<MAT>.3mf` files and `CHECKLIST.md`
- `[skip]` path: when `parseStl` returns null (source is pre-built 3MF, not STL), logs warning and adds note to CHECKLIST.md

## Test Command + Output

```
node test_print_queue.js
```

```
Test 1 passed: no settings → no metadata file
Test 2 passed: settings embedded and round-trip correctly
Test 3a passed: inspect_3mf handles geometry-only files
Test 3b passed: inspect_3mf extracts and displays metadata correctly
Test 3c passed: inspect_3mf shows usage error when no file argument
Test 3 passed: ABS/PETG/PLA profiles exist
Test 4 passed: all required keys present in all profiles
Test 5 passed: critical LEGO profile values correct
Test 6 passed: buildPartFileMap found 7679 parts
Test 7 passed: parseCSV handles quoted fields
All tests passed!
```

10/10 tests pass.

## Smoke Test

```
node --max-old-space-size=4096 export_print_queue.js --set 42083
```

- Set: Bugatti Chiron (42083-1)
- 35 printable parts found across lego/ subdirs
- All 35 hit `[skip]` path (expected — all sources are pre-built `.3mf`, not STL)
- `print_queue/42083/CHECKLIST.md` written correctly with part list and skip notes

Single-material test (`--material PLA`) also passes — material filtering wires through correctly.

## Commits

- `89087f2` — feat: export_print_queue generates Flash Studio 3MF files with LEGO slicer settings

## Concerns

1. **OOM on default heap:** `inventory_parts.csv` is 124.6MB. Node.js default heap (~1.5GB) is insufficient — process crashes without `--max-old-space-size=4096`. Future fix: replace `readFileSync` + full parse with a readline streaming approach for `inventory_parts.csv`.

2. **All parts skip:** All 7,679 parts in `lego/` are pre-built `.3mf` files, not STL. The `build3mfFromStl` path is therefore never exercised in the smoke test. The `[skip]` path is correct per spec. A future task should implement settings injection into existing 3MF ZIPs (read geometry from source 3MF → rebuild with OrcaSlicer settings).

3. **Flash Studio validation not done:** The brief calls for opening a `.3mf` in Flash Studio to verify embedded settings appear. Since no `.3mf` files were written (all parts skipped), this validation is blocked until a set with STL-source parts is tested, or until 3MF-source settings injection is implemented.

## Task 4 Follow-up: OOM Fix

**Problem:** `inventory_parts.csv` (124MB) crashed Node.js with heap OOM on default memory limits.

**Solution:** Replaced synchronous `fs.readFileSync + parseCSV` with streaming `readline` approach in new `loadInventoryParts()` async function. Updated `loadRebrickableData()` and `exportPrintQueue()` to be async. CLI entry point now handles top-level async call with `.catch()`.

**Test Results:**
- All 10 tests still pass (parseCSV/buildPartFileMap unchanged, exported for tests)
- Smoke test: `node export_print_queue.js --set 42083` ✓ (loaded 1,528,193 rows without OOM)
- No `--max-old-space-size` flag needed

**Commit:** `91539f2` — fix: stream inventory_parts.csv to avoid heap OOM on large CSV

## Task 4 Critical Fixes: Version Dedup, Checklist Count, String Slice

**Important Fix:** `loadRebrickableData()` inventory deduplication by version

**Problem:** Rebrickable's `inventories.csv` has a `version` column. Sets that have been revised appear multiple times with different version numbers. The original code used last-row-wins (file-order dependent), which could pull from older inventory versions.

**Solution:** Added `invVersions` tracking object. Loop now keeps inventory with highest version number:
```js
const inventories = {};
const invVersions = {};
for (const row of parseCSV(...inventories.csv...)) {
  if (!inventories[row.set_num] || parseInt(row.version, 10) > (invVersions[row.set_num] || 0)) {
    inventories[row.set_num] = row.id;
    invVersions[row.set_num] = parseInt(row.version, 10);
  }
}
```

**Minor Fix 1:** CHECKLIST.md header count now accurate

**Problem:** Header was computed before loop: `${printable.length} × ${materials.length} = ... files`. But the loop skips pre-built 3MF sources, so planned count ≠ actual count.

**Solution:** Tracked `skippedCount` in loop, built content separately, computed actual header after:
```
${fileCount} files written (${printable.length - skippedCount} parts × ${materials.length} materials; ${skippedCount} pre-built 3MF sources skipped)
```

**Minor Fix 2:** `buildPartFileMap()` filename slicing

**Problem:** `f.replace('.3mf', '')` is fragile if filename contains `.3mf` elsewhere.

**Solution:** Changed to `f.slice(0, -4)` — removes last 4 chars (`.3mf` extension only).

**Test Results:**
```
All tests passed! (10/10)
```

**Commit:** `fix: dedup inventories by version, fix checklist count, fix .3mf slice`
