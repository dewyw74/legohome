# LEGO Catalog Overhaul — Design Spec
**Date:** 2026-06-29  
**Status:** Approved

---

## Overview

Three parallel improvements to the LEGO 3D-print catalog (`catalog.html`):

1. **Quantity-weighted scoring** — fix the printability % to reflect actual piece counts, not unique part numbers
2. **Visual overhaul** — card grid layout designed for cerebral palsy (large targets, no hover) and ADHD (strong visual hierarchy, low clutter)
3. **3D coverage auto-replace** — hunt Printables/Thingiverse for real models to replace the 17 parametrically-generated base shapes, auto-download and swap

Deployment: local only (no hosting changes this pass).

---

## 1. Quantity-Weighted Scoring

### Current behavior
```
pct = unique_printable_part_numbers / total_unique_part_numbers × 100
```
A set where 50 copies of a missing part are needed counts the same as a set missing 1 copy.

### New behavior
```
pct = sum(qty for each part IN library) / sum(qty for all parts) × 100
```
Computed in `build_set_catalog.js` → `scoreSets()`. The `inventory_parts.csv` already tracks `quantity` per part per inventory — it's already loaded into `invParts` map with `qty` field.

### Data changes
`scored` objects gain two fields:
- `printableQty` — total printable piece count (sum of quantities)
- `totalQty` — total piece count (sum of quantities)
- `pct` — now quantity-weighted (breaking change to sort order)

The old `printableParts` (unique count) and `totalParts` (unique count) are kept for display in the modal as secondary stats.

### Sort options added
- `pct` descending (default, quantity-weighted %)
- `printableQty` descending ("Most pieces printable")
- `name` ascending (A–Z)
- `year` descending (Newest)

---

## 2. Visual Overhaul

### Accessibility constraints
- **Cerebral palsy**: minimum 44px touch targets everywhere, no hover-only interactions, keyboard navigable, no fine-motor precision required
- **ADHD**: strong visual hierarchy, color-coded at a glance, cards (chunked) over dense table, minimal chrome

### Layout — three zones

**Zone 1: Fixed header bar** (56px tall, dark background, high contrast)
```
[ 🔍 Search sets...     ] [Year ▼] [Theme ▼] [Min % ___] [Sort ▼]  342 sets
```
- All controls: 44px tall minimum, 14px font minimum
- Result count right-aligned, updates live
- Stacks vertically on narrow screens (labels above inputs)

**Zone 2: Card grid**
- Responsive columns: 4 (≥1400px) / 3 (≥900px) / 2 (≥540px) / 1 (mobile)
- Cards render on scroll (existing lazy infrastructure)

**Zone 3: Modal overlay**
- Triggered by card click (entire card is target)
- Closes on backdrop click or Escape key

### Card anatomy
```
┌─────────────────────┐
│                     │  ← set image 16:9, object-fit: cover
│      [image]        │
│                     │
├─────────────────────┤
│ Set Name Here       │  ← bold 15px, 2-line clamp
│ 2023 · City         │  ← year + theme, muted 12px
├─────────────────────┤
│ ████████████░░░ 74% │  ← 10px progress bar, color-coded
│ 148 / 200 pieces    │  ← quantity-weighted, 11px muted
└─────────────────────┘
```
- 4px left border color matches progress bar color (green/orange/red)
- White background, 8px border-radius, subtle drop shadow
- Entire card: `role="button"`, `tabindex="0"`, keyboard Enter/Space opens modal
- Focus ring: 3px solid blue outline (no hover required)
- Color thresholds: ≥50% green, ≥20% orange, <20% red (same as today)

### Modal anatomy
```
┌──────────────────────────────────────────┐
│ Set Name                          [✕ ×]  │  ← 48×48px close btn
│ 2022 · Theme · 1254 total pieces        │
├──────────────────────────────────────────┤
│ ████████████████████░░░░  82%            │  ← 16px tall bar
│ 1028 / 1254 pieces printable             │  ← primary, quantity
│ 47 / 58 unique parts covered             │  ← secondary, smaller
├──────────────────────────────────────────┤
│ [🖨 Build Guide]    [🔗 Rebrickable]    │  ← 48px tall buttons
├──────────────────────────────────────────┤
│ PRINTABLE PARTS (47)                     │
│  table: Part# | Name | File | Qty | Clrs │  ← 40px row height
├──────────────────────────────────────────┤
│ STILL NEEDED (11)                        │
│  table: Part# | Name | Search links     │
└──────────────────────────────────────────┘
```

### Removed
- Old `<table>` row-based catalog view — replaced entirely by card grid
- Hover-only tooltips (none used currently, confirm before removing)

---

## 3. 3D Coverage Auto-Replace

### Target
The 17 parametrically-generated base part 3MF files in `lego/ldraw/` (created by `generate_parts.js`). These are rough geometric approximations. Real community models from Printables or Thingiverse are preferable.

The 17 base parts to search:
- 2835, 3700b, 41733, 4623a, 56752, 6512, 6512, 66404, 67075, 67095, 67216, 67217, 67401, 67687, 73095, 77485, 79998
  *(exact list read from `generate_parts.js` at build time)*

### Search strategy
1. Query Printables API (`/api/models/search?q=LEGO+{part_num}`) for each part
2. Fall back to Thingiverse API (`/api/things/search?q=LEGO+{part_num}`) if no Printables hit
3. Filter results: must be tagged LEGO or Brick, must have a `.3mf` or `.stl` download
4. Score candidates: prefer `.3mf` > `.stl`, prefer more downloads/likes
5. Download top candidate, convert `.stl` → `.3mf` if needed (reuse existing `stl_to_3mf.js`)
6. Replace the parametric file in `lego/ldraw/{part_num}.3mf`
7. Log: part number, source URL, file type, download count

### New script: `fetch_external_models.js`
- Reads part list from `generate_parts.js` exports (or hardcoded list)
- Uses checkpoint file `.external_models_checkpoint.json` to resume on failure
- Skips parts where source is already a community model (tracks in checkpoint)
- Outputs summary: N replaced, N not found, N skipped

### Fallback
If no community model found for a part, keep the parametric file. Do not leave a gap.

### Integration
After `fetch_external_models.js` runs, `alias_missing.js` re-runs to re-copy any updated base parts to their printed variants. Then `build_set_catalog.js` rebuilds the catalog.

---

## Build pipeline (updated order)

```
node generate_parts.js          # generate parametric base shapes (skip if already done)
node fetch_external_models.js   # replace parametric with community models where found
node alias_missing.js           # copy base → printed variants
node build_set_catalog.js       # score sets + generate catalog.html
```

---

## Files changed

| File | Change |
|---|---|
| `build_set_catalog.js` | Quantity-weighted scoring, new sort options, card grid HTML/CSS output |
| `fetch_external_models.js` | New script — external model hunter |
| `alias_missing.js` | No change (re-run after fetch) |
| `generate_parts.js` | No change |
| `catalog.html` | Regenerated output |

---

## Success criteria

- Printability % reflects piece quantities, not unique part counts
- Card grid renders correctly at 3 viewport widths
- All interactive elements ≥44px tall
- No hover-required interactions
- Keyboard navigation works (Tab through cards, Enter opens modal)
- At least some of the 17 parametric parts replaced with community models
- Build pipeline runs end-to-end without errors
