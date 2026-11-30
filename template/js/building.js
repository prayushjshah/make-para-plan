// The building model. scripts/scaffold.py writes this file for each building
// from its project.json (stretch lines, cores, unit layouts, limits); this
// copy is only a placeholder so the template is complete on its own.
// Everything the drawings need to follow an edit lives here; the drawn
// linework (data/drawings.js) is never changed, only re-mapped through it.
window.DW_BUILDING = {
  name: 'Building', client: '', architect: '',
  slug: 'building', sig: '',
  use: 'office', unitUse: 'office', unitWord: 'Office',
  anchor: 'gf', typical: null, ref: null,
  cut: 2.6,
  stretch: { x: 0, y: 0 },
  limits: { grow: [-4, 8], h: [2.7, 6.0] },
  cores: [],
  layouts: {},
  cutPodium: false,
};
