# project.json

The one input of a building app: written by `draft_project.py`, confirmed with
the user, checked by `validate_project.py`, read by `extract.py` and
`scaffold.py`. Lengths are **metres**; plan coordinates in `cores`, `stretch`,
`layouts`, `clip` are in the **building frame** (x right/east, y up/north,
origin at the reference floor outline's lower-left corner — read them off
`WORK/preview/plan_*.png` or `extract_report.json`).

```jsonc
{
  "schema": 1,
  "name": "Tower A, Worli",          // titles, file names
  "client": "", "architect": "",
  "use": "office",                   // office | resi | retail | mixed
  "unitUse": "office",               // a standard use: office | flat | shop | ...
  "unitWord": "Office",              // unit names: "Office 1", "Flat 1"
  "slug": "tower-a-worli",           // file names, saved-session key
  "port": 8790,                      // tools/serve.py

  "files": [ { "path": "C:/.../set.dxf", "scale": 0.001 } ],   // metres per drawing unit

  "layers": {                        // CAD layer -> standard group
    "A-WALL": "wall", "S-COL": "col", "A-DOOR": "open", "A-WIN": "open",
    "A-STAIR": "stair", "A-CAR": "car", "A-ELEV": "elev", "S-SEC": "cut",
    "A-LEVEL": "level", "A-AREA-FSI": "area:sale", "TEXT": null
  },

  "sheets": [                        // one per drawing found by inspect (n = its number)
    { "n": 1, "id": "b1", "kind": "plan", "file": 0, "frame": [x0, y0, x1, y1], "title": "BASEMENT 1 FLOOR PLAN" },
    { "n": 3, "id": "typ1", "kind": "plan", "file": 0, "frame": [...], "title": "TYPICAL 1ST-8TH FLOOR PLAN",
      "clip": null },                // optional [x0,y0,x1,y1] (building m): outline only from linework inside
    { "n": 7, "id": "secaa", "kind": "section", "file": 0, "frame": [...], "title": "SECTION A-A",
      "axis": "x",                   // x: shows the plan's width; y: its depth; "auto": by width
      "flip": false,                 // true: the plan's right/top side is on the view's left
      "z0": "auto",                  // sheet y (m) of RL 0, or "auto" (from level texts)
      "offset": "auto" },            // building a at sheet x 0, or "auto" (fit to the plan)
    { "n": 9, "kind": "other", "title": "KEY PLAN" }   // ignored
  ],

  "levels": [                        // bottom to top, RLs rising
    { "id": "b1", "name": "Basement 1", "zone": "basement", "rl": -3.6, "plan": "b1" },
    { "id": "gf", "name": "Ground floor", "zone": "ground", "rl": 0.0, "plan": "gf" },
    { "id": "l1", "zone": "typical", "rl": 4.5, "plan": "typ1" },   // shares the typical plan
    { "id": "l9", "zone": "refuge", "rl": 33.3, "plan": "l9" },
    { "id": "terrace", "name": "Terrace", "zone": "roof", "terrace": true, "rl": 36.9, "plan": "terrace" },
    { "id": "lmr", "name": "Lift machine room", "zone": "roof", "top": true, "rl": 40.1, "plan": "lmr" },
    { "id": "roof", "name": "Roof", "zone": "roof", "noPlan": true, "rl": 43.1 }
  ],                                 // rlFrom: drawing | order | assumed | user (validate asks about "assumed")

  "anchor": "gf",                    // keeps its RL; floors stack up and down from it
  "typical": "l5",                   // the floor "+ typical floor" copies (zone typical)
  "ref": "l5",                       // the plan all plans align to (normally = typical)
  "align": { "method": "auto", "shifts": { "lmr": [1.5, 0.0] } },  // manual shifts (m) win

  "stretch": "auto",                 // or { "x": 13.4, "y": 4.5 }: the lines each façade moves beyond
  "cores": "auto",                   // or [ { "box": [x0,y0,x1,y1], "kind": "stair|lift|firelift|carlift|lobby|toilet|shaft|core", "name": "Core 1" } ]
  "units": { "typical": 4 },         // first cut of each typical floor
  "layouts": "auto",                 // or explicit, see below
  "cut": 2.6,                        // height above each floor where views stretch (keeps windows)
  "limits": { "grow": [-4, 8], "h": [2.7, 6.0] },  // façade move (m), floor-to-floor (m)
  "cutPodium": false,                // true: podium floors are cut into units too
  "approvalSection": "secaa",        // optional: the view printed in the approval set
  "questions": []                    // open questions; validate exits 2 while any remain
}
```

## Zones

| zone | numbered as a floor | cut into units | height edit "all typical" | approval kind |
|---|---|---|---|---|
| basement | no | no | no | basement |
| ground | no (it is the anchor) | no | no | ground |
| podium | yes | if `cutPodium` | no | floor |
| typical | yes | yes (`layouts.typical`) | yes | floor |
| refuge | yes | yes (`layouts.refuge`) | yes | floor (+ refuge area) |
| roof | no | no | no | terrace (the `terrace` one); `top` ones drawn on it |

## Layouts (explicit)

A layout is a grid of divider lines; each cell belongs to a unit; cores are cut
out of every cell they cover.

```jsonc
"layouts": {
  "typical": {
    "xs": [13.4], "ys": [11.0],          // divider lines, building frame
    "cells": [[0, 1], [0, 2]],           // rows bottom to top, columns left to right -> unit index
    "units": [ { "name": "Office 1", "use": "office" }, { "name": "Office 2", "use": "office" }, { "name": "Office 3", "use": "office" } ]
  },
  "refuge": { "...same shape...": 0 }
}
```
`cells` has `ys.length + 1` rows of `xs.length + 1` entries. A use is any key
of `lib/standard.json` -> `uses` (office, flat, shop, refuge, common, sale, rehab).
