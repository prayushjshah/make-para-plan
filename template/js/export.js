// Exports of the whole building at once.
//   DW.tables(S, D)   the statements as tables (one source for the DXF set,
//                     the Excel workbook and anyone else)
//   DW.setDxf(S, D)   every drawing in one DXF, on a grid at fixed spacing,
//                     with the statement tables drawn in after them
//   DW.xlsx(S, D)     the statements as an Excel workbook (SheetJS, loaded
//                     only when asked for)
// Layers come from the shared drawing standard.
(function (DW) {
  'use strict';
  const r2 = (v) => Math.round(v * 100) / 100;
  const STD = () => DW_DRAWINGS.standard;
  const USES = Object.keys(DW_DRAWINGS.standard.uses);

  // ---------------------------------------------------------------- tables
  DW.tables = function (S, D) {
    const T = D.totals, out = [];
    const top = D.levels.slice().reverse().filter((L) => L.area);
    const used = USES.filter((u) => T.uses[u]);
    out.push({
      id: 'areas', title: 'AREA STATEMENT', sheet: 'Area statement',
      head: ['Floor', 'RL (m)', 'Floor to floor (m)', 'Gross area (m²)', ...used.map((u) => STD().uses[u].label + ' (m²)')],
      rows: top.map((L) => [L.title, L.rl, L.h, L.area, ...used.map((u) => (L.byUse && L.byUse[u]) || 0)]),
      foot: [['Total, ground floor and above', '', '', T.above, ...used.map((u) => r2(top.filter((L) => L.i >= D.ai).reduce((t, L) => t + ((L.byUse && L.byUse[u]) || 0), 0)))],
        ['Total, basements', '', '', T.below, ...used.map(() => '')]],
    });
    const urows = [];
    for (const L of top) for (const u of L.units || []) {
      const push = Object.entries(u.push || {}).map(([k, v]) => k + (v > 0 ? ' +' : ' ') + v.toFixed(2)).join(', ');
      urows.push([L.title, u.name, STD().uses[u.use] ? STD().uses[u.use].label : u.use, u.area, push || '—', L.own ? 'own layout' : 'type layout']);
    }
    out.push({ id: 'units', title: 'FLOOR UNITS', sheet: 'Units', head: ['Floor', 'Unit', 'Use', 'Area (m²)', 'Façade pushed (m)', 'Layout'], rows: urows,
      foot: used.map((u) => ['Total ' + STD().uses[u].label.toLowerCase(), '', '', T.uses[u], '', '']) });
    const marked = D.levels.flatMap((L) => (L.areas || []).map((a) => [L.title, STD().uses[a.kind] ? STD().uses[a.kind].label : a.kind, a.drawn, a.area]));
    if (marked.length) out.push({ id: 'marked', title: 'AREAS MARKED ON THE DRAWING', sheet: 'Marked areas', head: ['Floor', 'Area', 'Drawn (m²)', 'Now (m²)'], rows: marked, foot: [] });
    out.push({ id: 'levels', title: 'LEVELS', sheet: 'Levels', head: ['Level', 'RL (m)', 'Floor to floor (m)', 'Drawn as'],
      rows: D.levels.slice().reverse().map((L) => [L.name, L.rl, L.i === D.levels.length - 1 && !L.outline ? '' : L.h, L.copy ? 'copy of ' + D.levels.find((x) => x.uid === L.src).name : L.src]), foot: [] });
    const g = S.grow;
    out.push({ id: 'summary', title: 'SUMMARY', sheet: 'Summary', head: ['Item', 'Value'], rows: [
      ['Building', S.name + ' · ' + S.client + ' · ' + S.architect],
      ['Height to roof (m)', D.height], ['Floors above ground', D.floors], ['Basements', D.levels.filter((L) => L.zone === 'basement').length],
      ['Gross area, ground floor and above (m²)', T.above], ['Gross area, basements (m²)', T.below],
      ...used.map((u) => [STD().uses[u].label + ' units, all floors (m²)', T.uses[u]]),
      ['North façade moved (m)', g.N], ['East façade moved (m)', g.E], ['South façade moved (m)', g.S], ['West façade moved (m)', g.W],
      ['Drawings in the set', D.sheets.length], ['Source drawing', DW_DRAWINGS.source],
    ], foot: [] });
    return out;
  };

  // ----------------------------------------------------------------- DXF
  const ascii = (s) => String(s).replace(/²/g, '2').replace(/[·•]/g, '-').replace(/[′’]/g, "'").replace(/→/g, '->').replace(/[−–—]/g, '-').replace(/ç/g, 'c').replace(/[^\x20-\x7e]/g, '');
  function Dxf() {
    const out = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
    const n = (v) => (Math.round(v * 1e4) / 1e4).toString();
    return {
      line(layer, a, b) { out.push('0', 'LINE', '8', layer, '10', n(a[0]), '20', n(a[1]), '30', '0', '11', n(b[0]), '21', n(b[1]), '31', '0'); },
      text(layer, x, y, h, s, right) {
        out.push('0', 'TEXT', '8', layer, '10', n(x), '20', n(y), '30', '0', '40', n(h), '1', ascii(s));
        if (right) out.push('72', '2', '11', n(x), '21', n(y), '31', '0');
      },
      rect(layer, x0, y0, x1, y1) { this.line(layer, [x0, y0], [x1, y0]); this.line(layer, [x1, y0], [x1, y1]); this.line(layer, [x1, y1], [x0, y1]); this.line(layer, [x0, y1], [x0, y0]); },
      done() { out.push('0', 'ENDSEC', '0', 'EOF'); return out.join('\r\n') + '\r\n'; },
    };
  }
  // one drawing into the file, its bounds' corner at (ox, oy)
  function drawing(dx, sh, S, D, ox, oy) {
    const X = STD().export, G = STD().groups, b = DW.sheetBounds(sh, S, D);
    const T = (x, y) => [ox + x - b.x0, oy + y - b.y0];
    const groups = (get, map, pushes) => {
      for (const grp of Object.keys(G)) {
        const a = get(grp); if (!a || !G[grp].dxf) continue;
        for (let i = 0; i < a.length; i += 4) {
          const p = map(a[i], a[i + 1]), q = map(a[i + 2], a[i + 3]);
          if (pushes && pushes.length) for (const [c, d] of DW.pushSegment(p, q, pushes)) dx.line(G[grp].dxf, T(c[0], c[1]), T(d[0], d[1]));
          else dx.line(G[grp].dxf, T(p[0], p[1]), T(q[0], q[1]));
        }
      }
    };
    if (sh.kind === 'plan') {
      const L = D.levels[sh.level], src = DW_DRAWINGS.plans[L.src];
      groups((k) => src.groups[k], (x, y) => [D.X(x), D.Y(y)], L.pushes);
      L.outline.forEach((p, k) => dx.line(X.outline, T(p[0], p[1]), T(...L.outline[(k + 1) % L.outline.length])));
      for (const a of L.areas || []) a.pts.forEach((p, k) => dx.line(X.area.replace('{KIND}', a.kind.toUpperCase()), T(p[0], p[1]), T(...a.pts[(k + 1) % a.pts.length])));
      if (L.units) {
        for (const u of L.units) {
          const layer = X.unit.replace('{USE}', u.use.toUpperCase());
          for (const c of u.cells) c.forEach((p, k) => dx.line(layer, T(p[0], p[1]), T(...c[(k + 1) % c.length])));
          if (u.at) { const m = T(u.at[0], u.at[1]); dx.text(X.unitText, m[0] - 2, m[1] + 0.2, 0.4, u.name); dx.text(X.unitText, m[0] - 2, m[1] - 0.5, 0.35, u.area.toFixed(2) + ' m2'); }
        }
        for (const c of L.seg.cores) dx.rect(X.core, ...T(c[0], c[1]), ...T(c[2], c[3]));
      }
      dx.text(X.title, ...T(b.x0 + 1, b.y0 + 3.2), 0.9, L.title);
      dx.text(X.title, ...T(b.x0 + 1, b.y0 + 1.8), 0.45, 'RL ' + (L.rl >= 0 ? '+' : '') + L.rl.toFixed(2) + ' - ' + L.h.toFixed(2) + ' m floor to floor - gross ' + L.area.toFixed(2) + ' m2');
    } else {
      const V = DW.prep().views[sh.view], sg = V.flip ? -1 : 1;
      for (const L of D.levels) { const band = V.bands[L.src]; if (band) groups((k) => band[k], (a, dz) => [sg * D.A(L, V.axis, a), D.Z(L, dz)]); }
      const tx = b.x1 - 17.5;
      for (const L of D.levels) {
        dx.line(G.level.dxf, T(b.x0 + 2, L.rl), T(tx, L.rl));
        dx.text(X.levelText, ...T(tx + 0.6, L.rl + 0.15), 0.4, (L.rl >= 0 ? '+' : '') + L.rl.toFixed(2) + '  ' + L.tag);
      }
      dx.text(X.title, ...T(b.x0 + 1, b.y0 + 3.2), 0.9, V.title);
      dx.text(X.title, ...T(b.x0 + 1, b.y0 + 1.8), 0.45, (V.kind === 'elevation' ? 'Elevation' : 'Section') + ' - ' + D.floors + ' floors - top +' + D.height.toFixed(2));
    }
    dx.rect(X.sheet, ox, oy, ox + (b.x1 - b.x0), oy + (b.y1 - b.y0));
  }
  // a table as lines and text, hanging down from (ox, top); returns its size
  function table(dx, t, ox, top) {
    const X = STD().export, th = 0.5, rh = 1.1, pad = 0.4, cw = 0.34;
    const raw = [t.head, ...t.rows, ...t.foot];
    const all = raw.map((r) => r.map((c) => (typeof c === 'number' ? c.toFixed(2) : String(c))));
    const w = t.head.map((_, j) => Math.max(...all.map((r) => (r[j] || '').length)) * cw + 2 * pad);
    const W = w.reduce((a, b) => a + b, 0);
    dx.text(X.tableText, ox, top + 0.5, 0.8, t.title);
    let y = top;
    dx.line(X.table, [ox, y], [ox + W, y]);
    all.forEach((r, i) => {
      const y0 = y - rh, bold = i === 0 || i >= all.length - t.foot.length;
      let x = ox;
      r.forEach((c, j) => {
        const num = typeof raw[i][j] === 'number';
        dx.text(X.tableText, num ? x + w[j] - pad : x + pad, y0 + 0.32, bold ? th * 1.1 : th, c, num);
        x += w[j];
      });
      dx.line(X.table, [ox, y0], [ox + W, y0]);
      y = y0;
    });
    let x = ox;
    for (const wj of [0, ...w]) { x += wj; dx.line(X.table, [x, y], [x, top]); }
    return { w: W, h: top - y + 2 };
  }

  // every drawing on a grid: cells a fixed distance apart, plans first
  // (lowest floor first), then elevations and sections; the statement
  // tables follow below the drawings, wrapping at the set's width
  // one fixed spacing for every cell: the largest sheet plus a gap
  DW.SET_GRID = { cols: 6, gapX: 12, gapY: 16 };
  DW.setDxf = function (S, D) {
    const dx = Dxf(), Gd = DW.SET_GRID, X = STD().export;
    const plans = D.sheets.filter((s) => s.kind === 'plan').reverse(), rest = D.sheets.filter((s) => s.kind !== 'plan');
    const order = [...plans, ...rest];
    const sz = order.map((sh) => DW.sheetBounds(sh, S, D)), pitchX = Math.ceil(Math.max(...sz.map((b) => b.x1 - b.x0)) + Gd.gapX), pitchY = Math.ceil(Math.max(...sz.map((b) => b.y1 - b.y0)) + Gd.gapY);
    order.forEach((sh, n) => drawing(dx, sh, S, D, (n % Gd.cols) * pitchX, -Math.floor(n / Gd.cols) * pitchY));
    const rows = Math.ceil(order.length / Gd.cols), width = Gd.cols * pitchX;
    let top = -(rows - 1) * pitchY - 12, x = 0, rowH = 0;
    dx.text(X.title, 0, top + 4, 2.0, (S.name + ' - drawing set - ' + order.length + ' drawings and statements').toUpperCase());
    top -= 4;
    for (const t of DW.tables(S, D)) {
      const probe = { line() {}, text() {} }, size = table(probe, t, 0, 0);
      if (x > 0 && x + size.w > width) { x = 0; top -= rowH + 6; rowH = 0; }
      table(dx, t, x, top);
      x += size.w + 14; rowH = Math.max(rowH, size.h);
    }
    return { text: dx.done(), count: order.length, pitch: [pitchX, pitchY] };
  };

  // ---------------------------------------------------------------- Excel
  let XL = null;
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (XL) return XL;
    XL = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      s.onload = () => res(window.XLSX); s.onerror = () => { XL = null; rej(new Error('Could not load the Excel writer (offline?)')); };
      document.head.appendChild(s);
    });
    return XL;
  }
  DW.xlsx = function (S, D) {
    return loadXlsx().then((X) => {
      const wb = X.utils.book_new();
      for (const t of DW.tables(S, D)) {
        const aoa = [[t.title], [], t.head, ...t.rows, ...(t.foot.length ? [[]] : []), ...t.foot];
        const ws = X.utils.aoa_to_sheet(aoa);
        ws['!cols'] = t.head.map((h, j) => ({ wch: Math.min(48, Math.max(10, ...aoa.slice(2).map((r) => String(r[j] == null ? '' : r[j]).length)) + 2) }));
        X.utils.book_append_sheet(wb, ws, t.sheet);
      }
      const buf = X.write(wb, { bookType: 'xlsx', type: 'array' });
      return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    });
  };
})(window.DW = window.DW || {});
