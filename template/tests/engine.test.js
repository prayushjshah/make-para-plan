// node tests/engine.test.js — the engine against this app's own drawing set.
// Generic: written by the make-para-plan skill, valid for any building it makes.
// Every test reads its expectations from the drawings themselves (drawn RLs,
// outlines), so it needs no per-project numbers. Exit code 1 on any failure.
global.window = global;
require('../data/drawings.js');
require('../js/building.js');
require('../js/engine.js');
require('../js/segments.js');
let pass = 0, fail = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); } };
const ok = (c, msg) => { if (!c) throw new Error(msg); };
const eq = (a, b, what, tol) => { if (!(Math.abs(a - b) <= (tol == null ? 0.011 : tol))) throw new Error(what + ': ' + a + ' (want ' + b + ')'); };
const fresh = () => DW.initial(DW_BUILDING);
const P = DW.prep();
const B = DW_BUILDING, DR = DW_DRAWINGS;
const D0 = DW.derive(fresh());
const idx = (S, uid) => S.levels.findIndex((l) => l.uid === uid);
const width = (L) => Math.max(...L.outline.map((p) => p[0])) - Math.min(...L.outline.map((p) => p[0]));
const withUnits = D0.levels.filter((L) => L.units && L.units.length);

// ------------------------------------------------------------- the data
test('the drawing data and the building model agree', () => {
  ok(DR && DR.plans && DR.levels && DR.standard, 'data/drawings.js is incomplete');
  ok(B.levels.length >= 2, 'fewer than 2 levels');
  for (const l of B.levels) ok(P.rl0[l.id] != null, 'level ' + l.id + ' has no drawn RL in drawings.js');
  ok(B.levels.some((l) => l.id === B.anchor), 'anchor ' + B.anchor + ' is not a level');
  ok(!B.typical || B.levels.some((l) => l.id === B.typical), 'typical ' + B.typical + ' is not a level');
  ok(DW.planFor(DR.ref), 'reference level ' + DR.ref + ' has no plan');
  const ids = new Set();
  for (const l of B.levels) { ok(!ids.has(l.id), 'duplicate level id ' + l.id); ids.add(l.id); }
});

test('levels come out at their drawn RLs, rising, each with a positive height', () => {
  for (const L of D0.levels) eq(L.rl, P.rl0[L.src], L.uid + ' RL');
  for (let i = 1; i < D0.levels.length; i++) ok(D0.levels[i].rl > D0.levels[i - 1].rl, 'RL not rising at ' + D0.levels[i].uid);
  for (const L of D0.levels.slice(0, -1)) ok(L.h > 0.5 && L.h < 30, L.uid + ' floor height ' + L.h);
  eq(D0.height, D0.levels[D0.levels.length - 1].rl, 'height');
});

test('every level with a plan has a closed outline with area', () => {
  for (const L of D0.levels) {
    if (B.levels[L.i].noPlan || !DW.planFor(L.src)) continue;
    ok(L.outline && L.outline.length >= 3, L.uid + ' has no outline');
    ok(L.area > 4, L.uid + ' outline area ' + L.area);
    ok(L.title && /PLAN/.test(L.title), L.uid + ' plan title ' + L.title);
  }
  ok(D0.sheets.filter((s) => s.kind === 'plan').length >= 1, 'no plan sheets');
});

test('the state survives a JSON round trip (save / open model)', () => {
  const S = fresh(), S2 = JSON.parse(JSON.stringify(S));
  eq(DW.derive(S2).totals.all, DW.derive(S).totals.all, 'total area');
});

// ------------------------------------------------------------- façades
test('one side pushed out grows that side only, on every plan', () => {
  const S = fresh(), L0 = D0.levels.find((L) => L.src === DR.ref);
  DW.edit.grow(S, 'E', 2);
  const D = DW.derive(S), L1 = D.levels[L0.i];
  eq(width(L1) - width(L0), 2, 'reference floor width +2');
  eq(Math.min(...L1.outline.map((p) => p[0])), Math.min(...L0.outline.map((p) => p[0])), 'west edge stays');
  ok(L1.area > L0.area, 'area grows ' + L0.area + ' -> ' + L1.area);
  for (const L of D.levels) if (L.outline && D0.levels[L.i].outline) ok(L.area >= D0.levels[L.i].area - 0.05, L.uid + ' shrank on an outward push');
});

test('a façade moved in shrinks the plate; limits are respected', () => {
  const S = fresh();
  DW.edit.grow(S, 'N', -1);
  const D = DW.derive(S), L0 = D0.levels.find((L) => L.src === DR.ref), L1 = D.levels[L0.i];
  ok(L1.area < L0.area, 'area shrinks');
  DW.edit.grow(S, 'S', 999);
  eq(S.grow.S, B.limits.grow[1], 'clamped to the limit');
  ok(DW.edit.grow(S, 'S', NaN) === null, 'NaN is ignored');
});

// ------------------------------------------------------------- heights
test('a taller floor lifts every floor above it, none below', () => {
  const S = fresh(), k = Math.min(D0.ai + 1, S.levels.length - 2), dz = 0.6;
  const want = Math.min(B.limits.h[1], S.levels[k].h + dz), d = Math.round((want - S.levels[k].h) * 100) / 100;
  DW.edit.height(S, k, want);
  const D1 = DW.derive(S);
  for (const L of D1.levels) eq(L.rl, D0.levels[L.i].rl + (L.i > k ? d : 0), L.uid + ' RL');
  eq(D1.height, D0.height + d, 'height');
});

test('a deeper basement goes down; the anchor floor stays', () => {
  const S = fresh(), b = S.levels.findIndex((l) => l.zone === 'basement');
  if (b < 0) return; // no basements in this building
  const want = Math.min(B.limits.h[1], S.levels[b].h + 0.5), d = Math.round((want - S.levels[b].h) * 100) / 100;
  DW.edit.height(S, b, want);
  const D = DW.derive(S);
  eq(D.levels[D.ai].rl, D0.levels[D0.ai].rl, 'anchor');
  eq(D.levels[b].rl, D0.levels[b].rl - d, 'basement goes down');
});

test('views are cut into floor bands that move with their floors', () => {
  const ids = Object.keys(P.views);
  if (!ids.length) return; // plans only
  for (const id of ids) ok(Object.keys(P.views[id].bands).length >= 1, 'view ' + id + ' has no bands');
  const S = fresh(), k = Math.min(D0.ai + 1, S.levels.length - 2);
  DW.edit.height(S, k, Math.min(B.limits.h[1], S.levels[k].h + 1));
  const D = DW.derive(S), L = D.levels[k], up = D.levels[k + 1];
  eq(D.Z(L, Math.min(1, L.cut)), L.rl + Math.min(1, L.cut), 'a sill inside the floor stays');
  eq(D.Z(up, 0), up.rl, 'the floor above starts at its new RL');
});

// ------------------------------------------------------------- typical floors
test('adding a typical floor renumbers above and raises the roof', () => {
  if (!B.typical) return;
  const S = fresh(), i = idx(S, B.typical), h = S.levels[i].h;
  ok(DW.edit.addTypical(S, i), 'addTypical returned nothing');
  const D = DW.derive(S);
  eq(D.floors, D0.floors + 1, 'floors');
  eq(D.height, D0.height + h, 'height');
  ok(D.levels[i + 1].copy && D.levels[i + 1].outline, 'the copy has the typical plan');
  ok(D.sheets.length === D0.sheets.length + 1, 'one more plan sheet');
  // every floor above is renamed by its new number: no two floors share a name
  const names = D.levels.map((L) => L.name);
  const dup = names.filter((n, k) => names.indexOf(n) !== k);
  ok(!dup.length, 'floor names repeat after adding a floor: ' + dup.join(', '));
  const nums = D.levels.filter((L) => L.no).map((L) => L.no);
  ok(nums.every((n, k) => n === k + 1), 'floor numbers are not 1..n in order');
});

test('removing a typical floor lowers the roof; the last typical floor stays', () => {
  if (!B.typical) return;
  const S = fresh();
  const k = S.levels.findIndex((l) => l.zone === 'typical' && l.uid !== B.typical);
  if (k >= 0) {
    const h = S.levels[k].h;
    ok(DW.edit.remove(S, k), 'remove returned nothing');
    eq(DW.derive(S).height, D0.height - h, 'height');
  }
  const S2 = fresh();
  for (let n = 0; n < 300; n++) {
    const j = S2.levels.findIndex((l, q) => l.zone === 'typical' && DW.edit.remove(DW.clone(S2), q));
    if (j < 0) break;
    DW.edit.remove(S2, j);
  }
  ok(S2.levels.some((l) => l.src === B.typical), 'the typical plan source was removed');
  ok(DW.edit.addTypical(S2, idx(S2, S2.levels.find((l) => l.src === B.typical).uid)), 'cannot add a floor after removing all others');
});

// ------------------------------------------------------------- units
test('typical floors are cut into units that each have floor', () => {
  for (const L of withUnits) for (const u of L.units) ok(u.area > 1, L.uid + ' ' + u.name + ' has ' + u.area + ' m2');
});

test('units and cores add up to the floor', () => {
  for (const L of withUnits) {
    const units = L.units.reduce((t, u) => t + u.area, 0);
    let cores = 0;
    for (const c of L.seg.cores) { const p = DW.clipRect(L.outline, c[0], c[1], c[2], c[3]); if (p.length >= 3) cores += DW.polyArea(p); }
    ok(units <= L.area + 0.05, L.uid + ' units ' + units + ' > floor ' + L.area);
    // overlapping cores count twice, so only an under-count is an error
    ok(units + cores >= L.area - Math.max(2, 0.02 * L.area), L.uid + ' units ' + units.toFixed(2) + ' + cores ' + cores.toFixed(2) + ' < floor ' + L.area);
  }
});

test('split then merge a unit: areas are kept', () => {
  if (!withUnits.length) return;
  const L0 = withUnits.find((L) => L.zone === 'typical') || withUnits[0], S = fresh(), i = L0.i;
  const k = L0.units.reduce((b, u) => (u.area > L0.units[b].area ? u.k : b), 0), was = L0.units[k].area, n = L0.units.length;
  if (!DW.edit.unitSplit(S, i, 'floor', k)) return; // unit too small to split
  let L = DW.derive(S).levels[i];
  eq(L.units.length, n + 1, 'units after split');
  eq(L.units[k].area + L.units[n].area, was, 'halves add up', 0.05);
  DW.edit.unitMerge(S, i, 'floor', k);
  L = DW.derive(S).levels[i];
  eq(L.units.length, n, 'units after merge');
  eq(L.units.reduce((t, u) => t + u.area, 0), L0.units.reduce((t, u) => t + u.area, 0), 'total', 0.05);
});

test('a type edit reaches every floor of the type; a floor edit only that floor', () => {
  const tl = withUnits.filter((L) => L.zone === 'typical');
  if (tl.length < 2) return;
  const S = fresh(), a = tl[0].i, b = tl[1].i, n = tl[0].units.length;
  const k = tl[0].units.reduce((x, u) => (u.area > tl[0].units[x].area ? u.k : x), 0);
  if (!DW.edit.unitSplit(S, a, 'type', k)) return;
  let D = DW.derive(S);
  eq(D.levels[a].units.length, n + 1, 'floor a'); eq(D.levels[b].units.length, n + 1, 'floor b');
  DW.edit.unitMerge(S, a, 'floor', k);
  D = DW.derive(S);
  eq(D.levels[a].units.length, n, 'floor a after its own merge'); eq(D.levels[b].units.length, n + 1, 'floor b keeps the type');
  DW.edit.unitFollow(S, a);
  eq(DW.derive(S).levels[a].units.length, n + 1, 'floor a follows the type again');
});

test('typing a unit area moves its divider to hit it', () => {
  const L0 = withUnits.find((L) => L.units.length >= 2);
  if (!L0) return;
  const S = fresh(), k = 0, want = Math.round(L0.units[0].area * 0.9 * 100) / 100;
  if (!DW.edit.unitArea(S, L0.i, 'floor', k, want)) return;
  eq(DW.derive(S).levels[L0.i].units[k].area, want, 'unit area', Math.max(0.6, want * 0.02));
});

test("a unit's own façade push grows that unit and that floor only", () => {
  for (const L0 of withUnits) {
    const u = L0.units.find((x) => Object.keys(x.reach).length);
    if (!u) continue;
    const side = Object.keys(u.reach)[0], S = fresh();
    DW.edit.unitPush(S, L0.i, 'floor', u.k, side, 1);
    const D = DW.derive(S), L = D.levels[L0.i];
    ok(L.units[u.k].area > L0.units[u.k].area + 0.1, 'unit grew ' + L0.units[u.k].area + ' -> ' + L.units[u.k].area);
    eq(L.area - L0.area, L.units[u.k].area - L0.units[u.k].area, 'floor grows by the unit', 0.1);
    for (const M of D.levels) if (M.i !== L0.i && M.outline) eq(M.area, D0.levels[M.i].area, M.uid + ' unchanged', 0.01);
    return;
  }
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exitCode = fail ? 1 : 0;
