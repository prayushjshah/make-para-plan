// node tests/export.test.js [outDir] — runs every export the app has, without a
// browser, and writes the files so tools can check them:
//   <outDir>/drawing-set.dxf   whole set on a grid, with the statement tables
//   <outDir>/approval.dxf      MCGM PreDCR approval set (check with tools/approval/check.py)
//   <outDir>/edited-approval.dxf  the same after a few edits (the export follows the design)
// Exit code 1 if an export throws or comes out empty.
global.window = global;
const fs = require('fs'), path = require('path');
for (const f of ['../data/drawings.js', '../js/building.js', '../js/engine.js', '../js/segments.js', '../js/sheets.js',
  '../js/approval_template.js', '../js/approval.js', '../js/approval_adapter.js', '../js/export.js']) require(f);
const out = process.argv[2] || path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
let fail = 0;
const run = (name, fn) => { try { const m = fn(); console.log('  ok   ' + name + (m ? ' · ' + m : '')); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + (e && e.stack || e).toString().split('\n').slice(0, 3).join('\n       ')); } };
const S = DW.initial(DW_BUILDING), D = DW.derive(S);

run('statement tables', () => {
  const t = DW.tables(S, D);
  if (!t.length || !t.every((x) => x.head && x.rows)) throw new Error('no tables');
  return t.map((x) => x.id + ' ' + x.rows.length).join(', ');
});
run('whole drawing set (.dxf)', () => {
  const r = DW.setDxf(S, D);
  if (!/ENTITIES/.test(r.text) || r.count !== D.sheets.length) throw new Error('set has ' + r.count + ' of ' + D.sheets.length + ' drawings');
  fs.writeFileSync(path.join(out, 'drawing-set.dxf'), r.text);
  return r.count + ' drawings, ' + Math.round(r.text.length / 1024) + ' KB';
});
run('approval set (PreDCR .dxf)', () => {
  const r = DW.approvalSet(DW.approvalOf(S, D));
  if (!r.text || r.plans < 1) throw new Error('no plans in the approval set');
  fs.writeFileSync(path.join(out, 'approval.dxf'), r.text);
  return r.plans + ' plans for ' + r.floors + ' floors';
});
run('approval set after edits follows the design', () => {
  const S2 = DW.initial(DW_BUILDING);
  DW.edit.grow(S2, 'E', 1.5);
  if (S2.typical) DW.edit.addTypical(S2, S2.levels.findIndex((l) => l.uid === S2.typical));
  const D2 = DW.derive(S2), r = DW.approvalSet(DW.approvalOf(S2, D2));
  fs.writeFileSync(path.join(out, 'edited-approval.dxf'), r.text);
  if (S2.typical && r.floors !== DW.approvalSet(DW.approvalOf(S, D)).floors + 1) throw new Error('added floor not in the approval set');
  return r.floors + ' floors';
});
console.log(fail ? '\n' + fail + ' export(s) failed' : '\nall exports ok -> ' + out);
process.exitCode = fail ? 1 : 0;
