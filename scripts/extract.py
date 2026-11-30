"""Step 4 - project.json -> <app>/data/drawings.js (the drawn set, in one building frame).

    python -P scripts/extract.py <work_dir>/project.json <app_dir>

Every plan is aligned to the reference plan; every elevation / section is
mapped to (a, z): a = the building's x or y, z = height above ±0.00 (RL).
Writes:
    <app_dir>/data/drawings.js         window.DW_DRAWINGS (read by the app)
    <work_dir>/extract_report.json     how each sheet was placed, warnings
    <work_dir>/preview/*.png           every plan and view as placed (LOOK AT THEM)
Exit code 2 when something needs the user (the report says what).
"""
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ppcore as pp  # noqa: E402

np, cv2 = pp.np, pp.cv2
r3 = pp.r3
OUTLINE_GROUPS = ("wall", "col", "open", "rail")


def load_files(P):
    """Per file: segments by group, area polygons, texts, all in metres."""
    out = []
    for fi, f in enumerate(P["files"]):
        print("reading", f["path"])
        doc = pp.read(f["path"])
        k = float(f["scale"])
        msp = doc.modelspace()
        groups = defaultdict(list)
        areas = []
        for e in pp.flat(msp, car_layer=None):
            L = e.dxf.layer
            g = P["layers"].get(L)
            if not g:
                continue
            if g.startswith("area:"):
                if e.dxftype() in ("LWPOLYLINE", "POLYLINE"):
                    p = pp.poly_pts(e)
                    if p and len(p) >= 3:
                        areas.append((g[5:], [(x * k, y * k) for x, y in p]))
                continue
            if e.dxftype() == "BOX" and g != "car":
                g = "car"
            for s in pp.segs_of(e):
                groups[g].append((s[0] * k, s[1] * k, s[2] * k, s[3] * k))
        txt = [(t[0] * k, t[1] * k, t[2] * k, t[3], t[4]) for t in pp.texts(msp)]
        out.append({"groups": groups, "areas": areas, "texts": txt})
    return out


def sheet_data(F, sh):
    f = F[sh.get("file", 0)]
    fr = sh.get("frame")
    if not fr:
        allp = [s for v in f["groups"].values() for s in v]
        b = pp.bbox_of(allp)
        fr = [b[0] - 1, b[1] - 1, b[2] + 1, b[3] + 1]
    ins = lambda x, y: pp.inside(fr, x, y)  # noqa: E731
    groups = {g: [s for s in ss if ins((s[0] + s[2]) / 2, (s[1] + s[3]) / 2)] for g, ss in f["groups"].items()}
    groups = {g: v for g, v in groups.items() if v}
    areas = [(k, p) for k, p in f["areas"] if ins(*p[0])]
    texts = [t for t in f["texts"] if ins(t[0], t[1])]
    return {"frame": fr, "groups": groups, "areas": areas, "texts": texts}


def keypoints(d, groups=("col",), maxn=4000):
    pts = set()
    for g in groups:
        for s in d["groups"].get(g, []):
            pts.add((round(s[0], 2), round(s[1], 2)))
            pts.add((round(s[2], 2), round(s[3], 2)))
    pts = list(pts)
    if len(pts) > maxn:
        pts = pts[:: len(pts) // maxn + 1]
    return pts


def wall_corners(d, n=400):
    ss = sorted(d["groups"].get("wall", []), key=lambda s: -math.hypot(s[2] - s[0], s[3] - s[1]))[:n]
    return list({(round(x, 2), round(y, 2)) for s in ss for x, y in ((s[0], s[1]), (s[2], s[3]))})


def score(ref_pts, pts, d, tol=0.03):
    if not ref_pts or not pts:
        return 0
    R = {(round(x / tol), round(y / tol)) for x, y in ref_pts}
    n = 0
    for x, y in pts:
        X, Y = round((x + d[0]) / tol), round((y + d[1]) / tol)
        if any((X + i, Y + j) in R for i in (-1, 0, 1) for j in (-1, 0, 1)):
            n += 1
    return n


def align(ref, d, frame_d, manual):
    """The shift that puts plan d onto the reference plan: candidate shifts
    from column corners, wall corners and shared grid tags, plus the frame
    delta and zero, all scored by matched corners. Returns (shift, how, score)."""
    if manual is not None:
        return tuple(manual), "given", None
    cand = Counter()
    rc, pc = keypoints(ref), keypoints(d)
    rw, pw = wall_corners(ref), wall_corners(d)
    for A, B in ((rc, pc), (rw, pw)):
        if len(A) * len(B) > 4e6:
            B = B[:: int(len(A) * len(B) / 4e6) + 1]
        c = Counter()
        for x, y in B:
            for X, Y in A:
                c[(round(X - x, 2), round(Y - y, 2))] += 1
        for k, v in c.most_common(25):
            cand[k] += v
    tags = defaultdict(list)
    for t in ref["texts"]:
        if len(t[3]) <= 3 and re.match(r"^[A-Z]{0,2}\d{0,2}'?$", t[3]):
            tags[t[3]].append(t)
    c = Counter()
    for t in d["texts"]:
        for r in tags.get(t[3], []):
            if abs(r[2] - t[2]) < 0.05:
                c[(round(r[0] - t[0], 2), round(r[1] - t[1], 2))] += 1
    for k, v in c.most_common(10):
        cand[k] += v
    cand[(round(frame_d[0], 2), round(frame_d[1], 2))] += 0
    cand[(0.0, 0.0)] += 0
    ref_pts = rc + rw
    pts = pc + pw
    best = None
    for k in cand:
        s = score(ref_pts, pts, k)
        # prefer the frame delta / zero on a tie (a regular grid repeats one bay over)
        bonus = 0.5 if k == (round(frame_d[0], 2), round(frame_d[1], 2)) else 0.4 if k == (0.0, 0.0) else 0
        if not best or s + bonus > best[1] + best[2]:
            best = (k, s, bonus)
    k, s, _ = best
    need = max(8, int(0.08 * len(pts)))
    how = "matched %d corners" % s if s >= need else "frame position (only %d corners matched: CHECK the preview)" % s
    if s < need:
        k = (round(frame_d[0], 2), round(frame_d[1], 2))
    return k, how, s


def body_extent(segs, z0, top):
    vs = [s for s in segs if abs(s[0] - s[2]) < 0.01 and abs(s[3] - s[1]) > 1.0 and min(s[1], s[3]) - z0 >= -0.5 and max(s[1], s[3]) - z0 <= top + 1]
    if not vs:
        return None, []
    xs = sorted(u for s in vs for u in (s[0],))
    # trim the 2 % tails (a far-off section mark or a tree must not widen the body)
    lo, hi = xs[int(0.02 * (len(xs) - 1))], xs[int(0.98 * (len(xs) - 1))]
    return (lo, hi), vs


def preview_plan(path, groups, outline, title):
    allp = [s for v in groups.values() for s in v]
    if not allp:
        return
    b = pp.bbox_of(allp)
    k = 900 / max(b[2] - b[0], b[3] - b[1], 1)
    W, H = int((b[2] - b[0]) * k) + 40, int((b[3] - b[1]) * k) + 60
    img = np.full((H, W, 3), 255, np.uint8)
    P = lambda x, y: (int((x - b[0]) * k) + 20, H - 20 - int((y - b[1]) * k))  # noqa: E731
    col = {"wall": (30, 30, 30), "col": (0, 0, 0), "open": (60, 140, 60), "stair": (150, 150, 150), "car": (200, 200, 200)}
    for g, ss in groups.items():
        for s in ss:
            cv2.line(img, P(s[0], s[1]), P(s[2], s[3]), col.get(g, (170, 170, 170)), 1)
    if outline:
        pts = np.array([P(x, y) for x, y in outline], np.int32)
        cv2.polylines(img, [pts], True, (40, 40, 230), 2)
    cv2.putText(img, title[:70], (10, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (40, 40, 230), 1)
    cv2.imwrite(path, img)


def preview_view(path, groups, levels, title, plate):
    allp = [s for v in groups.values() for s in v]
    if not allp:
        return
    b = pp.bbox_of(allp)
    b = (min(b[0], plate[0]), min(b[1], min(l["rl"] for l in levels)), max(b[2], plate[1]), max(b[3], max(l["rl"] for l in levels)))
    k = 900 / max(b[2] - b[0], b[3] - b[1], 1)
    W, H = int((b[2] - b[0]) * k) + 40, int((b[3] - b[1]) * k) + 60
    img = np.full((H, W, 3), 255, np.uint8)
    P = lambda x, y: (int((x - b[0]) * k) + 20, H - 20 - int((y - b[1]) * k))  # noqa: E731
    for g, ss in groups.items():
        for s in ss:
            cv2.line(img, P(s[0], s[1]), P(s[2], s[3]), (60, 60, 60), 1)
    for l in levels:
        cv2.line(img, P(b[0], l["rl"]), P(b[2], l["rl"]), (40, 40, 230), 1)
        cv2.putText(img, "%s %+.2f" % (l["id"], l["rl"]), P(b[2] - (b[2] - b[0]) * 0.18, l["rl"] + 0.2), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (40, 40, 230), 1)
    cv2.line(img, P(plate[0], b[1]), P(plate[0], b[3]), (40, 160, 40), 1)
    cv2.line(img, P(plate[1], b[1]), P(plate[1], b[3]), (40, 160, 40), 1)
    cv2.putText(img, title[:70] + "  (green = plan edges)", (10, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (40, 40, 230), 1)
    cv2.imwrite(path, img)


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    pj, app = sys.argv[1], sys.argv[2]
    work = os.path.dirname(os.path.abspath(pj))
    P = pp.load_json(pj)
    std = pp.standard()
    warn, ask = [], []
    F = load_files(P)
    plans = [s for s in P["sheets"] if s["kind"] == "plan" and s.get("id")]
    views = [s for s in P["sheets"] if s["kind"] in ("elevation", "section") and s.get("id")]
    levels = P["levels"]
    lv_by = {l["id"]: l for l in levels}
    ref_level = lv_by.get(P.get("ref") or P.get("typical") or "") or next((l for l in levels if l.get("plan")), None)
    if not ref_level or not ref_level.get("plan"):
        sys.exit("project.json: 'ref' must name a level that has a plan.")
    ref_sheet = next((s for s in plans if s["id"] == ref_level["plan"]), None)
    if not ref_sheet:
        sys.exit("project.json: the reference level's plan sheet '%s' is not among the plan sheets." % ref_level["plan"])
    used_plans = {l.get("plan") for l in levels if l.get("plan")}
    data = {s["id"]: sheet_data(F, s) for s in plans + views}
    for s in plans:
        if not any(data[s["id"]]["groups"].values()):
            warn.append("plan %s (sheet %s) has no mapped linework: check its frame and the layer map" % (s["id"], s.get("n")))
    ref = data[ref_sheet["id"]]
    rf = ref["frame"]
    report = {"plans": {}, "views": {}, "warnings": warn, "questions": ask}
    shifts = {}
    for s in plans:
        d = data[s["id"]]
        fr = d["frame"]
        frame_d = (rf[0] - fr[0], rf[1] - fr[1])
        if s["id"] == ref_sheet["id"]:
            shifts[s["id"]] = ((0.0, 0.0), "reference", None)
            continue
        if s.get("file", 0) != ref_sheet.get("file", 0) and not s.get("frame"):
            frame_d = (0.0, 0.0)
        shifts[s["id"]] = align(ref, d, frame_d, (P.get("align") or {}).get("shifts", {}).get(s["id"]))
    # the building frame: origin at the reference plan's outline corner
    ref_segs = [s for g in OUTLINE_GROUPS for s in ref["groups"].get(g, [])]
    rol, roa = pp.outline(ref_segs)
    if not rol:
        sys.exit("The reference plan %s has no walls / columns / windows on mapped layers: fix the layer map." % ref_sheet["id"])
    O = (round(min(p[0] for p in rol), 2), round(min(p[1] for p in rol), 2))
    os.makedirs(os.path.join(work, "preview"), exist_ok=True)
    out_plans = {}
    edges = {"x": [], "y": []}
    for s in plans:
        d = data[s["id"]]
        (dx, dy), how, sc = shifts[s["id"]]
        B = lambda x, y: (r3(x + dx - O[0]), r3(y + dy - O[1]))  # noqa: E731
        groups, gsegs = {}, {}
        for g, ss in d["groups"].items():
            arr, mm = [], []
            for q in ss:
                a, b = B(q[0], q[1]), B(q[2], q[3])
                if a == b:
                    continue
                arr += [a[0], a[1], b[0], b[1]]
                mm.append((a[0], a[1], b[0], b[1]))
                L = math.hypot(b[0] - a[0], b[1] - a[1])
                if s["id"] == ref_sheet["id"] and g in ("wall", "col", "open") and L > 1.5:
                    if abs(a[0] - b[0]) < 0.01:
                        edges["x"].append((a[0], L))
                    elif abs(a[1] - b[1]) < 0.01:
                        edges["y"].append((a[1], L))
            groups[g] = arr
            gsegs[g] = mm
        clip = s.get("clip")
        oseg = [q for g in OUTLINE_GROUPS for q in gsegs.get(g, [])]
        if clip:
            oseg = [q for q in oseg if pp.inside(clip, (q[0] + q[2]) / 2, (q[1] + q[3]) / 2)]
        ol, oa = pp.outline(oseg)
        if oa < 20:
            ol, oa = pp.outline([q for g, v in gsegs.items() if g not in ("fin", "hidden", "level") for q in v])
            if ol:
                warn.append("plan %s: outline from all linework (walls alone closed no floor) - check preview" % s["id"])
        zone = next((l["zone"] for l in levels if l.get("plan") == s["id"]), None)
        if ol and roa and zone not in ("basement",) and oa > 2.2 * roa and not clip:
            # a ground floor drawn with its site (compound wall, road): keep the building
            pl = [min(p[0] for p in rol) - O[0] - 10, min(p[1] for p in rol) - O[1] - 10, max(p[0] for p in rol) - O[0] + 10, max(p[1] for p in rol) - O[1] + 10]
            ol2, oa2 = pp.outline([q for q in oseg if pp.inside(pl, (q[0] + q[2]) / 2, (q[1] + q[3]) / 2)])
            if ol2 and oa2 > 0.3 * roa:
                warn.append("plan %s: outline %.0f m2 is %.1fx the reference floor (site drawn in?): clipped to the tower +10 m -> %.0f m2. Set 'clip' on the sheet to override." % (s["id"], oa, oa / roa, oa2))
                ol, oa = ol2, oa2
        labels = []
        title_like = re.compile(r"PLAN|ELEVATION|SECTION|SCALE|DRAWING|NORTH", re.I)
        for t in d["texts"]:
            if 0.08 <= t[2] <= 0.6 and len(t[3]) < 40 and not title_like.search(t[3]) and pp.rl_value(t[3]) is None:
                x, y = B(t[0], t[1])
                labels.append([x, y, t[3]])
        ar = []
        for kind, pts in d["areas"]:
            q = [B(x, y) for x, y in pts]
            a = pp.Polygon(q).buffer(0).area
            if a > 2:
                ar.append({"kind": kind, "pts": [list(v) for v in q], "area": round(a, 2)})
        xs = [v for g in groups.values() for v in g[0::2]]
        ys = [v for g in groups.values() for v in g[1::2]]
        out_plans[s["id"]] = {"id": s["id"], "title": re.sub(r"\s*@.*$", "", s.get("title", "")).strip(), "groups": groups, "labels": labels[:1500],
                              "outline": ol, "outlineArea": round(oa, 2), "areas": ar,
                              "extent": [r3(min(xs)), r3(min(ys)), r3(max(xs)), r3(max(ys))] if xs else None}
        report["plans"][s["id"]] = {"sheet": s.get("n"), "how": how, "score": sc, "shift": [dx, dy], "outlineArea": round(oa, 2),
                                    "segs": sum(len(v) // 4 for v in groups.values()), "used": s["id"] in used_plans}
        if s["id"] in used_plans and not ol:
            warn.append("plan %s: no closed outline - the floor will have no area. Check walls/columns layers or set 'clip'." % s["id"])
        preview_plan(os.path.join(work, "preview", "plan_%s.png" % s["id"]), {g: gsegs[g] for g in gsegs}, ol, "%s  %s  %s" % (s["id"], s.get("title", ""), how))
        print("  plan %-8s %-48s outline %8.2f m2  %5d segs" % (s["id"], how[:48], oa, report["plans"][s["id"]]["segs"]))
    # ------------------------------------------------------- elevations / sections
    ext = out_plans[ref_sheet["id"]]["extent"]
    rpl = out_plans[ref_sheet["id"]]["outline"]
    plate = {"x": (min(p[0] for p in rpl), max(p[0] for p in rpl)), "y": (min(p[1] for p in rpl), max(p[1] for p in rpl))}
    rls = sorted(l["rl"] for l in levels)
    top = rls[-1] - min(0, rls[0]) if rls else 40
    out_views = {}
    for s in views:
        d = data[s["id"]]
        allsegs = [q for g, v in d["groups"].items() for q in v]
        if not allsegs:
            warn.append("view %s: no mapped linework - left out" % s["id"])
            continue
        # z0: the sheet height of RL 0, from the level texts (y - rl agrees on every one)
        z0, z0how = s.get("z0", "auto"), "given"
        if z0 == "auto" or z0 is None:
            vals = []
            for t in d["texts"]:
                v = pp.rl_value(t[3])
                if v is not None:
                    vals.append(t[1] - v)
            if vals:
                vals.sort()
                # the biggest cluster of (y - rl): level texts sit a little above their line
                c = Counter(round(v / 0.25) for v in vals)
                k0 = max(c, key=lambda k: c[k] + 0.5 * (c.get(k - 1, 0) + c.get(k + 1, 0)))
                near = [v for v in vals if abs(v / 0.25 - k0) <= 1.5]
                z0 = sorted(near)[len(near) // 2]
                z0how = "%d of %d level texts agree" % (len(near), len(vals))
                # texts are written just above their level line: snap to the nearest horizontal level line below
                hl = [q[1] for g in ("level", "cut", "elev", "wall") for q in d["groups"].get(g, []) if abs(q[1] - q[3]) < 0.005 and abs(q[2] - q[0]) > 2]
                below = [y for y in hl if -0.9 <= y - z0 <= 0.05]
                if below:
                    z0 = max(below)
                    z0how += ", snapped to the line below"
                if len(near) < 2:
                    ask.append("view %s: only one level text found; is RL 0 at sheet y = %.2f? (set z0)" % (s["id"], z0))
            else:
                ys = [min(q[1], q[3]) for q in allsegs]
                z0 = sorted(ys)[int(0.02 * len(ys))]
                z0how = "NO level texts: bottom of the drawing taken as RL 0 (CHECK, set z0)"
                ask.append("view %s '%s': no level texts found. What sheet height is ±0.00 (or which level text marks it)?" % (s["id"], s.get("title", "")))
        body, vs = body_extent(allsegs, z0, top)
        if not body:
            warn.append("view %s: no vertical lines in the building's height - left out" % s["id"])
            continue
        axis, flip = s.get("axis", "auto"), s.get("flip", False)
        vert = [((q[0] + q[2]) / 2, abs(q[3] - q[1])) for q in vs if abs(q[3] - q[1]) > 2.5]

        def vote(ax, fl):
            """Line the view's vertical lines up with the plan's edges along ax:
            (score, refine). Score = matched length; it tells x from y too."""
            sg = -1 if fl else 1
            o0 = (plate[ax][0] + plate[ax][1]) / 2 - sg * (body[0] + body[1]) / 2
            pe = [(q, w) for q, w in edges[ax] if w > 2]
            cnt = Counter()
            for u, wu in vert:
                for q, w in pe:
                    dlt = q - (sg * u + o0)
                    if abs(dlt) <= 1.5:
                        cnt[round(dlt / 0.02)] += min(w, wu)
            if not cnt:
                return 0.0, 0.0, o0
            k = max(cnt, key=lambda b_: cnt[b_] + 0.5 * (cnt.get(b_ - 1, 0) + cnt.get(b_ + 1, 0)))
            return cnt[k] + 0.5 * (cnt.get(k - 1, 0) + cnt.get(k + 1, 0)), k * 0.02, o0

        if axis == "auto":
            w = body[1] - body[0]
            ex, ey = plate["x"][1] - plate["x"][0], plate["y"][1] - plate["y"][0]
            by_width = "x" if abs(w - ex) <= abs(w - ey) else "y"
            if abs(ex - ey) < 0.12 * max(ex, ey):
                # about square: width cannot tell; the edges that line up can
                fls = [flip] if flip != "auto" else [False, True]
                sc = sorted(((vote(ax, fl)[0], ax, fl) for ax in ("x", "y") for fl in fls), reverse=True)
                best = sc[0]
                other = max((c for c in sc if c[1] != best[1]), default=(0, None, None))
                axis = best[1] if best[0] > 0 else by_width
                if flip == "auto":
                    flip = best[2]
                if not (best[0] > 0 and best[0] >= 1.3 * other[0]):
                    ask.append("view %s: the building is about as wide as deep and the edges do not settle it (%s %.0f vs %s %.0f): the direction is a guess (%s). Which way does it look?" % (s["id"], best[1], best[0], other[1], other[0], axis))
                else:
                    z0how += "; axis %s by matching edges (%.0f vs %.0f)" % (axis, best[0], other[0])
            else:
                axis = by_width
        if flip == "auto":
            flip = False
        sgn = -1 if flip else 1
        lo, hi = plate[axis]
        if s.get("offset") not in (None, "auto"):
            off, dd = float(s["offset"]), 0.0
        else:
            _, dd, off0 = vote(axis, flip)
            off = off0 + dd
        groups = {}
        for g, ss in d["groups"].items():
            arr = []
            for q in ss:
                arr += [r3(sgn * q[0] + off), r3(q[1] - z0), r3(sgn * q[2] + off), r3(q[3] - z0)]
            groups[g] = arr
        labels = []
        for t in d["texts"]:
            if 0.08 <= t[2] <= 0.6 and len(t[3]) < 40 and t[1] - z0 > -30:
                labels.append([r3(sgn * t[0] + off), r3(t[1] - z0), t[3]])
        kind = s["kind"]
        width = (body[1] - body[0])
        if abs(width - (hi - lo)) > 0.25 * (hi - lo):
            warn.append("view %s: its body is %.1f m wide, the plan is %.1f m along %s - wrong axis or a different building part? CHECK the preview" % (s["id"], width, hi - lo, axis))
        out_views[s["id"]] = {"id": s["id"], "title": s.get("title", s["id"]), "kind": kind, "axis": axis, "flip": bool(flip), "groups": groups, "labels": labels[:800]}
        report["views"][s["id"]] = {"sheet": s.get("n"), "axis": axis, "flip": bool(flip), "z0": round(z0, 3), "z0how": z0how, "offset": round(off, 3), "refine": round(dd, 3), "bodyWidth": round(width, 2)}
        preview_view(os.path.join(work, "preview", "view_%s.png" % s["id"]), {g: [(groups[g][i], groups[g][i + 1], groups[g][i + 2], groups[g][i + 3]) for i in range(0, len(groups[g]), 4)] for g in groups},
                     levels, "%s  axis %s%s" % (s.get("title", s["id"]), axis, " flipped" if flip else ""), (sgn * lo if not flip else -hi, sgn * hi if not flip else -lo))
        print("  view %-12s %-9s axis %s%s  z0 %.2f (%s)  offset %.2f (%+.2f)" % (s["id"], kind, axis, "-" if flip else "+", z0, z0how, off, dd))
    # ----------------------------------------------------------------- levels
    lv = []
    for l in levels:
        e = {"id": l["id"], "rl": float(l["rl"])}
        if l.get("plan") and l["plan"] != l["id"]:
            e["plan"] = l["plan"]
        lv.append(e)
    rlv = [e["rl"] for e in lv]
    if any(b <= a for a, b in zip(rlv, rlv[1:])):
        ask.append("levels: the RLs are not rising bottom to top (%s). Fix the order or the RLs." % ", ".join("%s %+.2f" % (e["id"], e["rl"]) for e in lv))
    for l in levels:
        if l.get("plan") and l["plan"] not in out_plans:
            ask.append("level %s points at plan '%s', which is not a plan sheet" % (l["id"], l["plan"]))
    out = {"source": ", ".join(os.path.basename(f["path"]) for f in P["files"]), "standard": pp.slim(std), "origin": O,
           "ref": ref_level["id"], "levels": lv, "plans": out_plans, "views": out_views}
    # the reference level's plan must be reachable as plans[ref]
    dst = os.path.join(app, "data", "drawings.js")
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, "w", encoding="utf-8") as fh:
        fh.write("// generated by make-para-plan scripts/extract.py - do not edit; re-run the extract instead\n")
        fh.write("window.DW_DRAWINGS = " + json.dumps(out, separators=(",", ":"), ensure_ascii=False) + ";\n")
    report["origin"] = O
    pp.write_json(os.path.join(work, "extract_report.json"), report)
    print(os.path.getsize(dst) // 1024, "KB ->", os.path.normpath(dst))
    for w in warn:
        print("  WARNING", w)
    for q in ask:
        print("  ASK", q)
    print("previews in", os.path.join(work, "preview"))
    sys.exit(2 if ask else 0)


if __name__ == "__main__":
    main()
