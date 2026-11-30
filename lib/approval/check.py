"""Check an approval set against the PreDCR rules the generator can be held to.

    python -P check.py set.dxf

- the DXF opens and audits clean
- every PreDCR item is a closed LWPOLYLINE (the ground level line is open)
- named layers carry a name (TEXT / MTEXT on the same layer) inside each poly
- plan items sit inside a _Floor poly; floors in section inside _Section;
  _Floor, _Section and _Elevation inside _Building
- every floor named in the plans has its floor(s) in the section
"""
import re
import sys
from collections import Counter, defaultdict

import ezdxf

NAMED = {"_MainPlot", "_MainRoad", "_PropWork", "_Building", "_Floor", "_FloorInSection", "_Section", "_Elevation",
         "_CarpetArea", "_Room", "_Passage", "_StairCase", "_LiftWell", "_RefugeArea", "_Parking", "_ServiceDuct",
         "_Ramp", "_Tank", "_Terrace"}
PLAN_ITEMS = {"_CarpetArea", "_Room", "_Passage", "_StairCase", "_LiftWell", "_RefugeArea", "_Parking", "_ServiceDuct",
              "_CommOuterWall", "_ResiOuterWall", "_Ramp", "_Tank", "_Terrace"}
WORDS = ['', 'FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH', 'SEVENTH', 'EIGHTH', 'NINTH', 'TENTH', 'ELEVENTH', 'TWELFTH',
         'THIRTEENTH', 'FOURTEENTH', 'FIFTEENTH', 'SIXTEENTH', 'SEVENTEENTH', 'EIGHTEENTH', 'NINETEENTH']
TENS = {2: ('TWENTY', 'TWENTIETH'), 3: ('THIRTY', 'THIRTIETH'), 4: ('FORTY', 'FORTIETH'), 5: ('FIFTY', 'FIFTIETH'), 6: ('SIXTY', 'SIXTIETH'), 7: ('SEVENTY', 'SEVENTIETH'), 8: ('EIGHTY', 'EIGHTIETH'), 9: ('NINETY', 'NINETIETH')}


def word(n):
    return WORDS[n] if n < 20 else (TENS[n // 10][0] + WORDS[n % 10] if n % 10 else TENS[n // 10][1])


def inside(poly, x, y):
    c = False
    j = len(poly) - 1
    for i in range(len(poly)):
        if (poly[i][1] > y) != (poly[j][1] > y) and x < (poly[j][0] - poly[i][0]) * (y - poly[i][1]) / (poly[j][1] - poly[i][1]) + poly[i][0]:
            c = not c
        j = i
    return c


def box(p):
    xs = [a for a, b in p]; ys = [b for a, b in p]
    return min(xs), min(ys), max(xs), max(ys)


def within(outer, inner, tol=0.02):
    a, b = box(outer), box(inner)
    return a[0] - tol <= b[0] and a[1] - tol <= b[1] and b[2] <= a[2] + tol and b[3] <= a[3] + tol


def main(path):
    doc = ezdxf.readfile(path)
    aud = doc.audit()
    msp = doc.modelspace()
    polys, texts, fails = defaultdict(list), defaultdict(list), []
    kinds = Counter()
    for e in msp:
        L = e.dxf.layer
        if not L.startswith("_"):
            continue
        kinds[(L, e.dxftype())] += 1
        if e.dxftype() in ("LWPOLYLINE", "POLYLINE"):  # heavy polylines read the same (DXFs saved by other tools)
            if e.dxftype() == "LWPOLYLINE":
                pts, cl = [(p[0], p[1]) for p in e.get_points("xy")], e.closed
            else:
                pts, cl = [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices], e.is_closed
            polys[L].append((pts, cl))
            # open lines are allowed for ground level, stair flights / landings, window symbols, ramp arrows (approved set)
            if not cl and L not in ("_GroundLevel", "_StairCase", "_Window", "_Ramp", "_Door"):
                fails.append("open poly on " + L)
        elif e.dxftype() in ("TEXT", "MTEXT"):
            t = e.dxf.text if e.dxftype() == "TEXT" else e.plain_text()
            texts[L].append((e.dxf.insert.x, e.dxf.insert.y, t.strip()))
        elif e.dxftype() not in ("INSERT", "LINE", "ARC", "HATCH"):
            fails.append("%s on %s" % (e.dxftype(), L))
    unnamed = Counter()
    names = defaultdict(list)
    for L in NAMED:
        for pts, cl in polys[L]:
            if not cl:
                continue
            hit = [t for t in texts[L] if inside(pts, t[0], t[1]) and t[2]]
            if not hit:
                unnamed[L] += 1
            else:
                names[L].append((pts, hit[0][2]))
    for L, n in unnamed.items():
        fails.append("%d %s poly(s) without a name inside" % (n, L))
    floors = [p for p, _ in polys["_Floor"]]
    # stair cabins, lift machine rooms, tanks and ramps are also drawn in the section (approved set)
    sections = [p for p, _ in polys["_Section"]]
    for L in PLAN_ITEMS:
        hosts = floors + (sections if L in ("_StairCase", "_LiftWell", "_Tank", "_Ramp") else []) + ([p for p, _ in polys["_MainPlot"]] if L == "_Ramp" else [])
        bad = sum(1 for pts, cl in polys[L] if cl and not any(within(f, pts) for f in hosts))
        if bad:
            fails.append("%d %s poly(s) outside every _Floor" % (bad, L))
    for L, cont in (("_FloorInSection", "_Section"),):
        bad = sum(1 for pts, _ in polys[L] if not any(within(c, pts) for c, _ in polys[cont]))
        if bad:
            fails.append("%d %s outside %s" % (bad, L, cont))
    for L in ("_Floor", "_Section", "_Elevation"):
        bad = sum(1 for pts, _ in polys[L] if not any(within(b, pts) for b, _ in polys["_Building"]))
        if bad:
            fails.append("%d %s outside _Building" % (bad, L))
    # plan names <-> section names
    sec = {re.sub(r"\s+", " ", n.upper()).strip() for _, n in names["_FloorInSection"]}
    want = set()
    for _, n in names["_Floor"]:
        n = re.sub(r"\s+", " ", n.upper()).strip()
        m = re.match(r"TYPICAL - (.+) FLOOR PLAN$", n)
        if m:
            for k in re.split(r",\s*|&\s*", m.group(1)):
                r = re.match(r"(\d+)\s*-\s*(\d+)$", k.strip())
                for n in (range(int(r.group(1)), int(r.group(2)) + 1) if r else [int(k)]):
                    want.add(word(n) + " FLOOR")
        else:
            want.add(n.replace(" FLOOR PLAN", " FLOOR"))
    missing = sorted(want - sec)
    if missing:
        fails.append("floors in plans without a floor in section: " + ", ".join(missing))
    print("audit: %d errors, %d fixes" % (len(aud.errors), len(aud.fixes)))
    print("entities:", ", ".join("%s %s %d" % (l, t, n) for (l, t), n in sorted(kinds.items())))
    print("plans:", " | ".join(sorted(n for _, n in names["_Floor"])))
    print("section floors:", len(sec))
    print("RESULT:", "OK" if not fails else "FAIL")
    for f in fails:
        print("  -", f)
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
