---
name: make-para-plan
description: Turn a set of architectural drawings (DXF plans, sections, elevations) into a live, linked parametric web app for that building, like the Bandra / Dhuruwadi (Prabhadevi) / Basant Park apps. Every drawing, the 3D model and the area statements move together when a façade, a floor height, a typical floor or an office/flat unit is edited, and the app exports the whole drawing set, the numbers (Excel) and an MCGM PreDCR approval set. Use when the user runs /make-para-plan, or asks to make a building's drawings editable, linked or parametric, or to "make the webapp for this building".
---

# make-para-plan

Builds `<APP>/`: a self-contained web app (plain JS, no build step) for one
building, from its DXF drawing set. Nothing is generated from nothing: the
app shows the architect's own linework, re-mapped live through the edits.

You (the agent) run small scripts in order. **Each script prints what it found
and what is uncertain; you show that to the user, ask, fix `project.json`, and
only go on when the script passes.** Never guess a fact the scripts flag:
ask. The scripts do the geometry; your job is checking and asking.

Paths below: `SK` = this skill's folder (the folder holding this SKILL.md).
`WORK` = a work folder for this building (default `<APP>/_work`).
Run Python as `python -P` (the scripts add their own folder to the path).

## 0. Before anything: ask (do not skip)

Ask these in **one** message (AskUserQuestion if you have it), with the
defaults shown, then wait. See `INTAKE.md` for why each matters and how to
read the answers.

1. **Drawing files** - full paths to the DXF(s). DWG/PDF is not read: ask for a
   DXF export (model space, xrefs bound). Several files are fine.
2. **Where to make the app** - folder (default: next to the DXF, named
   `<BUILDING>_LIVE`), and a port (default 8790; must not be in use).
3. **Building name**, client, architect (for titles; blanks are fine).
4. **Use**: office / residential / retail / mixed (sets units: Office / Flat / Shop).
5. **Units per typical floor** (default 4). Any can be split, merged, resized later.
6. **Units of the drawing**, if they know (mm or m). The script also guesses.
7. **Level heights** they know: ground RL, typical floor-to-floor, roof RL -
   only needed if the drawings have no section with level marks.
8. **Which way is the front** (default: the bottom of the plans).

Check the environment once: `python -P SK/scripts/check_env.py` (installs
nothing; prints the pip line if a package is missing).

## 1. Inspect the drawings

```
python -P SK/scripts/inspect_dxf.py WORK file1.dxf [file2.dxf ...] [--scale 0.001]
```
Read `WORK/inspect.md` and **look at** `WORK/overview_*.png` (each sheet is boxed
and numbered). Confirm with the user: the sheets found, which are plans /
sections / elevations, and the scale. Stop if inspect warns that model space is
empty (the set is in paper space or xrefs - ask for a bound, model-space DXF).

## 2. Draft the project

```
python -P SK/scripts/draft_project.py WORK --name "<name>" --use office
```
It writes `WORK/project.json` and prints **QUESTIONS FOR THE USER**. Ask every
one (batch them), then edit `project.json` with the answers. Field reference:
`reference/project-schema.md`. Typical edits:
- `layers`: map each CAD layer to a group (`wall`, `col`, `open`, `stair`, `car`,
  `void`, `fin`, `rail`, `hidden`, `cut`, `elev`, `level`, `misc`), to
  `area:<use>` for marked area polylines, or `null` to leave it out.
- `levels`: bottom to top, each `{id, name, zone, rl, plan}`; `zone` is
  `basement | ground | podium | typical | refuge | roof`; a roof structure
  (LMR, tank) gets `"top": true`; the terrace `"terrace": true`; the last
  level is usually `{"id": "roof", "zone": "roof", "noPlan": true, "rl": ...}`.
- floors that share one drawn TYPICAL plan all point `plan` at that sheet id.
- `typical` (the floor copied when one is added) and `ref` (the plan all
  others align to; normally the same).
- `units.typical`: the unit count the user gave.

## 3. Validate

```
python -P SK/scripts/validate_project.py WORK/project.json
```
Exit 0 = ready. Exit 1 = errors: fix them. Exit 2 = questions left: ask, fix,
re-run. Do not extract until it exits 0 (or the user explicitly accepts the
listed assumptions - then clear `questions` and set `rlFrom` to `"user"`).

## 4. Extract (drawings -> one building frame)

```
python -P SK/scripts/extract.py WORK/project.json <APP>
```
Writes `<APP>/data/drawings.js`, `WORK/extract_report.json`, and
`WORK/preview/plan_*.png`, `view_*.png`. **Open and look at every preview**:
- plans: the red outline hugs the building (not the plot, not a single room);
  `how` says "matched N corners" (good) or "frame position" (CHECK: it may be
  shifted; set `align.shifts.<plan>: [dx, dy]` in metres, or fix the layer map).
- views: the blue level lines sit on the slabs; the green plan edges line up
  with the building's sides. Wrong side? set the view's `flip`. Wrong width?
  set `axis`. Lines off by a constant height? set `z0` (sheet y of ±0.00, metres).
Exit 2 = it printed ASK lines: ask, fix `project.json`, re-run.

## 5. Scaffold the app

```
python -P SK/scripts/scaffold.py WORK/project.json <APP>
```
Copies the template, writes `<APP>/js/building.js` (stretch lines, cores and
unit layouts worked out from the reference plan when `auto`), the server, the
README, and `WORK/project.resolved.json`. Show the user the printed stretch
lines, cores and units; if a core is missing or wrong, put explicit `cores`
in `project.json` (boxes in building metres, from the plan preview) and re-run.

## 6. Verify (must pass)

```
python -P SK/scripts/verify_app.py <APP>
```
Runs the engine tests, every export, opens the DXFs, and runs the PreDCR
checker on the approval set. **Do not hand over an app that fails this.** A
failing test names the level / unit / file; fix `project.json` and re-run
steps 4-6 (they are repeatable and overwrite cleanly).

## 7. Open it and check by hand

Start `python <APP>/tools/serve.py` (or the preview tool with a launch config
running it). In the browser:
1. No errors in the console. The title shows the building name.
2. **Linked** view: plan, elevation, section, 3D all drawn (no blank pane).
3. Drag a plan's east arrow out 2 m: the plan, elevation/section and 3D all
   widen; the KPI area rises. Undo (Ctrl+Z) puts it back.
4. Pick a typical floor in **Model**, raise its height: floors above rise.
5. Add a typical floor: floor count +1, plan titles renumber.
6. A typical floor's units: split one, merge it back, type an area.
7. Export -> Whole drawing set, Approval set, Numbers: files download.
Report what you checked, with a screenshot of the Linked view.

## 8. Hand over

Tell the user: the URL, the folder, what was set up (stretch lines, cores,
units), every assumption still in `project.json` (assumed RLs, guessed axes),
and what the app cannot do (see `EDGE_CASES.md` -> Known limits). Offer to add
the launch config, or to fix anything they spot.

## Rules

- Never invent dimensions, RLs or layers. Unknown -> ask. A guess the user
  accepted is recorded in `project.json` (`rlFrom: "user"`).
- Never edit the template's `engine.js` / `segments.js` / `sheets.js` per
  project. Project facts go in `project.json` -> `building.js`. If the template
  truly cannot handle a building, say so and stop rather than patching around.
- Re-run from step 4 after any change to `project.json`; the scripts overwrite.
- Keep the user's DXFs untouched (scripts only read them).
- Big sets (> 200 MB DXF, > 2 M segments) are slow; tell the user and run in
  the background.
- Read `EDGE_CASES.md` before step 1 if the set is unusual (rotated plans,
  several towers, curved buildings, plans in separate files, mm units).

## Files

- `scripts/` the pipeline (inspect, draft, validate, extract, scaffold, verify), `ppcore.py` shared code
- `template/` the app every building gets (do not edit per project)
- `lib/standard.json` the shared Pivot layer standard (groups, DXF layer names, uses, keywords)
- `lib/approval/` the PreDCR approval generator, its checker and RULEBOOK.md
- `tests/run_all.py` end-to-end tests on synthetic sets with known answers:
  `python -P SK/tests/run_all.py` (run after changing anything in this skill)
- `INTAKE.md`, `EDGE_CASES.md`, `reference/project-schema.md`
