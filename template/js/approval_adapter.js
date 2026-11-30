// Building -> approval set: describes the edited building (D) in the input the
// shared approval module takes (approval.js), by the rules learnt from an
// approved submission (lib/approval/RULEBOOK.md in the make-para-plan skill).
// Generic: every project fact comes from building.js (cores with a kind,
// level zones and flags, the building use).
(function (DW) {
  'use strict';
  const STD = () => DW_DRAWINGS.standard;
  const PLAN_GROUPS = ['wall', 'col', 'open', 'stair'];
  // a core's kind -> how the approval set carries it. The paid core (lifts,
  // stairs, lobbies: "(P)") stays out of the outer wall; toilets stay in.
  const CORE = {
    stair: { layer: '_StairCase', name: '(P)' },
    lift: { layer: '_LiftWell', name: 'LIFT(P)' },
    firelift: { layer: '_LiftWell', name: 'FIRE LIFT' },
    carlift: { layer: '_LiftWell', name: 'CAR LIFT' },
    lobby: { layer: '_Passage', name: '(P)' },
    core: { layer: '_Passage', name: '(P)' },
    shaft: { layer: '_Passage', name: '(P)' },
    toilet: { use: 'fsi' },
  };
  const rect = (c) => [[c[0], c[1]], [c[2], c[1]], [c[2], c[3]], [c[0], c[3]]];

  DW.approvalOf = function (S, D) {
    const X = D.X, Y = D.Y, notes = [];
    const cores = (S.cores || []).map((c) => ({ kind: c.kind || 'core', name: c.name || 'Core', box: DW.coreBox(c) }));
    const main = cores.find((c) => /^(core|stair|lift|lobby)$/.test(c.kind));
    const pl = D.plate;
    const ref = main ? [(X(main.box[0]) + X(main.box[2])) / 2, (Y(main.box[1]) + Y(main.box[3])) / 2] : [(pl.x0 + pl.x1) / 2, (pl.y0 + pl.y1) / 2];
    const basements = D.levels.filter((L) => L.zone === 'basement').sort((a, b) => b.rl - a.rl);
    const tops = D.levels.filter((L) => L.top && L.outline);
    const floors = [];
    let hasTerrace = false;
    for (const L of D.levels) {
      if (!L.outline || L.top) continue; // rooftop structures go on the terrace plan
      const kind = L.zone === 'basement' ? 'basement' : L.i === D.ai ? 'ground' : L.terrace || (L.zone === 'roof' && !hasTerrace) ? 'terrace' : L.zone === 'roof' ? null : 'floor';
      if (!kind) continue;
      if (kind === 'terrace') hasTerrace = true;
      const src = DW.planFor(L.src), lines = {};
      for (const g of PLAN_GROUPS) {
        const a = src.groups[g]; if (!a) continue;
        const arr = lines[STD().groups[g].dxf] = [];
        for (let i = 0; i < a.length; i += 4) for (const [p, q] of DW.pushSegment([X(a[i]), Y(a[i + 1])], [X(a[i + 2]), Y(a[i + 3])], L.pushes || [])) arr.push(p[0], p[1], q[0], q[1]);
      }
      const items = [];
      let fsi = null;
      if (L.units) {
        // the outer wall: units and the toilet cores; the refuge and the paid core stay out
        const cs = L.seg.cores;
        const fsiCores = cs.filter((c, k) => (CORE[cores[k].kind] || {}).use === 'fsi').map((c) => DW.clipRect(L.outline, c[0], c[1], c[2], c[3])).filter((p) => p.length >= 3);
        fsi = DW.unionPolys([...L.units.filter((u) => u.use !== 'refuge' && u.use !== 'common').flatMap((u) => u.cells), ...fsiCores]).filter((lp) => Math.abs(DW.polyArea(lp)) > 0.5);
        cs.forEach((c, k) => { const C = CORE[cores[k].kind] || CORE.core; if (C.layer) items.push({ layer: C.layer, loop: rect(c), name: C.name }); });
        let sliver = 0;
        for (const u of L.units) {
          const lps = DW.unionPolys(u.cells), loop = lps[0];
          if (!loop) continue;
          sliver += lps.slice(1).reduce((t, lp) => t + Math.abs(DW.polyArea(lp)), 0);
          if (u.use === 'refuge') items.push({ layer: '_RefugeArea', loop, name: 'REFUGE AREA' });
          else if (u.use === 'common') items.push({ layer: '_Passage', loop, name: '(P)' });
          else { // a tenement (carpet area, numbered by floor) and, for offices and shops, its room
            items.push({ layer: '_CarpetArea', loop, tenement: u.k + 1 });
            if (u.use === 'office' || u.use === 'shop') items.push({ layer: '_Room', loop, name: u.use.toUpperCase() });
          }
        }
        if (sliver > 0.1) notes.push(L.name + ': ' + sliver.toFixed(2) + ' m2 of a unit cut off by a core is left out of its tenement poly.');
      } else if (kind === 'ground' || kind === 'floor') fsi = [L.outline];
      if (kind === 'terrace') {
        items.push({ layer: '_Terrace', loop: L.outline, name: 'TERRACE OPEN TO SKY' });
        let tank = 0;
        for (const T of tops) {
          if (/tank|oht|o\.h\.t/i.test(T.name)) items.push({ layer: '_Tank', loop: T.outline, name: '(O/H)TANK(' + (++tank) + ')' });
          else if (/lift|lmr|machine/i.test(T.name)) items.push({ layer: '_LiftWell', loop: T.outline, name: 'LIFT MACHINE ROOM' });
        }
        const lift = cores.find((c) => c.kind === 'lift') || main;
        if (lift && !tops.some((T) => /lift|lmr|machine/i.test(T.name))) items.push({ layer: '_LiftWell', loop: rect([X(lift.box[0]), Y(lift.box[1]), X(lift.box[2]), Y(lift.box[3])]), name: 'LIFT MACHINE ROOM' });
      }
      // lifts, toilets, ducts: rooms the drawing labels with their size
      items.push(...DW.labelRooms((src.labels || []).map(([x, y, t]) => { const p = DW.pushPoint([X(x), Y(y)], L.pushes || []); return [p[0], p[1], t]; })));
      const ol = L.outline, xs = ol.map((p) => p[0]);
      const f = { kind, no: L.no || null, rl: L.rl, h: L.h, outline: ol, fsi, items, lines, span: [Math.min(...xs), Math.max(...xs)],
        sig: L.src + '|' + L.area + '|' + (L.units || []).map((u) => u.name + u.use + u.area).join() };
      if (kind === 'basement') { f.bindex = basements.indexOf(L); f.bcount = basements.length; }
      floors.push(f);
    }
    // the approval section: building.js names one (approvalSection), else the first section, else the first elevation
    const views = DW.prep().views, ids = Object.keys(views);
    const vid = (S.approvalSection && views[S.approvalSection]) ? S.approvalSection : ids.find((k) => views[k].kind === 'section') || ids[0];
    const lines = {};
    let width = pl.x1 - pl.x0, a0 = pl.x0;
    if (vid) {
      const V = views[vid], sg = V.flip ? -1 : 1;
      if (V.axis === 'y') { width = pl.y1 - pl.y0; a0 = pl.y0; }
      if (V.flip) a0 = -(V.axis === 'y' ? pl.y1 : pl.x1);
      for (const L of D.levels) {
        const band = V.bands[L.src]; if (!band) continue;
        for (const g in band) {
          const dxf = (STD().groups[g] || {}).dxf; if (!dxf || g === 'level') continue;
          const a = band[g], arr = lines[dxf] || (lines[dxf] = []);
          for (let i = 0; i < a.length; i += 4) arr.push(sg * D.A(L, V.axis, a[i]), D.Z(L, a[i + 1]), sg * D.A(L, V.axis, a[i + 2]), D.Z(L, a[i + 3]));
        }
      }
    } else notes.push('The drawing set has no section: the approval section shows the floors as boxes only.');
    notes.push('Plot and main road are not part of this design set: draw _MainPlot and _MainRoad before submission.');
    if (cores.some((c) => c.kind === 'core')) notes.push('A core marked "core" is one paid "(P)" block: split it into _StairCase / _LiftWell in PreDCR if the authority asks for them separately.');
    if (cores.some((c) => c.kind === 'carlift')) notes.push('The car lift / parking tower is mechanical: enter its parking per the parking statement.');
    const gf = D.levels[D.ai];
    return {
      project: { name: S.name, use: S.use === 'resi' ? 'resi' : 'comm' },
      site: null,
      buildings: [{ letter: 'A', name: String(S.name).replace(/,/g, '').toUpperCase(), ref, propwork: (gf && gf.outline) || floors[0].outline, floors, ground: 0,
        section: { width, a0, lines } }],
      notes,
    };
  };
})(window.DW = window.DW || {});
