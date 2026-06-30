# Task 3 Brief: External Model Fetcher

**File to create:** `fetch_external_models.js` (project root)
**Working directory:** `E:\Claude\3.Personal Projects\6-22-26`

**Context:** This LEGO 3D-print catalog project has 17 parts whose 3MF files were generated parametrically (rough geometric approximations). This task creates a script that searches Printables (and optionally Thingiverse) for real community STL models, converts them to 3MF, and replaces the parametric files in `lego/ldraw/`.

**Read the full plan for exact code:** `E:\Claude\3.Personal Projects\6-22-26\docs\superpowers\plans\2026-06-29-catalog-overhaul.md` lines 562–778

The plan has the complete file content to use verbatim. Summary of steps:

## Step 1: Create `fetch_external_models.js`

Copy the exact code from plan lines 564–778 verbatim. Key design:
- `PARAMETRIC_PARTS` array of 17 parts (part_num + name)
- `findOnPrintables(part)` — GraphQL to `api.printables.com/graphql/`, no auth required
  - `searchPrints2` query with `limit:5, ordering:best_match`
  - `getDownloadLink` mutation to get download URL
- `findOnThingiverse(token, part)` — REST to `api.thingiverse.com`, requires `THINGIVERSE_TOKEN` in `.env`
- `main()` — iterates PARAMETRIC_PARTS, tries Printables first, falls back to Thingiverse
  - Downloads STL, calls `parseStl(buf)` then `build3mfFromStl(name, mesh)` from `./ldraw_utils`
  - Writes to `lego/ldraw/{part_num}.3mf` (replaces parametric file)
  - Checkpoint file `.external_models_checkpoint.json` tracks `found`/`not_found`/`error` per part
  - Skips parts already marked `found` in checkpoint
  - `DELAY_MS = 700` between requests (~85 req/min)

## Step 2: Verify imports don't crash

```bash
node -e "const {main} = require('./fetch_external_models.js'); console.log('imports ok');"
```

Expected: `imports ok`

## Step 3: Run the fetcher

```bash
node fetch_external_models.js
```

Expected output:
```
External model fetcher — replacing parametric 3MF files with community models

Parts to search: 17 / 17
  REPLACED   2835         ← Printables
  NOT FOUND  upn0145
  ...
Done. Replaced: N | Not found: M | Errors: 0
```

`NOT FOUND` parts keep their parametric file — correct behavior. `Errors: 0` is the goal; if there are errors, investigate but do not fail the task if they're network timeouts on specific parts.

## Step 4: Re-run alias and rebuild

```bash
node alias_missing.js
node build_set_catalog.js
```

Both must complete without errors.

## Step 5: Commit

```bash
git add fetch_external_models.js .external_models_checkpoint.json
git commit -m "feat: external model fetcher replaces parametric 3MF with community models"
```

---

## Implementation notes

- `httpGet` and `parseStl` and `build3mfFromStl` are already exported from `./ldraw_utils` — do not re-implement them
- `.env` file may not exist — `loadThingiverseToken()` handles that gracefully with try/catch
- The `upn0089`, `upn0181`, `upn0199`, `upn0145` part numbers are unofficial (not in Rebrickable) — Printables searches may not find them; `NOT FOUND` is acceptable
- Do NOT modify `lego/ldraw/` files for parts already marked `found` in checkpoint
- The script must be runnable multiple times (idempotent via checkpoint)

---

## Report contract

Write your report to: `E:\Claude\3.Personal Projects\6-22-26\docs\superpowers\briefs\task-3-report.md`

Include:
- STATUS: DONE / BLOCKED / NEEDS_CONTEXT
- Commit hash
- Results: how many Replaced / Not Found / Errors from the fetcher run
- Whether `node alias_missing.js` and `node build_set_catalog.js` succeeded after the fetch
- Any network errors encountered (list which parts failed, not just a count)
