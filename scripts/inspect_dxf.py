"""Step 1 - read one or more DXF files and report what is in them.

    python -P scripts/inspect_dxf.py <work_dir> <file1.dxf> [file2.dxf ...] [--scale 0.001]

Writes, in <work_dir>:
    inspect.json      everything found (units, layers, sheets, titles, level texts)
    inspect.md        the same, for reading
    overview_<n>.png  each file drawn small, every sheet boxed and numbered

A "sheet" is one drawing: a framed rectangle, or (when nothing is framed) one
cluster of linework. Sheets get a kind (plan / elevation / section / site /
other) from their title. Nothing here is final: draft_project.py turns this
into project.json, which the user confirms.
"""
import argparse
import math
import os
import re
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ppcore as pp  # noqa: E402

np, cv2 = pp.np, pp.cv2


def guess_scale(doc, segs, txts):
    """Drawing unit -> metres. Header first, then the text and plan sizes."""
    hs = pp.header_scale(doc)
    th = sorted(t[2] for t in txts if t[2] > 0)
    med = th[len(th) // 2] if th else None
    ext = pp.bbox_of(segs) if segs else None
    span = max(ext[2] - ext[0], ext[3] - ext[1]) if ext else 0
    why = []
    if med is not None:
        why.append("median text height %.3g" % med)
    if ext:
        why.append("extent %.0f units" % span)
    # text heights: 0.1-1.5 m in metre drawings, 100-1500 in mm drawings
    by_text = 0.001 if med and med > 30 else 0.01 if med and med > 4 else 1.0 if med else None
    if hs:
        why.append("header $INSUNITS says %g m/unit" % hs)
        if by_text and abs(np.log10(hs / by_text)) >= 2:
            why.append("WARNING header and text sizes disagree: check with the user")
            # $INSUNITS is often left at a template default: keep the reading
            # that makes the set building-sized (a sheet set spans 20 m - 20 km)
            plaus = lambda s: 20 <= span * s <= 20000  # noqa: E731
            if plaus(by_text) and not plaus(hs):
                why.append("took the text heights: the header's unit makes the set %.1f m across" % (span * hs))
                return by_text, "text heights (disputed)", why
            return hs, "header (disputed)", why
        return hs, "header", why
    if by_text:
        return by_text, "text heights", why
    return (0.001 if span > 5000 else 1.0), "extent", why


def rects(msp, scale):
    out = []
    for e in msp:
        if e.dxftype() not in ("LWPOLYLINE", "POLYLINE"):
            continue
        p = pp.poly_pts(e)
        if not p or len(p) not in (4, 5):
            continue
        if len(p) == 5 and (abs(p[0][0] - p[4][0]) > 1e-6 or abs(p[0][1] - p[4][1]) > 1e-6):
            continue
        if len(p) == 4 and not pp.is_closed(e):
            continue
        xs = [q[0] * scale for q in p]
        ys = [q[1] * scale for q in p]
        # axis-aligned only
        ok = all(abs(p[i][0] - p[(i + 1) % 4][0]) < 1e-6 or abs(p[i][1] - p[(i + 1) % 4][1]) < 1e-6 for i in range(4))
        w, h = max(xs) - min(xs), max(ys) - min(ys)
        # a sheet frame is never on a layer that holds building linework (walls, a compound wall's rectangle)
        if ok and 12 <= w <= 3000 and 12 <= h <= 3000 and pp.suggest_group(e.dxf.layer) in (None, "misc") and not re.search(r"compound|boundary|plot|site|road", e.dxf.layer, re.I):
            out.append((min(xs), min(ys), max(xs), max(ys), e.dxf.layer))
    return out


def count_in(f, mids):
    x0, y0, x1, y1 = f[:4]
    return int(((mids[:, 0] >= x0) & (mids[:, 0] <= x1) & (mids[:, 1] >= y0) & (mids[:, 1] <= y1)).sum()) if len(mids) else 0


def frames_from(rs, mids):
    """Sheet frames: outermost rectangles, descending into a border that
    holds several framed drawings. Title-block cells are dropped."""
    rs = sorted(set(r[:4] for r in rs), key=lambda r: -(r[2] - r[0]) * (r[3] - r[1]))
    inside = lambda a, b: a[0] >= b[0] - 1e-6 and a[1] >= b[1] - 1e-6 and a[2] <= b[2] + 1e-6 and a[3] <= b[3] + 1e-6 and a != b  # noqa: E731
    def kids(r):
        c = [s for s in rs if inside(s, r)]
        return [s for s in c if not any(inside(s, t) for t in c)]
    def walk(r):
        n = count_in(r, mids)
        ks = [k for k in kids(r) if count_in(k, mids) >= max(100, 0.12 * n)]
        # a double border (frame + a frame 1-3 % smaller) is still one sheet
        if len(ks) == 1 and (ks[0][2] - ks[0][0]) > 0.9 * (r[2] - r[0]):
            return walk(ks[0]) if count_in(ks[0], mids) > 0.8 * n else [r]
        if len(ks) >= 2:
            out = []
            for k in ks:
                out += walk(k)
            return out
        return [r]
    tops = [r for r in rs if not any(inside(r, t) for t in rs)]
    out = []
    for r in tops:
        # its own 4 edges + at least a few lines of drawing
        if count_in(r, mids) >= 10:
            out += walk(r)
    # drop frames that are mostly inside another kept frame
    out = sorted(set(out))
    return [f for f in out if not any(g != f and inside(f, g) for g in out)]


def clusters(segs_m, gap=4.0, res=1.0):
    """No frames: one sheet per cluster of linework (gap metres apart)."""
    b = pp.bbox_of(segs_m)
    x0, y0 = b[0] - gap, b[1] - gap
    W, H = int((b[2] - x0 + gap) / res) + 2, int((b[3] - y0 + gap) / res) + 2
    while W * H > 40e6:
        res *= 2
        W, H = int((b[2] - x0 + gap) / res) + 2, int((b[3] - y0 + gap) / res) + 2
    img = np.zeros((H, W), np.uint8)
    for s in segs_m:
        cv2.line(img, (int((s[0] - x0) / res), int((s[1] - y0) / res)), (int((s[2] - x0) / res), int((s[3] - y0) / res)), 255, 1)
    k = max(3, int(gap / res) | 1)
    img = cv2.dilate(img, np.ones((k, k), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(img)
    out = []
    for i in range(1, n):
        x, y, w, h, _ = st[i]
        out.append((x0 + x * res + gap / 2, y0 + y * res + gap / 2, x0 + (x + w) * res - gap / 2, y0 + (y + h) * res - gap / 2))
    return out


def merge_overlapping(fs):
    """A plot / compound wall drawn around a plan is its own cluster whose box
    holds the plan's: one drawing. Merge clusters whose boxes overlap."""
    fs = [list(f) for f in fs]
    changed = True
    while changed:
        changed = False
        for i in range(len(fs)):
            for j in range(i + 1, len(fs)):
                a, b = fs[i], fs[j]
                if a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]:
                    fs[i] = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]
                    del fs[j]
                    changed = True
                    break
            if changed:
                break
    return [tuple(f) for f in fs]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("work")
    ap.add_argument("files", nargs="+")
    ap.add_argument("--scale", type=float, help="drawing unit -> metres (0.001 for mm). Overrides the guess.")
    a = ap.parse_args()
    std = pp.standard()
    os.makedirs(a.work, exist_ok=True)
    report = {"files": [], "sheets": [], "layers": {}, "warnings": []}
    sid = 0
    for fi, path in enumerate(a.files):
        print("reading", path)
        doc = pp.read(path)
        msp = doc.modelspace()
        ents = list(pp.flat(msp))
        segs_by_layer = defaultdict(list)
        types = Counter()
        for e in ents:
            types[e.dxftype()] += 1
            for s in pp.segs_of(e):
                segs_by_layer[e.dxf.layer].append(s)
        txts = pp.texts(msp)
        allsegs = [s for v in segs_by_layer.values() for s in v]
        ps_count = sum(len(list(l)) for l in doc.layouts if l.name != "Model")
        if len(allsegs) < 8:
            msg = "%s: model space is (nearly) empty%s" % (os.path.basename(path), " but paper space has %d entities: the drawings may be in layouts/xrefs. Ask the user for a model-space DXF (bind xrefs, explode layouts)." % ps_count if ps_count else "")
            report["warnings"].append(msg)
            print("  WARNING", msg)
            # keep the file's place: sheets refer to files by index
            report["files"].append({"index": fi, "path": os.path.abspath(path), "dxfversion": doc.dxfversion, "scale": a.scale or 1.0,
                                    "scaleHow": "empty", "scaleWhy": [], "insunits": doc.header.get("$INSUNITS", 0), "mode": "empty",
                                    "frameLayer": None, "types": {}, "segs": len(allsegs), "texts": len(txts), "paperSpaceEntities": ps_count})
            continue
        scale, how, why = (a.scale, "given", ["--scale"]) if a.scale else guess_scale(doc, allsegs, txts)
        print("  scale %g m per unit (%s: %s)" % (scale, how, "; ".join(why)))
        segs_m = [(s[0] * scale, s[1] * scale, s[2] * scale, s[3] * scale) for s in allsegs]
        mids = np.array([((s[0] + s[2]) / 2, (s[1] + s[3]) / 2) for s in segs_m]) if segs_m else np.zeros((0, 2))
        rs = rects(msp, scale)
        frames = frames_from(rs, mids)
        mode = "frames"
        if len(frames) < 1:
            frames, mode = merge_overlapping(clusters(segs_m)), "clusters"
            # one file holding one small drawing (an LMR plan) is still a sheet
            frames = [f for f in frames if count_in(f, mids) >= (50 if len(frames) > 1 else 8)]
            # a cluster holds linework only: take in the texts around it (its title sits below)
            grown = [list(f) for f in frames]
            for t in txts:
                x, y = t[0] * scale, t[1] * scale
                best, bd = None, 15.0
                for i, f in enumerate(frames):
                    dd = math.hypot(max(f[0] - x, 0, x - f[2]), max(f[1] - y, 0, y - f[3]))
                    if dd < bd:
                        best, bd = i, dd
                if best is not None:
                    g = grown[best]
                    g[0], g[1], g[2], g[3] = min(g[0], x - 0.5), min(g[1], y - 0.5), max(g[2], x + 0.5), max(g[3], y + 0.5)
            frames = [tuple(g) for g in grown]
        if len(a.files) > 1 and len(frames) > 1 and mode == "clusters":
            pass
        print("  %d sheets by %s" % (len(frames), mode))
        frame_layer = Counter(r[4] for r in rs if r[:4] in set(frames)).most_common(1)
        tx_m = [(t[0] * scale, t[1] * scale, t[2] * scale, t[3], t[4]) for t in txts]
        # layers
        for L, ss in segs_by_layer.items():
            d = report["layers"].setdefault(L, {"segs": 0, "files": [], "suggest": pp.suggest_group(L, std)})
            d["segs"] += len(ss)
            if fi not in d["files"]:
                d["files"].append(fi)
        report["files"].append({"index": fi, "path": os.path.abspath(path), "dxfversion": doc.dxfversion, "scale": scale, "scaleHow": how,
                                "scaleWhy": why, "insunits": doc.header.get("$INSUNITS", 0), "mode": mode,
                                "frameLayer": frame_layer[0][0] if frame_layer else None, "types": dict(types.most_common(12)),
                                "segs": len(allsegs), "texts": len(txts), "paperSpaceEntities": ps_count})
        # sheets
        layer_mids = []
        for L, ss in segs_by_layer.items():
            for s in ss:
                layer_mids.append(((s[0] + s[2]) / 2 * scale, (s[1] + s[3]) / 2 * scale, L))
        for f in sorted(frames, key=lambda f: (-round(f[1] / 10), f[0])):
            ts = [t for t in tx_m if pp.inside(f, t[0], t[1])]
            cand = [t for t in ts if re.search(r"PLAN|ELEVATION|SECTION|ELEV\b", t[3].upper()) and len(t[3]) < 90]
            title = max(cand, key=lambda t: (round(t[2], 2), -t[1]))[3] if cand else (max(ts, key=lambda t: t[2])[3] if ts else "")
            kind, info = pp.classify_title(title) if title else ("other", {})
            lv = []
            for t in ts:
                v = pp.rl_value(t[3])
                if v is not None and len(t[3]) < 60:
                    lv.append([pp.r3(t[0]), pp.r3(t[1]), v, t[3]])
            lc = Counter(L for x, y, L in layer_mids if pp.inside(f, x, y))
            sid += 1
            report["sheets"].append({
                "n": sid, "file": fi, "frame": [pp.r3(v) for v in f], "size": [round(f[2] - f[0], 1), round(f[3] - f[1], 1)],
                "segs": sum(lc.values()), "title": title, "kind": kind, "info": info,
                "titles": sorted({t[3] for t in cand}, key=len)[:6], "levelTexts": lv[:80],
                "layers": dict(lc.most_common(14)),
            })
        # overview picture
        b = pp.bbox_of(segs_m)
        k = 2400 / max(b[2] - b[0], b[3] - b[1], 1)
        W, H = int((b[2] - b[0]) * k) + 20, int((b[3] - b[1]) * k) + 20
        img = np.full((H, W, 3), 255, np.uint8)
        P = lambda x, y: (int((x - b[0]) * k) + 10, H - 10 - int((y - b[1]) * k))  # noqa: E731
        for s in segs_m[:: max(1, len(segs_m) // 400000)]:
            cv2.line(img, P(s[0], s[1]), P(s[2], s[3]), (90, 90, 90), 1)
        for sh in report["sheets"]:
            if sh["file"] != fi:
                continue
            f = sh["frame"]
            cv2.rectangle(img, P(f[0], f[3]), P(f[2], f[1]), (40, 120, 230), 2)
            cv2.putText(img, "%d %s" % (sh["n"], sh["kind"]), P(f[0] + 1, f[3] - 1), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (20, 60, 200), 2)
        cv2.imwrite(os.path.join(a.work, "overview_%d.png" % fi), img)
    pp.write_json(os.path.join(a.work, "inspect.json"), report)
    # readable summary
    md = ["# Inspect report", ""]
    for f in report["files"]:
        md.append("- **File %d** `%s`: %s, %d segments, %d texts, %s; scale %g m/unit (%s). Sheets found by %s." % (
            f["index"], os.path.basename(f["path"]), f["dxfversion"], f["segs"], f["texts"], ", ".join("%s %d" % kv for kv in list(f["types"].items())[:6]),
            f["scale"], f["scaleHow"], f["mode"]))
    md += ["", "## Sheets", "", "| # | file | kind | title | size m | segs | level texts |", "|---|---|---|---|---|---|---|"]
    for s in report["sheets"]:
        md.append("| %d | %d | %s | %s | %s | %d | %d |" % (s["n"], s["file"], s["kind"], s["title"].replace("|", "/")[:60], "x".join(str(v) for v in s["size"]), s["segs"], len(s["levelTexts"])))
    md += ["", "## Layers (suggested group)", "", "| layer | segs | suggest |", "|---|---|---|"]
    for L, d in sorted(report["layers"].items(), key=lambda kv: -kv[1]["segs"]):
        md.append("| %s | %d | %s |" % (L.replace("|", "/"), d["segs"], d["suggest"] or "-"))
    if report["warnings"]:
        md += ["", "## Warnings", ""] + ["- " + w for w in report["warnings"]]
    with open(os.path.join(a.work, "inspect.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(md) + "\n")
    print("%d sheets, %d layers -> %s" % (len(report["sheets"]), len(report["layers"]), os.path.join(a.work, "inspect.md")))
    kinds = Counter(s["kind"] for s in report["sheets"])
    print("  kinds:", dict(kinds))
    if not kinds.get("plan"):
        print("  WARNING no plan sheets recognised: titles may be missing or in another language. Ask the user which sheet is which.")


if __name__ == "__main__":
    main()
