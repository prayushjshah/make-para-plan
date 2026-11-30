# Intake: what to ask, and why

Ask before running anything. Ask in **one** batch, offer the default for each,
and accept "don't know" (then the default, recorded as an assumption).

| # | Ask | Default | Why it matters | How to use the answer |
|---|---|---|---|---|
| 1 | The DXF file(s), full paths | none: required | The only input. | Pass every file to `inspect_dxf.py`. DWG -> ask them to *Save As DXF* (AutoCAD, BricsCAD, Rhino, or the free ODA File Converter). PDF / images cannot be used. |
| 2 | App folder and port | `<dxf folder>/<NAME>_LIVE`, port 8790 | The app is a folder of plain files plus a tiny server. | `<APP>` in every step; `port` in project.json. Check the port is free. If it isn't, use the next free one. |
| 3 | Building name, client, architect | file name, blank, blank | Titles, file names, approval set. | `name`, `client`, `architect`; `slug` is made from the name. |
| 4 | Use: office / residential / retail / mixed | office | Unit name and colour (Office / Flat / Shop), approval outer-wall layer (resi vs comm). | `use`; `unitUse` / `unitWord` follow (office -> office/Office, resi -> flat/Flat, retail -> shop/Shop). |
| 5 | Units per typical floor | 4 | The first cut of each typical floor into units. | `units.typical`. 1-24. The app lets them split, merge, resize. |
| 6 | Drawing units | guessed from the file | A wrong scale makes a 30 m tower 30 km. | `files[].scale` = metres per drawing unit: mm -> 0.001, cm -> 0.01, m -> 1. |
| 7 | Known RLs: ground, typical floor height, roof | from the section's level marks | Floor heights drive every view and the 3D. | Only needed when draft says "assumed". Put each in `levels[].rl`, set `rlFrom: "user"`. |
| 8 | Which side is the front | the bottom of the plans | Orients elevations (front = looking at the plan's bottom edge). | If the front is another side, set each elevation's `axis` / `flip` (see below). |

## Questions the scripts raise, and the fix

| Script says | Ask | Then set |
|---|---|---|
| `units: file N looks like ...` | "Is the drawing in millimetres or metres?" | `files[N].scale` |
| `layers: these big layers are not mapped` | Show the list. "Which hold walls, columns, doors/windows, stairs, elevation lines?" | `layers["NAME"] = "wall"` etc., `null` to ignore |
| `layers: no layer looks like WALLS` | "Which layer(s) are the walls?" | `layers[...] = "wall"` (required) |
| `sheet N '...': a plan, but of which floor?` | Show the title. | that sheet's `id`, and a level whose `plan` is it; or `kind: "other"` |
| `levels: no GROUND floor plan` | "Which plan is the ground floor?" | its level `zone: "ground"`, `anchor` = its id |
| `levels: no level text found for ...` | "What are the RLs (or the typical floor height)?" | `levels[].rl`, `rlFrom: "user"` |
| `levels: what is the RL of the roof` | "Top of the building / roof slab RL?" | the `roof` level's `rl` |
| `view X: which way does it look?` | Show the view preview. "Does it show the building's width (left-right on the plan) or its depth?" | `axis: "x"` (width) or `"y"` (depth); `flip: true` if the plan's right side is on the view's left |
| `view X: no level texts` | "Where is ±0.00 on this section?" | `z0` = that sheet height in metres (from the preview / inspect level texts) |
| `plan X: frame position (only N corners matched)` | Look at `preview/plan_X.png` first. If it is shifted: "Is plan X drawn at a different position from the others?" | `align.shifts.X = [dx, dy]` metres; or map its column layer to `col` |
| `plan X: outline ... clipped (site drawn in?)` | Usually fine. If the outline is wrong: | that sheet's `clip: [x0, y0, x1, y1]` (building metres) |
| `use: is the building office, residential...` | as in 4 | `use` |
| `orientation: is the FRONT elevation...` | as in 8 | elevations' `axis` / `flip` |

## Elevation orientation cheat-sheet (plans drawn north up, front = bottom)

| Elevation | Looks at | `axis` | `flip` |
|---|---|---|---|
| Front | the bottom (south) face | x | false |
| Rear | the top (north) face | x | true |
| Left side | the left (west) face | y | true |
| Right side | the right (east) face | y | false |
| Section along x (cut line runs left-right) | | x | false, unless its right side matches the plan's left |
| Section along y (cut line runs top-bottom) | | y | false, unless reversed |

If the front is not the bottom of the plans, rotate the table: the front
elevation looks at the face the user names.
