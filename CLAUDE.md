# CLAUDE.md — LEGO 3D-Print Catalog

> `MEMORY.md` at repo root is historical (documents only the earliest phase, "Status: all done", written before ~40 scripts were added). Superseded by this file — do not treat it as current.

## What this project is

Node.js toolchain that: downloads LEGO-compatible 3D-print files (from printablebricks.com and LDraw/Rebrickable data), converts them to Flash Studio-compatible 3MF, matches them to real LEGO part numbers, scores official LEGO sets by printability, and builds a browsable HTML catalog (with inline 3D viewer and print-queue export) for printing on a Flashforge AD5X.

`package.json`: name `lego-3d-print-catalog`, one dependency (`adm-zip`). **No `scripts` block — there is no `npm test` or `npm run build`.** Tests and pipeline steps are run directly with `node <file>.js`.

## Current pipeline (in order)

Root has 50+ loose `.js` files. These are the ones that make up the live, current pipeline — run in roughly this order:

1. **Fetch** (raw data acquisition):
   - `browser_downloader.js` — see Cloudflare gotcha below; paired with `save_server.js`
   - `download_bricks.js`, `download_rb_data.js`, `download_rb_extra.js` — Rebrickable part/set data
   - `fetch_ldraw_index.js`, `fetch_ldraw_tracker.js`, `fetch_ldraw_direct.js`, `fetch_ldraw_unofficial.js` — LDraw library
   - `fetch_printables.js`, `fetch_thingiverse.js`, `fetch_jina.js`, `fetch_external_models.js`, `fetch_aliases.js`, `fetch_aliases_zip.js` — community model sources
2. **Convert** to 3MF: `stl_to_3mf.js`, `ldraw_to_3mf.js`, `ldraw_alias_convert.js`, `ldraw_direct_convert.js`, `extract_stls.js`, `ldraw_utils.js` (shared STL/3MF utility module, imported by the above and by tests)
3. **Match** LDraw/downloaded parts to official LEGO part numbers: `match_parts.js`, `match_unmatched.js`, `apply_rematch.js`, `apply_firecrawl.js`, `firecrawl_lookup.js`, `alias_missing.js`, `expand_library.js`, `generate_parts.js`
4. **Score + build catalog data**: `build_set_catalog.js` — quantity-weighted printability scoring per official set; writes `catalog_current.html`. This is the current scored-catalog generator (per `docs/superpowers/plans/2026-06-29-catalog-overhaul.md`).
5. **Build interactive UI (newest, latest deliverable)**: `build_catalog_ui.js` — reads CSV data directly, generates `catalog-ui/index.html` with an embedded Three.js 3D viewer and print-queue selector (per `docs/superpowers/plans/2026-07-02-lego-catalog-ui.md`, dated after the scoring work).
6. **Package for handoff**: `package_catalog.js` — assembles `lego-catalog/` (copy of `catalog-ui/index.html` + `README.html` + `lego/` 3MF files + `presets/{filament,process}` renamed to `profiles/`) and zips it to `lego-catalog.zip`. This is the artifact given to end users — unzip and open `lego-catalog/index.html` in Chrome/Edge.
7. **Print queue export**: `export_print_queue.js` — generates Flash Studio-ready 3MF files with LEGO slicer settings embedded.

**Best-effort note on `catalog.html` vs `catalog_current.html` vs `catalog_legacy.html`:** all three files and their generator scripts (`build_catalog.js`, `build_set_catalog.js`, `build_legacy_catalog.js`) already existed at the initial git commit, so git history doesn't disambiguate which came first. By naming and by the plan docs, treat `build_set_catalog.js` → `catalog_current.html` as current, `build_legacy_catalog.js` → `catalog_legacy.html` as explicitly legacy, and `build_catalog.js` → `catalog.html` as an older/earlier prototype — but the true latest end-user deliverable is the `build_catalog_ui.js` → `package_catalog.js` pipeline above (step 5–6), which post-dates all three.

Everything else at root not listed above (one-off `analyze_results.js`, `list_files.js`, `inspect_3mf.js` diagnostic, `lego_profiles.js`, etc.) is a support/one-off script — check git log / grep for callers before assuming it's dead.

## Directory duplication — which copy to edit

- **`lego/`** — source of truth for 3MF part files (bricks/, plates/, technic/, tiles/, duplo/). Edit here.
- **`lego-catalog/lego/`** — a generated **copy**, produced by `package_catalog.js` (`copyDir` of `lego/<category>/`). Never edit directly; it's overwritten (whole `lego-catalog/` dir is `rm -rf`'d and rebuilt) every time `package_catalog.js` runs.
- **`presets/`** (with `filament/`, `process/`, `machine/` subfolders) — source of truth for Flash Studio slicer profiles. Edit here.
- **`lego-catalog/profiles/`** — a generated **copy** of `presets/{filament,process}` only (`machine/` is deliberately skipped). Never edit directly, same rebuild-overwrites-it rule as above.

Rule of thumb: anything under `lego-catalog/` is build output of `package_catalog.js`. If you need to change part files or slicer profiles, edit `lego/` or `presets/`, then re-run `node package_catalog.js`.

## Tests

No unified test runner — each `test_*.js` is a standalone script run with plain `node`, using `assert`/`console.assert`, no framework:

- `node test_ldraw_utils.js` — tests `ldraw_utils.js` (CSV parsing, STL parsing, 3MF building, LDraw scale handling, HTTP fetch)
- `node test_print_queue.js` — tests `export_print_queue.js` / `build3mfFromStl` 3MF metadata output (project_settings.config presence/absence, layer height, wall loops)
- `node test_catalog_ui.js` — tests `build_catalog_ui.js` (`parseCSV`, `normalizeParts`, `buildSetCatalog`)
- `node test_printables.js` — exercises `fetch_printables.js` against the live Printables API (network-dependent, not a pure unit test)

Run all four individually before trusting a change to their corresponding source file. There is no `npm test`; do not assume one exists.

## Gotchas (from git history — do not reintroduce)

1. **Cloudflare bypass is manual, not automatable via curl/Node.** `printablebricks.com` blocks non-browser TLS fingerprints (HTTP 403). The only working method: start `save_server.js` locally (port 3791), then paste `browser_downloader.js` into Chrome DevTools console on the live site — it uses the browser's real CF session and `fetch(..., {credentials:'include'})`, then POSTs files to the local server. This cannot be scripted headlessly.

2. **FlashPrint/Flash Studio 3MF format is strict.** Must be a ZIP with `[Content_Types].xml`, `_rels/.rels`, `3D/3dmodel.model`, and `BambuStudio:Version` metadata. **Do NOT include `model_settings.config` or `slice_info.config`** in the archive — Flash Studio 1.7.8 crashes on them. Always import via File → Import, not File → Open. See `build3mfFromStl` in `ldraw_utils.js` and its tests in `test_print_queue.js`.

3. **CSV files must be streamed, never fully loaded into memory.** Large CSVs (`inventory_parts.csv` etc.) caused an OOM crash — fixed in commit `b157548` ("fix: stream inventory_parts.csv in loadSetData to avoid OOM"), with a related follow-up fix in `e770483` (restoring the array interface after the streaming refactor) and an earlier instance fixed in `91539f2`. If you touch CSV-loading code, keep it streaming — do not revert to `fs.readFileSync` + full parse for large data files.

4. **XSS in the HTML generator — escaping is load-bearing.** Commit `c0cccc7` ("fix: XSS vulnerabilities in HTML generator (script injection + onclick handlers)") fixed script-injection and unsafe `onclick` handler construction in the catalog HTML generators. Any future edit to `build_catalog_ui.js`, `build_set_catalog.js`, or `build_legacy_catalog.js` that interpolates part names/set names/user-ish strings into HTML or inline JS must go through proper escaping — do not reintroduce raw string interpolation into `<script>` blocks or `onclick="..."` attributes.

## Other notes

- `docs/superpowers/` contains the spec → plan → brief/report workflow (superpowers skill) used to design and implement past phases (catalog overhaul, catalog UI, parts library expansion, print-queue export). Useful for understanding *why* a script exists and what it was supposed to do — check `docs/superpowers/specs/` and `docs/superpowers/plans/` before assuming a script is a one-off.
- `.git` history exists locally (not just this session) — `git log --oneline` is a reliable way to check whether a root-level script is recent/current or an untouched leftover.
