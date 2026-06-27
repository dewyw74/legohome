# LEGO-Compatible Bricks — Print Guide for Flashforge AD5X

Files sourced from printablebricks.com. Settings below target functional LEGO-compatibility
(studs snap together, fit real LEGO bricks).

---

## Material Recommendation

| Priority | Material | Notes |
|----------|----------|-------|
| Best | **ABS** | Closest to real LEGO plastic. Flexible enough for studs to snap. Requires enclosure (AD5X has one). |
| Good | **PETG** | Easier to print than ABS, slightly flexible, good layer adhesion. |
| Acceptable | **PLA** | Easiest to print but brittle studs, loose fit over time. Use only for display pieces. |

> **AD5X tip:** ABS and PETG run great on the AD5X's enclosed chamber. PLA is fine too but
> stud fit degrades after repeated connect/disconnect cycles.

---

## Flash Studio Settings (AD5X Profile)

### Layer & Quality
| Setting | Value | Reason |
|---------|-------|--------|
| Layer Height | **0.1 mm** | Critical for stud dimensional accuracy |
| First Layer Height | **0.2 mm** | Better bed adhesion |
| Line Width | **0.4 mm** | Match nozzle diameter exactly |

### Walls & Strength
| Setting | Value | Reason |
|---------|-------|--------|
| Wall Count (Perimeters) | **4** | LEGO walls are 1.6mm; 4 × 0.4mm = 1.6mm exact fit |
| Top/Bottom Layers | **5** | Solid top for stud surface, solid bottom |
| Infill | **40–60%** | Grid or gyroid pattern. Higher = stronger connection |

### Speed
| Setting | Value |
|---------|-------|
| Print Speed | **40 mm/s** |
| Outer Wall Speed | **25 mm/s** (slow for accuracy) |
| First Layer Speed | **20 mm/s** |

### Temperature (ABS)
| Setting | Value |
|---------|-------|
| Nozzle | **240–250°C** |
| Bed | **100–110°C** |
| Chamber | **45–50°C** (keep enclosure closed) |

### Temperature (PETG)
| Setting | Value |
|---------|-------|
| Nozzle | **230–240°C** |
| Bed | **80–85°C** |
| Chamber | Open or slightly vented |

### Temperature (PLA)
| Setting | Value |
|---------|-------|
| Nozzle | **200–215°C** |
| Bed | **55–60°C** |
| Chamber | Open (remove glass panels or keep door open) |

### Other Critical Settings
| Setting | Value |
|---------|-------|
| Cooling Fan | **OFF for ABS**, 50% for PETG, 100% for PLA |
| Supports | **No** — printablebricks.com models are oriented print-ready |
| Bed Adhesion | Brim 4mm for ABS/small pieces; none needed for PLA/PETG on PEI |
| Seam Position | **Back** or **Sharpest corner** — keeps stud surface clean |
| Z-Offset | Calibrate carefully — too low crushes first layer, wrecks bottom stud fit |

---

## LEGO Dimensional Reference

Understanding why these settings matter:

| Feature | Real LEGO | Your Target |
|---------|-----------|-------------|
| Stud diameter | 4.8 mm | 4.8 mm |
| Stud height | 1.7 mm | 1.7 mm |
| Stud spacing | 8.0 mm | 8.0 mm |
| Wall thickness | 1.6 mm (1.4mm with play factor) | 4 walls × 0.4mm = 1.6mm |
| Plate height | 3.2 mm | Multiple of 0.1mm layer = exact |
| Brick height | 9.6 mm | Multiple of 0.1mm layer = exact |

> The 0.1mm layer height is important because 9.6 ÷ 0.1 = 96 layers exactly.
> At 0.2mm you get 48 layers = still exact. At 0.15mm you get 64 = still fine.
> Avoid 0.12mm or 0.16mm — they don't divide evenly into LEGO heights.

---

## Importing into Flash Studio

1. **File → Import → Import 3MF/STL** (use Import, not Open)
2. Select files from `lego/bricks/`, `lego/plates/`, etc.
3. Flash Studio may say "geometry data only" — this is normal, click OK
4. Orient flat side down (models from printablebricks.com are already correct)
5. Apply the settings above via your process profile

---

## Category-Specific Notes

| Category | Special Consideration |
|----------|-----------------------|
| **Bricks** | Standard settings above work well |
| **Plates** | Very thin (3.2mm tall) — use brim for small pieces, slow outer walls to 20mm/s |
| **Technic** | Holes need to be round — use 4+ walls, 0.1mm layer, no elephant foot |
| **Tiles** | Flat top surface — use 5+ top layers, smooth plate/PEI for bottom |
| **Duplo** | Larger = easier. Can use 0.2mm layer height, standard speeds |

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Studs too tight / can't connect | Reduce flow rate by 1–2% or increase line width to 0.42mm |
| Studs too loose / fall apart | Increase flow rate 1–2% or reduce line width to 0.38mm |
| Stud tips rough / blobby | Slow outer wall to 20mm/s, enable "wipe on retract" |
| Warping (ABS) | Bed 110°C, chamber closed, brim 6mm, no cooling fan |
| Layer separation | Increase nozzle temp by 5°C, slow speed |
| Bottom stud fit issues | Re-calibrate Z-offset (live adjust during first layer) |

---

## Quick Start Profile (Copy into Flash Studio)

For your first test print, use these exact settings on a single `Brick_2_x_4.3mf`:

- Material: PETG (easiest for first test)
- Layer: 0.1mm
- Walls: 4
- Top/Bottom: 5 layers
- Infill: 50% grid
- Nozzle: 235°C / Bed: 80°C
- Speed: 40mm/s outer walls 25mm/s
- Fan: 50%
- No supports, no brim

If it snaps cleanly with a real LEGO brick → your calibration is good, print the rest.
If too tight → reduce flow 1%. If too loose → increase flow 1%.
