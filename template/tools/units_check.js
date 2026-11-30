// node tools/units_check.js  ->  JSON: each layout's unit areas on the floor it is first used,
// the cores' boxes and the reference floor's outline area. Used by the
// make-para-plan scaffold to drop units that got no floor (inside a core,
// outside the plate) and by people checking a layout.
global.window = global;
require('../data/drawings.js');
require('../js/building.js');
require('../js/engine.js');
require('../js/segments.js');
const S = DW.initial(DW_BUILDING), D = DW.derive(S), out = { layouts: {}, cores: S.cores, plate: D.plate };
for (const key of Object.keys(S.layouts || {})) {
  const L = D.levels.find((x) => x.units && DW.layoutKey(S.levels[x.i]) === key);
  if (!L) { out.layouts[key] = null; continue; }
  out.layouts[key] = { level: L.uid, outline: L.area, units: L.units.map((u) => ({ k: u.k, name: u.name, use: u.use, area: u.area })) };
}
process.stdout.write(JSON.stringify(out));
