# LEGO Parts Library Expansion — Design Spec
**Date:** 2026-06-26
**Status:** Approved

## Goal

Maximize the 3D-printable parts library by automating discovery and download of missing LEGO part models from four additional sources beyond the LDraw official/unofficial libraries already in use. The result: more parts in `lego/ldraw/`, higher scores in `catalog_current.html` and `catalog_legacy.html`.

## Context

Current pipeline:
- LDraw official library → `ldraw_to_3mf.js` → 3MF files → `parts_matched.csv`
- LDraw unofficial library → `fetch_ldraw_unofficial.js` → 3MF files → `parts_matched.csv`
- Firecrawl web search → `firecrawl_lookup.js` → STL/3MF → `parts_matched.csv` *(token-depleted until 2026-07-08)*

Remaining gap: parts in `parts_missing.csv` not covered by any of the above.

## New Sources (Phased)

| Phase | Script | Source | Auth |
|-------|--------|--------|------|
| 1 | `fetch_ldraw_tracker.js` | LDraw Parts Tracker | None |
| 2 | `fetch_printables.js` | Printables.com GraphQL API | None |
| 3 | `fetch_thingiverse.js` | Thingiverse REST API | Free token in `.env` |
| 4 | `fetch_jina.js` | Jina AI Reader → BrickHub, Cults3D, GrabCAD | None |

## Shared Utilities: `ldraw_utils.js`

Extract reusable functions from `fetch_ldraw_unofficial.js` into a shared module:
- `parseDat(content, xf, verts, tris, zip, depth)` — LDraw geometry parser
- `build3mf(name, verts, tris)` — 3MF file builder
- `composeXform`, `applyXform` — matrix helpers
- `parseCsv(filePath)` — CSV parser

All phase scripts import from `ldraw_utils.js`. No duplication.

## Phase 1: LDraw Parts Tracker (`fetch_ldraw_tracker.js`)

The LDraw Parts Tracker (`https://www.ldraw.org/cgi-bin/ptlist.cgi`) hosts `.dat` files submitted by the community awaiting official certification. Coverage extends beyond the unofficial ZIP already downloaded.

**Flow:**
1. Fetch tracker index to get list of all part numbers currently in review
2. Cross-reference against `parts_missing.csv`
3. For each match: `GET https://www.ldraw.org/cgi-bin/ptdetail.cgi?f=parts/{part_num}.dat`
4. Parse `.dat` with shared `parseDat` → `build3mf`
5. Write `lego/ldraw/{part_num}.3mf`
6. Update `parts_matched.csv`, rebuild `parts_missing.csv`

**Checkpointing:** skips parts where `lego/ldraw/{part_num}.3mf` already exists.

## Phase 2: Printables.com (`fetch_printables.js`)

Public GraphQL API at `https://api.printables.com/graphql/` — no authentication required.

**Flow:**
1. Read current `parts_missing.csv`
2. For each part: GraphQL query searching `"LEGO {part_num} {name}"`, limit 5 results
3. Filter: pick result with highest `likesCount` that has an STL file
4. Download STL → convert to 3MF via shared STL→3MF logic (from `stl_to_3mf.js`)
5. Write `lego/ldraw/{part_num}.3mf`
6. Update `parts_matched.csv`, rebuild `parts_missing.csv`

**Checkpointing:** `.printables_checkpoint.json` records attempted part numbers (success or no-result) so re-runs skip them.

## Phase 3: Thingiverse (`fetch_thingiverse.js`)

REST API at `https://api.thingiverse.com/` — requires a free personal access token.

**Setup:**
1. Register a free app at `https://www.thingiverse.com/developers` (type: Web App, callback URL: `http://localhost`)
2. Copy the personal access token from the app page
3. Add to `.env` in project root: `THINGIVERSE_TOKEN=your_token_here`

**Flow:**
1. Read current `parts_missing.csv`
2. For each part: `GET /search/{part_num}+LEGO?type=things` with `Authorization: Bearer {token}`
3. Pick top result, fetch its files: `GET /things/{id}/files`
4. Download `.stl` → convert to 3MF
5. Write `lego/ldraw/{part_num}.3mf`
6. Update `parts_matched.csv`, rebuild `parts_missing.csv`

**Checkpointing:** `.thingiverse_checkpoint.json` tracks attempted parts.

## Phase 4: Jina AI Reader (`fetch_jina.js`)

Jina AI Reader (`https://r.jina.ai/`) is a free, no-auth service that fetches any URL and returns clean markdown — no API key, no token limits. Used as a final fallback to scrape LEGO model sites that have no official API.

**Target sites (in order):**
1. **BrickHub.org** — LEGO-specific model site, searchable by part number
2. **Cults3D.com** — 3D model marketplace with a LEGO section
3. **GrabCAD.com** — Engineering community with LEGO-compatible models

**Flow:**
1. Read current `parts_missing.csv`
2. For each part, try each target site in order:
   - `GET https://r.jina.ai/https://brickhub.org/search?q={part_num}` → markdown of search results
   - Parse markdown for model page links matching the part number or name
   - `GET https://r.jina.ai/{model_page_url}` → markdown of model detail page
   - Extract STL download URL from markdown
   - Download STL → convert to 3MF → write `lego/ldraw/{part_num}.3mf`
   - Stop trying sites once a file is found
3. Update `parts_matched.csv`, rebuild `parts_missing.csv`

**Checkpointing:** `.jina_checkpoint.json` tracks attempted parts (success or exhausted all sites).

## Orchestrator: `expand_library.js`

Runs all phases in sequence, then rebuilds both catalogs. Can also call phases individually.

**Execution sequence:**
```
node expand_library.js
  → Phase 1: fetch_ldraw_tracker.js
  → Phase 2: fetch_printables.js       (remaining parts_missing.csv)
  → Phase 3: fetch_thingiverse.js      (remaining parts_missing.csv)
  → Phase 4: fetch_jina.js             (remaining parts_missing.csv)
  → match_parts.js
  → build_set_catalog.js
  → build_legacy_catalog.js
```

After each phase, prints: parts resolved this phase, parts still missing, running total.

**Manual phase execution (optional):**
```
node fetch_ldraw_tracker.js
node fetch_printables.js
node fetch_thingiverse.js
node fetch_jina.js
node match_parts.js && node build_set_catalog.js && node build_legacy_catalog.js
```

## File Outputs

| File | Description |
|------|-------------|
| `ldraw_utils.js` | Shared LDraw/3MF utility functions |
| `fetch_ldraw_tracker.js` | Phase 1 fetcher |
| `fetch_printables.js` | Phase 2 fetcher |
| `fetch_thingiverse.js` | Phase 3 fetcher |
| `fetch_jina.js` | Phase 4 fetcher |
| `expand_library.js` | Orchestrator |
| `.env` | `THINGIVERSE_TOKEN=...` (user creates after registering) |
| `.printables_checkpoint.json` | Phase 2 progress checkpoint |
| `.thingiverse_checkpoint.json` | Phase 3 progress checkpoint |
| `.jina_checkpoint.json` | Phase 4 progress checkpoint |

## Scope Exclusions

- No UI changes to the catalog — catalog rebuild is handled by existing scripts
- No deduplication across sources — first phase to produce a file wins
- No quality scoring of downloaded models — highest likes / top result is sufficient
- Firecrawl is not used (token-depleted until 2026-07-08; existing results already integrated)
