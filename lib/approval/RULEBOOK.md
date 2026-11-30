# PreDCR approval set: the rulebook

These rules come from the **approved** Basant Park submission (`Basant park PreDCR dwg 02.dxf`): 10 buildings, 49 floor plans, 169 floors in section. They are checked against the MCGM *PreDCR User Guide* and a second scrutinised set (`REDEVELOPMENT.dxf`). The generator (`approval.js`) follows these rules, and `check.py` tests them.

## 1. The file

- **One DXF** for the whole proposal: layout plan, every floor plan of every building, and a section per building. Units are metres.
- **Project type:** a text "ProjType:Prop. Development" on layer `PreDCR`.
- **Items are closed polylines** on their PreDCR layer, each with its **name as MTEXT inside, on the same layer**.
  - Open polylines are allowed only for `_GroundLevel`, staircase flight / landing lines, window symbols and ramp arrows.
- **No elevation is needed.** The approved set has none; `_Elevation` is for printing only.

## 2. Site (layout plan)

| Layer | Name | Rule |
|---|---|---|
| `_MainPlot` | "plot" | The whole plot. |
| `_MainRoad` | "36.60 MT WIDE … ROAD" | Overlaps the plot; the name starts with its width. |
| `_RoadWidening` | "set back area" | Inside the plot, along the road. |
| `_RecreationOpenspace` | "RECREATIONAL GROUND" | Inside the plot. |
| `_Amenity`, `_CompoundWall` | "AMENITY", "1.50 m high compound wall" | |
| `_PropWork` | "A-1 (BUILDING SALE 1)" | **One per building**, the building's footprint, inside the plot. |

Each PropWork holds its building's reference point:
- **Direction Ref Point** block on `_Floor`
- **Common Point** block on the FSI layer

## 3. Buildings (several per proposal)

- **_Building box:** each building gets its own `_Building` rectangle, named "A (BUILDING SALE 1)". It encloses that building's floor plans and its section.
- **Letter and name:**
  - The letter is the wing / proposed-work letter, so the PropWork is named "A-1 (…)".
  - The text in brackets is the building name and must be identical in the `_Building` and the `_PropWork`.
- **Shared basements:** basements common to several buildings are drawn once, inside one building's box (Basant Park: building E, the members' building).
- **Plan layout:** plans are stacked in about two columns, ground floor at the top, typical floors below, terrace last. The section sits beside them.

## 4. Floor plans

- **_Floor:** a 4-point rectangle around the plan, with the floor name at its top-left (MTEXT, attachment top-left, height 0.5).
- **Names:**

  | Floor | Name |
  |---|---|
  | Ground, first, terrace | "GROUND FLOOR PLAN", "FIRST FLOOR PLAN", "TERRACE FLOOR PLAN" |
  | Identical floors | "TYPICAL - 1- 7, 9, 11, 13 FLOOR PLAN": runs of **4** or more written "a- b" ("5, 6, 7, 9" stays a list), the rest separated by ", ", no "&" |
  | Basements, top down | 1: "BASEMENT"; 2: "UPPER BASEMENT", "LOWER BASEMENT"; 3: "BASEMENT", "UPPER BASEMENT", "LOWER BASEMENT" |

- **Grouping:** floors are grouped only when every item is identical. A refuge on alternate floors therefore splits odd and even floors into separate typical plans.
- **Reference points:** both blocks at the same building point on every floor (in the lift / stair core).

## 5. What is inside a floor plan

**Outer wall (FSI):**
- **Layers:** `_ResiOuterWall` (residential) or `_CommOuterWall` (commercial), chosen **per poly**. Shops below flats are commercial, so one building often has both.
- **What it covers:** only the area counted in FSI. It leaves out:
  - the paid core: lifts, stairs, lift lobbies and passages marked "(P)"
  - the refuge
- **Shape:** often several polys per floor.
- **Floors without one:** terraces, basements and parking floors. A stilt ground floor has only its enclosed rooms.

**Items:**

| Layer | Name | Where |
|---|---|---|
| `_CarpetArea` | Tenement numbers: "101TO 701,901,1101" (runs of floors written "aTO b"); ground floor "001" | One per tenement |
| `_Room` | "BED ROOM", "TOILET", "KITCHEN", "OFFICE", "SHOP" … | Inside the outer wall |
| `_LiftWell` | "LIFT(P)", "FIRE LIFT", "LIFT MACHINE ROOM" (terrace) | Usually outside the outer wall (paid) |
| `_StairCase` | "(P)"; on the terrace "STAIRCASE CABIN" | Outside the outer wall |
| `_Passage` | "(P)" | Lift lobbies and common passages, outside the outer wall |
| `_RefugeArea` | "REFUGE AREA" or "REFUGE AREA @ MID LANDING LEVEL" | **Overlaps** the outer wall |
| `_ServiceDuct` | "E.D.", "F.D." | |
| `_ArtiVentiShaft` | "AVS", "MVS" | |
| `_Balcony` | "BALCONY" | Inside the outer wall |
| `_Deck` | "DECK" | |
| `_Parking` | "CP-S-n" (small car), "CP-L-n" (large car) | Numbered per floor |
| `_Ramp` | "30.20m.long and 4.20m high ramp-1" | |
| `_Tank` | "(O/H)TANK(1)", "(U/G)TANK(1)" | |
| `_Terrace` | "TERRACE OPEN TO SKY" | Terrace plan |
| `_AncillaryStructure` | "METER ROOM", "PUMP ROOM(FREE OF FSI)", "FIRE CONTROL ROOM" … | |
| `_Column` | | Columns |

**Marks:** PreDCR stores no marks of its own here. They are written into the names: "(P)", "FIRE LIFT", "(FREE OF FSI)".

## 6. Section (one per building)

- **`_Section`:** a rectangle named "SECTION", inside the building box.
- **`_FloorInSection`:** one rectangle per floor, stacked at the real RLs.
  - Named "<WORD> FLOOR" ("GROUND FLOOR", "EIGHTEENTH FLOOR", "UPPER BASEMENT FLOOR").
  - Names match the plans: every floor of a typical plan has its own floor in the section.
  - All floors share one width. The terrace is a **1.5 m** high band (the parapet), 4 m narrower.
  - Text attachment top-left, height 0.25.
- **Above the terrace band:** every approved section draws the same three items there:
  - `_StairCase` "STAIRCASE CABIN" (4.0 × 2.2 m) at the terrace level, just beyond the band
  - `_LiftWell` "LIFT MACHINE ROOM" (4.0 × 2.9 m) from 1.5 m up, over the band's end
  - `_Tank` "(O/H)TANK(n)" (4.0 × 2.2 m) on the cabin
- **Underground tanks:** a `(U/G)` tank is drawn in the section at the basement.
- **`_GroundLevel`:** a short open line at ground level (about 7.75 m long), with the text "GL".
  - The ground floor starts at its plinth above GL (Basant Park: 0.3 m to 1.2 m).
  - Basements go below GL.

## 7. Text

| Text | Height | Attachment |
|---|---|---|
| Floor names | 0.5 | top-left |
| Item names | 0.25 | top-centre (top-left for floors in section) |
| Building, plot and road names | 1.0 | |
| Parking names | | middle-centre |

## 8. Proven

`roundtrip_read.py` reads the approved Basant Park set back into the generator's input, `roundtrip_run.js` regenerates it, and `compare.py` compares the two building by building:
- **Site, plans and sections:** identical. That is all 10 buildings' plan names (49) and floors in section (169) with their RLs, every PropWork, the plot, the road and the setback.
- **Items:** every item layer matches in count, total area and names, with one exception.
- **The exception:** two toilets in building B whose name text lies outside their own polygon in the approved file.

`check.py` passes the regenerated set and reports only those same two toilets.
