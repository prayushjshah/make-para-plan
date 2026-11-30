"""Step 3 - check project.json before extracting. Prints every problem, and
what to ask the user about it. Exit 0 = ready, 1 = errors, 2 = questions left.

    python -P scripts/validate_project.py <work_dir>/project.json

Checks: required fields, ids, zones, level order and RLs, plan references,
the anchor / typical / ref levels, layer groups, view axes, the unit count.
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ppcore as pp  # noqa: E402

ZONES = {"basement", "ground", "podium", "typical", "refuge", "roof"}
USES = {"office", "resi", "retail", "mixed"}


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    P = pp.load_json(sys.argv[1])
    std = pp.standard()
    E, Q = [], list(P.get("questions") or [])
    req = ["name", "use", "files", "layers", "sheets", "levels", "anchor"]
    for k in req:
        if k not in P or P[k] in (None, "", []):
            E.append("missing '%s'" % k)
    if E:
        return report(E, Q)
    if P["use"] not in USES:
        E.append("use must be one of %s" % sorted(USES))
    if P.get("unitUse") and P["unitUse"] not in std["uses"]:
        E.append("unitUse '%s' is not a standard use %s" % (P["unitUse"], sorted(std["uses"])))
    for i, f in enumerate(P["files"]):
        if not os.path.isfile(f.get("path", "")):
            E.append("file %d not found: %s" % (i, f.get("path")))
        s = f.get("scale")
        if not isinstance(s, (int, float)) or not (1e-5 < s <= 1):
            E.append("file %d scale %r: must be metres per drawing unit (1 = metres, 0.001 = mm)" % (i, s))
    groups = set(std["groups"])
    for L, g in P["layers"].items():
        if g is None:
            continue
        if g.startswith("area:"):
            if g[5:] not in std["uses"]:
                E.append("layer '%s': area kind '%s' is not a standard use" % (L, g[5:]))
        elif g not in groups:
            E.append("layer '%s' -> '%s' is not a standard group %s" % (L, g, sorted(groups)))
    if "wall" not in P["layers"].values():
        E.append("no layer is mapped to 'wall': outlines and areas come from the walls")
    ids = set()
    plan_ids = set()
    for s in P["sheets"]:
        if s.get("kind") not in ("plan", "elevation", "section", "site", "other"):
            E.append("sheet %s: kind '%s'" % (s.get("n"), s.get("kind")))
        if s.get("kind") in ("plan", "elevation", "section"):
            sid = s.get("id")
            if not sid or not re.match(r"^[a-z][a-z0-9_]{0,23}$", sid):
                E.append("sheet %s: id '%s' must be lower-case letters/digits, starting with a letter" % (s.get("n"), sid))
            elif sid in ids:
                E.append("sheet id '%s' used twice" % sid)
            ids.add(sid)
            if s["kind"] == "plan":
                plan_ids.add(sid)
            if s.get("file", 0) >= len(P["files"]):
                E.append("sheet %s: file %s does not exist" % (sid, s.get("file")))
            fr = s.get("frame")
            if fr is not None and (len(fr) != 4 or fr[2] <= fr[0] or fr[3] <= fr[1]):
                E.append("sheet %s: frame must be [x0, y0, x1, y1] in metres" % sid)
            if s["kind"] != "plan":
                if s.get("axis") not in ("x", "y", "auto"):
                    E.append("view %s: axis must be x, y or auto" % sid)
                if s.get("flip") not in (True, False, "auto"):
                    E.append("view %s: flip must be true or false" % sid)
    if not plan_ids:
        E.append("no plan sheets")
    lids, prev = set(), None
    seen_ground = False
    for l in P["levels"]:
        lid = l.get("id")
        if not lid or not re.match(r"^[a-z][a-z0-9_]{0,23}$", lid):
            E.append("level id '%s' must be lower-case letters/digits" % lid)
        if lid in lids:
            E.append("level id '%s' used twice" % lid)
        lids.add(lid)
        if l.get("zone") not in ZONES:
            E.append("level %s: zone '%s' must be one of %s" % (lid, l.get("zone"), sorted(ZONES)))
        if l.get("zone") == "ground":
            seen_ground = True
        if l.get("zone") == "basement" and seen_ground:
            E.append("level %s: a basement above the ground floor (levels go bottom to top)" % lid)
        if not isinstance(l.get("rl"), (int, float)):
            E.append("level %s: rl must be a number (metres above +-0.00)" % lid)
        elif prev is not None and l["rl"] <= prev:
            E.append("level %s: RL %.3f is not above the level below (%.3f): levels go bottom to top" % (lid, l["rl"], prev))
        else:
            if prev is not None and l["rl"] - prev > 12:
                Q.append("level %s is %.2f m above the one below: a missing floor?" % (lid, l["rl"] - prev))
            prev = l["rl"] if isinstance(l.get("rl"), (int, float)) else prev
        if l.get("noPlan"):
            continue
        if not l.get("plan"):
            E.append("level %s has no plan (set plan to a plan sheet id, or noPlan: true)" % lid)
        elif l["plan"] not in plan_ids:
            E.append("level %s: plan '%s' is not a plan sheet id %s" % (lid, l["plan"], sorted(plan_ids)))
        if l.get("rlFrom") == "assumed":
            Q.append("level %s: RL %.2f is assumed - confirm it" % (lid, l["rl"]))
    byid = {l["id"]: l for l in P["levels"] if l.get("id")}
    a = byid.get(P["anchor"])
    if not a:
        E.append("anchor '%s' is not a level" % P["anchor"])
    elif a.get("noPlan"):
        E.append("anchor must be a level with a plan (normally the ground floor)")
    t = P.get("typical")
    if t:
        if t not in byid:
            E.append("typical '%s' is not a level" % t)
        elif byid[t].get("zone") != "typical":
            E.append("typical '%s' must be a level of zone 'typical'" % t)
    r = P.get("ref") or t
    if not r or r not in byid or not byid[r].get("plan"):
        E.append("ref '%s' must be a level with a plan (the plan every other plan aligns to)" % r)
    if not t and any(l.get("zone") == "typical" for l in P["levels"]):
        E.append("there are typical floors but no 'typical' level to copy from")
    n = (P.get("units") or {}).get("typical", 4)
    if not isinstance(n, int) or not 1 <= n <= 24:
        E.append("units.typical must be a whole number 1-24")
    lim = P.get("limits") or {}
    if lim and (lim.get("h", [1, 2])[0] >= lim.get("h", [1, 2])[1] or lim.get("grow", [-1, 1])[0] >= 0 or lim.get("grow", [-1, 1])[1] <= 0):
        E.append("limits: h is [min, max] floor height, grow is [most in (negative), most out (positive)]")
    if isinstance(P.get("cores"), list):
        for c in P["cores"]:
            b = c.get("box") if isinstance(c, dict) else c
            if not b or len(b) != 4 or b[2] <= b[0] or b[3] <= b[1]:
                E.append("core %r: box must be [x0, y0, x1, y1] (building frame, metres)" % (c,))
    return report(E, Q)


def report(E, Q):
    for e in E:
        print("ERROR", e)
    for q in Q:
        print("ASK  ", q)
    if not E and not Q:
        print("project.json is ready")
    sys.exit(1 if E else 2 if Q else 0)


if __name__ == "__main__":
    main()
