// Numbers: area and height statements, live. Areas are the gross outline of
// each floor's drawing, stretched with the model; the areas marked on the
// drawing (sale, rehab, refuge) follow their own outlines.
(function (DW) {
  'use strict';
  const f2 = (v) => (+v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  DW.f2 = f2;
  const STD = DW_DRAWINGS.standard;

  DW.renderNumbers = function (el, S, D, D0) {
    const T = D.totals, B = DW.SIDE;
    let h = '';
    const tower = D.levels.filter((L) => L.area && L.zone !== 'basement').slice().reverse();
    const max = Math.max(...D.levels.map((L) => L.area || 0));
    h += '<section class="card ncard wide"><h3>Area statement · gross floor areas</h3>' +
      '<div class="big">' + f2(T.above) + '<small>m² ground floor and above · ' + f2(T.below) + ' m² basements</small></div>' +
      '<table class="t"><tr><th>Floor</th><th class="n">RL</th><th class="n">Floor to floor</th><th class="n">Gross area</th><th class="n">Drawn</th><th></th></tr>' +
      D.levels.slice().reverse().filter((L) => L.area).map((L) => {
        const d0 = D0.levels.find((x) => x.uid === L.uid), diff = d0 ? L.area - d0.area : L.area;
        return '<tr' + (L.copy ? ' class="changed"' : '') + '><td>' + esc(L.title) + '</td><td class="n">' + (L.rl >= 0 ? '+' : '') + f2(L.rl) + '</td><td class="n">' + f2(L.h) + '</td><td class="n">' + f2(L.area) + '</td><td class="n" style="color:' + (Math.abs(diff) < 0.01 ? 'var(--faint)' : diff > 0 ? 'var(--ok)' : 'var(--error)') + '">' + (Math.abs(diff) < 0.01 ? '—' : (diff > 0 ? '+' : '−') + f2(Math.abs(diff))) + '</td>' +
          '<td class="bar"><i style="width:' + (100 * L.area / max).toFixed(1) + '%;background:' + (L.zone === 'refuge' ? '#f6cf98' : L.zone === 'basement' ? '#c9cdb9' : '#d6e6bd') + '"></i></td></tr>';
      }).join('') +
      '<tr class="sum"><td colspan="3">Total, ground floor and above (excl. terrace & OHT)</td><td class="n">' + f2(T.above) + '</td><td></td><td></td></tr>' +
      '<tr class="sum"><td colspan="3">Total, basements</td><td class="n">' + f2(T.below) + '</td><td></td><td></td></tr></table>' +
      '<p class="note">Gross area = the outline each floor\'s walls, columns, windows and railings close off, read from its plan and stretched with the façades. "Drawn" compares with the drawing as received.</p></section>';
    const kinds = Object.keys(T.kinds);
    if (kinds.length) {
      h += '<section class="card ncard"><h3>Marked areas</h3><table class="t"><tr><th>Floor</th><th>Area</th><th class="n">Drawn</th><th class="n">Now</th></tr>' +
        D.levels.flatMap((L) => (L.areas || []).map((a) => '<tr><td>' + esc(L.tag) + '</td><td><i class="sw" style="background:' + (STD.uses[a.kind] || STD.uses.common).color + '"></i>' + (STD.uses[a.kind] || { label: a.kind }).label + '</td><td class="n">' + f2(a.drawn) + '</td><td class="n">' + f2(a.area) + '</td></tr>')).join('') +
        kinds.map((k) => '<tr class="sum"><td colspan="3">Total ' + (STD.uses[k] || { label: k }).label.toLowerCase() + '</td><td class="n">' + f2(T.kinds[k]) + '</td></tr>').join('') + '</table>' +
        '<p class="note">Only the areas the drawing marks (FSI sale, rehab, refuge layers) are listed; they stretch with the façades like the floors.</p></section>';
    }
    // floor units, from the same table the DXF set and the workbook carry
    const ut = DW.tables(S, D).find((t) => t.id === 'units');
    if (ut && ut.rows.length) {
      const U = T.uses || {};
      h += '<section class="card ncard wide"><h3>Floor units</h3><div class="big">' + f2(U[DW.MAIN] || 0) + '<small>m² ' + ((STD.uses[DW.MAIN] || { label: DW.MAIN }).label.toLowerCase()) + (U.refuge ? ' · ' + f2(U.refuge) + ' m² refuge' : '') + (U.common ? ' · ' + f2(U.common) + ' m² common' : '') + '</small></div>' +
        '<details class="rows"><summary>Every unit on every floor · ' + ut.rows.length + ' units</summary><table class="t"><tr>' + ut.head.map((x, j) => '<th' + (j === 3 ? ' class="n"' : '') + '>' + esc(x) + '</th>').join('') + '</tr>' +
        ut.rows.map((r) => '<tr>' + r.map((c, j) => '<td' + (j === 3 ? ' class="n"' : '') + '>' + (typeof c === 'number' ? f2(c) : esc(c)) + '</td>').join('') + '</tr>').join('') +
        ut.foot.map((r) => '<tr class="sum">' + r.map((c, j) => '<td' + (j === 3 ? ' class="n"' : '') + '>' + (typeof c === 'number' ? f2(c) : esc(c)) + '</td>').join('') + '</tr>').join('') + '</table></details>' +
        '<p class="note">Unit areas are the floor outline clipped to each unit, so the façade notches and curves count exactly; the cores belong to no unit. Export the whole set (DXF) or the numbers (Excel) from the Export menu — both carry these tables.</p></section>';
    }
    h += '<section class="card ncard"><h3>Height</h3><div class="big">' + f2(D.height) + '<small>m to the roof · ' + D.floors + ' floors above ground</small></div>' +
      '<table class="t">' + [['Basements', 'basement'], ['Ground & podium', ['ground', 'podium']], ['Typical floors', ['typical', 'refuge']], ['Roof & terrace', 'roof']].map(([label, z]) => {
        const ls = D.levels.filter((L) => (Array.isArray(z) ? z.includes(L.zone) : L.zone === z) && !(L.i === D.levels.length - 1 && !L.outline));
        return '<tr><td>' + label + '</td><td class="n">' + ls.length + ' levels</td><td class="n">' + f2(ls.reduce((t, L) => t + L.h, 0)) + ' m</td></tr>';
      }).join('') + '</table><p class="note">Change floor heights in Model, or drag a floor line on any elevation or section.</p></section>';
    h += '<section class="card ncard"><h3>Façades</h3><table class="t"><tr><th>Side</th><th class="n">Moved</th><th class="n">Stretch line</th></tr>' +
      ['N', 'E', 'S', 'W'].map((k) => '<tr><td>' + B[k] + '</td><td class="n">' + (S.grow[k] >= 0 ? '+' : '−') + f2(Math.abs(S.grow[k])) + ' m</td><td class="n">' + (k === 'E' || k === 'W' ? 'x ' + f2(S.stretch.x) : 'y ' + f2(S.stretch.y)) + '</td></tr>').join('') +
      '</table><p class="note">Each side moves on its own: everything beyond its stretch line (a line through open floor, clear of the core and the car tower) moves with it, on every plan, elevation and section.</p></section>';
    el.innerHTML = h;
  };
})(window.DW = window.DW || {});
