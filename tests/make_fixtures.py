"""Synthetic drawing sets that hold the edge cases a real set throws at the
pipeline. Each fixture is a small office/residential tower whose true numbers
are known, so tests/run_all.py can check the extract got them back.

    python -P tests/make_fixtures.py <out_dir>

Fixtures (one folder each, with answers.json = what the "user" replies):
  tower_m      metres, sheets in frames on a SHEET layer, MTEXT, shared TYPICAL
               plan (1-8), refuge floor, terrace, LMR, basement wider than the
               tower, ground floor drawn with its compound wall (site), plans
               shifted inside their frames (alignment must find them), two
               sections (x and y) and a front elevation
  tower_mm     the same drawn in millimetres: no frames (sheets by clusters),
               TEXT not MTEXT, columns as blocks whose lines sit on layer 0,
               a curved (bulged) façade corner, $INSUNITS = mm
  multi_file   one file per plan at the same origin, a section file; residential
  plans_only   plans and no elevations/sections: RLs only from the user
"""
import json
import math
import os
import sys

import ezdxf

PLATE = (30.0, 20.0)       # tower plate, metres
NOTCH = (24.0, 15.0)       # a 6 x 5 notch at the north-east corner
CORE = (4.0, 6.0, 11.0, 14.0)
LIFT = (8.0, 6.5, 10.5, 9.5)
RL = {"b1": -3.6, "gf": 0.0}
RL.update({"l%d" % n: round(4.5 + (n - 1) * 3.6, 3) for n in range(1, 10)})
RL.update({"terrace": round(RL["l9"] + 3.6, 3), "lmr": round(RL["l9"] + 3.6 + 3.2, 3), "roof": round(RL["l9"] + 3.6 + 3.2 + 3.0, 3)})
LEVEL_NAME = {"b1": "BASEMENT 1", "gf": "GROUND FLOOR", "terrace": "TERRACE", "lmr": "LIFT MACHINE ROOM", "roof": "ROOF"}
LEVEL_NAME.update({"l%d" % n: "%d%s FLOOR" % (n, "TH" if n > 3 else ["", "ST", "ND", "RD"][n]) for n in range(1, 10)})


class Pen:
    def __init__(self, msp, k=1.0, mtext=True, col_block=None):
        self.m, self.k, self.mt, self.cb = msp, k, mtext, col_block

    def line(self, layer, a, b, o=(0, 0)):
        k = self.k
        self.m.add_line(((a[0] + o[0]) * k, (a[1] + o[1]) * k), ((b[0] + o[0]) * k, (b[1] + o[1]) * k), dxfattribs={"layer": layer})

    def poly(self, layer, pts, o=(0, 0), closed=True, bulge_at=None):
        k = self.k
        q = [((x + o[0]) * k, (y + o[1]) * k, 0, 0, (0.4 if bulge_at == i else 0)) for i, (x, y) in enumerate(pts)]
        self.m.add_lwpolyline(q, format="xyseb", close=closed, dxfattribs={"layer": layer})

    def rect(self, layer, b, o=(0, 0)):
        self.poly(layer, [(b[0], b[1]), (b[2], b[1]), (b[2], b[3]), (b[0], b[3])], o)

    def text(self, layer, s, x, y, h, o=(0, 0)):
        k = self.k
        if self.mt:
            self.m.add_mtext(s, dxfattribs={"layer": layer, "char_height": h * k, "insert": ((x + o[0]) * k, (y + o[1]) * k)})
        else:
            self.m.add_text(s, height=h * k, dxfattribs={"layer": layer}).set_placement(((x + o[0]) * k, (y + o[1]) * k))

    def col(self, x, y, o=(0, 0)):
        if self.cb:
            self.m.add_blockref(self.cb, ((x + o[0]) * self.k, (y + o[1]) * self.k), dxfattribs={"layer": "S-COL"})
        else:
            self.rect("S-COL", (x - 0.3, y - 0.3, x + 0.3, y + 0.3), o)


def outline_pts(w, h, notch=True):
    if not notch:
        return [(0, 0), (w, 0), (w, h), (0, h)]
    return [(0, 0), (w, 0), (w, NOTCH[1]), (NOTCH[0], NOTCH[1]), (NOTCH[0], h), (0, h)]


def plan(p, o, kind, title, bulge=False):
    """One floor plan at offset o (metres). kind: basement | ground | typical | refuge | terrace | lmr."""
    w, h = PLATE
    if kind == "lmr":
        p.rect("A-WALL", (CORE[0], CORE[1], CORE[2], CORE[3]), o)
        p.rect("A-WALL", (CORE[0] + 0.2, CORE[1] + 0.2, CORE[2] - 0.2, CORE[3] - 0.2), o)
        p.text("A-TEXT", "LIFT MACHINE ROOM", CORE[0] + 0.5, CORE[1] + 4, 0.25, o)
        p.text("A-ANNO-TITLE", title, 0, -6, 0.75, o)
        return
    if kind == "basement":
        pts = [(-5, -5), (w + 5, -5), (w + 5, h + 5), (-5, h + 5)]
    else:
        pts = outline_pts(w, h, kind != "basement")
    p.poly("A-WALL", pts, o, bulge_at=(1 if bulge else None))
    from shapely.geometry import Polygon as _P
    inner = [tuple(q) for q in list(_P(pts).buffer(-0.2, join_style=2).exterior.coords)[:-1]]
    p.poly("A-WALL", inner, o)
    # windows along the south façade
    for x in range(2, int(w) - 2, 4):
        p.line("A-WIN", (x, 0.1), (x + 2, 0.1), o)
        p.line("A-WIN", (x, 0.0), (x, 0.2), o)
        p.line("A-WIN", (x + 2, 0.0), (x + 2, 0.2), o)
    # core: walls, stair flights, lift
    p.rect("A-WALL", CORE, o)
    for i in range(12):
        yy = CORE[1] + 0.5 + i * 0.28
        p.line("A-STAIR", (CORE[0] + 0.3, yy), (CORE[0] + 3.3, yy), o)
    p.line("A-STAIR", (CORE[0] + 1.8, CORE[1] + 0.5), (CORE[0] + 1.8, CORE[1] + 3.6), o)
    p.rect("A-STAIR", LIFT, o)
    p.line("A-STAIR", (LIFT[0], LIFT[1]), (LIFT[2], LIFT[3]), o)
    p.line("A-STAIR", (LIFT[0], LIFT[3]), (LIFT[2], LIFT[1]), o)
    p.text("A-TEXT", "LIFT", LIFT[0] + 0.6, LIFT[1] + 1.4, 0.2, o)
    p.text("A-TEXT", "STAIRCASE", CORE[0] + 0.4, CORE[1] + 4.2, 0.2, o)
    # columns on a 6 m grid (inside the plate)
    for x in (0.3, 6, 12, 18, 24, 29.7) if kind != "basement" else (-4.7, 0.3, 6, 12, 18, 24, 29.7, 34.7):
        for y in (0.3, 6, 12, 19.7) if kind != "basement" else (-4.7, 0.3, 6, 12, 19.7, 24.7):
            if kind != "basement" and x > NOTCH[0] and y > NOTCH[1]:
                continue
            p.col(x, y, o)
    # grid tags (for alignment by text)
    for i, x in enumerate((0.3, 6, 12, 18, 24, 29.7)):
        p.text("A-GRID", "ABCDEF"[i], x, h + 7 if kind == "basement" else h + 2, 0.4, o)
    for j, y in enumerate((0.3, 6, 12, 19.7)):
        p.text("A-GRID", str(j + 1), -7 if kind == "basement" else -2, y, 0.4, o)
    if kind in ("typical", "refuge"):
        p.text("A-TEXT", "OFFICE", 18, 8, 0.3, o)
        p.line("I-FUR", (16, 3), (17, 3), o)
    if kind == "refuge":
        p.rect("A-AREA-REFUGE", (12, 0.2, 18, 6), o)
        p.text("A-TEXT", "REFUGE AREA", 13, 3, 0.3, o)
    if kind == "ground":
        p.rect("A-COMPOUND", (-12, -12, w + 12, h + 12), o)  # the plot, drawn in: must not become the outline
        p.rect("A-WALL", (-12, -12, w + 12, h + 12), o)
        p.text("A-TEXT", "ENTRANCE LOBBY", 14, 4, 0.3, o)
        p.text("A-TEXT", "12.00 M WIDE ROAD", 5, -15, 0.5, o)
    if kind == "basement":
        for x in range(2, 30, 3):
            p.rect("A-CAR", (x, -4, x + 2.5, 1), o)
    if kind == "terrace":
        p.text("A-TEXT", "TERRACE", 18, 8, 0.3, o)
    p.text("A-ANNO-TITLE", title, 0, -9 if kind in ("basement", "ground") else -5, 0.75, o)


def view(p, o, axis, title, kind):
    """A section (cut slabs and walls) or an elevation, sheet y = RL + o[1]."""
    w = PLATE[0] if axis == "x" else PLATE[1]
    ids = ["b1", "gf"] + ["l%d" % n for n in range(1, 10)] + ["terrace"]
    for lid in ids:
        z = RL[lid]
        lo, hi = (-5, w + 5) if lid == "b1" else (0, w)
        p.line("S-RCC-SEC" if kind == "section" else "A-ELE", (lo, z), (hi, z), o)
        p.line("S-RCC-SEC" if kind == "section" else "A-ELE", (lo, z - 0.2), (hi, z - 0.2), o)
        nxt = ids[ids.index(lid) + 1] if lid != "terrace" else None
        top = RL[nxt] if nxt else z + 1.2
        for x in (lo, hi):
            p.line("S-RCC-SEC" if kind == "section" else "A-ELE", (x, z), (x, top), o)
        if kind == "elevation" and lid not in ("b1",) and nxt:
            for x in range(2, int(w) - 2, 4):
                p.rect("A-ELE", (x, z + 0.9, x + 2, top - 0.6), o)
        p.text("A-LEVEL", "%s LVL. %s%.2f" % (LEVEL_NAME[lid], "+" if z >= 0 else "-", abs(z)), w + 6, z + 0.15, 0.3, o)
    # LMR box on the core and the roof
    cx = (CORE[0], CORE[2]) if axis == "x" else (CORE[1], CORE[3])
    zt = RL["terrace"]
    p.rect("S-RCC-SEC" if kind == "section" else "A-ELE", (cx[0], zt, cx[1], RL["roof"]), o)
    p.text("A-LEVEL", "LMR LVL. +%.2f" % RL["lmr"], w + 6, RL["lmr"] + 0.15, 0.3, o)
    p.text("A-LEVEL", "ROOF LVL. +%.2f" % RL["roof"], w + 6, RL["roof"] + 0.15, 0.3, o)
    p.line("A-GROUND LINE", (-15, 0), (w + 15, 0), o)
    p.text("A-ANNO-TITLE", title, 0, -9, 0.75, o)


PLANS = [("b1", "basement", "BASEMENT 1 FLOOR PLAN"), ("gf", "ground", "GROUND FLOOR PLAN"),
         ("typ", "typical", "TYPICAL FLOOR PLAN (1ST TO 8TH FLOOR)"), ("l9", "refuge", "NINTH FLOOR PLAN (REFUGE)"),
         ("terrace", "terrace", "TERRACE FLOOR PLAN"), ("lmr", "lmr", "LIFT MACHINE ROOM PLAN")]
SHIFTS = {"b1": (2.0, 3.0), "gf": (1.0, 4.0), "typ": (0.0, 0.0), "l9": (3.5, 1.0), "terrace": (0.5, 2.5), "lmr": (1.5, 1.5)}


def new_doc(mm):
    doc = ezdxf.new("R2010", setup=True)
    doc.header["$INSUNITS"] = 4 if mm else 6
    for name in ("A-WALL", "A-WIN", "A-STAIR", "S-COL", "A-TEXT", "A-GRID", "A-ANNO-TITLE", "SHEET", "A-ELE", "S-RCC-SEC", "A-LEVEL",
                 "A-GROUND LINE", "A-CAR", "A-COMPOUND", "A-AREA-REFUGE", "I-FUR"):
        if name not in doc.layers:
            doc.layers.add(name)
    cb = None
    if mm:
        b = doc.blocks.new("COL600")
        k = 1000
        b.add_lwpolyline([(-0.3 * k, -0.3 * k), (0.3 * k, -0.3 * k), (0.3 * k, 0.3 * k), (-0.3 * k, 0.3 * k)], close=True, dxfattribs={"layer": "0"})
        b.add_line((-0.3 * k, -0.3 * k), (0.3 * k, 0.3 * k), dxfattribs={"layer": "0"})
        cb = "COL600"
    return doc, cb


def build(out, name, mm=False, frames=True, files="one", views=True, use="office"):
    d = os.path.join(out, name)
    os.makedirs(d, exist_ok=True)
    k = 1000.0 if mm else 1.0
    made = []
    if files == "one":
        doc, cb = new_doc(mm)
        p = Pen(doc.modelspace(), k, mtext=not mm, col_block=cb)
        for i, (pid, kind, title) in enumerate(PLANS):
            fx, fy = (i % 3) * 70.0, -(i // 3) * 60.0
            sx, sy = SHIFTS[pid]
            if frames:
                p.rect("SHEET", (fx, fy, fx + 64, fy + 54))
            plan(p, (fx + 14 + sx, fy + 16 + sy), kind, title, bulge=mm and kind in ("typical",))
        if views:
            for j, (axis, title, kind) in enumerate([("x", "SECTION A-A", "section"), ("y", "SECTION B-B", "section"), ("x", "FRONT ELEVATION", "elevation")]):
                fx, fy = j * 70.0, -150.0
                if frames:
                    p.rect("SHEET", (fx, fy - 20, fx + 64, fy + 60))
                view(p, (fx + 10, fy), axis, title, kind)
        f = os.path.join(d, name + ".dxf")
        doc.saveas(f)
        made.append(f)
    else:
        for pid, kind, title in PLANS:
            doc, cb = new_doc(mm)
            p = Pen(doc.modelspace(), k, mtext=True, col_block=cb)
            plan(p, (0, 0), kind, title)
            f = os.path.join(d, "%s_%s.dxf" % (name, pid))
            doc.saveas(f)
            made.append(f)
        if views:
            doc, cb = new_doc(mm)
            view(Pen(doc.modelspace(), k), (0, 0), "x", "SECTION A-A", "section")
            f = os.path.join(d, "%s_section.dxf" % name)
            doc.saveas(f)
            made.append(f)
    truth = {"rl": RL, "plate": PLATE, "notchArea": (PLATE[0] - NOTCH[0]) * (PLATE[1] - NOTCH[1]),
             "typicalOutline": PLATE[0] * PLATE[1] - (PLATE[0] - NOTCH[0]) * (PLATE[1] - NOTCH[1]),
             "views": {"secaa": "x", "secbb": "y", "frontelev": "x"} if views and files == "one" else ({"secaa": "x"} if views else {})}
    answers = {"name": name.replace("_", " ").title(), "use": use, "units": {"typical": 4}}
    if not views:
        answers["rl"] = {lid: v for lid, v in RL.items()}
    json.dump({"files": made, "truth": truth, "answers": answers, "scale": 0.001 if mm else 1.0}, open(os.path.join(d, "fixture.json"), "w"), indent=1)
    print("fixture", name, "->", len(made), "file(s)")


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")
    build(out, "tower_m")
    build(out, "tower_mm", mm=True, frames=False)
    build(out, "multi_file", files="many", use="resi")
    build(out, "plans_only", views=False)


if __name__ == "__main__":
    main()
