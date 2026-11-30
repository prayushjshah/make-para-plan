// Floor segmentation: the office floors are cut into units by a grid of
// divider lines (x and y, in drawing coordinates, so they move with the
// façade stretches). Each grid cell belongs to a unit; the cores are fixed
// blocks no unit owns. A unit's area is the floor outline clipped to its
// cells, so the façade's notches and curves are counted exactly.
// Layouts belong to a floor type and a floor may carry its own copy, so any
// edit is for every floor of the type or for one floor (as in Dhuruwadi).
//
// A unit can push its own façade out or in on any side it reaches: the
// outline beyond the furthest core edge in the unit's span moves, only
// across the unit's own rows (or columns).
(function (DW) {
  'use strict';
  const r2 = DW.r2;
  const USES = DW_DRAWINGS.standard.uses;
  DW.USES = {};
  for (const k in USES) DW.USES[k] = USES[k];
  // the building's main unit use (office / flat / shop) gets one pastel per
  // unit, so neighbours read apart; other uses keep their standard colour
  DW.MAIN = (window.DW_BUILDING && window.DW_BUILDING.unitUse) || 'office';
  DW.OFFICE = ['#cfe3b4', '#b7dccf', '#e7dfa6', '#c5d6ee', '#e5cfe0', '#d3e8c4', '#f0d4bd', '#c9e2e8'];
  DW.unitColor = (u) => (u.use === DW.MAIN ? DW.OFFICE[u.k % DW.OFFICE.length] : (DW.USES[u.use] || DW.USES[DW.MAIN] || { color: '#dcdccf' }).color);
  const BIG = 1e3, EPS = 1e-6;

  function area(P) { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; }
  // Sutherland–Hodgman: a polygon (notches and all) clipped to a rectangle
  function clip(P, x0, y0, x1, y1) {
    const edges = [[(p) => p[0] >= x0, (p, q) => [x0, p[1] + (q[1] - p[1]) * (x0 - p[0]) / (q[0] - p[0])]],
      [(p) => p[0] <= x1, (p, q) => [x1, p[1] + (q[1] - p[1]) * (x1 - p[0]) / (q[0] - p[0])]],
      [(p) => p[1] >= y0, (p, q) => [p[0] + (q[0] - p[0]) * (y0 - p[1]) / (q[1] - p[1]), y0]],
      [(p) => p[1] <= y1, (p, q) => [p[0] + (q[0] - p[0]) * (y1 - p[1]) / (q[1] - p[1]), y1]]];
    let out = P;
    for (const [inside, cut] of edges) {
      const src = out; out = [];
      for (let i = 0; i < src.length; i++) {
        const p = src[i], q = src[(i + 1) % src.length];
        if (inside(q)) { if (!inside(p)) out.push(cut(p, q)); out.push(q); } else if (inside(p)) out.push(cut(p, q));
      }
      if (!out.length) return [];
    }
    return out;
  }
  DW.polyArea = area;
  DW.clipRect = clip;

  // ------------------------------------------------------------- layouts
  DW.layoutKey = (l) => (l.zone === 'refuge' ? 'refuge' : l.zone === 'typical' || l.zone === 'podium' ? 'typical' : null);
  DW.layoutOf = function (S, i) {
    const l = S.levels[i], key = l && DW.layoutKey(l);
    if (!key) return null;
    if (l.layout) return { lay: l.layout, own: true, key };
    if (l.zone === 'podium' && !S.cutPodium) return null; // podium floors are cut into units only when building.js asks (cutPodium)
    return S.layouts[key] ? { lay: S.layouts[key], own: false, key } : null;
  };
  function target(S, i, scope) {
    const l = S.levels[i], key = DW.layoutKey(l);
    if (scope === 'floor' || l.layout) { if (!l.layout) l.layout = DW.clone(S.layouts[key]); return l.layout; }
    return S.layouts[key];
  }
  const where = (S, i, scope, D) => {
    if (scope !== 'floor' && !S.levels[i].layout) return ' on every ' + (DW.layoutKey(S.levels[i]) === 'refuge' ? 'refuge floor' : 'typical floor');
    return ' on the ' + (D || DW.derive(S)).levels[i].name + ' only';
  };

  // ------------------------------------------------------- floor geometry
  // the cut of one floor: mapped user lines and cores, pushes, the pushed
  // outline, every cell's polygon and every unit's area
  DW.cutFloor = function (S, D, L, lay, outline) {
    const X = D.X, Y = D.Y, cores = (S.cores || []).map(DW.coreBox).map((c) => [X(c[0]), Y(c[1]), X(c[2]), Y(c[3])]);
    const ux = lay.xs.map(X), uy = lay.ys.map(Y);
    const ncol = ux.length + 1, nrow = uy.length + 1;
    const colOf = (x) => { let k = 0; while (k < ux.length && x > ux[k]) k++; return k; };
    const rowOf = (y) => { let k = 0; while (k < uy.length && y > uy[k]) k++; return k; };
    const cell = (r, c) => (lay.cells[r] ? lay.cells[r][c] : -1);
    const units = lay.units.map((u, k) => ({ k, name: u.name, use: u.use, push: u.push || {}, cells: [], area: 0, reach: {} }));
    // where each unit reaches the façade: rows (E / W) or columns (N / S)
    const span = (k, side) => {
      const out = [];
      if (side === 'E' || side === 'W') {
        const c = side === 'E' ? ncol - 1 : 0;
        for (let r = 0; r < nrow; r++) if (cell(r, c) === k) out.push([r ? uy[r - 1] : -BIG, r < uy.length ? uy[r] : BIG]);
      } else {
        const r = side === 'N' ? nrow - 1 : 0;
        for (let c = 0; c < ncol; c++) if (cell(r, c) === k) out.push([c ? ux[c - 1] : -BIG, c < ux.length ? ux[c] : BIG]);
      }
      return out;
    };
    // the pushes: beyond the furthest core edge (or the stretch line) in the unit's span
    const pushes = [];
    for (const u of units) {
      for (const side of ['E', 'W', 'N', 'S']) {
        const iv = span(u.k, side);
        if (!iv.length) continue;
        const h = side === 'E' || side === 'W';
        let line = side === 'E' ? X(S.stretch.x) : side === 'W' ? X(S.stretch.x) : Y(S.stretch.y);
        for (const c of cores) for (const [lo, hi] of iv) {
          const a = h ? c[1] : c[0], b = h ? c[3] : c[2];
          if (b <= lo + EPS || a >= hi - EPS) continue;
          if (side === 'E') line = Math.max(line, c[2]); else if (side === 'W') line = Math.min(line, c[0]);
          else if (side === 'N') line = Math.max(line, c[3]); else line = Math.min(line, c[1]);
        }
        // only where the floor actually reaches past the cores on that side
        const out = outline.some((q) => {
          const al = h ? q[1] : q[0];
          if (!iv.some(([lo, hi]) => al > lo + EPS && al < hi - EPS)) return false;
          return side === 'E' ? q[0] > line + 0.3 : side === 'W' ? q[0] < line - 0.3 : side === 'N' ? q[1] > line + 0.3 : q[1] < line - 0.3;
        });
        if (!out) continue;
        u.reach[side] = { iv, line };
        const p = u.push[side] || 0;
        if (p) pushes.push({ side, iv, line, p });
      }
    }
    const moved = DW.pushPolygon(outline, pushes);
    // the cells: user lines and core edges together, so a cell is all core or none
    const xs = [...new Set([...ux, ...cores.flatMap((c) => [c[0], c[2]])])].sort((a, b) => a - b);
    const ys = [...new Set([...uy, ...cores.flatMap((c) => [c[1], c[3]])])].sort((a, b) => a - b);
    const gx = [-BIG, ...xs, BIG], gy = [-BIG, ...ys, BIG];
    for (let j = 0; j + 1 < gy.length; j++) for (let i = 0; i + 1 < gx.length; i++) {
      const x0 = gx[i], x1 = gx[i + 1], y0 = gy[j], y1 = gy[j + 1], cx = (Math.max(x0, -BIG / 2) + Math.min(x1, BIG / 2)) / 2;
      const cxm = x0 === -BIG ? x1 - 0.01 : x1 === BIG ? x0 + 0.01 : (x0 + x1) / 2, cym = y0 === -BIG ? y1 - 0.01 : y1 === BIG ? y0 + 0.01 : (y0 + y1) / 2;
      if (cores.some((c) => cxm > c[0] && cxm < c[2] && cym > c[1] && cym < c[3])) continue;
      const k = cell(rowOf(cym), colOf(cxm));
      if (k == null || k < 0 || !units[k]) continue;
      const poly = clip(moved, x0, y0, x1, y1);
      if (poly.length < 3) continue;
      const a = area(poly);
      if (a < 1e-4) continue;
      units[k].cells.push(poly); units[k].area += a;
      void cx;
    }
    for (const u of units) {
      u.area = r2(u.area);
      const big = u.cells.slice().sort((p, q) => area(q) - area(p))[0];
      u.at = big ? big.reduce((s, p) => [s[0] + p[0] / big.length, s[1] + p[1] / big.length], [0, 0]) : null;
    }
    return { units, outline: moved, pushes, ux, uy, cores, colOf, rowOf, cell, ncol, nrow };
  };

  // push parts of a polygon: vertices beyond the line, inside the span, move
  DW.pushPolygon = function (P, pushes) {
    if (!pushes.length) return P;
    let out = P.slice();
    for (const pu of pushes) {
      const h = pu.side === 'E' || pu.side === 'W', ax = h ? 1 : 0; // the span runs along y for E / W
      const cuts = pu.iv.flatMap(([lo, hi]) => [lo, hi]).filter((v) => Math.abs(v) < BIG / 2);
      // where the polygon crosses a span end it gets two vertices there: the
      // one on the span side moves, the other stays, so the façade steps
      const inSpan = (v) => pu.iv.some(([lo, hi]) => v > lo + EPS && v < hi - EPS);
      const beyond = (p) => (pu.side === 'E' ? p[0] > pu.line + EPS : pu.side === 'W' ? p[0] < pu.line - EPS : pu.side === 'N' ? p[1] > pu.line + EPS : p[1] < pu.line - EPS);
      const mv = (p, on) => (on && beyond(p) ? (h ? [p[0] + (pu.side === 'E' ? pu.p : -pu.p), p[1]] : [p[0], p[1] + (pu.side === 'N' ? pu.p : -pu.p)]) : p);
      const src = out; out = [];
      for (let i = 0; i < src.length; i++) {
        const p = src[i], q = src[(i + 1) % src.length];
        out.push(mv(p, inSpan(p[ax])));
        const ts = cuts.map((v) => (q[ax] !== p[ax] ? (v - p[ax]) / (q[ax] - p[ax]) : -1)).filter((t) => t > EPS && t < 1 - EPS).sort((a, b) => a - b);
        let prev = p;
        for (const t of ts) {
          const c = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
          const before = inSpan((prev[ax] + c[ax]) / 2), next = ts.find((x) => x > t), end = next != null ? p[ax] + (q[ax] - p[ax]) * next : q[ax];
          const after = inSpan((c[ax] + end) / 2);
          out.push(mv(c, before), mv(c, after));
          prev = c;
        }
      }
    }
    return out;
  };
  DW.pushPoint = function (p, pushes) {
    let [x, y] = p;
    for (const pu of pushes) {
      const h = pu.side === 'E' || pu.side === 'W', along = h ? p[1] : p[0];
      if (!pu.iv.some(([lo, hi]) => along >= lo - EPS && along <= hi + EPS)) continue;
      if (pu.side === 'E' && p[0] > pu.line + EPS) x += pu.p;
      else if (pu.side === 'W' && p[0] < pu.line - EPS) x -= pu.p;
      else if (pu.side === 'N' && p[1] > pu.line + EPS) y += pu.p;
      else if (pu.side === 'S' && p[1] < pu.line - EPS) y -= pu.p;
    }
    return [x, y];
  };
  // a drawn line through the pushes: cut at the span ends so it steps cleanly
  DW.pushSegment = function (a, b, pushes) {
    if (!pushes.length) return [[a, b]];
    const ts = [];
    for (const pu of pushes) {
      const ax = pu.side === 'E' || pu.side === 'W' ? 1 : 0;
      for (const [lo, hi] of pu.iv) for (const v of [lo, hi]) {
        if (Math.abs(v) >= BIG / 2 || b[ax] === a[ax]) continue;
        const t = (v - a[ax]) / (b[ax] - a[ax]);
        if (t > EPS && t < 1 - EPS) ts.push(t);
      }
    }
    ts.sort((x, y) => x - y);
    const pts = [a, ...ts.map((t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]), b];
    const out = [];
    for (let k = 0; k + 1 < pts.length; k++) {
      const m = [(pts[k][0] + pts[k + 1][0]) / 2, (pts[k][1] + pts[k + 1][1]) / 2];
      // move each piece by its middle, so a piece never shears across a span end
      const d = DW.pushPoint(m, pushes), dx = d[0] - m[0], dy = d[1] - m[1];
      out.push([[pts[k][0] + dx, pts[k][1] + dy], [pts[k + 1][0] + dx, pts[k + 1][1] + dy]]);
    }
    return out;
  };

  // dividers to draw: runs of user lines where the units either side differ
  DW.dividers = function (cut, outlineBox) {
    const out = [], { ux, uy, cell, ncol, nrow } = cut, b = outlineBox;
    const xb = [b.x0, ...ux, b.x1], yb = [b.y0, ...uy, b.y1];
    ux.forEach((x, j) => {
      let run = null;
      for (let r = 0; r < nrow; r++) {
        const diff = cell(r, j) !== cell(r, j + 1) && (cell(r, j) >= 0 || cell(r, j + 1) >= 0);
        if (diff) { if (!run) run = [yb[r], yb[r + 1]]; else run[1] = yb[r + 1]; } else if (run) { out.push({ axis: 'x', j, a: [x, run[0]], b: [x, run[1]] }); run = null; }
      }
      if (run) out.push({ axis: 'x', j, a: [x, run[0]], b: [x, run[1]] });
    });
    uy.forEach((y, j) => {
      let run = null;
      for (let c = 0; c < ncol; c++) {
        const diff = cell(j, c) !== cell(j + 1, c) && (cell(j, c) >= 0 || cell(j + 1, c) >= 0);
        if (diff) { if (!run) run = [xb[c], xb[c + 1]]; else run[1] = xb[c + 1]; } else if (run) { out.push({ axis: 'y', j, a: [run[0], y], b: [run[1], y] }); run = null; }
      }
      if (run) out.push({ axis: 'y', j, a: [run[0], y], b: [run[1], y] });
    });
    return out;
  };

  // ----------------------------------------------------------------- edits
  // inverse of the façade stretch (to store a dragged line in drawing coordinates)
  DW.unX = (S, x) => { const X0 = S.stretch.x, G = S.grow; return x > X0 + G.E ? x - G.E : x < X0 - G.W ? x + G.W : X0; };
  DW.unY = (S, y) => { const Y0 = S.stretch.y, G = S.grow; return y > Y0 + G.N ? y - G.N : y < Y0 - G.S ? y + G.S : Y0; };
  function unitBox(lay, k) {
    let r0 = Infinity, r1 = -1, c0 = Infinity, c1 = -1;
    lay.cells.forEach((row, r) => row.forEach((v, c) => { if (v === k) { r0 = Math.min(r0, r); r1 = Math.max(r1, r); c0 = Math.min(c0, c); c1 = Math.max(c1, c); } }));
    return r1 < 0 ? null : { r0, r1, c0, c1 };
  }
  // remove grid lines that no longer divide anything
  function tidy(lay) {
    for (let j = lay.xs.length - 1; j >= 0; j--) if (lay.cells.every((row) => row[j] === row[j + 1])) { lay.xs.splice(j, 1); lay.cells.forEach((row) => row.splice(j + 1, 1)); }
    for (let j = lay.ys.length - 1; j >= 0; j--) if (lay.cells[j].every((v, c) => v === lay.cells[j + 1][c])) { lay.ys.splice(j, 1); lay.cells.splice(j + 1, 1); }
  }
  const outlineBox = (S, i) => {
    const p = DW.planFor(S.levels[i].src), o = p.outline;
    return { x0: Math.min(...o.map((q) => q[0])), x1: Math.max(...o.map((q) => q[0])), y0: Math.min(...o.map((q) => q[1])), y1: Math.max(...o.map((q) => q[1])) };
  };

  DW.edit.unitSplit = function (S, i, scope, k) {
    const lay = target(S, i, scope), bx = unitBox(lay, k), u = lay.units[k];
    if (!bx) return null;
    const ob = outlineBox(S, i);
    const lo = (arr, n, min) => (n ? arr[n - 1] : min), hi = (arr, n, max) => (n < arr.length ? arr[n] : max);
    const x0 = lo(lay.xs, bx.c0, ob.x0), x1 = hi(lay.xs, bx.c1, ob.x1), y0 = lo(lay.ys, bx.r0, ob.y0), y1 = hi(lay.ys, bx.r1, ob.y1);
    const nk = lay.units.length;
    lay.units.push({ name: u.name.replace(/ [A-Z]$/, '') + ' B', use: u.use });
    if (!/ [A-Z]$/.test(u.name)) u.name += ' A';
    if (x1 - x0 >= y1 - y0) { // split across x
      if (x1 - x0 < 4) { lay.units.pop(); return null; }
      const m = Math.round((x0 + x1) / 2 * 100) / 100, j = lay.xs.filter((v) => v < m).length;
      lay.xs.splice(j, 0, m);
      lay.cells.forEach((row) => row.splice(j + 1, 0, row[j]));
      lay.cells.forEach((row) => row.forEach((v, c) => { if (v === k && c > j) row[c] = nk; }));
    } else {
      if (y1 - y0 < 4) { lay.units.pop(); return null; }
      const m = Math.round((y0 + y1) / 2 * 100) / 100, j = lay.ys.filter((v) => v < m).length;
      lay.ys.splice(j, 0, m);
      lay.cells.splice(j + 1, 0, lay.cells[j].slice());
      lay.cells.forEach((row, r) => row.forEach((v, c) => { if (v === k && r > j) row[c] = nk; }));
    }
    return 'Split ' + u.name.replace(/ A$/, '') + ' in two' + where(S, i, scope);
  };
  DW.edit.unitMerge = function (S, i, scope, k) {
    const lay = target(S, i, scope);
    if (lay.units.length < 2) return null;
    // the neighbour sharing the longest edge
    const share = {};
    lay.cells.forEach((row, r) => row.forEach((v, c) => {
      if (v !== k) return;
      for (const [rr, cc] of [[r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]]) { const w = lay.cells[rr] && lay.cells[rr][cc]; if (w != null && w >= 0 && w !== k) share[w] = (share[w] || 0) + 1; }
    }));
    const j = +Object.keys(share).sort((a, b) => share[b] - share[a] || a - b)[0];
    if (!isFinite(j)) return null;
    const a = lay.units[k].name, b = lay.units[j].name;
    lay.cells.forEach((row) => row.forEach((v, c) => { if (v === j) row[c] = k; else if (v > j) row[c] = v - 1; }));
    lay.units.splice(j, 1);
    tidy(lay);
    return 'Merged ' + a + ' and ' + b + where(S, i, scope);
  };
  // move user line j (axis x or y) to v (building coordinates), kept 1.5 m from its neighbours
  DW.edit.unitMove = function (S, i, scope, axis, j, v) {
    const lay = target(S, i, scope), arr = axis === 'x' ? lay.xs : lay.ys;
    if (j < 0 || j >= arr.length) return null;
    v = axis === 'x' ? DW.unX(S, v) : DW.unY(S, v);
    const lo = j ? arr[j - 1] + 1.5 : -Infinity, hi = j + 1 < arr.length ? arr[j + 1] - 1.5 : Infinity;
    arr[j] = Math.round(Math.max(lo, Math.min(hi, v)) * 100) / 100;
    return 'Divider moved' + where(S, i, scope);
  };
  DW.edit.unitUse = function (S, i, scope, k, use) {
    const lay = target(S, i, scope);
    lay.units[k].use = use;
    if (use === 'refuge' && !/refuge/i.test(lay.units[k].name)) lay.units[k].name = 'Refuge';
    return lay.units[k].name + ' is now ' + DW.USES[use].label.toLowerCase() + where(S, i, scope);
  };
  DW.edit.unitName = function (S, i, scope, k, name) {
    const lay = target(S, i, scope);
    name = String(name).trim().slice(0, 32);
    if (!name) return null;
    lay.units[k].name = name;
    return 'Renamed to ' + name;
  };
  // aim unit k at an area by moving the divider it shares most with a neighbour
  DW.edit.unitArea = function (S, i, scope, k, want) {
    const lay = target(S, i, scope);
    if (!isFinite(want) || lay.units.length < 2) return null;
    const cand = [];
    lay.xs.forEach((_, j) => { let n = 0; lay.cells.forEach((row) => { if ((row[j] === k) !== (row[j + 1] === k)) n++; }); if (n) cand.push(['x', j, n]); });
    lay.ys.forEach((_, j) => { let n = 0; lay.cells[j].forEach((v, c) => { if ((v === k) !== (lay.cells[j + 1][c] === k)) n++; }); if (n) cand.push(['y', j, n]); });
    if (!cand.length) return null;
    const D = DW.derive(S), L = D.levels[i], ob = outlineBox(S, i);
    // the divider whose travel changes unit k's area the most (one through a core changes little)
    let best = null;
    for (const [axis, j] of cand) {
      const arr = axis === 'x' ? lay.xs : lay.ys, keep = arr[j];
      const lo = j ? arr[j - 1] + 1.5 : (axis === 'x' ? ob.x0 : ob.y0) + 1.5, hi = j + 1 < arr.length ? arr[j + 1] - 1.5 : (axis === 'x' ? ob.x1 : ob.y1) - 1.5;
      const at = (v) => { arr[j] = v; return DW.cutFloor(S, D, L, lay, L.baseOutline).units[k].area; };
      const a0 = at(lo), a1 = at(hi);
      arr[j] = keep;
      if (!best || Math.abs(a1 - a0) > best.swing) best = { axis, j, lo, hi, swing: Math.abs(a1 - a0), up: a1 > a0 };
    }
    const { axis, j, lo: lo0, hi: hi0, up } = best, arr = axis === 'x' ? lay.xs : lay.ys;
    const areaAt = (v) => { arr[j] = v; return DW.cutFloor(S, D, L, lay, L.baseOutline).units[k].area; };
    let a = lo0, b = hi0;
    for (let it = 0; it < 30; it++) { const m = (a + b) / 2; if ((areaAt(m) < want) === up) a = m; else b = m; }
    arr[j] = Math.round((a + b) / 2 * 100) / 100;
    return lay.units[k].name + ' → ' + DW.cutFloor(S, D, L, lay, L.baseOutline).units[k].area.toFixed(2) + ' m²' + where(S, i, scope, D);
  };
  const SIDE = { S: 'south', N: 'north', E: 'east', W: 'west' };
  DW.edit.unitPush = function (S, i, scope, k, side, v) {
    const lay = target(S, i, scope), u = lay.units[k];
    if (!u || !isFinite(v)) return null;
    v = Math.round(Math.max(-3, Math.min(4, v)) * 20) / 20;
    if ((u.push && u.push[side] || 0) === v) return null;
    u.push = Object.assign({}, u.push, { [side]: v });
    if (!v) delete u.push[side];
    return u.name + ' ' + SIDE[side] + ' façade ' + (v > 0 ? 'out ' : v < 0 ? 'in ' : 'back ') + (v ? Math.abs(v).toFixed(2) + ' m' : '') + where(S, i, scope);
  };
  DW.edit.unitFollow = function (S, i) {
    if (!S.levels[i].layout) return null;
    delete S.levels[i].layout;
    return 'Floor follows its type again';
  };
})(typeof window !== 'undefined' ? (window.DW = window.DW || {}) : (global.DW = global.DW || {}));
