# LEGO Set Printability Catalog — Design Spec
**Date:** 2026-06-24  
**Status:** Approved

## Goal
Generate a printable HTML catalog showing all LEGO sets (current: 2020–2026) with a calculated percentage of parts the user can 3D print from their local library (1,166 models, 787 matched to official part numbers).

## Inputs

| File | Source | Contents |
|------|--------|----------|
| `parts_matched.csv` | Already on disk | 787 parts with official part numbers |
| `sets.csv.gz` | Rebrickable bulk download | All LEGO sets (set_num, name, year, theme_id, num_parts) |
| `inventories.csv.gz` | Rebrickable bulk download | Maps set_num → inventory_id |
| `inventory_parts.csv.gz` | Rebrickable bulk download | Maps inventory_id → part_num + quantity |
| `themes.csv.gz` | Rebrickable bulk download | Maps theme_id → theme name |

## Data Pipeline

1. **Download** 4 Rebrickable bulk CSVs via HTTPS (gzipped, free, no auth)
2. **Filter** sets to `year >= 2020`
3. **Join** sets → inventories → inventory_parts → themes
4. **Build library index** — Set of part numbers from `parts_matched.csv`
5. **Score each set** — `printable_unique_parts / total_unique_parts * 100`
   - "Printable" = part number exists in our library index
   - Quantity-agnostic (part variety coverage, not total piece count)
6. **Sort** by printability % descending

## Catalog Output: `catalog_current.html`

**Header stats bar:**
- Total sets in catalog
- Average printability %
- Highest printability set
- Total unique printable part types in library

**Per-set row:**
- Set number (e.g. `42151`)
- Set name
- Theme name
- Release year
- Total unique parts
- Printable parts count
- Printability % with color-coded bar (green ≥ 50%, yellow 20–49%, red < 20%)
- Link to Rebrickable set page

**Navigation:**
- Sticky header nav with theme filter (all themes as clickable chips)
- Primary sort: printability % descending (default)
- Secondary: set number, theme name as visible columns

**Print/PDF:**
- `@media print` CSS hides nav, preserves color bars, paginates cleanly

## Future: `catalog_legacy.html`
Identical structure, filtered to `year < 2020`. Built as a separate task. Sets appearing in `catalog_current.html` are excluded.

## Scope Exclusions
- No quantity matching (a part counts once regardless of how many are needed)
- No Minifigure parts (already excluded from our matched library)
- No image thumbnails (Rebrickable images require API key)
- No live filtering/search (static HTML only)

## Scripts to Create
| Script | Purpose |
|--------|---------|
| `download_rb_data.js` | Download + decompress Rebrickable bulk CSVs |
| `build_set_catalog.js` | Join data, score sets, generate `catalog_current.html` |

## Success Criteria
- `catalog_current.html` opens in browser showing all 2020–2026 sets
- Each set shows correct % based on part number intersection with local library
- Sets with 0% printability are visible (not hidden)
- Sorted highest → lowest printability by default
- Theme filter chips allow narrowing the view
