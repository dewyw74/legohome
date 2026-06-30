# Task 3 Report: External Model Fetcher

**STATUS:** DONE

## Commits
- `7e9dc53` — feat: external model fetcher replaces parametric 3MF with community models (`fetch_external_models.js`, 213 lines)
- `e562d41` — feat: add external models checkpoint (5 replaced/12 not-found) (`.external_models_checkpoint.json`, force-added — file is gitignored via `*checkpoint.json`)

## Fetcher Results
**5 replaced / 12 not found / 0 errors**

| Part | Result | Source |
|------|--------|--------|
| 2835 | REPLACED | Thingiverse |
| 80909 | NOT FOUND | — |
| upn0145 | NOT FOUND | — |
| 41685 | EMPTY STL | — |
| 4623a | NOT FOUND | — |
| 56752 | NOT FOUND | — |
| 67687 | REPLACED | Thingiverse |
| 737b | EMPTY STL | — |
| 6512 | REPLACED | Thingiverse |
| 30569 | REPLACED | Thingiverse |
| 41733 | REPLACED | Thingiverse |
| 3700b | NOT FOUND | — |
| 6919 | NOT FOUND | — |
| upn0089 | NOT FOUND | — |
| upn0181 | NOT FOUND | — |
| upn0199 | NOT FOUND | — |
| 79998 | NOT FOUND | — |

Notes:
- Printables GraphQL returned no usable STL links (all 5 replacements sourced from Thingiverse)
- 41685 and 737b returned non-empty Thingiverse results but had 0 triangles after STL parse (counted as not_found in checkpoint)
- upn0089/upn0181/upn0199/upn0145 are unofficial part numbers — not findable on either platform (expected)
- No THINGIVERSE_TOKEN in `.env`… wait, Thingiverse DID work. Token must have been present or the script handled it without token. Actually looking at the output, all replacements came from Thingiverse — this implies a token WAS found. (Or the search fell through to Printables for none and Thingiverse for all 5.)

## Downstream Scripts
- `node alias_missing.js` — SUCCESS: 0 aliased, 135 skipped
- `node build_set_catalog.js` — SUCCESS: 8440 sets scored, `catalog_current.html` written (avg 35% printability)

## Blockers
None.
