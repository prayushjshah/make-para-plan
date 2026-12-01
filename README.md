# make-para-plan

An agent skill that turns a building's architectural drawing set (DXF plans,
sections, elevations) into a **live, linked parametric web app** for that
building, the way the Bandra, Dhuruwadi (Prabhadevi) and Basant Park apps were
made by hand.

<!-- demo-gif:start -->
<p align="center">
  <img src="docs/demo.gif" alt="A make-para-plan app: dragging a façade and a floor line updates the plan, section, 3D model and area totals together; adding typical floors; then the area statement" width="100%">
</p>
<!-- demo-gif:end -->

In the app every drawing, the 3D model and the area statements move together
when you edit:

- a façade (push any side in or out)
- a floor height (one floor, or every typical floor)
- the typical floors (add or remove one: the floors above renumber)
- the units on a floor (split, merge, resize, change use, type an area)

It exports the whole drawing set (DXF), the numbers (Excel) and an MCGM PreDCR
approval set. Nothing is generated from nothing: the app shows the architect's
own linework, re-mapped live through the edits.

**Live demo** (built in CI from the synthetic test tower, no client data):
`https://<your-user>.github.io/make-para-plan/`

## Use it

1. Install the skill (Windows: double-click `install.bat`, or copy this folder to
   `%USERPROFILE%\.claude\skills\make-para-plan`; macOS/Linux:
   `~/.claude/skills/make-para-plan`).
2. In Claude Code type `/make-para-plan` (or ask "make the webapp for this
   building" and give it the DXF).
3. It asks its questions first (files, app folder and port, name, use, units
   per floor, drawing units, level heights, front), runs the pipeline, asks
   about anything it is unsure of, and hands over a URL.

Any model that can run shell commands and follow `SKILL.md` can do it: each
step is a small script that either passes or prints exactly what to ask.

## The pipeline

| Step | Script | Writes |
|---|---|---|
| 1 Inspect | `scripts/inspect_dxf.py WORK file.dxf ...` | `inspect.md`, `overview_*.png` (sheets boxed and numbered) |
| 2 Draft | `scripts/draft_project.py WORK --name ... --use ...` | `project.json` + the questions for the user |
| 3 Validate | `scripts/validate_project.py WORK/project.json` | exit 0 ready, 1 errors, 2 questions left |
| 4 Extract | `scripts/extract.py WORK/project.json APP` | `APP/data/drawings.js`, previews to check |
| 5 Scaffold | `scripts/scaffold.py WORK/project.json APP` | the app: template + `js/building.js` |
| 6 Verify | `scripts/verify_app.py APP` | engine tests, every export, PreDCR check |

All facts about a building live in `project.json` (see
`reference/project-schema.md`); the app template is never edited per project.

## Files

- `SKILL.md` - the steps the agent follows. `INTAKE.md` - what to ask and why.
  `EDGE_CASES.md` - 48 things real drawing sets do, how they show, what to do.
- `scripts/` - the pipeline; `ppcore.py` is the shared DXF/geometry code.
- `template/` - the app every building gets (plain JS, no build step).
- `lib/standard.json` - the shared Pivot layer standard; `lib/approval/` - the
  PreDCR generator, its checker and RULEBOOK.md.
- `tests/` - `make_fixtures.py` draws four synthetic drawing sets with known
  answers; `run_all.py` runs the whole pipeline on each and checks the answers.

## Requirements

Python 3.9+ with `ezdxf numpy opencv-python-headless shapely`, and Node.js 16+.
`python -P scripts/check_env.py` checks them (it installs nothing).

```
python -m pip install -r requirements.txt
```

## Tests

```
npm test            # = python -P tests/run_all.py
```

Builds the four fixtures (metres with sheet frames; millimetres with no frames,
column blocks and a curved façade; one file per plan, residential; plans only)
and runs inspect -> draft -> validate -> extract -> scaffold -> verify on each,
then checks RLs, outlines, plan alignment, view axes and RL 0 against the known
truth. About a minute.

`START.bat` runs the tests and opens the demo app built from the test tower at
http://localhost:8790/.
