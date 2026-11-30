# Edge cases: what goes wrong with real drawing sets, how to see it, what to do

Read this before step 1 when a set looks unusual, and whenever a script warns.
Each entry: **symptom -> cause -> fix**. Most fixes are one field in `project.json`.

## Files and units

1. **Model space empty / "paper space has N entities"** -> the drawings live in
   layouts or xrefs. -> Ask for a DXF with xrefs bound and layouts exported to
   model space (AutoCAD: `XREF` bind, `EXPORTLAYOUT`). Do not try to read viewports.
2. **DWG, PDF or image given** -> not readable. -> Ask for DXF (any version).
3. **Plan 1000x too big or small** (a 30 m plate reported as 30000 m) -> wrong
   scale. `inspect` shows `scale ... (disputed)` when $INSUNITS and the text
   heights disagree. -> Ask mm or m; set `files[].scale` (mm 0.001, m 1).
4. **Drawn at 1:100 in metres** (a 30 m plate drawn 0.3 units) -> scale 100.
   Validation rejects scale > 1: put `scale: 100` only after asking, and edit
   the check (rare; say so to the user).
3b. **Header says mm, text says metres** (a template's `$INSUNITS` left at mm
   on a metre drawing) -> inspect takes whichever unit makes the set
   building-sized and says "took the text heights". Still confirm with the user.
5. **Corrupt DXF** -> `pp.read` recovers it and prints "needed recovery".
   Check the previews closely afterwards.
6. **Several files** -> pass all to inspect; each sheet keeps its `file` index.
   Plans in separate files are usually at one origin: alignment then finds
   shift (0, 0) and says "matched N corners".

## Sheets

7. **All drawings inside one big border** -> inspect descends into the border
   when it holds several framed drawings. If it still sees one sheet, the
   inner drawings have no frames: re-run inspect with the border layer turned
   off in the file, or set each sheet's `frame` by hand (metres, from the
   overview picture: the axes are the file's own coordinates times `scale`).
8. **No frames at all** -> sheets come from clusters of linework (4 m gap);
   titles within 12 m are pulled in. Two drawings closer than 4 m merge: set
   their `frame`s by hand.
9. **A sheet's title not recognised** (non-English, abbreviations like
   "TYP. FLR.") -> kind `other` or `plan` with no floor. Ask which floor it is.
10. **One plan drawn twice** (a furniture layout and a working plan) -> draft
    keeps the one with more linework and marks the other `other` with a note.
    Swap them if the user prefers the other.
11. **Key plans, details, schedules, area diagrams** -> kind `other`: ignored.
12. **A typical plan for a range** ("TYPICAL 2ND-10TH & 12TH FLOOR PLAN") ->
    one plan sheet, many levels pointing at it (`plan: "typ2"`). Check the
    level list covers every floor in the range.

## Layers

13. **Walls on layer 0 inside blocks** -> taken as the block reference's
    layer (as CAD shows them). If a block's reference sits on layer 0 too, map
    `"0"` to its group only when 0 holds nothing else.
14. **Everything on one layer** -> map it to `wall`. Outlines still work, the
    drawing loses its line weights, and stretch lines are chosen by walls only.
15. **Hatches** are not read (they are fills). Columns drawn only as hatches
    lose their outline: map the column outline layer, or the hatch boundary
    layer if there is one.
16. **Car blocks** (CAR, PARKING in the block name) are drawn as their box.
17. **Text layers mapped to a group** -> text is not linework; mapping a text
    layer does nothing. Labels come from all texts 0.08-0.6 m high.
18. **Dimensions** are ignored (DIMENSION entities are not exploded).

## Alignment of plans

19. **"frame position (only N corners matched)"** -> the plan's columns /
    walls did not match the reference: a basement wider than the tower, a
    terrace with few walls, a roof structure. -> Look at the preview. Often
    fine (plans are placed the same in every frame). If shifted, set
    `align.shifts.<plan> = [dx, dy]`. If it is the column layer missing, map it.
20. **A grid of identical bays** can match one bay off. The scorer prefers the
    frame position and (0, 0) on ties; check that the preview's outline box
    matches the reference floor's.
21. **Rotated plans** (a wing drawn at 30°) -> not supported: plans must share
    one orientation. Ask for the set rotated to the grid, or stop.
22. **Mirrored plan** (a flipped typical) -> not supported; ask.
23. **Several towers on one podium** -> one app per tower. For a whole site,
    the Basant Park site app is the pattern (not this skill).

## Outlines and areas

24. **Outline is the plot** (ground floor drawn with its compound wall) ->
    extract clips to the tower +10 m and warns. Check the preview; set the
    sheet's `clip` if needed.
25. **Outline is one room / tiny** -> walls do not close (gaps > 0.65 m) or
    walls are on unmapped layers. -> Map more layers (windows, railings,
    columns close gaps); or a `clip`.
26. **Curved façades** (arcs, bulged polylines) are flattened to 5 cm chords:
    areas are exact to < 0.1 %. They stretch with the façade like any line.
27. **Marked areas** (FSI, refuge, rehab polylines) only count when their layer
    is mapped as `area:<use>` and they are closed polylines.

## Elevations and sections

28. **No level texts** -> RL 0 is taken at the drawing's bottom: almost always
    wrong. Ask for ±0.00's position (`z0`).
29. **Level texts in feet, or "FFL 100.00" datum systems** (RL 100 = ground) ->
    the RLs come out 100 m up. -> Set every level's `rl` as given and the
    ground at its stated value (the engine only needs consistent RLs), or ask.
30. **View width does not match the plan** ("body is X m wide") -> wrong
    `axis`, a section through only part of the building, or a view with a big
    neighbouring building drawn in. Check the preview; set `axis`, `offset`.
31. **Mirrored view** (the core on the wrong side) -> set `flip: true`.
32. **Partial sections** (a wall section, a spot section) -> titles with SPOT /
    WALL SECTION / DETAIL are set `other` by draft. Sections through only part
    of the building warn "body is X m wide"; if extract also ASKs their axis
    (too few edges to tell), set them `other` unless the user needs them.
32b. **Square-ish buildings** -> width cannot tell a section's axis; extract
    matches the view's vertical lines to the plan's edges along x and y and
    reports "axis x by matching edges (763 vs 229)". It only asks when the two
    are within 30 %.
32c. **RL written in a plan title** ("OHT FLOOR PLAN @ + 55.72M") -> that is
    the plan's RL, and it wins over the section's level texts.
33. **Elevations drawn at a different scale from the plans** -> not supported
    (all sheets must share the file's scale).

## Levels

34. **Two plans for one RL** (mezzanine, split level) -> give the mezzanine its
    own level with its RL; zones still go bottom to top.
35. **Refuge floor not titled refuge** -> ask; set its zone `refuge` (its
    layout gets a refuge unit).
36. **Podium / stilt floors** -> zone `podium`. They are numbered with the
    floors but not cut into units unless `cutPodium: true`.
37. **More than 99 floors** -> floor words (plan titles, the approval set and
    its checker) run to the ninety-ninth; above that titles fall back to "100TH". Tell the user.
38. **Typical floor removed down to one** -> the app keeps one floor drawn
    from the typical plan, so a floor can always be added back.

## Cores and units

39. **Cores not found** (stairs on a wall layer, no `stair` mapping) -> scaffold
    finds none; units then cover the whole plate. Read the core boxes off the
    plan preview and set `cores` (kind `stair`, `lift`, `lobby`, `toilet`,
    `shaft`, `carlift` or `core`).
40. **A unit came out empty** (it fell inside a core) -> scaffold merges it into
    a neighbour; the README lists the units made. Ask if the count matters.
41. **Odd plate shapes** (L, U, courtyard) -> units still clip to the outline
    exactly; a unit may come out in two pieces. Set `layouts` by hand if the
    user wants a specific split (see the schema).

## Running the scripts

46. **Python dies with no traceback** (exit -1073741819 / 0xC0000005, or
    "Illegal instruction") -> a native crash. Re-run once with
    `python -X faulthandler`. If it passes, it was the machine (memory); if it
    dies at the same line every time, it is a bug: report the traceback.
    Splines are read from their fit/control points and car-block boxes are
    computed in Python because ezdxf's native code crashed on a real set.
47. **Python exits 75** -> a local memory guard stopped it (RAM too full).
    Wait for memory to free and re-run; never disable the guard.
48. **Big sets** (a 68 MB DXF, 400 k segments, 44 sheets) take about a minute
    for inspect and two for extract; run them in the background.

## Browser

42. **Blank page, "DW_DRAWINGS is not defined"** -> opened as a file, or
    `data/drawings.js` missing. Use the server.
43. **Old version shows after a rebuild** -> the server sends no-cache; a hard
    reload (Ctrl+Shift+R) fixes a stale tab. A saved session from an older
    drawing set is dropped automatically (its `sig` differs).
44. **3D is blank** -> WebGL off / no internet for three.js (loaded from
    jsdelivr). Plans and sections still work.
45. **Excel export fails offline** -> SheetJS loads from jsdelivr on first use.

## Known limits (tell the user)

- One building per app; plans must share one orientation and scale.
- Stretch lines are one per axis for the whole building (basements included);
  units can push their own façade on typical floors.
- The approval set is a starting point for PreDCR (plot, road, setbacks,
  parking are not in a building's drawing set): finish it in PreDCR.
- Site context shows where the ground plan draws it; it is not aligned in from
  a separate site plan.
