# Task 2 Brief: Card Grid UI Overhaul

**File to modify:** `build_set_catalog.js` (project root)
**Working directory:** `E:\Claude\3.Personal Projects\6-22-26`

**Context:** Task 1 already added `q` (totalQty) and `rq` (printableQty) to every DATA entry. This task replaces the table-based HTML output inside `generateHTML()` with an accessible card grid. The target user has cerebral palsy and ADHD — all interactive elements must be ≥44px tall, no hover-only interactions, keyboard navigable.

**Preserved unchanged (do NOT touch):**
- `getDets()`, `getPnames()`, `makeHaveList()`, `makePartList()`, `esc()` functions
- `_DETS_RAW`, `_PNAMES_RAW` lazy-parse infrastructure
- `showBuildGuide()` — except two small edits in Step 8
- `closeDetail()`, `closeModal()`, keyboard Escape listener

**Read the full plan for exact code:** `E:\Claude\3.Personal Projects\6-22-26\docs\superpowers\plans\2026-06-29-catalog-overhaul.md` lines 144–546

The plan has 10 steps with the exact code to use verbatim. Summary of what changes:

## Step 1 (plan line 144): Replace `<style>` block CSS
Replace everything between `<style>` and `</style>` with the new card grid CSS from the plan.

## Step 2 (plan line 264): Replace header + stats HTML  
Replace old `<div class="header">` block (includes `.stats` div) with new header + `<div class="stats-bar">`.

## Step 3 (plan line 302): Replace controls + table with card grid
Replace `<div class="controls">` through `</table>\n</div>` with new controls bar + `<div class="grid" id="grid"></div>`. Remove the old `<div class="footer">` line after the table (will be added back after modal).

## Step 4 (plan line 335): Replace modal HTML
Replace entire `<div class="modal-overlay"` block with new modal that has `modal-stats` section (progress bar + qty display). Add footer div before `</body>`.

## Step 5 (plan line 379): Replace JS render/filter/sort functions
Inside `<script>`, after `getDets`/`getPnames`/`esc` declarations, replace:
- `const PAGE_SIZE`, `let filtered`, `let currentPage`, `let sortKey`, `let sortDir`
- `pctColor()`, `renderRows()`, `applyFilters()`, `applySort()`, `doSort()`, `prevPage()`, `nextPage()`

With the new versions from the plan. Key changes:
- `renderRows()` → `renderCards()` (renders card divs with `role="button"`, `tabindex="0"`, `onkeydown`)
- `doSort(key)` now takes a string directly (from select `onchange="doSort(this.value)"`)
- No pagination functions (removed `prevPage`/`nextPage`)
- `countBadge` updated instead of `pageInfo`

## Step 6 (plan line 457): Replace `showDetail()`
The function now reads from `filtered[dataIdx]` (not `DATA[dataIdx]`), sets `modalSub` instead of `modalMeta`, and populates `modalBar`, `modalQty`, `modalUnique` elements.

## Step 7 (plan line 494): Replace init call
Change `renderRows();` at end of `<script>` to `applyFilters();`

## Step 8 (plan line 501): Update `showBuildGuide()` — two small edits
1. Change `const printable = s.p > 0 ? Math.round(s.r / s.p * 100) : 0;` → `const printable = s.q > 0 ? s.c : 0;`
2. Change the 4 stats divs to show Total Pieces / Printable Pieces / Parts to Buy / Printable %

## Step 9: Rebuild and verify
```bash
node build_set_catalog.js
```
Confirm: build succeeds, `catalog_current.html` written, cards render in grid, modal opens on click.

## Step 10: Commit
```bash
git add build_set_catalog.js
git commit -m "feat: card grid UI with accessibility improvements for CP/ADHD"
```

---

## Important implementation notes

- The `generateHTML()` function uses template literals with `${...}` for Node.js interpolation and `\${...}` (escaped) for the client-side JS inside the HTML string. Be careful not to break this escaping when editing.
- `filtered` is initialized as `DATA` at top of script — cards use `filtered[idx]` not `DATA[idx]`
- The sort dropdown uses `onchange="doSort(this.value)"` — `doSort` takes the key string directly
- `s.rq` and `s.q` are the new fields from Task 1 — verify they appear in DATA before relying on them

---

## Report contract

Write your report to: `E:\Claude\3.Personal Projects\6-22-26\docs\superpowers\briefs\task-2-report.md`

Include:
- STATUS: DONE / BLOCKED / NEEDS_CONTEXT
- Commit hash
- Confirmation that build succeeded and `catalog_current.html` was written
- Any concerns about template literal escaping or functions not found
