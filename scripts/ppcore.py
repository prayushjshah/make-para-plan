"""Shared helpers for the make-para-plan scripts (DXF reading, geometry).

Every script imports this with:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import ppcore as pp

Units: everything leaves this module in METRES. A drawing's own unit is
turned into metres with `scale` (drawing unit -> m), found by guess_scale().
"""
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = os.path.dirname(HERE)
LIB = os.path.join(SKILL, "lib")


def need(mod):
    try:
        return __import__(mod)
    except ImportError:
        sys.exit("Missing Python package '%s'. Run: python -m pip install ezdxf numpy opencv-python-headless shapely" % mod)


ezdxf = need("ezdxf")
np = need("numpy")
cv2 = need("cv2")
shapely_geometry = __import__("shapely.geometry", fromlist=["Polygon"])
Polygon = shapely_geometry.Polygon


def r3(v):
    return round(float(v), 3)


# --------------------------------------------------------------- standard
def standard():
    with open(os.path.join(LIB, "standard.json"), encoding="utf-8") as f:
        return json.load(f)


def slim(std=None):
    s = std or standard()
    return {k: s[k] for k in ("name", "version", "groups", "drawOrder", "export", "uses")}


def suggest_group(layer, std=None):
    """Layer name -> a standard group, None (ignore), or 'area:<kind>'."""
    s = std or standard()
    L = layer.lower()
    for kind, pats in s.get("areaKeywords", []):
        if any(re.search(p, L) for p in pats) and re.search(r"area|fsi|bua|refuge|rehab|sale", L):
            return "area:" + kind
    if any(re.search(p, L) for p in s.get("ignoreKeywords", [])):
        return None
    for g, pats in s.get("keywords", []):
        if any(re.search(p, L) for p in pats):
            return g
    return None


# ------------------------------------------------------------------ files
INSUNITS = {0: None, 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1.0, 14: 0.1}


def read(path):
    if not os.path.isfile(path):
        sys.exit("File not found: %s" % path)
    if not path.lower().endswith(".dxf"):
        sys.exit("Only DXF is read. Convert %s to DXF first (AutoCAD / ODA File Converter / Rhino: Save As DXF)." % path)
    try:
        return ezdxf.readfile(path)
    except ezdxf.DXFStructureError:
        from ezdxf import recover
        doc, auditor = recover.readfile(path)
        print("  note: %s needed recovery (%d fixes)" % (os.path.basename(path), len(auditor.fixes)))
        return doc


def header_scale(doc):
    try:
        return INSUNITS.get(int(doc.header.get("$INSUNITS", 0)))
    except Exception:
        return None


# -------------------------------------------------------------- entities
CAR_BLOCK = re.compile(r"\bCAR\b|PARKING|VEHICLE|SEDAN|SUV|HATCH ?BACK", re.I)


class Box:
    """A block kept as its outline box (car blocks draw every car in detail)."""

    def __init__(self, layer, pts):
        self.pts = pts
        self.dxf = type("dxf", (), {"layer": layer})()

    def dxftype(self):
        return "BOX"


def flat(ents, depth=0, car_layer=None):
    """Explode INSERTs (up to 4 deep). Entities on layer 0 inside a block take
    the block reference's layer, as CAD shows them. Car blocks become boxes."""
    for e in ents:
        t = e.dxftype()
        if t == "INSERT":
            name = e.dxf.name
            if CAR_BLOCK.search(name):
                # our own box from the block's lines (ezdxf.bbox's native code
                # crashed the process on a real set's car blocks)
                try:
                    xs, ys = [], []
                    for v in flat(e.virtual_entities(), 4):
                        for s in segs_of(v):
                            xs += (s[0], s[2])
                            ys += (s[1], s[3])
                    if xs:
                        x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
                        yield Box(car_layer or e.dxf.layer, [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)])
                except Exception:
                    pass
                continue
            if depth >= 4:
                continue
            try:
                for v in e.virtual_entities():
                    if v.dxf.layer == "0":
                        v.dxf.layer = e.dxf.layer
                    yield from flat([v], depth + 1, car_layer)
            except Exception:
                continue
        else:
            yield e


def segs_of(e):
    """Any curve as straight segments (x1, y1, x2, y2), in drawing units."""
    t = e.dxftype()
    if t == "BOX":
        return [(a[0], a[1], b[0], b[1]) for a, b in zip(e.pts, e.pts[1:])]
    try:
        if t == "LINE":
            return [(e.dxf.start.x, e.dxf.start.y, e.dxf.end.x, e.dxf.end.y)]
        if t == "LWPOLYLINE":
            p = [(q.x, q.y) for q in e.flattening(0.05)] if any(b for *_, b in e.get_points("xyb")) else [(q[0], q[1]) for q in e.vertices_in_wcs()]
            if e.closed and p and p[0] != p[-1]:
                p.append(p[0])
            return [(a[0], a[1], b[0], b[1]) for a, b in zip(p, p[1:])]
        if t == "POLYLINE":
            if e.get_mode() not in ("AcDb2dPolyline", "AcDb3dPolyline"):
                return []
            p = [(q.x, q.y) for q in e.points_in_wcs()]
            if e.is_closed and p:
                p.append(p[0])
            return [(a[0], a[1], b[0], b[1]) for a, b in zip(p, p[1:])]
        if t == "SPLINE":
            # fit points, else the control polygon: never ezdxf's native spline
            # flattening, which crashed the whole process on degenerate splines
            p = [(q[0], q[1]) for q in (e.fit_points if len(e.fit_points) >= 2 else e.control_points)]
            return [(a[0], a[1], b[0], b[1]) for a, b in zip(p, p[1:])]
        if t in ("ARC", "CIRCLE", "ELLIPSE"):
            r = e.dxf.radius if t != "ELLIPSE" else e.dxf.major_axis.magnitude
            if not (r > 0) or r != r:
                return []
            # a chord error of 0.3 % of the radius (~26 chords a circle) in any unit
            p = [(q.x, q.y) for q in e.flattening(max(r * 0.003, 1e-9))]
            return [(a[0], a[1], b[0], b[1]) for a, b in zip(p, p[1:])]
    except Exception:
        return []
    return []


def poly_pts(e):
    t = e.dxftype()
    try:
        if t == "POLYLINE":
            return [(q.x, q.y) for q in e.points_in_wcs()]
        if t == "LWPOLYLINE":
            return [(q[0], q[1]) for q in e.vertices_in_wcs()]
    except Exception:
        return None
    return None


def is_closed(e):
    t = e.dxftype()
    if t == "LWPOLYLINE":
        return e.closed
    if t == "POLYLINE":
        return e.is_closed
    return False


def texts(msp):
    """Every TEXT / MTEXT / ATTRIB as (x, y, height, string, layer)."""
    out = []
    for e in flat(msp):
        t = e.dxftype()
        try:
            if t == "MTEXT":
                s = e.plain_text()
                out.append((e.dxf.insert.x, e.dxf.insert.y, e.dxf.char_height, s.replace("\n", " ").strip(), e.dxf.layer))
            elif t in ("TEXT", "ATTRIB"):
                p = e.dxf.align_point if e.dxf.hasattr("align_point") and (e.dxf.halign or e.dxf.valign) else e.dxf.insert
                out.append((p.x, p.y, e.dxf.height, (e.plain_text() if hasattr(e, "plain_text") else e.dxf.text).strip(), e.dxf.layer))
        except Exception:
            continue
    return [t for t in out if t[3]]


# ------------------------------------------------------------- geometry
def inside(f, x, y):
    return f[0] <= x <= f[2] and f[1] <= y <= f[3]


def outline(segs, res=0.05, close=0.65):
    """Gross outline of a floor: the region its walls, columns, windows and
    railings close off from outside. Door gaps up to `close` metres are closed.
    segs in metres. Returns (points, area)."""
    if not segs:
        return None, 0.0
    xs = [s[0] for s in segs] + [s[2] for s in segs]
    ys = [s[1] for s in segs] + [s[3] for s in segs]
    x0, y0 = min(xs) - 2, min(ys) - 2
    W, H = int((max(xs) + 2 - x0) / res) + 1, int((max(ys) + 2 - y0) / res) + 1
    while W * H > 60e6:  # keep the raster under ~60 MB on huge plates
        res *= 1.5
        W, H = int((max(xs) + 2 - x0) / res) + 1, int((max(ys) + 2 - y0) / res) + 1
    img = np.zeros((H, W), np.uint8)
    for s in segs:
        a = (int((s[0] - x0) / res), int((s[1] - y0) / res))
        b = (int((s[2] - x0) / res), int((s[3] - y0) / res))
        cv2.line(img, a, b, 255, 2)
    k = max(3, int(close / res) | 1)
    img = cv2.morphologyEx(img, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    ff = img.copy()
    mask = np.zeros((H + 2, W + 2), np.uint8)
    cv2.floodFill(ff, mask, (0, 0), 128)
    ins = np.where(ff == 128, 0, 255).astype(np.uint8)
    cs, _ = cv2.findContours(ins, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cs:
        return None, 0.0
    c = max(cs, key=cv2.contourArea)
    c = cv2.approxPolyDP(c, 2, True)
    pts = [(x0 + p[0][0] * res, y0 + p[0][1] * res) for p in c]
    if len(pts) < 3:
        return None, 0.0
    poly = Polygon(pts).buffer(0)
    return [[r3(x), r3(y)] for x, y in pts], poly.area


def bbox_of(segs):
    xs = [s[0] for s in segs] + [s[2] for s in segs]
    ys = [s[1] for s in segs] + [s[3] for s in segs]
    return (min(xs), min(ys), max(xs), max(ys)) if xs else None


def vote(pairs, tol=0.01):
    c = Counter((round(dx / tol) * tol, round(dy / tol) * tol) for dx, dy in pairs)
    return c.most_common(1)[0] if c else None


def cluster_boxes(boxes, gap):
    """Merge boxes closer than gap; returns merged boxes (x0, y0, x1, y1, n)."""
    out = [list(b) + [1] for b in boxes]
    changed = True
    while changed:
        changed = False
        out.sort()
        merged = []
        for b in out:
            for m in merged:
                if b[0] <= m[2] + gap and b[2] >= m[0] - gap and b[1] <= m[3] + gap and b[3] >= m[1] - gap:
                    m[0], m[1], m[2], m[3] = min(m[0], b[0]), min(m[1], b[1]), max(m[2], b[2]), max(m[3], b[3])
                    m[4] += b[4]
                    changed = True
                    break
            else:
                merged.append(b)
        out = merged
    return [tuple(b) for b in out]


# ---------------------------------------------------------------- names
WORDNUM = {w: i for i, w in enumerate(
    "GROUND FIRST SECOND THIRD FOURTH FIFTH SIXTH SEVENTH EIGHTH NINTH TENTH ELEVENTH TWELFTH THIRTEENTH FOURTEENTH "
    "FIFTEENTH SIXTEENTH SEVENTEENTH EIGHTEENTH NINETEENTH TWENTIETH".split())}
WORDNUM["NINETH"] = 9
WORDNUM["TWELVETH"] = 12


def classify_title(t):
    """A sheet title -> (kind, info). kind: plan | elevation | section | site | other."""
    T = re.sub(r"\s+", " ", t.upper()).strip()
    if re.search(r"\bSECTION\b|\bSEC\.? ?[A-Z]\s*[-']?\s*[A-Z]'?\b", T) and "PLAN" not in T:
        m = re.search(r"SECTION\s*[- ]?\s*([A-Z])\s*[-']?\s*([A-Z])?", T)
        return "section", {"letter": m.group(1) if m else None}
    if re.search(r"ELEVATION|\bELEV\b", T):
        face = "front" if re.search(r"FRONT|SOUTH|MAIN", T) else "rear" if re.search(r"REAR|BACK|NORTH", T) else \
            "left" if re.search(r"LEFT|L\.?H\.?S|WEST", T) else "right" if re.search(r"RIGHT|R\.?H\.?S|EAST", T) else None
        return "elevation", {"face": face}
    if re.search(r"SITE|LOCATION|KEY PLAN|LAYOUT PLAN", T) and not re.search(r"FLOOR PLAN", T):
        return "site", {}
    if re.search(r"PLAN", T):
        return "plan", floor_of(T)
    return "other", {}


def floor_of(T):
    """Which floor(s) a plan title names. Returns {zone, no, nos, name}."""
    T = T.upper()
    m = re.search(r"(?:BASEMENT|BSMT|\bB)\s*[- ]?(\d+)", T)
    if re.search(r"BASEMENT|BSMT", T) or (m and re.match(r"\s*B\d", T)):
        n = int(m.group(1)) if m else 1
        if re.search(r"LOWER", T):
            n = 2
        if re.search(r"UPPER", T):
            n = 1
        return {"zone": "basement", "no": n, "name": "Basement %d" % n}
    if re.search(r"STILT|PODIUM|PARKING", T):
        m = re.search(r"(\d+)", T)
        return {"zone": "podium", "no": int(m.group(1)) if m else None, "name": T.title().replace(" Floor Plan", "").replace(" Plan", "")}
    if re.search(r"LIFT MACHINE|\bLMR\b|MACHINE ROOM", T):
        return {"zone": "roof", "top": True, "key": "lmr", "name": "Lift machine room"}
    if re.search(r"O\.?H\.?T|OVERHEAD TANK|WATER TANK|\bTANK\b", T):
        return {"zone": "roof", "top": True, "key": "oht", "name": "Overhead tank"}
    if re.search(r"PUMP ROOM", T):
        return {"zone": "roof", "top": True, "key": "pump", "name": "Pump room"}
    if re.search(r"HEAD ROOM|MUMTY|STAIR ?CABIN", T):
        return {"zone": "roof", "top": True, "key": "cabin", "name": "Stair cabin"}
    if re.search(r"TERRACE|ROOF PLAN", T):
        return {"zone": "roof", "terrace": True, "key": "terrace", "name": "Terrace"}
    if re.search(r"\bROOF\b|PARAPET TOP|TOP OF (THE )?BUILDING", T):
        return {"zone": "roof", "key": "roof", "name": "Roof"}
    if re.search(r"GROUND|\bGF\b|\bG\.F\b|STILT", T):
        return {"zone": "ground", "no": 0, "name": "Ground floor"}
    if re.search(r"REFUGE", T):
        z = "refuge"
    else:
        z = "typical"
    nos = floor_numbers(T)
    if nos:
        return {"zone": z, "no": nos[0], "nos": nos, "name": ("Typical floor" if len(nos) > 1 else "%s floor" % ordinal(nos[0]))}
    if re.search(r"TYPICAL", T):
        return {"zone": "typical", "no": None, "nos": [], "name": "Typical floor"}
    return {"zone": None, "name": T.title()}


def ordinal(n):
    return "%d%s" % (n, "th" if 11 <= n % 100 <= 13 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th"))


def floor_numbers(T):
    """'TYPICAL 2ND TO 10TH & 12TH FLOOR PLAN' -> [2..10, 12]; 'SIXTH FLOOR' -> [6]."""
    T = T.upper().replace("TO", " TO ").replace("&", " , ").replace(" AND ", " , ")
    for w, i in sorted(WORDNUM.items(), key=lambda kv: -len(kv[0])):
        T = re.sub(r"\b%s\b" % w, str(i), T)
    T = re.sub(r"(\d+)\s*(ST|ND|RD|TH)\b", r"\1", T)
    nums = []
    for a, b in re.findall(r"(\d+)\s*(?:-|TO)\s*(\d+)", T):
        a, b = int(a), int(b)
        if 0 < a <= b < 200:
            nums += list(range(a, b + 1))
    T2 = re.sub(r"(\d+)\s*(?:-|TO)\s*(\d+)", " ", T)
    if re.search(r"FLOOR|LEVEL|TYPICAL|REFUGE", T2) or nums:
        for s in re.findall(r"(?<![\d.])(\d{1,3})(?![\d.])", T2):
            n = int(s)
            if 0 < n < 200:
                nums.append(n)
    return sorted(set(nums))


# RL texts: "+3.60", "FFL +12.450", "LVL. 4.42", "RL 30.15", "±0.00", "(+) 3.15 M"
RL_RX = re.compile(r"(?:±|\+/-|\(\+\)|\(-\)|[+-])?\s*\d{1,3}\.\d{2,3}\b")


def rl_value(s):
    """The RL a level text states, or None. Accepts +3.60 / -4.08 / ±0.00 / (+)3.15 / LVL. 12.30 M."""
    S = s.upper().replace(",", "")
    if not re.search(r"LVL|LEVEL|FFL|SSL|RL|\bEL\b|[±+]|\(-\)|GL|FLOOR|TERRACE|ROOF|BASEMENT|PLINTH", S):
        return None
    m = re.search(r"(±|\+/-|\(\+\)|\(-\)|[+-])?\s*(\d{1,3}\.\d{2,3})(?![\d.])", S)
    if not m:
        return None
    v = float(m.group(2))
    sign = m.group(1) or ""
    if sign in ("-", "(-)"):
        v = -v
    if abs(v) > 400:
        return None
    return v


def slugify(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40] or "building"


def write_json(path, obj, indent=1):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=indent, ensure_ascii=False)


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)
