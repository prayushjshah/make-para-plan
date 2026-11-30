"""Step 5 - build the app folder: the template, building.js from project.json,
the approval module, the server, the README.

    python -P scripts/scaffold.py <work_dir>/project.json <app_dir>

Run extract.py first (it writes <app_dir>/data/drawings.js). Anything set to
"auto" in project.json (stretch lines, cores, unit layouts) is worked out here
from the drawn reference plan, and written back to <work_dir>/project.resolved.json
so the user can see and change it.
"""
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ppcore as pp  # noqa: E402

TEMPLATE = os.path.join(pp.SKILL, "template")


def read_drawings(app):
    p = os.path.join(app, "data", "drawings.js")
    if not os.path.isfile(p):
        sys.exit("No %s: run extract.py first." % p)
    s = open(p, encoding="utf-8").read()
    i = s.index("window.DW_DRAWINGS = ") + len("window.DW_DRAWINGS = ")
    return json.loads(s[i:].rstrip().rstrip(";")), hashlib.md5(s.encode("utf-8")).hexdigest()[:12]


def segs(plan, groups):
    out = []
    for g in groups:
        a = plan["groups"].get(g, [])
        out += [(a[i], a[i + 1], a[i + 2], a[i + 3]) for i in range(0, len(a), 4)]
    return out


def auto_cores(DR, refp):
    """Stairs and lifts of the reference plan, as boxes; kind from the room
    labels inside (LIFT / STAIR / TOILET / LOBBY / SHAFT)."""
    ol = refp["outline"]
    poly = pp.Polygon(ol).buffer(0)
    boxes = []
    for s in segs(refp, ["stair"]):
        x0, x1 = sorted((s[0], s[2]))
        y0, y1 = sorted((s[1], s[3]))
        if poly.contains(pp.shapely_geometry.Point((x0 + x1) / 2, (y0 + y1) / 2)):
            boxes.append((x0, y0, x1, y1))
    cl = pp.cluster_boxes(boxes, 0.6)
    plate = poly.area
    out = []
    for x0, y0, x1, y1, n in cl:
        a = (x1 - x0) * (y1 - y0)
        if n < 6 or a < 5 or min(x1 - x0, y1 - y0) < 1.4 or a > 0.3 * plate:
            continue
        labs = " ".join(t for x, y, t in refp.get("labels", []) if x0 <= x <= x1 and y0 <= y <= y1).upper()
        kind = "lift" if re.search(r"LIFT|ELEV", labs) and not re.search(r"STAIR", labs) else "stair" if re.search(r"STAIR|STAIRCASE", labs) and not re.search(r"LIFT", labs) else "core"
        out.append({"box": [round(x0, 2), round(y0, 2), round(x1, 2), round(y1, 2)], "kind": kind, "name": kind.title() + " %d" % (len(out) + 1)})
    return out


def auto_stretch(DR, used, refp, cores):
    """Stretch lines (one x, one y) where they cut the fewest columns, stairs,
    doors, windows and cores across every used plan; near the middle on a tie."""
    ol = refp["outline"]
    X0, X1 = min(p[0] for p in ol), max(p[0] for p in ol)
    Y0, Y1 = min(p[1] for p in ol), max(p[1] for p in ol)
    np = pp.np
    heavy = ["col", "stair", "open", "car"]
    res = {}
    for axis, lo, hi in (("x", X0, X1), ("y", Y0, Y1)):
        k = 0 if axis == "x" else 1
        span = hi - lo
        umin, umax, wt = [], [], []
        for pid, w in used.items():
            p = DR["plans"][pid]
            for g in heavy + ["wall"]:
                a = np.asarray(p["groups"].get(g, []), float).reshape(-1, 4)
                if not len(a):
                    continue
                u1, u2 = (a[:, 0], a[:, 2]) if k == 0 else (a[:, 1], a[:, 3])
                par = np.abs(u1 - u2) < 0.01  # a line along the stretch line would be cut in two
                umin.append(np.minimum(u1, u2) - 0.15)
                umax.append(np.maximum(u1, u2) + 0.15)
                wt.append(w * (np.full(len(a), 3.0) if g in heavy else np.where(par, 2.0, 0.05)))
        umin = np.concatenate(umin) if umin else np.zeros(0)
        umax = np.concatenate(umax) if umax else np.zeros(0)
        wt = np.concatenate(wt) if wt else np.zeros(0)
        best = None
        for i in range(201):
            v = lo + span * (0.25 + 0.5 * i / 200)
            cost = float(wt[(umin < v) & (umax > v)].sum())
            for c in cores:
                b = c["box"]
                if b[k] - 0.3 < v < b[k + 2] + 0.3:
                    cost += 400
            cost += abs(v - (lo + hi) / 2) / span * 2  # gently prefer the middle
            if not best or cost < best[0]:
                best = (cost, v)
        res[axis] = round(best[1], 2)
    return res


def auto_layout(n, st, plate, word, use):
    """n units around the cores, on the stretch lines (and more x lines for n > 4)."""
    x0, x1, y0, y1 = plate["x0"], plate["x1"], plate["y0"], plate["y1"]
    wide = (x1 - x0) >= (y1 - y0)
    n = max(1, int(n))
    if n == 1:
        xs, ys, cells = [], [], [[0]]
    elif n == 2:
        xs, ys, cells = ([st["x"]], [], [[0, 1]]) if wide else ([], [st["y"]], [[0], [1]])
    elif n == 3:
        xs, ys, cells = ([st["x"]], [st["y"]], [[0, 1], [0, 2]]) if wide else ([st["x"]], [st["y"]], [[0, 1], [2, 1]])
    elif n == 4:
        xs, ys, cells = [st["x"]], [st["y"]], [[0, 1], [3, 2]]
    else:
        cols = math.ceil(n / 2)
        if wide:
            xs = [round(x0 + (x1 - x0) * j / cols, 2) for j in range(1, cols)]
            ys = [st["y"]]
            bottom = list(range(cols))
            top = list(range(n - 1, cols - 1, -1))
            if len(top) < cols:
                top = top + [top[-1]] * (cols - len(top))
            cells = [bottom, top]
        else:
            ys = [round(y0 + (y1 - y0) * j / cols, 2) for j in range(1, cols)]
            xs = [st["x"]]
            cells = [[r, n - 1 - r if n - 1 - r >= cols else r] for r in range(cols)]
    k = 1 + max(v for row in cells for v in row)
    return {"xs": xs, "ys": ys, "cells": cells, "units": [{"name": "%s %d" % (word, i + 1), "use": use} for i in range(k)]}


def prune(lay, areas, min_area=3.0):
    """Units with (almost) no floor: their cells go to a neighbour."""
    dead = [u["k"] for u in areas if u["area"] < min_area]
    if not dead or len(dead) == len(lay["units"]):
        return False
    live = [u["k"] for u in areas if u["area"] >= min_area]
    for k in dead:
        for r, row in enumerate(lay["cells"]):
            for c, v in enumerate(row):
                if v == k:
                    nb = [lay["cells"][rr][cc] for rr, cc in ((r, c - 1), (r, c + 1), (r - 1, c), (r + 1, c))
                          if 0 <= rr < len(lay["cells"]) and 0 <= cc < len(row) and lay["cells"][rr][cc] in live]
                    lay["cells"][r][c] = nb[0] if nb else live[0]
    keep = sorted(set(v for row in lay["cells"] for v in row))
    new = {k: i for i, k in enumerate(keep)}
    lay["cells"] = [[new[v] for v in row] for row in lay["cells"]]
    lay["units"] = [lay["units"][k] for k in keep]
    word = re.sub(r"\s*\d+$", "", lay["units"][0]["name"]) if lay["units"] else "Unit"
    for i, u in enumerate(lay["units"]):
        if re.match(r"^%s \d+$" % re.escape(word), u["name"]):
            u["name"] = "%s %d" % (word, i + 1)
    return True


def write_building(app, B):
    js = ("// The building model, written by make-para-plan scripts/scaffold.py from project.json.\n"
          "// Everything the drawings need to follow an edit lives here; the drawn linework\n"
          "// (data/drawings.js) is never changed, only re-mapped through it.\n"
          "// Building frame: x east (right on the plans), y north (up), metres, origin at the\n"
          "// reference floor's outline corner; z = RL above +-0.00.\n"
          "// Safe to edit by hand: names, cores, layouts, stretch lines, limits. Then run\n"
          "//   node tests/engine.test.js\n"
          "window.DW_BUILDING = " + json.dumps(B, indent=1, ensure_ascii=False) + ";\n")
    with open(os.path.join(app, "js", "building.js"), "w", encoding="utf-8") as f:
        f.write(js)


def node_units(app):
    r = subprocess.run(["node", os.path.join(app, "tools", "units_check.js")], capture_output=True, text=True, encoding="utf-8")
    if r.returncode:
        sys.exit("units_check failed:\n" + r.stderr[-3000:])
    return json.loads(r.stdout)


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    pj, app = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
    work = os.path.dirname(pj)
    P = pp.load_json(pj)
    DR, sig = read_drawings(app)
    # ------------------------------------------------------------ template
    for sub in ("js", "css", "tests", "tools"):
        src = os.path.join(TEMPLATE, sub)
        for root, _, files in os.walk(src):
            rel = os.path.relpath(root, TEMPLATE)
            os.makedirs(os.path.join(app, rel), exist_ok=True)
            for f in files:
                if f == "building.js" and rel == "js":
                    continue
                shutil.copy(os.path.join(root, f), os.path.join(app, rel, f))
    shutil.copy(os.path.join(TEMPLATE, "index.html"), os.path.join(app, "index.html"))
    for f in ("approval.js", "approval_template.js"):
        shutil.copy(os.path.join(pp.LIB, "approval", f), os.path.join(app, "js", f))
    os.makedirs(os.path.join(app, "tools", "approval"), exist_ok=True)
    for f in ("check.py", "RULEBOOK.md"):
        shutil.copy(os.path.join(pp.LIB, "approval", f), os.path.join(app, "tools", "approval", f))
    # ------------------------------------------------------------ model
    levels = []
    for l in P["levels"]:
        e = {"id": l["id"], "zone": l["zone"]}
        if l.get("name"):
            e["name"] = l["name"]
        for k in ("top", "terrace", "noPlan"):
            if l.get(k):
                e[k] = True
        levels.append(e)
    ref = P.get("ref") or P.get("typical")
    refp = DR["plans"][next(l for l in P["levels"] if l["id"] == ref)["plan"]]
    used = {}
    for l in P["levels"]:
        if l.get("plan") and l["zone"] not in ("roof",):
            used[l["plan"]] = 3.0 if l["id"] == ref else (1.0 if l["zone"] in ("typical", "refuge") else 0.4)
    cores = P["cores"] if P.get("cores") not in (None, "auto") else auto_cores(DR, refp)
    cores = [c if isinstance(c, dict) else {"box": c, "kind": "core", "name": "Core"} for c in cores]
    stretch = P["stretch"] if isinstance(P.get("stretch"), dict) else auto_stretch(DR, used, refp, cores)
    ol = refp["outline"]
    plate = {"x0": min(p[0] for p in ol), "x1": max(p[0] for p in ol), "y0": min(p[1] for p in ol), "y1": max(p[1] for p in ol)}
    word, use = P.get("unitWord", "Unit"), P.get("unitUse", "office")
    if isinstance(P.get("layouts"), dict):
        layouts = P["layouts"]
    else:
        n = (P.get("units") or {}).get("typical", 4)
        layouts = {"typical": auto_layout(n, stretch, plate, word, use)}
        if any(l["zone"] == "refuge" for l in P["levels"]):
            r = json.loads(json.dumps(layouts["typical"]))
            r["units"][-1] = {"name": "Refuge", "use": "refuge"}
            layouts["refuge"] = r
    B = {
        "name": P["name"], "client": P.get("client", ""), "architect": P.get("architect", ""),
        "slug": P.get("slug") or pp.slugify(P["name"]), "use": P.get("use", "office"),
        "unitUse": use, "unitWord": word, "sig": sig,
        "anchor": P["anchor"], "cut": P.get("cut", 2.6),
        "stretch": stretch, "grow": {"E": 0, "W": 0, "N": 0, "S": 0},
        "limits": P.get("limits") or {"grow": [-4, 8], "h": [2.7, 6.0]},
        "levels": levels, "cores": cores, "layouts": layouts,
        "typical": P["typical"], "cutPodium": bool(P.get("cutPodium")),
    }
    if P.get("approvalSection"):
        B["approvalSection"] = P["approvalSection"]
    write_building(app, B)
    # drop units that got no floor, then write again
    for _ in range(4):
        U = node_units(app)
        changed = False
        for key, info in U["layouts"].items():
            if info and prune(B["layouts"][key], info["units"]):
                changed = True
        if not changed:
            break
        write_building(app, B)
    U = node_units(app)
    # ------------------------------------------------------------ server, readme
    port = int(P.get("port", 8790))
    srv = open(os.path.join(TEMPLATE, "tools", "serve.py"), encoding="utf-8").read()
    srv = re.sub(r"else \d+", "else %d" % port, srv).replace("(default 8769)", "(default %d)" % port).replace("Building on", "%s on" % P["name"].replace('"', ""))
    with open(os.path.join(app, "tools", "serve.py"), "w", encoding="utf-8") as f:
        f.write(srv)
    shutil.copy(pj, os.path.join(app, "tools", "project.json"))
    resolved = dict(P)
    resolved.update({"stretch": stretch, "cores": cores, "layouts": B["layouts"]})
    pp.write_json(os.path.join(work, "project.resolved.json"), resolved)
    readme = README.format(name=P["name"], port=port, source=DR["source"], nplans=len(DR["plans"]), nviews=len(DR["views"]),
                           nlevels=len(P["levels"]), stretch="x %.2f, y %.2f" % (stretch["x"], stretch["y"]),
                           cores=", ".join("%s (%s)" % (c["name"], c["kind"]) for c in cores) or "none found",
                           units=", ".join("%s %.1f m2" % (u["name"], u["area"]) for u in ((U["layouts"].get("typical") or {}).get("units") or [])))
    with open(os.path.join(app, "README.md"), "w", encoding="utf-8") as f:
        f.write(readme)
    print("app ->", app)
    print("  stretch lines", stretch)
    print("  cores", [(c["name"], c["kind"], c["box"]) for c in cores])
    for key, info in U["layouts"].items():
        if info:
            print("  layout %-8s on %-6s outline %8.2f m2: %s" % (key, info["level"], info["outline"], ", ".join("%s %.1f" % (u["name"], u["area"]) for u in info["units"])))
    print("next: python -P scripts/verify_app.py", app)


README = """# {name}: the drawing set, linked and live

Made with the **make-para-plan** skill from `{source}`.
{nplans} plans, {nviews} elevations / sections, {nlevels} levels, all in one building model:
drag a façade, a floor height or a unit divider anywhere and every drawing, the 3D model
and the area statements follow.

## Run

```
python tools/serve.py            # http://localhost:{port}/
node tests/engine.test.js        # the engine against this drawing set
```

Open the page from the server (not as a file): the browser needs http to load the scripts.

## What was set up

- Stretch lines (each façade moves on its own beyond them): {stretch}
- Cores (no unit owns them): {cores}
- Typical floor units: {units}

All of it lives in `js/building.js` and can be edited by hand; `tools/project.json` is the
input the set was made from. To rebuild after a drawing change, run the skill's
`extract.py tools/project.json .` and `scaffold.py` again.

## Exports (menu)

- Whole drawing set (.dxf): every drawing on a grid, with the statement tables
- Numbers (.xlsx)
- Approval drawing set (MCGM PreDCR .dxf) - check with `python -P tools/approval/check.py <file>`
- Model (.json), current drawing (.dxf), view (.png)

## Layers

Every app made this way draws and exports on the same layer names (`DW-WALL`, `DW-COL`,
`DW-OPEN` ... from the shared Pivot drawing standard), so sets from different buildings
line up layer for layer.
"""

if __name__ == "__main__":
    main()
