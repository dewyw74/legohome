# LEGO Set Printability Catalog — SDD Progress Ledger

Plan: docs/superpowers/plans/2026-06-24-lego-set-printability-catalog.md
Started: 2026-06-24

## Tasks (previous plan — all complete)

- [x] Task 1: Download Rebrickable Bulk Data — `download_rb_data.js` + `rb_data/*.csv` (4 files, 128MB total)
- [x] Task 2: Build Part Library Index — `build_set_catalog.js` created, 491 unique part numbers loaded
- [x] Task 3: Parse and Join Rebrickable Data — 8440 sets scored, 1.5M rows processed
- [x] Task 4: Generate HTML Catalog — `catalog_current.html` written, 5.15MB, 8440 sets, avg 15% printability

---

# LEGO Catalog Overhaul — SDD Progress Ledger

Plan: docs/superpowers/plans/2026-06-29-catalog-overhaul.md
Started: 2026-06-29
Base commit: 2e0ac37

## Tasks

- [x] Task 1: Quantity-weighted scoring (build_set_catalog.js) — commit 00ab1e2, review clean
- [x] Task 2: Card grid UI overhaul (build_set_catalog.js) — commit f9fcf88, review clean
  - Minor: sortDir removed, sort is one-directional (intentional per spec labels)
  - Minor: PAGE_SIZE=200 slice silently truncates; count badge shows total but grid may show fewer
- [x] Task 3: External model fetcher (fetch_external_models.js) — commits 7e9dc53..e562d41, review clean
  - Minor: graphql() timeout handler may not arm (timeout ms must also be in https.request options)
  - Minor: graphql() resolves on any HTTP status; 5xx non-JSON body surfaces as parse error
