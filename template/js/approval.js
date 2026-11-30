// Approval-ready drawing set (MCGM AutoDCR / PreDCR format), shared by every
// building app. The apps keep working on design drawings; on export an
// adapter describes the edited proposal (site + one or more buildings) and
// this module lays out one DXF by the rules learnt from an approved
// submission (RULEBOOK.md):
//
//   site       _MainPlot, _MainRoad, _RoadWidening, _RecreationOpenspace,
//              _Amenity, one _PropWork per building (+ its reference points)
//   building   its own _Building box: floor plans in two columns, ground
//              floor first, typical floors grouped ("TYPICAL - 1- 7, 9 FLOOR
//              PLAN"), then its _Section with one _FloorInSection per floor
//              at the real RLs and its _GroundLevel
//   floor      _Floor frame, outer wall (FSI: the paid core and the refuge
//              left out), carpet areas, rooms, lifts, stairs, passages,
//              refuge, ducts, parking, terrace items, reference points
//
// Every item is a closed LWPOLYLINE with its name (MTEXT) inside, on the
// same layer. Written into an AutoCAD 2000 DXF template (approval_template.js)
// with the approved set's layers, colours and reference blocks.
//
// Source of truth: ARCH_STANDARD/approval/approval.js (copied into each app by sync.py).
(function (DW) {
  'use strict';
  const EPS = 1e-6;

  // ------------------------------------------------------------ the writer
  function Writer() {
    const T = window.DW_PREDCR_TEMPLATE;
    let h = parseInt(/\$HANDSEED\n\s*5\n(\w+)/.exec(T)[1], 16);
    const owner = /  5\n(\w+)\n330\n\w+\n100\nAcDbSymbolTableRecord\n100\nAcDbBlockTableRecord\n  2\n\*Model_Space/.exec(T)[1];
    const out = [];
    const n = (v) => { const r = Math.round(v * 1e4) / 1e4; return (Object.is(r, -0) ? 0 : r).toFixed(4).replace(/\.?0+$/, '') || '0'; };
    const head = (type, layer, sub) => { out.push('  0', type, '  5', (h++).toString(16).toUpperCase(), '330', owner, '100', 'AcDbEntity', '  8', layer, '100', sub); };
    const clean = (s) => String(s).replace(/[\r\n]+/g, ' ').replace(/²/g, '2').replace(/[^\x20-\x7e]/g, '');
    return {
      count: 0,
      poly(layer, pts, closed) {
        if (pts.length < 2) return;
        head('LWPOLYLINE', layer, 'AcDbPolyline');
        out.push(' 90', String(pts.length), ' 70', closed === false ? '0' : '1');
        for (const p of pts) out.push(' 10', n(p[0]), ' 20', n(p[1]));
        this.count++;
      },
      // attachment: 1 top-left, 2 top-centre, 5 middle-centre (as the approved set uses them)
      mtext(layer, x, y, ht, s, att) { head('MTEXT', layer, 'AcDbMText'); out.push(' 10', n(x), ' 20', n(y), ' 30', '0', ' 40', n(ht), ' 71', String(att || 1), '  1', clean(s), '  7', 'PreDCRFont'); this.count++; },
      text(layer, x, y, ht, s) { head('TEXT', layer, 'AcDbText'); out.push(' 10', n(x), ' 20', n(y), ' 30', '0', ' 40', n(ht), '  1', clean(s), '  7', 'PreDCRFont', '100', 'AcDbText'); this.count++; },
      line(layer, a, b) { head('LINE', layer, 'AcDbLine'); out.push(' 10', n(a[0]), ' 20', n(a[1]), ' 30', '0', ' 11', n(b[0]), ' 21', n(b[1]), ' 31', '0'); this.count++; },
      insert(layer, block, x, y) { head('INSERT', layer, 'AcDbBlockReference'); out.push('  2', block, ' 10', n(x), ' 20', n(y), ' 30', '0'); this.count++; },
      done() {
        return T.replace('  2\nENTITIES\n  0\nENDSEC', '  2\nENTITIES\n' + out.join('\n') + '\n  0\nENDSEC')
          .replace(/(\$HANDSEED\n\s*5\n)\w+/, '$1' + h.toString(16).toUpperCase());
      },
    };
  }

  // -------------------------------------------------------------- geometry
  const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  DW.signedArea = area;
  const key = (p) => Math.round(p[0] * 1e4) + ',' + Math.round(p[1] * 1e4);
  // chain directed edges into closed loops; drop collinear vertices
  function loops(edges) {
    const from = new Map();
    for (const e of edges) { const k = key(e[0]); if (!from.has(k)) from.set(k, []); from.get(k).push(e); }
    const used = new Set(), out = [];
    for (const e of edges) {
      if (used.has(e)) continue;
      const loop = []; let cur = e, guard = 0;
      while (cur && !used.has(cur) && guard++ < 100000) {
        used.add(cur); loop.push(cur[0]);
        cur = (from.get(key(cur[1])) || []).find((x) => !used.has(x));
      }
      const s = [];
      for (let i = 0; i < loop.length; i++) {
        const a = loop[(i - 1 + loop.length) % loop.length], b = loop[i], c = loop[(i + 1) % loop.length];
        if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-9) s.push(b);
      }
      if (s.length >= 3) out.push(s);
    }
    return out.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
  }
  function cancel(edges) {
    const seen = new Map();
    for (const e of edges) {
      const k = key(e[0]) + '>' + key(e[1]), r = key(e[1]) + '>' + key(e[0]);
      if (seen.has(r) && seen.get(r).length) seen.get(r).pop(); else { if (!seen.has(k)) seen.set(k, []); seen.get(k).push(e); }
    }
    return [...seen.values()].flat();
  }
  // union of polygons that meet along axis-aligned edges: exact, notches and curves included
  DW.unionPolys = function (polys) {
    const ccw = polys.filter((p) => p.length >= 3 && Math.abs(area(p)) > 1e-6).map((p) => (area(p) < 0 ? p.slice().reverse() : p));
    const pts = ccw.flat(), edges = [];
    for (const p of ccw) for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      if (Math.abs(a[0] - b[0]) < EPS || Math.abs(a[1] - b[1]) < EPS) {
        const ax = Math.abs(a[0] - b[0]) < EPS ? 1 : 0, lo = Math.min(a[ax], b[ax]), hi = Math.max(a[ax], b[ax]), fix = a[1 - ax];
        const cut = [...new Set(pts.filter((q) => Math.abs(q[1 - ax] - fix) < EPS && q[ax] > lo + EPS && q[ax] < hi - EPS).map((q) => q[ax]))].sort((u, v) => u - v);
        const seq = [a[ax], ...(a[ax] < b[ax] ? cut : cut.reverse()), b[ax]];
        for (let k = 0; k + 1 < seq.length; k++) edges.push([ax ? [fix, seq[k]] : [seq[k], fix], ax ? [fix, seq[k + 1]] : [seq[k + 1], fix]]);
      } else edges.push([a, b]);
    }
    return loops(cancel(edges));
  };
  // a rectilinear region on a grid: inside(x, y) tested at each cell's centre
  DW.gridRegion = function (xs, ys, inside) {
    xs = [...new Set(xs.map((v) => Math.round(v * 1e4) / 1e4))].sort((a, b) => a - b);
    ys = [...new Set(ys.map((v) => Math.round(v * 1e4) / 1e4))].sort((a, b) => a - b);
    const cells = [];
    for (let j = 0; j + 1 < ys.length; j++) for (let i = 0; i + 1 < xs.length; i++) {
      if (inside((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2)) cells.push([[xs[i], ys[j]], [xs[i + 1], ys[j]], [xs[i + 1], ys[j + 1]], [xs[i], ys[j + 1]]]);
    }
    return DW.unionPolys(cells);
  };
  DW.pointIn = function (P, x, y) {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
    }
    return c;
  };
  // the floor's outer wall: its plate, less the paid core and the refuge;
  // rectilinear parts are cut exactly on a grid of every edge involved
  DW.outerWall = function (outline, minus) {
    const all = [outline, ...minus], xs = all.flat().map((p) => p[0]), ys = all.flat().map((p) => p[1]);
    const rect = (P) => P.length === 4 && P.every((p, i) => { const q = P[(i + 1) % 4]; return Math.abs(p[0] - q[0]) < EPS || Math.abs(p[1] - q[1]) < EPS; });
    if (rect(outline) || outline.every((p, i) => { const q = outline[(i + 1) % outline.length]; return Math.abs(p[0] - q[0]) < EPS || Math.abs(p[1] - q[1]) < EPS; })) {
      return DW.gridRegion(xs, ys, (x, y) => DW.pointIn(outline, x, y) && !minus.some((m) => DW.pointIn(m, x, y))).filter((l) => Math.abs(area(l)) > 0.5);
    }
    return null; // not rectilinear: the adapter cuts it from its own cells
  };
  // rooms labelled with their size ("LIFT 2.70 X 2.60"): a rectangle that size on the label
  const KIND = [
    [/FIRE\s*LIFT/i, '_LiftWell', 'FIRE LIFT'], [/CAR\s*LIFT/i, '_LiftWell', 'CAR LIFT'], [/SHUTTLE\s*LIFT|SERVICE\s*LIFT|S\.\s*LIFT/i, '_LiftWell', 'LIFT(P)'],
    [/LIFT\s*LOBBY|LOBBY/i, '_Passage', '(P)'], [/LIFT/i, '_LiftWell', 'LIFT(P)'], [/STAIR(?!CASE PRESS)/i, '_StairCase', '(P)'],
    [/ELEC|E\.D\./i, '_ServiceDuct', 'E.D.'], [/FIRE|F\.D\./i, '_ServiceDuct', 'F.D.'], [/SHAFT|DUCT/i, '_ServiceDuct', 'E.D.'],
    [/TOILET|W\.?C\.?\b/i, '_Room', 'TOILET'], [/PANTRY/i, '_Room', 'PANTRY'], [/STORE/i, '_Room', 'STORE'],
  ];
  DW.labelRooms = function (labels) {
    const out = [];
    for (const [x, y, t] of labels) {
      const m = /(\d+(?:\.\d+)?)\s*X\s*(\d+(?:\.\d+)?)/i.exec(t);
      if (!m) continue;
      const k = KIND.find(([re]) => re.test(t));
      if (!k) continue;
      const w = +m[1], d = +m[2];
      if (w < 0.5 || d < 0.5 || w > 30 || d > 30) continue;
      out.push({ layer: k[1], name: k[2], loop: [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]] });
    }
    return out;
  };

  // ------------------------------------------------------------------ names
  const ONES = ['', 'FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH', 'SEVENTH', 'EIGHTH', 'NINTH', 'TENTH', 'ELEVENTH', 'TWELFTH', 'THIRTEENTH', 'FOURTEENTH', 'FIFTEENTH', 'SIXTEENTH', 'SEVENTEENTH', 'EIGHTEENTH', 'NINETEENTH'];
  const TENS = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'], TENTH = ['', '', 'TWENTIETH', 'THIRTIETH', 'FORTIETH', 'FIFTIETH', 'SIXTIETH', 'SEVENTIETH', 'EIGHTIETH', 'NINETIETH'];
  DW.floorWord = (n) => (n < 20 ? ONES[n] : n % 10 ? TENS[Math.floor(n / 10)] + ONES[n % 10] : TENTH[n / 10]);
  // basements, top down: 1 BASEMENT; 2 UPPER, LOWER; 3 BASEMENT, UPPER, LOWER (approved set)
  const basement = (k, n) => (n === 1 ? 'BASEMENT' : n === 2 ? ['UPPER BASEMENT', 'LOWER BASEMENT'][k] : n === 3 ? ['BASEMENT', 'UPPER BASEMENT', 'LOWER BASEMENT'][k] : 'BASEMENT ' + (k + 1));
  DW.floorLabel = (f) => (f.kind === 'ground' ? 'GROUND' : f.kind === 'terrace' ? 'TERRACE' : f.kind === 'basement' ? basement(f.bindex, f.bcount) : DW.floorWord(f.no));
  // runs of four or more as "a- b", the rest by ", ": "1- 7, 9, 11, 13" but "5, 6, 7, 9" (approved set)
  DW.typicalList = function (ns) {
    const out = [];
    for (let i = 0; i < ns.length;) {
      let j = i; while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
      if (j - i >= 3) out.push(ns[i] + '- ' + ns[j]); else for (let k = i; k <= j; k++) out.push(String(ns[k]));
      i = j + 1;
    }
    return out.join(', ');
  };
  // tenements: floor no x 100 + unit; runs of four floors or more "101TO 701"; ground floor "001"
  DW.tenements = function (nos, unit) {
    const num = (no) => (no ? String(no * 100 + unit) : String(unit).padStart(3, '0'));
    const out = [];
    for (let i = 0; i < nos.length;) {
      let j = i; while (j + 1 < nos.length && nos[j + 1] === nos[j] + 1) j++;
      if (j - i >= 3) out.push(num(nos[i]) + 'TO ' + num(nos[j])); else for (let k = i; k <= j; k++) out.push(num(nos[k]));
      i = j + 1;
    }
    return out.join(',');
  };

  // ------------------------------------------------------------ compose
  // A = { project: {name, use: 'comm'|'resi'}, site: {plot, road, widening, rg[], amenity, lines},
  //       buildings: [{ letter, name, ref, propwork, floors: [...], section: {width}, elevation? }], notes }
  DW.approvalSet = function (A) {
    const w = Writer(), notes = [];
    const bbox = (pts) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }; };
    const segsPts = (lines) => { const a = []; for (const k in lines || {}) { const s = lines[k]; for (let i = 0; i < s.length; i += 2) a.push([s[i], s[i + 1]]); } return a; };
    function interior(loop) {
      const b = bbox(loop), c = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
      if (DW.pointIn(loop, c[0], c[1])) return c;
      for (let k = 1; k < 40; k++) for (let j = 1; j < 10; j++) { const x = b.x0 + (b.x1 - b.x0) * (k / 40), y = b.y0 + (b.y1 - b.y0) * (j / 10); if (DW.pointIn(loop, x, y)) return [x, y]; }
      return loop[0];
    }
    // a named item: closed poly, its name inside on the same layer
    const named = (layer, loop, name, ht, att, at) => {
      w.poly(layer, loop);
      const p = at || interior(loop);
      w.mtext(layer, p[0], p[1], ht || 0.25, name, att || 2);
    };
    const rect = (a, b) => [a, [b[0], a[1]], b, [a[0], b[1]]];
    const use = (A.project && A.project.use) || 'comm', fsiL = use === 'resi' ? '_ResiOuterWall' : '_CommOuterWall';
    w.mtext('PreDCR', 0, -4, 0.1, 'ProjType:Prop. Development', 1);

    // ---- site at the origin
    const site = A.site || {};
    const sitePts = [...(site.plot || []), ...((site.road && site.road.loop) || []), ...A.buildings.flatMap((b) => b.propwork || [])];
    const sb = bbox(sitePts.length ? sitePts : [[0, 0], [10, 10]]);
    const S = (p) => [p[0] - sb.x0 + 2, p[1] - sb.y0 + 2];
    if (site.plot) named('_MainPlot', site.plot.map(S), 'plot', 1.0);
    else notes.push('Main plot is not in the design drawing: draw it on _MainPlot.');
    if (site.road) named('_MainRoad', site.road.loop.map(S), site.road.name, 1.0);
    else notes.push('Main road is not in the design drawing: draw it on _MainRoad (overlapping the plot), its name starting with its width ("12.20 MT WIDE ... ROAD").');
    if (site.widening) named('_RoadWidening', site.widening.map(S), 'set back area', 1.0);
    for (const rg of site.rg || []) named('_RecreationOpenspace', rg.map(S), 'RECREATIONAL GROUND', 0.25);
    if (site.amenity) named('_Amenity', site.amenity.map(S), 'AMENITY', 0.25);
    if (site.lines) for (let i = 0; i < site.lines.length; i += 4) w.line('_SitePlan', S([site.lines[i], site.lines[i + 1]]), S([site.lines[i + 2], site.lines[i + 3]]));
    for (const b of A.buildings) {
      if (!b.propwork) continue;
      named('_PropWork', b.propwork.map(S), b.letter + '-1 (' + b.name + ')', 0.25);
      const r = S(b.ref); w.insert('_Floor', 'Direction Ref Point', r[0], r[1]); w.insert(fsiL, 'Common Point', r[0], r[1]);
    }

    // ---- buildings, side by side to the right of the site
    let bx = sb.x1 - sb.x0 + 30;
    const summary = [];
    for (const B of A.buildings) {
      const floors = B.floors.map((f) => ({ ...f, label: DW.floorLabel(f) }));
      // group floors whose drawings are identical (typical plans)
      const groups = [];
      for (const f of floors) {
        const g = f.kind === 'floor' && groups.find((x) => x.typical && x.sig === f.sig);
        if (g) g.floors.push(f); else groups.push({ sig: f.sig, typical: f.kind === 'floor', floors: [f] });
      }
      for (const g of groups) {
        g.name = g.floors.length > 1 ? 'TYPICAL - ' + DW.typicalList(g.floors.map((f) => f.no)) + ' FLOOR PLAN' : g.floors[0].label + ' FLOOR PLAN';
        const f = g.floors[0], pts = [...(f.outline || []), ...segsPts(f.lines), ...(f.items || []).flatMap((i) => i.loop)];
        g.box = bbox(pts.length ? pts : [[0, 0], [10, 10]]);
      }
      // plan order: ground floor first, floors upward, terrace, then basements
      const rank = (g) => { const f = g.floors[0]; return f.kind === 'ground' ? 0 : f.kind === 'floor' ? 1 + Math.min(...g.floors.map((x) => x.no)) / 1000 : f.kind === 'terrace' ? 2 : 3 + f.bindex / 10; };
      groups.sort((a, b) => rank(a) - rank(b));
      const cw = Math.max(...groups.map((g) => g.box.x1 - g.box.x0)) + 10, chh = Math.max(...groups.map((g) => g.box.y1 - g.box.y0)) + 12;
      const top = 0;
      groups.forEach((g, n) => {
        const f = g.floors[0], col = n % 2, row = Math.floor(n / 2);
        const ox = bx + 6 + col * cw - g.box.x0 + 4, oy = top - (row + 1) * chh - g.box.y0 + 6, P = (p) => [p[0] + ox, p[1] + oy];
        const c0 = P([g.box.x0 - 4, g.box.y0 - 6]), c1 = P([g.box.x1 + 4, g.box.y1 + 4]);
        w.poly('_Floor', rect(c0, c1));
        w.mtext('_Floor', c0[0] + 0.5, c0[1] + 2.4, 0.5, g.name, 1);
        for (const layer in f.lines || {}) { const s = f.lines[layer]; for (let i = 0; i < s.length; i += 4) w.line(layer, P([s[i], s[i + 1]]), P([s[i + 2], s[i + 3]])); }
        // outer walls: commercial or residential per poly (shops below flats), else the floor's or project's use
        for (const o of f.fsi || []) {
          const lp = Array.isArray(o) ? o : o.loop;
          const L = !Array.isArray(o) && o.layer ? o.layer : f.use === 'resi' ? '_ResiOuterWall' : f.use === 'comm' ? '_CommOuterWall' : fsiL;
          w.poly(L, lp.map(P));
        }
        const park = { L: 0, S: 0 };
        for (const it of f.items || []) {
          let nm = it.name;
          if (it.tenement) nm = DW.tenements(g.floors.map((x) => x.no || 0), it.tenement);
          if (it.parking) nm = 'CP-' + it.parking + '-' + (++park[it.parking]); // numbered per floor
          if (it.open) { w.poly(it.layer, it.loop.map(P), false); continue; }
          if (nm == null) { w.poly(it.layer, it.loop.map(P)); continue; } // columns, door and window frames carry no name
          named(it.layer, it.loop.map(P), nm, it.ht || 0.25, it.parking ? 5 : 2);
        }
        const r = P(B.ref); w.insert('_Floor', 'Direction Ref Point', r[0], r[1]); w.insert(fsiL, 'Common Point', r[0], r[1]);
        g.cell = { x0: c0[0], y0: c0[1], x1: c1[0], y1: c1[1] };
      });
      const pb = { x0: Math.min(...groups.map((g) => g.cell.x0)), y0: Math.min(...groups.map((g) => g.cell.y0)), x1: Math.max(...groups.map((g) => g.cell.x1)), y1: Math.max(...groups.map((g) => g.cell.y1)) };

      // ---- section: every floor at its RL, one width; terrace a 1.5 m parapet band
      const width = (B.section && B.section.width) || Math.max(8, ...floors.map((f) => (f.span ? f.span[1] - f.span[0] : 10)));
      const zMin = Math.min(...floors.map((f) => f.rl)), zTop = Math.max(...floors.map((f) => f.rl + (f.kind === 'terrace' ? 1.5 : f.h)));
      const sx = pb.x1 + 10, sy = pb.y1 - (zTop - zMin) - 14 - zMin, Q = (a, z) => [sx + a, sy + z];
      const s0 = Q(-3, zMin - 4), s1 = Q(width + 9, zTop + 4);
      named('_Section', rect(s0, s1), 'SECTION', 0.25, 1, [s0[0] + 0.5, s1[1] - 0.5]);
      for (const layer in (B.section && B.section.lines) || {}) {
        const s = B.section.lines[layer], a0 = B.section.a0 || 0;
        for (let i = 0; i < s.length; i += 4) w.line(layer, Q(s[i] - a0, s[i + 1]), Q(s[i + 2] - a0, s[i + 3]));
      }
      for (const f of floors) {
        const tw = f.kind === 'terrace', h = tw ? 1.5 : f.h, x0 = tw ? 2 : 0, x1 = tw ? width - 2 : width;
        const p0 = Q(x0, f.rl), p1 = Q(x1, f.rl + h);
        w.poly('_FloorInSection', rect(p0, p1));
        w.mtext('_FloorInSection', p0[0] + 0.2, p1[1] - 0.15, 0.25, f.label + ' FLOOR', 1);
      }
      // above the terrace, as every approved section draws them: the staircase cabin
      // (4.0 x 2.2) beyond the terrace band, the lift machine room (4.0 x 2.9) from 1.5 m
      // up over the band's end, the overhead tank (4.0 x 2.2) on the cabin
      const terr = floors.find((f) => f.kind === 'terrace');
      if (terr && B.section !== false && !(B.section && B.section.cabin === false)) {
        const tx = width - 2, z = terr.rl;
        named('_StairCase', rect(Q(tx, z), Q(tx + 4, z + 2.2)), 'STAIRCASE CABIN', 0.25, 2);
        if (B.lifts !== false) named('_LiftWell', rect(Q(tx - 4, z + 1.5), Q(tx, z + 4.4)), 'LIFT MACHINE ROOM', 0.25, 2);
        named('_Tank', rect(Q(tx, z + 2.2), Q(tx + 4, z + 4.4)), '(O/H)TANK(' + (B.tank || A.buildings.indexOf(B) + 1) + ')', 0.25, 2);
      }
      const g0 = Q(-2, B.ground || 0), g1 = Q(width + 2, B.ground || 0);
      w.poly('_GroundLevel', [g0, g1], false); w.mtext('_GroundLevel', g0[0], g0[1] + 0.35, 0.25, 'GL', 1);
      let right = s1[0];
      if (B.elevation) { // optional: for printing only (the approved set has none)
        const ex = right + 6 - B.elevation.a0, E = (a, z) => [ex + a, sy + z];
        const e0 = E(B.elevation.a0 - 3, zMin - 4), e1 = E(B.elevation.a1 + 3, zTop + 4);
        named('_Elevation', rect(e0, e1), 'ELEVATION', 0.5, 1, [e0[0] + 0.5, e1[1] - 0.5]);
        for (const layer in B.elevation.lines) { const s = B.elevation.lines[layer]; for (let i = 0; i < s.length; i += 4) w.line('_Elevation', E(s[i], s[i + 1]), E(s[i + 2], s[i + 3])); }
        right = e1[0];
      }
      const b0 = [bx, Math.min(pb.y0, s0[1]) - 4], b1 = [right + 4, Math.max(pb.y1, s1[1]) + 6];
      named('_Building', rect(b0, b1), B.letter + ' (' + B.name + ')', 1.0, 1, [b0[0] + 1, b1[1] - 1]);
      summary.push({ building: B.letter + ' (' + B.name + ')', plans: groups.map((g) => g.name), floors: floors.length });
      bx = b1[0] + 20;
    }

    // ---- what was generated, and what is left to PreDCR (printed only)
    const all = [...(A.notes || []), ...notes];
    const lines = ['APPROVAL SET GENERATED FROM THE DESIGN MODEL - ' + ((A.project && A.project.name) || '').toUpperCase(),
      summary.map((s) => s.building + ': ' + s.plans.length + ' plans, ' + s.floors + ' floors').join('; '),
      ...all,
      'In PreDCR: Mark Margin; mark staircase flight and landing lines; insert doors and windows; Verify Closed Poly and clear the failed list before submission.'];
    lines.forEach((t, k) => w.text('DW-APPROVAL-NOTES', 0, -8 - k * 1.2, 0.6, t));
    return { text: w.done(), count: w.count, buildings: summary, plans: summary.reduce((t, s) => t + s.plans.length, 0), floors: summary.reduce((t, s) => t + s.floors, 0), names: summary.flatMap((s) => s.plans) };
  };
})(window.DW = window.DW || {});
