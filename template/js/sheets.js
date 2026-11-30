// Drawing sheets: every plan, elevation and section is the drawn linework,
// mapped through the live model (D). Plans move with the side stretches;
// elevations and sections also move floor band by floor band. Handles are
// the same on every drawing kind: sides (E / W / N / S) and floor lines.
(function (DW) {
  'use strict';
  const STD = DW_DRAWINGS.standard;
  const INK = '#24271d', MUTE = '#8f957f', PRIME = '#4f6a2c', SUN = '#e4d61d';
  const MONO = '"Roboto Mono", ui-monospace, monospace', SANS = '"Roboto Flex", system-ui, sans-serif';
  const STYLE = {};
  for (const k in STD.groups) if (STD.groups[k].ink) STYLE[k] = [STD.groups[k].ink, STD.groups[k].weight, STD.groups[k].dash];
  const SIDE = { E: 'East', W: 'West', N: 'North', S: 'South' };
  DW.SIDE = SIDE;

  // a view's horizontal: the building axis it reads, mapped, and mirrored if drawn so
  const hOf = (v, D) => { const A = v.axis === 'x' ? D.X : D.Y; return v.flip ? (a) => -A(a) : A; };
  // which side of the building is at the left / right of a view
  const ends = (v) => (v.axis === 'x' ? (v.flip ? ['E', 'W'] : ['W', 'E']) : (v.flip ? ['N', 'S'] : ['S', 'N']));

  // ------------------------------------------------------------- bounds
  DW.sheetBounds = function (sh, S, D) {
    const pl = D.plate;
    if (sh.kind === 'plan') {
      const L = D.levels[sh.level], o = L.outline;
      const xs = o.map((p) => p[0]), ys = o.map((p) => p[1]);
      return { x0: Math.min(...xs, pl.x0) - 6, x1: Math.max(...xs, pl.x1) + 8, y0: Math.min(...ys, pl.y0) - 9, y1: Math.max(...ys, pl.y1) + 6 };
    }
    const v = DW.prep().views[sh.view], k = v.axis === 'x' ? [pl.x0, pl.x1] : [pl.y0, pl.y1];
    const a = v.flip ? [-k[1], -k[0]] : k;
    return { x0: a[0] - 6, x1: a[1] + 22, y0: D.levels[0].rl - 9, y1: D.height + 5 };
  };

  // ------------------------------------------------------------ handles
  // in sheet coordinates (plan: x, y; view: h, z)
  DW.handles = function (sh, S, D) {
    const out = [];
    if (sh.kind === 'plan') {
      const L = D.levels[sh.level], o = L.outline, xs = o.map((p) => p[0]), ys = o.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      out.push({ id: 'E', x: x1 + 1.8, y: my, dir: [1, 0] }, { id: 'W', x: x0 - 1.8, y: my, dir: [-1, 0] },
        { id: 'N', x: mx, y: y1 + 1.8, dir: [0, 1] }, { id: 'S', x: mx, y: y0 - 1.8, dir: [0, -1] });
      if (L.units) {
        // dividers: one handle per line, on its longest run
        const runs = {};
        for (const d of DW.dividers(L.seg, { x0, x1, y0, y1 })) {
          const len = Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]), id = 'd' + d.axis + d.j;
          if (!runs[id] || runs[id].len < len) runs[id] = { id, len, x: (d.a[0] + d.b[0]) / 2, y: (d.a[1] + d.b[1]) / 2, dir: d.axis === 'x' ? [1, 0] : [0, 1], div: d };
        }
        out.push(...Object.values(runs));
        // each office's own façade, where it reaches one
        for (const u of L.units) for (const side in u.reach || {}) {
          const pts = u.cells.flat();
          if (!pts.length) continue;
          const iv = u.reach[side].iv, h = side === 'E' || side === 'W';
          const along = pts.filter((p) => iv.some(([lo, hi]) => (h ? p[1] : p[0]) >= lo - 1e-6 && (h ? p[1] : p[0]) <= hi + 1e-6));
          if (!along.length) continue;
          const xs2 = along.map((p) => p[0]), ys2 = along.map((p) => p[1]);
          const ax0 = Math.min(...xs2), ax1 = Math.max(...xs2), ay0 = Math.min(...ys2), ay1 = Math.max(...ys2);
          const at = side === 'E' ? [ax1, (ay0 + ay1) / 2] : side === 'W' ? [ax0, (ay0 + ay1) / 2] : side === 'N' ? [(ax0 + ax1) / 2, ay1] : [(ax0 + ax1) / 2, ay0];
          if ((h ? ay1 - ay0 : ax1 - ax0) < 2) continue;
          out.push({ id: 'u' + u.k + side, x: at[0], y: at[1], dir: { E: [1, 0], W: [-1, 0], N: [0, 1], S: [0, -1] }[side], unit: u.k, side });
        }
      }
      return out;
    }
    const v = DW.prep().views[sh.view], b = DW.sheetBounds(sh, S, D), [l, r] = ends(v), zm = (D.levels[D.ai].rl + D.height) / 2;
    out.push({ id: l, x: b.x0 + 4.2, y: zm, dir: [-1, 0] }, { id: r, x: b.x1 - 20.2, y: zm, dir: [1, 0] });
    // floor lines: above the ground floor a line closes the floor below it,
    // below the ground floor it sets its own basement's depth; the ground
    // floor's line stays put
    for (const L of D.levels) {
      if (L.i === D.ai) continue;
      out.push({ id: 'lv' + L.i, x: b.x1 - 17.5, y: L.rl, dir: [0, 1], level: L.i > D.ai ? L.i - 1 : L.i, sign: L.i > D.ai ? 1 : -1 });
    }
    return out;
  };

  // ------------------------------------------------------------- drawing
  DW.drawSheet = function (g, sh, S, D, v, opts) {
    opts = opts || {};
    const P = (x, y) => [(x - v.x) * v.k, (v.y - y) * v.k];
    g.save();
    g.fillStyle = '#fff'; g.fillRect(0, 0, v.w, v.h);
    if (sh.kind === 'plan') plan(g, sh, S, D, v, P, opts); else view(g, sh, S, D, v, P, opts);
    g.restore();
  };

  function strokeGroups(g, get, P, map, thin, pushes) {
    for (const grp of STD.drawOrder) {
      const st = STYLE[grp], arr = get(grp);
      if (!st || !arr || !arr.length) continue;
      g.strokeStyle = st[0]; g.lineWidth = thin ? Math.min(st[1], 0.6) : st[1]; g.setLineDash(st[2] || []);
      g.beginPath();
      for (let i = 0; i < arr.length; i += 4) {
        const a = map(arr[i], arr[i + 1]), b = map(arr[i + 2], arr[i + 3]);
        if (pushes && pushes.length) {
          for (const [c, d] of DW.pushSegment(a, b, pushes)) { const p = P(c[0], c[1]), q = P(d[0], d[1]); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); }
          continue;
        }
        const p = P(a[0], a[1]), q = P(b[0], b[1]);
        g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]);
      }
      g.stroke();
    }
    g.setLineDash([]);
  }

  function plan(g, sh, S, D, v, P, opts) {
    const L = D.levels[sh.level], src = DW_DRAWINGS.plans[L.src], thin = v.k < 4;
    // gross outline tint
    if (L.outline) {
      g.beginPath(); L.outline.forEach((p, k) => { const q = P(p[0], p[1]); if (k) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); }); g.closePath();
      g.fillStyle = 'rgba(242,234,75,.10)'; g.fill();
    }
    // marked areas (sale / rehab / refuge)
    for (const a of L.areas || []) {
      const u = STD.uses[a.kind] || STD.uses.common;
      g.beginPath(); a.pts.forEach((p, k) => { const q = P(p[0], p[1]); if (k) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); }); g.closePath();
      g.globalAlpha = 0.55; g.fillStyle = u.color; g.fill(); g.globalAlpha = 1;
    }
    if (L.units) units(g, L, P, v, opts);
    strokeGroups(g, (k) => src.groups[k], P, (x, y) => [D.X(x), D.Y(y)], thin, L.pushes);
    if (L.units && !opts.thumb) dividers(g, L, P, opts);
    if (opts.thumb) return;
    // the stretch lines, faint
    g.strokeStyle = 'rgba(79,106,44,.35)'; g.lineWidth = 1; g.setLineDash([2, 6]);
    const b = DW.sheetBounds(sh, S, D);
    const sx = S.stretch.x, sy = S.stretch.y;
    let p = P(sx, b.y0 + 4), q = P(sx, b.y1 - 2); g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke();
    p = P(b.x0 + 2, sy); q = P(b.x1 - 4, sy); g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke();
    g.setLineDash([]);
    if (v.k > 7) {
      g.fillStyle = MUTE; g.font = Math.min(11, v.k * 0.2) + 'px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const [x, y, t] of src.labels) { if (L.units && /OFFICE/.test(t)) continue; const r = P(D.X(x), D.Y(y)); g.fillText(t, r[0], r[1]); }
    }
    for (const a of L.areas || []) {
      const c = a.pts.reduce((s, p) => [s[0] + p[0] / a.pts.length, s[1] + p[1] / a.pts.length], [0, 0]), r = P(c[0], c[1]), u = STD.uses[a.kind] || STD.uses.common;
      g.fillStyle = u.ink; g.font = '600 12px ' + SANS; g.textAlign = 'center'; g.fillText(u.label.toUpperCase() + ' ' + a.area.toFixed(2) + ' m²', r[0], r[1]);
    }
    // overall dimensions of this floor
    const xs = L.outline.map((p) => p[0]), ys = L.outline.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    dim(g, P(x0, y1 + 3.4), P(x1, y1 + 3.4), (x1 - x0).toFixed(2), /^[EW]$/.test(opts.hot || ''));
    dim(g, P(x1 + 3.4, y0), P(x1 + 3.4, y1), (y1 - y0).toFixed(2), /^[NS]$/.test(opts.hot || ''), true);
    if (opts.handles) for (const h of DW.handles(sh, S, D)) handle(g, P(h.x, h.y), h, opts.hot === h.id);
    title(g, P(b.x0 + 1, b.y0 + 5), L.title, 'RL +' + L.rl.toFixed(2) + ' · ' + L.h.toFixed(2) + ' m floor to floor · gross ' + L.area.toFixed(2) + ' m²' + (L.copy ? ' · copy of the ' + D.levels.find((x) => x.uid === L.src).tag + ' plan' : ''), v);
  }

  function view(g, sh, S, D, v, P, opts) {
    const V = DW.prep().views[sh.view], thin = v.k < 4, b = DW.sheetBounds(sh, S, D), sg = V.flip ? -1 : 1;
    const H = hOf(V, D);
    // ground
    let p = P(b.x0 + 1, 0), q = P(b.x1 - 18, 0);
    g.fillStyle = 'rgba(201,205,185,.18)'; g.fillRect(p[0], p[1], q[0] - p[0], P(0, D.levels[0].rl - 4)[1] - p[1]);
    for (const L of D.levels) {
      const band = V.bands[L.src];
      if (!band) continue;
      strokeGroups(g, (k) => band[k], P, (a, dz) => [sg * D.A(L, V.axis, a), D.Z(L, dz)], thin);
    }
    if (opts.thumb) return;
    if (v.k > 6) {
      g.fillStyle = MUTE; g.font = Math.min(10, v.k * 0.18) + 'px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
      const on = new Map(D.levels.map((L) => [L.src, L]));
      for (const [a, dz, t, bd] of V.labels) { const L = on.get(bd); if (!L) continue; const r = P(sg * D.A(L, V.axis, a), D.Z(L, dz)); g.fillText(t, r[0], r[1]); }
      void H;
    }
    // level lines and tags, from the model
    const tx = b.x1 - 17.5;
    g.font = '500 ' + Math.max(9, Math.min(12, v.k * 0.32)) + 'px ' + MONO; g.textAlign = 'left'; g.textBaseline = 'middle';
    let lastY = Infinity, nudge = 0;
    for (const L of D.levels.slice().reverse()) { // top down, so close tags step aside
      const y = L.rl, hot = opts.hot === 'lv' + L.i;
      p = P(b.x0 + 2, y); q = P(tx, y);
      g.strokeStyle = hot ? SUN : 'rgba(125,141,90,.45)'; g.lineWidth = hot ? 2 : 0.8; g.setLineDash([6, 4]);
      g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke(); g.setLineDash([]);
      g.fillStyle = L.zone === 'refuge' ? '#a05a00' : INK;
      nudge = q[1] - lastY < 12 && !nudge ? 1 : 0;
      g.fillText((y >= 0 ? '+' : '') + y.toFixed(2) + '  ' + L.tag, q[0] + 14 + nudge * 120, q[1]);
      lastY = q[1];
    }
    // the overall width of the building in this view
    const pl = D.plate, k = V.axis === 'x' ? [pl.x0, pl.x1] : [pl.y0, pl.y1], a = V.flip ? [-k[1], -k[0]] : k;
    dim(g, P(a[0], D.height + 2.4), P(a[1], D.height + 2.4), (a[1] - a[0]).toFixed(2), /^[EWNS]$/.test(opts.hot || ''));
    dim(g, P(b.x0 + 2.4, 0), P(b.x0 + 2.4, D.height), D.height.toFixed(2), /^lv/.test(opts.hot || ''), true);
    if (opts.handles) for (const h of DW.handles(sh, S, D)) handle(g, P(h.x, h.y), h, opts.hot === h.id);
    const [l, r] = ends(V);
    title(g, P(b.x0 + 1, b.y0 + 5), V.title, (V.kind === 'elevation' ? 'Elevation' : 'Section') + ' · reads ' + SIDE[l].toLowerCase() + ' → ' + SIDE[r].toLowerCase() + ' · ' + D.floors + ' floors · top +' + D.height.toFixed(2), v);
  }

  // floor units: tinted cells, names and areas
  function units(g, L, P, v, opts) {
    for (const u of L.units) {
      g.fillStyle = DW.unitColor(u); g.globalAlpha = opts.unit === u.k ? 0.85 : opts.thumb ? 0.6 : 0.5;
      g.beginPath();
      for (const c of u.cells) c.forEach((p, k) => { const q = P(p[0], p[1]); if (k) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); });
      g.fill('nonzero');
      g.globalAlpha = 1;
    }
    // the cores, hatched grey
    g.fillStyle = 'rgba(160,165,145,.22)';
    for (const c of L.seg.cores) { const a = P(c[0], c[3]), b = P(c[2], c[1]); g.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); }
  }
  function dividers(g, L, P, opts) {
    const o = L.outline, box = { x0: Math.min(...o.map((p) => p[0])), x1: Math.max(...o.map((p) => p[0])), y0: Math.min(...o.map((p) => p[1])), y1: Math.max(...o.map((p) => p[1])) };
    for (const d of DW.dividers(L.seg, box)) {
      const hot = opts.hot === 'd' + d.axis + d.j, a = P(d.a[0], d.a[1]), b = P(d.b[0], d.b[1]);
      g.strokeStyle = hot ? SUN : '#8a4b00'; g.lineWidth = hot ? 3 : 1.8; g.setLineDash([7, 4]);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    }
    g.setLineDash([]);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const u of L.units) {
      if (!u.at) continue;
      const m = P(u.at[0], u.at[1]), use = DW.USES[u.use] || DW.USES.common;
      g.fillStyle = use.ink; g.font = '600 12px ' + SANS; g.fillText(u.name.toUpperCase(), m[0], m[1] - 8);
      g.font = '500 11px ' + MONO; g.fillText(u.area.toFixed(2) + ' m²', m[0], m[1] + 7);
    }
  }

  function dim(g, a, b, txt, hot, vertical) {
    g.strokeStyle = hot ? '#b9a900' : MUTE; g.fillStyle = hot ? '#6b6200' : INK; g.lineWidth = 1;
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    for (const p of [a, b]) { g.beginPath(); g.moveTo(p[0] - 4, p[1] + 4); g.lineTo(p[0] + 4, p[1] - 4); g.stroke(); }
    g.save(); g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); if (vertical) g.rotate(-Math.PI / 2);
    g.font = '600 12px ' + MONO; g.textAlign = 'center'; g.textBaseline = 'bottom';
    const w = g.measureText(txt + ' m').width + 10;
    g.fillStyle = hot ? '#f2ea4b' : 'rgba(255,255,255,.92)'; DW.roundRect(g, -w / 2, -18, w, 16, 8); g.fill();
    g.fillStyle = hot ? '#1f1c00' : INK; g.fillText(txt + ' m', 0, -4); g.restore();
  }
  function handle(g, p, h, hot) {
    if (h.div) { // a divider: a round brown grip
      g.fillStyle = hot ? SUN : '#fff'; g.strokeStyle = '#8a4b00'; g.lineWidth = 2;
      g.beginPath(); g.arc(p[0], p[1], hot ? 8 : 6, 0, Math.PI * 2); g.fill(); g.stroke();
      return;
    }
    if (h.unit != null) { // an office's own façade: a small white arrow on the façade
      const r = hot ? 8 : 6.5, d = h.dir;
      g.fillStyle = hot ? SUN : '#fff'; g.strokeStyle = PRIME; g.lineWidth = 2;
      g.beginPath(); g.arc(p[0], p[1], r, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = PRIME; g.beginPath();
      g.moveTo(p[0] + d[0] * r * 0.7, p[1] - d[1] * r * 0.7);
      g.lineTo(p[0] - d[1] * r * 0.45 - d[0] * r * 0.2, p[1] - d[0] * r * 0.45 + d[1] * r * 0.2);
      g.lineTo(p[0] + d[1] * r * 0.45 - d[0] * r * 0.2, p[1] + d[0] * r * 0.45 + d[1] * r * 0.2);
      g.closePath(); g.fill();
      return;
    }
    const lv = /^lv/.test(h.id), r = hot ? 10 : lv ? 4 : 8;
    if (lv && !hot) { // floor lines: a small dot until the pointer is on it
      g.fillStyle = '#fff'; g.strokeStyle = PRIME; g.lineWidth = 1.5;
      g.beginPath(); g.arc(p[0], p[1], r, 0, Math.PI * 2); g.fill(); g.stroke();
      return;
    }
    g.fillStyle = hot ? SUN : lv ? '#fff' : PRIME; g.strokeStyle = lv ? PRIME : '#fff'; g.lineWidth = 2;
    g.beginPath(); g.arc(p[0], p[1], r, 0, Math.PI * 2); g.fill(); g.stroke();
    const d = h.dir; g.fillStyle = lv ? PRIME : hot ? '#1f1c00' : '#fff';
    const tri = (s) => { g.beginPath(); g.moveTo(p[0] + s * d[0] * r * 0.6, p[1] - s * d[1] * r * 0.6); g.lineTo(p[0] - d[1] * r * 0.4 * s + s * d[0] * 0.05, p[1] - d[0] * r * 0.4); g.lineTo(p[0] + d[1] * r * 0.4, p[1] + d[0] * r * 0.4 * s); g.closePath(); g.fill(); };
    if (lv) { g.font = '700 11px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('↕', p[0], p[1] + 0.5); } else tri(1);
  }
  function title(g, p, t, sub, v) {
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = INK; g.font = '600 ' + Math.max(11, Math.min(18, v.k * 0.7)) + 'px ' + SANS; g.fillText(t, p[0], p[1]);
    g.fillStyle = MUTE; g.font = Math.max(10, Math.min(12, v.k * 0.45)) + 'px ' + MONO; g.fillText(sub, p[0], p[1] + 18);
  }
  DW.roundRect = function (g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  DW.viewEnds = ends;
})(window.DW = window.DW || {});
