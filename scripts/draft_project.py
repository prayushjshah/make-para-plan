"""Step 2 - turn inspect.json into a first project.json, and list what to ask.

    python -P scripts/draft_project.py <work_dir> [--name "Tower A"] [--use office|resi|retail|mixed]

Reads <work_dir>/inspect.json, writes <work_dir>/project.json and prints the
open questions (also stored in project.json "questions"). Everything here is a
guess from titles, layer names and level texts: the user confirms it (see
INTAKE.md), then validate_project.py checks it.
"""
import argparse
import os
import re
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ppcore as pp  # noqa: E402

UNIT = {"office": ("office", "Office"), "resi": ("flat", "Flat"), "retail": ("shop", "Shop"), "mixed": ("office", "Unit")}


def level_id(f):
    z, n = f.get("zone"), f.get("no")
    if z == "basement":
        return "b%d" % (n or 1)
    if z == "ground":
        return "gf"
    if z == "podium":
        return "p%d" % (n or 1)
    if z in ("typical", "refuge") and n:
        return "l%d" % n
    if z == "roof":
        return f.get("key") or pp.slugify(f.get("name", "roof")).replace("-", "")[:12] or "roof"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("work")
    ap.add_argument("--name")
    ap.add_argument("--use", choices=list(UNIT))
    a = ap.parse_args()
    R = pp.load_json(os.path.join(a.work, "inspect.json"))
    Q = []  # questions for the user
    files = [{"path": f["path"], "scale": f["scale"]} for f in R["files"]]
    for f in R["files"]:
        if f["scaleHow"] != "given" and ("disputed" in f["scaleHow"] or f["scaleHow"] == "extent"):
            Q.append("units: file %d looks like %g m per drawing unit (%s). Is it drawn in %s?" % (f["index"], f["scale"], "; ".join(f["scaleWhy"]), {0.001: "millimetres", 1.0: "metres", 0.01: "centimetres"}.get(f["scale"], "these units")))
    # ------------------------------------------------------------ layers
    layers = {}
    for L, d in R["layers"].items():
        layers[L] = d["suggest"]
    unmapped = sorted((L for L, d in R["layers"].items() if not d["suggest"] and d["segs"] > 200), key=lambda L: -R["layers"][L]["segs"])
    if unmapped:
        Q.append("layers: these big layers are not mapped to a group (they will not be drawn): %s. Map any that hold walls, columns, doors/windows, stairs or elevation lines." % ", ".join(unmapped[:15]))
    if not any(g == "wall" for g in layers.values()):
        Q.append("layers: no layer looks like WALLS. Which layer(s) hold the walls?")
    # ------------------------------------------------------------ sheets
    sheets, levels, used = [], [], set()
    auto_views = []
    plan_of = {}  # level id -> plan sheet id
    zones = {}
    for s in R["sheets"]:
        sh = {"n": s["n"], "kind": s["kind"], "file": s["file"], "frame": s["frame"], "title": s["title"]}
        if s["kind"] == "plan":
            f = pp.floor_of(s["title"])
            nos = f.get("nos") or []
            if f.get("zone") in ("typical", "refuge") and len(nos) > 1:
                pid = "typ%d" % nos[0]
                for n in nos:
                    lid = "l%d" % n
                    if lid not in plan_of:
                        plan_of[lid] = pid
                        zones[lid] = (f["zone"], "%s floor" % pp.ordinal(n), {})
            else:
                lid = level_id(f)
                if not lid or f.get("zone") is None:
                    sh["kind"] = "other"
                    Q.append("sheet %d '%s': a plan, but of which floor? (set its level, or kind 'other' to leave it out)" % (s["n"], s["title"][:50]))
                    sheets.append(sh)
                    continue
                if lid in plan_of:  # two sheets for one floor: keep the one with more linework
                    prev = next(x for x in sheets if x.get("id") == plan_of[lid])
                    if s["segs"] <= next(z["segs"] for z in R["sheets"] if z["n"] == prev["n"]):
                        sh["kind"] = "other"
                        sh["note"] = "duplicate of sheet %d" % prev["n"]
                        sheets.append(sh)
                        continue
                    prev["kind"] = "other"
                    prev["note"] = "duplicate of sheet %d" % s["n"]
                    prev.pop("id")
                pid = lid
                plan_of[lid] = pid
                extra = {k: True for k in ("top", "terrace") if f.get(k)}
                zones[lid] = (f["zone"], f.get("name") or lid, extra)
            sh["id"] = pid
        elif s["kind"] in ("elevation", "section") and re.search(r"SPOT|WALL SECTION|PART(IAL)? SECTION|DETAIL|TYP(ICAL)?\.? SECTION THROUGH", s["title"].upper()):
            sh["kind"] = "other"
            sh["note"] = "partial section: left out"
        elif s["kind"] in ("elevation", "section"):
            base = re.sub(r"[^a-z0-9]", "", s["title"].lower().replace("elevation", "elev").replace("section", "sec"))[:16] or s["kind"]
            vid = base
            k = 2
            while vid in used:
                vid = "%s%d" % (base, k)
                k += 1
            used.add(vid)
            sh["id"] = vid
            face = s["info"].get("face")
            axis, flip = {"front": ("x", False), "rear": ("x", True), "left": ("y", True), "right": ("y", False)}.get(face, ("auto", False))
            sh.update({"axis": axis, "flip": flip, "z0": "auto", "offset": "auto"})
            if axis == "auto":
                auto_views.append("%s '%s'" % (vid, s["title"][:30]))
        sheets.append(sh)
    if auto_views:
        Q.append("views: for %s the side shown is set by width (axis 'auto': the plan's width or depth, whichever matches). Check each preview after extract; tell me any that look at the building's depth (axis y) or are mirrored (flip)." % ", ".join(auto_views))
    # ------------------------------------------------------------ levels
    order = {"basement": 0, "ground": 1, "podium": 2, "typical": 3, "refuge": 3, "roof": 4}
    def key(lid):
        z = zones[lid][0]
        if z == "basement":
            return (0, -int(lid[1:]))
        if z in ("podium",):
            return (2, int(re.sub(r"\D", "", lid) or 0))
        if z in ("typical", "refuge"):
            return (3, int(lid[1:]))
        if z == "roof":
            return (4, 0 if zones[lid][2].get("terrace") else 1)
        return (order.get(z, 5), 0)
    for lid in sorted(zones, key=key):
        z, name, extra = zones[lid]
        L = {"id": lid, "name": name[0].upper() + name[1:], "zone": z, "plan": plan_of[lid]}
        L.update(extra)
        levels.append(L)
    if not any(l["zone"] == "ground" for l in levels):
        Q.append("levels: no GROUND floor plan was recognised. Which plan is the ground floor (the level heights are measured from)?")
    # RLs from the views' level texts
    found = []
    for s in R["sheets"]:
        if s["kind"] in ("elevation", "section"):
            for x, y, v, t in s["levelTexts"]:
                found.append((v, t))
    byname = {}
    for v, t in found:
        f = pp.floor_of(t)
        lid = level_id(f) if f.get("zone") else None
        if lid and re.search(r"FLOOR|LVL|LEVEL|BASEMENT|TERRACE|GROUND|ROOF", t.upper()):
            byname.setdefault(lid, Counter())[v] += 1
    title_rl = {}
    for sh in sheets:
        if sh.get("kind") == "plan" and sh.get("id"):
            v = pp.rl_value(sh["title"])
            if v is not None:
                title_rl[sh["id"]] = v
    for L in levels:
        if L.get("plan") in title_rl and L["plan"] == L["id"]:
            L["rl"], L["rlFrom"] = title_rl[L["plan"]], "drawing"
        elif L["id"] in byname:
            L["rl"] = byname[L["id"]].most_common(1)[0][0]
            L["rlFrom"] = "drawing"
    # a roof / top RL stated in the views, with no plan of its own: the top level
    if "roof" in byname and "roof" not in zones:
        levels.append({"id": "roof", "name": "Roof", "zone": "roof", "noPlan": True, "rl": byname["roof"].most_common(1)[0][0], "rlFrom": "drawing"})
    vals = sorted({v for v, _ in found})
    rest = [L for L in levels if "rl" not in L]
    if rest and len(vals) >= len(levels) and not any("rl" in L for L in levels):
        # one RL per level, in order (only when the counts match exactly)
        uniq = sorted(set(vals))
        if len(uniq) == len(levels):
            for L, v in zip(levels, uniq):
                L["rl"], L["rlFrom"] = v, "order"
            rest = []
    if rest:
        gf = next((L for L in levels if L["zone"] == "ground"), None)
        if gf is not None and "rl" not in gf:
            drawn = sum(1 for L in levels if L.get("rlFrom") == "drawing")
            gf["rl"], gf["rlFrom"] = 0.0, ("datum" if drawn >= 2 else "assumed")
        # fill gaps by a typical floor height (3.0 m above ground, 3.5 m basements)
        idx = {L["id"]: i for i, L in enumerate(levels)}
        known = [i for i, L in enumerate(levels) if "rl" in L]
        if not known and levels:
            levels[0]["rl"], levels[0]["rlFrom"] = 0.0, "assumed"
            known = [0]
        for i, L in enumerate(levels):
            if "rl" in L:
                continue
            below = max((k for k in known if k < i), default=None)
            above = min((k for k in known if k > i), default=None)
            if below is not None and above is not None:
                t = (i - below) / (above - below)
                L["rl"] = round(levels[below]["rl"] + t * (levels[above]["rl"] - levels[below]["rl"]), 3)
            elif below is not None:
                L["rl"] = round(levels[below]["rl"] + 3.0 * (i - below), 3)
            else:
                L["rl"] = round(levels[above]["rl"] - (3.5 if L["zone"] == "basement" else 3.0) * (above - i), 3)
            L["rlFrom"] = "assumed"
        guessed = [L["id"] for L in levels if L["rlFrom"] == "assumed"]
        if guessed:
            Q.append("levels: no level text found for %s; their RLs are guesses (3.0 m floor to floor). What is each floor's RL, or the typical floor-to-floor height?" % ", ".join(guessed))
    levels.sort(key=lambda L: L["rl"])
    if levels and not any(L.get("noPlan") for L in levels):
        top = levels[-1] if levels else None
        if top:
            Q.append("levels: what is the RL of the roof / top of the building (above %s at +%.2f)? A 'roof' level without a plan will be added at that RL." % (top["id"], top["rl"]))
            levels.append({"id": "roof", "name": "Roof", "zone": "roof", "noPlan": True, "rl": round(top["rl"] + 3.0, 3), "rlFrom": "assumed"})
    # ------------------------------------------------------------ the rest
    typ = [L for L in levels if L["zone"] == "typical"]
    plans_count = Counter(L["plan"] for L in typ)
    typical = None
    if typ:
        p = plans_count.most_common(1)[0][0]
        group = [L for L in typ if L["plan"] == p]
        if len(group) == 1:  # every floor drawn on its own: the middle one
            group = typ
        typical = group[len(group) // 2]["id"]
    else:
        Q.append("levels: no TYPICAL floor found. Which floor's plan is repeated when a floor is added? (or say the building has none)")
    name = a.name or os.path.splitext(os.path.basename(files[0]["path"]))[0] if files else "Building"
    use = a.use or "office"
    if not a.use:
        Q.append("use: is the building office, residential (resi), retail or mixed? (sets the unit name: Office / Flat / Shop)")
    Q.append("units: how many units (offices / flats / shops) per typical floor? (default 4, placed around the cores; any can be split, merged or resized in the app)")
    if any(s["kind"] == "elevation" for s in sheets):
        Q.append("orientation: is the FRONT elevation the face at the BOTTOM of the plans (as drawn)? (used to orient elevations)")
    proj = {
        "schema": 1,
        "name": name, "client": "", "architect": "", "use": use,
        "unitUse": UNIT[use][0], "unitWord": UNIT[use][1],
        "slug": pp.slugify(name), "port": 8790,
        "files": files,
        "layers": layers,
        "sheets": sheets,
        "levels": levels,
        "anchor": next((L["id"] for L in levels if L["zone"] == "ground"), levels[0]["id"] if levels else None),
        "typical": typical, "ref": typical,
        "align": {"method": "auto", "shifts": {}},
        "stretch": "auto", "cores": "auto", "units": {"typical": 4},
        "cut": 2.6, "limits": {"grow": [-4, 8], "h": [2.7, 6.0]}, "cutPodium": False,
        "questions": Q,
    }
    out = os.path.join(a.work, "project.json")
    pp.write_json(out, proj)
    print("wrote", out)
    print("%d sheets (%s), %d levels, typical = %s" % (len(sheets), dict(Counter(s["kind"] for s in sheets)), len(levels), typical))
    print("\nQUESTIONS FOR THE USER (%d):" % len(Q))
    for i, q in enumerate(Q, 1):
        print("  %d. %s" % (i, q))


if __name__ == "__main__":
    main()
